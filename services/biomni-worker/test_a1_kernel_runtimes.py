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


if __name__ == "__main__":
    unittest.main()
