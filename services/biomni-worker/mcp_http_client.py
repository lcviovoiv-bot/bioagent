"""Remote HTTP MCP tool registration for the upstream A1 kernel (B6-11).

``mcp_http_config.py`` decides whether the operator's remote HTTP MCP document is
safe; this module connects to the validated servers and registers their tools on
the upstream ``A1`` agent in exactly the shape upstream ``A1.add_mcp()`` uses for
stdio servers (``a1.py:477-579``):

* a per-server module namespace ``mcp_http_servers.<name>`` in ``sys.modules``;
* one synchronous wrapper per discovered tool;
* a tool schema ``{name, description, parameters, required_parameters,
  optional_parameters, module, fn}`` registered through
  ``agent.tool_registry.register_tool(...)`` and mirrored into
  ``agent.module2api`` / ``agent._custom_functions`` / ``agent._custom_tools``;
* ``agent.configure()`` once at the end, so the new tools enter the prompt.

The transport is MCP Streamable HTTP (the server-push transport the hosted
product's remote connectors use). ``mcp`` is imported lazily: the kernel image
already needs it for stdio MCP, but the pure policy tests and deployments with
MCP off must not fail to import this module when the package is absent.

Failure semantics are the same as the stdio gate: HTTP MCP is fail-closed, a turn
is not. A rejected document, a missing ``mcp`` package, a failed handshake or a
registration error is recorded in the returned state (and therefore in the turn
result ``mcpHttp`` field) and the turn keeps running without that server's tools.

Audit: every server attempt produces an entry in ``state["audit"]`` with the
server name, host, tool count and a stable outcome code. Header values and URL
credentials never appear there.
"""
from __future__ import annotations

import asyncio
import sys
import threading
import types
from dataclasses import dataclass, field
from typing import Any, Mapping, Protocol, Sequence

import mcp_http_config

# Outcome codes recorded in the audit trail / state. Stable strings so the TS
# side and the operator docs can match on them.
OUTCOME_LOADED = "loaded"
OUTCOME_SKIPPED = "skipped"
OUTCOME_REJECTED = "rejected"


class HttpMcpTransport(Protocol):
    """The two MCP calls the kernel needs, injectable for tests."""

    def list_tools(self, server: mcp_http_config.McpHttpServerConfig, headers: Mapping[str, str]) -> list[dict[str, Any]]:
        ...

    def call_tool(
        self,
        server: mcp_http_config.McpHttpServerConfig,
        headers: Mapping[str, str],
        tool_name: str,
        arguments: Mapping[str, Any],
    ) -> Any:
        ...


def _run_sync(coro_factory: Any) -> Any:
    """Run one async MCP operation from synchronous kernel code.

    The kernel calls tools from its own thread; a running event loop cannot be
    nested, so in that case the operation runs in a short-lived private thread
    with its own loop (the same problem upstream solves with ``nest_asyncio``,
    without adding that dependency).
    """
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro_factory())

    result: dict[str, Any] = {}

    def runner() -> None:
        try:
            result["value"] = asyncio.run(coro_factory())
        except BaseException as error:  # noqa: BLE001 - re-raised in the caller
            result["error"] = error

    thread = threading.Thread(target=runner, daemon=True, name="mcp-http-call")
    thread.start()
    thread.join()
    if "error" in result:
        raise result["error"]
    return result.get("value")


class StreamableHttpTransport:
    """Default transport: MCP Streamable HTTP via the ``mcp`` client package."""

    def _session(self, server: mcp_http_config.McpHttpServerConfig, headers: Mapping[str, str]):
        from datetime import timedelta

        try:
            from mcp import ClientSession
            from mcp.client.streamable_http import streamablehttp_client
        except ImportError as error:  # pragma: no cover - exercised via the fake
            raise RuntimeError("mcp_http_client_missing") from error

        timeout = timedelta(seconds=server.timeout_seconds)
        return streamablehttp_client(server.url, headers=dict(headers), timeout=timeout), ClientSession

    def list_tools(self, server: mcp_http_config.McpHttpServerConfig, headers: Mapping[str, str]) -> list[dict[str, Any]]:
        context_factory, session_class = self._session(server, headers)

        async def discover() -> list[dict[str, Any]]:
            async with context_factory as streams:
                reader, writer = streams[0], streams[1]
                async with session_class(reader, writer) as session:
                    await session.initialize()
                    result = await session.list_tools()
                    tools = getattr(result, "tools", result) or []
                    discovered: list[dict[str, Any]] = []
                    for tool in tools:
                        name = getattr(tool, "name", None)
                        if not name:
                            continue
                        discovered.append(
                            {
                                "name": str(name),
                                "description": getattr(tool, "description", "") or "",
                                "inputSchema": getattr(tool, "inputSchema", {}) or {},
                            }
                        )
                    return discovered

        return _run_sync(discover)

    def call_tool(
        self,
        server: mcp_http_config.McpHttpServerConfig,
        headers: Mapping[str, str],
        tool_name: str,
        arguments: Mapping[str, Any],
    ) -> Any:
        context_factory, session_class = self._session(server, headers)

        async def call() -> Any:
            async with context_factory as streams:
                reader, writer = streams[0], streams[1]
                async with session_class(reader, writer) as session:
                    await session.initialize()
                    result = await session.call_tool(tool_name, dict(arguments))
                    content = getattr(result, "content", None) or []
                    if not content:
                        raise RuntimeError("mcp_http_empty_result")
                    first = content[0]
                    if hasattr(first, "json"):
                        return first.json()
                    return getattr(first, "text", "")

        return _run_sync(call)


def _tool_schema(tool: Mapping[str, Any], module_name: str, wrapper: Any) -> dict[str, Any] | None:
    """Mirror upstream's auto-discovered tool schema (``a1.py:540-578``)."""
    name = tool.get("name")
    if not isinstance(name, str) or not name:
        return None
    description = tool.get("description") or f"MCP tool: {name}"
    input_schema = tool.get("inputSchema") or {}
    parameters = input_schema.get("properties") or {} if isinstance(input_schema, Mapping) else {}
    required_names = input_schema.get("required") or [] if isinstance(input_schema, Mapping) else []
    required_params: list[dict[str, Any]] = []
    optional_params: list[dict[str, Any]] = []
    for param_name, param_spec in parameters.items():
        spec = param_spec if isinstance(param_spec, Mapping) else {}
        info = {
            "name": param_name,
            "type": str(spec.get("type", "string")),
            "description": spec.get("description", ""),
            "default": spec.get("default", None),
        }
        if param_name in required_names:
            required_params.append(info)
        else:
            optional_params.append(info)
    return {
        "name": name,
        "description": description,
        "parameters": parameters,
        "required_parameters": required_params,
        "optional_parameters": optional_params,
        "module": module_name,
        "fn": wrapper,
    }


def _server_module(name: str) -> types.ModuleType:
    module_name = f"mcp_http_servers.{name}"
    existing = sys.modules.get(module_name)
    if isinstance(existing, types.ModuleType):
        return existing
    module = types.ModuleType(module_name)
    sys.modules[module_name] = module
    return module


def _record_audit(state: dict[str, Any], server: str, host: str, outcome: str, tools: int = 0, error: str = "") -> None:
    entry: dict[str, Any] = {"server": server, "host": host, "outcome": outcome, "tools": tools}
    if error:
        entry["error"] = error
    state.setdefault("audit", []).append(entry)


def apply_http_mcp_to_agent(
    agent: Any,
    plan: mcp_http_config.McpHttpLoadPlan,
    *,
    transport: HttpMcpTransport | None = None,
    env: Mapping[str, str] | None = None,
) -> dict[str, Any] | None:
    """Register the validated remote HTTP MCP tools on ``agent``.

    Returns the ``mcpHttp`` state recorded on the turn, or ``None`` when remote
    HTTP MCP is simply off (``BIOGENIUS_A1_MCP_HTTP_CONFIG`` unset). Never raises:
    HTTP MCP failure must not fail a turn.
    """
    if not plan.enabled and plan.config_path is None and not plan.errors:
        return None
    state = plan.to_dict()
    state["loaded"] = False
    state["tools"] = []
    state["audit"] = []
    if not plan.enabled:
        return state

    if not hasattr(agent, "tool_registry"):
        state["error"] = "mcp_http_tool_registry_unavailable"
        for server in plan.servers:
            _record_audit(state, server.name, server.host, OUTCOME_SKIPPED, error="mcp_http_tool_registry_unavailable")
        return state

    active = transport or StreamableHttpTransport()
    loaded_servers = 0
    registered_tools: list[str] = []
    errors: list[str] = []
    server_states: list[dict[str, Any]] = []

    for server in plan.servers:
        headers = plan.resolve_headers(server, env)
        try:
            discovered = active.list_tools(server, headers)
        except Exception as error:  # noqa: BLE001 - one server must not abort the turn
            code = f"mcp_http_discovery_failed:{server.name}:{type(error).__name__}"
            errors.append(code)
            _record_audit(state, server.name, server.host, OUTCOME_SKIPPED, error=code)
            server_states.append({**server.public_dict(), "loadedTools": 0, "outcome": OUTCOME_SKIPPED})
            continue

        module = _server_module(server.name)
        module_name = module.__name__
        count = 0
        for tool in discovered or []:
            tool_name = tool.get("name") if isinstance(tool, Mapping) else None
            if not isinstance(tool_name, str) or not tool_name:
                continue
            wrapper = _make_wrapper(active, server, headers, tool_name)
            schema = _tool_schema(tool, module_name, wrapper)
            if schema is None:
                continue
            try:
                agent.tool_registry.register_tool(schema)
                api_map = getattr(agent, "module2api", None)
                if isinstance(api_map, dict):
                    api_map.setdefault(module_name, []).append(schema)
                custom_functions = getattr(agent, "_custom_functions", None)
                if isinstance(custom_functions, dict):
                    custom_functions[tool_name] = wrapper
                custom_tools = getattr(agent, "_custom_tools", None)
                if isinstance(custom_tools, dict):
                    custom_tools[tool_name] = {
                        "name": tool_name,
                        "description": schema["description"],
                        "module": module_name,
                    }
                setattr(module, tool_name, wrapper)
            except Exception as error:  # noqa: BLE001 - record, keep other tools
                code = f"mcp_http_tool_register_failed:{server.name}:{tool_name}:{type(error).__name__}"
                errors.append(code)
                continue
            count += 1
            registered_tools.append(tool_name)

        loaded_servers += 1
        _record_audit(state, server.name, server.host, OUTCOME_LOADED, tools=count)
        server_states.append({**server.public_dict(), "loadedTools": count, "outcome": OUTCOME_LOADED})

    if loaded_servers and callable(getattr(agent, "configure", None)):
        try:
            agent.configure()
        except Exception as error:  # noqa: BLE001 - configuration failure is recorded
            errors.append(f"mcp_http_configure_failed:{type(error).__name__}")

    state["servers"] = server_states
    state["tools"] = sorted(set(registered_tools))
    state["loaded"] = loaded_servers > 0
    state["errors"] = errors
    return state


def _make_wrapper(
    transport: HttpMcpTransport,
    server: mcp_http_config.McpHttpServerConfig,
    headers: Mapping[str, str],
    tool_name: str,
) -> Any:
    """Synchronous tool wrapper; mirrors upstream ``make_mcp_wrapper`` (a1.py:432)."""

    def sync_tool_wrapper(**kwargs: Any) -> Any:
        try:
            return transport.call_tool(server, headers, tool_name, kwargs)
        except Exception as error:  # noqa: BLE001 - surface a stable tool error
            raise RuntimeError(f"MCP tool execution failed for '{tool_name}': {error}") from error

    sync_tool_wrapper.__name__ = tool_name
    sync_tool_wrapper.__doc__ = f"MCP tool: {tool_name} ({server.name})"
    return sync_tool_wrapper


__all__ = [
    "HttpMcpTransport",
    "StreamableHttpTransport",
    "apply_http_mcp_to_agent",
    "OUTCOME_LOADED",
    "OUTCOME_SKIPPED",
    "OUTCOME_REJECTED",
]
