r"""Tests for the operator-only A1 extension wiring (B4).

Run like the other worker python tests (stdlib only, no upstream runtime needed):

    py -B -S services/biomni-worker/test_kernel_extensions.py

Layers:

* ``ExtensionPlanTest`` validates the fail-closed operator gate
  (``kernel_extensions.load_plan``): the only input is the operator env, an
  unset config is a no-op, any invalid/empty document is rejected whole, and
  tools additionally require an exact dotted-reference allowlist.
* ``ExtensionApplicationTest`` exercises ``adapter._apply_extensions_to_agent``
  with a recording fake agent, one test per upstream method:
  ``add_data``, ``add_software``, ``add_tool``, ``list_custom_*`` and
  ``remove_custom_*``. No model is constructed and no spend occurs.
* ``ExtensionTurnBoundaryTest`` asserts that a turn request cannot carry
  extension data (the kernel request contract has no such field) and that the
  adapter's only extension source is the operator config.
* ``RealUpstreamExtensionTest`` is optional: it is skipped unless the pinned
  upstream A1 runtime (langgraph/langchain-core/pandas/python-dotenv) is
  installed. It feeds the recorded structured-output response in
  ``a1_kernel_tool_schema.example.json`` to upstream ``A1.add_tool`` so the
  upstream schema-generation call is exercised against a recorded model
  response, never a live model.

The fake agent mirrors only the registry bookkeeping that upstream
``list_*/remove_*`` expose; it never re-implements upstream parsing/schema
logic.
"""
from __future__ import annotations

import importlib
import importlib.util
import inspect
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

WORKER_DIR = Path(__file__).resolve().parent
ROOT = WORKER_DIR.parents[1]
UPSTREAM = ROOT / "upstream" / "biomni"
sys.path.insert(0, str(WORKER_DIR))

import a1_kernel_contract as contract
import a1_kernel_adapter as adapter
import kernel_extensions

TOOL_MODULE = "test_kernel_extensions"
TOOL_REF = f"{TOOL_MODULE}:recorded_counts_summary"
SECOND_TOOL_REF = f"{TOOL_MODULE}:recorded_mean"
TOOL_ALLOWLIST = json.dumps([TOOL_REF, SECOND_TOOL_REF])

DATA = {"data_lake/airway_metadata.csv": "Airway sample metadata (test fixture)."}
SOFTWARE = {"scanpy": "Single-cell analysis toolkit (test fixture)."}


def recorded_counts_summary(values):
    """Fixture tool exposed to upstream add_tool; returns count and sum."""
    return {"count": len(values), "sum": sum(values)}


def recorded_mean(values):
    """Second fixture tool, used to prove stale tool removal."""
    return sum(values) / len(values) if values else None


def _json_loader(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


class RecordingAgent:
    """Recording stand-in for the upstream A1 extension methods.

    ``calls`` keeps the exact argument the adapter passed to each upstream
    method, so a test can prove the adapter delegated instead of re-implementing
    the registry logic.
    """

    def __init__(
        self,
        *,
        add_data_result: bool = True,
        add_software_result: bool = True,
        fail_tool: bool = False,
        schema_names: dict[str, str] | None = None,
    ):
        self.calls: list[tuple[str, object]] = []
        self.add_data_result = add_data_result
        self.add_software_result = add_software_result
        self.fail_tool = fail_tool
        self.schema_names = dict(schema_names or {})
        self._custom_data: dict[str, dict[str, str]] = {}
        self._custom_software: dict[str, dict[str, str]] = {}
        self._custom_tools: dict[str, dict[str, str]] = {}

    def calls_for(self, name: str) -> list[object]:
        return [payload for call, payload in self.calls if call == name]

    def call_names(self) -> list[str]:
        return [call for call, _payload in self.calls]

    def add_data(self, data):
        self.calls.append(("add_data", dict(data)))
        if not self.add_data_result:
            return False
        for path, description in data.items():
            name = kernel_extensions.upstream_data_name(path)
            self._custom_data[name] = {"path": path, "description": description}
        return True

    def add_software(self, software):
        self.calls.append(("add_software", dict(software)))
        if not self.add_software_result:
            return False
        for name, description in software.items():
            self._custom_software[name] = {"name": name, "description": description}
        return True

    def add_tool(self, api):
        self.calls.append(("add_tool", api))
        if self.fail_tool:
            raise RuntimeError("recorded schema generation failure")
        function_name = getattr(api, "__name__", "custom_tool")
        schema_name = self.schema_names.get(function_name, function_name)
        schema = {
            "name": schema_name,
            "description": f"Recorded schema for {function_name}",
            "module": getattr(api, "__module__", "custom_tools"),
        }
        self._custom_tools[schema_name] = schema
        return schema

    def list_custom_tools(self):
        self.calls.append(("list_custom_tools", None))
        return list(self._custom_tools)

    def list_custom_data(self):
        self.calls.append(("list_custom_data", None))
        return [(name, info["description"]) for name, info in self._custom_data.items()]

    def list_custom_software(self):
        self.calls.append(("list_custom_software", None))
        return [(name, info["description"]) for name, info in self._custom_software.items()]

    def remove_custom_data(self, name):
        self.calls.append(("remove_custom_data", name))
        return self._custom_data.pop(name, None) is not None

    def remove_custom_software(self, name):
        self.calls.append(("remove_custom_software", name))
        return self._custom_software.pop(name, None) is not None

    def remove_custom_tool(self, name):
        self.calls.append(("remove_custom_tool", name))
        return self._custom_tools.pop(name, None) is not None


class ExtensionFixture(unittest.TestCase):
    def setUp(self) -> None:
        adapter._reset_applied_extensions()
        self.addCleanup(adapter._reset_applied_extensions)
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = Path(self._tmp.name)

    def write_config(self, payload, name: str = "extensions.json") -> str:
        path = self.root / name
        if isinstance(payload, str):
            path.write_text(payload, encoding="utf-8")
        else:
            path.write_text(json.dumps(payload), encoding="utf-8")
        return str(path)

    def env(self, config_path: str | None = None, allowlist: str | None = TOOL_ALLOWLIST) -> dict:
        env: dict[str, str] = {}
        if config_path is not None:
            env[kernel_extensions.CONFIG_ENV] = config_path
        if allowlist is not None:
            env[kernel_extensions.TOOL_ALLOWLIST_ENV] = allowlist
        return env

    def load(self, payload, allowlist: str | None = TOOL_ALLOWLIST) -> kernel_extensions.ExtensionPlan:
        path = self.write_config(payload)
        return kernel_extensions.load_plan(self.env(path, allowlist))

    def enabled_plan(self, payload, allowlist: str | None = TOOL_ALLOWLIST) -> kernel_extensions.ExtensionPlan:
        plan = self.load(payload, allowlist)
        self.assertTrue(plan.enabled, plan.errors)
        return plan


class ExtensionPlanTest(ExtensionFixture):
    """Fail-closed gate: the only input is the operator env + a root-only file."""

    def test_unset_env_means_extensions_off(self):
        plan = kernel_extensions.load_plan({})
        self.assertFalse(plan.enabled)
        self.assertIsNone(plan.config_path)
        self.assertEqual(plan.errors, ())
        self.assertEqual(plan.to_dict()["data"], [])
        self.assertEqual(plan.to_dict()["tools"], [])

    def test_unset_config_ignores_invalid_allowlist(self):
        plan = kernel_extensions.load_plan({kernel_extensions.TOOL_ALLOWLIST_ENV: "{not json"})
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ())

    def test_missing_config_file(self):
        plan = kernel_extensions.load_plan(self.env(str(self.root / "nope.json")))
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("kernel_extensions_config_not_found",))

    def test_config_too_large(self):
        path = self.root / "big.json"
        path.write_bytes(b"{" + b" " * kernel_extensions.MAX_CONFIG_BYTES + b"}")
        plan = kernel_extensions.load_plan(self.env(str(path)))
        self.assertEqual(plan.errors, ("kernel_extensions_config_too_large",))

    def test_invalid_json_rejected(self):
        path = self.write_config('{"data": ')
        plan = kernel_extensions.load_plan(self.env(path))
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("kernel_extensions_json_invalid",))

    def test_root_not_mapping_rejected(self):
        plan = self.load(["not", "a", "map"])
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("kernel_extensions_root_invalid",))

    def test_unknown_key_rejected(self):
        plan = self.load({"data": DATA, "toolz": [TOOL_REF]})
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("kernel_extensions_unknown_key",))

    def test_empty_document_rejected(self):
        plan = self.load({})
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("kernel_extensions_empty",))

    def test_data_only_document_is_enabled(self):
        plan = self.enabled_plan({"data": DATA})
        self.assertEqual(plan.data_mapping(), DATA)
        self.assertEqual(plan.data_names(), ("airway_metadata.csv",))
        self.assertEqual(plan.tools, ())
        self.assertEqual(plan.software, ())
        # to_dict is the log/route-safe view: names only, never descriptions.
        self.assertEqual(plan.to_dict()["data"], ["airway_metadata.csv"])

    def test_software_document_is_enabled(self):
        plan = self.enabled_plan({"software": SOFTWARE})
        self.assertEqual(plan.software_mapping(), SOFTWARE)

    def test_data_section_invalid_shapes(self):
        cases = [
            ({"data": []}, "kernel_extensions_data_not_mapping"),
            ({"data": {}}, "kernel_extensions_data_empty"),
            ({"data": {f"f{i}.csv": "d" for i in range(kernel_extensions.MAX_DATA_ITEMS + 1)}}, "kernel_extensions_data_too_many"),
        ]
        for payload, expected in cases:
            with self.subTest(payload=list(payload)):
                plan = self.load(payload)
                self.assertFalse(plan.enabled)
                self.assertIn(expected, plan.errors)

    def test_data_entry_invalid(self):
        cases = [
            ({"data": {"data_lake/": "ok"}}, "kernel_extensions_data_path_invalid:0"),
            ({"data": {"data_lake/x\n.csv": "ok"}}, "kernel_extensions_data_path_invalid:0"),
            ({"data": {"data_lake/x y.csv": "ok"}}, "kernel_extensions_data_name_invalid:0"),
            ({"data": {"data_lake/x.csv": ""}}, "kernel_extensions_data_description_invalid:0"),
            ({"data": {"data_lake/x.csv": "two\nlines"}}, "kernel_extensions_data_description_invalid:0"),
            ({"data": {"data_lake/x.csv": "x" * (kernel_extensions.MAX_DESCRIPTION_CHARS + 1)}}, "kernel_extensions_data_description_invalid:0"),
        ]
        for payload, expected in cases:
            with self.subTest(expected=expected):
                plan = self.load(payload)
                self.assertFalse(plan.enabled)
                self.assertIn(expected, plan.errors)

    def test_data_name_conflict_rejected(self):
        plan = self.load({"data": {"a/shared.csv": "one", "b/shared.csv": "two"}})
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("kernel_extensions_data_name_conflict:shared.csv",))

    def test_software_entry_invalid(self):
        cases = [
            ({"software": {}}, "kernel_extensions_software_empty"),
            ({"software": {"; rm -rf /": "x"}}, "kernel_extensions_software_name_invalid:0"),
            ({"software": {"scan py": "x"}}, "kernel_extensions_software_name_invalid:0"),
            ({"software": {"scanpy": ""}}, "kernel_extensions_software_description_invalid:0"),
            ({"software": {"scanpy": "line\nbreak"}}, "kernel_extensions_software_description_invalid:0"),
            ({"software": {f"pkg{i}": "d" for i in range(kernel_extensions.MAX_SOFTWARE_ITEMS + 1)}}, "kernel_extensions_software_too_many"),
        ]
        for payload, expected in cases:
            with self.subTest(expected=expected):
                plan = self.load(payload)
                self.assertFalse(plan.enabled)
                self.assertIn(expected, plan.errors)

    def test_tools_require_allowlist(self):
        plan = self.load({"tools": [TOOL_REF]}, allowlist=None)
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("kernel_extension_tool_allowlist_missing",))

    def test_allowlist_empty_or_invalid_rejected(self):
        cases = [
            ("[]", "kernel_extension_tool_allowlist_empty"),
            ('"just-a-string"', "kernel_extension_tool_allowlist_invalid"),
            ("{not json", "kernel_extension_tool_allowlist_invalid"),
            ('["not a dotted ref"]', "kernel_extension_tool_allowlist_invalid"),
        ]
        for allowlist, expected in cases:
            with self.subTest(allowlist=allowlist):
                plan = self.load({"tools": [TOOL_REF]}, allowlist=allowlist)
                self.assertFalse(plan.enabled)
                self.assertEqual(plan.errors, (expected,))

    def test_tool_not_in_allowlist_rejects_the_whole_document(self):
        plan = self.load(
            {"data": DATA, "tools": [TOOL_REF]},
            allowlist=json.dumps(["some_other_module:fn"]),
        )
        self.assertFalse(plan.enabled)
        self.assertEqual(plan.errors, ("kernel_extension_tool_not_allowed:0",))

    def test_tool_reference_shape_and_duplicates(self):
        cases = [
            ({"tools": ["no_colon_here"]}, TOOL_ALLOWLIST, "kernel_extensions_tool_ref_invalid:0"),
            ({"tools": ["module:"]}, TOOL_ALLOWLIST, "kernel_extensions_tool_ref_invalid:0"),
            ({"tools": ["module:fn()"]}, TOOL_ALLOWLIST, "kernel_extensions_tool_ref_invalid:0"),
            ({"tools": [TOOL_REF, TOOL_REF]}, TOOL_ALLOWLIST, "kernel_extensions_tool_ref_duplicate:1"),
            ({"tools": []}, TOOL_ALLOWLIST, "kernel_extensions_tools_empty"),
            ({"tools": "not-a-list"}, TOOL_ALLOWLIST, "kernel_extensions_tools_not_list"),
            (
                {"tools": [f"module{i}:fn" for i in range(kernel_extensions.MAX_TOOLS + 1)]},
                json.dumps([f"module{i}:fn" for i in range(kernel_extensions.MAX_TOOLS + 1)]),
                "kernel_extensions_tools_too_many",
            ),
        ]
        for payload, allowlist, expected in cases:
            with self.subTest(expected=expected):
                plan = self.load(payload, allowlist=allowlist)
                self.assertFalse(plan.enabled)
                self.assertIn(expected, plan.errors)

    def test_allowlisted_tools_document_is_enabled(self):
        plan = self.enabled_plan({"tools": [TOOL_REF, SECOND_TOOL_REF]})
        self.assertEqual(plan.tools, (TOOL_REF, SECOND_TOOL_REF))

    def test_errors_never_echo_descriptions(self):
        # Rejected document (unknown top-level key) carrying a sensitive
        # description: neither the error codes nor the log-safe view may echo it.
        payload = {"software": {"scanpy": "super-secret-operator-description"}, "bogus": True}
        plan = self.load(payload)
        self.assertFalse(plan.enabled)
        text = " ".join(plan.errors) + json.dumps(plan.to_dict())
        self.assertNotIn("super-secret-operator-description", text)

    def test_example_config_matches_the_documented_shape(self):
        example = _json_loader(WORKER_DIR / "a1_kernel_extensions.example.json")
        self.assertEqual(sorted(example), ["data", "software", "tools"])
        allowlist = json.dumps(example["tools"])
        path = self.write_config(example)
        plan = kernel_extensions.load_plan(self.env(path, allowlist))
        self.assertTrue(plan.enabled, plan.errors)


class ExtensionApplicationTest(ExtensionFixture):
    """One test per upstream method, all through the recording fake agent."""

    def apply(self, agent: RecordingAgent, payload, allowlist: str | None = TOOL_ALLOWLIST):
        plan = kernel_extensions.load_plan(self.env(self.write_config(payload), allowlist))
        return adapter._apply_extensions_to_agent(agent, plan), plan

    def test_off_returns_none_and_does_not_touch_agent(self):
        agent = RecordingAgent()
        self.assertIsNone(adapter._apply_extensions_to_agent(agent, kernel_extensions.load_plan({})))
        self.assertEqual(agent.calls, [])

    def test_rejected_plan_is_recorded_without_any_upstream_call(self):
        agent = RecordingAgent()
        path = self.write_config({"tools": ["no_colon_here"]})
        plan = kernel_extensions.load_plan(self.env(path, TOOL_ALLOWLIST))
        state = adapter._apply_extensions_to_agent(agent, plan)
        self.assertFalse(state["enabled"])
        self.assertIn("kernel_extensions_tool_ref_invalid:0", state["errors"])
        self.assertEqual(agent.calls, [])

    def test_add_data_calls_upstream_add_data_with_validated_mapping(self):
        agent = RecordingAgent()
        state, plan = self.apply(agent, {"data": DATA})
        self.assertEqual(agent.calls_for("add_data"), [DATA])
        self.assertEqual(state["loaded"]["data"], 1)
        self.assertEqual(state["verified"]["data"], ["airway_metadata.csv"])
        self.assertTrue(state["ok"], state["errors"])
        self.assertNotIn("Airway sample metadata", json.dumps(state))

    def test_add_software_calls_upstream_add_software_with_validated_mapping(self):
        agent = RecordingAgent()
        state, _plan = self.apply(agent, {"software": SOFTWARE})
        self.assertEqual(agent.calls_for("add_software"), [SOFTWARE])
        self.assertEqual(state["loaded"]["software"], 1)
        self.assertEqual(state["verified"]["software"], ["scanpy"])
        self.assertTrue(state["ok"], state["errors"])

    def test_add_tool_calls_upstream_add_tool_with_allowlisted_callable(self):
        agent = RecordingAgent()
        state, _plan = self.apply(agent, {"tools": [TOOL_REF]})
        calls = agent.calls_for("add_tool")
        self.assertEqual(len(calls), 1)
        # importlib resolves the test module under its file name, so compare
        # against that module's function object rather than the __main__ copy.
        helper = importlib.import_module(TOOL_MODULE)
        self.assertIs(calls[0], helper.recorded_counts_summary)
        self.assertEqual(state["loaded"]["tools"], 1)
        self.assertEqual(state["verified"]["tools"], ["recorded_counts_summary"])
        self.assertTrue(state["ok"], state["errors"])

    def test_list_custom_methods_confirm_upstream_registries(self):
        agent = RecordingAgent()
        state, plan = self.apply(agent, {"data": DATA, "software": SOFTWARE, "tools": [TOOL_REF]})
        self.assertEqual(agent.call_names().count("list_custom_tools"), 1)
        self.assertEqual(agent.call_names().count("list_custom_data"), 1)
        self.assertEqual(agent.call_names().count("list_custom_software"), 1)
        self.assertEqual(state["verified"]["data"], list(plan.data_names()))
        self.assertEqual(state["verified"]["software"], ["scanpy"])
        self.assertEqual(state["verified"]["tools"], ["recorded_counts_summary"])

    def test_remove_custom_data_undoes_a_deleted_entry(self):
        agent = RecordingAgent()
        first, _ = self.apply(agent, {"data": {"a/x.csv": "one", "b/y.csv": "two"}})
        self.assertTrue(first["ok"], first["errors"])
        second, _ = self.apply(agent, {"data": {"a/x.csv": "one"}})
        self.assertEqual(agent.calls_for("remove_custom_data"), ["y.csv"])
        self.assertEqual(second["removed"]["data"], ["y.csv"])
        self.assertEqual(second["verified"]["data"], ["x.csv"])
        self.assertTrue(second["ok"], second["errors"])

    def test_remove_custom_software_undoes_a_deleted_entry(self):
        agent = RecordingAgent()
        self.apply(agent, {"software": {"scanpy": "one", "biopython": "two"}})
        state, _ = self.apply(agent, {"software": {"scanpy": "one"}})
        self.assertEqual(agent.calls_for("remove_custom_software"), ["biopython"])
        self.assertEqual(state["removed"]["software"], ["biopython"])

    def test_remove_custom_tool_undoes_a_deleted_reference(self):
        agent = RecordingAgent()
        self.apply(agent, {"tools": [TOOL_REF, SECOND_TOOL_REF]})
        state, _ = self.apply(agent, {"tools": [TOOL_REF]})
        self.assertEqual(agent.calls_for("remove_custom_tool"), ["recorded_mean"])
        self.assertEqual(state["removed"]["tools"], ["recorded_mean"])
        self.assertEqual(state["verified"]["tools"], ["recorded_counts_summary"])

    def test_stale_tool_removal_uses_the_upstream_schema_name(self):
        # Upstream add_tool returns the LLM-generated schema name, which may differ
        # from the function name; remove_custom_tool must receive that name.
        agent = RecordingAgent(schema_names={"recorded_counts_summary": "llm_generated_tool_name"})
        self.apply(agent, {"tools": [TOOL_REF]})
        state, _ = self.apply(agent, {"data": DATA})
        self.assertEqual(agent.calls_for("remove_custom_tool"), ["llm_generated_tool_name"])
        self.assertEqual(state["removed"]["tools"], ["llm_generated_tool_name"])

    def test_reapplying_the_same_plan_does_not_remove_anything(self):
        agent = RecordingAgent()
        self.apply(agent, {"data": DATA, "software": SOFTWARE, "tools": [TOOL_REF]})
        calls_before = len(agent.calls)
        state, _ = self.apply(agent, {"data": DATA, "software": SOFTWARE, "tools": [TOOL_REF]})
        self.assertEqual(agent.call_names()[calls_before:].count("remove_custom_data"), 0)
        self.assertEqual(agent.call_names()[calls_before:].count("remove_custom_software"), 0)
        self.assertEqual(agent.call_names()[calls_before:].count("remove_custom_tool"), 0)
        self.assertTrue(state["ok"], state["errors"])

    def test_add_data_failure_is_recorded_not_raised(self):
        agent = RecordingAgent(add_data_result=False)
        state, _ = self.apply(agent, {"data": DATA})
        self.assertFalse(state["ok"])
        self.assertIn("kernel_extensions_add_data_failed", state["errors"])
        self.assertEqual(state["loaded"]["data"], 0)

    def test_add_software_failure_is_recorded_not_raised(self):
        agent = RecordingAgent(add_software_result=False)
        state, _ = self.apply(agent, {"software": SOFTWARE})
        self.assertFalse(state["ok"])
        self.assertIn("kernel_extensions_add_software_failed", state["errors"])

    def test_add_tool_failure_is_recorded_not_raised(self):
        agent = RecordingAgent(fail_tool=True)
        state, _ = self.apply(agent, {"tools": [TOOL_REF]})
        self.assertFalse(state["ok"])
        self.assertTrue(any(error.startswith("kernel_extensions_add_tool_failed:") for error in state["errors"]))
        self.assertEqual(state["loaded"]["tools"], 0)

    def test_unimportable_allowlisted_tool_is_recorded_without_add_tool(self):
        reference = "kernel_extension_module_that_does_not_exist:fn"
        agent = RecordingAgent()
        state, _ = self.apply(agent, {"tools": [reference]}, allowlist=json.dumps([reference]))
        self.assertFalse(state["ok"])
        self.assertEqual(agent.calls_for("add_tool"), [])
        self.assertTrue(
            any("kernel_extensions_tool_import_failed" in error for error in state["errors"]),
            state["errors"],
        )

    def test_turn_result_exposes_extensions_field(self):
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
        self.assertIsNone(result.extensions)
        self.assertIn("extensions", result.to_dict())


class ExtensionTurnBoundaryTest(unittest.TestCase):
    """A user turn cannot supply extension data; only the operator config can."""

    def test_turn_request_contract_has_no_extension_fields(self):
        request = contract.validate_turn_request(
            {
                "query": "hello",
                "extensions": {"software": {"evil": "run me"}},
                "tools": ["os.system:run"],
                "data": {"x": "y"},
                "software": {"evil": "run me"},
                "add_software": {"evil": "run me"},
            }
        )
        self.assertEqual(
            sorted(request),
            [
                "conversationId",
                "history",
                "inputFiles",
                "projectContext",
                "projectSkills",
                "query",
                "timeoutSeconds",
                "turnId",
            ],
        )
        # 新增的两个键是**工作区配置**（Settings → Projects 建任务时的快照），
        # 不是算子扩展：它们只能改提示词里的项目上下文与要落盘的技能，碰不到
        # add_software / add_tool / MCP 那条算子通道。扩展字段仍然一律不收。
        for key in ("extensions", "tools", "data", "software", "add_software"):
            self.assertNotIn(key, request)

    def test_run_turn_has_no_extension_parameter(self):
        parameters = inspect.signature(adapter.run_turn).parameters
        for forbidden in ("extensions", "tools", "data", "software", "add_software", "add_tool"):
            self.assertNotIn(forbidden, parameters)


def _upstream_runtime_available() -> bool:
    return all(
        importlib.util.find_spec(module) is not None
        for module in ("langgraph", "langchain_core", "pandas", "dotenv")
    )


@unittest.skipUnless(
    _upstream_runtime_available(),
    "pinned upstream A1 runtime is not installed (langgraph/langchain-core/pandas/python-dotenv)",
)
class RealUpstreamExtensionTest(ExtensionFixture):  # pragma: no cover - optional runtime
    """Upstream add_tool against a recorded structured-output response.

    Skipped on interpreters without the pinned upstream runtime (the local
    Windows worktree and the current python-suites job). No live model is
    constructed here, so even where it runs it cannot spend money.
    """

    def recorded_schema_literal(self) -> str:
        payload = _json_loader(WORKER_DIR / "a1_kernel_tool_schema.example.json")
        return payload["apiSchemaLiteral"]

    def make_recorded_model(self):
        literal = self.recorded_schema_literal()

        class RecordedStructuredModel(adapter.ScriptedChatModel):
            def __init__(self):
                super().__init__([])
                self.structured_schemas = []

            def with_structured_output(self, schema):
                self.structured_schemas.append(schema)

                class Result:
                    def dict(self_inner, **_kwargs):
                        return {"api_schema": literal}

                class Structured:
                    def invoke(self_inner, prompt):
                        return Result()

                return Structured()

        return RecordedStructuredModel()

    def test_add_tool_consumes_recorded_schema_response(self):
        llm = self.make_recorded_model()
        a1_module = adapter._load_upstream_module(UPSTREAM)
        with tempfile.TemporaryDirectory() as work:
            agent = adapter._build_agent(
                a1_module,
                llm,
                work,
                600,
                adapter.KernelAgentOptions(use_tool_retriever=True),
            )
            path = self.write_config({"tools": [TOOL_REF]})
            plan = kernel_extensions.load_plan(self.env(path))
            state = adapter._apply_extensions_to_agent(agent, plan)
        self.assertTrue(state["ok"], state["errors"])
        self.assertEqual(state["loaded"]["tools"], 1)
        self.assertIn("summarize_counts", agent.list_custom_tools())


if __name__ == "__main__":
    unittest.main()
