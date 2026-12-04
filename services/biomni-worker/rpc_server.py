"""Authenticated RPC boundary for isolated Biomni A1 execution.

This service never installs packages. It fails closed unless the operator has
checked out the pinned upstream source, configured the Python environment,
and launched it under the documented restricted non-root systemd profile.
"""
from __future__ import annotations

import hashlib
import base64
import importlib.util
import hmac
import json
import os
from contextlib import closing
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlsplit

MAX_BODY_BYTES = 1_048_576
MAX_SCIENTIFIC_INPUT_BYTES = 256 * 1024 * 1024
MAX_RESULT_BYTES = 1_048_576
MAX_LOG_BYTES_PER_STREAM = 1_048_576
# run_with_timeout measures execution blocks, not the tool calls inside them.
# Loops, aliases and dynamic Python can perform many operations per block.
# Keep the credential-bearing legacy executor disabled. The separately reviewed
# broker path has its own explicitly scoped execution-block budget.
A1_TOOL_CALL_COUNTER_SUPPORTED = False
# PID namespace teardown alone does not prove per-run resource, filesystem,
# network or credential isolation. Keep the legacy path gated; the separately
# configured broker/cgroup policy performs its own preflight and cleanup proof.
A1_PROCESS_TREE_EXIT_PROVEN = False

# Env keys forwarded into the A1 child Popen (execute_a1). Keep in sync with the
# live biomni-a1 allowlist patch; do not pass PYTHONPATH or arbitrary host secrets.
A1_CHILD_ENV_ALLOWLIST = frozenset({
    "PATH", "HOME", "LANG", "LC_ALL", "VIRTUAL_ENV",
    "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
    "SSL_CERT_FILE", "SSL_CERT_DIR", "REQUESTS_CA_BUNDLE",
    "OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_API_BASE",
    "ANTHROPIC_API_KEY", "AZURE_OPENAI_API_KEY", "AZURE_OPENAI_ENDPOINT",
    "GOOGLE_API_KEY", "GEMINI_API_KEY", "AWS_REGION", "AWS_DEFAULT_REGION", "AWS_PROFILE",
    "DEEPSEEK_API_KEY", "DEEPSEEK_BASE_URL", "DEEPSEEK_MODEL",
    "BIOMNI_CUSTOM_API_KEY", "BIOMNI_CUSTOM_BASE_URL",
    "BIOMNI_LLM", "BIOMNI_LLM_MODEL", "BIOMNI_SOURCE", "BIOMNI_TEMPERATURE",
    # Execution-shape switches read by a1_executor. Without them in this list the
    # child never sees the operator's value and the switches are dead.
    "BIOMNI_A1_DATA_LAKE_DOWNLOAD", "BIOMNI_A1_SELF_CRITIC", "BIOMNI_A1_TEST_TIME_SCALE_ROUND",
})

# unshare(1) flags that give a non-root worker a private pid/mount boundary.
# --map-root-user maps the caller's uid to root inside the user namespace so
# pid/mount namespaces may be created without CAP_SYS_ADMIN in the parent.
# --mount-proc gives the child a clean /proc view. --kill-child forwards a
# cancellation signal from the unshare parent to the namespace init, so the
# whole tree is reaped on cancel. Network is deliberately left un-namespaced:
# the A1 loop must reach the configured model API over the allowlisted proxy.
_A1_UNSHARE_ARGV = [
    "unshare", "--user", "--map-root-user", "--pid", "--mount", "--fork", "--mount-proc", "--kill-child",
]


def _isolation_argv(executor_path: str) -> list[str] | None:
    """Return the argv that runs the A1 executor inside a pid/mount namespace.

    Returns None when unshare(1) is unavailable, in which case the caller must
    fail closed rather than run the executor without a whole-tree boundary.
    """
    if shutil.which("unshare") is None:
        return None
    return [*_A1_UNSHARE_ARGV, sys.executable, executor_path]
RUN_ID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)
HASH_RE = re.compile(r"^[0-9a-f]{64}$", re.I)
CANONICAL_HASH_RE = re.compile(r"[0-9a-f]{64}\Z")
_PROCESS_LOCK = threading.Lock()
_ACTIVE_PROCESSES: dict[str, subprocess.Popen] = {}
_CANCELLED_KEYS: set[str] = set()
# run/revision whose cancellation intent could not be durably recorded. In the
# absence of storage we cannot write the tombstone that would stop a late
# execution, so the key is blocked in this process until the write succeeds.
_CANCEL_WRITE_FAILED: set[str] = set()
TOOL_SANDBOX_POLICY = "bwrap-cgroup-v2-deny-v1"
A1_BROKER_POLICY = "a1-broker-cgroup-v2-v1"
A1_DOCKER_POLICY = "a1-broker-docker-v1"
_SANDBOX_BACKEND: Any = None
_CONTROL_RUNNER: Any = None


def sandbox_backend():
    global _SANDBOX_BACKEND
    if _SANDBOX_BACKEND is None:
        spec = importlib.util.spec_from_file_location("biomni_tool_sandbox_backend", Path(__file__).with_name("sandbox_backend.py"))
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
        _SANDBOX_BACKEND = module
    return _SANDBOX_BACKEND


def control_runner():
    global _CONTROL_RUNNER
    if _CONTROL_RUNNER is None:
        worker = Path(__file__).resolve().parent
        if str(worker) not in sys.path:
            sys.path.insert(0, str(worker))
        spec = importlib.util.spec_from_file_location("biomni_a1_control_runner", worker / "a1_control_runner.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
        _CONTROL_RUNNER = module
    return _CONTROL_RUNNER


class RpcError(Exception):
    def __init__(self, status: int, code: str, *, cleanup_verified: bool = False):
        super().__init__(code)
        self.status = status
        self.code = code
        self.cleanup_verified = cleanup_verified is True


@dataclass(frozen=True)
class Config:
    token: str
    db_path: Path
    enabled: bool
    sandbox_policy: str
    max_cpu_seconds: int
    max_memory_mb: int
    max_tool_calls: int
    execution_timeout: int
    duplicate_wait: int
    source_root: Path
    data_path: Path
    service_uid: int | None
    egress_policy: str
    https_proxy: str
    tool_sandbox_enabled: bool = False
    sandbox_cgroup_root: Path | None = None
    sandbox_python_executable: Path | None = None
    sandbox_runtime_root: Path | None = None
    sandbox_max_pids: int = 32
    sandbox_bwrap_executable: Path | None = None
    a1_broker_enabled: bool = False
    a1_broker_client_config: Path | None = None
    a1_data_enabled: bool = False
    a1_data_only: bool = False
    sandbox_rscript: Path | None = None
    sandbox_r_runtime_root: Path | None = None
    sandbox_proc_mode: str = "private"
    tombstone_retention_seconds: int = 30 * 24 * 3600
    terminal_retention_seconds: int = 90 * 24 * 3600
    retention_sweep_seconds: int = 3600
    a1_docker_enabled: bool = False

    @classmethod
    def from_env(cls) -> "Config":
        return cls(
            token=os.environ.get("BIOMNI_RPC_TOKEN", ""),
            db_path=Path(os.environ.get("BIOMNI_RPC_DB", "/var/lib/biomni-worker/runs.sqlite3")),
            enabled=os.environ.get("BIOMNI_A1_ENABLED") == "1",
            sandbox_policy=os.environ.get("BIOMNI_SANDBOX_POLICY", ""),
            max_cpu_seconds=int(os.environ.get("BIOMNI_MAX_CPU_SECONDS", "1800")),
            max_memory_mb=int(os.environ.get("BIOMNI_MAX_MEMORY_MB", "8192")),
            # Upstream A1 bounds one run with LangGraph's ``recursion_limit: 500``
            # (upstream/biomni/biomni/agent/a1.py:1782) and has no product-level
            # tool cap. This used to default to 12, which rejected the budget the
            # app freezes for the same run (src/lib/agent/loop-budget.ts
            # BIOMNI_EXECUTOR_MAX_TOOL_CALLS = 500) and diverged from the sibling
            # chat bridge (BIOMNI_CHAT_A1_MAX_CALLS defaults to 500). Keep the
            # default equal to the upstream limit; operators may lower it.
            max_tool_calls=int(os.environ.get("BIOMNI_MAX_TOOL_CALLS", "500")),
            execution_timeout=int(os.environ.get("BIOMNI_EXECUTION_TIMEOUT_SECONDS", "1800")),
            duplicate_wait=int(os.environ.get("BIOMNI_DUPLICATE_WAIT_SECONDS", "1860")),
            source_root=Path(os.environ.get("BIOMNI_SOURCE_ROOT", "upstream/biomni")).resolve(),
            data_path=Path(os.environ.get("BIOMNI_DATA_PATH", "/var/lib/biomni-worker/data")).resolve(),
            service_uid=int(os.environ["BIOMNI_SERVICE_UID"]) if os.environ.get("BIOMNI_SERVICE_UID", "").isdigit() else None,
            egress_policy=os.environ.get("BIOMNI_EGRESS_POLICY", ""),
            https_proxy=os.environ.get("HTTPS_PROXY", os.environ.get("https_proxy", "")),
            tool_sandbox_enabled=os.environ.get("BIOMNI_TOOL_SANDBOX_ENABLED") == "1",
            sandbox_cgroup_root=Path(os.environ["BIOMNI_SANDBOX_CGROUP_ROOT"]).absolute() if os.environ.get("BIOMNI_SANDBOX_CGROUP_ROOT") else None,
            sandbox_python_executable=Path(os.environ["BIOMNI_SANDBOX_PYTHON"]).absolute() if os.environ.get("BIOMNI_SANDBOX_PYTHON") else None,
            sandbox_runtime_root=Path(os.environ["BIOMNI_SANDBOX_RUNTIME_ROOT"]).absolute() if os.environ.get("BIOMNI_SANDBOX_RUNTIME_ROOT") else None,
            sandbox_max_pids=int(os.environ.get("BIOMNI_SANDBOX_MAX_PIDS", "32")),
            sandbox_bwrap_executable=Path(os.environ["BIOMNI_SANDBOX_BWRAP"]).absolute() if os.environ.get("BIOMNI_SANDBOX_BWRAP") else None,
            a1_broker_enabled=os.environ.get("BIOMNI_A1_BROKER_ENABLED") == "1",
            a1_docker_enabled=os.environ.get("BIOAGENT_A1_DOCKER_ENABLED") == "1",
            a1_broker_client_config=Path(os.environ["BIOMNI_BROKER_CLIENT_CONFIG"]).absolute() if os.environ.get("BIOMNI_BROKER_CLIENT_CONFIG") else None,
            a1_data_enabled=os.environ.get("BIOMNI_A1_DATA_ENABLED") == "1",
            a1_data_only=os.environ.get("BIOMNI_A1_DATA_ONLY") == "1",
            sandbox_rscript=Path(os.environ["BIOMNI_SANDBOX_RSCRIPT"]) if os.environ.get("BIOMNI_SANDBOX_RSCRIPT") else None,
            sandbox_r_runtime_root=Path(os.environ["BIOMNI_SANDBOX_R_RUNTIME_ROOT"]) if os.environ.get("BIOMNI_SANDBOX_R_RUNTIME_ROOT") else None,
            sandbox_proc_mode=os.environ.get("BIOMNI_TOOL_PROC_MODE", "private"),
            # A cancellation tombstone stays authoritative for this long after it
            # is written, then retires to a terminal state that still refuses the
            # same run. Complete and failed runs carrying no cancel intent are the
            # large rows; they are reaped after this window to bound storage.
            tombstone_retention_seconds=max(3600, int(os.environ.get("BIOMNI_TOMBSTONE_RETENTION_SECONDS", str(30 * 24 * 3600)))),
            terminal_retention_seconds=max(3600, int(os.environ.get("BIOMNI_TERMINAL_RETENTION_SECONDS", str(90 * 24 * 3600)))),
            retention_sweep_seconds=max(60, int(os.environ.get("BIOMNI_RETENTION_SWEEP_SECONDS", "3600"))),
        )


def _configured_r_runtime(config: Config) -> tuple[Path, Path] | None:
    """Validate only operator-supplied R paths; plan JSON never selects paths."""
    script, root = config.sandbox_rscript, config.sandbox_r_runtime_root
    if script is None and root is None:
        return None
    if script is None or root is None or not script.is_absolute() or not root.is_absolute():
        raise RpcError(503, "a1_r_runtime_configuration_invalid")
    try:
        if any(part.is_symlink() for path in (root, script) for part in _path_components(path)):
            raise RpcError(503, "a1_r_runtime_configuration_invalid")
        root, script = root.resolve(strict=True), script.resolve(strict=True)
        root_info, script_info = root.stat(), script.stat()
        script.relative_to(root)
        allowed_owners = {0, getattr(os, "geteuid", lambda: -1)()}
        if (not root.is_dir() or root_info.st_uid not in allowed_owners or root_info.st_mode & 0o022
                or not script.is_file() or script_info.st_uid not in allowed_owners
                or script_info.st_mode & 0o022 or not os.access(script, os.X_OK)):
            raise RpcError(503, "a1_r_runtime_configuration_invalid")
    except RpcError:
        raise
    except (OSError, ValueError):
        raise RpcError(503, "a1_r_runtime_configuration_invalid") from None
    return script, root


def _path_components(path: Path):
    current = Path(path.anchor)
    for part in path.parts[1:]:
        current = current / part
        yield current


def canonical_digest(value: Any) -> str:
    raw = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def _public_response(value: Any) -> Any:
    if not isinstance(value, dict):
        return value
    result = dict(value)
    if isinstance(result.get("artifacts"), list):
        result["artifacts"] = [{key: item for key, item in artifact.items() if key != "_vaultIdentity"}
                                for artifact in result["artifacts"] if isinstance(artifact, dict)]
    return result


def _unique_json_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate json key")
        result[key] = value
    return result


def _safe_int(value: Any, minimum: int, maximum: int) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and minimum <= value <= maximum


def validate_request(body: Any, idempotency_key: str, config: Config, *, scientific: bool | None = None) -> dict[str, Any]:
    if not isinstance(body, dict):
        raise RpcError(400, "request_object_required")
    if body.get("referenceMounts"):
        raise RpcError(422, "input_staging_adapter_unavailable")
    run_id = body.get("runId")
    revision = body.get("revision")
    input_hash = body.get("inputHash")
    budget = body.get("budget")
    plan = body.get("plan")
    if not isinstance(run_id, str) or not RUN_ID_RE.fullmatch(run_id):
        raise RpcError(400, "invalid_run_id")
    if not _safe_int(revision, 1, 1_000_000):
        raise RpcError(400, "invalid_revision")
    if idempotency_key != f"{run_id}:{revision}":
        raise RpcError(400, "idempotency_key_mismatch")
    if not isinstance(input_hash, str) or not HASH_RE.fullmatch(input_hash):
        raise RpcError(400, "invalid_input_hash")
    if not isinstance(budget, dict):
        raise RpcError(400, "budget_required")
    if set(budget) - {"cpuSeconds", "memoryMb", "maxToolCalls", "maxCostFen"}:
        raise RpcError(422, "worker_execution_limits_invalid")
    if "maxCostFen" in budget and not _safe_int(budget["maxCostFen"], 0, 9_007_199_254_740_991):
        raise RpcError(422, "worker_execution_limits_invalid")
    if not _safe_int(budget.get("cpuSeconds"), 1, config.max_cpu_seconds):
        raise RpcError(422, "cpu_budget_exceeded")
    if not _safe_int(budget.get("memoryMb"), 1, config.max_memory_mb):
        raise RpcError(422, "memory_budget_exceeded")
    if not _safe_int(budget.get("maxToolCalls"), 1, config.max_tool_calls):
        raise RpcError(422, "preflight_tool_call_budget_invalid")
    if not isinstance(plan, dict):
        raise RpcError(400, "approved_plan_required")
    if "_scientificData" in plan:
        raise RpcError(422, "approved_plan_invalid")
    # Upstream biomni has no plan identity: an A1 run is a goal plus params, and
    # the executor (`a1_control_runner` line ~126) re-checks `params` and reads
    # `goal`/`prompt` itself. Requiring `planId` here rejected every plan the
    # control plane approves after the plan layer was retired, because the
    # persisted `AgentPlanRevision.planJson` carries `specId`+`pipelineId` but no
    # `planId`. The structural requirements are therefore: a dict plan, and dict
    # params when params are present.
    params = plan.get("params")
    if params is not None and not isinstance(params, dict):
        raise RpcError(422, "approved_plan_invalid")
    data_mode = scientific if scientific is not None else (
        (config.sandbox_policy in {A1_BROKER_POLICY, A1_DOCKER_POLICY}
         or (config.sandbox_policy == TOOL_SANDBOX_POLICY and config.a1_data_only)) and config.a1_data_enabled)
    staged = body.get("stagedInputs")
    receipts = body.get("inputReceipts")
    if data_mode:
        if not isinstance(staged, dict) or not isinstance(receipts, list):
            raise RpcError(422, "scientific_input_context_required")
        try:
            worker_dir = str(Path(__file__).resolve().parent)
            if worker_dir not in sys.path:
                sys.path.insert(0, worker_dir)
            from scientific_data import normalize_context, output_names, ScientificDataError
            context = normalize_context(staged, run_id, revision, input_hash, params or {})
            normalized_receipts = []
            if len(receipts) != len(context["inputs"]):
                raise ScientificDataError("receipt_set_mismatch")
            for index, receipt in enumerate(receipts):
                if not isinstance(receipt, dict) or set(receipt) != {"fileId", "receiptId", "identityDigest"}:
                    raise ScientificDataError("receipt_invalid")
                identity = context["inputs"][index]
                if receipt["fileId"] != identity["fileId"]:
                    raise ScientificDataError("receipt_set_mismatch")
                from input_vault import InputVault
                if receipt["identityDigest"] != InputVault._identity_digest(identity):
                    raise ScientificDataError("receipt_identity_mismatch")
                normalized_receipts.append({"receiptId": receipt["receiptId"], "identityDigest": receipt["identityDigest"]})
            outputs = output_names(params or {})
        except ScientificDataError as error:
            raise RpcError(422, error.code) from None
        clean_data = {"stagedInputs": staged, "inputReceipts": receipts}
    else:
        if staged or receipts:
            raise RpcError(422, "input_staging_adapter_unavailable")
        clean_data = None
    return {"runId": run_id, "revision": revision, "inputHash": input_hash, "budget": budget, "plan": plan,
            **(clean_data if clean_data is not None else {})}


def tool_sandbox_config(config: Config):
    if config.sandbox_policy != TOOL_SANDBOX_POLICY and config.sandbox_proc_mode != "private":
        raise RpcError(503, "sandbox_proc_mode_policy_invalid")
    return sandbox_backend().SandboxConfig(
        cgroup_root=config.sandbox_cgroup_root, source_root=config.source_root,
        python_executable=config.sandbox_python_executable or Path(sys.executable),
        runtime_root=config.sandbox_runtime_root or Path(sys.prefix),
        max_pids=config.sandbox_max_pids,
        bwrap_executable=config.sandbox_bwrap_executable,
        timeout_seconds=min(config.execution_timeout, config.max_cpu_seconds),
        proc_mode=config.sandbox_proc_mode,
    )


def preflight(config: Config) -> None:
    if config.a1_data_only and (
        config.sandbox_policy != TOOL_SANDBOX_POLICY
        or not config.a1_data_enabled
        or not config.data_path.is_absolute()
        or config.data_path.is_symlink()
    ):
        raise RpcError(503, "scientific_data_store_unavailable")
    if config.sandbox_policy == A1_DOCKER_POLICY:
        # Only the paired selector below can supply a trusted backend.
        raise RpcError(503, "docker_backend_not_registered")
    if config.sandbox_policy == A1_BROKER_POLICY:
        if not config.enabled or not config.a1_broker_enabled:
            raise RpcError(503, "a1_broker_adapter_disabled")
        if not config.token or len(config.token) < 32:
            raise RpcError(503, "worker_auth_not_configured")
        if config.egress_policy != "broker-only-v1" or config.a1_broker_client_config is None:
            raise RpcError(503, "a1_broker_configuration_unavailable")
        if config.a1_data_enabled and (not config.data_path.is_absolute() or config.data_path.is_symlink()):
            raise RpcError(503, "scientific_data_store_unavailable")
        _configured_r_runtime(config)
        verify_source_lock(config.source_root)
        backend = sandbox_backend()
        try:
            backend.preflight(tool_sandbox_config(config))
        except backend.SandboxError as error:
            raise RpcError(503, error.code) from None
        # Read only the client capability; provider credentials are held by a
        # separate service and must not appear in this configuration.
        worker = str(Path(__file__).resolve().parent)
        if worker not in sys.path:
            sys.path.insert(0, worker)
        from a1_control_adapter import load_broker_client_config, A1ControlError
        try:
            load_broker_client_config(config.a1_broker_client_config)
        except A1ControlError as error:
            raise RpcError(503, error.code) from None
        return
    if config.sandbox_policy == TOOL_SANDBOX_POLICY:
        if not config.tool_sandbox_enabled:
            raise RpcError(503, "sandbox_tool_adapter_disabled")
        if not config.token or len(config.token) < 32:
            raise RpcError(503, "worker_auth_not_configured")
        if config.egress_policy != "deny-all-v1":
            raise RpcError(503, "sandbox_network_policy_invalid")
        verify_source_lock(config.source_root)
        backend = sandbox_backend()
        try:
            backend.preflight(tool_sandbox_config(config))
        except backend.SandboxError as error:
            raise RpcError(503, error.code) from None
        return
    if not config.enabled:
        raise RpcError(503, "a1_adapter_disabled")
    if not config.token or len(config.token) < 32:
        raise RpcError(503, "worker_auth_not_configured")
    if config.sandbox_policy != "systemd-restricted-v1":
        raise RpcError(503, "sandbox_policy_unverified")
    if config.egress_policy != "allowlisted-proxy-v1" or not config.https_proxy:
        raise RpcError(503, "egress_policy_unverified")
    if os.name != "posix" or not hasattr(os, "geteuid"):
        raise RpcError(503, "restricted_posix_runtime_required")
    if os.geteuid() == 0:
        raise RpcError(503, "root_worker_forbidden")
    if config.service_uid is None or os.geteuid() != config.service_uid:
        raise RpcError(503, "service_uid_mismatch")
    status_path = Path("/proc/self/status")
    try:
        status = status_path.read_text(encoding="ascii")
    except OSError:
        raise RpcError(503, "kernel_sandbox_state_unavailable") from None
    no_new_privs = re.search(r"^NoNewPrivs:\s+(\d+)$", status, re.M)
    cap_eff = re.search(r"^CapEff:\s+([0-9a-fA-F]+)$", status, re.M)
    if not no_new_privs or no_new_privs.group(1) != "1" or not cap_eff or int(cap_eff.group(1), 16) != 0:
        raise RpcError(503, "kernel_sandbox_state_unverified")
    verify_source_lock(config.source_root)
    if not config.data_path.is_dir():
        raise RpcError(503, "biomni_data_path_unavailable")
    if config.execution_timeout <= 0 or config.execution_timeout > config.max_cpu_seconds:
        raise RpcError(503, "worker_execution_limits_invalid")


def _require_online_a1_grant(config: Config, clean: dict[str, Any] | None = None) -> None:
    """Deny A1 until an online grant client and stop fence are integrated.

    A shared RPC bearer is not per-run approval. No runtime switch enables A1;
    the reviewed-tool policy is separate and remains subject to its own gates.
    """
    if config.sandbox_policy != TOOL_SANDBOX_POLICY:
        raise RpcError(503, 'a1_online_grant_unavailable')
    params=(clean['plan'].get('params') or {}) if clean is not None else None
    if params is not None and params.get('execution') != 'reviewed-upstream-tool':
        raise RpcError(503, 'a1_online_grant_unavailable')


def docker_preflight(config: Config, backend: Any) -> None:
    """Mandatory A1 common gates plus a trusted paired Docker backend gate.

    No production backend is registered by default. Scientific data remains
    explicitly unavailable until the input/artifact bridge is verified.
    """
    if not config.a1_docker_enabled or not config.enabled or not config.a1_broker_enabled:
        raise RpcError(503, "a1_docker_adapter_disabled")
    if backend is None or any(not callable(getattr(backend, name, None)) for name in ("preflight", "execute", "cancel")):
        raise RpcError(503, "docker_backend_not_registered")
    if not config.token or len(config.token) < 32:
        raise RpcError(503, "worker_auth_not_configured")
    if config.egress_policy != "broker-only-v1" or config.a1_broker_client_config is None:
        raise RpcError(503, "a1_broker_configuration_unavailable")
    if config.a1_data_enabled:
        raise RpcError(503, "docker_scientific_input_adapter_unavailable")
    _configured_r_runtime(config)
    verify_source_lock(config.source_root)
    worker = str(Path(__file__).resolve().parent)
    if worker not in sys.path:
        sys.path.insert(0, worker)
    from a1_control_adapter import load_broker_client_config, A1ControlError
    try:
        load_broker_client_config(config.a1_broker_client_config)
    except A1ControlError as error:
        raise RpcError(503, error.code) from None
    try:
        if backend.preflight(config) is not None:
            raise ValueError("unexpected_preflight_result")
    except Exception:
        # Never leak backend data, paths or tokens through an RPC error.
        raise RpcError(503, "docker_backend_preflight_failed") from None

def verify_source_lock(source_root: Path) -> None:
    """The checked-in source is a directory, so verify bytes, not parent Git HEAD."""
    try:
        if any(
            path.is_symlink()
            or (path.is_file() and path.suffix.lower() in {".py", ".pyc", ".pyd", ".so", ".pth", ".zip", ".egg"})
            for path in source_root.iterdir()
        ):
            raise ValueError("unlocked_source_root_import")
        locked=json.loads((Path(__file__).resolve().parent/'SOURCE.lock.json').read_text(encoding='utf-8'))
        expected=locked['files']
        actual={p.relative_to(source_root).as_posix() for p in (source_root/'biomni').rglob('*') if p.is_file() and '__pycache__' not in p.parts and p.suffix!='.pyc'}|{'LICENSE','pyproject.toml'}
        if actual!=set(expected):raise ValueError('source_file_set_changed')
        for rel,digest in expected.items():
            path=source_root/rel
            if path.is_symlink() or any(parent.is_symlink() for parent in path.parents if parent!=source_root.parent):raise ValueError('source_symlink')
            raw=path.read_bytes()
            if path.suffix in {'.py','.toml','.md','.txt','.json','.yaml','.yml','.csv','.tsv'} or path.name=='LICENSE':raw=raw.replace(b'\r\n',b'\n')
            if hashlib.sha256(raw).hexdigest()!=digest:raise ValueError('source_hash_changed')
    except (OSError,ValueError,KeyError,TypeError):
        raise RpcError(503,'biomni_source_lock_mismatch') from None


def parse_result_marker(output: bytes) -> dict[str, Any] | None:
    """Return the last ``BIOMNI_RESULT:`` payload dict from child stdout, if any."""
    for line in reversed(output.splitlines()):
        if line.startswith(b"BIOMNI_RESULT:"):
            try:
                payload = json.loads(line[len(b"BIOMNI_RESULT:"):].decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                return None
            if isinstance(payload, dict) and isinstance(payload.get("text"), str):
                return payload
            return None
    return None


def enforce_tool_call_budget(reported_tool_calls: Any, budget: dict[str, int]) -> None:
    """Reject when the hook-observed code-execution count exceeds the approved budget.

    ``reported_tool_calls`` must come from the a1_executor execution hook (the
    ``BIOMNI_RESULT`` marker), never from the caller. The request-level
    ``maxToolCalls`` is a caller-declared cap, not a measured count.
    """
    max_calls = budget.get("maxToolCalls")
    if not isinstance(reported_tool_calls, int) or isinstance(reported_tool_calls, bool):
        raise RpcError(502, "tool_call_count_unavailable")
    if not isinstance(max_calls, int) or isinstance(max_calls, bool) or max_calls < 1:
        raise RpcError(502, "tool_call_budget_invalid")
    if reported_tool_calls > max_calls:
        raise RpcError(502, "tool_call_budget_exceeded")


def execute_a1(plan: dict[str, Any], budget: dict[str, int], config: Config, run_id: str, revision: int) -> dict[str, Any]:
    """Run one pinned A1 invocation in a killable child within the systemd cgroup."""
    params = plan.get("params") if isinstance(plan.get("params"), dict) else {}
    # Keep the full approved budget (including maxCostFen) in the durable RPC
    # digest. Financial ceilings are enforced by the control-plane ledger;
    # pass only the three execution limits to the strict OS backend.
    execution_budget = {name: budget[name] for name in ("cpuSeconds", "memoryMb", "maxToolCalls")}
    if config.sandbox_policy == A1_BROKER_POLICY:
        if params.get("execution") != "a1":
            raise RpcError(422, "a1_broker_execution_type_invalid")
        scientific = plan.pop("_scientificData", None)
        scientific_store = None
        approved_inputs = {}
        output_files = []
        context = None
        if scientific is not None:
            if not config.a1_data_enabled:
                raise RpcError(422, "input_staging_adapter_unavailable")
            try:
                worker_dir = str(Path(__file__).resolve().parent)
                if worker_dir not in sys.path:
                    sys.path.insert(0, worker_dir)
                from scientific_data import ScientificDataStore
                scientific_store = ScientificDataStore(config.data_path)
                context = scientific["stagedInputs"]
                approved_inputs = scientific_store.resolve(context, scientific["inputReceipts"])
                output_files = scientific["outputFiles"]
            except Exception as error:
                code = getattr(error, "code", "scientific_input_unavailable")
                raise RpcError(422, code if isinstance(code, str) else "scientific_input_unavailable") from None
        runner = control_runner()
        r_runtime = _configured_r_runtime(config)
        try:
            result = runner.execute_controlled(plan, execution_budget, tool_sandbox_config(config), config.a1_broker_client_config,
                                               run_id, revision, config.data_path, approved_inputs=approved_inputs,
                                               output_files=output_files, scientific_store=scientific_store,
                                               scientific_context=context,
                                               rscript=r_runtime[0] if r_runtime else None,
                                               r_runtime_root=r_runtime[1] if r_runtime else None)
            return {**result, "status": "completed", "completed": True}
        except runner.SandboxError as error:
            proof = getattr(error, "cleanup_verified", False) is True
            if error.code == "sandbox_cleanup_unverified":
                raise RpcError(409, "execution_outcome_unknown") from None
            if error.code == "sandbox_cancelled":
                if not proof:
                    raise RpcError(409, "execution_outcome_unknown") from None
                raise RpcError(409, "execution_cancelled", cleanup_verified=True) from None
            raise RpcError(502, error.code, cleanup_verified=proof) from None
    if config.sandbox_policy == TOOL_SANDBOX_POLICY:
        if params.get("execution") != "reviewed-upstream-tool":
            raise RpcError(503, "a1_model_execution_requires_separate_broker")
        tool = params.get("reviewedTool")
        args = params.get("biomniArgs")
        if tool not in ("find_restriction_sites", "pcr_simple") or not isinstance(args, dict):
            raise RpcError(422, "sandbox_tool_not_allowed")
        backend = sandbox_backend()
        try:
            return backend.execute_reviewed(tool, args, execution_budget, tool_sandbox_config(config), f"{run_id}:{revision}")
        except backend.SandboxError as error:
            if error.code == "sandbox_cleanup_unverified":
                raise RpcError(409, "execution_outcome_unknown") from None
            if error.code == "sandbox_cancelled":
                raise RpcError(409, "execution_cancelled", cleanup_verified=True) from None
            raise RpcError(503 if error.code.endswith("unavailable") else 502, error.code, cleanup_verified=True) from None
    goal = params.get("goal") or params.get("prompt") or plan.get("goal")
    if not isinstance(goal, str) or not goal.strip() or len(goal) > 10_000:
        raise RpcError(422, "approved_plan_prompt_missing")
    if not A1_TOOL_CALL_COUNTER_SUPPORTED:
        raise RpcError(503, "tool_call_budget_enforcement_unavailable")
    if not A1_PROCESS_TREE_EXIT_PROVEN:
        raise RpcError(503, "process_tree_termination_unavailable")
    request = {"goal": goal.strip(), "runId": run_id, "dataPath": str(config.data_path), "sourceRoot": str(config.source_root), "budget": budget}
    with tempfile.TemporaryDirectory(prefix="biomni-agent-") as temp_dir:
        workdir = Path(temp_dir)
        stdin_path = workdir / "request.json"
        stdin_path.write_text(json.dumps(request, ensure_ascii=False), encoding="utf-8")
        with stdin_path.open("rb") as stdin:
            # Never pass the source tree through PYTHONPATH: Python imports
            # sitecustomize before this child can verify and add sourceRoot.
            env = {k: v for k, v in os.environ.items() if k in A1_CHILD_ENV_ALLOWLIST}
            env.update({"BIOMNI_DATA_PATH": str(config.data_path), "HOME": str(workdir), "TMPDIR": str(workdir), "PYTHONDONTWRITEBYTECODE": "1"})
            try:
                executor_path = str(Path(__file__).resolve().parent / "a1_executor.py")
                argv = _isolation_argv(executor_path)
                if argv is None:
                    raise RpcError(503, "process_tree_termination_unavailable")
                child = subprocess.Popen(
                    argv,
                    # Keep A1's optional load_dotenv(".env") away from the
                    # application checkout and any operator credential files.
                    cwd=workdir,
                    env=env,
                    stdin=stdin,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    start_new_session=True,
                    close_fds=True,
                )
                key = f"{run_id}:{revision}"
                with _PROCESS_LOCK:
                    _ACTIVE_PROCESSES[key] = child
                    if key in _CANCELLED_KEYS:
                        child.kill()
                stdout_capture = bytearray()
                stderr_capture = bytearray()
                output_limit_hit = threading.Event()

                def drain_bounded(pipe: Any, capture: bytearray) -> None:
                    while True:
                        chunk = pipe.read(65_536)
                        if not chunk:
                            return
                        room = MAX_LOG_BYTES_PER_STREAM - len(capture)
                        if room > 0:
                            capture.extend(chunk[:room])
                        if len(chunk) > room and not output_limit_hit.is_set():
                            output_limit_hit.set()
                            try:
                                os.killpg(child.pid, signal.SIGKILL)
                            except OSError:
                                child.kill()

                readers = [
                    threading.Thread(target=drain_bounded, args=(child.stdout, stdout_capture), daemon=True),
                    threading.Thread(target=drain_bounded, args=(child.stderr, stderr_capture), daemon=True),
                ]
                for reader in readers:
                    reader.start()
                code = child.wait(timeout=min(config.execution_timeout, budget["cpuSeconds"]))
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except OSError:
                    child.kill()
                child.wait(timeout=5)
                raise RpcError(504, "a1_execution_timeout") from None
            except OSError:
                raise RpcError(503, "a1_process_start_failed") from None
            finally:
                if "child" in locals() and child is not None:
                    # A1 must not leave background descendants holding the
                    # bounded log pipes open after the main process exits.
                    readers = locals().get("readers", [])
                    for reader in readers:
                        reader.join(timeout=0.1)
                    if any(reader.is_alive() for reader in readers):
                        try:
                            os.killpg(child.pid, signal.SIGKILL)
                        except OSError:
                            pass
                        for reader in readers:
                            reader.join(timeout=5)
                    for pipe in (child.stdout, child.stderr):
                        if pipe is not None:
                            pipe.close()
                with _PROCESS_LOCK:
                    _ACTIVE_PROCESSES.pop(f"{run_id}:{revision}", None)
                    _CANCELLED_KEYS.discard(f"{run_id}:{revision}")
        if output_limit_hit.is_set():
            raise RpcError(502, "a1_logs_too_large")
        output = bytes(stdout_capture)
        if len(output) > MAX_RESULT_BYTES:
            raise RpcError(502, "a1_result_too_large")
        if code == 2:
            # Child observed more code-execution rounds than maxToolCalls and
            # terminated early via the counting hook (a1_executor.py).
            raise RpcError(502, "tool_call_budget_exceeded")
        if code != 0:
            raise RpcError(502, "a1_execution_failed")
        result = parse_result_marker(output)
        if result is None:
            raise RpcError(502, "a1_result_missing")
        enforce_tool_call_budget(result.get("toolCalls"), budget)
        return {"status": "completed", "text": result["text"][:MAX_RESULT_BYTES], "artifacts": []}


Executor = Callable[[dict[str, Any], dict[str, int], Config, str, int], dict[str, Any]]


def _authorized_dispatch_module():
    name = 'a1_authorized_dispatch'
    if name not in sys.modules:
        spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name('a1_authorized_dispatch.py'))
        if spec is None or spec.loader is None:
            raise RpcError(503, 'authorized_dispatch_unavailable')
        worker_dir = str(Path(__file__).resolve().parent)
        if worker_dir not in sys.path:
            sys.path.insert(0, worker_dir)
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
    return sys.modules[name]


class RpcApplication:
    def __init__(self, config: Config, executor: Executor = execute_a1, preflight_fn: Callable[[Config], None] = preflight,
                 cancel_executor: Callable[[str], None] | None = None, *, docker_backend: Any = None, authorized_gateway: Any = None):
        self.config = config
        if authorized_gateway is not None and type(authorized_gateway) is not _authorized_dispatch_module().GuardianAuthorizedGateway:
            raise ValueError("authorized_gateway_invalid")
        self.authorized_gateway = authorized_gateway
        if config.sandbox_policy == A1_DOCKER_POLICY:
            # Do not let independent injection replace either mandatory common
            # preflight or one half of the paired Docker backend.
            if executor is not execute_a1 or preflight_fn is not preflight or cancel_executor is not None:
                raise ValueError("docker_backend_independent_injection_forbidden")
            self.executor = getattr(docker_backend, "execute", None)
            self.cancel_executor = getattr(docker_backend, "cancel", None)
            self.preflight_fn = lambda value: docker_preflight(value, docker_backend)
        else:
            if docker_backend is not None:
                raise ValueError("docker_backend_policy_mismatch")
            self.executor = executor
            self.preflight_fn = preflight_fn
            # Trusted seam; handler must be bounded and idempotent.
            self.cancel_executor = cancel_executor
        self._sweep_lock = threading.Lock()
        self._last_sweep_at = 0.0
        self._init_db()

    def _loopback_data_plane(self) -> bool:
        worker_dir = str(Path(__file__).resolve().parent)
        if worker_dir not in sys.path:
            sys.path.insert(0, worker_dir)
        from a1_authorized_data_plane import loopback_ready, selection
        chosen = selection()
        if chosen == "invalid":
            raise RpcError(503, "authorized_data_plane_invalid")
        if chosen != "loopback":
            return False
        if not loopback_ready(self.config.a1_data_enabled, self.config.data_path):
            raise RpcError(503, "scientific_data_store_unavailable")
        return True

    def _authorized_replay(self, idempotency_key: str, digest: str) -> tuple[int, dict[str, Any]] | None:
        with closing(self._connect()) as db:
            row = db.execute("SELECT * FROM rpc_run WHERE idempotency_key=?", (idempotency_key,)).fetchone()
        if row is None:
            return None
        if row["request_digest"] != digest:
            raise RpcError(409, "idempotency_payload_mismatch")
        if row["status"] == "completed" and row["response_json"]:
            return 200, _public_response(json.loads(row["response_json"]))
        raise RpcError(409, "execution_in_progress")

    def _store_authorized_result(self, idempotency_key: str, digest: str, result: dict[str, Any]) -> dict[str, Any]:
        body = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
        now = time.time()
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT status, request_digest, response_json FROM rpc_run WHERE idempotency_key=?", (idempotency_key,)).fetchone()
            if row is None:
                db.execute(
                    "INSERT INTO rpc_run (idempotency_key, request_digest, status, response_json, error_code, started_at, updated_at)"
                    " VALUES (?, ?, 'completed', ?, NULL, ?, ?)",
                    (idempotency_key, digest, body, now, now))
            elif row["request_digest"] != digest:
                db.execute("ROLLBACK")
                raise RpcError(409, "idempotency_payload_mismatch")
            elif row["status"] == "completed" and row["response_json"]:
                body = row["response_json"]
            else:
                db.execute("ROLLBACK")
                raise RpcError(409, "execution_in_progress")
            db.execute("COMMIT")
        return json.loads(body)

    def _dispatch_loopback(self, clean: dict[str, Any], envelope: dict[str, Any], idempotency_key: str) -> tuple[int, dict[str, Any]]:
        digest = envelope["requestDigest"]
        replay = self._authorized_replay(idempotency_key, digest)
        if replay is not None:
            return replay
        worker_dir = str(Path(__file__).resolve().parent)
        if worker_dir not in sys.path:
            sys.path.insert(0, worker_dir)
        from a1_control_adapter import A1ControlError
        from a1_control_main import decide_authorized_dispatch
        try:
            result = decide_authorized_dispatch({
                "executionProtocol": "authorized-data-plane-v1",
                "runId": clean["runId"], "revision": clean["revision"], "inputHash": clean["inputHash"],
                "plan": clean["plan"], "stagedInputs": clean["stagedInputs"], "inputReceipts": clean["inputReceipts"],
                "dataRoot": str(self.config.data_path),
                "timeoutSeconds": min(30, int(clean["budget"]["cpuSeconds"])),
            })
        except A1ControlError as error:
            status = 503 if error.code.endswith("unavailable") or error.code == "authorized_dispatch_unavailable" else 422
            raise RpcError(status, error.code) from None
        stored = self._store_authorized_result(idempotency_key, digest, result)
        for key, value in {"runId": clean["runId"], "revision": clean["revision"], "requestDigest": digest, "dispatchId": envelope["dispatchId"]}.items():
            stored.setdefault(key, value)
        return 200, _public_response(stored)

    def authorized_execute(self, raw, headers, idempotency_key):
        plane = self._loopback_data_plane()
        if self.authorized_gateway is None and not plane:
            raise RpcError(503, 'authorized_dispatch_unavailable')
        module = _authorized_dispatch_module()
        try:
            payload = module.parse_json(raw)
            if type(payload) is not dict or set(payload) - {'runId','revision','inputHash','plan','budget','stagedInputs','inputReceipts'}:
                raise RpcError(400, 'authorized_request_invalid')
            clean = validate_request(payload, idempotency_key, self.config, scientific=True if plane else None)
            if (clean['plan'].get('params') or {}).get('execution') != 'a1':
                raise RpcError(422, 'authorized_execution_type_invalid')
            envelope = module.envelope_from_headers(headers, clean)
            if plane:
                # Local vault + bubblewrap. Do not forward this request to a
                # non-loopback broker or to a guardian that cannot mount inputs.
                return self._dispatch_loopback(clean, envelope, idempotency_key)
            # No v1 executor, local running-row claim, projection or Node bearer.
            result = self.authorized_gateway.execute(envelope, clean)
            for key, value in {'runId':clean['runId'],'revision':clean['revision'],'requestDigest':envelope['requestDigest'],'dispatchId':envelope['dispatchId']}.items():
                if result.get(key) != value:
                    raise RpcError(409, 'authorized_response_mismatch')
            return 202, result
        except module.AuthorizedDispatchError as error:
            raise RpcError(503, error.code) from None

    def authorized_control(self, method, run_id, idempotency_key):
        if self.authorized_gateway is None:
            raise RpcError(503, 'authorized_dispatch_unavailable')
        revision = self._parse_run_revision(run_id, idempotency_key)
        module = _authorized_dispatch_module()
        try:
            locator = {'runId':run_id,'revision':revision}
            result = getattr(self.authorized_gateway, method)(locator)
            if result.get('runId') != run_id or result.get('revision') != revision:
                raise RpcError(409, 'authorized_response_mismatch')
            return (202 if method == 'stop' else 200), result
        except module.AuthorizedDispatchError as error:
            raise RpcError(503, error.code) from None

    def _connect(self) -> sqlite3.Connection:
        db = sqlite3.connect(self.config.db_path, timeout=30, isolation_level=None)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA busy_timeout=30000")
        return db

    def _init_db(self) -> None:
        self.config.db_path.parent.mkdir(parents=True, exist_ok=True)
        with closing(self._connect()) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS rpc_run (
                idempotency_key TEXT PRIMARY KEY,
                request_digest TEXT NOT NULL,
                status TEXT NOT NULL,
                response_json TEXT,
                error_code TEXT,
                started_at REAL NOT NULL,
                updated_at REAL NOT NULL,
                expires_at REAL
            )""")
            existing = {row["name"] for row in db.execute("PRAGMA table_info(rpc_run)").fetchall()}
            if "expires_at" not in existing:
                try:
                    db.execute("ALTER TABLE rpc_run ADD COLUMN expires_at REAL")
                except sqlite3.OperationalError:
                    pass  # Another process migrated the shared database first.

    def sweep_retention(self, now: float | None = None) -> dict[str, int]:
        """Retire tombstones past their window and reap outcome-bearing rows.

        Rows that stopped with an unfinished outcome or a recorded cancel intent
        are never reaped. Deleting them would recreate a claimable row and
        silently re-authorise an execution whose cancellation cannot be proven.
        """
        now = time.time() if now is None else now
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            expired = db.execute(
                "UPDATE rpc_run SET status='cancellation_retention_expired', error_code='cancellation_retention_expired', updated_at=? "
                "WHERE status='cancelled' AND expires_at IS NOT NULL AND expires_at<=?", (now, now)).rowcount
            reaped = db.execute(
                "DELETE FROM rpc_run WHERE expires_at IS NULL AND status IN ('completed','failed') AND updated_at<=?",
                (now - max(1, self.config.terminal_retention_seconds),)).rowcount
            db.execute("COMMIT")
        return {"expired": expired, "reaped": reaped}

    def _maybe_sweep_retention(self, now: float) -> None:
        with self._sweep_lock:
            if now - self._last_sweep_at < max(1, self.config.retention_sweep_seconds):
                return
            self._last_sweep_at = now
        try:
            # Maintenance is best effort. Expiry is also evaluated per row, so a
            # failed sweep cannot hand a retired tombstone back to an execution.
            self.sweep_retention(now)
        except sqlite3.Error:
            pass

    @staticmethod
    def _cancel_refusal_code(row: sqlite3.Row, now: float) -> str:
        """Return the refusal code that describes a durable cancellation row."""
        if row["status"] == "cancellation_retention_expired":
            return "cancellation_retention_expired"
        if row["status"] != "cancelled":
            return "execution_cancelled"
        expires_at = row["expires_at"] if "expires_at" in row.keys() else None
        if expires_at is not None and float(expires_at) <= now:
            return "cancellation_retention_expired"
        return "execution_cancelled"

    def authenticate(self, token: str | None) -> bool:
        return bool(token and self.config.token and hmac.compare_digest(token, self.config.token))

    @staticmethod
    def _parse_run_revision(run_id: str, idempotency_key: str) -> int:
        if not RUN_ID_RE.fullmatch(run_id) or not idempotency_key.startswith(f"{run_id}:"):
            raise RpcError(400, "invalid_run_request")
        suffix = idempotency_key[len(run_id) + 1:]
        if not suffix.isascii() or not suffix.isdigit():
            raise RpcError(400, "invalid_run_request")
        revision = int(suffix)
        if not 1 <= revision <= 1_000_000 or idempotency_key != f"{run_id}:{revision}":
            raise RpcError(400, "invalid_run_request")
        return revision

    def get_status(self, run_id: str, idempotency_key: str) -> tuple[int, dict[str, Any]]:
        revision = self._parse_run_revision(run_id, idempotency_key)
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM rpc_run WHERE idempotency_key=?", (idempotency_key,)).fetchone()
            if row is None:
                db.execute("ROLLBACK")
                raise RpcError(404, "execution_not_found")
            now = time.time()
            status = row["status"]
            if status in {"cancelled", "cancellation_retention_expired"}:
                refusal = self._cancel_refusal_code(row, now)
                status = "cancelled" if refusal == "execution_cancelled" else refusal
                error_code = refusal
            elif status == "cancel_requested" and now - float(row["updated_at"]) > self.config.execution_timeout + 30:
                db.execute("UPDATE rpc_run SET status='execution_unknown', error_code='execution_outcome_unknown', updated_at=? WHERE idempotency_key=? AND status='cancel_requested'", (now, idempotency_key))
                status = "execution_unknown"
                error_code = "execution_outcome_unknown"
            else:
                error_code = row["error_code"]
            db.execute("COMMIT")
        result: dict[str, Any] = {
            "runId": run_id,
            "revision": revision,
            "requestDigest": row["request_digest"],
            "status": status,
        }
        if error_code:
            result["errorCode"] = error_code
        if status in {"completed", "failed", "cancelled", "cancellation_retention_expired"}:
            result["endedAt"] = datetime.fromtimestamp(float(row["updated_at"]), timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")
        if status in {"failed", "cancelled", "cancellation_retention_expired"} and row["response_json"]:
            try:
                proof = json.loads(row["response_json"])
                if isinstance(proof, dict) and proof.get("cleanupVerified") is True:
                    result["cleanupVerified"] = True
            except (ValueError, TypeError):
                pass
        if status == "completed":
            if not row["response_json"]:
                raise RpcError(409, "execution_outcome_unknown")
            result["response"] = _public_response(json.loads(row["response_json"]))
        return 200, result

    def execute(self, payload: dict[str, Any], idempotency_key: str) -> tuple[int, dict[str, Any]]:
        _require_online_a1_grant(self.config)
        self.preflight_fn(self.config)
        clean = validate_request(payload, idempotency_key, self.config)
        _require_online_a1_grant(self.config, clean)
        request_digest = canonical_digest(clean)
        deadline = time.monotonic() + self.config.duplicate_wait
        while True:
            with _PROCESS_LOCK:
                cancelled_unrecorded = idempotency_key in _CANCEL_WRITE_FAILED
            if cancelled_unrecorded:
                # A cancellation for this run could not be persisted, so nothing
                # durable stands between this claim and the operator's intent.
                raise RpcError(503, "cancellation_storage_unavailable")
            now = time.time()
            try:
                with closing(self._connect()) as db:
                    db.execute("BEGIN IMMEDIATE")
                    row = db.execute("SELECT * FROM rpc_run WHERE idempotency_key=?", (idempotency_key,)).fetchone()
                    if row is None:
                        db.execute(
                            "INSERT INTO rpc_run (idempotency_key, request_digest, status, response_json, error_code, started_at, updated_at)"
                            " VALUES (?, ?, 'running', NULL, NULL, ?, ?)", (idempotency_key, request_digest, now, now))
                        db.execute("COMMIT")
                        break
                    if row["request_digest"] != request_digest:
                        db.execute("ROLLBACK")
                        raise RpcError(409, "idempotency_payload_mismatch")
                    if row["status"] == "completed":
                        db.execute("COMMIT")
                        return 200, _public_response(json.loads(row["response_json"]))
                    if row["status"] == "failed":
                        db.execute("COMMIT")
                        raise RpcError(502, row["error_code"] or "a1_execution_failed")
                    if row["status"] in {"cancelled", "cancellation_retention_expired"}:
                        db.execute("COMMIT")
                        raise RpcError(409, self._cancel_refusal_code(row, now))
                    if row["status"] == "cancel_requested":
                        if now - float(row["updated_at"]) > self.config.execution_timeout + 30:
                            db.execute("UPDATE rpc_run SET status='execution_unknown', error_code='execution_outcome_unknown', updated_at=? WHERE idempotency_key=? AND status='cancel_requested'", (now, idempotency_key))
                            db.execute("COMMIT")
                            raise RpcError(409, "execution_outcome_unknown")
                        db.execute("COMMIT")
                        raise RpcError(409, "execution_cancellation_pending")
                    if row["status"] == "execution_unknown":
                        db.execute("COMMIT")
                        raise RpcError(409, "execution_outcome_unknown")
                    if now - float(row["started_at"]) > self.config.execution_timeout + 30:
                        db.execute(
                            "UPDATE rpc_run SET status='execution_unknown', error_code='execution_outcome_unknown', updated_at=? WHERE idempotency_key=? AND status='running'",
                            (now, idempotency_key),
                        )
                        db.execute("COMMIT")
                        raise RpcError(409, "execution_outcome_unknown")
                    db.execute("COMMIT")
            except sqlite3.Error:
                # Without durable claim state we cannot bound concurrency or
                # prove a duplicate, so refuse instead of starting the run.
                raise RpcError(503, "execution_storage_unavailable") from None
            if time.monotonic() >= deadline:
                raise RpcError(409, "execution_in_progress")
            time.sleep(0.1)

        try:
            plan = dict(clean["plan"])
            if "stagedInputs" in clean:
                params = plan.get("params") if isinstance(plan.get("params"), dict) else {}
                worker_dir = str(Path(__file__).resolve().parent)
                if worker_dir not in sys.path:
                    sys.path.insert(0, worker_dir)
                from scientific_data import normalize_context, output_names
                plan["_scientificData"] = {
                    "stagedInputs": normalize_context(clean["stagedInputs"], clean["runId"], clean["revision"], clean["inputHash"], params),
                    "inputReceipts": [{"receiptId": item["receiptId"], "identityDigest": item["identityDigest"]}
                                       for item in clean["inputReceipts"]],
                    "outputFiles": output_names(params),
                }
            try:
                result = self.executor(plan, clean["budget"], self.config, clean["runId"], clean["revision"])
            except BaseException:
                if self.config.sandbox_policy == A1_DOCKER_POLICY:
                    # No backend exception, even a claimed cleanup proof, is
                    # sufficient to turn an unverified execution into failure.
                    raise RpcError(409, "execution_outcome_unknown") from None
                raise
            if self.config.sandbox_policy == A1_DOCKER_POLICY:
                # The Docker backend lacks verified A1-level cleanup and result
                # publication; no return value is yet sufficient for success.
                raise RpcError(409, "execution_outcome_unknown")
            response_body = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
            if len(response_body.encode("utf-8")) > MAX_RESULT_BYTES:
                raise RpcError(502, "a1_result_too_large")
        except RpcError as error:
            with closing(self._connect()) as db:
                db.execute("BEGIN IMMEDIATE")
                row = db.execute("SELECT status FROM rpc_run WHERE idempotency_key=? AND request_digest=?", (idempotency_key, request_digest)).fetchone()
                if error.code == "execution_outcome_unknown":
                    db.execute("UPDATE rpc_run SET status='execution_unknown', error_code='execution_outcome_unknown', updated_at=? WHERE idempotency_key=? AND request_digest=? AND status IN ('running','cancel_requested')", (time.time(), idempotency_key, request_digest))
                    db.execute("COMMIT")
                    raise RpcError(409, "execution_outcome_unknown") from None
                proof_json = json.dumps({"cleanupVerified": True}) if error.cleanup_verified else None
                if row and row["status"] == "cancel_requested" and error.code == "execution_cancelled" and error.cleanup_verified and self.config.sandbox_policy in {TOOL_SANDBOX_POLICY, A1_BROKER_POLICY}:
                    db.execute("UPDATE rpc_run SET status='cancelled', error_code='execution_cancelled', response_json=?, updated_at=? WHERE idempotency_key=? AND status='cancel_requested'", (proof_json, time.time(), idempotency_key))
                    db.execute("COMMIT")
                    raise RpcError(409, "execution_cancelled") from None
                if row and row["status"] == "cancel_requested":
                    db.execute("UPDATE rpc_run SET status='execution_unknown', error_code='execution_outcome_unknown', updated_at=? WHERE idempotency_key=? AND status='cancel_requested'", (time.time(), idempotency_key))
                    db.execute("COMMIT")
                    raise RpcError(409, "execution_outcome_unknown") from None
                if row and row["status"] == "execution_unknown":
                    db.execute("COMMIT")
                    raise RpcError(409, "execution_outcome_unknown") from None
                db.execute("UPDATE rpc_run SET status='failed', error_code=?, response_json=?, updated_at=? WHERE idempotency_key=? AND request_digest=? AND status='running'", (error.code, proof_json, time.time(), idempotency_key, request_digest))
                db.execute("COMMIT")
            raise
        except Exception:
            with closing(self._connect()) as db:
                db.execute("BEGIN IMMEDIATE")
                row = db.execute("SELECT status FROM rpc_run WHERE idempotency_key=? AND request_digest=?", (idempotency_key, request_digest)).fetchone()
                if self.config.sandbox_policy in {TOOL_SANDBOX_POLICY, A1_BROKER_POLICY, A1_DOCKER_POLICY}:
                    # An unexpected implementation/exception-type failure is
                    # not proof that an isolated process tree stopped.
                    db.execute("UPDATE rpc_run SET status='execution_unknown', error_code='execution_outcome_unknown', response_json=NULL, updated_at=? WHERE idempotency_key=? AND request_digest=? AND status IN ('running','cancel_requested')", (time.time(), idempotency_key, request_digest))
                    db.execute("COMMIT")
                    raise RpcError(409, "execution_outcome_unknown") from None
                if row and row["status"] == "cancel_requested":
                    db.execute("UPDATE rpc_run SET status='execution_unknown', error_code='execution_outcome_unknown', updated_at=? WHERE idempotency_key=? AND status='cancel_requested'", (time.time(), idempotency_key))
                    db.execute("COMMIT")
                    raise RpcError(409, "execution_outcome_unknown") from None
                if row and row["status"] == "execution_unknown":
                    db.execute("COMMIT")
                    raise RpcError(409, "execution_outcome_unknown") from None
                db.execute("UPDATE rpc_run SET status='failed', error_code='a1_execution_failed', updated_at=? WHERE idempotency_key=? AND request_digest=? AND status='running'", (time.time(), idempotency_key, request_digest))
                db.execute("COMMIT")
            raise RpcError(502, "a1_execution_failed") from None
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT status FROM rpc_run WHERE idempotency_key=? AND request_digest=?", (idempotency_key, request_digest)).fetchone()
            if row and row["status"] == "cancel_requested":
                db.execute("UPDATE rpc_run SET status='execution_unknown', error_code='execution_outcome_unknown', updated_at=? WHERE idempotency_key=? AND status='cancel_requested'", (time.time(), idempotency_key))
                db.execute("COMMIT")
                raise RpcError(409, "execution_outcome_unknown")
            if row and row["status"] == "execution_unknown":
                db.execute("COMMIT")
                raise RpcError(409, "execution_outcome_unknown")
            changed = db.execute("UPDATE rpc_run SET status='completed', response_json=?, error_code=NULL, updated_at=? WHERE idempotency_key=? AND request_digest=? AND status='running'", (response_body, time.time(), idempotency_key, request_digest)).rowcount
            db.execute("COMMIT")
            if changed != 1:
                raise RpcError(409, "execution_outcome_unknown")
        return 200, _public_response(json.loads(response_body))

    def _scientific_store(self):
        # Tool-sandbox data-only mode is main's explicit BIOMNI_A1_DATA_ONLY gate.
        # The loopback plane is a separate default-off env and does not turn that on.
        data_only = self.config.sandbox_policy == TOOL_SANDBOX_POLICY and self.config.a1_data_only
        if not self._loopback_data_plane() and ((self.config.sandbox_policy != A1_BROKER_POLICY and not data_only) or not self.config.a1_data_enabled):
            raise RpcError(404, "scientific_data_unavailable")
        try:
            worker_dir = str(Path(__file__).resolve().parent)
            if worker_dir not in sys.path:
                sys.path.insert(0, worker_dir)
            from scientific_data import ScientificDataStore
            return ScientificDataStore(self.config.data_path)
        except Exception:
            raise RpcError(503, "scientific_data_store_unavailable") from None

    def upload_scientific_input(self, run_id: str, revision: int, file_id: str, metadata: dict, stream, length: int) -> dict:
        store = self._scientific_store()
        if metadata.get("runId") != run_id or metadata.get("revision") != revision or metadata.get("fileId") != file_id:
            raise RpcError(422, "scientific_input_context_mismatch")
        try:
            return store.upload(metadata, stream, length)
        except Exception as error:
            code = getattr(error, "code", "scientific_upload_failed")
            raise RpcError(422, code if isinstance(code, str) else "scientific_upload_failed") from None

    def open_scientific_artifact(self, run_id: str, revision: int, receipt_id: str, digest: str):
        store = self._scientific_store()
        key = f"{run_id}:{revision}"
        with closing(self._connect()) as db:
            row = db.execute("SELECT status,response_json FROM rpc_run WHERE idempotency_key=?", (key,)).fetchone()
        if row is None or row["status"] != "completed" or not row["response_json"]:
            raise RpcError(404, "scientific_artifact_unavailable")
        try:
            response = json.loads(row["response_json"])
            artifacts = response.get("artifacts", []) if isinstance(response, dict) else []
            descriptor = next((item for item in artifacts if isinstance(item, dict) and
                               item.get("uri") == f"biomni-rpc-artifact:{receipt_id}:{digest}"), None)
            if descriptor is None:
                raise RpcError(404, "scientific_artifact_unavailable")
            stream = store.open_artifact(run_id, revision, descriptor, receipt_id, digest)
            return stream, descriptor
        except RpcError:
            raise
        except Exception:
            raise RpcError(404, "scientific_artifact_unavailable") from None

    def cancel(self, run_id: str, idempotency_key: str, request_digest: str | None = None) -> tuple[int, dict[str, Any]]:
        self._parse_run_revision(run_id, idempotency_key)
        if request_digest is not None and not CANONICAL_HASH_RE.fullmatch(request_digest):
            raise RpcError(400, "invalid_request_digest")
        now = time.time()
        self._maybe_sweep_retention(now)
        try:
            return self._cancel_recorded(run_id, idempotency_key, request_digest, now)
        except sqlite3.Error:
            # Storage is unavailable, so no tombstone exists to refuse a late
            # execution. Block the key for as long as this process lives rather
            # than report a cancellation that cannot be proven later.
            with _PROCESS_LOCK:
                _CANCEL_WRITE_FAILED.add(idempotency_key)
            raise RpcError(503, "cancellation_storage_unavailable") from None

    def _cancel_recorded(self, run_id: str, idempotency_key: str, request_digest: str | None, now: float) -> tuple[int, dict[str, Any]]:
        with closing(self._connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT status,request_digest,expires_at FROM rpc_run WHERE idempotency_key=?", (idempotency_key,)).fetchone()
            if row is None:
                if request_digest is None:
                    db.execute("ROLLBACK")
                    raise RpcError(404, "execution_not_found")
                expires_at = now + max(1, self.config.tombstone_retention_seconds)
                db.execute(
                    "INSERT INTO rpc_run (idempotency_key, request_digest, status, response_json, error_code, started_at, updated_at, expires_at)"
                    " VALUES (?, ?, 'cancelled', ?, 'execution_cancelled', ?, ?, ?)",
                    (idempotency_key, request_digest, json.dumps({"cleanupVerified": True}), now, now, expires_at))
                db.execute("COMMIT")
                with _PROCESS_LOCK:
                    _CANCEL_WRITE_FAILED.discard(idempotency_key)
                return 200, {"status": "cancelled", "cleanupVerified": True}
            if request_digest is not None and not hmac.compare_digest(row["request_digest"], request_digest):
                db.execute("ROLLBACK")
                raise RpcError(409, "idempotency_payload_mismatch")
            if row["status"] in {"completed", "cancelled", "cancellation_retention_expired"}:
                if row["status"] == "completed":
                    db.execute("ROLLBACK")
                    raise RpcError(409, "execution_already_completed")
                code = self._cancel_refusal_code(row, now)
                db.execute("COMMIT")
                if code != "execution_cancelled":
                    # The tombstone retired; re-arming it would silently extend a
                    # cancellation window that its own policy already closed.
                    raise RpcError(409, code)
                return 200, {"status": "cancelled"}
            if row["status"] == "execution_unknown":
                db.execute("ROLLBACK")
                raise RpcError(409, "execution_outcome_unknown")
            if row["status"] == "failed":
                db.execute("ROLLBACK")
                raise RpcError(409, "execution_already_finished")
            if row["status"] == "running":
                db.execute("UPDATE rpc_run SET status='cancel_requested', error_code='cancel_requested', updated_at=? WHERE idempotency_key=? AND status='running'", (now, idempotency_key))
            db.execute("COMMIT")
            with _PROCESS_LOCK:
                _CANCEL_WRITE_FAILED.discard(idempotency_key)
        with _PROCESS_LOCK:
            _CANCELLED_KEYS.add(idempotency_key)
            child = _ACTIVE_PROCESSES.get(idempotency_key)
            if self.config.sandbox_policy == TOOL_SANDBOX_POLICY:
                backend = sandbox_backend()
                try:
                    backend.cancel(idempotency_key)
                except backend.SandboxError:
                    with closing(self._connect()) as db:
                        db.execute("UPDATE rpc_run SET status='execution_unknown', error_code='execution_outcome_unknown', updated_at=? WHERE idempotency_key=?", (time.time(), idempotency_key))
                    raise RpcError(409, "execution_outcome_unknown") from None
            if self.config.sandbox_policy == A1_BROKER_POLICY and self.cancel_executor is None:
                runner = control_runner()
                try:
                    runner.cancel(idempotency_key)
                except runner.SandboxError:
                    with closing(self._connect()) as db:
                        db.execute("UPDATE rpc_run SET status='execution_unknown', error_code='execution_outcome_unknown', updated_at=? WHERE idempotency_key=?", (time.time(), idempotency_key))
                    raise RpcError(409, "execution_outcome_unknown") from None
            if child and child.poll() is None:
                try:
                    import signal
                    os.killpg(child.pid, signal.SIGKILL)
                except OSError:
                    child.kill()
        # An injected backend can wait for the execution thread. It must run
        # outside _PROCESS_LOCK, which that thread also needs during cleanup.
        if self.config.sandbox_policy in {A1_BROKER_POLICY, A1_DOCKER_POLICY} and self.cancel_executor is not None:
            try:
                self.cancel_executor(idempotency_key)
            except Exception:
                with closing(self._connect()) as db:
                    db.execute("UPDATE rpc_run SET status='execution_unknown', error_code='execution_outcome_unknown', updated_at=? WHERE idempotency_key=? AND status='cancel_requested'", (time.time(), idempotency_key))
                raise RpcError(409, "execution_outcome_unknown") from None
        if self.config.sandbox_policy == A1_DOCKER_POLICY and self.cancel_executor is None:
            with closing(self._connect()) as db:
                db.execute("UPDATE rpc_run SET status='execution_unknown', error_code='execution_outcome_unknown', updated_at=? WHERE idempotency_key=? AND status='cancel_requested'", (time.time(), idempotency_key))
            raise RpcError(409, "execution_outcome_unknown")
        return 202, {"status": "cancellation_requested"}


def make_handler(app: RpcApplication) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        server_version = "BiomniWorkerRPC/1"
        sys_version = ""

        def log_message(self, _format: str, *_args: Any) -> None:
            # Request data, tokens and model output must never enter access logs.
            return

        def _send(self, status: int, body: dict[str, Any]) -> None:
            encoded = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(encoded)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(encoded)

        def do_GET(self) -> None:
            path = urlsplit(self.path).path
            if path in {"/healthz", "/health"}:
                self._send(200, {"status": "ok"})
                return
            auth = self.headers.get("Authorization", "")
            token = auth[7:] if auth.startswith("Bearer ") else None
            if not app.authenticate(token):
                self._send(401, {"error": "unauthorized"})
                return
            authorized = re.fullmatch(r'/v2/authorized-runs/([0-9a-fA-F-]+)', urlsplit(self.path).path)
            if authorized:
                if len(self.headers.get_all('Authorization') or []) != 1 or len(self.headers.get_all('Idempotency-Key') or []) != 1:
                    self._send(400, {'error':'authorized_request_invalid'})
                    return
                try:
                    status, result = app.authorized_control('status', authorized.group(1), self.headers.get('Idempotency-Key',''))
                except RpcError as error:
                    self._send(error.status, {'error':error.code})
                    return
                self._send(status, result)
                return
            artifact_match = re.fullmatch(r"/v1/approved-runs/([0-9a-fA-F-]+)/artifacts/(\d+)/([0-9a-fA-F-]+)", path)
            if artifact_match:
                digest = self.headers.get("X-Biomni-Artifact-Digest", "")
                if not HASH_RE.fullmatch(digest):
                    self._send(400, {"error": "scientific_artifact_invalid"})
                    return
                try:
                    stream, descriptor = app.open_scientific_artifact(artifact_match.group(1), int(artifact_match.group(2)), artifact_match.group(3), digest)
                    self.send_response(200)
                    self.send_header("Content-Type", descriptor["mediaType"])
                    self.send_header("Content-Length", str(descriptor["sizeBytes"]))
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    remaining = descriptor["sizeBytes"]
                    with stream:
                        while remaining:
                            block = stream.read(min(65_536, remaining))
                            if not block:
                                raise OSError("artifact truncated")
                            self.wfile.write(block)
                            remaining -= len(block)
                    return
                except RpcError as error:
                    self._send(error.status, {"error": error.code})
                    return
                except (OSError, ValueError, KeyError):
                    self.close_connection = True
                    return
            match = re.fullmatch(r"/v1/approved-runs/([0-9a-fA-F-]+)", path)
            if not match:
                self._send(404, {"error": "not_found"})
                return
            idempotency_key = self.headers.get("Idempotency-Key", "")
            try:
                status, result = app.get_status(match.group(1), idempotency_key)
            except RpcError as error:
                self._send(error.status, {"error": error.code})
                return
            except sqlite3.Error:
                self._send(503, {"error": "storage_unavailable"})
                return
            self._send(status, result)

        def do_POST(self) -> None:
            path = urlsplit(self.path).path
            auth = self.headers.get("Authorization", "")
            token = auth[7:] if auth.startswith("Bearer ") else None
            if not app.authenticate(token):
                self._send(401, {"error": "unauthorized"})
                return
            if path == '/v2/authorized-runs/execute':
                lengths = self.headers.get_all('Content-Length') or []
                types = self.headers.get_all('Content-Type') or []
                if (len(lengths) != 1 or not lengths[0].isdigit() or not 0 < int(lengths[0]) <= MAX_BODY_BYTES
                        or self.headers.get_all('Transfer-Encoding') or self.headers.get_all('Content-Encoding')
                        or len(types) != 1 or not re.fullmatch(r'application/json(?:;\s*charset=utf-8)?', types[0], re.I)
                        or len(self.headers.get_all('Idempotency-Key') or []) != 1
                        or len(self.headers.get_all('Authorization') or []) != 1):
                    self.close_connection = True
                    self._send(400, {'error':'authorized_request_invalid'})
                    return
                try:
                    self.connection.settimeout(5)
                    raw = self.rfile.read(int(lengths[0]))
                    if len(raw) != int(lengths[0]):
                        raise RpcError(400, 'authorized_request_invalid')
                    status, result = app.authorized_execute(raw, self.headers, self.headers.get('Idempotency-Key', ''))
                except RpcError as error:
                    self.close_connection = True
                    self._send(error.status, {'error':error.code})
                    return
                except (OSError, ValueError):
                    self.close_connection = True
                    self._send(400, {'error':'authorized_request_invalid'})
                    return
                self._send(status, result)
                return
            upload_match = re.fullmatch(r"/v1/approved-runs/([0-9a-fA-F-]+)/inputs/(\d+)/([A-Za-z0-9_-]{1,62})", path)
            if upload_match:
                raw_length = self.headers.get("Content-Length", "")
                if not raw_length.isdigit() or int(raw_length) > MAX_SCIENTIFIC_INPUT_BYTES:
                    self._send(413, {"error": "request_too_large"})
                    return
                encoded = self.headers.get("X-Biomni-Input-Metadata", "")
                if not encoded:
                    # An absent header is a contract/deployment mismatch (the
                    # caller speaks another revision of this protocol), not a
                    # malformed payload. Reporting both as one code is what made
                    # a stale rpc process look like a base64 bug; keep them
                    # distinguishable so the next skew is a one-line diagnosis.
                    self._send(400, {"error": "scientific_input_metadata_missing"})
                    return
                if len(encoded) > 12_000:
                    self._send(400, {"error": "scientific_input_metadata_invalid"})
                    return
                try:
                    raw = base64.b64decode(encoded.encode("ascii"), validate=True)
                    metadata = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_json_object)
                    if not isinstance(metadata, dict):
                        raise ValueError
                    self.connection.settimeout(120)
                    result = app.upload_scientific_input(upload_match.group(1), int(upload_match.group(2)), upload_match.group(3), metadata, self.rfile, int(raw_length))
                except RpcError as error:
                    self.close_connection = True
                    self._send(error.status, {"error": error.code})
                    return
                except (ValueError, UnicodeDecodeError, json.JSONDecodeError, base64.binascii.Error):
                    self.close_connection = True
                    self._send(400, {"error": "scientific_input_metadata_invalid"})
                    return
                self.close_connection = True
                self._send(200, result)
                return
            if path != "/v1/approved-runs/execute":
                self._send(404, {"error": "not_found"})
                return
            raw_length = self.headers.get("Content-Length", "")
            if not raw_length.isdigit() or int(raw_length) > MAX_BODY_BYTES:
                self._send(413, {"error": "request_too_large"})
                return
            idempotency_key = self.headers.get("Idempotency-Key", "")
            try:
                payload = json.loads(self.rfile.read(int(raw_length)))
                status, result = app.execute(payload, idempotency_key)
            except RpcError as error:
                self._send(error.status, {"error": error.code})
                return
            except sqlite3.Error:
                self._send(503, {"error": "storage_unavailable"})
                return
            except (json.JSONDecodeError, UnicodeDecodeError):
                self._send(400, {"error": "invalid_json"})
                return
            self._send(status, result)

        def do_DELETE(self) -> None:
            parts = urlsplit(self.path).path.strip("/").split("/")
            auth = self.headers.get("Authorization", "")
            token = auth[7:] if auth.startswith("Bearer ") else None
            if not app.authenticate(token):
                self._send(401, {"error": "unauthorized"})
                return
            authorized = re.fullmatch(r'/v2/authorized-runs/([0-9a-fA-F-]+)', urlsplit(self.path).path)
            if authorized:
                if len(self.headers.get_all('Authorization') or []) != 1 or len(self.headers.get_all('Idempotency-Key') or []) != 1:
                    self._send(400, {'error':'authorized_request_invalid'})
                    return
                try:
                    status, result = app.authorized_control('stop', authorized.group(1), self.headers.get('Idempotency-Key',''))
                except RpcError as error:
                    self._send(error.status, {'error':error.code})
                    return
                self._send(status, result)
                return
            if len(parts) != 3 or parts[:2] != ["v1", "approved-runs"]:
                self._send(404, {"error": "not_found"})
                return
            digests = self.headers.get_all("X-Biomni-Request-Digest") or []
            if len(digests) > 1 or (digests and not CANONICAL_HASH_RE.fullmatch(digests[0])):
                self._send(400, {"error": "invalid_request_digest"})
                return
            try:
                status, result = app.cancel(parts[2], self.headers.get("Idempotency-Key", ""), digests[0] if digests else None)
            except RpcError as error:
                self._send(error.status, {"error": error.code})
                return
            except sqlite3.Error:
                self._send(503, {"error": "storage_unavailable"})
                return
            self._send(status, result)

        def log_request(self, *_args: Any, **_kwargs: Any) -> None:
            return

    return Handler


def configured_application(config: Config) -> RpcApplication:
    """Install only a server-configured guardian IPC gateway, never Node credentials.

    Absent configuration keeps authorized-v2 unavailable; partial or invalid
    configuration aborts startup rather than silently falling back to v1.
    The IPC transport rechecks directory/socket custody and peer UID on every call.
    """
    path = os.environ.get("BIOAGENT_AUTHORIZED_GUARDIAN_SOCKET")
    uid = os.environ.get("BIOAGENT_AUTHORIZED_GUARDIAN_UID")
    if path is None and uid is None:
        return RpcApplication(config)
    if (sys.platform != "linux" or not path or not uid
            or not path.startswith("/") or os.path.normpath(path) != path
            or not re.fullmatch(r"[0-9]+", uid)
            or not 0 < int(uid) <= 2147483647 or int(uid) == os.geteuid()):
        raise RpcError(503, "authorized_gateway_configuration_invalid")
    gateway = _authorized_dispatch_module().GuardianAuthorizedGateway(path, int(uid))
    return RpcApplication(config, authorized_gateway=gateway)


def serve() -> None:
    config = Config.from_env()
    if not config.token:
        raise SystemExit("BIOMNI_RPC_TOKEN must be configured")
    host = os.environ.get("BIOMNI_RPC_HOST", "127.0.0.1")
    port = int(os.environ.get("BIOMNI_RPC_PORT", "8765"))
    if host not in {"127.0.0.1", "::1", "localhost"} and not (os.environ.get("BIOMNI_RPC_TLS_CERT") and os.environ.get("BIOMNI_RPC_TLS_KEY")):
        raise SystemExit("non-loopback RPC binding requires TLS certificate and key")
    if config.sandbox_policy == TOOL_SANDBOX_POLICY:
        preflight(config)
        sandbox_backend().verify_fixed_tool_startup(tool_sandbox_config(config))
    elif config.sandbox_proc_mode != "private":
        raise RpcError(503, "sandbox_proc_mode_policy_invalid")
    server = ThreadingHTTPServer((host, port), make_handler(configured_application(config)))
    server.daemon_threads = True
    if host not in {"127.0.0.1", "::1", "localhost"}:
        import ssl
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.load_cert_chain(os.environ["BIOMNI_RPC_TLS_CERT"], os.environ["BIOMNI_RPC_TLS_KEY"])
        server.socket = context.wrap_socket(server.socket, server_side=True)
    server.serve_forever(poll_interval=0.5)


if __name__ == "__main__":
    serve()
