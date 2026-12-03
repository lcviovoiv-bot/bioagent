"""Layer A P0 A1-agent backports: #329 (recursion limit), #333 (loop guard), #357 (MCP).

``biomni.agent.a1`` cannot be imported here: it needs langgraph/langchain/pandas and
the worker interpreter has none of them (and CI runs this file with a bare Python).
So, exactly like ``test_database_backports.py``:

* the loop-guard module ``execution_guard.py`` is stdlib-only and is loaded by path
  and exercised for real;
* ``A1.go`` / ``A1.go_stream`` / ``A1._summarize_interrupted_execution`` are extracted
  with ``ast`` and bound to a dummy agent (fake graph stream), so the recursion-limit
  behaviour and the per-call thread handling are executed, not just inspected;
* ``biomni.mcp_client`` cannot be imported without the ``mcp`` package, so
  ``result_to_text`` (the result-normalisation half of #357) is extracted and run;
* the remaining wiring (execute-node guard calls, add_mcp using the manager) is
  asserted on the AST, because running a real LangGraph is out of reach here.

Not covered at runtime (documented in the Layer A report): a real MCP session, the
real LangGraph recursion limit, and ``A1.configure``'s compiled graph.
"""

from __future__ import annotations

import ast
import importlib.util
import types
import unittest
import uuid as uuid_module
from pathlib import Path
from types import SimpleNamespace

REPO = Path(__file__).resolve().parents[2]
A1_SOURCE = REPO / "upstream" / "biomni" / "biomni" / "agent" / "a1.py"
GUARD_SOURCE = REPO / "upstream" / "biomni" / "biomni" / "agent" / "execution_guard.py"
MCP_SOURCE = REPO / "upstream" / "biomni" / "biomni" / "mcp_client.py"


def _lf_bytes(path: Path) -> bytes:
    return path.read_bytes().replace(b"\r\n", b"\n")


def _tree(path: Path) -> ast.Module:
    return ast.parse(_lf_bytes(path).decode("utf-8"), filename=str(path))


def _load_guard_module():
    spec = importlib.util.spec_from_file_location("biomni_execution_guard_under_test", GUARD_SOURCE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _class_node(tree: ast.Module, name: str) -> ast.ClassDef:
    for node in tree.body:
        if isinstance(node, ast.ClassDef) and node.name == name:
            return node
    raise AssertionError(f"a1.py no longer defines class {name}")


def _method_node(tree: ast.Module, class_name: str, name: str) -> ast.FunctionDef:
    for node in _class_node(tree, class_name).body:
        if isinstance(node, ast.FunctionDef) and node.name == name:
            return node
    raise AssertionError(f"{class_name} no longer defines {name}")


def _nested_function(tree: ast.Module, class_name: str, method: str, name: str) -> ast.FunctionDef:
    for node in ast.walk(_method_node(tree, class_name, method)):
        if isinstance(node, ast.FunctionDef) and node.name == name:
            return node
    raise AssertionError(f"{class_name}.{method} no longer defines nested {name}")


def _compile(tree_nodes: list, path: Path, extra: dict) -> dict:
    namespace: dict = {"__file__": str(path), "__name__": "biomni_upstream_under_test"}
    namespace.update(extra)
    exec(compile(ast.Module(body=tree_nodes, type_ignores=[]), str(path), "exec"), namespace)
    return namespace


class _GraphRecursionError(Exception):
    pass


class _Stream:
    """Fake ``app.stream``: yields one AIMessage (normal) or raises (recursion)."""

    def __init__(self, content="done", raises=None, yields=1):
        self.content = content
        self.raises = raises
        self.yields = yields
        self.calls = []

    def __call__(self, inputs, stream_mode="values", config=None):
        self.calls.append({"inputs": inputs, "stream_mode": stream_mode, "config": config})
        if self.raises is not None:
            raise self.raises

        for _ in range(self.yields):
            yield {"messages": [_FakeMessage(self.content)]}

    @property
    def last_config(self):
        return self.calls[-1]["config"]


class _FakeMessage:
    def __init__(self, content):
        self.content = content


def _pretty_print(message, printout=True):
    return f"printed:{message.content}"


def _make_agent(tree: ast.Module, app, recursion_limit=500, checkpointer=None):
    """Bind the real go/go_stream/summary methods onto a dummy agent."""
    namespace = _compile(
        [
            _method_node(tree, "A1", "go"),
            _method_node(tree, "A1", "go_stream"),
            _method_node(tree, "A1", "_summarize_interrupted_execution"),
        ],
        A1_SOURCE,
        {
            "uuid": uuid_module,
            "GraphRecursionError": _GraphRecursionError,
            "HumanMessage": lambda content: _FakeMessage(content),
            "pretty_print": _pretty_print,
        },
    )
    agent = SimpleNamespace(
        app=app,
        log=[],
        critic_count=0,
        user_task=None,
        use_tool_retriever=False,
        recursion_limit=recursion_limit,
        checkpointer=checkpointer,
        _conversation_state=None,
    )
    for name in ("go", "go_stream", "_summarize_interrupted_execution"):
        setattr(agent, name, types.MethodType(namespace[name], agent))
    return agent


class ExecutionGuardUnitTests(unittest.TestCase):
    """#333: the pure failure tracker (stdlib module, imported for real)."""

    def setUp(self) -> None:
        self.guard = _load_guard_module()
        self.code = 'raise RuntimeError("boom")'
        self.error = "Error: boom"

    def test_identical_failure_allowed_once_then_blocked(self):
        state = self.guard.record_execution_result(None, self.code, self.error)
        self.assertEqual(state["count"], 1)
        self.assertFalse(self.guard.should_block_execution(state, self.code))

        state = self.guard.record_execution_result(state, self.code, self.error)
        self.assertEqual(state["count"], 2)
        self.assertTrue(self.guard.should_block_execution(state, self.code))

    def test_success_clears_previous_failure(self):
        state = self.guard.record_execution_result(None, self.code, self.error)
        self.assertIsNone(self.guard.record_execution_result(state, self.code, "completed"))

    def test_changed_code_resets_count(self):
        state = self.guard.record_execution_result(None, self.code, self.error)
        state = self.guard.record_execution_result(state, 'raise RuntimeError("different")', self.error)
        self.assertEqual(state["count"], 1)
        self.assertFalse(self.guard.should_block_execution(state, self.code))

    def test_changed_failure_resets_count(self):
        state = self.guard.record_execution_result(None, self.code, self.error)
        state = self.guard.record_execution_result(state, self.code, "Error: a different failure")
        self.assertEqual(state["count"], 1)

    def test_line_endings_and_trailing_whitespace_are_normalised(self):
        state = self.guard.record_execution_result(None, "line_one()  \r\nline_two()", "Error: boom\r\n")
        state = self.guard.record_execution_result(state, "line_one()\nline_two()  ", "Error: boom\n")
        self.assertEqual(state["count"], 2)
        self.assertTrue(self.guard.should_block_execution(state, "line_one()\nline_two()"))

    def test_non_error_text_is_not_a_failure(self):
        self.assertFalse(self.guard.is_execution_failure("Analysis completed with no error"))
        self.assertIsNone(self.guard.record_execution_result(None, self.code, "Analysis completed with no error"))

    def test_runner_error_formats_are_detected(self):
        for text in ("Error: invalid syntax", "ERROR: Code execution timed out", "Traceback (most recent call last):"):
            with self.subTest(text=text):
                self.assertTrue(self.guard.is_execution_failure(text))

    def test_guidance_asks_the_model_to_change_strategy(self):
        self.assertIn("Do not repeat the same code", self.guard.repeated_failure_guidance(2))
        self.assertIn("Execution skipped", self.guard.blocked_execution_message())
        self.assertIn("different strategy", self.guard.blocked_execution_message())


class RecursionLimitTests(unittest.TestCase):
    """#329: a recursion hit becomes a summary; threads do not accumulate."""

    def setUp(self) -> None:
        self.tree = _tree(A1_SOURCE)

    def test_recursion_error_returns_a_summary(self):
        app = SimpleNamespace(
            stream=_Stream(raises=_GraphRecursionError("Recursion limit of 500 reached")),
            checkpointer=None,
        )
        agent = _make_agent(self.tree, app)
        agent.user_task = "Find trials for breast cancer"

        log, content = agent.go("Find trials for breast cancer")

        self.assertIn("not completed", content)
        self.assertIn("Find trials for breast cancer", content)
        self.assertIn("Steps executed", content)
        self.assertTrue(any("not completed" in line for line in log))

    def test_normal_execution_is_unaffected(self):
        app = SimpleNamespace(stream=_Stream(content="done"), checkpointer=None)
        agent = _make_agent(self.tree, app)

        log, content = agent.go("Simple task")

        self.assertEqual(content, "done")
        self.assertFalse(any("not completed" in line for line in log))

    def test_go_stream_yields_the_summary(self):
        app = SimpleNamespace(stream=_Stream(raises=_GraphRecursionError("boom")), checkpointer=None)
        agent = _make_agent(self.tree, app)

        outputs = list(agent.go_stream("Analyze this dataset"))

        self.assertGreaterEqual(len(outputs), 1)
        self.assertIn("not completed", outputs[-1]["output"])

    def test_each_call_without_thread_id_gets_a_fresh_thread(self):
        app = SimpleNamespace(stream=_Stream(), checkpointer=None)
        agent = _make_agent(self.tree, app)

        agent.go("first")
        first = app.stream.last_config["configurable"]["thread_id"]
        agent.go("second")
        second = app.stream.last_config["configurable"]["thread_id"]

        self.assertNotEqual(first, second)
        self.assertEqual(len(first), 32, "uuid4().hex")

    def test_no_checkpointer_is_attached_by_default(self):
        checkpointer = object()
        app = SimpleNamespace(stream=_Stream(), checkpointer=checkpointer)
        agent = _make_agent(self.tree, app, checkpointer=checkpointer)

        agent.go("task")

        self.assertIsNone(app.checkpointer)

    def test_explicit_thread_id_attaches_the_checkpointer(self):
        checkpointer = object()
        app = SimpleNamespace(stream=_Stream(), checkpointer=None)
        agent = _make_agent(self.tree, app, checkpointer=checkpointer)

        agent.go("first", thread_id="fixed")

        self.assertEqual(app.stream.last_config["configurable"]["thread_id"], "fixed")
        self.assertIs(app.checkpointer, checkpointer)

    def test_recursion_limit_is_configurable(self):
        app = SimpleNamespace(stream=_Stream(), checkpointer=None)
        agent = _make_agent(self.tree, app, recursion_limit=1234)

        agent.go("task")

        self.assertEqual(app.stream.last_config["recursion_limit"], 1234)

    def test_summary_trims_a_long_last_step(self):
        app = SimpleNamespace(stream=_Stream(), checkpointer=None)
        agent = _make_agent(self.tree, app)
        agent.user_task = "long task"
        agent.log = ["x" * 1000]

        summary = agent._summarize_interrupted_execution()

        self.assertIn("...", summary)
        self.assertIn("long task", summary)

    def test_default_recursion_limit_in_init_is_500(self):
        source = ast.get_source_segment(_lf_bytes(A1_SOURCE).decode("utf-8"), _method_node(self.tree, "A1", "__init__"))
        self.assertIn("recursion_limit: int | None = None", source)
        self.assertIn("if recursion_limit is None:", source)
        self.assertIn("recursion_limit = 500", source)
        self.assertIn("self.recursion_limit = recursion_limit", source)


class LoopGuardWiringTests(unittest.TestCase):
    """#333: the execute node consults the guard before running code."""

    def setUp(self) -> None:
        self.tree = _tree(A1_SOURCE)
        self.execute = _nested_function(self.tree, "A1", "configure", "execute")
        self.calls = [
            (node.lineno, node.func.id)
            for node in ast.walk(self.execute)
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
        ]

    def test_guard_runs_before_the_runner(self):
        guard = [line for line, name in self.calls if name == "should_block_execution"]
        runner = [line for line, name in self.calls if name == "run_with_timeout"]
        self.assertTrue(guard, "execute() must call should_block_execution")
        self.assertTrue(runner)
        self.assertLess(min(guard), min(runner), "the block check must come before execution")

    def test_result_is_recorded_and_guidance_is_appended(self):
        names = {name for _, name in self.calls}
        self.assertIn("record_execution_result", names)
        self.assertIn("repeated_failure_guidance", names)

        source = ast.get_source_segment(_lf_bytes(A1_SOURCE).decode("utf-8"), self.execute)
        self.assertIn('state["execution_failure"] = record_execution_result(', source)
        self.assertIn('"count"] >= 2', source)

    def test_blocked_execution_returns_to_generate(self):
        source = ast.get_source_segment(_lf_bytes(A1_SOURCE).decode("utf-8"), self.execute)
        self.assertIn('state["next_step"] = "generate"', source)
        self.assertIn("blocked_execution_message()", source)

    def test_agent_state_and_inputs_carry_execution_failure(self):
        source = _lf_bytes(A1_SOURCE).decode("utf-8")
        self.assertIn("execution_failure: NotRequired[ExecutionFailureState | None]", source)
        self.assertEqual(source.count('"execution_failure": None,'), 3, "go/go_stream/gradio each seed it")


class McpResultNormalisationTests(unittest.TestCase):
    """#357: tool results are normalised to text (extracted, run for real)."""

    def setUp(self) -> None:
        tree = _tree(MCP_SOURCE)
        nodes = [
            node
            for node in tree.body
            if isinstance(node, (ast.FunctionDef, ast.ClassDef))
            and node.name in {"MCPToolError", "_root_cause", "_error_message", "_attr", "result_to_text"}
        ]
        self.ns = _compile(nodes, MCP_SOURCE, {"Any": object, "json": __import__("json")})
        self.result_to_text = self.ns["result_to_text"]
        self.MCPToolError = self.ns["MCPToolError"]

    def test_text_parts_are_joined(self):
        result = SimpleNamespace(content=[SimpleNamespace(text="a"), SimpleNamespace(text="b")], isError=False)
        self.assertEqual(self.result_to_text(result), "a\nb")

    def test_non_text_content_becomes_a_placeholder(self):
        image = SimpleNamespace(type="image", mimeType="image/png")
        self.assertEqual(
            self.result_to_text(SimpleNamespace(content=[image], isError=False)),
            "[image content (image/png) omitted]",
        )

    def test_structured_content_is_json_encoded(self):
        result = SimpleNamespace(content=[], structuredContent={"n": 1}, isError=False)
        self.assertEqual(self.result_to_text(result), '{"n": 1}')

    def test_snake_case_protocol_fields_are_understood(self):
        image = SimpleNamespace(type="image", mime_type="image/jpeg")
        self.assertEqual(
            self.result_to_text(SimpleNamespace(content=[image], is_error=False)),
            "[image content (image/jpeg) omitted]",
        )

    def test_error_results_raise(self):
        result = SimpleNamespace(content=[SimpleNamespace(text="boom")], isError=True)
        with self.assertRaises(self.MCPToolError) as raised:
            self.result_to_text(result)
        self.assertIn("boom", str(raised.exception))

    def test_exception_groups_are_unwrapped(self):
        root = ValueError("inner")
        self.assertIs(self.ns["_root_cause"](ExceptionGroup("outer", [root])), root)
        self.assertEqual(self.ns["_error_message"](ExceptionGroup("outer", [root])), "ValueError: inner")


class McpWiringTests(unittest.TestCase):
    """#357: add_mcp delegates to one long-lived manager session per server."""

    def setUp(self) -> None:
        self.tree = _tree(A1_SOURCE)
        self.add_mcp = _method_node(self.tree, "A1", "add_mcp")
        self.source = ast.get_source_segment(_lf_bytes(A1_SOURCE).decode("utf-8"), self.add_mcp)

    def test_uses_the_shared_manager(self):
        for expected in (
            "from biomni.mcp_client import DEFAULT_TIMEOUT_S, MCPServerConfig, get_manager",
            "manager = get_manager()",
            "manager.register(server_config)",
            "tools_config = manager.list_tools(server_name)",
            "manager.call_tool(server_name, tool_name, kwargs)",
        ):
            with self.subTest(expected=expected):
                self.assertIn(expected, self.source)

    def test_no_per_call_server_lifecycle_left(self):
        for stale in ("nest_asyncio", "stdio_client(", "discover_mcp_tools_sync", "asyncio.run("):
            with self.subTest(stale=stale):
                self.assertNotIn(stale, self.source)

    def test_url_and_command_transports_are_both_accepted(self):
        self.assertIn('url = server_meta.get("url")', self.source)
        self.assertIn("MCPServerConfig(", self.source)
        self.assertIn('expand_env(server_meta.get("headers", {}))', self.source)


if __name__ == "__main__":
    unittest.main()
