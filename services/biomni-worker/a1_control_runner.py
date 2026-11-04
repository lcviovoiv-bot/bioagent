"""Per-run trusted A1 controller boundary with aggregate cgroup accounting.

The controller has no provider key or proxy environment. It receives only a
private broker-client config path. Untrusted generated code is delegated by
the controller to payload cgroups below ``payloadCgroupRoot``.
"""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import threading
import time
import uuid
from typing import Any


_LOCK = threading.RLock()
_RUNS: dict[str, "_Lease"] = {}
_RUN_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)
_CONTROLLERS = ("cpu", "memory", "pids")
_OUTPUT_PREFIX = b"BIOMNI_RESULT:"
_CONTROL_ERROR_PREFIX = b"A1_CONTROL_ERROR:"
_CONTROL_ERROR_CODE = re.compile(r"[a-z0-9_]{1,80}\Z")
_APPROVED_TOOL_NAMES = {"find_restriction_sites", "pcr_simple"}
# Diagnostic marker the trusted controller prints on its own stderr. Only these
# codes are mapped back verbatim; an unexpected marker is preserved but flagged.
_KNOWN_CONTROL_ERROR_CODES = frozenset({
    # a1_control_main / a1_control_adapter (A1ControlError)
    "a1_agent_configuration_invalid", "a1_approved_tools_invalid",
    "a1_broker_client_cleanup_failed", "a1_broker_client_config_unavailable",
    "a1_broker_llm_dependency_unavailable", "a1_broker_llm_initialization_failed",
    "a1_broker_request_journal_unavailable", "a1_broker_scope_invalid",
    "a1_control_failed", "a1_control_request_invalid", "a1_control_state_not_empty",
    "a1_execution_adapter_already_installed", "a1_execution_adapter_unavailable",
    "a1_execution_arguments_rejected", "a1_execution_budget_exhausted",
    "a1_execution_budget_invalid", "a1_execution_callback_rejected",
    "a1_execution_protocol_invalid", "a1_execution_request_invalid",
    "a1_isolated_execution_failed", "a1_isolated_result_invalid",
    "a1_isolated_session_unavailable", "a1_output_manifest_invalid",
    "a1_parent_custom_functions_forbidden", "a1_r_runtime_configuration_invalid",
    "a1_request_invalid", "a1_result_too_large", "a1_run_id_invalid",
    "a1_artifact_destination_invalid", "a1_artifact_export_failed",
    "a1_artifact_integrity_failed", "a1_artifact_manifest_invalid",
    "a1_artifact_name_invalid", "a1_artifact_protocol_invalid",
    "a1_artifact_size_limit", "a1_artifact_stage_failed", "a1_artifact_type_invalid",
    "approved_plan_prompt_missing", "guardian_execution_session_required",
    "guardian_model_admission_required",
    # a1_sandbox_session (SessionError)
    "a1_input_alias_invalid", "a1_input_changed_during_snapshot",
    "a1_input_config_invalid", "a1_input_hash_invalid", "a1_input_hash_mismatch",
    "a1_input_snapshot_missing", "a1_input_too_large", "a1_input_unavailable",
    "a1_memfd_seal_failed", "a1_r_original_prefix_invalid", "a1_r_runtime_invalid",
    "a1_r_runtime_unavailable", "a1_r_system_tool_unavailable",
    "a1_sealed_memfd_unavailable", "a1_session_config_invalid",
    "a1_session_start_failed", "a1_session_start_timeout", "a1_source_lock_unavailable",
    "biomni_source_lock_mismatch", "execution_cancelled",
    "sandbox_budget_invalid", "sandbox_cleanup_unverified", "sandbox_cpu_limit",
    "sandbox_generated_code_failed", "sandbox_output_limit", "sandbox_result_invalid",
    "sandbox_runtime_layout_invalid", "sandbox_session_exited",
    "sandbox_session_wall_limit", "sandbox_timeout", "sandbox_tool_budget_exceeded",
    # sandbox_backend codes re-raised by SessionError(code)
    "sandbox_arguments_invalid", "sandbox_bwrap_unavailable", "sandbox_cancelled",
    "sandbox_cgroup_controllers_missing", "sandbox_cgroup_kill_unavailable",
    "sandbox_cgroup_membership_failed", "sandbox_cgroup_not_delegated",
    "sandbox_cgroup_not_mounted", "sandbox_cgroup_readback_failed",
    "sandbox_cgroup_setup_failed", "sandbox_cgroup_unavailable",
    "sandbox_cgroup_usage_unavailable", "sandbox_config_invalid",
    "sandbox_execution_failed", "sandbox_input_too_large", "sandbox_key_in_use",
    "sandbox_key_invalid", "sandbox_nonroot_posix_required", "sandbox_path_invalid",
    "sandbox_path_symlink", "sandbox_proc_mode_invalid",
    "sandbox_reviewed_tool_unavailable", "sandbox_runtime_unavailable",
    "sandbox_source_unavailable", "sandbox_startup_result_invalid",
    "sandbox_tool_failed", "sandbox_tool_not_allowed",
})


class SandboxError(Exception):
    def __init__(self, code: str, *, cleanup_verified: bool = False,
                 exit_code: int | None = None, stderr: str = "", unknown_code: bool = False):
        super().__init__(code)
        self.code = code
        self.cleanup_verified = cleanup_verified is True
        # Structured controller diagnostics. They are for logs and tests only:
        # the RPC layer must never echo controller stderr to a caller.
        self.exit_code = exit_code
        self.stderr = stderr
        self.unknown_code = unknown_code is True


class _Lease:
    def __init__(self):
        self.event = threading.Event()
        self.lock = threading.RLock()
        self.cgroup: Path | None = None
        self.process: subprocess.Popen | None = None
        self.cleanup_verified = False


def _backend():
    path = Path(__file__).with_name("sandbox_backend.py")
    name = "biomni_control_runner_backend"
    module = __import__("sys").modules.get(name)
    if module is None:
        spec = importlib.util.spec_from_file_location(name, path)
        if spec is None or spec.loader is None:
            raise SandboxError("sandbox_backend_unavailable")
        module = importlib.util.module_from_spec(spec)
        __import__("sys").modules[name] = module
        spec.loader.exec_module(module)
    return module


def _validate_request(plan: Any, budget: Any, config: Any, broker_client_path: Path,
                      run_id: str, revision: int, data_root: Path, approved_inputs: dict | None = None,
                      output_files: list[str] | None = None) -> tuple[str, str, dict[str, int], list[str], dict, list[str]]:
    if not isinstance(run_id, str) or not _RUN_ID.fullmatch(run_id):
        raise SandboxError("sandbox_run_id_invalid")
    if isinstance(revision, bool) or not isinstance(revision, int) or not 1 <= revision <= 1_000_000:
        raise SandboxError("sandbox_revision_invalid")
    if not isinstance(plan, dict) or not isinstance(plan.get("params"), dict):
        raise SandboxError("sandbox_plan_invalid")
    params = plan["params"]
    goal = params.get("goal", params.get("prompt"))
    if not isinstance(goal, str) or not goal.strip() or len(goal) > 10_000 or len(goal.encode("utf-8")) > 40_000:
        raise SandboxError("sandbox_goal_invalid")
    if (not isinstance(budget, dict) or set(budget) != {"cpuSeconds", "memoryMb", "maxToolCalls"}
            or any(isinstance(budget[name], bool) or not isinstance(budget[name], int) for name in budget)):
        raise SandboxError("sandbox_budget_invalid")
    # 500 matches Biomni's recursion_limit, which is the semantic ceiling the
    # Biomni gate freezes instead of a per-plan product cap. Frozen plans still
    # only ever reach 100 here, so this ceiling is not a loosening for them.
    if not 1 <= budget["cpuSeconds"] <= 3600 or not 16 <= budget["memoryMb"] <= 4096 or not 1 <= budget["maxToolCalls"] <= 500:
        raise SandboxError("sandbox_budget_invalid")
    if os.name != "posix" or not hasattr(os, "getuid"):
        raise SandboxError("sandbox_nonroot_posix_required")
    if config is None or getattr(config, "cgroup_root", None) is None:
        raise SandboxError("sandbox_cgroup_unavailable")
    broker_client_path = Path(os.path.abspath(broker_client_path))
    try:
        if any(part.is_symlink() for part in _path_components(broker_client_path)):
            raise SandboxError("sandbox_broker_client_config_unavailable")
        info = broker_client_path.stat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1 or info.st_size > 8192):
            raise SandboxError("sandbox_broker_client_config_unavailable")
    except SandboxError:
        raise
    except OSError:
        raise SandboxError("sandbox_broker_client_config_unavailable") from None
    data_root = Path(os.path.abspath(data_root))
    try:
        if any(part.is_symlink() for part in _path_components(data_root)):
            raise SandboxError("sandbox_data_root_unavailable")
        root_info = data_root.stat()
        if not stat.S_ISDIR(root_info.st_mode) or root_info.st_uid != os.getuid() or root_info.st_mode & 0o022:
            raise SandboxError("sandbox_data_root_unavailable")
    except SandboxError:
        raise
    except OSError:
        raise SandboxError("sandbox_data_root_unavailable")
    approved = _approved_tools(params)
    inputs = approved_inputs or {}
    if not isinstance(inputs, dict) or len(inputs) > 12:
        raise SandboxError("sandbox_input_config_invalid")
    normalized_inputs = {}
    vault_root = (data_root / "approved-inputs" / "objects").absolute()
    for alias, entry in inputs.items():
        if not isinstance(alias, str) or not re.fullmatch(r"f_[A-Za-z0-9_-]{1,62}", alias) or not isinstance(entry, tuple) or len(entry) != 2:
            raise SandboxError("sandbox_input_config_invalid")
        path, digest = Path(entry[0]).absolute(), entry[1]
        try:
            path.relative_to(vault_root)
            info = path.lstat()
            if path.is_symlink() or not path.is_file() or info.st_nlink != 1 or not re.fullmatch(r"[0-9a-f]{64}", digest):
                raise ValueError
        except (OSError, ValueError):
            raise SandboxError("sandbox_input_config_invalid") from None
        normalized_inputs[alias] = (str(path), digest)
    outputs = output_files or []
    if not isinstance(outputs, list) or len(outputs) > 16 or any(not isinstance(name, str) for name in outputs):
        raise SandboxError("sandbox_output_manifest_invalid")
    return goal.strip(), str(broker_client_path), {key: budget[key] for key in budget}, approved, normalized_inputs, outputs


def _validate_operator_r_runtime(rscript: Path | None, runtime_root: Path | None) -> tuple[str, str] | None:
    """Validate trusted process configuration; never read paths from a plan."""
    if rscript is None and runtime_root is None:
        return None
    if rscript is None or runtime_root is None or not rscript.is_absolute() or not runtime_root.is_absolute():
        raise SandboxError("a1_r_runtime_configuration_invalid")
    try:
        if any(part.is_symlink() for path in (rscript, runtime_root) for part in _path_components(path)):
            raise SandboxError("a1_r_runtime_configuration_invalid")
        runtime_root, rscript = runtime_root.resolve(strict=True), rscript.resolve(strict=True)
        script_info, root_info = rscript.stat(), runtime_root.stat()
        rscript.relative_to(runtime_root)
        allowed_owners = {0, getattr(os, "getuid", lambda: -1)()}
        if (not runtime_root.is_dir() or root_info.st_uid not in allowed_owners or root_info.st_mode & 0o022
                or not rscript.is_file() or script_info.st_uid not in allowed_owners
                or script_info.st_mode & 0o022 or not os.access(rscript, os.X_OK)):
            raise SandboxError("a1_r_runtime_configuration_invalid")
    except SandboxError:
        raise
    except (OSError, ValueError):
        raise SandboxError("a1_r_runtime_configuration_invalid") from None
    return str(rscript), str(runtime_root)


def _approved_tools(params: dict) -> list[str]:
    requested = params.get("approvedTools", params.get("requestedTools", params.get("tools", [])))
    if "reviewedTool" in params:
        requested = [params["reviewedTool"]]
    elif "requestedBiomniTool" in params:
        requested = [params["requestedBiomniTool"]]
    if not isinstance(requested, list) or len(requested) > 16:
        raise SandboxError("sandbox_approved_tools_invalid")
    approved = []
    for item in requested:
        if not isinstance(item, str):
            raise SandboxError("sandbox_approved_tools_invalid")
        basename = re.split(r"[./]", item.rstrip("./"))[-1]
        if basename not in _APPROVED_TOOL_NAMES:
            raise SandboxError("sandbox_approved_tools_invalid")
        if basename not in approved:
            approved.append(basename)
    return approved


def _path_components(path: Path):
    current = Path(path.anchor)
    for part in path.parts[1:]:
        current = current / part
        yield current


def _set_child_controllers(path: Path) -> None:
    try:
        control = path / "cgroup.subtree_control"
        control.write_text(" ".join("+" + item for item in _CONTROLLERS), encoding="ascii")
        enabled = set(control.read_text(encoding="ascii").split())
        if not set(_CONTROLLERS) <= enabled:
            raise SandboxError("sandbox_cgroup_controllers_missing")
    except SandboxError:
        raise
    except OSError:
        raise SandboxError("sandbox_cgroup_setup_failed") from None


def _create_leaf(parent: Path, name: str, max_pids: int, memory_mb: int) -> Path:
    backend = _backend()
    leaf = parent / name
    try:
        leaf.mkdir(mode=0o700)
    except OSError:
        raise SandboxError("sandbox_cgroup_setup_failed") from None
    try:
        settings = (("cpu.max", "100000 100000"), ("memory.max", str(memory_mb * 1024 * 1024)),
                    ("memory.swap.max", "0"), ("pids.max", str(max_pids)))
        for filename, value in settings:
            backend._write(leaf / filename, value)
            backend._readback(leaf / filename, value)
        if not (leaf / "cgroup.kill").exists() or not (leaf / "cgroup.events").is_file():
            raise SandboxError("sandbox_cgroup_kill_unavailable")
        return leaf
    except Exception as error:
        if (leaf / "cgroup.kill").exists() and (leaf / "cgroup.events").is_file():
            backend._kill_and_drain(leaf)
            backend._remove_empty_cgroup(leaf)
        else:
            raise SandboxError("sandbox_cleanup_unverified") from None
        if isinstance(error, SandboxError):
            raise
        raise SandboxError("sandbox_cgroup_setup_failed") from None


def _owned_cgroups(root: Path, run_group: Path) -> list[Path]:
    """Enumerate only descendants of the freshly-created unique run group."""
    root = Path(os.path.abspath(root))
    run_group = Path(os.path.abspath(run_group))
    try:
        run_group.relative_to(root)
    except ValueError:
        raise SandboxError("sandbox_cleanup_unverified") from None
    if run_group.parent != root or not re.fullmatch(r"run-[0-9a-f]{32}", run_group.name) or run_group.is_symlink():
        raise SandboxError("sandbox_cleanup_unverified")
    found: list[Path] = []
    stack = [run_group]
    while stack:
        current = stack.pop()
        if current.is_symlink() or not (current / "cgroup.events").is_file():
            raise SandboxError("sandbox_cleanup_unverified")
        found.append(current)
        try:
            children = [Path(entry.path) for entry in os.scandir(current) if entry.is_dir(follow_symlinks=False)]
        except OSError:
            raise SandboxError("sandbox_cleanup_unverified") from None
        for child in children:
            if child.is_symlink():
                raise SandboxError("sandbox_cleanup_unverified")
        stack.extend(children)
    return sorted(found, key=lambda item: len(item.parts), reverse=True)


def _cleanup_run(root: Path, run_group: Path) -> None:
    backend = _backend()
    # cgroup.kill is recursive. Require an aggregate populated=0 proof before
    # removing any of our unique descendants, then remove deepest-first.
    try:
        backend._kill_and_drain(run_group)
        owned = _owned_cgroups(root, run_group)
        for path in owned:
            if backend._populated(path):
                raise SandboxError("sandbox_cleanup_unverified")
        for path in owned:
            backend._remove_empty_cgroup(path)
    except Exception:
        # The dynamically loaded backend has a DIFFERENT SandboxError class.
        # Never let it escape into the RPC's generic ordinary-failure handler.
        raise SandboxError("sandbox_cleanup_unverified") from None


def _retire_run(lease: _Lease, root: Path, run_group: Path) -> None:
    with lease.lock:
        cancelled = lease.event.is_set()
        if not lease.cleanup_verified:
            _cleanup_run(root, run_group)
            lease.cleanup_verified = True
        if lease.cgroup == run_group:
            lease.cgroup = None
        if cancelled:
            raise SandboxError("sandbox_cancelled", cleanup_verified=True)


def _clean_env(state_dir: Path) -> dict[str, str]:
    return {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8",
            "PYTHONNOUSERSITE": "1", "PYTHONDONTWRITEBYTECODE": "1",
            "HOME": str(state_dir), "TMPDIR": str(state_dir)}


def _lease_for(key: str) -> _Lease:
    lease = _Lease()
    with _LOCK:
        old = _RUNS.get(key)
        if old is not None:
            with old.lock:
                if not (old.event.is_set() and old.cgroup is None and old.process is None):
                    raise SandboxError("sandbox_key_in_use")
            lease = old
        else:
            _RUNS[key] = lease
    return lease


def _attach_gate(proc: subprocess.Popen, control_leaf: Path, gate_fd: int, lease: _Lease) -> None:
    backend = _backend()
    with lease.lock:
        if lease.event.is_set():
            raise SandboxError("sandbox_cancelled")
        backend._place_then_release(proc, control_leaf, gate_fd)


def _write_payload(stream: Any, body: bytes) -> None:
    try:
        stream.write(body)
    except (BrokenPipeError, OSError):
        pass
    finally:
        try:
            stream.close()
        except OSError:
            pass


def _drain(stream: Any, limit: int, chunks: list[bytes], overflow: threading.Event) -> None:
    total = 0
    while True:
        block = stream.read(16_384)
        if not block:
            return
        keep = max(0, limit - total)
        if keep:
            chunks.append(block[:keep])
        total += len(block)
        if total > limit:
            overflow.set()


def _parse_result(stdout: bytes, max_calls: int, output_files: list[str] | None = None, scientific_enabled: bool = False) -> dict[str, Any]:
    output_files = output_files or []
    for line in reversed(stdout.splitlines()):
        if not line.startswith(_OUTPUT_PREFIX):
            continue
        try:
            value = json.loads(line[len(_OUTPUT_PREFIX):].decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            break
        if (not isinstance(value, dict) or set(value) != {"text", "toolCalls", "artifacts", "scope"}
                or not isinstance(value["text"], str) or len(value["text"].encode("utf-8")) > 1_000_000
                or isinstance(value["toolCalls"], bool) or not isinstance(value["toolCalls"], int)
                or not 0 <= value["toolCalls"] <= max_calls
                or not isinstance(value["artifacts"], list)
                or any(not isinstance(a, dict) or set(a) != {"name", "mime", "size", "sha256", "path"} for a in value["artifacts"])
                or [a["name"] for a in value["artifacts"]] != output_files
                or value["scope"] != ("broker-controlled-a1-approved-inputs-artifact-export" if scientific_enabled else "broker-controlled-a1-no-input-mounts-no-artifact-export")):
            break
        return {"text": value["text"], "toolCalls": value["toolCalls"], "artifacts": value["artifacts"]}
    raise SandboxError("sandbox_result_invalid")


def _parse_control_error(stderr: bytes) -> tuple[str, bool] | None:
    """Read the controller's last A1_CONTROL_ERROR marker, if any.

    The marker is written by trusted a1_control_main code, never by generated
    code (that process' stdio is redirected). It is still untrusted text: only
    a well-formed code is accepted, and the caller decides whether it is known.
    """
    if not isinstance(stderr, (bytes, bytearray)):
        return None
    for line in reversed(bytes(stderr).splitlines()):
        if not line.startswith(_CONTROL_ERROR_PREFIX):
            continue
        code = line[len(_CONTROL_ERROR_PREFIX):].strip().decode("ascii", "replace")
        if not _CONTROL_ERROR_CODE.fullmatch(code):
            return None
        return code, code in _KNOWN_CONTROL_ERROR_CODES
    return None


def _controller_failure(returncode: int, stderr: bytes) -> SandboxError:
    """Rebuild the controller's real error code instead of a generic failure.

    ``stderr`` is already bounded by the sandbox output limit. Known codes are
    mapped verbatim; an unknown code is kept as-is and flagged so a stale
    allowlist stays visible without hiding the original cause.
    """
    detail = bytes(stderr).decode("utf-8", "replace") if isinstance(stderr, (bytes, bytearray)) else ""
    parsed = _parse_control_error(stderr)
    if parsed is None:
        return SandboxError("sandbox_controller_failed", exit_code=returncode, stderr=detail)
    code, known = parsed
    return SandboxError(code, exit_code=returncode, stderr=detail, unknown_code=not known)


def execute_controlled(plan: dict, budget: dict, sandboxConfig: Any, broker_client_path: Path,
                       run_id: str, revision: int, data_root: Path, *, approved_inputs: dict | None = None,
                       output_files: list[str] | None = None, scientific_store: Any = None,
                       scientific_context: dict | None = None, rscript: Path | None = None,
                       r_runtime_root: Path | None = None) -> dict:
    """Run one approved A1 controller, with generated sessions below its aggregate cgroup."""
    backend = _backend()
    validated = _validate_request(plan, budget, sandboxConfig, broker_client_path, run_id, revision, data_root, approved_inputs, output_files)
    if len(validated) == 4:  # compatibility for lifecycle tests injecting the old seam
        goal, broker_path, safe_budget, approved_tools = validated
        safe_inputs, safe_outputs = {}, []
    else:
        goal, broker_path, safe_budget, approved_tools, safe_inputs, safe_outputs = validated
    safe_r_runtime = _validate_operator_r_runtime(rscript, r_runtime_root)
    scientific_enabled = scientific_context is not None
    if scientific_enabled and scientific_store is None:
        raise SandboxError("scientific_data_store_unavailable")
    if safe_outputs and not scientific_enabled:
        raise SandboxError("sandbox_output_manifest_invalid")
    key = f"{run_id}:{revision}"
    lease = _lease_for(key)
    run_group: Path | None = None
    proc: subprocess.Popen | None = None
    gate_r = gate_w = None
    workers: list[threading.Thread] = []
    state_dir: Path | None = None
    try:
        with lease.lock:
            if lease.event.is_set():
                raise SandboxError("sandbox_cancelled")
        preflight = backend.preflight(sandboxConfig)
        root = Path(preflight["cgroupRoot"])
        run_group = backend._child_cgroup(sandboxConfig, root, key, safe_budget["cpuSeconds"], safe_budget["memoryMb"])
        with lease.lock:
            lease.cgroup = run_group
            if lease.event.is_set():
                _cleanup_run(root, run_group)
                lease.cgroup = None
                run_group = None
                raise SandboxError("sandbox_cancelled")
        _set_child_controllers(run_group)
        control_leaf = _create_leaf(run_group, "control", sandboxConfig.max_pids, safe_budget["memoryMb"])
        controller = Path(__file__).with_name("a1_control_main.py").resolve()
        if controller.is_symlink() or not controller.is_file():
            raise SandboxError("sandbox_controller_unavailable")
        python = Path(os.path.abspath(sandboxConfig.python_executable))
        source = Path(os.path.abspath(sandboxConfig.source_root))
        runtime = Path(os.path.abspath(sandboxConfig.runtime_root))
        data_root = Path(os.path.abspath(data_root))
        broker_executable = backend._bwrap_executable(sandboxConfig)
        with tempfile.TemporaryDirectory(prefix="biomni-control-") as temp:
            state_dir = Path(temp)
            os.chmod(state_dir, 0o700)
            request = {
                "goal": goal, "budget": safe_budget, "runId": run_id, "revision": revision,
                "sourceRoot": str(source), "runtimeRoot": str(runtime), "pythonExecutable": str(python),
                "cgroupRoot": str(run_group), "brokerClientConfig": broker_path,
                "bwrapExecutable": broker_executable, "dataRoot": str(data_root),
                "stateDir": str(state_dir), "timeoutSeconds": sandboxConfig.timeout_seconds,
                "maxPids": sandboxConfig.max_pids, "approvedTools": approved_tools,
                "approvedInputs": safe_inputs, "outputFiles": safe_outputs,
                "scientificEnabled": scientific_enabled,
            }
            if safe_r_runtime is not None:
                request["rscript"], request["rRuntimeRoot"] = safe_r_runtime
            body = json.dumps(request, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
            if len(body) > 64_000:
                raise SandboxError("sandbox_input_too_large")
            bootstrap = "import os,sys; fd=int(sys.argv[1]); gate=os.read(fd,1); os.close(fd); sys.exit(125) if gate!=b'1' else os.execv(sys.argv[2],[sys.argv[2],'-I',sys.argv[3]])"
            gate_r, gate_w = os.pipe()
            env = _clean_env(state_dir)
            cpu_start = _tree_cpu_usage(run_group)
            with lease.lock:
                if lease.event.is_set():
                    raise SandboxError("sandbox_cancelled")
                proc = subprocess.Popen([str(python), "-I", "-c", bootstrap, str(gate_r), str(python), str(controller)],
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                        cwd=state_dir, env=env, close_fds=True, pass_fds=(gate_r,), start_new_session=True)
                lease.process = proc
            os.close(gate_r)
            gate_r = None
            stdout_chunks: list[bytes] = []
            stderr_chunks: list[bytes] = []
            overflow = threading.Event()
            readers = [threading.Thread(target=_drain, args=(proc.stdout, sandboxConfig.output_limit, stdout_chunks, overflow), daemon=True),
                       threading.Thread(target=_drain, args=(proc.stderr, sandboxConfig.output_limit, stderr_chunks, overflow), daemon=True)]
            workers.extend(readers)
            for thread in readers:
                thread.start()
            timeout = sandboxConfig.timeout_seconds
            deadline = time.monotonic() + timeout
            _attach_gate(proc, control_leaf, gate_w, lease)
            os.close(gate_w)
            gate_w = None
            writer = threading.Thread(target=_write_payload, args=(proc.stdin, body), daemon=True)
            workers.append(writer)
            writer.start()
            failure = None
            while proc.poll() is None:
                if lease.event.is_set():
                    failure = "sandbox_cancelled"; break
                if overflow.is_set():
                    failure = "sandbox_output_limit"; break
                if time.monotonic() >= deadline:
                    failure = "sandbox_timeout"; break
                # cpu.max imposes the hard one-core rate. This sampled total
                # budget can overshoot by one polling interval plus scheduler latency.
                if _tree_cpu_usage(run_group) - cpu_start >= safe_budget["cpuSeconds"] * 1_000_000:
                    failure = "sandbox_cpu_limit"; break
                time.sleep(0.02)
            if failure is None and lease.event.is_set():
                failure = "sandbox_cancelled"
            if failure is None and overflow.is_set():
                failure = "sandbox_output_limit"
            if failure is None and _tree_cpu_usage(run_group) - cpu_start >= safe_budget["cpuSeconds"] * 1_000_000:
                failure = "sandbox_cpu_limit"
            if failure:
                backend._kill_and_drain(run_group)
            proc.wait(timeout=3)
            if not _join_workers(workers, timeout=3):
                backend._kill_and_drain(run_group)
                if not _join_workers(workers, timeout=3):
                    raise SandboxError("sandbox_cleanup_unverified")
            # The readers may observe the final overflow only as they drain EOF.
            if failure is None and overflow.is_set():
                failure = "sandbox_output_limit"
            backend._kill_and_drain(run_group)
            if failure:
                raise SandboxError(failure)
            if proc.returncode != 0:
                raise _controller_failure(proc.returncode, b"".join(stderr_chunks))
            result = _parse_result(b"".join(stdout_chunks), safe_budget["maxToolCalls"], safe_outputs, scientific_enabled)
            # Cleanup must succeed before any result is accepted by the caller.
            _retire_run(lease, root, run_group)
            if scientific_enabled:
                result["artifacts"] = scientific_store.publish(scientific_context, result["artifacts"], state_dir / "exports", safe_outputs)
            return result
    except SandboxError as error:
        if run_group is not None:
            _retire_run(lease, Path(preflight["cgroupRoot"]), run_group)
        error.cleanup_verified = lease.cleanup_verified
        raise
    except Exception as error:
        if run_group is not None:
            _retire_run(lease, Path(preflight["cgroupRoot"]), run_group)
        code = getattr(error, "code", None)
        if isinstance(code, str) and re.fullmatch(r"[a-z0-9_]{1,80}", code):
            raise SandboxError(code, cleanup_verified=lease.cleanup_verified) from None
        raise SandboxError("sandbox_execution_failed", cleanup_verified=lease.cleanup_verified) from None
    finally:
        for fd in (gate_r, gate_w):
            if fd is not None:
                try: os.close(fd)
                except OSError: pass
        if proc is not None and proc.poll() is None:
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                try:
                    proc.kill()
                    proc.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    raise SandboxError("sandbox_cleanup_unverified") from None
        if workers and not _join_workers(workers, timeout=2):
            raise SandboxError("sandbox_cleanup_unverified")
        with _LOCK:
            _RUNS.pop(key, None)


def _tree_cpu_usage(run_group: Path) -> int:
    # cgroup v2 cpu.stat usage_usec is already hierarchical and includes all
    # descendants. Summing leaf stats would double-count payload sessions.
    if run_group.is_symlink():
        raise SandboxError("sandbox_cgroup_usage_unavailable")
    try:
        for line in (run_group / "cpu.stat").read_text(encoding="ascii").splitlines():
            parts = line.split()
            if len(parts) == 2 and parts[0] == "usage_usec":
                return int(parts[1])
    except (OSError, ValueError):
        pass
    raise SandboxError("sandbox_cgroup_usage_unavailable")


def _join_workers(workers: list[threading.Thread], timeout: float) -> bool:
    for worker in workers:
        worker.join(timeout=timeout)
    return not any(worker.is_alive() for worker in workers)


def cancel(key: str) -> bool:
    if not isinstance(key, str) or len(key) > 200 or ":" not in key:
        raise SandboxError("sandbox_key_invalid")
    with _LOCK:
        lease = _RUNS.get(key)
        if lease is None:
            lease = _Lease()
            _RUNS[key] = lease
    with lease.lock:
        lease.event.set()
        run_group = lease.cgroup
        if run_group is not None:
            try:
                _backend()._kill_and_drain(run_group)
            except Exception:
                raise SandboxError("sandbox_cleanup_unverified") from None
    return True
