"""Stateful, credential-free A1 tool-code session behind cgroup v2 + bwrap.

This module exposes code submission only to a trusted RPC/controller process.
The response channel is controlled by generated code; its text is untrusted and
must never decide authorization, billing, process status, or cleanup. A separate
control-plane broker must keep model credentials outside this session.
"""
from __future__ import annotations

import hashlib
import base64
try:
    import fcntl
except ImportError:  # Windows control-plane imports stay available for refusal/tests.
    fcntl = None
import json
import os
from pathlib import Path, PurePosixPath
import queue
import re
import shutil
import subprocess
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

try:
    from . import sandbox_backend as _backend
except ImportError:
    import sandbox_backend as _backend


class SessionError(Exception):
    """Stable refusal or outcome code; never includes request contents."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class SessionConfig:
    sandbox: _backend.SandboxConfig
    source_lock: Path
    # Each alias maps to an operator-controlled file path and its frozen SHA256.
    # Request JSON may select aliases but can never supply host paths.
    approved_inputs: dict[str, tuple[Path, str]] = field(default_factory=dict)
    rscript: Path | None = None
    r_runtime_root: Path | None = None
    session_wall_seconds: int = 1800
    # Conda R embeds its installation prefix. Mirror only the approved private
    # runtime tree, never its parent or a broader host filesystem.
    preserve_r_prefix: bool = False
    # When set, /work is bind-mounted to this host directory (the conversation
    # work dir) so files survive the sandbox process, matching upstream A1's
    # persistent path=. Default None keeps the isolated tmpfs used by tests.
    persistent_work_dir: Path | None = None


def _r_original_prefix_args(root: Path) -> list[str]:
    prefix = PurePosixPath(root.as_posix())
    if (not prefix.is_absolute() or len(prefix.parts) < 3 or prefix.parts[1] not in {'opt', 'srv'}
            or any(part in {'.', '..'} for part in prefix.parts)):
        raise SessionError('a1_r_original_prefix_invalid')
    args = []
    for parent in reversed(prefix.parents):
        if parent != PurePosixPath('/'):
            args += ['--dir', str(parent)]
    return args + ['--ro-bind', str(root), str(prefix)]


def _safe_input_config(alias: str, entry: tuple[Path, str]) -> tuple[str, Path, str]:
    if not isinstance(alias, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", alias):
        raise SessionError("a1_input_alias_invalid")
    if not isinstance(entry, tuple) or len(entry) != 2:
        raise SessionError("a1_input_config_invalid")
    try:
        path, expected = Path(entry[0]), entry[1]
    except (TypeError, ValueError):
        raise SessionError("a1_input_config_invalid") from None
    try:
        path = _backend._safe_path(path)
    except _backend.SandboxError:
        raise SessionError("a1_input_unavailable") from None
    if not isinstance(expected, str) or not re.fullmatch(r"[0-9a-f]{64}", expected):
        raise SessionError("a1_input_hash_invalid")
    try:
        info = path.lstat()
        if path.is_symlink() or not path.is_file() or info.st_size > 2_000_000_000:
            raise SessionError("a1_input_unavailable")
    except OSError:
        raise SessionError("a1_input_unavailable") from None
    return alias, path, expected


def _open_nofollow(path: Path) -> int:
    """Open every path component without following symlinks (openat walk)."""
    flags = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0)
    directory_flags = flags | getattr(os, "O_DIRECTORY", 0)
    current = os.open(path.anchor, directory_flags)
    try:
        for part in path.parts[1:-1]:
            next_fd = os.open(part, directory_flags, dir_fd=current)
            os.close(current)
            current = next_fd
        result = os.open(path.parts[-1], flags, dir_fd=current)
        return result
    finally:
        os.close(current)


def _open_directory_nofollow(path: Path) -> int:
    """Open an absolute directory path without following any symlink component."""
    if not path.is_absolute() or path.anchor != "/":
        raise OSError("absolute POSIX directory required")
    flags = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_DIRECTORY", 0)
    current = os.open("/", flags)
    try:
        for part in path.parts[1:]:
            next_fd = os.open(part, flags, dir_fd=current)
            os.close(current)
            current = next_fd
        return current
    except BaseException:
        os.close(current)
        raise


def _snapshot_input(alias: str, path: Path, expected: str) -> int:
    required = ("memfd_create", "MFD_ALLOW_SEALING", "MFD_CLOEXEC")
    seals = ("F_ADD_SEALS", "F_SEAL_SEAL", "F_SEAL_SHRINK", "F_SEAL_GROW", "F_SEAL_WRITE", "F_GET_SEALS")
    if fcntl is None or any(not hasattr(os, name) for name in required) or any(not hasattr(fcntl, name) for name in seals):
        raise SessionError("a1_sealed_memfd_unavailable")
    fd = -1
    source = -1
    try:
        source = _open_nofollow(path)
        before = os.fstat(source)
        if not __import__("stat").S_ISREG(before.st_mode) or before.st_size > 2_000_000_000:
            raise SessionError("a1_input_unavailable")
        fd = os.memfd_create("biomni-" + alias, os.MFD_ALLOW_SEALING | os.MFD_CLOEXEC)
        digest = hashlib.sha256()
        total = 0
        while True:
            block = os.read(source, 1024 * 1024)
            if not block:
                break
            total += len(block)
            if total > 2_000_000_000:
                raise SessionError("a1_input_too_large")
            digest.update(block)
            view = memoryview(block)
            while view:
                written = os.write(fd, view)
                view = view[written:]
        after = os.fstat(source)
        if (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns) != \
                (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns):
            raise SessionError("a1_input_changed_during_snapshot")
        if digest.hexdigest() != expected:
            raise SessionError("a1_input_hash_mismatch")
        fcntl.fcntl(fd, fcntl.F_ADD_SEALS,
                    fcntl.F_SEAL_SEAL | fcntl.F_SEAL_SHRINK | fcntl.F_SEAL_GROW | fcntl.F_SEAL_WRITE)
        actual = fcntl.fcntl(fd, fcntl.F_GET_SEALS)
        required_seals = fcntl.F_SEAL_SEAL | fcntl.F_SEAL_SHRINK | fcntl.F_SEAL_GROW | fcntl.F_SEAL_WRITE
        if actual & required_seals != required_seals:
            raise SessionError("a1_memfd_seal_failed")
        os.lseek(fd, 0, os.SEEK_SET)
        return fd
    except SessionError:
        if fd >= 0: os.close(fd)
        raise
    except (OSError, AttributeError, ValueError):
        if fd >= 0: os.close(fd)
        raise SessionError("a1_sealed_memfd_unavailable") from None
    finally:
        if source >= 0: os.close(source)


def _snapshot_inputs(config: SessionConfig) -> dict[str, int]:
    snapshots: dict[str, int] = {}
    try:
        for alias, entry in sorted(config.approved_inputs.items()):
            safe_alias, path, expected = _safe_input_config(alias, entry)
            snapshots[safe_alias] = _snapshot_input(safe_alias, path, expected)
        return snapshots
    except BaseException:
        for fd in snapshots.values():
            try: os.close(fd)
            except OSError: pass
        raise


def _request_deadline(started_at: float, timeout_seconds: int, session_deadline: float) -> float:
    return min(started_at + timeout_seconds, session_deadline)


def _execution_result(result: dict[str, Any], calls: int) -> dict[str, Any]:
    """Shape one untrusted payload frame into the trusted execution result.

    ``status`` stays the call-completion contract consumed by
    a1_control_adapter. The child program's own exit status is reported
    separately as ``exitCode``/``stderr`` so a non-zero exit is visible without
    aborting the whole agent run (e.g. a non-zero grep).
    """
    exit_code = result.get("exitCode")
    if isinstance(exit_code, bool) or not isinstance(exit_code, int):
        exit_code = None
    stderr = result.get("stderr")
    return {"text": str(result.get("text", ""))[:MAX_RESPONSE_CHARS], "status": "completed",
            "callCount": calls, "exitCode": exit_code,
            "stderr": stderr if isinstance(stderr, str) else ""}


def _mount_command(config: SessionConfig, input_fds: dict[str, int] | None = None) -> list[str]:
    base = config.sandbox
    runtime = _backend._runtime_path(base.runtime_root)  # type: ignore[arg-type]
    python = _backend._safe_path(base.python_executable)
    try:
        python_relative = python.relative_to(runtime)
    except ValueError:
        raise SessionError("sandbox_runtime_layout_invalid") from None
    if python.parent != runtime / "bin" or not python.name.startswith("python"):
        raise SessionError("sandbox_runtime_layout_invalid")
    source = _backend._safe_path(base.source_root)
    if config.source_lock.is_symlink() or not config.source_lock.is_file():
        raise SessionError("a1_source_lock_unavailable")
    try:
        from .a1_executor import verify_source_lock
    except ImportError:
        from a1_executor import verify_source_lock
    try:
        verify_source_lock(source, config.source_lock)
    except RuntimeError:
        raise SessionError("biomni_source_lock_mismatch") from None
    if not config.rscript and config.r_runtime_root:
        raise SessionError("a1_r_runtime_invalid")
    rscript_path = None
    rroot = None
    if config.rscript is not None:
        rroot = _backend._runtime_path(config.r_runtime_root) if config.r_runtime_root is not None else None
        if rroot is None:
            raise SessionError("a1_r_runtime_unavailable")
        rscript_path = _backend._safe_path(config.rscript)
        if not rscript_path.is_file() or not os.access(rscript_path, os.X_OK):
            raise SessionError("a1_r_runtime_unavailable")
        try:
            rscript_path.relative_to(rroot)
        except ValueError:
            raise SessionError("a1_r_runtime_invalid") from None
    mounts = dict(input_fds or {})
    if set(mounts) != set(config.approved_inputs):
        raise SessionError("a1_input_snapshot_missing")
    try:
        bwrap = _backend._bwrap_executable(base)
    except _backend.SandboxError as error:
        raise SessionError(error.code) from None
    args = [bwrap, "--die-with-parent", "--new-session", "--unshare-user", "--unshare-pid",
            "--unshare-net", "--unshare-ipc", "--unshare-uts", "--cap-drop", "ALL"]
    # These are read-only trusted operating-system trees, not a minimal image.
    # Deployment must ensure they contain no service credentials or user data.
    for host in ("/usr", "/bin", "/lib", "/lib64"):
        if os.path.exists(host):
            args += ["--ro-bind", host, host]
    if config.persistent_work_dir is not None:
        host_work = Path(config.persistent_work_dir)
        try:
            if host_work.is_symlink() or not host_work.is_dir():
                raise SessionError("a1_persistent_work_dir_invalid")
            host_work = host_work.resolve()
        except SessionError:
            raise
        except OSError as error:
            raise SessionError("a1_persistent_work_dir_unavailable") from error
        args += ["--bind", str(host_work), "/work"]
    else:
        args += ["--tmpfs", "/work"]
    args += ["--tmpfs", "/tmp", "--proc", "/proc", "--dev", "/dev",
             "--dir", "/upstream", "--ro-bind", str(source / "biomni"), "/upstream/biomni",
             "--ro-bind", str(runtime), "/runtime"]
    if mounts:
        args += ["--dir", "/inputs"]
        for alias, fd in sorted(mounts.items()):
            if isinstance(fd, bool) or not isinstance(fd, int) or fd < 0:
                raise SessionError("a1_input_snapshot_missing")
            args += ["--ro-bind-data", str(fd), f"/inputs/{alias}"]
    if rroot is not None and rscript_path is not None:
        args += ["--ro-bind", str(rroot), "/r-runtime"]
        if config.preserve_r_prefix:
            args += _r_original_prefix_args(rroot)
        # Debian's /usr/bin/which is an /etc/alternatives link. Expose only its
        # verified canonical file rather than the host's configuration tree.
        try:
            command = shutil.which('which', path='/usr/bin:/bin')
            tool = Path(command).resolve(strict=True) if command else None
            info = tool.stat() if tool is not None else None
            if (tool is None or not tool.is_file() or info.st_uid not in {0, os.getuid()}
                    or info.st_mode & 0o022 or not os.access(tool, os.X_OK)):
                raise SessionError('a1_r_system_tool_unavailable')
        except OSError:
            raise SessionError('a1_r_system_tool_unavailable') from None
        if Path('/usr/bin/which').is_symlink():
            if os.readlink('/usr/bin/which') != '/etc/alternatives/which':
                raise SessionError('a1_r_system_tool_unavailable')
            # R's Sys.which embeds /usr/bin/which, so PATH alone cannot repair
            # this link. These are new empty dirs plus one RO public OS file;
            # the host /etc tree is never mounted.
            args += ['--dir', '/etc', '--dir', '/etc/alternatives',
                     '--ro-bind', str(tool), '/etc/alternatives/which']
    args += ["--chdir", "/work", "--", "/runtime/" + python_relative.as_posix(), "-I", "-B",
             "/a1_sandbox_payload.py"]
    # Payload is part of the service code. Mount its exact file; do not expose
    # the service checkout, configuration, credentials, or parent home.
    separator = args.index("--")
    args[separator:separator] = ["--ro-bind", str(Path(__file__).resolve().with_name("a1_sandbox_payload.py")), "/a1_sandbox_payload.py"]
    # Offline tool mirrors are plain stdlib Python in the service tree. Mount the
    # single file under the existing read-only /upstream import root.
    offline_tools = Path(__file__).resolve().with_name("offline_tools.py")
    if offline_tools.is_file():
        args[separator:separator] = ["--ro-bind", str(offline_tools), "/upstream/offline_tools.py"]
    sandbox_path = "/runtime/bin:/sandbox-env/bin:/usr/local/bin:/usr/bin:/bin"
    sandbox_env = (os.environ.get("BIOGENIUS_A1_SANDBOX_ENV") or "").strip() or "/opt/biomni-sandbox-env"
    if Path(sandbox_env).is_dir():
        args[separator:separator] = ["--ro-bind", sandbox_env, "/sandbox-env"]
    clean = ["--clearenv", "--setenv", "PATH", sandbox_path, "--setenv", "LANG", "C.UTF-8",
             "--setenv", "LC_ALL", "C.UTF-8", "--setenv", "PYTHONNOUSERSITE", "1", "--setenv", "PYTHONPATH", "/sandbox-env:/upstream" if Path(sandbox_env).is_dir() else "/upstream"]
    if rscript_path is not None:
        clean += ["--setenv", "BIOMNI_RSCRIPT", "/r-runtime/" + rscript_path.relative_to(rroot).as_posix()]
    args[1:1] = clean
    return args


@dataclass
class _Frame:
    raw: bytes
    error: str | None = None


class A1SandboxSession:
    """Own one persistent, no-network REPL and its per-run resource cgroup."""

    def __init__(self, config: SessionConfig, budget: dict[str, Any], run_id: str):
        self.config = config
        self._input_fds: dict[str, int] = {}
        try:
            self.cpu_seconds, self.memory_mb = _backend._budget(budget, config.sandbox)
        except _backend.SandboxError as error:
            raise SessionError(error.code) from None
        self.max_calls = budget["maxToolCalls"]
        # Executor semantic ceiling: Biomni's recursion_limit is 500.
        if self.max_calls > 500:
            raise SessionError("sandbox_budget_invalid")
        if not isinstance(run_id, str) or not run_id or len(run_id) > 120:
            raise SessionError("a1_run_id_invalid")
        try:
            self.max_output = min(config.sandbox.output_limit, 1_000_000)
            self.run_id = run_id
            self._id = uuid.uuid4().hex
            self._lock = threading.Lock()
            self._lifecycle_lock = threading.RLock()
            self._cancelled = threading.Event()
            self._watchdog_stop = threading.Event()
            self._cleanup_unknown = threading.Event()
            self._watchdog: threading.Thread | None = None
            self._closed = False
            self._calls = 0
            self._process: subprocess.Popen | None = None
            self._cgroup: Path | None = None
            self._frames: queue.Queue[_Frame] = queue.Queue(maxsize=8)
            self._stderr_size = 0
            self._stderr_lock = threading.Lock()
            self._stderr_overflow = threading.Event()
            self._workers: list[threading.Thread] = []
            if not isinstance(config.session_wall_seconds, int) or isinstance(config.session_wall_seconds, bool) or not 1 <= config.session_wall_seconds <= 86_400:
                raise SessionError("a1_session_config_invalid")
            self._session_deadline = time.monotonic() + config.session_wall_seconds
            ready = _backend.preflight(config.sandbox)
            self._cgroup = _backend._child_cgroup(config.sandbox, Path(ready["cgroupRoot"]), run_id,
                                                   self.cpu_seconds, self.memory_mb)
            self._cpu_start = _backend._cpu_usage(self._cgroup)
            self._input_fds = _snapshot_inputs(config)
            command = _mount_command(config, self._input_fds)
            self._spawn(command, self._input_fds)
            self._await_ready()
            self._close_input_fds()
            self._watchdog = threading.Thread(target=self._watch_session_deadline, daemon=True)
            self._watchdog.start()
        except SessionError:
            self._dispose_after_failed_start()
            raise
        except _backend.SandboxError as error:
            self._dispose_after_failed_start()
            raise SessionError(error.code) from None
        except Exception:
            self._dispose_after_failed_start()
            raise SessionError("a1_session_start_failed") from None

    def _spawn(self, command: list[str], input_fds: dict[str, int]) -> None:
        gate_r, gate_w = os.pipe()
        bootstrap = ("import os,sys,ctypes; fd=int(sys.argv[1]); gate=os.read(fd,1); os.close(fd); "
                     "sys.exit(125) if gate!=b'1' else None; libc=ctypes.CDLL(None); "
                     "sys.exit(126) if libc.prctl(38,1,0,0,0)!=0 else None; os.execv(sys.argv[2],sys.argv[2:])")
        proc = None
        try:
            proc = subprocess.Popen([str(self.config.sandbox.python_executable), "-I", "-c", bootstrap,
                                     str(gate_r), *command], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, env=_backend._clean_env(), close_fds=True,
                                    pass_fds=(gate_r, *self._input_fds.values()), start_new_session=True)
            self._process = proc
            os.close(gate_r); gate_r = -1
            _backend._place_then_release(proc, self._cgroup, gate_w)
            os.close(gate_w); gate_w = -1
            self._workers = [
                threading.Thread(target=self._read_stdout, daemon=True),
                threading.Thread(target=self._read_stderr, daemon=True),
            ]
            for thread in self._workers:
                thread.start()
        except BaseException:
            if proc is not None:
                try: proc.kill(); proc.wait(timeout=2)
                except Exception: pass
            raise
        finally:
            for fd in (gate_r, gate_w):
                if fd >= 0:
                    try: os.close(fd)
                    except OSError: pass

    def _await_ready(self) -> None:
        deadline = min(self._session_deadline, time.monotonic() + 10)
        while time.monotonic() < deadline:
            if self._process is None or self._process.poll() is not None:
                raise SessionError("a1_session_start_failed")
            try:
                frame = self._frames.get(timeout=min(0.05, max(0, deadline - time.monotonic())))
            except queue.Empty:
                continue
            if frame.error:
                raise SessionError("a1_session_start_failed")
            try:
                value = json.loads(frame.raw)
            except (json.JSONDecodeError, UnicodeDecodeError):
                raise SessionError("a1_session_start_failed") from None
            if value == {"type": "ready"}:
                return
            raise SessionError("a1_session_start_failed")
        raise SessionError("a1_session_start_timeout")

    def _close_input_fds(self) -> None:
        fds, self._input_fds = self._input_fds, {}
        for fd in fds.values():
            try: os.close(fd)
            except OSError: pass

    def _watch_session_deadline(self) -> None:
        delay = max(0.0, self._session_deadline - time.monotonic())
        if self._watchdog_stop.wait(delay):
            return
        self._cancelled.set()
        try:
            self._terminate()
        except SessionError:
            self._cleanup_unknown.set()

    def _read_stdout(self) -> None:
        process = self._process
        assert process and process.stdout
        try:
            while True:
                raw = process.stdout.readline(self.max_output + 2)
                if not raw:
                    break
                error = "frame_invalid" if len(raw) > self.max_output + 1 or not raw.endswith(b"\n") else None
                frame = _Frame(raw[:self.max_output + 1], error)
                try: self._frames.put(frame, timeout=0.25)
                except queue.Full:
                    self._cancelled.set()
                    break
        except (OSError, ValueError):
            pass
        finally:
            try: self._frames.put_nowait(_Frame(b"", "session_output_closed"))
            except queue.Full: pass

    def _read_stderr(self) -> None:
        process = self._process
        assert process and process.stderr
        try:
            while True:
                block = process.stderr.read(8192)
                if not block: break
                with self._stderr_lock:
                    self._stderr_size += len(block)
                    if self._stderr_size > self.max_output:
                        self._stderr_overflow.set()
        except (OSError, ValueError):
            pass

    def _wait_frame(self, expected_id: str, deadline: float) -> dict[str, Any]:
        while time.monotonic() < deadline:
            if self._cancelled.is_set():
                if self._cleanup_unknown.is_set():
                    raise SessionError("sandbox_cleanup_unverified")
                raise SessionError("execution_cancelled")
            if self._stderr_overflow.is_set():
                raise SessionError("sandbox_output_limit")
            if self._backend_cpu() >= self.cpu_seconds * 1_000_000:
                raise SessionError("sandbox_cpu_limit")
            try: frame = self._frames.get(timeout=min(0.025, max(0, deadline-time.monotonic())))
            except queue.Empty: continue
            if frame.error:
                raise SessionError(frame.error)
            try: result = json.loads(frame.raw)
            except (json.JSONDecodeError, UnicodeDecodeError):
                raise SessionError("sandbox_result_invalid") from None
            if not isinstance(result, dict) or result.get("id") != expected_id:
                # Generated code controls its namespace and stdout. Treat bad
                # frames as untrusted child output and poison this whole session.
                raise SessionError("sandbox_result_invalid")
            return result
        if time.monotonic() >= self._session_deadline:
            raise SessionError("sandbox_session_wall_limit")
        raise SessionError("sandbox_timeout")

    def _backend_cpu(self) -> int:
        try:
            with self._lifecycle_lock:
                if self._cgroup is None:
                    raise SessionError("execution_cancelled")
                cgroup = self._cgroup
            return _backend._cpu_usage(cgroup)
        except _backend.SandboxError as error: raise SessionError(error.code) from None

    def execute(self, language: str, code: str, timeout_seconds: int = 600) -> dict[str, Any]:
        if language not in {"python", "bash", "r"} or not isinstance(code, str) or isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, int):
            raise SessionError("a1_request_invalid")
        body = code.encode("utf-8")
        if len(body) > 512_000 or not 1 <= timeout_seconds <= 3600:
            raise SessionError("a1_request_invalid")
        with self._lock:
            if self._closed or self._cancelled.is_set(): raise SessionError("execution_cancelled")
            if self._calls >= self.max_calls: raise SessionError("sandbox_tool_budget_exceeded")
            if self._process is None or self._process.poll() is not None: raise SessionError("sandbox_session_exited")
            self._calls += 1
            request_id = f"{self._calls}-{uuid.uuid4().hex}"
            framed = json.dumps({"id": request_id, "language": language, "code": code},
                                ensure_ascii=False, separators=(",", ":")).encode() + b"\n"
            writer_failure: list[BaseException] = []
            def write():
                try:
                    assert self._process and self._process.stdin
                    self._process.stdin.write(framed); self._process.stdin.flush()
                except BaseException as exc: writer_failure.append(exc)
            writer = threading.Thread(target=write, daemon=True); writer.start()
            now = time.monotonic()
            if now >= self._session_deadline:
                self.cancel()
                raise SessionError("sandbox_session_wall_limit")
            deadline = _request_deadline(now, timeout_seconds, self._session_deadline)
            try:
                result = self._wait_frame(request_id, deadline)
                writer.join(timeout=0.1)
                if writer.is_alive() or writer_failure: raise SessionError("sandbox_cleanup_unverified")
                if not result.get("ok"):
                    raise SessionError("sandbox_generated_code_failed")
                return _execution_result(result, self._calls)
            except SessionError:
                self.cancel()
                raise

    def export_artifacts(self, names: list[str] | tuple[str, ...], output_dir: Path) -> dict[str, Any]:
        """Export requested /work basenames and stage them in a trusted private directory.

        This terminal operation has its own fixed artifact limits and does not
        consume the generated-code call budget. `output_dir` is supplied by the
        trusted caller, never by a remote request. Returned paths are local
        control-plane paths and must not be forwarded in RPC responses.
        """
        safe_names = _validated_artifact_names(names)
        if not isinstance(output_dir, (str, os.PathLike)):
            raise SessionError("a1_artifact_destination_invalid")
        with self._lock:
            if self._closed or self._cancelled.is_set():
                raise SessionError("execution_cancelled")
            if self._process is None or self._process.poll() is not None:
                raise SessionError("sandbox_session_exited")
            request_id = "export-" + uuid.uuid4().hex
            chunk_bytes = min(ARTIFACT_CHUNK_BYTES, max(1, (self.max_output - 512) * 3 // 4))
            request = json.dumps({"id": request_id, "action": "export", "names": safe_names,
                                  "chunkBytes": chunk_bytes},
                                 separators=(",", ":")).encode("utf-8") + b"\n"
            artifacts: list[dict[str, Any]] = []
            total = 0
            writer_failure: list[BaseException] = []

            def write_request() -> None:
                try:
                    assert self._process and self._process.stdin
                    self._process.stdin.write(request)
                    self._process.stdin.flush()
                except BaseException as exc:
                    writer_failure.append(exc)

            writer = threading.Thread(target=write_request, daemon=True)
            writer.start()
            try:
                if time.monotonic() >= self._session_deadline:
                    raise SessionError("sandbox_session_wall_limit")
                for name in safe_names:
                    start = self._wait_frame(request_id, self._session_deadline)
                    if start.get("type") == "artifact_error":
                        raise SessionError("a1_artifact_export_failed")
                    expected_mime = ARTIFACT_MIME_BY_EXT[os.path.splitext(name)[1]]
                    if start != {"id": request_id, "type": "artifact_start", "name": name,
                                 "mime": expected_mime}:
                        raise SessionError("a1_artifact_protocol_invalid")
                    data = bytearray()
                    digest = hashlib.sha256()
                    sequence = 0
                    partial_seen = False
                    while True:
                        frame = self._wait_frame(request_id, self._session_deadline)
                        if frame.get("type") == "artifact_error":
                            raise SessionError("a1_artifact_export_failed")
                        if frame.get("type") == "artifact_end":
                            expected = {"id": request_id, "type": "artifact_end", "name": name,
                                        "size": len(data), "sha256": digest.hexdigest()}
                            if frame != expected:
                                raise SessionError("a1_artifact_integrity_failed")
                            break
                        if (partial_seen or frame.get("type") != "artifact_chunk"
                                or set(frame) != {"id", "type", "name", "sequence", "data"}
                                or frame.get("name") != name or frame.get("sequence") != sequence
                                or isinstance(frame.get("sequence"), bool)):
                            raise SessionError("a1_artifact_protocol_invalid")
                        encoded = frame.get("data")
                        if not isinstance(encoded, str) or len(encoded) > 64 * 1024:
                            raise SessionError("a1_artifact_protocol_invalid")
                        try:
                            chunk = base64.b64decode(encoded.encode("ascii"), validate=True)
                        except (UnicodeEncodeError, ValueError):
                            raise SessionError("a1_artifact_protocol_invalid") from None
                        if (not chunk or len(chunk) > chunk_bytes
                                or base64.b64encode(chunk).decode("ascii") != encoded):
                            raise SessionError("a1_artifact_protocol_invalid")
                        if len(chunk) < chunk_bytes:
                            partial_seen = True
                        sequence += 1
                        if sequence > (ARTIFACT_MAX_FILE_BYTES + chunk_bytes - 1) // chunk_bytes:
                            raise SessionError("a1_artifact_size_limit")
                        if len(data) + len(chunk) > ARTIFACT_MAX_FILE_BYTES or total + len(data) + len(chunk) > ARTIFACT_MAX_TOTAL_BYTES:
                            raise SessionError("a1_artifact_size_limit")
                        data.extend(chunk)
                        digest.update(chunk)
                    total += len(data)
                    artifacts.append({"name": name, "mime": expected_mime, "size": len(data),
                                      "sha256": digest.hexdigest(), "data": bytes(data)})

                done = self._wait_frame(request_id, self._session_deadline)
                if done != {"id": request_id, "type": "artifact_done", "count": len(safe_names), "total": total}:
                    raise SessionError("a1_artifact_protocol_invalid")
                writer.join(timeout=0.1)
                if writer.is_alive() or writer_failure:
                    raise SessionError("sandbox_cleanup_unverified")
                # Export is terminal: no artifact reaches a caller unless the
                # entire execution cgroup has been killed and proven empty.
                self._closed = True
                self._terminate()
                paths = self._stage_artifacts(artifacts, output_dir)
                return {"status": "completed", "artifacts": paths}
            except SessionError:
                self._closed = True
                self._cancelled.set()
                try:
                    self._terminate()
                except SessionError:
                    raise SessionError("sandbox_cleanup_unverified") from None
                raise
            except BaseException:
                self._closed = True
                self._cancelled.set()
                try:
                    self._terminate()
                except SessionError:
                    raise SessionError("sandbox_cleanup_unverified") from None
                raise SessionError("a1_artifact_export_failed") from None

    @staticmethod
    def _stage_artifacts(artifacts: list[dict[str, Any]], output_dir: Path) -> list[dict[str, Any]]:
        try:
            destination = Path(os.path.abspath(os.fspath(output_dir)))
            info = destination.lstat()
            if (destination.is_symlink() or not destination.is_dir()
                    or not hasattr(os, "geteuid") or info.st_uid != os.geteuid()
                    or info.st_mode & 0o077):
                raise SessionError("a1_artifact_destination_invalid")
            dir_fd = _open_directory_nofollow(destination)
        except SessionError:
            raise
        except OSError:
            raise SessionError("a1_artifact_destination_invalid") from None
        created: list[str] = []
        result: list[dict[str, Any]] = []
        try:
            if os.fstat(dir_fd).st_uid != os.geteuid() or os.fstat(dir_fd).st_mode & 0o077:
                raise SessionError("a1_artifact_destination_invalid")
            opened = os.fstat(dir_fd)
            if (opened.st_dev, opened.st_ino) != (info.st_dev, info.st_ino):
                raise SessionError("a1_artifact_destination_invalid")
            for artifact in artifacts:
                name, data = artifact["name"], artifact["data"]
                flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
                fd = os.open(name, flags, 0o600, dir_fd=dir_fd)
                created.append(name)
                try:
                    view = memoryview(data)
                    while view:
                        written = os.write(fd, view)
                        if written <= 0:
                            raise OSError("short artifact write")
                        view = view[written:]
                    os.fsync(fd)
                finally:
                    os.close(fd)
                result.append({key: artifact[key] for key in ("name", "mime", "size", "sha256")}
                              | {"path": str(destination / name)})
            return result
        except SessionError:
            for name in created:
                try: os.unlink(name, dir_fd=dir_fd)
                except OSError: pass
            raise
        except OSError:
            for name in created:
                try: os.unlink(name, dir_fd=dir_fd)
                except OSError: pass
            raise SessionError("a1_artifact_stage_failed") from None
        finally:
            os.close(dir_fd)

    def cancel(self) -> None:
        self._cancelled.set()
        self._terminate()

    def close(self) -> None:
        self._closed = True
        self._terminate()

    def _terminate(self) -> None:
        self._close_input_fds()
        self._watchdog_stop.set()
        watchdog = self._watchdog
        if watchdog is not None and watchdog is not threading.current_thread():
            watchdog.join(timeout=1)
            if watchdog.is_alive():
                raise SessionError("sandbox_cleanup_unverified")
        with self._lifecycle_lock:
            cgroup, process = self._cgroup, self._process
            if cgroup is not None:
                try: _backend._kill_and_drain(cgroup)
                except _backend.SandboxError: raise SessionError("sandbox_cleanup_unverified") from None
            if process is not None:
                try: process.wait(timeout=2)
                except subprocess.TimeoutExpired: raise SessionError("sandbox_cleanup_unverified") from None
            for worker in self._workers:
                worker.join(timeout=2)
                if worker.is_alive(): raise SessionError("sandbox_cleanup_unverified")
            if cgroup is not None:
                try: _backend._remove_empty_cgroup(cgroup)
                except _backend.SandboxError: raise SessionError("sandbox_cleanup_unverified") from None
            self._cgroup = None
            self._process = None

    def _dispose_after_failed_start(self) -> None:
        self._close_input_fds()
        cleanup_ok = True
        if self._cgroup is not None:
            try:
                _backend._kill_and_drain(self._cgroup)
                _backend._remove_empty_cgroup(self._cgroup)
            except Exception:
                cleanup_ok = False
            self._cgroup = None
        if self._process is not None and self._process.poll() is None:
            try: self._process.kill(); self._process.wait(timeout=2)
            except Exception: pass
        self._process = None
        if not cleanup_ok:
            raise SessionError("sandbox_cleanup_unverified")


MAX_RESPONSE_CHARS = 100_000
ARTIFACT_MAX_COUNT = 16
ARTIFACT_MAX_TOTAL_BYTES = 32 * 1024 * 1024
ARTIFACT_MAX_FILE_BYTES = 16 * 1024 * 1024
ARTIFACT_CHUNK_BYTES = 48 * 1024
ARTIFACT_MIME_BY_EXT = {
    ".csv": "text/csv", ".tsv": "text/tab-separated-values",
    ".json": "application/json", ".txt": "text/plain",
    ".png": "image/png", ".pdf": "application/pdf",
}
_ARTIFACT_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\Z")


def _validated_artifact_names(names: Any) -> list[str]:
    if not isinstance(names, (list, tuple)) or not 1 <= len(names) <= ARTIFACT_MAX_COUNT:
        raise SessionError("a1_artifact_manifest_invalid")
    result: list[str] = []
    devices = {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)),
               *(f"LPT{i}" for i in range(1, 10))}
    for name in names:
        if (not isinstance(name, str) or not _ARTIFACT_NAME.fullmatch(name)
                or name in {".", ".."} or ".." in name or "/" in name or "\\" in name
                or os.path.basename(name) != name):
            raise SessionError("a1_artifact_name_invalid")
        stem, ext = os.path.splitext(name)
        if not stem or ext not in ARTIFACT_MIME_BY_EXT:
            raise SessionError("a1_artifact_type_invalid")
        if stem.split(".", 1)[0].upper() in devices:
            raise SessionError("a1_artifact_name_invalid")
        result.append(name)
    if len(set(result)) != len(result):
        raise SessionError("a1_artifact_manifest_invalid")
    return result
