"""Fail-closed Linux backend for the two source-locked pure Biomni tools.

This deliberately does not provide a general Python/A1 execution interface.
It requires an operator-delegated cgroup-v2 subtree and bubblewrap. Writable
scratch is tmpfs, charged to the cgroup memory limit; there is no independent
disk quota.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
import time
import uuid
from dataclasses import dataclass, field, replace
from typing import Any


class SandboxError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class SandboxConfig:
    cgroup_root: Path | None
    source_root: Path
    python_executable: Path
    runtime_root: Path | None
    max_pids: int = 32
    timeout_seconds: int = 30
    output_limit: int = 1_048_576
    bwrap_executable: Path | None = None
    # Operator configuration for these two source-locked tools only. This is
    # not an execution-request option or an A1/general-code isolation policy.
    proc_mode: str = "private"


@dataclass
class _Lease:
    event: threading.Event = field(default_factory=threading.Event)
    process: subprocess.Popen | None = None
    cgroup: Path | None = None
    lock: threading.RLock = field(default_factory=threading.RLock)


_LOCK = threading.RLock()
_LEASES: dict[str, _Lease] = {}
_TOOLS = {"find_restriction_sites", "pcr_simple"}
_CONTROLLERS = {"cpu", "memory", "pids"}
_MOUNT_ESCAPES = {"\\040": " ", "\\011": "\t", "\\012": "\n", "\\134": "\\"}


def _mounts(text: str) -> list[tuple[Path, Path]]:
    found = []
    for line in text.splitlines():
        fields = line.split()
        if "-" not in fields:
            continue
        sep = fields.index("-")
        if sep + 1 >= len(fields) or fields[sep + 1] != "cgroup2":
            continue
        unescape = lambda value: re.sub(r"\\(?:040|011|012|134)", lambda m: _MOUNT_ESCAPES[m.group()], value)
        found.append((Path(unescape(fields[3])), Path(unescape(fields[4]))))
    return found


def _safe_path(path: Path) -> Path:
    path = Path(os.path.abspath(path))
    cursor = Path(path.anchor)
    for part in path.parts[1:]:
        cursor = cursor / part
        try:
            if cursor.is_symlink():
                raise SandboxError("sandbox_path_symlink")
        except OSError:
            raise SandboxError("sandbox_path_invalid") from None
    return path


def _runtime_path(path: Path) -> Path:
    runtime = _safe_path(path)
    # A misplaced prefix must never expose the whole host or service home.
    if runtime == Path(runtime.anchor) or runtime == Path.home() or runtime.as_posix() in {"/usr", "/usr/local", "/home", "/etc", "/var", "/tmp"}:
        raise SandboxError("sandbox_runtime_layout_invalid")
    return runtime


def _bwrap_executable(config: SandboxConfig) -> str:
    if config.bwrap_executable is not None:
        path = _safe_path(config.bwrap_executable)
        try:
            info = path.stat()
            if not path.is_file() or not os.access(path, os.X_OK) or info.st_mode & 0o6022 or info.st_uid not in {0, os.getuid()}:
                raise SandboxError("sandbox_bwrap_unavailable")
        except OSError:
            raise SandboxError("sandbox_bwrap_unavailable") from None
        return str(path)
    binary = shutil.which("bwrap")
    if not binary:
        raise SandboxError("sandbox_bwrap_unavailable")
    return binary


def _cgroup_root(config: SandboxConfig) -> Path:
    if config.cgroup_root is None or not Path("/proc/self/mountinfo").is_file():
        raise SandboxError("sandbox_cgroup_unavailable")
    root = _safe_path(config.cgroup_root)
    try:
        mounts = _mounts(Path("/proc/self/mountinfo").read_text(encoding="utf-8"))
    except OSError:
        raise SandboxError("sandbox_cgroup_unavailable") from None
    matched = False
    for _mount_root, mountpoint in mounts:
        try:
            root.relative_to(mountpoint)
            matched = True
            break
        except ValueError:
            continue
    if not matched:
        raise SandboxError("sandbox_cgroup_not_mounted")
    try:
        stat = root.stat()
        if not root.is_dir() or stat.st_uid != os.getuid() or stat.st_mode & 0o022:
            raise SandboxError("sandbox_cgroup_not_delegated")
        enabled = set((root / "cgroup.subtree_control").read_text().split())
        if not _CONTROLLERS <= enabled:
            raise SandboxError("sandbox_cgroup_controllers_missing")
        if not (root / "cgroup.kill").exists() or not (root / "cgroup.events").is_file():
            raise SandboxError("sandbox_cgroup_kill_unavailable")
    except SandboxError:
        raise
    except OSError:
        raise SandboxError("sandbox_cgroup_unavailable") from None
    return root


def preflight(config: SandboxConfig) -> dict:
    """Inspect, but never alter, the configured delegated cgroup subtree."""
    _proc_option(config)
    if not 1 <= config.max_pids <= 4096 or not 1 <= config.timeout_seconds <= 3600 or not 1024 <= config.output_limit <= 8_388_608:
        raise SandboxError("sandbox_config_invalid")
    root = _cgroup_root(config)
    if os.name != "posix" or not hasattr(os, "geteuid") or os.geteuid() == 0:
        raise SandboxError("sandbox_nonroot_posix_required")
    if config.runtime_root is None:
        raise SandboxError("sandbox_runtime_unavailable")
    runtime = _runtime_path(config.runtime_root)
    python = _safe_path(config.python_executable)
    source = _safe_path(config.source_root)
    if not runtime.is_dir() or not python.is_file() or not os.access(python, os.X_OK):
        raise SandboxError("sandbox_runtime_unavailable")
    if python.parent != runtime / "bin" or not python.name.startswith("python"):
        raise SandboxError("sandbox_runtime_layout_invalid")
    if not source.is_dir() or not (source / "biomni/tool/molecular_biology.py").is_file():
        raise SandboxError("sandbox_source_unavailable")
    worker = Path(__file__).resolve().parent
    for name in ("reviewed_tool.py", "SOURCE.lock.json"):
        if not (worker / name).is_file():
            raise SandboxError("sandbox_reviewed_tool_unavailable")
    bwrap = _bwrap_executable(config)
    return {"ready": True, "backend": "delegated-cgroup-v2+bubblewrap", "network": "deny-all",
            "tools": sorted(_TOOLS), "cgroupRoot": str(root), "bwrap": bwrap,
            "independentDiskQuota": False, "procMode": config.proc_mode,
            "validationScope": "static-configuration", "executionVerified": False}


def _proc_option(config: SandboxConfig) -> str:
    if config.proc_mode == "private":
        return "--proc"
    if config.proc_mode == "empty":
        return "--dir"
    raise SandboxError("sandbox_proc_mode_invalid")


def verify_fixed_tool_startup(config: SandboxConfig) -> dict:
    """Run a bounded real child before accepting fixed-tool work.

    execute_reviewed returns only after checking child exit and removing its
    empty cgroup. This probe certifies neither arbitrary A1 code nor disk quota.
    """
    preflight(config)
    probe = replace(config, timeout_seconds=min(config.timeout_seconds, 10),
                    max_pids=min(config.max_pids, 16))
    result = execute_reviewed(
        "find_restriction_sites",
        {"dna_sequence": "GAATTC", "enzymes": ["EcoRI"], "is_circular": False},
        {"cpuSeconds": 6, "memoryMb": 192, "maxToolCalls": 1},
        probe, "startup-" + uuid.uuid4().hex,
    )
    try:
        observed = json.loads(result["text"])
        locked = json.loads(Path(__file__).with_name("SOURCE.lock.json").read_text(encoding="utf-8"))
        provenance = observed["provenance"]
        if (result["status"] != "completed" or result["completed"] is not True
                or observed["tool"] != "find_restriction_sites"
                or observed["result"]["restriction_sites"]["EcoRI"]["sites"] != [2]
                or provenance["execution"] != "reviewed-upstream-function-child"
                or provenance["sourceSha256"] != locked["files"]["biomni/tool/molecular_biology.py"]):
            raise ValueError
    except (ValueError, KeyError, TypeError, OSError):
        raise SandboxError("sandbox_startup_result_invalid") from None
    return {"scope": "fixed-reviewed-tool", "procMode": config.proc_mode,
            "runtimeProbePerformed": True, "runtimeProbePassed": True,
            "cleanupVerified": True, "independentDiskQuota": False}


def _integer(value: Any, low: int, high: int, code: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise SandboxError(code)
    return value


def _budget(budget: Any, config: SandboxConfig) -> tuple[int, int]:
    if not isinstance(budget, dict) or set(budget) != {"cpuSeconds", "memoryMb", "maxToolCalls"}:
        raise SandboxError("sandbox_budget_invalid")
    cpu = _integer(budget["cpuSeconds"], 1, 3600, "sandbox_budget_invalid")
    mem = _integer(budget["memoryMb"], 16, 4096, "sandbox_budget_invalid")
    calls = _integer(budget["maxToolCalls"], 1, 1024, "sandbox_budget_invalid")
    return cpu, mem


def _write(path: Path, value: str) -> None:
    try:
        path.write_text(value, encoding="ascii")
    except OSError:
        raise SandboxError("sandbox_cgroup_setup_failed") from None


def _readback(path: Path, expected: str) -> None:
    try:
        actual = path.read_text(encoding="ascii").strip()
    except OSError:
        raise SandboxError("sandbox_cgroup_setup_failed") from None
    if actual != expected:
        raise SandboxError("sandbox_cgroup_readback_failed")


def _populated(cgroup: Path) -> bool:
    try:
        for line in (cgroup / "cgroup.events").read_text(encoding="ascii").splitlines():
            fields = line.split()
            if len(fields) == 2 and fields[0] == "populated":
                return fields[1] == "1"
    except OSError:
        pass
    raise SandboxError("sandbox_cleanup_unverified")


def _kill_and_drain(cgroup: Path, timeout: float = 5.0) -> None:
    try:
        (cgroup / "cgroup.kill").write_text("1", encoding="ascii")
    except OSError:
        raise SandboxError("sandbox_cleanup_unverified") from None
    deadline = time.monotonic() + timeout
    while _populated(cgroup):
        if time.monotonic() >= deadline:
            raise SandboxError("sandbox_cleanup_unverified")
        time.sleep(0.02)


def _remove_empty_cgroup(cgroup: Path) -> None:
    if _populated(cgroup):
        raise SandboxError("sandbox_cleanup_unverified")
    try:
        cgroup.rmdir()
    except OSError:
        raise SandboxError("sandbox_cleanup_unverified") from None


def _child_cgroup(config: SandboxConfig, root: Path, key: str, cpu: int, memory: int) -> Path:
    child = root / ("run-" + uuid.uuid4().hex)
    try:
        child.mkdir(mode=0o700)
    except OSError:
        raise SandboxError("sandbox_cgroup_setup_failed") from None
    try:
        if child.is_symlink():
            raise SandboxError("sandbox_cgroup_setup_failed")
        settings = (("cpu.max", "100000 100000"), ("memory.max", str(memory * 1024 * 1024)),
                    ("memory.swap.max", "0"), ("pids.max", str(config.max_pids)))
        for filename, value in settings:
            _write(child / filename, value)
            _readback(child / filename, value)
        if not (child / "cgroup.kill").exists() or not (child / "cgroup.events").is_file():
            raise SandboxError("sandbox_cgroup_kill_unavailable")
    except Exception as error:
        # No payload can exist yet; still require the kernel's cgroup kill and
        # populated proof before removing a partially initialized subtree.
        if (child / "cgroup.kill").exists() and (child / "cgroup.events").is_file():
            _kill_and_drain(child)
            _remove_empty_cgroup(child)
        else:
            raise SandboxError("sandbox_cleanup_unverified") from None
        if isinstance(error, SandboxError):
            raise
        raise SandboxError("sandbox_cgroup_setup_failed") from None
    return child


def _place_then_release(proc: subprocess.Popen, child: Path, gate_fd: int) -> None:
    """Attach and verify the blocked trusted bootstrap before opening its gate."""
    try:
        (child / "cgroup.procs").write_text(str(proc.pid), encoding="ascii")
        if str(proc.pid) not in (child / "cgroup.procs").read_text(encoding="ascii").split():
            raise SandboxError("sandbox_cgroup_membership_failed")
        os.write(gate_fd, b"1")
    except SandboxError:
        raise
    except OSError:
        raise SandboxError("sandbox_cgroup_membership_failed") from None


def _mount_command(config: SandboxConfig, payload: bytes) -> tuple[list[str], bytes]:
    del payload
    runtime = _runtime_path(config.runtime_root)  # validated in preflight
    python = _safe_path(config.python_executable)
    try:
        rel_python = python.relative_to(runtime)
    except ValueError:
        raise SandboxError("sandbox_runtime_layout_invalid") from None
    if python.parent != runtime / "bin" or not python.name.startswith("python"):
        raise SandboxError("sandbox_runtime_layout_invalid")
    source = _safe_path(config.source_root)
    worker = Path(__file__).resolve().parent
    bwrap = _bwrap_executable(config)
    args = [bwrap, "--die-with-parent", "--new-session", "--unshare-user", "--unshare-pid",
            "--unshare-net", "--unshare-ipc", "--unshare-uts", "--cap-drop", "ALL"]
    for host in ("/usr", "/bin", "/lib", "/lib64"):
        if os.path.exists(host):
            args += ["--ro-bind", host, host]
    args += ["--dir", "/app", "--dir", "/app/upstream", "--dir", "/app/services",
             "--dir", "/app/services/biomni-worker", "--ro-bind", str(runtime), "/runtime",
             "--dir", "/app/upstream/biomni", "--dir", "/app/upstream/biomni/biomni", "--dir", "/app/upstream/biomni/biomni/tool",
             "--ro-bind", str(_safe_path(source / "biomni/tool/molecular_biology.py")), "/app/upstream/biomni/biomni/tool/molecular_biology.py",
             "--ro-bind", str(worker / "reviewed_tool.py"), "/app/services/biomni-worker/reviewed_tool.py",
             "--ro-bind", str(worker / "SOURCE.lock.json"), "/app/services/biomni-worker/SOURCE.lock.json",
             _proc_option(config), "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--tmpfs", "/work",
             "--chdir", "/work", "--", "/runtime/" + rel_python.as_posix(), "-I", "-B",
             "/app/services/biomni-worker/reviewed_tool.py"]
    return args, b""


def _clean_env() -> dict[str, str]:
    return {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8", "PYTHONNOUSERSITE": "1"}


def _cpu_usage(cgroup: Path) -> int:
    try:
        for line in (cgroup / "cpu.stat").read_text(encoding="ascii").splitlines():
            parts = line.split()
            if len(parts) == 2 and parts[0] == "usage_usec":
                return int(parts[1])
    except (OSError, ValueError):
        pass
    raise SandboxError("sandbox_cgroup_usage_unavailable")


def _drain(stream: Any, limit: int, chunks: list[bytes], overflow: threading.Event) -> None:
    total = 0
    while True:
        block = stream.read(16_384)
        if not block:
            break
        remaining = max(0, limit - total)
        if remaining:
            chunks.append(block[:remaining])
        total += len(block)
        if total > limit:
            overflow.set()


def _write_payload(stream: Any, body: bytes) -> None:
    """Write bounded request bytes away from the deadline/cancellation loop."""
    try:
        stream.write(body)
    except (BrokenPipeError, OSError):
        pass
    finally:
        try:
            stream.close()
        except OSError:
            pass


def _join_drainers(threads: list[threading.Thread], timeout: float = 2.0) -> bool:
    for thread in threads:
        thread.join(timeout=timeout)
    return not any(thread.is_alive() for thread in threads)


def _output_failure(failure: str | None, overflow: threading.Event) -> str | None:
    return "sandbox_output_limit" if failure is None and overflow.is_set() else failure


def execute_reviewed(tool: str, args: dict, budget: dict, config: SandboxConfig, key: str) -> dict:
    """Run exactly one fixed reviewed function in a cgroup-scoped bwrap child."""
    if tool not in _TOOLS:
        raise SandboxError("sandbox_tool_not_allowed")
    cpu_seconds, memory_mb = _budget(budget, config)
    if not isinstance(args, dict):
        raise SandboxError("sandbox_arguments_invalid")
    try:
        body = json.dumps({"tool": tool, "args": args}, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    except (TypeError, ValueError):
        raise SandboxError("sandbox_arguments_invalid") from None
    if len(body) > min(config.output_limit, 1_000_000):
        raise SandboxError("sandbox_input_too_large")
    if not isinstance(key, str) or not key or len(key) > 200:
        raise SandboxError("sandbox_key_invalid")
    lease = _Lease()
    with _LOCK:
        prior = _LEASES.get(key)
        if prior is not None:
            # A cancel request may arrive before execute_reviewed creates its
            # lease. Adopt that tombstone so cancellation wins this exact key.
            with prior.lock:
                if not (prior.event.is_set() and prior.process is None and prior.cgroup is None):
                    raise SandboxError("sandbox_key_in_use")
            lease = prior
        else:
            _LEASES[key] = lease
    child: Path | None = None
    proc: subprocess.Popen | None = None
    gate_r = gate_w = None
    workers: list[threading.Thread] = []
    try:
        with lease.lock:
            if lease.event.is_set():
                raise SandboxError("sandbox_cancelled")
        pf = preflight(config)
        root = Path(pf["cgroupRoot"])
        child = _child_cgroup(config, root, key, cpu_seconds, memory_mb)
        start_cpu = _cpu_usage(child)
        with lease.lock:
            lease.cgroup = child
            if lease.event.is_set():
                _kill_and_drain(child)
                raise SandboxError("sandbox_cancelled")
        bwrap_args, _ = _mount_command(config, body)
        bootstrap = "import os,sys,ctypes; fd=int(sys.argv[1]); gate=os.read(fd,1); os.close(fd); sys.exit(125) if gate!=b'1' else None; libc=ctypes.CDLL(None); sys.exit(126) if libc.prctl(38,1,0,0,0)!=0 else None; os.execv(sys.argv[2],sys.argv[2:])"
        gate_r, gate_w = os.pipe()
        env = _clean_env()
        with lease.lock:
            if lease.event.is_set():
                _kill_and_drain(child)
                raise SandboxError("sandbox_cancelled")
            proc = subprocess.Popen([str(config.python_executable), "-I", "-c", bootstrap, str(gate_r), *bwrap_args],
                                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                    env=env, close_fds=True, pass_fds=(gate_r,), start_new_session=True)
            lease.process = proc
        os.close(gate_r)
        gate_r = None
        with lease.lock:
            if lease.event.is_set():
                _kill_and_drain(child)
                raise SandboxError("sandbox_cancelled")
            # The wall clock begins before releasing the blocked bootstrap.
            # Wall time and cumulative CPU are independent budgets. Clamping
            # wall time to CPU seconds makes the CPU gate unreachable under
            # a one-core rate cap (and cancels I/O-bound work prematurely).
            deadline = time.monotonic() + config.timeout_seconds
            _place_then_release(proc, child, gate_w)
        os.close(gate_w)
        gate_w = None
        out_chunks: list[bytes] = []
        err_chunks: list[bytes] = []
        overflow = threading.Event()
        stdout_thread = threading.Thread(target=_drain, args=(proc.stdout, config.output_limit, out_chunks, overflow), daemon=True)
        stderr_thread = threading.Thread(target=_drain, args=(proc.stderr, config.output_limit, err_chunks, overflow), daemon=True)
        workers.extend((stdout_thread, stderr_thread))
        stdout_thread.start(); stderr_thread.start()
        writer = threading.Thread(target=_write_payload, args=(proc.stdin, body), daemon=True)
        workers.append(writer)
        writer.start()
        cpu_limit = cpu_seconds * 1_000_000
        failure: str | None = None
        while proc.poll() is None:
            if lease.event.is_set():
                failure = "sandbox_cancelled"; break
            if overflow.is_set():
                failure = "sandbox_output_limit"; break
            if time.monotonic() >= deadline:
                failure = "sandbox_timeout"; break
            # cpu.max is a hard rate cap. This cumulative budget is sampled;
            # the kill can overshoot by one polling interval (20 ms) plus scheduling.
            if _cpu_usage(child) - start_cpu >= cpu_limit:
                failure = "sandbox_cpu_limit"; break
            time.sleep(0.02)
        if failure is None and lease.event.is_set():
            failure = "sandbox_cancelled"
        failure = _output_failure(failure, overflow)
        if failure is None and _cpu_usage(child) - start_cpu >= cpu_limit:
            failure = "sandbox_cpu_limit"
        if failure:
            _kill_and_drain(child)
            proc.wait(timeout=2)
        else:
            proc.wait(timeout=2)
            # Kill any unexpected descendants and prove the entire cgroup is empty.
            _kill_and_drain(child)
        if not _join_drainers(workers):
            # A full pipe writer/drainer should unblock once the cgroup is empty.
            _kill_and_drain(child)
            if not _join_drainers(workers):
                raise SandboxError("sandbox_cleanup_unverified")
        # Check only after both output streams have fully drained; a short-lived
        # process can exit before the reader thread observes its final bytes.
        if failure is None and overflow.is_set():
            failure = "sandbox_output_limit"
        if any(thread.is_alive() for thread in workers):
            raise SandboxError("sandbox_cleanup_unverified")
        if failure:
            raise SandboxError(failure)
        if proc.returncode != 0:
            raise SandboxError("sandbox_tool_failed")
        try:
            result = json.loads(b"".join(out_chunks).decode("utf-8"))
            text = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
        except (UnicodeDecodeError, json.JSONDecodeError, TypeError):
            raise SandboxError("sandbox_result_invalid") from None
        if len(text.encode("utf-8")) > config.output_limit:
            raise SandboxError("sandbox_output_limit")
        with lease.lock:
            lease.cgroup = None
        _remove_empty_cgroup(child)
        return {"text": text, "status": "completed", "completed": True, "artifacts": []}
    except SandboxError:
        if child is not None:
            _kill_and_drain(child)
            if child.exists():
                _remove_empty_cgroup(child)
        raise
    except Exception:
        if child is not None:
            _kill_and_drain(child)
            if child.exists():
                _remove_empty_cgroup(child)
        raise SandboxError("sandbox_execution_failed") from None
    finally:
        for fd in (gate_r, gate_w):
            if fd is not None:
                try: os.close(fd)
                except OSError: pass
        with _LOCK:
            _LEASES.pop(key, None)
        if proc is not None and proc.poll() is None:
            # Before the gate opens this is only our trusted bootstrap. Closing
            # the gate makes it exit; no process-group fallback is used.
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=2)
        if workers and not _join_drainers(workers):
            raise SandboxError("sandbox_cleanup_unverified")


def cancel(key: str) -> bool:
    """Cancel a run, recording a tombstone even if spawn has not begun yet."""
    if not isinstance(key, str) or not key or len(key) > 200:
        raise SandboxError("sandbox_key_invalid")
    with _LOCK:
        lease = _LEASES.get(key)
        if lease is None:
            lease = _Lease()
            _LEASES[key] = lease
    with lease.lock:
        lease.event.set()
        child = lease.cgroup
    if child is not None:
        _kill_and_drain(child)
    return True
