"""Loopback-only live A1 + R acceptance server for the isolated V49 runtime."""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import stat
import sys
import uuid
import threading
from http.server import ThreadingHTTPServer
from typing import Any


BASE = Path("/opt/biogenius-acceptance-20261025")
WORKER = BASE / "v49-code/services/biomni-worker"
STATE_BASE = Path("/var/lib/private/biogenius-acceptance-v46")
CGROUP = Path("/sys/fs/cgroup/system.slice/biogenius-sandbox-acceptance-v46.service")
BROKER_CLIENT = STATE_BASE / "v49-broker-client.json"
RPC_TOKEN_FILE = STATE_BASE / "v49-rpc-token.txt"
RROOT = Path("/opt/biogenius-acceptance-20261026/r-runtime")
METRICS = STATE_BASE / "v49-resource.jsonl"
ADMISSION = STATE_BASE / 'v49-r-discovery-approval.json'
ADMISSION_LOCK = threading.Lock()


def _read_private_token(path: Path) -> str:
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0))
        try:
            info = os.fstat(fd)
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                    or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1 or info.st_size > 1024):
                raise RuntimeError("acceptance_rpc_token_unavailable")
            raw = os.read(fd, 1025)
            if len(raw) > 1024:
                raise RuntimeError("acceptance_rpc_token_unavailable")
            token = raw.decode("ascii").strip()
            if len(token) < 32 or any(ord(char) < 33 or ord(char) > 126 for char in token):
                raise RuntimeError("acceptance_rpc_token_unavailable")
            return token
        finally:
            os.close(fd)
    except (OSError, UnicodeError):
        raise RuntimeError("acceptance_rpc_token_unavailable") from None


def _write_metrics(record: dict[str, Any]) -> None:
    encoded = (json.dumps(record, separators=(",", ":"), sort_keys=True) + "\n").encode("utf-8")
    flags = os.O_WRONLY | os.O_APPEND | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
    fd = os.open(METRICS, flags, 0o600)
    try:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1 or info.st_size > 1_048_576):
            raise OSError("metrics_file_unavailable")
        if info.st_size + len(encoded) > 1_048_576:
            raise OSError("metrics_file_full")
        view = memoryview(encoded)
        while view:
            count = os.write(fd, view)
            if count <= 0:
                raise OSError("metrics_write_failed")
            view = view[count:]
        os.fsync(fd)
    finally:
        os.close(fd)


def _read_cgroup_metrics(path: Path) -> dict[str, Any]:
    result: dict[str, Any] = {"runCgroup": path.name}
    for name in ("memory.peak", "memory.events", "cpu.stat", "pids.peak"):
        try:
            value = (path / name).read_text(encoding="ascii").strip()
            if name in {"memory.peak", "pids.peak"}:
                result[name.replace(".", "_")] = int(value)
            else:
                result[name.replace(".", "_")] = {
                    key: int(number) for key, number in (line.split() for line in value.splitlines())
                }
        except (OSError, ValueError):
            result[name.replace(".", "_")] = None
    return result


def _install_resource_witness() -> None:
    from rpc_server import control_runner

    runner = control_runner()
    original = runner._retire_run
    if getattr(original, "_v49_wrapped", False):
        return

    def retire_with_metrics(lease: Any, root: Path, run_group: Path) -> None:
        record = _read_cgroup_metrics(run_group)
        record["scope"] = "v49_acceptance_resource_observation"
        try:
            original(lease, root, run_group)
        finally:
            # Best-effort evidence only: instrumentation cannot alter the
            # original cleanup proof, exception, or result semantics.
            try:
                _write_metrics(record)
            except Exception:
                pass

    retire_with_metrics._v49_wrapped = True  # type: ignore[attr-defined]
    runner._retire_run = retire_with_metrics


def _prepare_runtime() -> tuple[Path, Path]:
    if os.name != "posix" or os.geteuid() != 63952:
        raise RuntimeError("acceptance_service_identity_mismatch")
    if not STATE_BASE.is_dir() or STATE_BASE.is_symlink() or STATE_BASE.stat().st_uid != os.geteuid():
        raise RuntimeError("acceptance_state_unavailable")
    if not CGROUP.is_dir() or CGROUP.is_symlink() or CGROUP.stat().st_uid != os.geteuid():
        raise RuntimeError("acceptance_cgroup_unavailable")
    if (CGROUP / "cgroup.procs").read_text(encoding="ascii").strip():
        raise RuntimeError("acceptance_cgroup_root_not_empty")
    enabled = set((CGROUP / "cgroup.controllers").read_text(encoding="ascii").split())
    if not {"cpu", "memory", "pids"}.issubset(enabled):
        raise RuntimeError("acceptance_cgroup_controllers_unavailable")
    (CGROUP / "cgroup.subtree_control").write_text("+cpu +memory +pids", encoding="ascii")

    run_state = STATE_BASE / f"scientific-v49-{uuid.uuid4()}"
    run_state.mkdir(mode=0o700)
    os.chmod(run_state, 0o700)
    data_dir = run_state / "data"
    data_dir.mkdir(mode=0o700)
    return run_state, data_dir


def main() -> int:
    if str(WORKER) not in sys.path:
        sys.path.insert(0, str(WORKER))
    try:
        import rpc_server

        run_state, data_dir = _prepare_runtime()
        token = _read_private_token(RPC_TOKEN_FILE)
        config = rpc_server.Config(
            token=token,
            db_path=run_state / "runs.sqlite3",
            enabled=True,
            sandbox_policy=rpc_server.A1_BROKER_POLICY,
            max_cpu_seconds=700,
            max_memory_mb=1536,
            max_tool_calls=12,
            execution_timeout=660,
            duplicate_wait=700,
            source_root=BASE / "code/upstream/biomni",
            data_path=data_dir,
            service_uid=63952,
            egress_policy="broker-only-v1",
            https_proxy="",
            sandbox_cgroup_root=CGROUP,
            sandbox_python_executable=BASE / "runtime/bin/python",
            sandbox_runtime_root=BASE / "runtime",
            sandbox_max_pids=64,
            sandbox_bwrap_executable=BASE / "bin/bwrap",
            a1_broker_enabled=True,
            a1_broker_client_config=BROKER_CLIENT,
            a1_data_enabled=True,
            sandbox_rscript=RROOT / "bin/Rscript",
            sandbox_r_runtime_root=RROOT,
        )
        _install_resource_witness()
        rpc_server.preflight(config)
        def execute_one_approved_trial(plan, budget, runtime_config, run_id, revision):
            context = plan.get('_scientificData', {}).get('stagedInputs', {})
            scope = {key: context.get(key) for key in ('runId', 'revision', 'inputHash', 'ownerId', 'projectId')}
            scope['budget'] = budget
            # Peak CNY rates, all input cache-miss, full binary 1M context and
            # 3*2048 output: ceil(3*(1048576*200+2048*800)/1e6)=635 fen.
            # This is a conservative provider envelope, not an invoice or a
            # multi-user production ledger.
            if scope['runId'] != run_id or scope['revision'] != revision or not 635 <= budget.get('maxCostFen', 0) <= 817:
                raise rpc_server.RpcError(422, 'acceptance_model_budget_invalid')
            with ADMISSION_LOCK:
                if ADMISSION.exists():
                    if json.loads(ADMISSION.read_text()) != scope:
                        raise rpc_server.RpcError(409, 'acceptance_trial_already_bound')
                else:
                    fd = os.open(ADMISSION, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
                    with os.fdopen(fd, 'w') as output:
                        json.dump(scope, output, sort_keys=True)
            return rpc_server.execute_a1(plan, budget, runtime_config, run_id, revision)
        server = ThreadingHTTPServer(('127.0.0.1', 18796), rpc_server.make_handler(rpc_server.RpcApplication(config, executor=execute_one_approved_trial)))
        server.daemon_threads = True
    except Exception as error:
        # Only stable identifiers are permitted in service output.
        code = getattr(error, "code", None)
        print(code if isinstance(code, str) and re.fullmatch(r"[a-z0-9_]{1,80}", code) else "acceptance_service_start_failed", flush=True)
        return 2
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        return 0
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
