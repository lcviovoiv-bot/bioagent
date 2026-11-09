r"""Tests for the operator-only MCP stdio gate (WP7-c step 2).

Run like the other worker python tests (no third-party dependency required):

    py -B -S services/biomni-worker/test_mcp_config.py

The gate validates an upstream-shaped ``mcp_servers`` YAML document before the
kernel calls upstream ``A1.add_mcp()``. PyYAML is only needed for the real
parser tests at the bottom (skipped when the interpreter has no yaml module);
the schema/allowlist tests inject a parser so the gate logic is covered
everywhere. The adapter application tests use a fake agent, so they do not
import the upstream biomni runtime either.
"""
from __future__ import annotations

import inspect
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import a1_kernel_adapter as adapter
import a1_kernel_contract as contract
import mcp_config

try:  # pragma: no cover - environment dependent
    import yaml  # noqa: F401

    YAML_AVAILABLE = True
except ImportError:  # pragma: no cover - environment dependent
    YAML_AVAILABLE = False


ALLOWLIST = json.dumps(["python", "/opt/biogenius/a1-kernel/venv/bin/python"])


def _json_loader(text: str):
    """A deterministic stand-in for yaml.safe_load when PyYAML is absent.

    JSON documents are valid YAML, so the same fixture bytes can be parsed by
    the real loader in the skipUnless tests below.
    """
    return json.loads(text)


class GateFixture(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)

    def write_config(self, payload, name: str = "mcp_servers.yaml") -> str:
        path = self.root / name
        if not isinstance(payload, str):
            payload = json.dumps(payload)
        path.write_text(payload, encoding="utf-8")
        return str(path)

    def env(self, config_path: str | None = None, allowlist: str | None = ALLOWLIST):
        env = {}
        if config_path is not None:
            env[mcp_config.CONFIG_ENV] = config_path
        if allowlist is not None:
            env[mcp_config.ALLOWLIST_ENV] = allowlist
        return env

    def valid_payload(self):
        return {
            "mcp_servers": {
                "local_pubmed": {"command": ["python", "-m", "biomni.example"], "enabled": True},
                "disabled_helper": {"command": ["python", "-m", "helper"], "enabled": False},
            }
        }


class McpConfigGateTest(GateFixture):
    def test_unset_env_means_mcp_off(self):
        plan = mcp_config.load_plan({})
        self.assertFalse(plan.enabled)
        self.assertIsNone(plan.config_path)
        self.assertEqual(plan.errors, ())
        self.assertEqual(plan.to_dict()["errors"], [])

    def test_unset_config_ignores_invalid_allowlist(self):
        plan = mcp_config.load_plan({mcp_config.ALLOWLIST_ENV: "{not json"})
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ())

    def test_missing_config_file(self):
        plan = mcp_config.load_plan(
            self.env(config_path=str(self.root / "nope.yaml")),
            yaml_safe_load=_json_loader,
        )
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("mcp_config_not_found",))

    def test_invalid_yaml_rejected(self):
        path = self.write_config("mcp_servers: [oops")
        plan = mcp_config.load_plan(
            self.env(config_path=path),
            yaml_safe_load=lambda _text: (_ for _ in ()).throw(ValueError("bad yaml")),
        )
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("mcp_config_yaml_invalid",))

    def test_missing_yaml_module_rejected(self):
        path = self.write_config(self.valid_payload())
        plan = mcp_config.load_plan(
            self.env(config_path=path),
            yaml_safe_load=lambda _text: (_ for _ in ()).throw(mcp_config.YamlUnavailableError("x")),
        )
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("mcp_yaml_module_missing",))

    def test_root_not_mapping_rejected(self):
        path = self.write_config(["not", "a", "map"])
        plan = mcp_config.load_plan(self.env(config_path=path), yaml_safe_load=_json_loader)
        self.assertEqual(plan.errors, ("mcp_config_root_invalid",))

    def test_servers_key_missing_rejected(self):
        path = self.write_config({"servers": []})
        plan = mcp_config.load_plan(self.env(config_path=path), yaml_safe_load=_json_loader)
        self.assertEqual(plan.errors, ("mcp_servers_missing",))

    def test_valid_document_is_enabled(self):
        path = self.write_config(self.valid_payload())
        plan = mcp_config.load_plan(self.env(config_path=path), yaml_safe_load=_json_loader)
        self.assertTrue(plan.enabled, plan.errors)
        self.assertEqual(plan.config_path, path)
        self.assertEqual(plan.errors, ())
        self.assertEqual(plan.server_names, ("local_pubmed",))
        self.assertEqual(plan.commands, ("python",))

    def test_allowlist_missing_rejected(self):
        path = self.write_config(self.valid_payload())
        plan = mcp_config.load_plan(self.env(config_path=path, allowlist=None), yaml_safe_load=_json_loader)
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("mcp_allowlist_missing",))

    def test_allowlist_empty_or_invalid_rejected(self):
        path = self.write_config(self.valid_payload())
        cases = [
            ("[]", "mcp_allowlist_empty"),
            ('["python", 7]', "mcp_allowlist_invalid"),
            ('"python"', "mcp_allowlist_invalid"),
            ("{not json", "mcp_allowlist_invalid"),
            ('["python", ""]', "mcp_allowlist_invalid"),
        ]
        for allowlist, expected in cases:
            with self.subTest(allowlist=allowlist):
                plan = mcp_config.load_plan(
                    self.env(config_path=path, allowlist=allowlist), yaml_safe_load=_json_loader
                )
                self.assertFalse(plan.enabled)
                self.assertEqual(plan.errors, (expected,))

    def test_command_not_in_allowlist_rejects_whole_document(self):
        payload = self.valid_payload()
        payload["mcp_servers"]["local_pubmed"]["command"] = ["docker", "run", "image"]
        path = self.write_config(payload)
        plan = mcp_config.load_plan(
            self.env(config_path=path, allowlist=json.dumps(["python"])), yaml_safe_load=_json_loader
        )
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("mcp_server_command_not_allowed:local_pubmed",))
        # A rejected document must not advertise loadable servers/commands.
        self.assertEqual(plan.server_names, ())
        self.assertEqual(plan.commands, ())

    def test_disabled_server_command_is_still_gated(self):
        # Flipping enabled=true later must not be able to bypass the allowlist.
        payload = self.valid_payload()
        payload["mcp_servers"]["disabled_helper"]["command"] = ["docker", "run", "image"]
        path = self.write_config(payload)
        plan = mcp_config.load_plan(
            self.env(config_path=path, allowlist=json.dumps(["python"])), yaml_safe_load=_json_loader
        )
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("mcp_server_command_not_allowed:disabled_helper",))

    def test_no_enabled_server_rejected(self):
        payload = self.valid_payload()
        payload["mcp_servers"]["local_pubmed"]["enabled"] = False
        path = self.write_config(payload)
        plan = mcp_config.load_plan(self.env(config_path=path), yaml_safe_load=_json_loader)
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("mcp_server_none_enabled",))

    def test_structural_errors(self):
        cases = [
            ({"command": "python"}, "mcp_server_command_invalid:bad"),
            ({"command": []}, "mcp_server_command_invalid:bad"),
            ({"command": [1, 2]}, "mcp_server_command_invalid:bad"),
            ({"command": ["python\x00"]}, "mcp_server_command_invalid:bad"),
            ({"command": ["python"], "env": {"K": 1}}, "mcp_server_env_invalid:bad"),
            ({"command": ["python"], "tools": "nope"}, "mcp_server_tools_invalid:bad"),
            ({"command": ["python"], "enabled": "yes"}, "mcp_server_enabled_invalid:bad"),
        ]
        for meta, expected in cases:
            with self.subTest(meta=meta):
                path = self.write_config({"mcp_servers": {"bad": meta}})
                plan = mcp_config.load_plan(self.env(config_path=path), yaml_safe_load=_json_loader)
                self.assertFalse(plan.enabled)
                self.assertIn(expected, plan.errors)

    def test_invalid_server_name(self):
        path = self.write_config({"mcp_servers": {"bad name!": {"command": ["python"]}}})
        plan = mcp_config.load_plan(self.env(config_path=path), yaml_safe_load=_json_loader)
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("mcp_server_name_invalid",))

    def test_too_many_servers_rejected(self):
        payload = {"mcp_servers": {f"s{i}": {"command": ["python"]} for i in range(mcp_config.MAX_SERVERS + 1)}}
        path = self.write_config(payload)
        plan = mcp_config.load_plan(self.env(config_path=path), yaml_safe_load=_json_loader)
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("mcp_servers_too_many",))

    def test_errors_never_echo_command_or_env_values(self):
        payload = {
            "mcp_servers": {
                "leaky": {
                    "command": ["/opt/private/bin/secret-server"],
                    "env": {"API_TOKEN": "super-secret-token"},
                }
            }
        }
        path = self.write_config(payload)
        plan = mcp_config.load_plan(
            self.env(config_path=path, allowlist=json.dumps(["python"])), yaml_safe_load=_json_loader
        )
        text = " ".join(plan.errors)
        self.assertIn("mcp_server_command_not_allowed:leaky", text)
        self.assertNotIn("secret-server", text)
        self.assertNotIn("super-secret-token", text)


class McpAgentApplicationTest(GateFixture):
    class FakeAgent:
        def __init__(self):
            self.tool_registry = object()
            self.calls = []

        def add_mcp(self, config_path=None):
            self.calls.append(config_path)

    def _plan(self):
        path = self.write_config(self.valid_payload())
        plan = mcp_config.load_plan(self.env(config_path=path), yaml_safe_load=_json_loader)
        self.assertTrue(plan.enabled, plan.errors)
        return plan

    def test_off_returns_none_and_does_not_touch_agent(self):
        agent = self.FakeAgent()
        self.assertIsNone(adapter._apply_mcp_to_agent(agent, mcp_config.load_plan({})))
        self.assertEqual(agent.calls, [])

    def test_rejected_plan_is_recorded_without_calling_add_mcp(self):
        payload = self.valid_payload()
        payload["mcp_servers"]["local_pubmed"]["command"] = ["docker", "run"]
        path = self.write_config(payload)
        plan = mcp_config.load_plan(
            self.env(config_path=path, allowlist=json.dumps(["python"])), yaml_safe_load=_json_loader
        )
        agent = self.FakeAgent()
        state = adapter._apply_mcp_to_agent(agent, plan)
        self.assertFalse(state["enabled"])
        self.assertIn("mcp_server_command_not_allowed:local_pubmed", state["errors"])
        self.assertEqual(agent.calls, [])

    def test_enabled_plan_calls_upstream_add_mcp(self):
        plan = self._plan()
        agent = self.FakeAgent()
        state = adapter._apply_mcp_to_agent(agent, plan)
        self.assertTrue(state["loaded"])
        self.assertEqual(agent.calls, [plan.config_path])

    def test_add_mcp_failure_is_recorded_not_raised(self):
        plan = self._plan()

        class FailingAgent:
            def __init__(self):
                self.tool_registry = object()

            def add_mcp(self, config_path=None):
                raise RuntimeError("mcp server handshake failed")

        state = adapter._apply_mcp_to_agent(FailingAgent(), plan)
        self.assertFalse(state["loaded"])
        self.assertIn("mcp server handshake failed", state["error"])

    def test_missing_tool_registry_is_recorded(self):
        plan = self._plan()

        class NoRegistryAgent:
            def add_mcp(self, config_path=None):  # pragma: no cover - must not run
                raise AssertionError("add_mcp must not be called without a registry")

        state = adapter._apply_mcp_to_agent(NoRegistryAgent(), plan)
        self.assertFalse(state["loaded"])
        self.assertEqual(state["error"], "mcp_tool_registry_unavailable")

    def test_turn_result_exposes_mcp_field(self):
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
        self.assertIsNone(result.mcp)
        self.assertIn("mcp", result.to_dict())


class McpWhitelistA3Test(GateFixture):
    """#532 review question moved out of the cancelled A3 (2026-11-10).

    Proves the kernel spawns stdio MCP servers only from an exact server-side
    command allowlist, and loads nothing when the allowlist is empty. The
    command/args/env values exist only in the root-only YAML + env; no turn
    request field can reach them (last test).
    """

    class FakeAgent:
        def __init__(self):
            self.tool_registry = object()
            self.calls = []

        def add_mcp(self, config_path=None):
            self.calls.append(config_path)

    def test_empty_allowlist_loads_no_stdio_server(self):
        path = self.write_config(self.valid_payload())
        plan = mcp_config.load_plan(self.env(config_path=path, allowlist="[]"), yaml_safe_load=_json_loader)
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("mcp_allowlist_empty",))
        self.assertEqual(plan.server_names, ())
        self.assertEqual(plan.commands, ())
        agent = self.FakeAgent()
        state = adapter._apply_mcp_to_agent(agent, plan)
        self.assertFalse(state["enabled"])
        self.assertEqual(agent.calls, [])

    def test_disallowed_executable_prevents_every_server_from_spawning(self):
        payload = self.valid_payload()
        payload["mcp_servers"]["local_pubmed"]["command"] = ["docker", "run", "img"]
        path = self.write_config(payload)
        plan = mcp_config.load_plan(
            self.env(config_path=path, allowlist=json.dumps(["python"])), yaml_safe_load=_json_loader
        )
        self.assertFalse(plan.enabled)
        self.assertIn("mcp_server_command_not_allowed:local_pubmed", plan.errors)
        self.assertEqual(plan.server_names, ())
        self.assertEqual(plan.commands, ())
        agent = self.FakeAgent()
        adapter._apply_mcp_to_agent(agent, plan)
        self.assertEqual(agent.calls, [])

    def test_enabled_plan_commands_are_a_subset_of_the_allowlist(self):
        allowlist = ["python", "/opt/biogenius/a1-kernel/venv/bin/python"]
        path = self.write_config(self.valid_payload())
        plan = mcp_config.load_plan(
            self.env(config_path=path, allowlist=json.dumps(allowlist)), yaml_safe_load=_json_loader
        )
        self.assertTrue(plan.enabled, plan.errors)
        self.assertTrue(set(plan.commands) <= set(allowlist))
        agent = self.FakeAgent()
        state = adapter._apply_mcp_to_agent(agent, plan)
        self.assertTrue(state["loaded"])
        # The kernel only passes the operator file path to upstream add_mcp:
        # command/args/env never cross the HTTP boundary.
        self.assertEqual(agent.calls, [plan.config_path])

    def test_no_turn_request_field_can_reach_the_mcp_document(self):
        request = contract.validate_turn_request(
            {
                "query": "x",
                "mcp": {"servers": {}},
                "mcp_servers": {"x": {"command": ["docker"]}},
                "command": ["python"],
                "args": [],
            }
        )
        for key in ("mcp", "mcp_servers", "command", "args"):
            self.assertNotIn(key, request)
        parameters = inspect.signature(adapter.run_turn).parameters
        for forbidden in ("mcp", "mcp_config", "command", "args"):
            self.assertNotIn(forbidden, parameters)


@unittest.skipUnless(YAML_AVAILABLE, "PyYAML is not installed in this interpreter")
class RealYamlParserTest(GateFixture):  # pragma: no cover - runs where PyYAML exists
    VALID_YAML = """
mcp_servers:
  local_pubmed:
    enabled: true
    command: ["python", "-m", "biomni.example"]
    env:
      TOKEN: "${BIOMNI_EXAMPLE_TOKEN}"
  disabled_helper:
    enabled: false
    command: ["python"]
"""

    def test_real_yaml_document_is_accepted(self):
        path = self.write_config(self.VALID_YAML)
        plan = mcp_config.load_plan(self.env(config_path=path))
        self.assertTrue(plan.enabled, plan.errors)
        self.assertEqual(plan.server_names, ("local_pubmed",))

    def test_real_invalid_yaml_is_rejected(self):
        path = self.write_config("mcp_servers: [oops")
        plan = mcp_config.load_plan(self.env(config_path=path))
        self.assertEqual(plan.errors, ("mcp_config_yaml_invalid",))


if __name__ == "__main__":
    unittest.main()
