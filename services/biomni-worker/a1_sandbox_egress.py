"""A1 沙箱出口白名单代理（Unix domain socket）。

威胁模型
--------
A1 kernel 用 ``bwrap --unshare-net`` 跑不可信代码：沙箱内**没有任何路由**，
``169.254.169.254``（云元数据）、宿主私网 ``10/8``、``192.168/16``、``172.16/12``、
``127.0.0.1``、``::1``、``fe80::`` 在内核层面不可达。唯一出口是本模块监听的
Unix domain socket（生产路径 ``/run/a1-egress/proxy.sock``）。

沙箱内的 ``a1_sandbox_payload.py`` 会起一个 ``TCP(127.0.0.1:3128) -> UDS`` 的
relay，客户端（curl / requests / R libcurl / urllib）通过
``http_proxy=http://127.0.0.1:3128`` 把 ``CONNECT`` 或绝对 URI 请求送到 relay，
relay 原样转发到这里。本模块按**域名白名单**决定放行或拒绝。

协议
----
1. ``CONNECT host:port HTTP/1.1``
   校验通过后回 ``200 Connection Established``，随后做**纯字节双向隧道**
   （不做 TLS MITM，不解析、不改写、不缓存任何载荷）。
2. ``GET http://host[:port]/path HTTP/1.1``（绝对 URI 形态）
   校验通过后改写成 origin-form 转发，并去掉 ``Proxy-Connection`` /
   ``Proxy-Authorization`` 等逐跳头、重写 ``Host``。
3. ``https://`` 绝对 URI 不支持（必须用 ``CONNECT``）；其他方法 / 畸形请求 →
   ``400``；不在白名单 → ``403``；并发超限 → ``503``。

设计约束
--------
* ``is_allowed`` 是**纯函数**：零 IO、零 DNS、零网络，可离线单测。
* 策略函数只依赖标准库（``re`` / ``socket`` 等），不引第三方依赖。
* 日志只记录 ``host:port`` 与拒绝原因，**绝不**记录请求头、请求体或凭据。
* 代理进程本身不做凭据读取、不透传 ``os.environ`` 给被代理请求。

CLI
---
``python a1_sandbox_egress.py --socket /run/a1-egress/proxy.sock``
``python a1_sandbox_egress.py --socket /run/a1-egress/proxy.sock --health``

``--health`` 通过 socket 上的健康探针（``A1-EGRESS-HEALTH/1``）取真实计数，
打印一行 JSON 后退出：``0`` = listening，``1`` = unavailable。
"""

from __future__ import annotations

import argparse
import dataclasses
import errno
import json
import logging
import os
import re
import select
import signal
import socket
import stat
import sys
import threading
from pathlib import Path
from typing import Callable, Iterable, Sequence

LOGGER = logging.getLogger("a1-egress")

# --------------------------------------------------------------------------- #
# 常量
# --------------------------------------------------------------------------- #

#: 默认放行域名。**后缀匹配必须带点边界**，见 :func:`_evaluate`。
DEFAULT_ALLOWLIST: tuple[str, ...] = (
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
)

#: 允许的目标端口。数据库 / SSH / 容器 API / 管理端口一律不在内。
ALLOWED_PORTS: frozenset[int] = frozenset({443, 80})

MAX_HOST_LENGTH = 253
MAX_HEADER_BYTES = 16 * 1024
MAX_CONNECTIONS = 32
IDLE_TIMEOUT = 30.0
RELAY_CHUNK = 64 * 1024
CONNECT_TIMEOUT = 10.0
ACCEPT_POLL_SECONDS = 0.5
SOCKET_MODE = 0o660
BACKLOG = 64

DEFAULT_SOCKET_PATH = "/run/a1-egress/proxy.sock"
ALLOWLIST_ENV = "A1_EGRESS_ALLOWLIST"
SOCKET_ENV = "A1_EGRESS_SOCKET"

#: 健康探针。仅本模块的 ``--health`` 使用；沙箱 relay 不会发这个 token。
PROBE_REQUEST = b"A1-EGRESS-HEALTH/1"
PROBE_PREFIX = b"A1-EGRESS-HEALTH"
PROBE_LINE_MAX = 64

# 拒绝 / 放行原因码（写进响应体与日志，不含任何请求内容）。
REASON_ALLOWED = "allowed"
REASON_HOST_INVALID = "denied_host_invalid"
REASON_IP_LITERAL = "denied_ip_literal"
REASON_METADATA = "denied_metadata"
REASON_PORT = "denied_port"
REASON_NOT_ALLOWLISTED = "denied_not_allowlisted"
REASON_MALFORMED = "denied_malformed"
REASON_TIMEOUT = "denied_timeout"
REASON_OVERLOADED = "denied_overloaded"
REASON_UPSTREAM = "upstream_failed"

_STATUS_TEXT = {
    400: "Bad Request",
    403: "Forbidden",
    408: "Request Timeout",
    431: "Request Header Fields Too Large",
    502: "Bad Gateway",
    503: "Service Unavailable",
}

# 逐跳头：不进上游请求。注意 **不能** 去掉 Transfer-Encoding —— 请求体是
# 原样隧道转发的，去掉 Transfer-Encoding 会让 chunked 请求体无法解析。
_HOP_BY_HOP = frozenset(
    {"proxy-connection", "proxy-authorization", "connection", "keep-alive"}
)

_ALLOWED_METHODS = frozenset({"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"})
_VERSION_RE = re.compile(r"^HTTP/1\.[01]$")
_HOST_CHARS_RE = re.compile(r"^[a-z0-9._-]+$")

# 元数据 / 本地解析名（精确匹配）。
_METADATA_EXACT = frozenset(
    {"metadata", "metadata.google.internal", "instance-data", "localhost"}
)
# 元数据 / 本地解析名（后缀匹配，含前导点）。
_METADATA_SUFFIXES = (
    ".internal",
    ".local",
    ".localhost",
    ".localdomain",
    ".cluster.local",
    ".ec2.internal",
)


class EgressSocketInUse(RuntimeError):
    """已有活的代理在监听同一个 socket 路径。

    这里**绝不**静默继续：两个代理抢一个 socket 会让白名单与实际出口不一致。
    """

    code = "egress_socket_in_use"


class _BadRequest(Exception):
    """请求畸形。``detail`` 只用于日志与响应，不含请求内容。"""

    def __init__(self, detail: str) -> None:
        super().__init__(detail)
        self.detail = detail


@dataclasses.dataclass(frozen=True)
class _Request:
    """解析出的请求头（不包含请求体）。"""

    method: str
    target: str
    version: str
    headers: tuple[tuple[str, str], ...]


# --------------------------------------------------------------------------- #
# 策略（纯函数，零 IO）
# --------------------------------------------------------------------------- #


def _normalize_host(host: object) -> str:
    """归一化主机名：strip、小写、去掉**一个**尾部点。

    Args:
        host: 任意输入，非 ``str`` 直接视为无效。

    Returns:
        归一化后的主机名；无效时返回空串。
    """
    if not isinstance(host, str):
        return ""
    text = host.strip().lower()
    if text.endswith("."):
        # 只去一个尾部点：``a.b..`` 归一化成 ``a.b.``，随后会因空标签被拒。
        text = text[:-1]
    if not text:
        return ""
    if len(text) > MAX_HOST_LENGTH:
        return ""
    return text


def _is_hex_literal(label: str) -> bool:
    """判断标签是否为 ``0x7f`` 这类十六进制字面量。"""
    if not label.startswith("0x") or len(label) < 3:
        return False
    return all(char in "0123456789abcdef" for char in label[2:])


def _is_octal_literal(label: str) -> bool:
    """判断标签是否为 ``0177`` 这类八进制字面量。"""
    if len(label) < 2 or not label.startswith("0"):
        return False
    return all(char in "01234567" for char in label)


def _looks_like_ip_literal(host: str) -> bool:
    """判断主机名是否是任何形式的 IP 字面量。

    一条规则同时封死 ``169.254.169.254``、``127.0.0.1``、``10/8``、``192.168/16``、
    ``172.16/12``、``::1``、``fe80::``、``[::1]``、``0x7f.1``、``2130706433``。
    这比逐条写死网段更不容易漏（网段演进、非常规进制、IPv4-mapped IPv6 都能覆盖）。

    Args:
        host: 已归一化的主机名。

    Returns:
        True 表示应按 IP 字面量拒绝。
    """
    if not host:
        return False
    if host.startswith("["):
        # ``[::1]`` 或 ``[::1]:443`` 形式。
        return True
    if ":" in host:
        # IPv6（``::1`` / ``fe80::1``）或误把 ``host:port`` 当主机名。
        return True
    labels = host.split(".")
    # 单标签：纯数字（``2130706433``）或单个十六进制（``0x7f000001``）。
    if len(labels) == 1:
        return labels[0].isdigit() or _is_hex_literal(labels[0])
    if any(not label for label in labels):
        # 空标签（``a..b``）不是合法 IP，交给字符/标签校验处理。
        return False
    # 全数字多段（``169.254.169.254`` / ``2130706433.1``）。
    if all(label.isdigit() for label in labels):
        return True
    # 变体：``0x7f.1``、``0177.0.0.1``。
    if any(_is_hex_literal(label) for label in labels):
        return True
    if any(_is_octal_literal(label) for label in labels):
        return True
    # TLD 不可能是纯数字：``example.2130706433`` 一样按 IP 变体拒绝。
    return labels[-1].isdigit()


def _is_metadata_name(host: str) -> bool:
    """判断是否为云元数据 / 本地解析专用名。"""
    if host in _METADATA_EXACT:
        return True
    return host.endswith(_METADATA_SUFFIXES)


def _evaluate(
    host: object, port: object, allowlist: Sequence[str]
) -> tuple[bool, str, str]:
    """核心判定：返回 ``(是否放行, 原因码, 细节)``。

    Args:
        host: 目标主机名（原始输入）。
        port: 目标端口。
        allowlist: 已归一化或待归一化的白名单条目。

    Returns:
        ``(allowed, reason, detail)``，``reason`` 为 ``allowed`` 或 ``denied_*``。
    """
    normalized = _normalize_host(host)
    if not normalized:
        return False, REASON_HOST_INVALID, "empty_or_not_str"
    if _looks_like_ip_literal(normalized):
        return False, REASON_IP_LITERAL, "ip_literal"
    if _is_metadata_name(normalized):
        return False, REASON_METADATA, "metadata_name"
    if not _HOST_CHARS_RE.match(normalized):
        return False, REASON_HOST_INVALID, "illegal_char"
    labels = normalized.split(".")
    if any(not label for label in labels):
        return False, REASON_HOST_INVALID, "empty_label"
    if any(label.startswith("-") or label.endswith("-") for label in labels):
        return False, REASON_HOST_INVALID, "bad_label"
    if len(labels) < 2:
        # 无点主机名（``kegg``）会走 search domain / 本地解析，不允许。
        return False, REASON_HOST_INVALID, "no_dot"
    if isinstance(port, bool) or not isinstance(port, int):
        return False, REASON_PORT, "port_not_int"
    if port not in ALLOWED_PORTS:
        return False, REASON_PORT, "port_not_allowed"
    for entry in allowlist:
        # 后缀边界必须带点：``evil-rest.kegg.jp.attacker.com`` / ``xkegg.jp`` 不匹配。
        if normalized == entry or normalized.endswith("." + entry):
            return True, REASON_ALLOWED, entry
    return False, REASON_NOT_ALLOWLISTED, "no_match"


def is_allowed(host: str, port: int = 443) -> bool:
    """判断 ``host:port`` 是否在默认白名单内（纯函数、不做 DNS）。

    Args:
        host: 目标主机名。
        port: 目标端口，默认 443。

    Returns:
        True 表示允许出网。
    """
    return _evaluate(host, port, DEFAULT_ALLOWLIST)[0]


def deny_reason(
    host: object, port: object = 443, allowlist: Sequence[str] | None = None
) -> str | None:
    """返回拒绝原因码；放行时返回 ``None``。

    运维排查用：日志里能看到同一个原因码，便于解释「为什么这次被拒」。
    """
    entries = DEFAULT_ALLOWLIST if allowlist is None else allowlist
    allowed, reason, _detail = _evaluate(host, port, _normalize_allowlist(entries))
    return None if allowed else reason


def _normalize_allowlist(entries: Iterable[object]) -> tuple[str, ...]:
    """归一化白名单条目，丢弃非法项（不因为一个坏条目就整体不启动）。"""
    normalized: list[str] = []
    for entry in entries:
        text = _normalize_host(entry)
        if not text:
            LOGGER.warning("a1-egress ignore empty allowlist entry")
            continue
        # 白名单里不允许出现 IP / 元数据名 / 无点主机名 —— 这类条目本身就危险。
        if (
            _looks_like_ip_literal(text)
            or _is_metadata_name(text)
            or not _HOST_CHARS_RE.match(text)
            or len(text.split(".")) < 2
        ):
            LOGGER.warning(
                "a1-egress ignore invalid allowlist entry=%s", _sanitize(text)
            )
            continue
        if text not in normalized:
            normalized.append(text)
    return tuple(normalized)


def _sanitize(text: object, limit: int = 64) -> str:
    """日志安全化：只保留可打印 ASCII，截断到 ``limit``。"""
    raw = text if isinstance(text, str) else repr(text)
    cleaned = "".join(
        char if 0x20 <= ord(char) < 0x7F else "?" for char in raw[:limit]
    )
    return cleaned


# --------------------------------------------------------------------------- #
# 请求解析与改写（纯函数）
# --------------------------------------------------------------------------- #


def _clean_header_text(text: str) -> str:
    """去掉头字段里的控制字符，防止 CRLF 注入到上游请求。"""
    return "".join(
        char for char in text if char == "\t" or 0x20 <= ord(char) < 0x7F
    )


def _split_head(data: bytes) -> tuple[bytes | None, bytes]:
    """从头缓冲区里切出请求头（含终结符）与已读到的多余字节。"""
    index = data.find(b"\r\n\r\n")
    if index >= 0:
        return data[: index + 4], data[index + 4 :]
    index = data.find(b"\n\n")
    if index >= 0:
        return data[: index + 2], data[index + 2 :]
    return None, b""


def _parse_head(head: bytes) -> _Request:
    """解析请求头。

    Raises:
        _BadRequest: 请求行 / 版本 / 方法 / 头字段畸形。
    """
    lines = [line.rstrip(b"\r") for line in head.split(b"\n")]
    while lines and not lines[-1]:
        lines.pop()
    if not lines:
        raise _BadRequest("empty_head")
    parts = lines[0].split()
    if len(parts) != 3:
        raise _BadRequest("bad_request_line")
    method = parts[0].decode("latin-1").upper()
    target = _clean_header_text(parts[1].decode("latin-1"))
    version = parts[2].decode("latin-1").upper()
    if not _VERSION_RE.match(version):
        raise _BadRequest("bad_version")
    if method != "CONNECT" and method not in _ALLOWED_METHODS:
        raise _BadRequest("method_not_allowed")
    if not target:
        raise _BadRequest("empty_target")
    headers: list[tuple[str, str]] = []
    for raw in lines[1:]:
        if b":" not in raw:
            raise _BadRequest("bad_header_line")
        name, _, value = raw.partition(b":")
        clean_name = _clean_header_text(name.strip().decode("latin-1"))
        if not clean_name:
            raise _BadRequest("empty_header_name")
        headers.append((clean_name, _clean_header_text(value.strip().decode("latin-1"))))
    return _Request(method=method, target=target, version=version, headers=tuple(headers))


def _split_authority(
    authority: str, default_port: int | None = None
) -> tuple[str, int] | None:
    """拆 ``host:port`` / ``[v6]:port``。

    Args:
        authority: 形如 ``rest.kegg.jp:443`` 的字符串。
        default_port: 缺省端口；``None`` 表示端口必须显式给出。

    Returns:
        ``(host, port)``；畸形时返回 ``None``。
    """
    if not authority:
        return None
    if authority.startswith("["):
        close = authority.find("]")
        if close < 0:
            return None
        host = authority[: close + 1]
        rest = authority[close + 1 :]
        if not rest:
            return None
        if not rest.startswith(":"):
            return None
        port_text = rest[1:]
    elif ":" in authority:
        host, _, port_text = authority.rpartition(":")
    else:
        if default_port is None:
            return None
        host, port_text = authority, str(default_port)
    if not host:
        return None
    if not port_text.isascii() or not port_text.isdigit():
        return None
    port = int(port_text)
    if port < 1 or port > 65535:
        return None
    return host, port


def _split_absolute_target(target: str) -> tuple[str, int, str, str]:
    """拆绝对 URI 形态 ``http://host[:port]/path?query``。

    Returns:
        ``(host, port, path, authority)``。

    Raises:
        _BadRequest: 非 http、含 userinfo、authority 畸形。
    """
    if "://" not in target:
        raise _BadRequest("origin_form_unsupported")
    scheme, _, rest = target.partition("://")
    scheme = scheme.lower()
    if scheme == "https":
        raise _BadRequest("https_absolute_form_use_connect")
    if scheme != "http":
        raise _BadRequest("unsupported_scheme")
    cut = len(rest)
    for marker in ("/", "?", "#"):
        index = rest.find(marker)
        if index != -1:
            cut = min(cut, index)
    authority = rest[:cut]
    tail = rest[cut:]
    if "@" in authority:
        # 代理不得接受 userinfo：既可能是凭据走私，也可能骗过 Host 校验。
        raise _BadRequest("authority_userinfo")
    parsed = _split_authority(authority, default_port=80)
    if parsed is None:
        raise _BadRequest("bad_authority")
    host, port = parsed
    if not tail or tail.startswith("#"):
        path = "/"
    else:
        path = tail
    if path.startswith("?"):
        path = "/" + path
    hash_index = path.find("#")
    if hash_index >= 0:
        path = path[:hash_index] or "/"
    return host, port, path, authority


def _rewrite_head(request: _Request, host: str, port: int, path: str) -> bytes:
    """把绝对 URI 请求改写成 origin-form，并清理逐跳头。"""
    host_header = host if port == 80 else f"{host}:{port}"
    lines = [f"{request.method} {path} {request.version}", f"Host: {host_header}"]
    for name, value in request.headers:
        lowered = name.lower()
        if lowered in _HOP_BY_HOP or lowered == "host":
            continue
        lines.append(f"{name}: {value}")
    # 单请求单连接：明确告诉上游不要保活，我们自己不再解析响应帧。
    lines.append("Connection: close")
    return ("\r\n".join(lines) + "\r\n\r\n").encode("latin-1", "replace")


# --------------------------------------------------------------------------- #
# 代理
# --------------------------------------------------------------------------- #


def _default_connector(host: str, port: int) -> socket.socket:
    """默认上游连接器：代理进程侧做 DNS 解析。

    注意：DNS 必须在代理侧解析，沙箱内没有 ``/etc/resolv.conf`` 路由；这也是
    DNS rebinding 只能影响到「代理解析到的 IP」，无法让沙箱直连私网的原因。
    """
    return socket.create_connection((host, port), timeout=CONNECT_TIMEOUT)


def _socket_is_live(path: Path) -> bool:
    """探测路径上是否已有活着的 AF_UNIX 监听。"""
    if not hasattr(socket, "AF_UNIX"):
        return False
    probe = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    probe.settimeout(0.5)
    try:
        probe.connect(str(path))
        return True
    except OSError:
        return False
    finally:
        probe.close()


def _drop_stale_socket(path: Path) -> None:
    """清理残留 socket 文件。

    只删「确实是个 socket 且没人监听」的路径：路径是普通文件 / 目录时一律拒绝，
    避免配置写错时把别的东西 unlink 掉。

    Raises:
        EgressSocketInUse: 路径上有活的监听。
        RuntimeError: 路径存在但不是 socket。
    """
    try:
        mode = os.lstat(path).st_mode
    except FileNotFoundError:
        return
    except OSError as exc:
        raise RuntimeError(f"cannot stat {path}: {exc}") from exc
    if not stat.S_ISSOCK(mode):
        raise RuntimeError(
            f"{path} exists and is not a unix socket; refusing to remove it"
        )
    if _socket_is_live(path):
        raise EgressSocketInUse(f"a1-egress socket already served: {path}")
    try:
        os.unlink(path)
    except FileNotFoundError:
        return
    except OSError as exc:
        raise RuntimeError(f"cannot remove stale socket {path}: {exc}") from exc


class EgressProxy:
    """白名单出口代理。每连接一线程，``serve_forever()`` 阻塞，``stop()`` 收尾。"""

    def __init__(
        self,
        socket_path: str | Path,
        *,
        allowlist: Sequence[str] = DEFAULT_ALLOWLIST,
        connector: Callable[[str, int], socket.socket] | None = None,
        max_connections: int = MAX_CONNECTIONS,
        idle_timeout: float = IDLE_TIMEOUT,
        backlog: int = BACKLOG,
        socket_mode: int = SOCKET_MODE,
    ) -> None:
        self._socket_path = Path(socket_path)
        self._allowlist = _normalize_allowlist(allowlist)
        #: 连接器可注入，**仅供测试**把目标改到本地 echo server，避免 DNS。
        self._connector = connector or _default_connector
        self._max_connections = max(1, int(max_connections))
        self._idle_timeout = float(idle_timeout)
        self._backlog = int(backlog)
        self._socket_mode = int(socket_mode)
        self._listener: socket.socket | None = None
        self._owns_path = False
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._active = 0
        self._threads: set[threading.Thread] = set()
        self.connections = 0
        self.allowed = 0
        self.denied = 0
        self.errors = 0

    # -- 生命周期 ----------------------------------------------------------

    @property
    def socket_path(self) -> Path:
        """监听的 socket 路径。"""
        return self._socket_path

    @property
    def allowlist(self) -> tuple[str, ...]:
        """生效的白名单（已归一化）。"""
        return self._allowlist

    def bind(self) -> socket.socket:
        """创建 AF_UNIX 监听 socket。

        Raises:
            EgressSocketInUse: 路径上已有活的代理。
            RuntimeError: 平台不支持 ``AF_UNIX``，或路径不可用。
        """
        if not hasattr(socket, "AF_UNIX"):
            raise RuntimeError(
                "AF_UNIX is unavailable on this platform; a1-egress requires Linux"
            )
        path = self._socket_path
        parent = path.parent
        if not parent.exists():
            os.makedirs(parent, mode=0o750, exist_ok=True)
        # 死 socket 文件（上次崩溃残留）清掉后重建；活 socket 直接拒启。
        _drop_stale_socket(path)
        listener = self._bind_socket(path)
        try:
            os.chmod(str(path), self._socket_mode)
        except OSError:
            listener.close()
            raise
        listener.listen(self._backlog)
        # 短超时轮询，让 stop() 能及时退出 accept。
        listener.settimeout(ACCEPT_POLL_SECONDS)
        self._listener = listener
        self._owns_path = True
        LOGGER.info(
            "a1-egress bound path=%s mode=0o%o allowlist=%d max_connections=%d",
            path,
            self._socket_mode,
            len(self._allowlist),
            self._max_connections,
        )
        return listener

    def _bind_socket(self, path: Path) -> socket.socket:
        """``bind`` 一次；并发启动竞态时二次检查活 socket。

        注意 Linux 的 AF_UNIX 在路径已存在时返回 ``EADDRINUSE``（不是 ``EEXIST``），
        所以这里按 errno 判断「路径被抢」，而不是只认 ``FileExistsError``。
        """
        last_error: OSError | None = None
        for _attempt in (1, 2):
            listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            try:
                listener.bind(str(path))
                return listener
            except OSError as exc:
                listener.close()
                if exc.errno not in (errno.EEXIST, errno.EADDRINUSE):
                    raise
                last_error = exc
                # 竞态：另一个实例在这几微秒里建好了 socket。活则让位，死则清理重试。
                _drop_stale_socket(path)
        raise RuntimeError(f"cannot bind a1-egress socket {path}: {last_error}")

    def serve_forever(self) -> None:
        """接受连接直到 :meth:`stop` 被调用（阻塞）。"""
        listener = self._listener or self.bind()
        LOGGER.info("a1-egress serving path=%s", self._socket_path)
        try:
            while not self._stop.is_set():
                try:
                    conn, _ = listener.accept()
                except TimeoutError:
                    continue
                except OSError:
                    if self._stop.is_set():
                        break
                    LOGGER.exception("a1-egress accept failed")
                    break
                self.dispatch(conn)
        finally:
            self.stop()

    def stop(self) -> None:
        """停止服务并清理 socket 文件（幂等）。"""
        self._stop.set()
        listener = self._listener
        if listener is not None:
            try:
                listener.close()
            except OSError:
                pass
            self._listener = None
        if self._owns_path:
            self._owns_path = False
            try:
                if os.path.lexists(self._socket_path) and stat.S_ISSOCK(
                    os.stat(self._socket_path).st_mode
                ):
                    os.unlink(self._socket_path)
            except FileNotFoundError:
                pass
            except OSError:
                LOGGER.warning(
                    "a1-egress cannot remove socket path=%s", self._socket_path
                )

    # -- 连接分发 ----------------------------------------------------------

    def dispatch(self, conn: socket.socket) -> None:
        """接受一条已建立的连接：分配线程或直接 503。

        公开（而非 ``_dispatch``）是因为测试要绕过 accept 循环直接喂连接。
        """
        with self._lock:
            overloaded = self._active >= self._max_connections
            if not overloaded:
                self._active += 1
                self.connections += 1
        if overloaded:
            self._reject(conn, 503, REASON_OVERLOADED, "-", 0, "connection_limit")
            try:
                conn.close()
            except OSError:
                pass
            return
        thread = threading.Thread(
            target=self._run_connection,
            args=(conn,),
            name=f"a1-egress-{id(conn)}",
            daemon=True,
        )
        with self._lock:
            self._threads.add(thread)
        thread.start()

    def _run_connection(self, conn: socket.socket) -> None:
        """线程体：兜住一切异常，绝不因单连接杀掉服务。"""
        try:
            self.handle_client(conn)
        except TimeoutError:
            LOGGER.info("a1-egress idle timeout")
        except OSError:
            LOGGER.info("a1-egress connection error")
        except Exception:  # pragma: no cover - 兜底，防止线程异常击穿服务
            LOGGER.exception("a1-egress unexpected connection error")
        finally:
            with self._lock:
                self._active = max(0, self._active - 1)
                self._threads.discard(threading.current_thread())
            try:
                conn.close()
            except OSError:
                pass

    def stats(self) -> dict[str, int]:
        """当前计数快照。"""
        with self._lock:
            return {
                "connections": self.connections,
                "allowed": self.allowed,
                "denied": self.denied,
                "errors": self.errors,
                "active": self._active,
            }

    def health_payload(self) -> dict[str, object]:
        """``--health`` / 探针响应体。键顺序与运维脚本约定一致。"""
        snapshot = self.stats()
        return {
            "status": "listening",
            "allowlist": len(self._allowlist),
            "connections": snapshot["connections"],
            "denied": snapshot["denied"],
            "allowed": snapshot["allowed"],
        }

    # -- 单连接处理 --------------------------------------------------------

    def handle_client(self, conn: socket.socket) -> None:
        """处理一条连接：读头 → 探测/解析 → 校验 → 隧道或改写转发。"""
        try:
            conn.settimeout(self._idle_timeout)
            parsed = self._read_head(conn)
            if parsed is None:
                return
            kind, head, pending = parsed
            if kind == "probe":
                payload = json.dumps(self.health_payload())
                self._send(conn, payload.encode("utf-8") + b"\n")
                return
            try:
                request = _parse_head(head)
            except _BadRequest as exc:
                self._reject(conn, 400, REASON_MALFORMED, "-", 0, exc.detail)
                return
            if request.method == "CONNECT":
                self._handle_connect(conn, request, pending)
            else:
                self._handle_absolute(conn, request, pending)
        except TimeoutError:
            LOGGER.info("a1-egress idle timeout before request")
            self._reject(conn, 408, REASON_TIMEOUT, "-", 0, "idle_timeout")
        except OSError:
            LOGGER.info("a1-egress client socket error")
        finally:
            try:
                conn.close()
            except OSError:
                pass

    def _read_head(self, conn: socket.socket) -> tuple[str, bytes, bytes] | None:
        """读到请求头终结符，或识别健康探针。

        Returns:
            ``("http", head, pending)`` / ``("probe", b"", b"")``；失败返回 ``None``。
        """
        buffer = bytearray()
        while True:
            current = bytes(buffer)
            if current.startswith(PROBE_PREFIX):
                if b"\n" in current:
                    line = current.split(b"\n", 1)[0].strip()
                    if line == PROBE_REQUEST:
                        return ("probe", b"", b"")
                    self._reject(conn, 400, REASON_MALFORMED, "-", 0, "bad_probe")
                    return None
            elif not PROBE_PREFIX.startswith(current):
                head, pending = _split_head(current)
                if head is not None:
                    return ("http", head, pending)
            if len(buffer) > MAX_HEADER_BYTES:
                self._reject(
                    conn, 431, REASON_MALFORMED, "-", 0, "header_too_large"
                )
                return None
            try:
                chunk = conn.recv(4096)
            except TimeoutError:
                raise
            except OSError:
                return None
            if not chunk:
                return None
            buffer.extend(chunk)

    def _handle_connect(
        self, conn: socket.socket, request: _Request, pending: bytes
    ) -> None:
        """``CONNECT`` 隧道。"""
        parsed = _split_authority(request.target, default_port=None)
        if parsed is None:
            self._reject(
                conn, 400, REASON_MALFORMED, "-", 0, "bad_connect_authority"
            )
            return
        host, port = parsed
        normalized = self._authorize(conn, host, port)
        if normalized is None:
            return
        upstream = self._open_upstream(conn, normalized, port)
        if upstream is None:
            return
        try:
            # 严格按规范回最小响应，之后是纯字节隧道（不解析、不 MITM）。
            if not self._send(conn, b"HTTP/1.1 200 Connection Established\r\n\r\n"):
                return
            self._relay(conn, upstream, pending)
        finally:
            try:
                upstream.close()
            except OSError:
                pass

    def _handle_absolute(
        self, conn: socket.socket, request: _Request, pending: bytes
    ) -> None:
        """绝对 URI 形态（仅 ``http://``）：改写成 origin-form 转发。"""
        try:
            host, port, path, _authority = _split_absolute_target(request.target)
        except _BadRequest as exc:
            self._reject(conn, 400, REASON_MALFORMED, "-", 0, exc.detail)
            return
        normalized = self._authorize(conn, host, port)
        if normalized is None:
            return
        upstream = self._open_upstream(conn, normalized, port)
        if upstream is None:
            return
        head = _rewrite_head(request, normalized, port, path)
        try:
            if not self._send(upstream, head + pending):
                return
            self._relay(conn, upstream)
        finally:
            try:
                upstream.close()
            except OSError:
                pass

    def _authorize(self, conn: socket.socket, host: object, port: object) -> str | None:
        """白名单校验。拒绝时回 403；放行时返回**归一化**后的主机名。

        返回值必须是交给 connector 的那一个字符串：策略校验与 DNS 解析用同一个
        归一化结果，避免「校验看的是 A、连的是 B」这类归一化错位。
        """
        allowed, reason, detail = _evaluate(host, port, self._allowlist)
        if not allowed:
            self._reject(conn, 403, reason, host, port, detail)
            return None
        normalized = _normalize_host(host)
        if not normalized:  # 与 _evaluate 放行条件矛盾，兜底 fail-closed
            self._reject(conn, 403, REASON_HOST_INVALID, host, port, "renormalize_empty")
            return None
        with self._lock:
            self.allowed += 1
        LOGGER.info("a1-egress allow host=%s port=%s", _sanitize(normalized), port)
        return normalized

    def _open_upstream(
        self, conn: socket.socket, host: str, port: int
    ) -> socket.socket | None:
        """连接上游；失败回 502（计 errors，不计 denied）。"""
        try:
            upstream = self._connector(host, port)
        except OSError as exc:
            self._reject(
                conn,
                502,
                REASON_UPSTREAM,
                host,
                port,
                f"connect_failed:{exc.__class__.__name__}",
            )
            return None
        try:
            upstream.settimeout(self._idle_timeout)
        except OSError:
            try:
                upstream.close()
            except OSError:
                pass
            self._reject(conn, 502, REASON_UPSTREAM, host, port, "settimeout_failed")
            return None
        return upstream

    def _relay(
        self, client: socket.socket, upstream: socket.socket, pending: bytes = b""
    ) -> None:
        """双向分块转发，正确处理半关闭（``shutdown(SHUT_WR)``）。"""
        if pending and not self._send(upstream, pending):
            return
        for sock in (client, upstream):
            try:
                sock.settimeout(self._idle_timeout)
            except OSError:
                return
        peer_of = {client: upstream, upstream: client}
        readable = [client, upstream]
        while readable:
            try:
                ready, _, _ = select.select(readable, [], [], self._idle_timeout)
            except OSError:
                return
            if not ready:
                LOGGER.info("a1-egress relay idle timeout")
                return
            for sock in ready:
                try:
                    chunk = sock.recv(RELAY_CHUNK)
                except TimeoutError:
                    return
                except OSError:
                    chunk = b""
                if not chunk:
                    readable.remove(sock)
                    other = peer_of[sock]
                    try:
                        other.shutdown(socket.SHUT_WR)
                    except OSError:
                        pass
                    continue
                if not self._send(peer_of[sock], chunk):
                    return

    def _reject(
        self,
        conn: socket.socket,
        status: int,
        reason: str,
        host: object,
        port: object,
        detail: str,
    ) -> None:
        """回错误响应并计数。日志只有 host:port 与原因，无请求内容。"""
        with self._lock:
            if status >= 500:
                self.errors += 1
            else:
                self.denied += 1
        LOGGER.warning(
            "a1-egress reject status=%d host=%s port=%s reason=%s detail=%s",
            status,
            _sanitize(host),
            _sanitize(port),
            reason,
            detail,
        )
        body = f"a1-egress: {reason}\n".encode("utf-8")
        head = (
            f"HTTP/1.1 {status} {_STATUS_TEXT.get(status, 'Error')}\r\n"
            "Content-Type: text/plain; charset=utf-8\r\n"
            f"Content-Length: {len(body)}\r\n"
            "Connection: close\r\n"
            "Proxy-Agent: a1-egress\r\n\r\n"
        ).encode("latin-1")
        self._send(conn, head + body)

    @staticmethod
    def _send(sock: socket.socket, data: bytes) -> bool:
        """发送全部字节；失败返回 False（不抛异常，避免打断收尾）。"""
        try:
            sock.sendall(data)
            return True
        except OSError:
            return False


# --------------------------------------------------------------------------- #
# 模块级 API
# --------------------------------------------------------------------------- #


def serve(
    socket_path: str | Path,
    *,
    allowlist: Sequence[str] = DEFAULT_ALLOWLIST,
    connector: Callable[[str, int], socket.socket] | None = None,
    max_connections: int = MAX_CONNECTIONS,
    idle_timeout: float = IDLE_TIMEOUT,
) -> EgressProxy:
    """在 ``socket_path`` 上提供白名单代理直到被停止（阻塞调用）。

    Args:
        socket_path: AF_UNIX socket 路径，生产为 ``/run/a1-egress/proxy.sock``。
        allowlist: 放行域名。
        connector: 上游连接器；**仅测试**注入，生产必须为 ``None``。
        max_connections: 并发连接上限。
        idle_timeout: 读超时（秒）。

    Returns:
        退出（``stop()`` 之后）返回代理实例，便于调用方读取计数。

    Raises:
        EgressSocketInUse: 路径上已有活的代理（绝不静默继续）。
    """
    proxy = EgressProxy(
        socket_path,
        allowlist=allowlist,
        connector=connector,
        max_connections=max_connections,
        idle_timeout=idle_timeout,
    )
    proxy.bind()
    proxy.serve_forever()
    return proxy


def _merge_allowlist(*blobs: str) -> tuple[str, ...]:
    """默认白名单 + 逗号分隔的追加项（env / CLI）。非法项会被丢弃。"""
    extras: list[str] = []
    for blob in blobs:
        for item in (blob or "").split(","):
            item = item.strip()
            if item:
                extras.append(item)
    return _normalize_allowlist(tuple(DEFAULT_ALLOWLIST) + tuple(extras))


def probe_socket(socket_path: str | Path, timeout: float = 2.0) -> dict[str, object]:
    """通过健康探针查询运行中的代理。

    Returns:
        ``{"status": "listening", "allowlist": N, "connections": N,
        "denied": N, "allowed": N}`` 或 ``{"status": "unavailable", "error": ...}``。
    """
    if not hasattr(socket, "AF_UNIX"):
        return {"status": "unavailable", "error": "af_unix_unsupported"}
    path = Path(socket_path)
    try:
        mode = os.stat(path).st_mode
    except FileNotFoundError:
        return {"status": "unavailable", "error": "socket_missing"}
    except OSError:
        return {"status": "unavailable", "error": "socket_stat_failed"}
    if not stat.S_ISSOCK(mode):
        return {"status": "unavailable", "error": "not_a_socket"}
    conn = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    conn.settimeout(timeout)
    try:
        try:
            conn.connect(str(path))
            conn.sendall(PROBE_REQUEST + b"\n")
            data = b""
            while b"\n" not in data and len(data) < 4096:
                chunk = conn.recv(1024)
                if not chunk:
                    break
                data += chunk
        except OSError:
            return {"status": "unavailable", "error": "probe_failed"}
    finally:
        try:
            conn.close()
        except OSError:
            pass
    line = data.split(b"\n", 1)[0].strip()
    if not line:
        return {"status": "unavailable", "error": "probe_timeout"}
    try:
        payload = json.loads(line.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        return {"status": "unavailable", "error": "probe_invalid"}
    if not isinstance(payload, dict):
        return {"status": "unavailable", "error": "probe_invalid"}
    payload.setdefault("status", "listening")
    return payload


def main(argv: Sequence[str] | None = None) -> int:
    """CLI 入口。返回进程退出码（0 正常 / listening，1 不可用）。"""
    parser = argparse.ArgumentParser(
        description="A1 sandbox egress whitelist proxy (Unix domain socket)"
    )
    parser.add_argument(
        "--socket",
        default=os.environ.get(SOCKET_ENV) or DEFAULT_SOCKET_PATH,
        help=f"AF_UNIX socket path (env {SOCKET_ENV})",
    )
    parser.add_argument(
        "--health",
        action="store_true",
        help="query the running proxy and print one line of JSON",
    )
    parser.add_argument(
        "--allowlist",
        default="",
        help=f"comma separated extra domains (env {ALLOWLIST_ENV})",
    )
    parser.add_argument("--max-connections", type=int, default=MAX_CONNECTIONS)
    parser.add_argument("--idle-timeout", type=float, default=IDLE_TIMEOUT)
    parser.add_argument("--log-level", default="info")
    args = parser.parse_args(argv)

    logging.basicConfig(
        level=getattr(logging, str(args.log_level).upper(), logging.INFO),
        format="%(asctime)s a1-egress %(levelname)s %(message)s",
        stream=sys.stderr,
    )

    allowlist = _merge_allowlist(
        os.environ.get(ALLOWLIST_ENV, ""), args.allowlist
    )
    if args.health:
        payload = probe_socket(args.socket)
        print(json.dumps(payload))
        return 0 if payload.get("status") == "listening" else 1

    proxy = EgressProxy(
        args.socket,
        allowlist=allowlist,
        max_connections=args.max_connections,
        idle_timeout=args.idle_timeout,
    )
    try:
        proxy.bind()
    except EgressSocketInUse as exc:
        LOGGER.error("%s: %s", EgressSocketInUse.code, exc)
        return 1
    except (RuntimeError, OSError) as exc:
        LOGGER.error("a1-egress bind failed: %s", exc)
        return 1

    def _handle_signal(signum: int, _frame: object) -> None:
        LOGGER.info("a1-egress stopping on signal=%d", signum)
        proxy.stop()

    for name in ("SIGTERM", "SIGINT"):
        sig = getattr(signal, name, None)
        if sig is None:
            continue
        try:
            signal.signal(sig, _handle_signal)
        except (ValueError, OSError):  # 非主线程 / 平台不支持
            LOGGER.debug("a1-egress cannot install handler for %s", name)

    try:
        proxy.serve_forever()
    except KeyboardInterrupt:  # pragma: no cover - 交互式收尾
        proxy.stop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
