"""Operator-only remote HTTP MCP configuration for the upstream A1 kernel (B6-11).

Upstream ``A1.add_mcp()`` (``upstream/biomni/biomni/agent/a1.py:358``) only supports
**local stdio** servers: it reads a YAML document and spawns
``mcp.client.stdio`` subprocesses in the kernel's trust domain. The hosted Biomni
product instead exposes remote HTTP MCP connectors, which upstream has no entry
point for. ``docs/biomni-rebuild/WP7-BLOCKED-RESEARCH-20261109.md`` §1/§5 records
that gap and the chosen direction: keep stdio operator-allowlisted (see
``mcp_config.py``) and add a **remote HTTP** path that is configured only by the
operator, never by a user.

This module is the pure, side-effect-free half of that path. It answers one
question before any network connection is made:

    "Is the operator-configured remote HTTP MCP document safe to load at all?"

The document lives on the kernel host and is named by an env var, exactly like
the stdio gate:

    BIOGENIUS_A1_MCP_HTTP_CONFIG=/etc/biogenius/a1-kernel/mcp_http.json
    MCP_HTTP_HOST_ALLOWLIST=["mcp.example.com","mcp.internal.example.com:8443"]

Document shape (JSON; YAML is not accepted on purpose, JSON is a strict subset
and needs no parser dependency)::

    {
      "mcp_servers": {
        "<name>": {
          "url": "https://mcp.example.com/mcp",        # required, https only
          "enabled": true,                              # optional, default true
          "timeout_seconds": 30,                        # optional, 1..120
          "headers": {"Authorization": "${MCP_TOKEN}"}  # optional, env refs only
        }
      }
    }

Fail-closed rules (any violation rejects the **whole** document; the kernel keeps
serving turns without HTTP MCP tools):

* unset ``BIOGENIUS_A1_MCP_HTTP_CONFIG`` is the normal "off" state;
* the file must exist, be readable, be a JSON object, stay under the size cap;
* every server name matches ``[A-Za-z0-9][A-Za-z0-9_-]{0,63}``;
* every ``url`` is ``https`` (no plaintext ``http``, not even loopback), has no
  embedded credentials, no fragment, and its host must appear verbatim in the
  operator's ``MCP_HTTP_HOST_ALLOWLIST`` (host or ``host:port`` form);
* header values must be ``${ENV_VAR}`` references that resolve to a non-empty
  environment value — no plaintext secret can live in the document, and no
  header value is ever returned by ``to_dict()``;
* ``timeout_seconds`` is an integer in ``1..120`` (default 30);
* every entry is validated, including ``enabled: false`` ones, so flipping the
  flag later cannot bypass a check;
* at least one server must be enabled.

Nothing here comes from a prompt, a project, an API request or the database, and
this module performs no network I/O. ``mcp_http_client.py`` does the connecting.
"""
from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Mapping
from urllib.parse import urlsplit

CONFIG_ENV = "BIOGENIUS_A1_MCP_HTTP_CONFIG"
ALLOWLIST_ENV = "MCP_HTTP_HOST_ALLOWLIST"

# Defensive bounds; keep per-turn discovery cost finite (mirrors mcp_config.py).
MAX_CONFIG_BYTES = 128 * 1024
MAX_SERVERS = 8
MAX_URL_LENGTH = 2048
MAX_HEADERS = 16
MIN_TIMEOUT_SECONDS = 1
MAX_TIMEOUT_SECONDS = 120
DEFAULT_TIMEOUT_SECONDS = 30

_NAME_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}\Z")
_HEADER_NAME_RE = re.compile(r"[A-Za-z0-9-]{1,64}\Z")
_ENV_REF_RE = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}\Z")
# Headers the transport owns; letting the document set them is a request-smuggling
# / framing hazard, not a configuration feature.
_FORBIDDEN_HEADERS = frozenset({"host", "content-length", "connection", "transfer-encoding"})


@dataclass(frozen=True)
class McpHttpServerConfig:
    """One validated remote server. Contains header *env names*, never values."""

    name: str
    url: str
    host: str
    timeout_seconds: int = DEFAULT_TIMEOUT_SECONDS
    # (header-name, env-var-name) pairs; the value is resolved at connect time.
    header_env: tuple[tuple[str, str], ...] = ()

    def header_names(self) -> tuple[str, ...]:
        return tuple(name for name, _ in self.header_env)

    def public_dict(self) -> dict[str, Any]:
        """Audit/log-safe projection: no URL credentials, no header values."""
        return {
            "name": self.name,
            "host": self.host,
            "path": urlsplit(self.url).path or "/",
            "timeoutSeconds": self.timeout_seconds,
            "headerNames": list(self.header_names()),
        }


@dataclass(frozen=True)
class McpHttpLoadPlan:
    """The pure decision result: load remote HTTP MCP now, or reject it."""

    enabled: bool
    config_path: str | None
    errors: tuple[str, ...] = ()
    servers: tuple[McpHttpServerConfig, ...] = ()
    transport: str = "streamable-http"

    def to_dict(self) -> dict[str, Any]:
        return {
            "enabled": self.enabled,
            "configPath": self.config_path,
            "transport": self.transport,
            "errors": list(self.errors),
            "servers": [server.public_dict() for server in self.servers],
        }

    def resolve_headers(self, server: McpHttpServerConfig, env: Mapping[str, str] | None = None) -> dict[str, str]:
        """Resolve ``${ENV_VAR}`` header references at connect time.

        Missing/blank values are omitted here (they were rejected at load time for
        the environment that was validated); the client re-validates when it
        connects in a different environment.
        """
        source = env if env is not None else os.environ
        resolved: dict[str, str] = {}
        for header_name, env_name in server.header_env:
            value = source.get(env_name) or ""
            if value.strip():
                resolved[header_name] = value
        return resolved


def _reject(config_path: str | None, errors: list[str]) -> McpHttpLoadPlan:
    return McpHttpLoadPlan(enabled=False, config_path=config_path, errors=tuple(errors))


def _parse_allowlist(raw: str) -> tuple[frozenset[str] | None, str | None]:
    if not raw.strip():
        return None, "mcp_http_allowlist_missing"
    try:
        value = json.loads(raw)
    except (ValueError, TypeError):
        return None, "mcp_http_allowlist_invalid"
    if not isinstance(value, list) or not value:
        return None, "mcp_http_allowlist_empty" if value == [] else "mcp_http_allowlist_invalid"
    allowed: set[str] = set()
    for item in value:
        if not isinstance(item, str) or not item.strip() or "\x00" in item or "/" in item:
            return None, "mcp_http_allowlist_invalid"
        allowed.add(item.strip().lower())
    return frozenset(allowed), None


def _host_allowed(url_host: str, url_port: int | None, allowed: frozenset[str]) -> bool:
    host = url_host.lower()
    if host in allowed:
        return True
    return url_port is not None and f"{host}:{url_port}" in allowed


def _parse_server(name: str, meta: Any, allowed: frozenset[str], env: Mapping[str, str]) -> tuple[McpHttpServerConfig | None, list[str]]:
    """Validate one ``mcp_servers`` entry; returns (config, errors)."""
    errors: list[str] = []
    if not isinstance(meta, Mapping):
        return None, [f"mcp_http_server_invalid:{name}"]

    enabled = meta.get("enabled", True)
    if not isinstance(enabled, bool):
        errors.append(f"mcp_http_server_enabled_invalid:{name}")

    raw_url = meta.get("url")
    if not isinstance(raw_url, str) or not raw_url.strip() or len(raw_url) > MAX_URL_LENGTH or "\x00" in raw_url:
        return None, errors + [f"mcp_http_url_invalid:{name}"]
    url = raw_url.strip()
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        return None, errors + [f"mcp_http_url_invalid:{name}"]
    if parts.scheme.lower() != "https":
        return None, errors + [f"mcp_http_url_not_https:{name}"]
    if parts.username is not None or parts.password is not None:
        return None, errors + [f"mcp_http_url_credentials:{name}"]
    if parts.fragment:
        return None, errors + [f"mcp_http_url_fragment:{name}"]
    if not parts.hostname:
        return None, errors + [f"mcp_http_url_invalid:{name}"]
    if not _host_allowed(parts.hostname, port, allowed):
        return None, errors + [f"mcp_http_host_not_allowed:{name}"]

    timeout = meta.get("timeout_seconds", DEFAULT_TIMEOUT_SECONDS)
    if (
        not isinstance(timeout, int)
        or isinstance(timeout, bool)
        or timeout < MIN_TIMEOUT_SECONDS
        or timeout > MAX_TIMEOUT_SECONDS
    ):
        return None, errors + [f"mcp_http_timeout_invalid:{name}"]

    raw_headers = meta.get("headers")
    header_env: list[tuple[str, str]] = []
    if raw_headers is not None:
        if not isinstance(raw_headers, Mapping) or len(raw_headers) > MAX_HEADERS:
            return None, errors + [f"mcp_http_headers_invalid:{name}"]
        seen: set[str] = set()
        for header_name, header_value in raw_headers.items():
            if not isinstance(header_name, str) or not _HEADER_NAME_RE.fullmatch(header_name):
                return None, errors + [f"mcp_http_header_name_invalid:{name}"]
            lowered = header_name.lower()
            if lowered in _FORBIDDEN_HEADERS or lowered in seen:
                return None, errors + [f"mcp_http_header_name_invalid:{name}"]
            seen.add(lowered)
            if not isinstance(header_value, str):
                return None, errors + [f"mcp_http_header_value_invalid:{name}"]
            match = _ENV_REF_RE.fullmatch(header_value.strip())
            if not match:
                # Plaintext secrets are rejected instead of being stored in a file
                # that operators copy around; only ${ENV_VAR} references are allowed.
                return None, errors + [f"mcp_http_header_value_not_env_ref:{name}"]
            env_name = match.group(1)
            if not (env.get(env_name) or "").strip():
                return None, errors + [f"mcp_http_header_env_missing:{name}"]
            header_env.append((header_name, env_name))

    config = McpHttpServerConfig(
        name=name,
        url=url,
        host=parts.hostname.lower(),
        timeout_seconds=timeout,
        header_env=tuple(header_env),
    )
    return config, errors


def load_plan(
    env: Mapping[str, str] | None = None,
    *,
    read_text: Callable[[Path], str] | None = None,
) -> McpHttpLoadPlan:
    """Validate the operator HTTP MCP document without side effects.

    ``read_text`` is injectable for tests; the default is ``Path.read_text``.
    Unset ``BIOGENIUS_A1_MCP_HTTP_CONFIG`` is the normal "off" state: unsupported
    config errors are not even parsed, and the caller must load nothing.
    """
    source = env if env is not None else os.environ
    raw_path = (source.get(CONFIG_ENV) or "").strip()
    if not raw_path:
        return McpHttpLoadPlan(enabled=False, config_path=None)
    config_path = raw_path
    path = Path(raw_path)
    if not path.is_file():
        return _reject(config_path, ["mcp_http_config_not_found"])
    try:
        if path.stat().st_size > MAX_CONFIG_BYTES:
            return _reject(config_path, ["mcp_http_config_too_large"])
        text = read_text(path) if read_text is not None else path.read_text(encoding="utf-8")
    except OSError:
        return _reject(config_path, ["mcp_http_config_unreadable"])

    try:
        document = json.loads(text)
    except (ValueError, TypeError):
        return _reject(config_path, ["mcp_http_config_json_invalid"])
    if not isinstance(document, Mapping):
        return _reject(config_path, ["mcp_http_config_root_invalid"])
    servers = document.get("mcp_servers")
    if not isinstance(servers, Mapping) or not servers:
        return _reject(config_path, ["mcp_http_servers_missing"])
    if len(servers) > MAX_SERVERS:
        return _reject(config_path, ["mcp_http_servers_too_many"])

    allowed, allowlist_error = _parse_allowlist(source.get(ALLOWLIST_ENV) or "")
    if allowlist_error is not None or allowed is None:
        return _reject(config_path, [allowlist_error or "mcp_http_allowlist_invalid"])

    errors: list[str] = []
    enabled_servers: list[McpHttpServerConfig] = []
    for name, meta in servers.items():
        if not isinstance(name, str) or not _NAME_RE.fullmatch(name):
            errors.append("mcp_http_server_name_invalid")
            continue
        config, server_errors = _parse_server(name, meta, allowed, source)
        errors.extend(server_errors)
        if config is None:
            continue
        if isinstance(meta, Mapping) and meta.get("enabled", True) is True:
            enabled_servers.append(config)

    if errors:
        return _reject(config_path, errors)
    if not enabled_servers:
        return _reject(config_path, ["mcp_http_server_none_enabled"])
    return McpHttpLoadPlan(
        enabled=True,
        config_path=config_path,
        errors=(),
        servers=tuple(enabled_servers),
    )
