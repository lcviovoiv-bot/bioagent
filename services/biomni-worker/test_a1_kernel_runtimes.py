"""Executor runtimes through the upstream A1 kernel.

Real pieces: the upstream a1.py execute node (marker dispatch), the kernel
adapter, HttpChatSandboxExecutor, the a1_chat_server HTTP handler, ChatSessions,
the sandbox payload that runs inside bwrap, and PersistentRChatExecutor.

Test doubles: the scripted model, bwrap itself (PayloadSandbox calls the same
payload code on this host), and the Tianhe cluster (FakeTransport from
test_tianhe_r_session). A real yhbatch R session is operator evidence, not CI.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
UPSTREAM = ROOT / "upstream" / "biomni"
sys.path.insert(0, str(Path(__file__).resolve().parent))

import a1_kernel_adapter as adapter
import a1_sandbox_payload as payload
import a1_sandbox_session as sandbox_session
from a1_chat_server import ChatConfig, make_handler
from a1_chat_sessions import ChatSessions
from test_a1_kernel_adapter import ConstantExecutor, RecordingExecutor
from test_tianhe_r_session import FakeTransport
from test_tianhe_r_wiring import make_adapter, make_config

UPSTREAM_A1_PRESENT = (UPSTREAM / "biomni" / "agent" / "a1.py").is_file()
TOKEN = "k" * 32


class PayloadSandbox:
    """Runs the production sandbox payload without bwrap.

    execute() mirrors A1SandboxSession.execute: it frames the request the same
    way, shapes a successful frame with the real _execution_result, and turns a
    refused frame into the same stable SessionError code.
    """

    def __init__(self, work_dir: str):
        self.work_dir = work_dir
        self.namespace = {"__name__": "__biomni_session__", "__builtins__": __builtins__}
        self.calls = 0
        self.closed = False

    def execute(self, language: str, code: str, timeout_seconds: int = 600) -> dict:
        self.calls += 1
        frame = json.dumps({"id": f"{self.calls}-x", "language": language, "code": code}).encode()
        real_popen = subprocess.Popen

        def popen(argv, **kwargs):
            kwargs["cwd"] = self.work_dir
            kwargs["env"] = {**kwargs["env"], "PATH": "/usr/bin:/bin"}
            return real_popen(argv, **kwargs)

        with mock.patch.object(payload.subprocess, "Popen", popen):
            result = payload._request(frame, self.namespace, None)
        if not result.get("ok"):
            raise sandbox_session.SessionError("sandbox_generated_code_failed")
        return sandbox_session._execution_result(result, self.calls)

    def close(self) -> None:
        self.closed = True


class ChatWorker:
    """The real chat HTTP handler over ChatSessions on a loopback port."""

    def __init__(self, sessions: ChatSessions):
        config = ChatConfig()
        config.token = TOKEN
        self.sessions = sessions
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(config, sessions))
        self.server.daemon_threads = True
        host, port = self.server.server_address
        self.url = f"http://{host}:{port}"
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        self.thread.start()

    def executor(self, session_id: str = "kernel-runtimes-1") -> adapter.HttpChatSandboxExecutor:
        return adapter.HttpChatSandboxExecutor(self.url, TOKEN, session_id, timeout_seconds=30)

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)
        self.sessions.shutdown()


def execute_block(code: str, think: str = "run") -> str:
    return f"<think>{think}</think><execute>{code}</execute>"


def solution(text: str = "done") -> str:
    return f"<think>finish</think><solution>{text}</solution>"


def run_kernel(responses, executor):
    return adapter.run_turn("q", responses, executor=executor, upstream_root=UPSTREAM, enabled=True)


def observations(result) -> list[str]:
    return [event["text"] for event in result.events if event["type"] == "observation"]


@unittest.skipUnless(UPSTREAM_A1_PRESENT, "pinned upstream/biomni source is not present")
class MarkerDispatchTest(unittest.TestCase):
    def test_upstream_dispatches_each_marker_to_one_runtime_with_the_marker_stripped(self):
        executor = RecordingExecutor(ConstantExecutor("ok"))
        run_kernel(
            [
                execute_block("print(1)"),
                execute_block("#!BASH\necho hi\nls -la"),
                execute_block("# Bash script\necho legacy"),
                execute_block("#!CLI\necho a\necho b"),
                execute_block("#!R\nx <- 1\nprint(x)"),
                execute_block("# R code\ny <- 2"),
                solution(),
            ],
            executor,
        )
        self.assertEqual(
            [(call["runtime"], call["code"].strip()) for call in executor.calls],
            [
                ("python", "print(1)"),
                ("bash", "echo hi\nls -la"),
                ("bash", "echo legacy"),
                ("bash", "echo a echo b"),
                ("r", "x <- 1\nprint(x)"),
                ("r", "y <- 2"),
            ],
        )


@unittest.skipUnless(UPSTREAM_A1_PRESENT, "pinned upstream/biomni source is not present")
class RuntimesThroughTheChatWorkerTest(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.TemporaryDirectory()
        self.addCleanup(self.work.cleanup)
        self.workers: list[ChatWorker] = []
        self.addCleanup(lambda: [worker.close() for worker in self.workers])

    def start(self, sessions: ChatSessions) -> ChatWorker:
        worker = ChatWorker(sessions)
        self.workers.append(worker)
        return worker

    def sandbox_factory(self):
        return lambda session_id, max_calls: PayloadSandbox(self.work.name)

    def test_python_bash_and_cli_run_for_real_and_python_keeps_its_namespace(self):
        worker = self.start(ChatSessions(self.sandbox_factory(), max_sessions=2, idle_seconds=60, max_calls=20))
        result = run_kernel(
            [
                execute_block("answer = 6 * 7"),
                execute_block("print(answer)"),
                execute_block("#!BASH\nname=world\necho hello $name"),
                execute_block("#!CLI\necho first\necho second"),
                solution(),
            ],
            worker.executor(),
        )
        seen = observations(result)
        self.assertEqual(len(seen), 4)
        self.assertEqual(seen[1].strip(), "42")
        self.assertEqual(seen[2].strip(), "hello world")
        self.assertEqual(seen[3].strip(), "first echo second")
        self.assertEqual(result.answer, "done")

    def test_failing_bash_is_reported_as_a_failure_not_a_success(self):
        worker = self.start(ChatSessions(self.sandbox_factory(), max_sessions=2, idle_seconds=60, max_calls=20))
        result = run_kernel(
            [execute_block("#!BASH\necho oops >&2\nexit 3"), solution()],
            worker.executor(),
        )
        self.assertIn("oops", observations(result)[0])
        self.assertIn("[exit status 3]", observations(result)[0])

    def test_two_r_blocks_share_variables_through_the_persistent_session(self):
        transport = FakeTransport()
        sessions = ChatSessions(
            self.sandbox_factory(), max_sessions=2, idle_seconds=60, max_calls=20,
            r_executor=make_adapter(transport, make_config()),
        )
        worker = self.start(sessions)
        result = run_kernel(
            [
                execute_block("#!R\nx <- 41"),
                execute_block("#!R\ncat(x + 1)"),
                solution(),
            ],
            worker.executor(),
        )
        self.assertEqual(observations(result)[1].strip(), "42")
        self.assertEqual(transport.job_counter, 7_280_001, "both blocks ran in one R job")
        self.assertEqual(transport.cancelled, [])

    def test_r_state_is_not_shared_with_python_state(self):
        transport = FakeTransport()
        sessions = ChatSessions(
            self.sandbox_factory(), max_sessions=2, idle_seconds=60, max_calls=20,
            r_executor=make_adapter(transport, make_config()),
        )
        worker = self.start(sessions)
        result = run_kernel(
            [execute_block("x = 5"), execute_block("#!R\nx <- 41"), execute_block("print(x)"), solution()],
            worker.executor(),
        )
        self.assertEqual(observations(result)[2].strip(), "5")

    def test_r_without_a_configured_runtime_fails_closed(self):
        worker = self.start(ChatSessions(self.sandbox_factory(), max_sessions=2, idle_seconds=60, max_calls=20))
        result = run_kernel(
            [execute_block("#!R\nx <- 41"), execute_block("#!R\ncat(x + 1)"), solution("no r")],
            worker.executor(),
        )
        seen = observations(result)
        self.assertEqual(len(seen), 2)
        for text in seen:
            self.assertEqual(text, "[exec] sandbox_generated_code_failed")
            self.assertNotIn("42", text)
        self.assertEqual([record["ok"] for record in result.executions], [False, False])

    def test_r_session_start_failure_is_a_visible_failed_observation(self):
        sessions = ChatSessions(
            self.sandbox_factory(), max_sessions=2, idle_seconds=60, max_calls=20,
            r_executor=make_adapter(FakeTransport(ready=False), make_config(startup_timeout_seconds=1)),
        )
        worker = self.start(sessions)
        result = run_kernel([execute_block("#!R\ncat(1)"), solution()], worker.executor())
        self.assertEqual(observations(result), ["[exec] tianhe_r_session_start_timeout"])
        self.assertFalse(result.executions[0]["ok"])


class RscriptResolutionTest(unittest.TestCase):
    """The R interpreter must come from BIOMNI_SANDBOX_RSCRIPT, not PATH.

    PATH's Rscript on the production host is R 4.1.2 without clusterProfiler,
    so a #!R block would die before the skill script started.
    """

    def test_configured_executable_wins_over_path(self):
        with tempfile.TemporaryDirectory() as work:
            rscript = Path(work) / "Rscript"
            rscript.write_text("#!/bin/sh\nexit 0\n", encoding="utf-8")
            rscript.chmod(0o755)
            with mock.patch.dict(os.environ, {adapter.RSCRIPT_ENV: str(rscript)}):
                executor = adapter.PersistentPythonExecutor(cwd=work)
        self.assertEqual(executor._command("x <- 1", "r")[0], str(rscript))
        self.assertEqual(executor._command("x <- 1", "r")[1:], ["-e", "x <- 1"])

    def test_missing_configured_path_falls_back_to_path_lookup(self):
        missing = os.path.join(tempfile.gettempdir(), "biomni-no-such-Rscript")
        with mock.patch.dict(os.environ, {adapter.RSCRIPT_ENV: missing}):
            with mock.patch.object(adapter.shutil, "which", return_value="/opt/other/bin/Rscript"):
                executor = adapter.PersistentPythonExecutor()
        self.assertEqual(executor._command("x <- 1", "r")[0], "/opt/other/bin/Rscript")

    def test_no_configured_path_and_no_r_on_path_keeps_a_plain_name(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop(adapter.RSCRIPT_ENV, None)
            with mock.patch.object(adapter.shutil, "which", return_value=None):
                executor = adapter.PersistentPythonExecutor()
        self.assertEqual(executor._command("x <- 1", "r")[0], "Rscript")
        self.assertEqual(executor._command("echo hi", "bash")[0], "bash")
        self.assertIsNone(executor._command("print(1)", "python"))


class _FakeAgent:
    """Only the attribute _apply_kernel_contract is allowed to touch."""

    def __init__(self, system_prompt: str):
        self.system_prompt = system_prompt


class KernelContractTest(unittest.TestCase):
    """The contract is appended verbatim, once, and never fails a turn."""

    RSCRIPT = "/opt/biomni/r-runtime/bin/Rscript"

    def test_contract_is_appended_once_and_is_idempotent(self):
        agent = _FakeAgent("You are a helpful biomedical AI agent.")
        first = adapter._apply_kernel_contract(agent, self.RSCRIPT)
        self.assertTrue(first["appended"])
        self.assertGreater(first["chars"], 1000)
        self.assertIn(adapter.A1_KERNEL_CONTRACT_OPEN, agent.system_prompt)
        self.assertIn(adapter.A1_KERNEL_CONTRACT_CLOSE, agent.system_prompt)
        self.assertIn(self.RSCRIPT, agent.system_prompt)
        self.assertTrue(agent.system_prompt.startswith("You are a helpful biomedical AI agent."))

        second = adapter._apply_kernel_contract(agent, self.RSCRIPT)
        self.assertFalse(second["appended"])
        self.assertEqual(second["chars"], 0)
        self.assertEqual(agent.system_prompt.count(adapter.A1_KERNEL_CONTRACT_OPEN), 1)

    def test_contract_defaults_to_the_resolved_rscript(self):
        agent = _FakeAgent("prompt")
        with mock.patch.object(adapter, "_resolve_rscript", return_value=self.RSCRIPT):
            self.assertTrue(adapter._apply_kernel_contract(agent)["appended"])
        self.assertIn(f"R is installed at {self.RSCRIPT}", agent.system_prompt)

    def test_missing_prompt_attribute_is_reported_not_raised(self):
        class NoPrompt:
            pass

        state = adapter._apply_kernel_contract(NoPrompt(), self.RSCRIPT)
        self.assertFalse(state["appended"])
        self.assertEqual(state["error"], "system_prompt_unavailable")

    def test_contract_keeps_the_verified_scientific_rules(self):
        block = adapter._kernel_contract_block(self.RSCRIPT)
        for expected in (
            "resultsNames(dds)[2]",
            "alpha = 0.10",
            "apeglm",
            "KEGG_status=NOT_AVAILABLE",
            "org.Hs.eg.db",
            "de_calls.csv",
            "~ cell + condition",
            "Rscript ./skills/",
            "network is reachable",
            "rest.kegg.jp",
        ):
            self.assertIn(expected, block)
        self.assertNotIn("{rscript}", block)
        self.assertNotIn("aeqglm", block)

    def test_contract_never_tells_the_model_to_source_a_skill_script(self):
        """Regression guard: source() cannot pass arguments to a skill script.

        skills/bulk-rnaseq-counts-to-de-deseq2/scripts/basic_workflow.R reads its
        three positional arguments with commandArgs(trailingOnly = TRUE). Under
        source() commandArgs() is empty, so the script falls back to the defaults
        counts.tsv / metadata.tsv and stop()s on a file that is not there. The
        contract must point the model at SKILL.md's "执行" invocation instead.
        """
        block = adapter._kernel_contract_block(self.RSCRIPT)
        self.assertIn("Rscript ./skills/<skillId>/scripts/<name>.R <args...>", block)
        self.assertIn('SKILL.md\'s "执行" section', block)
        self.assertNotIn("source('./skills/", block)
        self.assertNotIn('source("./skills/', block)

    def test_contract_never_claims_the_network_is_unavailable(self):
        """Regression guard: this session CAN reach KEGG.

        PersistentPythonExecutor is a bare subprocess (subprocess.run, no bwrap,
        no --unshare-net), so the executor has working egress: rest.kegg.jp
        answers 200 from inside it, and a real airway run of enrichment.R came
        back with KEGG_up=3 / KEGG_down=25 / KEGG_status=OK - the same numbers
        SKILL.md records for a networked run. Telling the model "No external
        network" makes it pre-declare KEGG_status=NOT_AVAILABLE without running
        anything, which breaks the contract's own last rule (never report a
        status you did not observe). The unavailable wording may only appear as
        the failure branch.
        """
        block = adapter._kernel_contract_block(self.RSCRIPT)
        self.assertIn("network is reachable", block)
        self.assertIn("KEGG_status=NOT_AVAILABLE", block)
        self.assertNotIn("No external network", block)
        self.assertNotIn("KEGG cannot be fetched", block)


if __name__ == "__main__":
    unittest.main()
