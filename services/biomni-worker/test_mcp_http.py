r"""Tests for the remote HTTP MCP path (B6-11).

Run like the other worker python tests (no third-party dependency required, no
real network, no paid model calls):

    py -B -S services/biomni-worker/test_mcp_http.py

The policy half (``mcp_http_config``) is pure: it validates an operator-only JSON
document and an exact host allowlist before any connection exists. The client
half (``mcp_http_client``) is exercised with an injected fake transport, so the
``mcp`` package and a live MCP server are not needed here; the real
StreamableHttpTransport is only imported when the kernel actually loads a server.
"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import a1_kernel_adapter as adapter
import mcp_http_client
import mcp_http_config

ALLOWLIST = json.dumps(["mcp.example.com", "internal.example.com:8443"])
TOKEN = "super-secret-token-value"


def _base_payload() -> dict:
    return {
        "mcp_servers": {
            "pubmed": {
                "url": "https://mcp.example.com/mcp",
                "timeout_seconds": 7,
                "headers": {"Authorization": "${MCP_HTTP_TOKEN}"},
            }
        }
    }


class Fixture(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)

    def write_config(self, payload, name: str = "mcp_http.json") -> str:
        path = self.root / name
        if not isinstance(payload, str):
            payload = json.dumps(payload)
        path.write_text(payload, encoding="utf-8")
        return str(path)

    def env(self, *, config_path: str | None = None, allowlist: str | None = ALLOWLIST, token: str | None = TOKEN) -> dict:
        env: dict[str, str] = {}
        if config_path is not None:
            env[mcp_http_config.CONFIG_ENV] = config_path
        if allowlist is not None:
            env[mcp_http_config.ALLOWLIST_ENV] = allowlist
        if token is not None:
            env["MCP_HTTP_TOKEN"] = token
        return env

    def plan(self, payload=None, **kwargs):
        path = self.write_config(payload if payload is not None else _base_payload())
        return mcp_http_config.load_plan(self.env(config_path=path, **kwargs))

    def rejected_codes(self, payload, **kwargs) -> list[str]:
        plan = self.plan(payload, **kwargs)
        self.assertFalse(plan.enabled)
        return list(plan.errors)


class McpHttpPolicyTest(Fixture):
    def test_unset_config_is_off_and_ignores_invalid_allowlist(self):
        plan = mcp_http_config.load_plan(self.env(config_path=None, allowlist="not-json"))
        self.assertFalse(plan.enabled)
        self.assertIsNone(plan.config_path)
        self.assertEqual(plan.errors, ())

    def test_missing_config_file(self):
        plan = mcp_http_config.load_plan(self.env(config_path=str(self.root / "nope.json")))
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("mcp_http_config_not_found",))

    def test_config_too_large(self):
        path = self.root / "big.json"
        path.write_text(json.dumps({"mcp_servers": {"x": {"url": "https://mcp.example.com/mcp"}}}) + " " * (mcp_http_config.MAX_CONFIG_BYTES), encoding="utf-8")
        plan = mcp_http_config.load_plan(self.env(config_path=str(path)))
        self.assertEqual(plan.errors, ("mcp_http_config_too_large",))

    def test_invalid_json_rejected(self):
        path = self.write_config("{not json", name="bad.json")
        self.assertEqual(mcp_http_config.load_plan(self.env(config_path=path)).errors, ("mcp_http_config_json_invalid",))

    def test_root_and_servers_shape(self):
        self.assertEqual(self.rejected_codes([1, 2]), ["mcp_http_config_root_invalid"])
        self.assertEqual(self.rejected_codes({"mcp_servers": {}}), ["mcp_http_servers_missing"])
        self.assertEqual(
            self.rejected_codes({"mcp_servers": {f"s{i}": {"url": "https://mcp.example.com/mcp"} for i in range(9)}}),
            ["mcp_http_servers_too_many"],
        )

    def test_allowlist_missing_empty_or_invalid(self):
        payload = _base_payload()
        self.assertEqual(self.rejected_codes(payload, allowlist=None), ["mcp_http_allowlist_missing"])
        self.assertEqual(self.rejected_codes(payload, allowlist="[]"), ["mcp_http_allowlist_empty"])
        self.assertEqual(self.rejected_codes(payload, allowlist="oops"), ["mcp_http_allowlist_invalid"])
        self.assertEqual(self.rejected_codes(payload, allowlist=json.dumps(["https://mcp.example.com"])), ["mcp_http_allowlist_invalid"])
        self.assertEqual(self.rejected_codes(payload, allowlist=json.dumps([""])), ["mcp_http_allowlist_invalid"])

    def test_http_is_rejected_even_for_loopback(self):
        payload = {"mcp_servers": {"local": {"url": "http://127.0.0.1:9000/mcp"}}}
        self.assertEqual(self.rejected_codes(payload), ["mcp_http_url_not_https:local"])
        # The same shape over https is accepted once its host is allowlisted.
        payload["mcp_servers"]["local"]["url"] = "https://mcp.example.com/mcp"
        self.assertTrue(self.plan(payload).enabled)

    def test_url_with_embedded_credentials_rejected(self):
        payload = {"mcp_servers": {"svc": {"url": "https://user:pass@mcp.example.com/mcp"}}}
        self.assertEqual(self.rejected_codes(payload), ["mcp_http_url_credentials:svc"])

    def test_url_fragment_rejected(self):
        payload = {"mcp_servers": {"svc": {"url": "https://mcp.example.com/mcp#frag"}}}
        self.assertEqual(self.rejected_codes(payload), ["mcp_http_url_fragment:svc"])

    def test_host_not_allowlisted_rejected(self):
        payload = {"mcp_servers": {"svc": {"url": "https://evil.example.net/mcp"}}}
        self.assertEqual(self.rejected_codes(payload), ["mcp_http_host_not_allowed:svc"])

    def test_host_with_allowlisted_port_accepted(self):
        payload = {"mcp_servers": {"svc": {"url": "https://internal.example.com:8443/mcp"}}}
        plan = self.plan(payload)
        self.assertTrue(plan.enabled, plan.errors)
        self.assertEqual(plan.servers[0].host, "internal.example.com")

    def test_allowlist_is_verbatim_not_suffix(self):
        payload = {"mcp_servers": {"svc": {"url": "https://mcp.example.com.evil.net/mcp"}}}
        self.assertEqual(self.rejected_codes(payload), ["mcp_http_host_not_allowed:svc"])

    def test_disabled_entry_is_still_validated(self):
        payload = {"mcp_servers": {"svc": {"url": "http://mcp.example.com/mcp", "enabled": False}}}
        self.assertEqual(self.rejected_codes(payload), ["mcp_http_url_not_https:svc"])

    def test_no_enabled_server_rejected(self):
        payload = {"mcp_servers": {"svc": {"url": "https://mcp.example.com/mcp", "enabled": False}}}
        self.assertEqual(self.rejected_codes(payload), ["mcp_http_server_none_enabled"])

    def test_plaintext_header_value_rejected(self):
        payload = {"mcp_servers": {"svc": {"url": "https://mcp.example.com/mcp", "headers": {"Authorization": "Bearer abc"}}}}
        self.assertEqual(self.rejected_codes(payload), ["mcp_http_header_value_not_env_ref:svc"])

    def test_header_env_missing_rejected(self):
        plan = self.plan(token=None)
        self.assertFalse(plan.enabled)
        self.assertIn("mcp_http_header_env_missing:pubmed", plan.errors)

    def test_forbidden_and_invalid_header_names_rejected(self):
        for header in ("Host", "Content-Length", "bad header"):
            payload = {"mcp_servers": {"svc": {"url": "https://mcp.example.com/mcp", "headers": {header: "${MCP_HTTP_TOKEN}"}}}}
            payload["mcp_servers"]["svc"]["enabled"] = True
            plan = self.plan(payload)
            self.assertFalse(plan.enabled, header)
            self.assertTrue(any(code.startswith("mcp_http_header_name_invalid") for code in plan.errors), plan.errors)

    def test_timeout_bounds_and_default(self):
        for value in (0, 121, "30", 3.5, True):
            payload = {"mcp_servers": {"svc": {"url": "https://mcp.example.com/mcp", "timeout_seconds": value}}}
            self.assertIn("mcp_http_timeout_invalid:svc", self.rejected_codes(payload), value)
        payload = {"mcp_servers": {"svc": {"url": "https://mcp.example.com/mcp"}}}
        plan = self.plan(payload)
        self.assertEqual(plan.servers[0].timeout_seconds, mcp_http_config.DEFAULT_TIMEOUT_SECONDS)

    def test_invalid_server_name(self):
        payload = {"mcp_servers": {"bad name": {"url": "https://mcp.example.com/mcp"}}}
        self.assertIn("mcp_http_server_name_invalid", self.rejected_codes(payload))

    def test_error_codes_never_echo_secrets(self):
        payload = {"mcp_servers": {"svc": {"url": "https://mcp.example.com/mcp", "headers": {"Authorization": "${MCP_HTTP_TOKEN}"}}}}
        path = self.write_config(payload)
        plan = mcp_http_config.load_plan(
            self.env(config_path=path, allowlist=json.dumps(["other.example.com"])),
        )
        serialized = json.dumps(plan.to_dict())
        self.assertNotIn(TOKEN, serialized)
        self.assertNotIn("Authorization", serialized)

    def test_public_projection_has_no_header_values(self):
        plan = self.plan()
        self.assertTrue(plan.enabled, plan.errors)
        payload = plan.to_dict()
        serialized = json.dumps(payload)
        self.assertNotIn(TOKEN, serialized)
        self.assertNotIn("MCP_HTTP_TOKEN", serialized)
        server = payload["servers"][0]
        self.assertEqual(server["host"], "mcp.example.com")
        self.assertEqual(server["headerNames"], ["Authorization"])
        self.assertEqual(server["timeoutSeconds"], 7)
        self.assertEqual(payload["transport"], "streamable-http")

    def test_resolved_headers_use_environment_reference(self):
        plan = self.plan()
        resolved = plan.resolve_headers(plan.servers[0], self.env())
        self.assertEqual(resolved, {"Authorization": TOKEN})
        self.assertEqual(plan.resolve_headers(plan.servers[0], {}), {})


class FakeRegistry:
    def __init__(self) -> None:
        self.tools: list[dict] = []

    def register_tool(self, schema: dict) -> None:
        self.tools.append(schema)


class FakeAgent:
    def __init__(self) -> None:
        self.tool_registry = FakeRegistry()
        self.module2api: dict = {}
        self._custom_functions: dict = {}
        self._custom_tools: dict = {}
        self.configure_calls = 0

    def configure(self) -> None:
        self.configure_calls += 1


TOOLS = [
    {"name": "search_pubmed", "description": "Search PubMed", "inputSchema": {"properties": {"query": {"type": "string"}}, "required": ["query"]}},
    {"name": "fetch_abstract", "description": "Fetch one abstract", "inputSchema": {"properties": {"pmid": {"type": "string"}}}},
]


class FakeTransport:
    def __init__(self, tools=None, fail_servers: tuple[str, ...] = ()) -> None:
        self.tools = TOOLS if tools is None else tools
        self.fail_servers = fail_servers
        self.list_calls: list[tuple[str, dict]] = []
        self.call_calls: list[tuple[str, str, dict, dict]] = []

    def list_tools(self, server, headers):
        self.list_calls.append((server.name, dict(headers)))
        if server.name in self.fail_servers:
            raise RuntimeError("handshake failed")
        return list(self.tools)

    def call_tool(self, server, headers, tool_name, arguments):
        self.call_calls.append((server.name, tool_name, dict(arguments), dict(headers)))
        return {"server": server.name, "tool": tool_name, "arguments": dict(arguments)}


class McpHttpClientTest(Fixture):
    def test_off_returns_none_and_does_not_touch_agent(self):
        agent = FakeAgent()
        self.assertIsNone(mcp_http_client.apply_http_mcp_to_agent(agent, mcp_http_config.load_plan({})))
        self.assertEqual(agent.tool_registry.tools, [])
        self.assertEqual(agent.configure_calls, 0)

    def test_rejected_plan_is_recorded_without_connecting(self):
        plan = self.plan({"mcp_servers": {"svc": {"url": "http://mcp.example.com/mcp"}}})
        agent = FakeAgent()
        transport = FakeTransport()
        state = mcp_http_client.apply_http_mcp_to_agent(agent, plan, transport=transport)
        self.assertFalse(state["enabled"])
        self.assertIn("mcp_http_url_not_https:svc", state["errors"])
        self.assertEqual(transport.list_calls, [])
        self.assertEqual(agent.tool_registry.tools, [])

    def test_enabled_plan_registers_tools_like_upstream(self):
        plan = self.plan()
        agent = FakeAgent()
        transport = FakeTransport()
        state = mcp_http_client.apply_http_mcp_to_agent(agent, plan, transport=transport, env=self.env())
        self.assertTrue(state["loaded"])
        self.assertEqual(transport.list_calls, [("pubmed", {"Authorization": TOKEN})])
        self.assertEqual(sorted(state["tools"]), ["fetch_abstract", "search_pubmed"])
        self.assertEqual(len(agent.tool_registry.tools), 2)
        schema = agent.tool_registry.tools[0]
        self.assertEqual(schema["module"], "mcp_http_servers.pubmed")
        self.assertEqual(schema["required_parameters"][0]["name"], "query")
        self.assertIn("mcp_http_servers.pubmed", agent.module2api)
        self.assertIn("search_pubmed", agent._custom_functions)
        self.assertEqual(agent.configure_calls, 1)
        module = sys.modules["mcp_http_servers.pubmed"]
        self.assertTrue(callable(getattr(module, "search_pubmed")))
        self.assertEqual(state["audit"][0]["outcome"], mcp_http_client.OUTCOME_LOADED)
        self.assertEqual(state["audit"][0]["tools"], 2)

    def test_tool_wrapper_calls_transport_and_returns_result(self):
        plan = self.plan()
        agent = FakeAgent()
        transport = FakeTransport()
        mcp_http_client.apply_http_mcp_to_agent(agent, plan, transport=transport, env=self.env())
        wrapper = agent._custom_functions["search_pubmed"]
        result = wrapper(query="alzheimer")
        self.assertEqual(result, {"server": "pubmed", "tool": "search_pubmed", "arguments": {"query": "alzheimer"}})
        self.assertEqual(transport.call_calls[0][:3], ("pubmed", "search_pubmed", {"query": "alzheimer"}))

    def test_one_failing_server_does_not_block_the_other(self):
        payload = {
            "mcp_servers": {
                "broken": {"url": "https://mcp.example.com/broken"},
                "healthy": {"url": "https://internal.example.com:8443/mcp"},
            }
        }
        plan = self.plan(payload)
        agent = FakeAgent()
        transport = FakeTransport(fail_servers=("broken",))
        state = mcp_http_client.apply_http_mcp_to_agent(agent, plan, transport=transport, env=self.env())
        self.assertTrue(state["loaded"])
        self.assertEqual(len(state["tools"]), 2)
        self.assertTrue(any(code.startswith("mcp_http_discovery_failed:broken") for code in state["errors"]))
        outcomes = {entry["server"]: entry["outcome"] for entry in state["audit"]}
        self.assertEqual(outcomes["broken"], mcp_http_client.OUTCOME_SKIPPED)
        self.assertEqual(outcomes["healthy"], mcp_http_client.OUTCOME_LOADED)

    def test_missing_tool_registry_is_recorded_not_raised(self):
        plan = self.plan()

        class NoRegistry:
            pass

        state = mcp_http_client.apply_http_mcp_to_agent(NoRegistry(), plan, transport=FakeTransport())
        self.assertFalse(state["loaded"])
        self.assertEqual(state["error"], "mcp_http_tool_registry_unavailable")
        self.assertEqual(state["audit"][0]["outcome"], mcp_http_client.OUTCOME_SKIPPED)

    def test_state_never_contains_header_values(self):
        plan = self.plan()
        agent = FakeAgent()
        state = mcp_http_client.apply_http_mcp_to_agent(agent, plan, transport=FakeTransport(), env=self.env())
        serialized = json.dumps(state)
        self.assertNotIn(TOKEN, serialized)
        self.assertNotIn("MCP_HTTP_TOKEN", serialized)

    def test_register_failure_is_recorded_and_other_tools_survive(self):
        plan = self.plan()

        class FlakyRegistry(FakeRegistry):
            def register_tool(self, schema):
                if schema["name"] == "search_pubmed":
                    raise RuntimeError("registry full")
                super().register_tool(schema)

        class FlakyAgent(FakeAgent):
            def __init__(self):
                super().__init__()
                self.tool_registry = FlakyRegistry()

        agent = FlakyAgent()
        state = mcp_http_client.apply_http_mcp_to_agent(agent, plan, transport=FakeTransport(), env=self.env())
        self.assertTrue(state["loaded"])
        self.assertEqual(state["tools"], ["fetch_abstract"])
        self.assertTrue(any(code.startswith("mcp_http_tool_register_failed:pubmed:search_pubmed") for code in state["errors"]))


class AdapterWiringTest(Fixture):
    def test_adapter_exposes_http_mcp_application(self):
        plan = self.plan()
        agent = FakeAgent()
        transport = FakeTransport()
        state = adapter._apply_mcp_http_to_agent(agent, plan, transport=transport)
        self.assertTrue(state["loaded"])
        self.assertEqual(sorted(state["tools"]), ["fetch_abstract", "search_pubmed"])

    def test_turn_result_exposes_mcp_http_field(self):
        result = adapter.KernelTurnResult(
            answer="a",
            events=[],
            executions=[],
            rounds=1,
            graph_nodes=[],
            upstream_module="m",
            system_prompt_chars=0,
            llm_trace=[],
        )
        self.assertIsNone(result.mcp_http)
        self.assertIn("mcpHttp", result.to_dict())

    def test_no_turn_request_field_can_reach_the_http_document(self):
        # The turn contract normalises to exactly these keys; a URL/config supplied
        # in the request body must be dropped, never read by the HTTP MCP path.
        import a1_kernel_contract as contract

        normalized = contract.validate_turn_request(
            {
                "query": "hi",
                "mcpUrl": "https://evil.example.net/mcp",
                "mcpServers": {"x": {"url": "https://evil.example.net/mcp"}},
                "headers": {"Authorization": "${MCP_HTTP_TOKEN}"},
            }
        )
        self.assertEqual(
            set(normalized),
            {"query", "conversationId", "turnId", "history", "timeoutSeconds", "inputFiles"},
        )
        serialized = json.dumps(normalized)
        self.assertNotIn("evil.example.net", serialized)
        for forbidden in ("mcpUrl", "mcpServers", "headers"):
            self.assertNotIn(forbidden, normalized)


if __name__ == "__main__":
    unittest.main()
