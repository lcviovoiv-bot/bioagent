r"""Proof tests for the upstream A1 kernel adapter.

Run with the pinned upstream source present and the worker requirements
installed (langgraph, langchain-core, pandas, python-dotenv):

    .venv-a1\Scripts\python.exe -m unittest test_a1_kernel_adapter -v

The tests intentionally exercise the real biomni.agent.a1 module, not a stub.
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
UPSTREAM = ROOT / "upstream" / "biomni"
sys.path.insert(0, str(Path(__file__).resolve().parent))

import a1_kernel_adapter as adapter

UPSTREAM_A1_PRESENT = (UPSTREAM / "biomni" / "agent" / "a1.py").is_file()
LEGACY_PROTOCOL_TAIL = "，已停止以避免继续消耗额度。请重试，或切换到更稳定的模型。"
LEGACY_PROTOCOL_NOTICE = "模型连续 3 次未按 A1 协议返回 <execute> 或 <solution>" + LEGACY_PROTOCOL_TAIL


class RecordingExecutor:
    """Wraps a real executor and records the exact code the kernel passed."""

    def __init__(self, inner):
        self.inner = inner
        self.calls = []

    def execute(self, code: str, runtime: str = "python", timeout_seconds: int = 600):
        self.calls.append({"code": code, "runtime": runtime, "timeoutSeconds": timeout_seconds})
        return self.inner.execute(code, runtime, timeout_seconds)


class ConstantExecutor:
    def __init__(self, text: str):
        self.text = text
        self.calls = []

    def execute(self, code: str, runtime: str = "python", timeout_seconds: int = 600):
        self.calls.append({"code": code, "runtime": runtime, "timeoutSeconds": timeout_seconds})
        return {
            "ok": True,
            "runtime": runtime,
            "stdout": self.text,
            "stderr": "",
            "exitCode": 0,
            "timedOut": False,
        }


class KernelAgentOptionsTest(unittest.TestCase):
    """Config passthrough contract; these need neither upstream nor its deps."""

    def test_defaults_are_explicit_not_upstream_default_config(self):
        options = adapter.KernelAgentOptions.from_env({})
        # 2026-11-09 alignment: use_tool_retriever follows upstream default True.
        self.assertTrue(options.use_tool_retriever)
        self.assertFalse(options.commercial_mode)
        self.assertFalse(options.self_critic)
        self.assertEqual(options.test_time_scale_round, 0)
        # Upstream would download the data lake; the kernel keeps it offline.
        self.assertFalse(options.download_data_lake)
        self.assertIsNone(options.conversation_export_dir)

    def test_env_parsing(self):
        options = adapter.KernelAgentOptions.from_env(
            {
                "BIOMNI_A1_KERNEL_USE_TOOL_RETRIEVER": "true",
                "BIOMNI_A1_KERNEL_COMMERCIAL_MODE": "1",
                "BIOMNI_A1_KERNEL_SELF_CRITIC": "yes",
                "BIOMNI_A1_KERNEL_TEST_TIME_SCALE_ROUND": "2",
                "BIOMNI_A1_KERNEL_DATA_LAKE_DOWNLOAD": "yes",
                "BIOMNI_A1_KERNEL_CONVERSATION_EXPORT_DIR": " /var/lib/biomni-kernel/exports ",
            }
        )
        self.assertTrue(options.use_tool_retriever)
        self.assertTrue(options.commercial_mode)
        self.assertTrue(options.self_critic)
        self.assertEqual(options.test_time_scale_round, 2)
        self.assertEqual(options.conversation_export_dir, "/var/lib/biomni-kernel/exports")

    def test_env_rejects_invalid_values(self):
        invalid = [
            ({"BIOMNI_A1_KERNEL_USE_TOOL_RETRIEVER": "maybe"}, "a1_kernel_use_tool_retriever_invalid"),
            ({"BIOMNI_A1_KERNEL_COMMERCIAL_MODE": "2"}, "a1_kernel_commercial_mode_invalid"),
            ({"BIOMNI_A1_KERNEL_SELF_CRITIC": "on-ish"}, "a1_kernel_self_critic_invalid"),
            ({"BIOMNI_A1_KERNEL_TEST_TIME_SCALE_ROUND": "-1"}, "a1_kernel_test_time_scale_round_invalid"),
            ({"BIOMNI_A1_KERNEL_TEST_TIME_SCALE_ROUND": "11"}, "a1_kernel_test_time_scale_round_invalid"),
            ({"BIOMNI_A1_KERNEL_TEST_TIME_SCALE_ROUND": "2.5"}, "a1_kernel_test_time_scale_round_invalid"),
        ]
        for env, code in invalid:
            with self.assertRaises(ValueError) as caught:
                adapter.KernelAgentOptions.from_env(env)
            self.assertEqual(str(caught.exception), code, env)

    def test_build_agent_forwards_to_upstream_constructor_and_configure(self):
        created: dict = {}

        class FakeA1:
            def __init__(self, **kwargs):
                created.update(kwargs)
                self.configured: list[dict] = []
                self.know_how_loader = None

            def configure(self, **kwargs):
                self.configured.append(kwargs)

        class FakeModule:
            A1 = FakeA1
            get_llm = staticmethod(lambda *args, **kwargs: object())

        options = adapter.KernelAgentOptions(
            use_tool_retriever=True,
            commercial_mode=True,
            self_critic=True,
            test_time_scale_round=2,
        )
        agent = adapter._build_agent(FakeModule, object(), "work-dir", 120, options)

        self.assertTrue(created["use_tool_retriever"])
        self.assertTrue(created["commercial_mode"])
        self.assertEqual(created["timeout_seconds"], 120)
        self.assertEqual(created["path"], "work-dir")
        self.assertEqual(created["expected_data_lake_files"], [])
        # configure() is the upstream path for self_critic / test_time_scale_round.
        self.assertEqual(agent.configured, [{"self_critic": True, "test_time_scale_round": 2}])

    def test_build_agent_defaults_are_passed_explicitly(self):
        created: dict = {}

        class FakeA1:
            def __init__(self, **kwargs):
                created.update(kwargs)
                self.configured: list[dict] = []

            def configure(self, **kwargs):
                self.configured.append(kwargs)

        class FakeModule:
            A1 = FakeA1
            get_llm = staticmethod(lambda *args, **kwargs: object())

        adapter._build_agent(FakeModule, object(), "work-dir", 600)
        self.assertIn("use_tool_retriever", created)
        self.assertTrue(created["use_tool_retriever"])
        self.assertIn("commercial_mode", created)
        self.assertFalse(created["commercial_mode"])

    def test_conversation_export_calls_upstream_save_conversation_history(self):
        class FakeAgent:
            def __init__(self):
                self.calls = []

            def save_conversation_history(self, filepath, include_images=True, save_pdf=True):
                self.calls.append({"filepath": filepath, "include_images": include_images, "save_pdf": save_pdf})
                Path(filepath + ".pdf").write_bytes(b"%PDF-1.4")

        agent = FakeAgent()
        with tempfile.TemporaryDirectory() as export_dir:
            result = adapter._export_conversation(agent, export_dir)
            self.assertEqual(len(agent.calls), 1)
            self.assertTrue(agent.calls[0]["filepath"].startswith(os.path.join(export_dir, "a1-")))
            self.assertTrue(agent.calls[0]["include_images"])
            self.assertTrue(agent.calls[0]["save_pdf"])
            self.assertTrue(result["ok"])
            self.assertTrue(result["path"].endswith(".pdf"))
            self.assertTrue(Path(result["path"]).is_file())

    def test_conversation_export_failure_never_raises(self):
        class FailingAgent:
            def save_conversation_history(self, *args, **kwargs):
                raise RuntimeError("no pdf backend")

        with tempfile.TemporaryDirectory() as export_dir:
            result = adapter._export_conversation(FailingAgent(), export_dir)
        self.assertFalse(result["ok"])
        self.assertIn("no pdf backend", result["error"])

    def test_conversation_export_reports_missing_pdf(self):
        class NoOpAgent:
            def save_conversation_history(self, *args, **kwargs):
                return None

        with tempfile.TemporaryDirectory() as export_dir:
            result = adapter._export_conversation(NoOpAgent(), export_dir)
        self.assertFalse(result["ok"])
        self.assertEqual(result["error"], "pdf_not_written")


@unittest.skipUnless(UPSTREAM_A1_PRESENT, "pinned upstream/biomni source is not present")
class A1KernelAdapterTest(unittest.TestCase):
    def run_turn(self, responses, executor=None, **kwargs):
        return adapter.run_turn(
            "What is 6 * 7?",
            responses,
            executor=executor or RecordingExecutor(adapter.SubprocessPythonExecutor()),
            upstream_root=UPSTREAM,
            enabled=True,
            **kwargs,
        )

    def test_flag_is_off_by_default(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop(adapter.FLAG_ENV, None)
            self.assertFalse(adapter.upstream_kernel_enabled())
            with self.assertRaises(adapter.KernelDisabledError):
                adapter.run_turn(
                    "q",
                    ["<think>x</think><solution>y</solution>"],
                    executor=ConstantExecutor(""),
                    upstream_root=UPSTREAM,
                    enabled=None,
                )
        with mock.patch.dict(os.environ, {adapter.FLAG_ENV: "upstream"}):
            self.assertTrue(adapter.upstream_kernel_enabled())

    def test_history_is_seeded_before_the_query(self):
        result = self.run_turn(
            ["<think>History is visible.</think><solution>ok</solution>"],
            history=[
                {"role": "user", "content": "earlier question"},
                {"role": "assistant", "content": "earlier answer"},
            ],
        )
        # SystemMessage + two history messages + the current query.
        self.assertEqual(result.llm_trace[0]["messageCount"], 4)
        self.assertEqual(result.answer, "ok")
        # Seeded history must not be replayed as graph events.
        self.assertEqual([event["type"] for event in result.events], ["think", "solution"])

    def test_cancelled_event_stops_before_the_turn_starts(self):
        cancelled = threading.Event()
        cancelled.set()
        with self.assertRaises(adapter.KernelCancelledError):
            self.run_turn(
                ["<think>never</think><solution>never</solution>"],
                cancel_event=cancelled,
            )

    def test_real_upstream_turn_executes_code_and_returns_observation(self):
        executor = RecordingExecutor(adapter.SubprocessPythonExecutor())
        result = self.run_turn(
            [
                "<think>I will compute the product.</think><execute>\nprint(6 * 7)\n</execute>",
                "<think>The observation shows 42.</think><solution>The answer is 42.</solution>",
            ],
            executor=executor,
        )

        self.assertEqual(
            [event["type"] for event in result.events],
            ["think", "execute", "observation", "think", "solution"],
        )
        self.assertEqual(result.events[0]["text"], "I will compute the product.")
        self.assertEqual(result.events[1]["code"].strip(), "print(6 * 7)")
        self.assertEqual(result.events[2]["text"].strip(), "42")
        self.assertEqual(result.events[3]["text"], "The observation shows 42.")
        self.assertEqual(result.events[4]["text"], "The answer is 42.")

        self.assertEqual(len(executor.calls), 1)
        self.assertEqual(executor.calls[0]["code"].strip(), "print(6 * 7)")
        self.assertEqual(executor.calls[0]["runtime"], "python")
        self.assertEqual(result.answer, "The answer is 42.")
        self.assertEqual(result.rounds, 2)

        self.assertTrue(result.upstream_module.startswith(str(UPSTREAM.resolve())))
        self.assertIn("generate", result.graph_nodes)
        self.assertIn("execute", result.graph_nodes)
        self.assertGreater(result.system_prompt_chars, 1000)

        self.assertEqual(
            result.plan_approval,
            {"planCreated": False, "approvalCreated": False},
        )

    def test_upstream_parser_emits_exact_correction_for_untagged_response(self):
        result = self.run_turn(
            [
                "I will think about it without any tags.",
                "<think>Now I will compute.</think><execute>print('ok')</execute>",
                "<think>Done.</think><solution>ok</solution>",
            ]
        )
        types = [event["type"] for event in result.events]
        self.assertEqual(types[0], "parse_error")
        self.assertIn("execute", types)
        self.assertEqual(types[-1], "solution")

        # Upstream, not the adapter, appended this HumanMessage before the
        # second model call. Exact text equality is the parser proof.
        self.assertEqual(result.llm_trace[1]["lastType"], "human")
        self.assertEqual(result.llm_trace[1]["lastMessage"], adapter.UPSTREAM_PARSE_CORRECTION)
        self.assertEqual(result.llm_trace[0]["messageCount"], 2)
        self.assertEqual(result.llm_trace[1]["messageCount"], 4)

    def test_legacy_protocol_notice_echo_is_corrected_before_upstream_auto_closure(self):
        first = self.run_turn(["plain one", "plain two", "plain three"], executor=ConstantExecutor(""))
        self.assertNotIn("<", first.answer)
        self.assertIn("连续 3 次", first.answer)
        history = [
            {"role": "user", "content": "fixture previous question"},
            {"role": "assistant", "content": LEGACY_PROTOCOL_NOTICE},
        ]
        executor = ConstantExecutor("")
        result = self.run_turn([LEGACY_PROTOCOL_NOTICE, "<solution>42</solution>"],
                               executor=executor, history=history)
        self.assertEqual([event["type"] for event in result.events], ["parse_error", "solution"])
        self.assertEqual(result.llm_trace[1]["lastMessage"], adapter.UPSTREAM_PARSE_CORRECTION)
        self.assertEqual(result.answer, "42")
        self.assertEqual(executor.calls, [])

    def test_think_prefix_does_not_exempt_an_exact_legacy_notice_echo(self):
        executor = ConstantExecutor("")
        result = self.run_turn(
            ["<think>fixture</think>" + LEGACY_PROTOCOL_NOTICE, "<solution>42</solution>"],
            executor=executor,
        )
        self.assertEqual([event["type"] for event in result.events], ["parse_error", "solution"])
        self.assertEqual(result.llm_trace[1]["lastMessage"], adapter.UPSTREAM_PARSE_CORRECTION)
        self.assertEqual(result.answer, "42")
        self.assertEqual(executor.calls, [])

    def test_notice_guard_preserves_the_openai_model_type_and_restores_invoke(self):
        from langchain_core.messages import AIMessage
        from langchain_openai import ChatOpenAI

        model = ChatOpenAI(model="deepseek-chat", api_key="fixture-key", base_url="http://127.0.0.1:9")
        original = model.invoke
        with adapter._guard_protocol_notice_echoes(model, AIMessage):
            self.assertIs(type(model), ChatOpenAI)
            self.assertEqual(model.model_name, "deepseek-chat")
            self.assertNotEqual(model.invoke, original)
        self.assertEqual(model.invoke, original)
        self.assertNotIn("invoke", vars(model))

    def test_history_normalizes_only_recognized_legacy_assistant_notices(self):
        fragment = LEGACY_PROTOCOL_TAIL + "</execute>"
        genuine = "引用示例：" + LEGACY_PROTOCOL_NOTICE
        expected = [
            ("human", LEGACY_PROTOCOL_NOTICE),
            ("ai", "上一轮未得到符合 A1 协议的回复。"),
            ("ai", "上一轮未得到符合 A1 协议的回复。"),
            ("ai", genuine),
        ]

        class RecordingModel(adapter.ScriptedChatModel):
            def invoke(self, messages, config=None, **kwargs):
                self.seeded = [(message.type, message.content) for message in messages[1:-1]]
                return super().invoke(messages, config, **kwargs)

        model = RecordingModel(["<solution>42</solution>"])
        result = self.run_turn([], llm=model, executor=ConstantExecutor(""), history=[
            {"role": "user", "content": LEGACY_PROTOCOL_NOTICE},
            {"role": "assistant", "content": LEGACY_PROTOCOL_NOTICE},
            {"role": "assistant", "content": fragment},
            {"role": "assistant", "content": genuine},
        ])
        self.assertEqual(result.answer, "42")
        self.assertEqual(model.seeded, expected)
        self.assertEqual(result.llm_trace, model.calls)
        self.assertNotIn("invoke", vars(model))

    def test_exact_wrapped_and_autoclosed_notice_echoes_still_hit_the_three_error_limit(self):
        fragment = LEGACY_PROTOCOL_TAIL + "</execute>"
        executor = ConstantExecutor("")
        result = self.run_turn([
            LEGACY_PROTOCOL_NOTICE + "</execute></solution>",
            "<think>fixture</think><solution>" + fragment + "</solution>",
            [{"type": "text", "text": fragment}],
            "<solution>42</solution>",
        ], executor=executor)
        self.assertEqual([event["type"] for event in result.events], ["parse_error"] * 3)
        self.assertEqual(len(result.llm_trace), 3)
        self.assertNotIn("<", result.answer)
        self.assertEqual(executor.calls, [])

    def test_notice_guard_does_not_rewrite_genuine_execute_or_solution(self):
        executor = ConstantExecutor("42")
        code = "print(6 * 7)"
        answer = "42。引用：" + LEGACY_PROTOCOL_TAIL
        result = self.run_turn(
            [f"<execute>{code}</execute>", f"<solution>{answer}</solution>"],
            executor=executor,
        )
        self.assertEqual([call["code"] for call in executor.calls], [code])
        self.assertEqual(result.answer, answer)
        self.assertEqual([event["type"] for event in result.events], ["execute", "observation", "solution"])

    def test_final_extraction_does_not_emit_a_legacy_fragment_as_solution(self):
        fragment = LEGACY_PROTOCOL_TAIL + "</execute>"
        # Upstream PR #383 rejects multiple top-level <solution> blocks as a
        # protocol conflict before reaching next_step == "end". Leading prose
        # before a single <solution> block still bypasses the pre-parse echo
        # guard and exercises the final-extraction guard directly.
        result = self.run_turn(
            ["Final response:\n<solution>" + fragment + "</solution>"],
            executor=ConstantExecutor(""),
        )
        self.assertEqual([event["type"] for event in result.events], ["parse_error"])
        self.assertEqual(len(result.llm_trace), 1)
        self.assertEqual(result.answer, "模型返回了上一轮的错误提示，本轮未完成。请重试。")
        self.assertEqual(result.executions, [])

    def test_multiple_solution_blocks_trigger_upstream_conflict_correction(self):
        fragment = LEGACY_PROTOCOL_TAIL + "</execute>"
        result = self.run_turn(
            [
                "<solution>42</solution>\n<solution>" + fragment + "</solution>",
                "<solution>42</solution>",
            ],
            executor=ConstantExecutor(""),
        )
        self.assertEqual([event["type"] for event in result.events], ["parse_error", "solution"])
        self.assertEqual(len(result.llm_trace), 2)
        self.assertEqual(result.llm_trace[1]["lastType"], "human")
        self.assertIn("Protocol conflict", result.llm_trace[1]["lastMessage"])
        self.assertEqual(result.answer, "42")
        self.assertEqual(result.executions, [])

    def test_current_protocol_notices_are_not_accepted_as_solutions(self):
        notices = (
            "上一轮未得到符合 A1 协议的回复。",
            "模型连续 3 次未按 A1 协议返回执行请求或最终答案，本轮已停止。请重试。",
            "模型返回了上一轮的错误提示，本轮未完成。请重试。",
        )
        for notice in notices:
            with self.subTest(notice=notice):
                executor = ConstantExecutor("")
                result = self.run_turn(
                    [f"<solution>{notice}</solution>", "<solution>42</solution>"],
                    executor=executor,
                )
                self.assertEqual([event["type"] for event in result.events], ["parse_error", "solution"])
                self.assertEqual(result.llm_trace[1]["lastMessage"], adapter.UPSTREAM_PARSE_CORRECTION)
                self.assertEqual(result.answer, "42")
                self.assertEqual(executor.calls, [])

    def test_protocol_errors_separated_by_execute_do_not_stop_the_turn(self):
        for malformed_rounds in ((2, 5, 7), (2, 6, 8)):
            with self.subTest(malformed_rounds=malformed_rounds):
                executor = ConstantExecutor("arithmetic fixture")
                responses = [
                    "untagged fixture response" if round_index in malformed_rounds
                    else "<execute>print(6 * 7)</execute>"
                    for round_index in range(malformed_rounds[-1] + 1)
                ]
                responses.append("<solution>42</solution>")
                result = self.run_turn(responses, executor=executor)
                self.assertEqual(
                    [event["round"] for event in result.events if event["type"] == "parse_error"],
                    list(malformed_rounds),
                )
                self.assertEqual(len(executor.calls), len(responses) - len(malformed_rounds) - 1)
                self.assertEqual(result.events[-1]["type"], "solution")
                self.assertEqual(result.answer, "42")

    def test_three_consecutive_protocol_errors_stop_before_a_fourth_model_call(self):
        executor = ConstantExecutor("arithmetic fixture")
        result = self.run_turn(
            ["untagged one", "untagged two", "untagged three", "<solution>42</solution>"],
            executor=executor,
        )
        self.assertEqual([event["type"] for event in result.events], ["parse_error"] * 3)
        self.assertEqual(len(result.llm_trace), 3)
        self.assertEqual(executor.calls, [])

    def test_think_only_response_does_not_reset_protocol_error_streak(self):
        executor = ConstantExecutor("arithmetic fixture")
        result = self.run_turn(
            ["untagged one", "<think>arithmetic fixture</think>", "untagged two",
             "<think>arithmetic fixture</think>", "untagged three", "<solution>42</solution>"],
            executor=executor,
        )
        self.assertEqual(
            [event["type"] for event in result.events],
            ["parse_error", "think", "parse_error", "think", "parse_error"],
        )
        self.assertEqual(len(result.llm_trace), 5)
        self.assertEqual(executor.calls, [])

    def test_execute_routing_without_a_callback_does_not_reset_protocol_error_streak(self):
        executor = ConstantExecutor("arithmetic fixture")
        result = self.run_turn(
            ["untagged one", "```python\nprint(6 * 7)\n```", "untagged two",
             "<EXECUTE>print(6 * 7)</EXECUTE>", "untagged three", "<solution>42</solution>"],
            executor=executor,
        )
        self.assertEqual([event["type"] for event in result.events], ["parse_error"] * 3)
        self.assertEqual(len(result.llm_trace), 5)
        self.assertEqual(executor.calls, [])

    def test_valid_execute_rounds_still_hit_the_default_round_cap(self):
        executor = ConstantExecutor("arithmetic fixture")
        with self.assertRaisesRegex(RuntimeError, "^a1_kernel_max_rounds:50$"):
            self.run_turn(["<execute>print(6 * 7)</execute>"] * 51, executor=executor)
        self.assertEqual(len(executor.calls), 50)

    def test_upstream_execute_handler_truncates_output_at_10k(self):
        executor = ConstantExecutor("x" * 10_050)
        result = self.run_turn(
            [
                "<think>Produce a long observation.</think><execute>print('x')</execute>",
                "<think>Done.</think><solution>ok</solution>",
            ],
            executor=executor,
        )
        observation = result.events[2]
        self.assertEqual(observation["type"], "observation")
        self.assertTrue(
            observation["text"].startswith(
                "The output is too long to be added to context. Here are the first 10K characters..."
            )
        )
        # The TypeScript loop uses 100_000; upstream execute uses 10_000. The
        # observed length therefore proves the upstream handler ran.
        self.assertLess(len(observation["text"]), 10_100)
        # "context" itself contains one x; count only the truncated suffix.
        self.assertEqual(observation["text"].split("\n", 1)[1].count("x"), 10_000)

    def test_upstream_parser_closes_unclosed_execute_tag(self):
        executor = RecordingExecutor(adapter.SubprocessPythonExecutor())
        result = self.run_turn(
            [
                "<think>Compute without closing tags.</think><execute>print(7 * 6)",
                "<think>Done.</think><solution>42</solution>",
            ],
            executor=executor,
        )
        self.assertEqual(executor.calls[0]["code"].strip(), "print(7 * 6)")
        self.assertEqual(result.events[2]["text"].strip(), "42")

    def test_no_plan_or_approval_modules_events_or_files(self):
        added_before = set(sys.modules)
        with tempfile.TemporaryDirectory() as work:
            result = self.run_turn(
                [
                    "<think>Compute.</think><execute>print(1 + 1)</execute>",
                    "<think>Done.</think><solution>2</solution>",
                ],
                work_dir=work,
            )
            names = sorted(Path(work).rglob("*"))
            self.assertFalse(
                [p for p in names if "plan" in p.name.lower() or "approval" in p.name.lower()],
                names,
            )

        added = set(sys.modules) - added_before
        forbidden = [
            name
            for name in added
            if "approval" in name.lower() or name in {"a1_authorized_dispatch", "a1_control_adapter", "a1_control_main"}
        ]
        self.assertEqual(forbidden, [])
        self.assertNotIn("a1_approval_snapshot", sys.modules)
        self.assertNotIn("a1_authorized_dispatch", sys.modules)

        self.assertNotIn("plan", result.graph_nodes)
        self.assertNotIn("approval", result.graph_nodes)
        self.assertEqual(
            [event["type"] for event in result.events],
            ["think", "execute", "observation", "think", "solution"],
        )

    def test_http_executor_uses_existing_worker_contract(self):
        captured = []

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):  # noqa: N802 - stdlib naming
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                captured.append(
                    {
                        "path": self.path,
                        "authorization": self.headers.get("Authorization"),
                        "body": body,
                    }
                )
                payload = json.dumps({"status": "completed", "text": "42\n"}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, *args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        server.daemon_threads = True
        host, port = server.server_address
        thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        thread.start()
        try:
            executor = adapter.HttpChatSandboxExecutor(
                f"http://{host}:{port}",
                "k" * 32,
                "kernel-session-1",
                timeout_seconds=30,
            )
            result = self.run_turn(
                [
                    "<think>Compute.</think><execute>print(6 * 7)</execute>",
                    "<think>Done.</think><solution>42</solution>",
                ],
                executor=executor,
            )
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)

        self.assertEqual(len(captured), 1)
        self.assertEqual(captured[0]["path"], "/v1/chat/a1/exec")
        self.assertEqual(captured[0]["authorization"], "Bearer " + "k" * 32)
        body = captured[0]["body"]
        self.assertEqual(body["sessionId"], "kernel-session-1")
        self.assertEqual(body["language"], "python")
        self.assertEqual(body["code"].strip(), "print(6 * 7)")
        self.assertEqual(body["timeoutSeconds"], 30)
        self.assertEqual(result.events[2]["text"].strip(), "42")


if __name__ == "__main__":
    unittest.main()

class KernelTemperatureTest(unittest.TestCase):
    """Temperature follows upstream biomni/config.py unless the env overrides it."""

    def test_default_matches_upstream(self):
        self.assertEqual(adapter.kernel_temperature({}), 0.7)

    def test_kernel_and_upstream_env_names(self):
        self.assertEqual(adapter.kernel_temperature({"BIOMNI_A1_KERNEL_TEMPERATURE": "0.2"}), 0.2)
        self.assertEqual(adapter.kernel_temperature({"BIOMNI_TEMPERATURE": "1.1"}), 1.1)

    def test_invalid_temperature_fails_closed(self):
        with self.assertRaises(ValueError):
            adapter.kernel_temperature({"BIOMNI_TEMPERATURE": "hot"})
        with self.assertRaises(ValueError):
            adapter.kernel_temperature({"BIOMNI_TEMPERATURE": "3.0"})
