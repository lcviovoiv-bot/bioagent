"""Operator-only MCP stdio loading policy for the upstream A1 kernel.

This module is deliberately pure: it imports neither ``biomni`` nor the A1
adapter and never starts a process. It answers one question before the kernel
calls the upstream ``A1.add_mcp()`` (``upstream/biomni/biomni/agent/a1.py:358``):

    "Is the operator-configured MCP document safe enough to load at all?"

Upstream config shape (``upstream/biomni/tutorials/examples/add_mcp_server/mcp_config.yaml``)::

    mcp_servers:
      <server-name>:
        command: ["python", "-m", "some.mcp.server"]   # required, list
        enabled: true                                  # optional, default true
        env: {SOME_TOKEN: "${ENV_VAR}"}                # optional, upstream expands ${}
        tools: [...]                                   # optional manual tool list

Upstream ``add_mcp`` spawns each server with ``mcp.client.stdio``
(``StdioServerParameters``) in the kernel process' trust domain — it is **not**
the bwrap/cgroup sandbox that runs ``<execute>`` code. Therefore this module
adds a fail-closed gate that upstream does not have:

* the document itself must be well-formed;
* every declared ``command[0]`` (even for a disabled entry, so flipping
  ``enabled`` cannot bypass the gate) must appear verbatim in the operator's
  ``MCP_STDIO_ALLOWLIST`` JSON array;
* any error means the *whole* document is rejected — the kernel continues to
  run turns without MCP tools rather than loading a partial/unsafe set.

Nothing in ``command``/``args``/``env`` ever comes from a user prompt, a
project, an API request or the database: the only input is the operator's env
(``BIOGENIUS_A1_MCP_CONFIG`` + ``MCP_STDIO_ALLOWLIST``) and a root-only file.

When the YAML parser (PyYAML) is missing, loading is rejected with
``mcp_yaml_module_missing`` instead of guessing. Tests can inject a parser
through ``yaml_safe_load`` so this module stays testable without PyYAML.
"""
from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Mapping

CONFIG_ENV = "BIOGENIUS_A1_MCP_CONFIG"
ALLOWLIST_ENV = "MCP_STDIO_ALLOWLIST"

# Defensive bounds; upstream has none. Keep the per-turn discovery cost finite.
MAX_CONFIG_BYTES = 256 * 1024
MAX_SERVERS = 8
MAX_COMMAND_ITEMS = 64

_NAME_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}\Z")


class YamlUnavailableError(RuntimeError):
    """PyYAML is not importable in this interpreter."""


@dataclass(frozen=True)
class McpLoadPlan:
    """The pure decision result: load MCP now, or reject it with reasons."""

    enabled: bool
    config_path: str | None
    errors: tuple[str, ...] = ()
    # Enabled server names and the exact executables they would spawn. Useful
    # for the startup/turn log; never contains tokens or env values.
    server_names: tuple[str, ...] = ()
    commands: tuple[str, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {
            "enabled": self.enabled,
            "configPath": self.config_path,
            "errors": list(self.errors),
            "servers": list(self.server_names),
            "commands": list(self.commands),
        }


def _default_yaml_safe_load(text: str) -> Any:
    try:
        import yaml
    except ImportError as error:  # pragma: no cover - exercised on purpose below
        raise YamlUnavailableError("mcp_yaml_module_missing") from error
    return yaml.safe_load(text)


def _reject(config_path: str | None, errors: list[str]) -> McpLoadPlan:
    return McpLoadPlan(enabled=False, config_path=config_path, errors=tuple(errors))


def _parse_allowlist(raw: str) -> tuple[frozenset[str] | None, str | None]:
    """Return (allowlist, error_code). Missing/invalid always yields an error."""
    if not raw.strip():
        return None, "mcp_allowlist_missing"
    try:
        value = json.loads(raw)
    except (ValueError, TypeError):
        return None, "mcp_allowlist_invalid"
    if not isinstance(value, list):
        return None, "mcp_allowlist_invalid"
    if not value:
        return None, "mcp_allowlist_empty"
    allowed: set[str] = set()
    for item in value:
        if not isinstance(item, str) or not item.strip() or "\x00" in item:
            return None, "mcp_allowlist_invalid"
        allowed.add(item.strip())
    return frozenset(allowed), None


def load_plan(
    env: Mapping[str, str] | None = None,
    *,
    yaml_safe_load: Callable[[str], Any] | None = None,
) -> McpLoadPlan:
    """Validate the operator MCP document without side effects.

    Unset ``BIOGENIUS_A1_MCP_CONFIG`` is the normal "MCP off" state: it returns
    ``enabled=False`` with no errors and the caller must not call ``add_mcp``.
    Any other failure returns ``enabled=False`` plus stable error codes; the
    kernel keeps serving turns (fail-closed for MCP, not fatal for the turn).
    """
    source = env if env is not None else os.environ
    raw_path = (source.get(CONFIG_ENV) or "").strip()
    if not raw_path:
        return McpLoadPlan(enabled=False, config_path=None)
    config_path = raw_path
    path = Path(raw_path)
    if not path.is_file():
        return _reject(config_path, ["mcp_config_not_found"])
    try:
        if path.stat().st_size > MAX_CONFIG_BYTES:
            return _reject(config_path, ["mcp_config_too_large"])
        text = path.read_text(encoding="utf-8")
    except OSError:
        return _reject(config_path, ["mcp_config_unreadable"])

    loader = yaml_safe_load or _default_yaml_safe_load
    try:
        document = loader(text)
    except YamlUnavailableError:
        return _reject(config_path, ["mcp_yaml_module_missing"])
    except Exception:  # noqa: BLE001 - any parser refusal rejects the document
        return _reject(config_path, ["mcp_config_yaml_invalid"])

    if not isinstance(document, Mapping):
        return _reject(config_path, ["mcp_config_root_invalid"])
    servers = document.get("mcp_servers")
    if not isinstance(servers, Mapping) or not servers:
        return _reject(config_path, ["mcp_servers_missing"])
    if len(servers) > MAX_SERVERS:
        return _reject(config_path, ["mcp_servers_too_many"])

    allowed, allowlist_error = _parse_allowlist(source.get(ALLOWLIST_ENV) or "")
    if allowlist_error is not None:
        return _reject(config_path, [allowlist_error])

    errors: list[str] = []
    enabled_servers: list[str] = []
    commands: set[str] = set()
    for name, meta in servers.items():
        if not isinstance(name, str) or not _NAME_RE.fullmatch(name):
            errors.append("mcp_server_name_invalid")
            continue
        if not isinstance(meta, Mapping):
            errors.append(f"mcp_server_invalid:{name}")
            continue
        enabled = meta.get("enabled", True)
        if not isinstance(enabled, bool):
            errors.append(f"mcp_server_enabled_invalid:{name}")
            continue
        command = meta.get("command")
        if (
            not isinstance(command, list)
            or not command
            or len(command) > MAX_COMMAND_ITEMS
            or not all(isinstance(item, str) and item.strip() and "\x00" not in item for item in command)
        ):
            errors.append(f"mcp_server_command_invalid:{name}")
            continue
        env_vars = meta.get("env")
        if env_vars is not None and (
            not isinstance(env_vars, Mapping)
            or not all(
                isinstance(key, str) and key and isinstance(value, str) and "\x00" not in key + value
                for key, value in env_vars.items()
            )
        ):
            errors.append(f"mcp_server_env_invalid:{name}")
            continue
        tools = meta.get("tools")
        if tools is not None and not isinstance(tools, list):
            errors.append(f"mcp_server_tools_invalid:{name}")
            continue
        executable = command[0]
        # Every declared command is gated, including disabled entries: enabling
        # one later must not be able to bypass the allowlist.
        if executable not in allowed:
            errors.append(f"mcp_server_command_not_allowed:{name}")
            continue
        if enabled:
            enabled_servers.append(name)
            commands.add(executable)

    if errors:
        return _reject(config_path, errors)
    if not enabled_servers:
        return _reject(config_path, ["mcp_server_none_enabled"])
    return McpLoadPlan(
        enabled=True,
        config_path=config_path,
        errors=(),
        server_names=tuple(enabled_servers),
        commands=tuple(sorted(commands)),
    )
