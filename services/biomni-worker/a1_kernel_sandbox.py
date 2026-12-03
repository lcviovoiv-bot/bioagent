"""A1 kernel 的 bwrap 沙箱执行器（fail-closed，替代进程内 ``exec``）。

问题
----
``BIOMNI_A1_KERNEL_EXECUTOR=persistent`` 用 ``a1_kernel_adapter.PersistentPythonExecutor``
在 **kernel 进程内** ``exec()`` 生成的代码：

* 没有 bwrap、没有 cgroup，进程本身持有 ``DEEPSEEK_API_KEY``；
* 能读 ``/opt/biomni/app/.env``，能读宿主 ``/tmp``（模型能看到别人的
  ``/tmp/airway-*``），跨会话互相可见；
* ``#!BASH`` 块里的 ``python3`` 落到系统解释器（无 pandas），每个脚本先
  ImportError、再换成 venv 解释器重试，形成 230s 级的"探索税"。

本模块把执行搬到仓库**已有**的硬化沙箱上（``a1_sandbox_session`` = bwrap +
委派 cgroup v2 + 帧协议 + 截止时间；``a1_sandbox_payload`` = 沙箱内 REPL），
不再发明第二套隔离：

* **懒启动**：第一次 ``execute`` 才起会话，失败的启动直接抛
  ``KernelSandboxError(code)``（如 ``sandbox_bwrap_unavailable`` /
  ``sandbox_cgroup_not_mounted``），**绝不**静默退回 persistent（fail-closed）。
* **每会话一个可写工作目录**（``<work_root>/conversations/<cid>``），挂在
  ``/work`` 与它自己的绝对路径上；``/tmp`` 仍是每会话独立 tmpfs。
* **运行时按原始绝对路径只读挂载**：venv + user-site + conda env。不做
  ``/runtime`` 重映射 —— venv 的 ``pyvenv.cfg`` 里 ``home=`` 是绝对路径，
  重映射会让解释器找不到 stdlib 与 site-packages。
* **``--unshare-net`` 恒开**：出口只有一条 UDS relay（``a1_sandbox_egress``），
  云元数据与私网端口在内核层就不可达。

对外只暴露 ``KernelSandboxError`` / ``KernelSandboxConfig`` /
``build_bwrap_command`` / ``KernelSandboxExecutor``。
"""
from __future__ import annotations

import os
import stat
import sys
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping

try:  # 作为包的一部分导入（生产：services/biomni-worker 在同目录）
    from . import a1_sandbox_session as _session
    from . import sandbox_backend as _backend
except ImportError:  # 直接被脚本/测试以顶层模块导入
    import a1_sandbox_session as _session
    import sandbox_backend as _backend

DEFAULT_WORK_ROOT = "/var/lib/biomni-kernel"
DEFAULT_EGRESS_SOCKET = "/run/a1-egress/proxy.sock"
DEFAULT_CLI_TOOLS_ROOT = "/opt/biomni/cli-tools"
# 沙箱内 payload 的 relay 监听端口（见 a1_sandbox_payload.A1_SANDBOX_PROXY_PORT）。
PROXY_PORT = 3128
# 上游 Biomni 的 recursion_limit；单轮工具调用上限与它对齐，而不是自创一个更大的数。
RECURSION_LIMIT = 500
NETWORK_MODES = frozenset({"none", "allowlist"})
RUNTIMES = frozenset({"python", "bash", "r", "cli"})
# 这些 SessionError.code 表示"超时"而不是"代码本身错了"，映射成 timedOut=True。
TIMEOUT_CODES = frozenset({"request_timeout", "sandbox_session_wall_limit"})
# 会话级错误之后必须丢弃会话：下一次 execute 重新懒启动，而不是把一个半死的
# REPL 继续喂给后续轮次（仍然走 bwrap，不是退回进程内 exec）。
RESET_CODES = frozenset({
    "execution_cancelled", "sandbox_session_exited", "sandbox_timeout",
    "sandbox_session_wall_limit", "sandbox_cleanup_unverified", "sandbox_result_invalid",
    "sandbox_output_limit", "sandbox_cpu_limit", "sandbox_tool_budget_exceeded",
})


class KernelSandboxError(RuntimeError):
    """稳定拒绝/失败码；消息里永远不含请求内容或宿主路径。"""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _config_invalid() -> KernelSandboxError:
    return KernelSandboxError("a1_kernel_sandbox_config_invalid")


def _as_int(env: Mapping[str, str], name: str, default: int, low: int, high: int) -> int:
    """读一个带范围的整数环境变量；空/缺省用默认值，非法值 fail-closed。"""
    raw = env.get(name)
    if raw is None or raw.strip() == "":
        return default
    try:
        value = int(raw.strip(), 10)
    except (TypeError, ValueError):
        raise _config_invalid() from None
    if not low <= value <= high:
        raise _config_invalid()
    return value


def _as_path(env: Mapping[str, str], name: str, default: str | None = None) -> Path | None:
    raw = env.get(name)
    if raw is None or raw.strip() == "":
        raw = default
    if raw is None or raw.strip() == "":
        return None
    path = Path(raw.strip())
    if not path.is_absolute():
        raise _config_invalid()
    return path


def _service_home() -> Path | None:
    """服务账号的 home。用 pwd 查真实 home，而不是在沙箱语境里猜 ``~``。"""
    try:
        import pwd  # noqa: PLC0415 - 仅 POSIX 有
    except ImportError:
        return None
    try:
        return Path(pwd.getpwuid(os.getuid()).pw_dir)
    except (KeyError, OSError, AttributeError):
        return None


def _venv_config_home(runtime_root: Path) -> Path | None:
    """读 venv 的 ``pyvenv.cfg``，返回 ``home=`` 指向的目录（通常是 conda env/bin）。"""
    try:
        text = (runtime_root / "pyvenv.cfg").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    for line in text.splitlines():
        key, _, value = line.partition("=")
        if key.strip().lower() == "home" and value.strip():
            return Path(value.strip())
    return None


def _site_package_dirs(root: Path) -> list[str]:
    """在一个只读树里找 ``python3.*/site-packages``（含 ``lib/`` 一层）。"""
    found: list[str] = []
    try:
        candidates = sorted(root.glob("python3.*/site-packages")) + sorted(root.glob("lib/python3.*/site-packages"))
    except OSError:
        return found
    for item in candidates:
        try:
            if item.is_dir():
                found.append(str(item))
        except OSError:
            continue
    return found


def _default_extra_ro_roots(runtime_root: Path) -> tuple[Path, ...]:
    """默认的两棵额外只读树：``$HOME/.local/lib`` 与 venv pyvenv.cfg 的 conda env。

    生产实测：venv 自身 site-packages 只有 29MB，``pip list`` 是合并视图，
    pandas/scanpy/rdkit 在 ``~/.local``，numpy/sklearn/statsmodels/PIL 在 conda env。
    """
    roots: list[Path] = []
    home = _service_home()
    if home is not None:
        roots.append(home / ".local" / "lib")
    cfg_home = _venv_config_home(runtime_root)
    if cfg_home is not None:
        roots.append(cfg_home.parent)
    return tuple(roots)


def _notify(message: str) -> None:
    """运维提示写 stderr（journald 会收），绝不影响 return 体。"""
    sys.stderr.write("a1-kernel-sandbox: %s\n" % message)


def _existing_ro_roots(candidates: tuple[Path, ...]) -> tuple[Path, ...]:
    """只保留真实存在的目录；不存在的**跳过并打一行**（不同机器布局不同）。"""
    kept: list[Path] = []
    for candidate in candidates:
        try:
            if candidate.is_dir() and not candidate.is_symlink():
                kept.append(Path(os.path.abspath(candidate)))
            else:
                _notify("extra ro root skipped (missing): %s" % candidate)
        except OSError:
            _notify("extra ro root skipped (unreadable): %s" % candidate)
    return tuple(kept)


def _validated_session_dir(session_dir: str | os.PathLike[str], work_root: Path) -> Path:
    """``session_dir`` 必须是 ``<work_root>/conversations/<cid>`` 的直接子目录。"""
    raw = Path(session_dir)
    if not raw.is_absolute() or ".." in raw.parts:
        raise KernelSandboxError("kernel_session_path_invalid")
    try:
        info = raw.lstat()
    except OSError:
        raise KernelSandboxError("kernel_session_path_invalid") from None
    if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
        raise KernelSandboxError("kernel_session_path_invalid")
    try:
        resolved = Path(os.path.realpath(raw))
        base = Path(os.path.realpath(Path(work_root) / "conversations"))
    except OSError:
        raise KernelSandboxError("kernel_session_path_invalid") from None
    try:
        relative = resolved.relative_to(base)
    except ValueError:
        raise KernelSandboxError("kernel_session_path_invalid") from None
    if len(relative.parts) != 1 or relative.parts[0] in {"", ".", ".."}:
        raise KernelSandboxError("kernel_session_path_invalid")
    return resolved


def _preserve_r_prefix(r_runtime_root: Path | None) -> bool:
    """conda R 的 ``R_HOME`` 是编译期绝对路径，运行时**不能**重映射前缀。

    workdir 模式通过"按原始绝对路径再挂一份 R 运行时"来实现这一点（见
    ``a1_sandbox_session._mount_command``），因此这里恒为 True 只是把语义写清楚：
    R 必须在它自己的绝对前缀下可见，而不是被搬到 ``/r-runtime`` 就算完。
    """
    return r_runtime_root is not None


@dataclass(frozen=True)
class KernelSandboxConfig:
    """把环境变量解析成 ``SessionConfig``；除了必要的探测不做任何 IO 之外的决定。"""

    session: _session.SessionConfig
    session_dir: Path
    work_root: Path
    network_mode: str
    egress_socket: Path | None
    shared_data_lake: Path | None
    cpu_seconds: int
    memory_mb: int
    wall_seconds: int
    max_calls: int

    @classmethod
    def from_env(cls, env: Mapping[str, str], session_dir: str | Path) -> "KernelSandboxConfig":
        if env.get("BIOMNI_A1_KERNEL_SANDBOX", "1").strip() == "0":
            # 显式关闭时 executor 构造即拒绝：没有"悄悄跑在进程内"的分支。
            raise KernelSandboxError("a1_kernel_sandbox_disabled")
        work_root = _as_path(env, "BIOMNI_A1_KERNEL_WORK_DIR", DEFAULT_WORK_ROOT) or Path(DEFAULT_WORK_ROOT)
        validated_session = _validated_session_dir(session_dir, work_root)

        network_mode = (env.get("BIOMNI_A1_KERNEL_SANDBOX_NET") or "none").strip().lower()
        if network_mode not in NETWORK_MODES:
            raise _config_invalid()
        egress_socket: Path | None = None
        if network_mode == "allowlist":
            egress_socket = _as_path(env, "BIOMNI_A1_KERNEL_SANDBOX_EGRESS_SOCKET", DEFAULT_EGRESS_SOCKET)
            if egress_socket is None:
                raise KernelSandboxError("a1_kernel_egress_unavailable")
            try:
                info = egress_socket.lstat()
            except OSError:
                raise KernelSandboxError("a1_kernel_egress_unavailable") from None
            if not stat.S_ISSOCK(info.st_mode):
                raise KernelSandboxError("a1_kernel_egress_unavailable")

        cpu_seconds = _as_int(env, "BIOMNI_A1_KERNEL_SANDBOX_CPU_SECONDS", 1800, 60, 86400)
        memory_mb = _as_int(env, "BIOMNI_A1_KERNEL_SANDBOX_MEMORY_MB", 4096, 512, 65536)
        wall_seconds = _as_int(env, "BIOMNI_A1_KERNEL_SANDBOX_WALL_SECONDS", 3600, 60, 86400)
        max_calls = _as_int(env, "BIOMNI_A1_KERNEL_SANDBOX_MAX_CALLS", RECURSION_LIMIT, 1, RECURSION_LIMIT)

        runtime_root = _as_path(env, "BIOMNI_SANDBOX_RUNTIME_ROOT") or Path(sys.prefix).absolute()
        python_env = _as_path(env, "BIOMNI_SANDBOX_PYTHON") or Path(sys.executable).absolute()
        source_root = Path(env.get("BIOMNI_SOURCE_ROOT", "upstream/biomni")).resolve()
        source_lock = _as_path(env, "BIOMNI_A1_KERNEL_SOURCE_LOCK") or Path(__file__).with_name("SOURCE.lock.json")
        cgroup_root = _as_path(env, "BIOMNI_SANDBOX_CGROUP_ROOT")
        bwrap = _as_path(env, "BIOMNI_SANDBOX_BWRAP")
        max_pids = _as_int(env, "BIOMNI_SANDBOX_MAX_PIDS", 32, 1, 4096)

        cli_tools = _as_path(env, "BIOMNI_A1_KERNEL_CLI_TOOLS_ROOT", DEFAULT_CLI_TOOLS_ROOT)
        if cli_tools is not None and not cli_tools.is_dir():
            _notify("cli tools root missing, skipped: %s" % cli_tools)
            cli_tools = None

        shared_lake = _as_path(env, "BIOMNI_A1_KERNEL_SHARED_DATA_LAKE")
        if shared_lake is not None and not shared_lake.is_dir():
            # 配置了就必须存在：不许静默降级成"看起来有数据湖其实没有"。
            raise KernelSandboxError("a1_kernel_shared_data_lake_missing")

        rscript = _as_path(env, "BIOMNI_A1_KERNEL_RSCRIPT") or _as_path(env, "BIOMNI_SANDBOX_RSCRIPT")
        r_runtime_root = _as_path(env, "BIOMNI_SANDBOX_R_RUNTIME_ROOT")
        if (rscript is None) != (r_runtime_root is None):
            raise _config_invalid()

        override_roots = (env.get("BIOMNI_A1_KERNEL_SANDBOX_EXTRA_RO_ROOTS") or "").strip()
        if override_roots:
            # 生产（POSIX）是冒号分隔；用 os.pathsep 让同一份代码在 Windows 控制
            # 面上也能表达多个磁盘盘符路径（"C:\...;D:\..."），POSIX 行为不变。
            candidates = tuple(
                Path(item.strip()) for item in override_roots.split(os.pathsep) if item.strip()
            )
            for candidate in candidates:
                if not candidate.is_absolute():
                    raise _config_invalid()
        else:
            candidates = _default_extra_ro_roots(runtime_root)
        extra_ro_roots = _existing_ro_roots(candidates)

        extra_python_paths: list[str] = []
        for root in extra_ro_roots:
            for site in _site_package_dirs(root):
                if site not in extra_python_paths:
                    extra_python_paths.append(site)

        sandbox = _backend.SandboxConfig(
            cgroup_root=cgroup_root,
            source_root=source_root,
            python_executable=python_env,
            runtime_root=runtime_root,
            max_pids=max_pids,
            timeout_seconds=min(600, cpu_seconds),
            bwrap_executable=bwrap,
        )
        session_config = _session.SessionConfig(
            sandbox=sandbox,
            source_lock=source_lock,
            rscript=rscript,
            r_runtime_root=r_runtime_root,
            session_wall_seconds=wall_seconds,
            preserve_r_prefix=_preserve_r_prefix(r_runtime_root),
            workdir=validated_session,
            cli_tools_root=cli_tools,
            egress_socket=egress_socket,
            proxy_port=PROXY_PORT,
            extra_ro_roots=extra_ro_roots,
            extra_python_paths=tuple(extra_python_paths),
            data_lake_root=shared_lake,
        )
        return cls(
            session=session_config,
            session_dir=validated_session,
            work_root=Path(os.path.abspath(work_root)),
            network_mode=network_mode,
            egress_socket=egress_socket,
            shared_data_lake=shared_lake,
            cpu_seconds=cpu_seconds,
            memory_mb=memory_mb,
            wall_seconds=wall_seconds,
            max_calls=max_calls,
        )


def build_bwrap_command(config: KernelSandboxConfig) -> list[str]:
    """复用 ``a1_sandbox_session._mount_command``，不复制第二份 argv 组装逻辑。"""
    return _session._mount_command(config.session)


def _ensure_workdir(session_dir: Path) -> None:
    """工作目录 + ``.tmp`` 必须存在且私有（TMPDIR=/work/.tmp 指向这里）。"""
    try:
        session_dir.mkdir(mode=0o700, parents=False, exist_ok=True)
        tmp = session_dir / ".tmp"
        tmp.mkdir(mode=0o700, exist_ok=True)
        os.chmod(tmp, 0o700)
    except OSError:
        raise KernelSandboxError("kernel_session_path_invalid") from None


def _result(runtime: str, *, ok: bool, stdout: str = "", stderr: str = "",
            exit_code: int | None = None, timed_out: bool = False,
            error_code: str | None = None) -> dict[str, Any]:
    """与 ``SandboxExecutor`` 协议一致（kernel.run_turn 直接消费这七个键）。"""
    return {
        "ok": bool(ok),
        "runtime": runtime,
        "stdout": stdout if isinstance(stdout, str) else "",
        "stderr": stderr if isinstance(stderr, str) else "",
        "exitCode": exit_code if isinstance(exit_code, int) and not isinstance(exit_code, bool) else None,
        "timedOut": bool(timed_out),
        "errorCode": error_code,
    }


class KernelSandboxExecutor:
    """一个 turn 一个实例；内部持有一个懒启动的 bwrap 会话。"""

    def __init__(self, config: KernelSandboxConfig):
        self.config = config
        self._session: _session.A1SandboxSession | None = None
        self._lock = threading.RLock()
        self._closed = False

    # -- 生命周期 ---------------------------------------------------------
    def _open_session(self) -> _session.A1SandboxSession:
        with self._lock:
            if self._closed:
                raise KernelSandboxError("sandbox_session_closed")
            if self._session is not None:
                return self._session
            _ensure_workdir(self.config.session_dir)
            budget = {
                "cpuSeconds": self.config.cpu_seconds,
                "memoryMb": self.config.memory_mb,
                "maxToolCalls": self.config.max_calls,
            }
            run_id = "kernel-" + self.config.session_dir.name
            try:
                self._session = _session.A1SandboxSession(self.config.session, budget, run_id[:120])
            except _session.SessionError as error:
                # fail-closed：把沙箱的稳定错误码原样上抛，绝不退回进程内 exec。
                raise KernelSandboxError(error.code) from None
            except _backend.SandboxError as error:
                raise KernelSandboxError(error.code) from None
            return self._session

    def _drop_session(self) -> None:
        """会话已死时丢弃它；下一次 execute 重新懒启动（仍然走 bwrap）。"""
        with self._lock:
            session, self._session = self._session, None
        if session is None:
            return
        try:
            session.close()
        except Exception:
            pass

    def execute(self, code: str, runtime: str = "python", timeout_seconds: int = 600) -> Mapping[str, Any]:
        if not isinstance(code, str) or not code:
            return _result(runtime, ok=False, error_code="a1_request_invalid")
        if runtime not in RUNTIMES:
            return _result(runtime, ok=False, stderr="kernel_sandbox_runtime_unsupported",
                           error_code="runtime_unsupported")
        if isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, int) \
                or not 1 <= timeout_seconds <= 3600:
            return _result(runtime, ok=False, error_code="a1_request_invalid")
        try:
            session = self._open_session()
        except KernelSandboxError as error:
            return _result(runtime, ok=False, timed_out=error.code in TIMEOUT_CODES,
                           error_code=error.code)
        try:
            outcome = session.execute(runtime, code, timeout_seconds)
        except _session.SessionError as error:
            if error.code in RESET_CODES:
                self._drop_session()
            return _result(runtime, ok=False, timed_out=error.code in TIMEOUT_CODES,
                           error_code=error.code)
        except KernelSandboxError as error:
            self._drop_session()
            return _result(runtime, ok=False, timed_out=error.code in TIMEOUT_CODES,
                           error_code=error.code)
        except _backend.SandboxError as error:
            self._drop_session()
            return _result(runtime, ok=False, error_code=error.code)
        except Exception:
            # 执行器自身的意外异常也只报告为稳定错误码，不把宿主堆栈/路径带给模型。
            self._drop_session()
            return _result(runtime, ok=False, error_code="a1_executor_failed")
        text = outcome.get("text") if isinstance(outcome, dict) else ""
        stderr = outcome.get("stderr") if isinstance(outcome, dict) else ""
        exit_code = outcome.get("exitCode") if isinstance(outcome, dict) else None
        # 程序自己的退出码非 0（例如 grep 没匹配）不是协议失败：turn 继续，
        # stdout/stderr 原样保留，只把 ok 标成 False（与 payload 语义一致）。
        ok = not isinstance(exit_code, int) or isinstance(exit_code, bool) or exit_code == 0
        return _result(runtime, ok=ok, stdout=text if isinstance(text, str) else "",
                       stderr=stderr if isinstance(stderr, str) else "",
                       exit_code=exit_code)

    def close(self) -> None:
        """幂等关闭；异常吞掉但打一行 stderr（不能因为清理失败掩盖真实返回体）。"""
        with self._lock:
            already_closed = self._closed
            self._closed = True
            session, self._session = self._session, None
        if already_closed and session is None:
            return
        if session is None:
            return
        try:
            session.close()
        except Exception as error:
            sys.stderr.write("a1-kernel-sandbox: close failed %s\n" % type(error).__name__)
