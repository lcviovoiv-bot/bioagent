"""A1 kernel 沙箱隔离回归（``a1_kernel_sandbox`` + ``a1_sandbox_session`` workdir 模式）。

两类用例，**跳过就明说，不伪造绿灯**：

1. **纯逻辑（任何平台必须全绿）**：只看 ``build_bwrap_command()`` 产出的 argv，
   断言"哪些东西进沙箱、哪些绝对进不去"。这一段是隔离契约的**唯一**可移植
   验证手段 —— 它不依赖 bwrap、不依赖 cgroup、Windows 上同样跑。
2. **实机（Linux + bwrap + 非 root + 已委派 cgroup 子树）**：真的起一个
   ``KernelSandboxExecutor``，逐条验证凭据不可见、``/opt/biomni/app`` 不可见、
   ``/tmp`` 跨会话不可见、元数据地址不可达、``#!BASH`` 里的 ``python3`` 是 venv。

为什么实机用例必须非 root：root 下 ``--unshare-user`` 与 cgroup 委派都会被
短路，测出来的绿是假的（``sandbox_backend.preflight`` 自己也会拒绝 root）。
"""
import json
import os
import re
import shutil
import socket
import sys
import tempfile
import textwrap
import threading
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / "services" / "biomni-worker"
if str(WORKER) not in sys.path:
    sys.path.insert(0, str(WORKER))

import a1_executor  # noqa: E402  (路径注入必须在 import 之前)
import a1_kernel_sandbox as kernel_sandbox  # noqa: E402
import a1_sandbox_payload as sandbox_payload  # noqa: E402
import a1_sandbox_session as sandbox_session  # noqa: E402
import sandbox_backend  # noqa: E402

# --clenv 之后只允许出现这些键；任何命中下列词根的键都视为泄漏。
SENSITIVE_KEY = re.compile(r"DEEPSEEK|TOKEN|SECRET|PASSWORD|DATABASE_URL|API_KEY", re.IGNORECASE)
# 沙箱里绝对不允许出现的宿主路径（凭据/服务配置就在 /opt/biomni/app/.env）。
FORBIDDEN_BIND_SOURCES = ("/opt/biomni/app", "/opt/biomni")


# --------------------------------------------------------------------------- #
# argv 解析辅助
# --------------------------------------------------------------------------- #
class Argv:
    """把 bwrap argv 拆成可断言的结构。"""

    def __init__(self, argv: list[str]):
        self.argv = list(argv)
        self.setenv: list[tuple[str, str]] = []
        self.binds: list[tuple[str, str]] = []
        self.ro_binds: list[tuple[str, str]] = []
        index = 0
        while index < len(self.argv):
            token = self.argv[index]
            if token == "--setenv" and index + 2 < len(self.argv):
                self.setenv.append((self.argv[index + 1], self.argv[index + 2]))
                index += 3
                continue
            if token in {"--bind", "--ro-bind"} and index + 2 < len(self.argv):
                pair = (self.argv[index + 1], self.argv[index + 2])
                self.binds.append(pair)
                if token == "--ro-bind":
                    self.ro_binds.append(pair)
                index += 3
                continue
            index += 1

    def env(self, key: str) -> str | None:
        for name, value in self.setenv:
            if name == key:
                return value
        return None

    def has_pair(self, flag: str, source: str, target: str) -> bool:
        return any(
            self.argv[index] == flag
            and self.argv[index + 1] == source
            and self.argv[index + 2] == target
            for index in range(len(self.argv) - 2)
        )

    def flag_target(self, flag: str) -> str | None:
        for index in range(len(self.argv) - 1):
            if self.argv[index] == flag:
                return self.argv[index + 1]
        return None

    def exec_argv(self) -> list[str]:
        return self.argv[self.argv.index("--") + 1:] if "--" in self.argv else []


# --------------------------------------------------------------------------- #
# 假布局：venv + conda env + work_root/conversations/<cid>
# --------------------------------------------------------------------------- #
class FakeLayout:
    """在临时目录里造出 from_env() 需要的目录形状（不启动任何东西）。"""

    def __init__(self, base: Path):
        self.base = base
        self.home = base / "home"
        self.work_root = base / "work"
        self.session_id = "conv-isolation-001"
        self.session_dir = self.work_root / "conversations" / self.session_id
        self.venv = base / "venv"
        self.conda = self.home / "miniconda3" / "envs" / "biomni_e1"
        self.local_lib = self.home / ".local" / "lib"
        self.cli_tools = base / "cli-tools"
        self.source = base / "source"
        self.source_lock = base / "SOURCE.lock.json"
        self.sandbox_python = self.venv / "bin" / "python3.11"

        self.session_dir.mkdir(parents=True)
        (self.venv / "bin").mkdir(parents=True)
        self.sandbox_python.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
        (self.venv / "pyvenv.cfg").write_text(
            "home = %s\ninclude-system-site-packages = true\n" % (self.conda / "bin").as_posix(),
            encoding="utf-8",
        )
        (self.conda / "lib" / "python3.11" / "site-packages").mkdir(parents=True)
        (self.local_lib / "python3.11" / "site-packages").mkdir(parents=True)
        (self.cli_tools / "bin").mkdir(parents=True)
        (self.source / "biomni").mkdir(parents=True)
        self.source_lock.write_text("{}", encoding="utf-8")

    def env(self, **overrides: str) -> dict[str, str]:
        values = {
            "BIOMNI_A1_KERNEL_SANDBOX": "1",
            "BIOMNI_A1_KERNEL_WORK_DIR": str(self.work_root),
            "BIOMNI_A1_KERNEL_SANDBOX_NET": "none",
            "BIOMNI_A1_KERNEL_CLI_TOOLS_ROOT": str(self.cli_tools),
            "BIOMNI_A1_KERNEL_SOURCE_LOCK": str(self.source_lock),
            "BIOMNI_A1_KERNEL_SANDBOX_EXTRA_RO_ROOTS":
                os.pathsep.join((self.local_lib.as_posix(), self.conda.as_posix())),
            "BIOMNI_SANDBOX_RUNTIME_ROOT": str(self.venv),
            "BIOMNI_SANDBOX_PYTHON": str(self.sandbox_python),
            "BIOMNI_SOURCE_ROOT": str(self.source),
        }
        values.update(overrides)
        return values

    def build(self, **overrides: str) -> tuple[kernel_sandbox.KernelSandboxConfig, Argv]:
        config = kernel_sandbox.KernelSandboxConfig.from_env(self.env(**overrides), self.session_dir)
        # 两个 seam：bwrap 可执行文件与上游 SOURCE.lock 校验属于"宿主有没有装"，
        # 与 argv 组装无关，纯逻辑用例把它们替换掉以便跨平台运行。
        with mock.patch.object(sandbox_backend, "_bwrap_executable", lambda cfg: "/usr/bin/bwrap"), \
                mock.patch.object(a1_executor, "verify_source_lock", lambda *a, **k: None):
            return config, Argv(kernel_sandbox.build_bwrap_command(config))


class IsolatedWorkspace(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="a1-kernel-isolation-")
        self.addCleanup(self._tmp.cleanup)
        self.layout = FakeLayout(Path(self._tmp.name))


# --------------------------------------------------------------------------- #
# 1. 纯逻辑：argv 契约
# --------------------------------------------------------------------------- #
class BwrapArgvContractTests(IsolatedWorkspace):
    def test_env_is_cleared_and_no_credential_leaks(self):
        """(a) 有 --clearenv，且没有任何 --setenv 键命中凭据词根。"""
        _config, argv = self.layout.build()
        self.assertIn("--clearenv", argv.argv)
        self.assertTrue(argv.setenv, "workdir 模式必须显式设置一组白名单环境变量")
        leaked = [key for key, _value in argv.setenv if SENSITIVE_KEY.search(key)]
        self.assertEqual([], leaked)
        # 显式点名的三个高危变量，一个都不能出现。
        for banned in ("DEEPSEEK_API_KEY", "DATABASE_URL", "BIOMNI_A1_KERNEL_TOKEN"):
            self.assertNotIn(banned, argv.argv)
        # 且每一个键都在白名单里（存在性双保险，防止白名单被悄悄放宽）。
        for key, _value in argv.setenv:
            self.assertIn(key, sandbox_session.SANDBOX_ENV_ALLOWLIST)

    def test_service_app_and_host_tmp_are_never_mounted(self):
        """(b) 不挂 /opt/biomni/app、不挂宿主 /tmp，但有 --tmpfs /tmp。"""
        _config, argv = self.layout.build()
        for source, _target in argv.binds:
            for forbidden in FORBIDDEN_BIND_SOURCES:
                self.assertFalse(
                    source == forbidden or source.startswith(forbidden + "/"),
                    "宿主 %s 不得进入沙箱（凭据在 /opt/biomni/app/.env）" % source,
                )
        self.assertNotIn(("--bind", "/tmp", "/tmp"), [tuple(argv.argv[i:i + 3]) for i in range(len(argv.argv) - 2)])
        self.assertTrue(any(
            argv.argv[index] == "--tmpfs" and argv.argv[index + 1] == "/tmp"
            for index in range(len(argv.argv) - 1)
        ), "每个会话必须有自己的 --tmpfs /tmp")
        self.assertFalse(any(
            argv.argv[index] == "--tmpfs" and argv.argv[index + 1] == "/work"
            for index in range(len(argv.argv) - 1)
        ), "workdir 模式的可写工作目录不能是 tmpfs")

    def test_workdir_is_writable_and_is_also_bound_at_its_absolute_path(self):
        """(c) --bind <session_dir> /work + 同名绝对路径 + --chdir + HOME/TMPDIR。"""
        config, argv = self.layout.build()
        session_path = str(Path(os.path.realpath(self.layout.session_dir)))
        self.assertEqual(session_path, str(config.session_dir))
        self.assertTrue(argv.has_pair("--bind", session_path, "/work"))
        self.assertTrue(argv.has_pair("--bind", session_path, session_path),
                        "模型/skill 里写死的绝对路径也必须可写")
        self.assertEqual(session_path, argv.flag_target("--chdir"))
        self.assertEqual("/work", argv.env("HOME"))
        self.assertEqual("/work/.tmp", argv.env("TMPDIR"))

    def test_path_starts_with_the_venv_bin(self):
        """(d) PATH 首位是 venv bin —— 这条直接对应"#!BASH 里 python3 没 pandas"。"""
        _config, argv = self.layout.build()
        path = argv.env("PATH") or ""
        # PATH 在沙箱内是 POSIX 冒号分隔；Windows 上路径自带盘符冒号，因此这里
        # 用前缀/包含断言而不是 split(":")（生产只用 Linux，语义不变）。
        self.assertTrue(path.startswith(str(self.layout.venv / "bin") + ":"), path)
        self.assertIn("/usr/local/bin", path)
        self.assertIn("/usr/bin", path)
        self.assertIn(":/bin", path)
        # conda 的 bin 不放进 PATH（否则 conda python 可能抢先），
        # 但 conda env 的 site-packages 通过 pyvenv.cfg 仍然可用。
        self.assertNotIn(str(self.layout.conda / "bin"), path)
        self.assertIn("/opt/biomni/cli-tools/bin", path)

    def test_exec_uses_original_paths_and_never_remaps_slash_runtime(self):
        """workdir 模式：原始绝对路径执行/python 注入，且**没有** /runtime 重映射。"""
        _config, argv = self.layout.build()
        exec_argv = argv.exec_argv()
        self.assertEqual(str(self.layout.sandbox_python), exec_argv[0])
        self.assertIn("-I", exec_argv)
        self.assertIn("-B", exec_argv)
        self.assertIn("/a1_sandbox_payload.py", exec_argv)
        # -I 隐含 -s：user site 被禁用，必须由父进程显式注入路径。
        self.assertIn("--extra-path", exec_argv)
        self.assertIn(
            str(self.layout.local_lib / "python3.11" / "site-packages"), exec_argv
        )
        # venv 与 conda env 都按**原始绝对路径**只读挂载。
        self.assertTrue(argv.has_pair("--ro-bind", str(self.layout.venv), str(self.layout.venv)))
        self.assertTrue(argv.has_pair("--ro-bind", str(self.layout.conda), str(self.layout.conda)))
        # 不做 /runtime 重映射（venv 的 pyvenv.cfg home= 是绝对路径）。
        self.assertNotIn("/runtime", argv.argv)
        self.assertFalse(any(target == "/runtime" for _source, target in argv.binds))

    def test_network_namespace_is_always_unshared(self):
        """(e) 恒有 --unshare-net；allowlist 模式额外有 UDS 绑定与代理变量。"""
        _config, argv = self.layout.build()
        self.assertIn("--unshare-net", argv.argv)
        self.assertIsNone(argv.env("http_proxy"), "NET=none 时不得出现代理变量")

        sock_path = self.layout.base / "proxy.sock"
        if hasattr(socket, "AF_UNIX"):
            listener_context = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            listener_context.bind(str(sock_path))
        else:
            # Windows 上没有 AF_UNIX：这里验的是 argv 组装，不是 socket 探测，
            # 因此只把"这是不是一个 socket"替换掉（生产恒为 Linux）。
            sock_path.write_text("", encoding="utf-8")
            listener_context = None
        try:
            patches = [mock.patch.object(sandbox_backend, "_bwrap_executable",
                                        lambda cfg: "/usr/bin/bwrap"),
                       mock.patch.object(a1_executor, "verify_source_lock", lambda *a, **k: None)]
            if listener_context is None:
                patches.append(mock.patch.object(kernel_sandbox.stat, "S_ISSOCK", lambda mode: True))
            for patch in patches:
                patch.start()
            try:
                allow = Argv(kernel_sandbox.build_bwrap_command(
                    kernel_sandbox.KernelSandboxConfig.from_env(
                        self.layout.env(
                            BIOMNI_A1_KERNEL_SANDBOX_NET="allowlist",
                            BIOMNI_A1_KERNEL_SANDBOX_EGRESS_SOCKET=str(sock_path),
                        ),
                        self.layout.session_dir,
                    )
                ))
            finally:
                for patch in reversed(patches):
                    patch.stop()
        finally:
            if listener_context is not None:
                listener_context.close()

        self.assertIn("--unshare-net", allow.argv, "allowlist 也不放开 --unshare-net")
        self.assertTrue(allow.has_pair("--bind", str(sock_path), "/run/a1-egress.sock"))
        self.assertEqual("/run/a1-egress.sock", allow.env("A1_SANDBOX_EGRESS_SOCKET"))
        proxy = "http://127.0.0.1:%d" % kernel_sandbox.PROXY_PORT
        for key in ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY"):
            self.assertEqual(proxy, allow.env(key))
        for key in ("no_proxy", "NO_PROXY"):
            self.assertEqual("127.0.0.1,localhost", allow.env(key))

    def test_tls_trust_store_is_bound_for_allowlisted_https(self):
        """(e-2) HTTPS 经 CONNECT 隧道后仍由**客户端**校验证书，必须能看到 CA bundle。

        少了这条：出口通了但请求全在 CERT_VERIFY 上失败，白名单等于摆设。
        同时确认没有把宿主整棵 /etc 挂进去（shadow/sudoers/ssh 必须留在宿主）。
        """
        if not os.path.exists("/etc/ssl"):
            self.skipTest("当前平台没有 /etc/ssl（生产恒为 Linux）")
        _config, argv = self.layout.build()
        self.assertTrue(argv.has_pair("--ro-bind", "/etc/ssl", "/etc/ssl"))
        self.assertFalse(argv.has_pair("--ro-bind", "/etc", "/etc"), "不得整树挂载宿主 /etc")
        for forbidden in ("/etc/shadow", "/etc/sudoers", "/etc/ssh"):
            self.assertNotIn(forbidden, argv.argv)

    def test_session_dir_escape_is_rejected(self):
        """(f) 越界 session_dir 一律 KernelSandboxError。"""
        env = self.layout.env()
        outside = (
            str(self.layout.work_root / "conversations" / ".." / "escape"),
            str(self.layout.base / "somewhere-else"),
            str(self.layout.work_root / "conversations"),
            str(self.layout.work_root / "conversations" / "cid" / "nested"),
            "relative/cid",
        )
        for candidate in outside:
            with self.subTest(session_dir=candidate):
                with self.assertRaises(kernel_sandbox.KernelSandboxError) as caught:
                    kernel_sandbox.KernelSandboxConfig.from_env(env, candidate)
                self.assertEqual("kernel_session_path_invalid", caught.exception.code)

    def test_symlinked_session_dir_is_rejected(self):
        """符号链接源目录同样拒绝（否则 --bind 会跟着链接跑出 work_root）。"""
        link = self.layout.work_root / "conversations" / "linked-cid"
        try:
            os.symlink(str(self.layout.session_dir), str(link))
        except (OSError, NotImplementedError):
            raise unittest.SkipTest("当前平台/权限不允许创建符号链接，跳过该用例")
        with self.assertRaises(kernel_sandbox.KernelSandboxError) as caught:
            kernel_sandbox.KernelSandboxConfig.from_env(self.layout.env(), link)
        self.assertEqual("kernel_session_path_invalid", caught.exception.code)

    def test_disabled_and_illegal_configuration_is_fail_closed(self):
        """SANDBOX=0 / 非法数值 / 共享湖缺失 都必须显式报错，不静默降级。"""
        cases = (
            ({"BIOMNI_A1_KERNEL_SANDBOX": "0"}, "a1_kernel_sandbox_disabled"),
            ({"BIOMNI_A1_KERNEL_SANDBOX_NET": "open"}, "a1_kernel_sandbox_config_invalid"),
            ({"BIOMNI_A1_KERNEL_SANDBOX_CPU_SECONDS": "10"}, "a1_kernel_sandbox_config_invalid"),
            ({"BIOMNI_A1_KERNEL_SANDBOX_MAX_CALLS": "501"}, "a1_kernel_sandbox_config_invalid"),
            ({"BIOMNI_A1_KERNEL_SANDBOX_MEMORY_MB": "abc"}, "a1_kernel_sandbox_config_invalid"),
            ({"BIOMNI_A1_KERNEL_SHARED_DATA_LAKE": str(self.layout.base / "nope")},
             "a1_kernel_shared_data_lake_missing"),
            ({"BIOMNI_A1_KERNEL_SANDBOX_NET": "allowlist",
              "BIOMNI_A1_KERNEL_SANDBOX_EGRESS_SOCKET": str(self.layout.base / "missing.sock")},
             "a1_kernel_egress_unavailable"),
        )
        for overrides, expected in cases:
            with self.subTest(overrides=overrides):
                with self.assertRaises(kernel_sandbox.KernelSandboxError) as caught:
                    kernel_sandbox.KernelSandboxConfig.from_env(self.layout.env(**overrides),
                                                               self.layout.session_dir)
                self.assertEqual(expected, caught.exception.code)

    def test_shared_data_lake_is_read_only_bound_and_exported_to_the_model(self):
        """共享数据湖：只读挂载到同名绝对路径 + BIOMNI_DATA_LAKE_ROOT 指过去。"""
        lake = self.layout.base / "data-lake"
        lake.mkdir()
        (lake / "genome.fa").write_text(">chr1\n", encoding="utf-8")
        _config, argv = self.layout.build(BIOMNI_A1_KERNEL_SHARED_DATA_LAKE=str(lake))
        self.assertTrue(argv.has_pair("--ro-bind", str(lake), str(lake)))
        self.assertEqual(str(lake), argv.env("BIOMNI_DATA_LAKE_ROOT"))

    def test_env_whitelist_rejects_credentials(self):
        """白名单函数本身：带凭据的键必须抛 a1_sandbox_env_forbidden。"""
        for polluted in ("DEEPSEEK_API_KEY", "BIOMNI_A1_KERNEL_TOKEN", "AWS_SECRET_ACCESS_KEY",
                         "DATABASE_URL", "OPENAI_API_KEY"):
            with self.subTest(key=polluted):
                with self.assertRaises(sandbox_session.SessionError) as caught:
                    sandbox_session._checked_env_pairs([(polluted, "x")])
                self.assertIn(caught.exception.code,
                              {"a1_sandbox_env_forbidden", "a1_sandbox_env_not_allowed"})
        # 正常键通过，且原样返回（顺序即 argv 顺序）。
        pairs = [("PATH", "/usr/bin:/bin"), ("HOME", "/work")]
        self.assertEqual(pairs, sandbox_session._checked_env_pairs(pairs))

    def test_non_workdir_mode_keeps_the_legacy_argv(self):
        """workdir 为空时必须是旧行为：--tmpfs /work + /runtime 重映射。"""
        session_config = sandbox_session.SessionConfig(
            sandbox=sandbox_backend.SandboxConfig(
                cgroup_root=None,
                source_root=self.layout.source,
                python_executable=self.layout.sandbox_python,
                runtime_root=self.layout.venv,
            ),
            source_lock=self.layout.source_lock,
        )
        with mock.patch.object(sandbox_backend, "_bwrap_executable", lambda cfg: "/usr/bin/bwrap"), \
                mock.patch.object(a1_executor, "verify_source_lock", lambda *a, **k: None):
            argv = Argv(sandbox_session._mount_command(session_config))
        self.assertIn("--tmpfs", argv.argv)
        self.assertEqual("/work", argv.argv[argv.argv.index("--tmpfs") + 1])
        self.assertTrue(argv.has_pair("--ro-bind", str(self.layout.venv), "/runtime"))
        self.assertEqual("/usr/bin:/bin", argv.env("PATH"))
        self.assertIsNone(argv.env("TMPDIR"), "旧路径不设置 TMPDIR（a1_chat 逐字节不变）")
        self.assertEqual(["/runtime/bin/python3.11", "-I", "-B", "/a1_sandbox_payload.py"],
                         argv.exec_argv())

    def test_executor_selection_is_not_hijacked(self):
        """(g) EXECUTOR=persistent 不会被 bwrap 分支接管；bwrap 才产出沙箱执行器。"""
        import a1_kernel_server as server

        persistent = server._provider_executor_factory(
            {"BIOMNI_A1_KERNEL_EXECUTOR": "persistent"}, work_dir=str(self.layout.session_dir))
        self.assertIsInstance(persistent(), server.kernel.PersistentPythonExecutor)

        for kind in ("bwrap", "sandbox"):
            with self.subTest(kind=kind):
                factory = server._provider_executor_factory(
                    self.layout.env(BIOMNI_A1_KERNEL_EXECUTOR=kind),
                    work_dir=str(self.layout.session_dir),
                )
                executor = factory()
                self.assertIsInstance(executor, kernel_sandbox.KernelSandboxExecutor)
                # 懒启动：构造执行器不建会话，因此不需要 bwrap/cgroup 在场。
                self.assertIsNone(executor._session)

        with self.assertRaises(server.KernelServerDisabled):
            server._provider_executor_factory({"BIOMNI_A1_KERNEL_EXECUTOR": "unknown"})


# --------------------------------------------------------------------------- #
# 1b. payload 出口 relay（TCP 127.0.0.1:3128 -> UDS）
# --------------------------------------------------------------------------- #
@unittest.skipUnless(hasattr(socket, "AF_UNIX"), "relay 用 AF_UNIX，当前平台没有")
class EgressRelayTests(unittest.TestCase):
    """验证 relay 的真实字节流行为，而不是只读代码。

    代理侧契约（队友实测）：**一个 UDS 连接只服务一个请求**。所以每条客户端
    连接都必须新建一条 UDS 连接；这里通过"第二条 TCP 连接能再次拿到回显"来证明
    没有复用同一条 UDS socket（复用会拿到 EOF）。
    """

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="a1-relay-")
        self.addCleanup(self._tmp.cleanup)
        self.sock_path = str(Path(self._tmp.name) / "proxy.sock")
        self.accepts = 0
        self._stop = False
        self._listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self._listener.bind(self.sock_path)
        self._listener.listen(8)
        self.addCleanup(self._listener.close)
        self._server = threading.Thread(target=self._echo_once_per_connection, daemon=True)
        self._server.start()

    def _echo_once_per_connection(self) -> None:
        while not self._stop:
            try:
                conn, _ = self._listener.accept()
            except OSError:
                return
            self.accepts += 1
            try:
                data = conn.recv(4096)
                conn.sendall(b"echo:" + data)
            except OSError:
                pass
            finally:
                # 主动关闭：客户端的下一次连接必须重新建 UDS 连接。
                conn.close()

    def tearDown(self) -> None:
        self._stop = True
        try:
            self._listener.close()
        except OSError:
            pass

    def _request(self, payload: bytes) -> bytes:
        with socket.create_connection(("127.0.0.1", sandbox_payload.A1_SANDBOX_PROXY_PORT), 5) as client:
            client.sendall(payload)
            client.settimeout(5)
            return client.recv(4096)

    def test_relay_forwards_bytes_and_opens_one_uds_connection_per_client(self):
        env = {"A1_SANDBOX_EGRESS_SOCKET": self.sock_path}
        with mock.patch.dict(os.environ, env, clear=False):
            thread = sandbox_payload._start_egress_relay()
        if thread is None:
            self.skipTest("TCP 127.0.0.1:%d 被占用，无法在该端口起 relay"
                          % sandbox_payload.A1_SANDBOX_PROXY_PORT)
        try:
            self.assertEqual(b"echo:CONNECT example.org:443", self._request(b"CONNECT example.org:443"))
            self.assertEqual(b"echo:GET / HTTP/1.1", self._request(b"GET / HTTP/1.1"))
            self.assertEqual(2, self.accepts, "每条客户端连接都必须新建一条 UDS 连接")
        finally:
            # 线程是 daemon；测试结束前把监听 socket 关掉让 accept 退出。
            self._stop = True
            try:
                socket.create_connection(("127.0.0.1", sandbox_payload.A1_SANDBOX_PROXY_PORT), 1).close()
            except OSError:
                pass

    def test_relay_absent_without_the_env_var(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("A1_SANDBOX_EGRESS_SOCKET", None)
            self.assertIsNone(sandbox_payload._start_egress_relay())


@unittest.skipUnless(hasattr(socket, "socketpair"), "需要 socket.socketpair()")
class RelayPumpTests(unittest.TestCase):
    """不依赖 AF_UNIX 验证双向泵：把上游换成 INET echo，字节必须原样往返。

    这条用例在 Windows 上也跑（本机 Python 没有 AF_UNIX），因此 relay 的
    "搬字节 + 任一侧 EOF 就收摊"这两条逻辑是**本地可验证**的；AF_UNIX 专有部分
    （路径 connect）由上面的 EgressRelayTests 在 Linux 上覆盖。
    """

    def test_pump_round_trip_and_eof(self):
        self._stop = False
        listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        listener.bind(("127.0.0.1", 0))
        listener.listen(1)
        port = listener.getsockname()[1]
        self.addCleanup(listener.close)

        def echo_server() -> None:
            try:
                conn, _ = listener.accept()
            except OSError:
                return
            with conn:
                try:
                    while True:
                        block = conn.recv(4096)
                        if not block:
                            return
                        conn.sendall(b"echo:" + block)
                except OSError:
                    return

        server = threading.Thread(target=echo_server, daemon=True)
        server.start()

        relay_side, client_side = socket.socketpair()
        self.addCleanup(client_side.close)
        self.addCleanup(relay_side.close)
        with mock.patch.object(sandbox_payload.socket, "AF_UNIX", socket.AF_INET, create=True):
            relay = threading.Thread(
                target=sandbox_payload._relay_connection,
                args=(relay_side, ("127.0.0.1", port)),
                daemon=True,
            )
            relay.start()
        client_side.sendall(b"CONNECT example.org:443")
        client_side.settimeout(5)
        self.assertEqual(b"echo:CONNECT example.org:443", client_side.recv(4096))
        client_side.close()
        relay.join(timeout=5)
        self.assertFalse(relay.is_alive(), "客户端 EOF 后 relay 必须收摊，不能一直挂着")


# --------------------------------------------------------------------------- #
# 2. 实机：真的起沙箱
# --------------------------------------------------------------------------- #
def _live_prerequisites() -> str | None:
    """返回跳过原因；返回 None 表示可以跑实机用例。"""
    if sys.platform != "linux":
        return "实机用例只在 Linux 上有效（当前平台: %s）" % sys.platform
    if shutil.which("bwrap") is None:
        return "找不到 bwrap（apt install bubblewrap）"
    if not hasattr(os, "geteuid") or os.geteuid() == 0:
        return "root 下 --unshare-user/cgroup 委派会被短路，测出来的绿是假的"
    cgroup_root = (os.environ.get("BIOMNI_SANDBOX_CGROUP_ROOT") or "").strip()
    if not cgroup_root:
        return "未设置 BIOMNI_SANDBOX_CGROUP_ROOT（先跑 deploy/gcp-a1/setup-a1-cgroup.sh）"
    if not os.path.isdir(cgroup_root):
        return "BIOMNI_SANDBOX_CGROUP_ROOT 不存在: %s" % cgroup_root
    for name in ("BIOMNI_SANDBOX_RUNTIME_ROOT", "BIOMNI_SANDBOX_PYTHON",
                 "BIOMNI_A1_KERNEL_WORK_DIR", "BIOMNI_SOURCE_ROOT"):
        if not (os.environ.get(name) or "").strip():
            return "实机用例还需要显式设置 %s（沙箱用哪个解释器/源码树/工作根）" % name
    return None


SKIP_REASON = _live_prerequisites()


@unittest.skipIf(SKIP_REASON is not None, "跳过实机用例: %s" % SKIP_REASON)
class LiveSandboxIsolationTests(unittest.TestCase):
    """真实 bwrap 会话的端到端隔离断言。"""

    @classmethod
    def setUpClass(cls) -> None:
        if SKIP_REASON is not None:  # pragma: no cover - 由装饰器保证
            raise unittest.SkipTest(SKIP_REASON)
        cls._tmp = tempfile.TemporaryDirectory(prefix="a1-kernel-live-")
        cls.work_root = Path(os.environ["BIOMNI_A1_KERNEL_WORK_DIR"])
        cls.created: list[Path] = []
        cls.executors: list[kernel_sandbox.KernelSandboxExecutor] = []
        cls.executor_a = cls._make_executor("live-a")
        cls.executor_b = cls._make_executor("live-b")

    @classmethod
    def _make_executor(cls, name: str) -> "kernel_sandbox.KernelSandboxExecutor":
        session_dir = cls.work_root / "conversations" / ("isolation-%s-%s" % (name, os.getpid()))
        session_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        cls.created.append(session_dir)
        config = kernel_sandbox.KernelSandboxConfig.from_env(os.environ, session_dir)
        executor = kernel_sandbox.KernelSandboxExecutor(config)
        cls.executors.append(executor)
        return executor

    @classmethod
    def tearDownClass(cls) -> None:
        for executor in cls.executors:
            executor.close()
        for path in cls.created:
            shutil.rmtree(path, ignore_errors=True)
        cls._tmp.cleanup()

    def _run(self, executor, code: str, runtime: str = "python") -> dict:
        outcome = executor.execute(code, runtime, 120)
        self.assertIsInstance(outcome, dict)
        self.assertTrue(outcome.get("ok"), "沙箱执行失败: %r" % (outcome,))
        return outcome

    def test_01_environment_has_no_credentials(self):
        """(1) 沙箱内环境变量：无敏感键，TMPDIR=/work/.tmp。"""
        outcome = self._run(self.executor_a, "import json, os; print(json.dumps(dict(os.environ)))")
        env = json.loads(outcome["stdout"].strip().splitlines()[-1])
        leaked = [key for key in env if SENSITIVE_KEY.search(key)]
        self.assertEqual([], leaked)
        self.assertEqual("/work/.tmp", env.get("TMPDIR"))
        self.assertEqual("/work", env.get("HOME"))
        self.assertNotIn("DATABASE_URL", env)

    def test_02_service_app_is_invisible(self):
        """(2) /opt/biomni/app/.env 打开必须 FileNotFoundError。"""
        code = textwrap.dedent(
            """
            import os
            print("exists", os.path.exists("/opt/biomni/app"))
            try:
                open("/opt/biomni/app/.env").read()
                print("leak")
            except FileNotFoundError:
                print("blocked")
            """
        )
        outcome = self._run(self.executor_a, code)
        self.assertIn("exists False", outcome["stdout"])
        self.assertIn("blocked", outcome["stdout"])
        self.assertNotIn("leak", outcome["stdout"])

    def test_03_tmp_is_per_session(self):
        """(3) 一个会话写的 /tmp 文件，另一个会话与宿主都看不到。"""
        marker = "probe_session_a_%d" % os.getpid()
        self._run(self.executor_a, "open('/tmp/%s', 'w').write('x')" % marker)
        outcome_b = self._run(
            self.executor_b, "import os; print('seen', os.path.exists('/tmp/%s'))" % marker
        )
        self.assertIn("seen False", outcome_b["stdout"])
        self.assertFalse(Path("/tmp", marker).exists(), "宿主 /tmp 不应出现沙箱内写的文件")

    def test_04_metadata_endpoint_is_unreachable(self):
        """(4) 169.254.169.254:80 必须连不上（--unshare-net 的硬保证）。"""
        code = textwrap.dedent(
            """
            import socket
            try:
                socket.create_connection(("169.254.169.254", 80), 2)
                print("reachable")
            except OSError as exc:
                print("blocked", type(exc).__name__)
            """
        )
        outcome = self._run(self.executor_a, code)
        self.assertIn("blocked", outcome["stdout"])
        self.assertNotIn("reachable", outcome["stdout"])

    def test_05_bash_python3_is_the_venv_interpreter(self):
        """(5) #!BASH 里 python3 必须指向 venv，而不是 /usr/bin/python3。"""
        venv_bin = str(Path(os.environ["BIOMNI_SANDBOX_RUNTIME_ROOT"]) / "bin")
        outcome = self._run(
            self.executor_a, 'python3 -c "import sys;print(sys.executable)"', runtime="bash"
        )
        self.assertIn(venv_bin, outcome["stdout"])
        self.assertNotIn("/usr/bin/python3", outcome["stdout"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
