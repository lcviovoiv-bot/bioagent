"""``a1_sandbox_egress`` 的单元测试。

覆盖两层：

1. **策略表驱动**（``is_allowed`` / ``deny_reason``）：纯函数，零 IO，覆盖放行、
   后缀边界、IP 字面量变体、元数据名、端口白名单、畸形主机名。
2. **活体代理**：用 ``socket.socketpair()`` 直接驱动 ``handle_client``，
   配合注入的 ``connector`` 指向本地 socketpair，**不触发 DNS、不出网**。
   AF_UNIX 专属行为（``chmod 0660``、socket 被占用、残留 socket 处理）在
   ``socket.AF_UNIX`` 缺失的平台上 skip 并说明原因。

所有临时目录 / socket / 线程都在 ``cleanup`` 里清理：本仓曾因为测试不清理
``/tmp`` 被产线模型当成数据源，这里不允许再出现残留。
"""

import json
import os
import shutil
import socket
import stat
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / "services" / "biomni-worker"
if str(WORKER) not in sys.path:
    sys.path.insert(0, str(WORKER))

import a1_sandbox_egress as egress  # noqa: E402  (路径注入必须在 import 之前)


# --------------------------------------------------------------------------- #
# 测试辅助
# --------------------------------------------------------------------------- #

READ_TIMEOUT = 5.0


def _read_until(sock: socket.socket, terminator: bytes, timeout: float = READ_TIMEOUT) -> bytes:
    """读到 ``terminator`` 出现（含）或对端关闭。"""
    sock.settimeout(timeout)
    data = b""
    while terminator not in data:
        try:
            chunk = sock.recv(4096)
        except TimeoutError:
            break
        if not chunk:
            break
        data += chunk
    return data


def _read_exact(sock: socket.socket, size: int, timeout: float = READ_TIMEOUT) -> bytes:
    """读满 ``size`` 字节或对端关闭。"""
    sock.settimeout(timeout)
    data = b""
    while len(data) < size:
        try:
            chunk = sock.recv(size - len(data))
        except TimeoutError:
            break
        if not chunk:
            break
        data += chunk
    return data


def _close_socket(sock: socket.socket) -> None:
    """安静关闭一条 socket。"""
    try:
        sock.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass
    try:
        sock.close()
    except OSError:
        pass


class _FakeUpstream:
    """注入用的连接器：把「上游」换成本地 socketpair，永不 DNS、永不出网。"""

    def __init__(self, testcase: unittest.TestCase) -> None:
        self.target, self.peer = socket.socketpair()
        self.calls: list[tuple[str, int]] = []
        testcase.addCleanup(self.close)

    def __call__(self, host: str, port: int) -> socket.socket:
        self.calls.append((host, port))
        return self.target

    def close(self) -> None:
        _close_socket(self.target)
        _close_socket(self.peer)


class _BrokenUpstream:
    """连接器固定抛 OSError，用于验证 502。"""

    def __init__(self) -> None:
        self.calls: list[tuple[str, int]] = []

    def __call__(self, host: str, port: int) -> socket.socket:
        self.calls.append((host, port))
        raise OSError("upstream refused (test)")


def _unbound_proxy_path() -> Path:
    """给``EgressProxy``一个不会被 bind 的路径（活体测试不走 UDS）。"""
    return Path(tempfile.gettempdir()) / "a1-egress-test-unbound.sock"


class _Harness:
    """在 socketpair 上直接驱动 ``handle_client``（跨平台，不依赖 AF_UNIX）。"""

    def __init__(
        self,
        testcase: unittest.TestCase,
        *,
        allowlist: tuple = ("example.test",),
        connector=None,
        max_connections: int = 8,
        idle_timeout: float = 2.0,
    ) -> None:
        self.proxy = egress.EgressProxy(
            _unbound_proxy_path(),
            allowlist=allowlist,
            connector=connector,
            max_connections=max_connections,
            idle_timeout=idle_timeout,
        )
        self.client, self.server = socket.socketpair()
        self.thread = threading.Thread(
            target=self.proxy.handle_client, args=(self.server,), daemon=True
        )
        testcase.addCleanup(self.close)
        self.thread.start()

    def close(self) -> None:
        _close_socket(self.client)
        _close_socket(self.server)
        self.thread.join(timeout=READ_TIMEOUT)


# --------------------------------------------------------------------------- #
# 1. 策略表驱动
# --------------------------------------------------------------------------- #


class PolicyTableTest(unittest.TestCase):
    """``is_allowed`` / ``deny_reason`` 的表驱动用例。"""

    NOT_ALLOWED = egress.REASON_NOT_ALLOWLISTED
    IP = egress.REASON_IP_LITERAL
    META = egress.REASON_METADATA
    PORT = egress.REASON_PORT
    HOST = egress.REASON_HOST_INVALID

    #: (host, port, 是否放行, 期望原因码)
    CASES: tuple[tuple[object, object, bool, str | None], ...] = (
        # --- 放行：默认白名单全部条目 -------------------------------------
        ("rest.kegg.jp", 443, True, None),
        ("rest.kegg.jp", 80, True, None),
        ("www.kegg.jp", 443, True, None),
        ("genome.jp", 443, True, None),
        ("eutils.ncbi.nlm.nih.gov", 443, True, None),
        ("www.ncbi.nlm.nih.gov", 443, True, None),
        ("ftp.ncbi.nlm.nih.gov", 443, True, None),
        ("api.fda.gov", 443, True, None),
        ("rest.ensembl.org", 443, True, None),
        ("rest.uniprot.org", 443, True, None),
        ("www.ebi.ac.uk", 443, True, None),
        ("ftp.ebi.ac.uk", 443, True, None),
        ("alphafold.ebi.ac.uk", 443, True, None),
        ("api.crossref.org", 443, True, None),
        ("files.rcsb.org", 443, True, None),
        ("search.rcsb.org", 443, True, None),
        # --- 归一化 -------------------------------------------------------
        ("rest.kegg.jp.", 443, True, None),
        ("  REST.KEGG.JP  ", 443, True, None),
        ("Api.FDA.Gov", 80, True, None),
        # --- 后缀边界：不能被相似域名骗过 ---------------------------------
        ("evil.kegg.jp", 443, False, NOT_ALLOWED),
        ("kegg.jp", 443, False, NOT_ALLOWED),
        ("kegg.jp.attacker.com", 443, False, NOT_ALLOWED),
        ("evil-rest.kegg.jp.attacker.com", 443, False, NOT_ALLOWED),
        ("rest.kegg.jp.attacker.com", 443, False, NOT_ALLOWED),
        ("xkegg.jp", 443, False, NOT_ALLOWED),
        ("rest.kegg.jp.evil.internal.net", 443, False, NOT_ALLOWED),
        # --- IP 字面量：一条规则封掉元数据 / 环回 / 私网 ------------------
        ("169.254.169.254", 443, False, IP),
        ("169.254.169.254", 80, False, IP),
        ("169.254.169.254.", 80, False, IP),
        ("127.0.0.1", 443, False, IP),
        ("10.1.2.3", 443, False, IP),
        ("172.16.5.4", 443, False, IP),
        ("192.168.1.1", 443, False, IP),
        ("[::1]", 443, False, IP),
        ("::1", 443, False, IP),
        ("fe80::1", 443, False, IP),
        ("0x7f.1", 443, False, IP),
        ("0x7f000001", 443, False, IP),
        ("2130706433", 443, False, IP),
        ("0177.0.0.1", 443, False, IP),
        ("rest.kegg.jp:443", 443, False, IP),
        ("example.2130706433", 443, False, IP),
        # --- 元数据 / 本地解析名 ------------------------------------------
        ("metadata.google.internal", 443, False, META),
        ("metadata", 443, False, META),
        ("anything.internal", 443, False, META),
        ("localhost", 443, False, META),
        ("app.localhost", 443, False, META),
        ("db.local", 443, False, META),
        ("printer.localdomain", 443, False, META),
        ("svc.cluster.local", 443, False, META),
        ("instance-data", 443, False, META),
        ("ip-10-0-0-1.ec2.internal", 443, False, META),
        # --- 端口白名单 ---------------------------------------------------
        ("rest.kegg.jp", 22, False, PORT),
        ("rest.kegg.jp", 3306, False, PORT),
        ("rest.kegg.jp", 6379, False, PORT),
        ("rest.kegg.jp", 9200, False, PORT),
        ("rest.kegg.jp", 2375, False, PORT),
        ("rest.kegg.jp", 6443, False, PORT),
        ("rest.kegg.jp", 8080, False, PORT),
        ("rest.kegg.jp", 0, False, PORT),
        ("rest.kegg.jp", -1, False, PORT),
        ("rest.kegg.jp", 65536, False, PORT),
        ("rest.kegg.jp", "443", False, PORT),
        ("rest.kegg.jp", True, False, PORT),
        # --- 畸形主机名 ---------------------------------------------------
        ("kegg", 443, False, HOST),
        ("", 443, False, HOST),
        ("    ", 443, False, HOST),
        ("rest.kegg.jp/evil", 443, False, HOST),
        ("user@rest.kegg.jp", 443, False, HOST),
        ('rest.kegg.jp"', 443, False, HOST),
        ("rest.kegg.jp\x00", 443, False, HOST),
        ("rest.kegg.jp\t.evil.com", 443, False, HOST),
        ("a" * 254, 443, False, HOST),
        ("rest..kegg.jp", 443, False, HOST),
        ("-rest.kegg.jp", 443, False, HOST),
        ("*.kegg.jp", 443, False, HOST),
        ("rest.kegg.jp.", 22, False, PORT),
        (None, 443, False, HOST),
        (123, 443, False, HOST),
    )

    def test_policy_table(self) -> None:
        """整张策略表逐条断言放行位与原因码。"""
        self.assertGreaterEqual(len(self.CASES), 30, "策略表用例不足 30 条")
        for host, port, expected, reason in self.CASES:
            with self.subTest(host=host, port=port):
                self.assertIs(
                    egress.is_allowed(host, port),
                    expected,
                    f"is_allowed({host!r}, {port!r}) 期望 {expected}",
                )
                self.assertEqual(
                    egress.deny_reason(host, port),
                    reason,
                    f"deny_reason({host!r}, {port!r}) 期望 {reason}",
                )

    def test_default_allowlist_covers_required_domains(self) -> None:
        """默认白名单包含冻结清单里的全部条目，且条目自身都能放行。"""
        required = {
            "rest.kegg.jp",
            "www.kegg.jp",
            "genome.jp",
            "eutils.ncbi.nlm.nih.gov",
            "www.ncbi.nlm.nih.gov",
            "ftp.ncbi.nlm.nih.gov",
            "api.fda.gov",
            "rest.ensembl.org",
            "rest.uniprot.org",
            "www.ebi.ac.uk",
            "ftp.ebi.ac.uk",
            "alphafold.ebi.ac.uk",
            "api.crossref.org",
            "files.rcsb.org",
            "search.rcsb.org",
        }
        self.assertTrue(required.issubset(set(egress.DEFAULT_ALLOWLIST)))
        for entry in egress.DEFAULT_ALLOWLIST:
            with self.subTest(entry=entry):
                self.assertTrue(egress.is_allowed(entry, 443))
                self.assertTrue(egress.is_allowed(entry, 80))

    def test_subdomain_of_allowlisted_entry_is_allowed(self) -> None:
        """``*.rest.kegg.jp`` 放行，但父域与相似域不放行。"""
        self.assertTrue(egress.is_allowed("v1.rest.kegg.jp", 443))
        self.assertFalse(egress.is_allowed("kegg.jp", 443))
        self.assertFalse(egress.is_allowed("notrest.kegg.jp", 443))

    def test_policy_function_does_no_dns(self) -> None:
        """``is_allowed`` 不能触发解析：乱码域名也必须立即返回 False。"""
        started = time.monotonic()
        self.assertFalse(egress.is_allowed("definitely-not-a-real-host.invalid", 443))
        self.assertLess(time.monotonic() - started, 0.5)

    def test_allowlist_entries_are_normalized_and_sanitized(self) -> None:
        """非法白名单条目被丢弃（IP / 元数据名 / 无点主机名）。"""
        normalized = egress._normalize_allowlist(
            ["Example.Test ", "10.0.0.1", "metadata.google.internal", "localhost", "nodot", ""]
        )
        self.assertEqual(normalized, ("example.test",))

    def test_custom_allowlist_narrows_policy(self) -> None:
        """自定义白名单只影响本次实例，不污染默认表。"""
        self.assertTrue(egress.is_allowed("rest.kegg.jp", 443))
        self.assertEqual(
            egress.deny_reason("rest.kegg.jp", 443, allowlist=("example.test",)),
            egress.REASON_NOT_ALLOWLISTED,
        )


# --------------------------------------------------------------------------- #
# 2. 活体代理（socketpair + 注入 connector，不依赖 AF_UNIX）
# --------------------------------------------------------------------------- #


class ProtocolTest(unittest.TestCase):
    """协议层：CONNECT 隧道、绝对 URI 改写、拒绝、限额。"""

    def test_connect_tunnel_round_trip(self) -> None:
        """CONNECT 后是纯字节隧道，双向都能往返。"""
        upstream = _FakeUpstream(self)
        harness = _Harness(self, connector=upstream)
        harness.client.sendall(
            b"CONNECT example.test:443 HTTP/1.1\r\nHost: example.test:443\r\n\r\n"
        )
        response = _read_until(harness.client, b"\r\n\r\n")
        self.assertEqual(response, b"HTTP/1.1 200 Connection Established\r\n\r\n")
        self.assertEqual(upstream.calls, [("example.test", 443)])
        harness.client.sendall(b"client-bytes")
        self.assertEqual(_read_exact(upstream.peer, len(b"client-bytes")), b"client-bytes")
        upstream.peer.sendall(b"server-bytes")
        self.assertEqual(
            _read_exact(harness.client, len(b"server-bytes")), b"server-bytes"
        )
        self.assertEqual(harness.proxy.stats()["allowed"], 1)

    def test_connect_pipelined_bytes_are_forwarded(self) -> None:
        """头之后紧跟着的字节（TLS ClientHello 常这样）不能丢。"""
        upstream = _FakeUpstream(self)
        harness = _Harness(self, connector=upstream)
        harness.client.sendall(
            b"CONNECT example.test:443 HTTP/1.1\r\n\r\n" + b"hello-after-header"
        )
        self.assertEqual(
            _read_until(harness.client, b"\r\n\r\n"),
            b"HTTP/1.1 200 Connection Established\r\n\r\n",
        )
        self.assertEqual(
            _read_exact(upstream.peer, len(b"hello-after-header")), b"hello-after-header"
        )

    def test_connector_receives_normalized_host(self) -> None:
        """交给 connector 的必须是策略校验用的那个归一化主机名。"""
        upstream = _FakeUpstream(self)
        harness = _Harness(self, connector=upstream)
        harness.client.sendall(b"CONNECT EXAMPLE.TEST.:443 HTTP/1.1\r\n\r\n")
        self.assertEqual(
            _read_until(harness.client, b"\r\n\r\n"),
            b"HTTP/1.1 200 Connection Established\r\n\r\n",
        )
        self.assertEqual(upstream.calls, [("example.test", 443)])

    def test_metadata_endpoint_is_denied_without_connecting_upstream(self) -> None:
        """``169.254.169.254`` 在 CONNECT 阶段被拒，connector 一次都没调用。"""
        upstream = _FakeUpstream(self)
        harness = _Harness(self, connector=upstream)
        harness.client.sendall(b"CONNECT 169.254.169.254:80 HTTP/1.1\r\n\r\n")
        response = _read_until(harness.client, b"\r\n\r\n")
        self.assertTrue(response.startswith(b"HTTP/1.1 403"), response)
        self.assertIn(egress.REASON_IP_LITERAL.encode(), response)
        self.assertEqual(upstream.calls, [])
        self.assertEqual(harness.proxy.stats()["denied"], 1)

    def test_non_allowlisted_domain_is_denied(self) -> None:
        """白名单外域名 → 403 denied_not_allowlisted。"""
        upstream = _FakeUpstream(self)
        harness = _Harness(self, connector=upstream)
        harness.client.sendall(b"CONNECT evil.kegg.jp:443 HTTP/1.1\r\n\r\n")
        response = _read_until(harness.client, b"\r\n\r\n")
        self.assertTrue(response.startswith(b"HTTP/1.1 403"), response)
        self.assertIn(egress.REASON_NOT_ALLOWLISTED.encode(), response)
        self.assertEqual(upstream.calls, [])

    def test_non_allowlisted_port_is_denied(self) -> None:
        """22 / 3306 等端口即便域名合法也拒。"""
        upstream = _FakeUpstream(self)
        harness = _Harness(self, connector=upstream)
        harness.client.sendall(b"CONNECT example.test:22 HTTP/1.1\r\n\r\n")
        response = _read_until(harness.client, b"\r\n\r\n")
        self.assertTrue(response.startswith(b"HTTP/1.1 403"), response)
        self.assertIn(egress.REASON_PORT.encode(), response)
        self.assertEqual(upstream.calls, [])

    def test_malformed_method_returns_400(self) -> None:
        """非 HTTP 垃圾字节 → 400。"""
        harness = _Harness(self, connector=_BrokenUpstream())
        harness.client.sendall(b"GARBAGE\r\n\r\n")
        self.assertTrue(_read_until(harness.client, b"\r\n\r\n").startswith(b"HTTP/1.1 400"))

    def test_connect_without_port_returns_400(self) -> None:
        """CONNECT 必须显式带端口。"""
        harness = _Harness(self, connector=_BrokenUpstream())
        harness.client.sendall(b"CONNECT example.test HTTP/1.1\r\n\r\n")
        self.assertTrue(_read_until(harness.client, b"\r\n\r\n").startswith(b"HTTP/1.1 400"))

    def test_connect_with_non_numeric_port_returns_400(self) -> None:
        """端口不是数字 → 400，不落到策略层。"""
        harness = _Harness(self, connector=_BrokenUpstream())
        harness.client.sendall(b"CONNECT example.test:abc HTTP/1.1\r\n\r\n")
        self.assertTrue(_read_until(harness.client, b"\r\n\r\n").startswith(b"HTTP/1.1 400"))

    def test_https_absolute_form_returns_400(self) -> None:
        """https 绝对 URI 不支持，必须用 CONNECT。"""
        harness = _Harness(self, connector=_BrokenUpstream())
        harness.client.sendall(
            b"GET https://example.test/x HTTP/1.1\r\nHost: example.test\r\n\r\n"
        )
        response = _read_until(harness.client, b"\r\n\r\n")
        self.assertTrue(response.startswith(b"HTTP/1.1 400"), response)

    def test_origin_form_without_authority_returns_400(self) -> None:
        """没有 host 的 origin-form 无法做白名单判定 → 400。"""
        harness = _Harness(self, connector=_BrokenUpstream())
        harness.client.sendall(b"GET /only-path HTTP/1.1\r\nHost: example.test\r\n\r\n")
        self.assertTrue(_read_until(harness.client, b"\r\n\r\n").startswith(b"HTTP/1.1 400"))

    def test_absolute_form_is_rewritten_and_proxy_headers_dropped(self) -> None:
        """绝对 URI 改写成 origin-form：重写 Host、扔掉代理凭据头。"""
        upstream = _FakeUpstream(self)
        harness = _Harness(self, connector=upstream)
        harness.client.sendall(
            b"GET http://example.test/probe?q=1 HTTP/1.1\r\n"
            b"Host: ignored.test\r\n"
            b"Proxy-Connection: keep-alive\r\n"
            b"Proxy-Authorization: Basic c2VjcmV0\r\n"
            b"X-Trace: abc\r\n\r\n"
        )
        expected = (
            b"GET /probe?q=1 HTTP/1.1\r\n"
            b"Host: example.test\r\n"
            b"X-Trace: abc\r\n"
            b"Connection: close\r\n\r\n"
        )
        self.assertEqual(_read_until(upstream.peer, b"\r\n\r\n"), expected)
        upstream.peer.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
        # 隧道会把响应头与响应体一起送到客户端，所以读到 "ok" 为止再断言结尾。
        response = _read_until(harness.client, b"ok")
        self.assertTrue(response.startswith(b"HTTP/1.1 200 OK"), response)
        self.assertTrue(response.endswith(b"ok"), response)

    def test_absolute_form_keeps_explicit_port_and_post_body(self) -> None:
        """非 80 端口写进 Host；chunked 请求体原样透传（Transfer-Encoding 不剥）。"""
        upstream = _FakeUpstream(self)
        harness = _Harness(self, connector=upstream)
        harness.client.sendall(
            b"POST http://example.test:443/v1/x HTTP/1.1\r\n"
            b"Transfer-Encoding: chunked\r\n"
            b"Host: example.test\r\n\r\n"
            b"4\r\nabcd\r\n0\r\n\r\n"
        )
        received = _read_until(upstream.peer, b"0\r\n\r\n")
        self.assertTrue(received.startswith(b"POST /v1/x HTTP/1.1\r\n"), received)
        self.assertIn(b"Host: example.test:443", received)
        # Transfer-Encoding 必须保留：请求体是原样转发的 chunked 帧。
        self.assertIn(b"Transfer-Encoding: chunked", received)
        self.assertTrue(received.endswith(b"4\r\nabcd\r\n0\r\n\r\n"), received)

    def test_absolute_form_userinfo_is_rejected(self) -> None:
        """``http://user:pass@host/`` 不做代理解析，直接 400。"""
        harness = _Harness(self, connector=_BrokenUpstream())
        harness.client.sendall(
            b"GET http://user:pass@example.test/x HTTP/1.1\r\nHost: example.test\r\n\r\n"
        )
        response = _read_until(harness.client, b"\r\n\r\n")
        self.assertTrue(response.startswith(b"HTTP/1.1 400"), response)

    def test_absolute_form_denied_domain_returns_403(self) -> None:
        """绝对 URI 形态同样受白名单约束。"""
        upstream = _FakeUpstream(self)
        harness = _Harness(self, connector=upstream)
        harness.client.sendall(
            b"GET http://kegg.jp.attacker.com/x HTTP/1.1\r\nHost: x\r\n\r\n"
        )
        response = _read_until(harness.client, b"\r\n\r\n")
        self.assertTrue(response.startswith(b"HTTP/1.1 403"), response)
        self.assertEqual(upstream.calls, [])

    def test_half_close_propagates_and_late_reply_is_delivered(self) -> None:
        """客户端半关闭后上游看到 EOF，但仍可回写响应。"""
        upstream = _FakeUpstream(self)
        harness = _Harness(self, connector=upstream)
        harness.client.sendall(b"CONNECT example.test:443 HTTP/1.1\r\n\r\n")
        _read_until(harness.client, b"\r\n\r\n")
        harness.client.sendall(b"request-body")
        harness.client.shutdown(socket.SHUT_WR)
        self.assertEqual(_read_exact(upstream.peer, len(b"request-body")), b"request-body")
        upstream.peer.settimeout(READ_TIMEOUT)
        self.assertEqual(upstream.peer.recv(1), b"", "上游应看到客户端半关闭")
        upstream.peer.sendall(b"late-reply")
        self.assertEqual(_read_exact(harness.client, len(b"late-reply")), b"late-reply")

    def test_header_over_limit_returns_431(self) -> None:
        """超过 16 KiB 的请求头 → 431 并断开。"""
        harness = _Harness(self, connector=_BrokenUpstream())
        harness.client.sendall(b"GET http://example.test/ HTTP/1.1\r\nX: " + b"A" * 20000)
        response = _read_until(harness.client, b"\r\n\r\n")
        self.assertTrue(response.startswith(b"HTTP/1.1 431"), response)

    def test_idle_connection_times_out_with_408(self) -> None:
        """只连接不发送 → idle_timeout 后 408。"""
        harness = _Harness(self, connector=_BrokenUpstream(), idle_timeout=0.2)
        response = _read_until(harness.client, b"\r\n\r\n", timeout=3.0)
        self.assertTrue(response.startswith(b"HTTP/1.1 408"), response)

    def test_max_connections_yields_503(self) -> None:
        """并发达到上限时新连接直接 503，不无限起线程。"""
        upstream = _FakeUpstream(self)
        proxy = egress.EgressProxy(
            _unbound_proxy_path(),
            allowlist=("example.test",),
            connector=upstream,
            max_connections=1,
            idle_timeout=1.0,
        )
        first_client, first_server = socket.socketpair()
        second_client, second_server = socket.socketpair()
        self.addCleanup(_close_socket, first_client)
        self.addCleanup(_close_socket, first_server)
        self.addCleanup(_close_socket, second_client)
        self.addCleanup(_close_socket, second_server)
        proxy.dispatch(first_server)  # 占住唯一名额
        proxy.dispatch(second_server)  # 超限
        response = _read_until(second_client, b"\r\n\r\n")
        self.assertTrue(response.startswith(b"HTTP/1.1 503"), response)
        stats = proxy.stats()
        self.assertEqual(stats["connections"], 1)
        self.assertEqual(stats["errors"], 1)

    def test_upstream_connect_failure_returns_502(self) -> None:
        """上游不可达 → 502（计 errors，不计 denied）。"""
        broken = _BrokenUpstream()
        harness = _Harness(self, connector=broken)
        harness.client.sendall(b"CONNECT example.test:443 HTTP/1.1\r\n\r\n")
        response = _read_until(harness.client, b"\r\n\r\n")
        self.assertTrue(response.startswith(b"HTTP/1.1 502"), response)
        self.assertEqual(broken.calls, [("example.test", 443)])
        self.assertEqual(harness.proxy.stats()["errors"], 1)
        self.assertEqual(harness.proxy.stats()["denied"], 0)

    def test_health_probe_returns_json_counters(self) -> None:
        """探针 token 返回一行 JSON，键顺序与运维约定一致。"""
        harness = _Harness(self, connector=_BrokenUpstream())
        harness.client.sendall(egress.PROBE_REQUEST + b"\n")
        line = _read_until(harness.client, b"\n")
        payload = json.loads(line.decode("utf-8"))
        self.assertEqual(payload["status"], "listening")
        self.assertEqual(payload["allowlist"], 1)
        self.assertEqual(payload["connections"], 0)
        self.assertEqual(payload["denied"], 0)
        self.assertEqual(payload["allowed"], 0)
        self.assertEqual(
            list(payload.keys()),
            ["status", "allowlist", "connections", "denied", "allowed"],
        )

    def test_bad_probe_token_returns_400(self) -> None:
        """伪装成探针但不完全匹配 → 400，不能泄露计数。"""
        harness = _Harness(self, connector=_BrokenUpstream())
        harness.client.sendall(b"A1-EGRESS-HEALTH/9\n")
        response = _read_until(harness.client, b"\r\n\r\n")
        self.assertTrue(response.startswith(b"HTTP/1.1 400"), response)


# --------------------------------------------------------------------------- #
# 3. AF_UNIX 专属行为
# --------------------------------------------------------------------------- #


@unittest.skipUnless(
    hasattr(socket, "AF_UNIX"),
    "socket.AF_UNIX 不可用（本机 Windows Python 未编译 AF_UNIX），"
    "UDS 相关用例在 Linux CI 上跑",
)
class UnixSocketTest(unittest.TestCase):
    """socket 文件权限、占用保护、残留 socket 处理、健康探针。"""

    def setUp(self) -> None:
        self.tmpdir = Path(tempfile.mkdtemp(prefix="a1-egress-test-"))
        self.addCleanup(shutil.rmtree, self.tmpdir, True)
        self.socket_path = self.tmpdir / "proxy.sock"

    def _make_proxy(self, **kwargs) -> egress.EgressProxy:
        options = {"allowlist": ("example.test",), "connector": _BrokenUpstream()}
        options.update(kwargs)
        return egress.EgressProxy(self.socket_path, **options)

    def test_bind_sets_mode_0660(self) -> None:
        """socket 文件权限必须是 0660（同组可读写，其他用户不可）。"""
        proxy = self._make_proxy()
        proxy.bind()
        self.addCleanup(proxy.stop)
        mode = stat.S_IMODE(os.stat(self.socket_path).st_mode)
        self.assertEqual(mode, 0o660)
        self.assertTrue(stat.S_ISSOCK(os.stat(self.socket_path).st_mode))

    def test_second_bind_on_live_socket_raises(self) -> None:
        """活 socket 上再 bind → EgressSocketInUse，绝不静默接管。"""
        first = self._make_proxy()
        first.bind()
        self.addCleanup(first.stop)
        second = self._make_proxy()
        with self.assertRaises(egress.EgressSocketInUse) as caught:
            second.bind()
        self.assertEqual(caught.exception.code, "egress_socket_in_use")

    def test_serve_refuses_live_socket(self) -> None:
        """模块级 ``serve()`` 同样拒绝活 socket，不静默降级。"""
        first = self._make_proxy()
        first.bind()
        self.addCleanup(first.stop)
        with self.assertRaises(egress.EgressSocketInUse):
            egress.serve(self.socket_path, allowlist=("example.test",))

    def test_stale_socket_file_is_replaced(self) -> None:
        """上次崩溃残留的死 socket 会被 unlink 后重建。"""
        stale = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        stale.bind(str(self.socket_path))
        stale.close()  # 关闭但保留文件 → 死 socket
        self.assertTrue(os.path.lexists(self.socket_path))
        proxy = self._make_proxy()
        proxy.bind()
        self.addCleanup(proxy.stop)
        self.assertEqual(os.stat(self.socket_path).st_mode & 0o777, 0o660)

    def test_stop_removes_socket_file(self) -> None:
        """``stop()`` 之后路径不再存在，重启不需要人工清理。"""
        proxy = self._make_proxy()
        proxy.bind()
        proxy.stop()
        self.assertFalse(os.path.lexists(self.socket_path))

    def test_health_probe_over_real_socket(self) -> None:
        """真实 UDS 上：bind → serve → 探针返回 listening 与真实计数。"""
        proxy = self._make_proxy()
        proxy.bind()
        self.addCleanup(proxy.stop)
        thread = threading.Thread(target=proxy.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, READ_TIMEOUT)
        payload = egress.probe_socket(self.socket_path, timeout=3.0)
        self.assertEqual(payload["status"], "listening")
        self.assertEqual(payload["allowlist"], 1)

    def test_probe_reports_missing_socket(self) -> None:
        """路径不存在时返回 unavailable/socket_missing（退出码 1 的依据）。"""
        payload = egress.probe_socket(self.tmpdir / "nope.sock", timeout=0.5)
        self.assertEqual(payload["status"], "unavailable")
        self.assertEqual(payload["error"], "socket_missing")

    def test_cli_health_exit_codes(self) -> None:
        """``--health``：没有代理时退出码 1，有代理时 0。"""
        self.assertEqual(
            egress.main(["--socket", str(self.tmpdir / "nope.sock"), "--health"]), 1
        )
        proxy = self._make_proxy()
        proxy.bind()
        self.addCleanup(proxy.stop)
        thread = threading.Thread(target=proxy.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, READ_TIMEOUT)
        self.assertEqual(egress.main(["--socket", str(self.socket_path), "--health"]), 0)


class StaleSocketPathTest(unittest.TestCase):
    """残留路径处理：只清 socket，绝不误删普通文件（无需 AF_UNIX）。"""

    def setUp(self) -> None:
        self.tmpdir = Path(tempfile.mkdtemp(prefix="a1-egress-path-"))
        self.addCleanup(shutil.rmtree, self.tmpdir, True)

    def test_missing_path_is_noop(self) -> None:
        """路径不存在时什么都不做。"""
        egress._drop_stale_socket(self.tmpdir / "missing.sock")
        self.assertFalse((self.tmpdir / "missing.sock").exists())

    def test_refuses_to_remove_regular_file(self) -> None:
        """路径被非 socket 文件占着 → 报错且不删除（防配置写错删文件）。"""
        path = self.tmpdir / "proxy.sock"
        path.write_text("keep me", encoding="utf-8")
        with self.assertRaises(RuntimeError):
            egress._drop_stale_socket(path)
        self.assertTrue(path.exists())
        self.assertEqual(path.read_text(encoding="utf-8"), "keep me")


class PlatformGuardTest(unittest.TestCase):
    """``bind`` 在无 AF_UNIX 的平台上必须显式失败，而不是静默不监听。"""

    def test_bind_without_af_unix_raises(self) -> None:
        """构造一个假 socket 模块行为：直接检查当前平台分支。"""
        if hasattr(socket, "AF_UNIX"):
            self.skipTest("本平台支持 AF_UNIX，本分支不适用")
        proxy = egress.EgressProxy(
            Path(tempfile.gettempdir()) / "a1-egress-no-af-unix.sock",
            allowlist=("example.test",),
        )
        with self.assertRaises(RuntimeError):
            proxy.bind()
        self.assertEqual(
            egress.probe_socket(Path(tempfile.gettempdir()) / "x.sock")["status"],
            "unavailable",
        )


if __name__ == "__main__":
    unittest.main()
