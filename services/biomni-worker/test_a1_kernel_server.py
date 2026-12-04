r"""Tests for the flag-gated A1 kernel SSE turn route.

Run from services/biomni-worker with the pinned upstream source present:

    ..\..\.venv-a1\Scripts\python.exe -m unittest test_a1_kernel_server -v

The normal-path test uses the real upstream A1 kernel, a scripted fake LLM and
a fake worker executor. The cancellation/timeout tests use a deliberately slow
runner so the route's control-plane contract is deterministic.
"""
from __future__ import annotations

import concurrent.futures
import http.client
import io
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
UPSTREAM = ROOT / "upstream" / "biomni"
sys.path.insert(0, str(Path(__file__).resolve().parent))

import a1_kernel_adapter as adapter
import a1_kernel_contract as contract
import a1_kernel_server as server

UPSTREAM_A1_PRESENT = (UPSTREAM / "biomni" / "agent" / "a1.py").is_file()
TOKEN = "k" * 32


def _synthetic_turn(channel, raw_request):
    request = json.loads(raw_request)
    try:
        if os.name == "posix":
            os.setsid()
        server._send_turn_frame(channel, "ready", None)
        server._send_turn_frame(channel, "event", {"type": "think", "round": 0, "text": str(os.getpid())})
        os.chdir(request["directory"])
        Path("value.txt").write_text(str(request["value"]), encoding="utf-8")
        Path(request["ready"]).touch()
        peer = Path(request["peer"])
        deadline = time.monotonic() + 5
        while not peer.exists() and time.monotonic() < deadline:
            time.sleep(0.01)
        if not peer.exists():
            raise RuntimeError("fixture did not overlap")
        answer = str(int(Path("value.txt").read_text(encoding="utf-8")) + 1)
        server._send_turn_frame(channel, "result", {"answer": answer, "rounds": 1})
    finally:
        channel.close()


def _waiting_turn(channel, raw_request):
    request = json.loads(raw_request)
    if os.name == "posix":
        os.setsid()
    server._send_turn_frame(channel, "ready", None)
    Path(request["pid"]).write_text(str(os.getpid()), encoding="utf-8")
    time.sleep(30)


def _invalid_turn(channel, _request):
    if os.name == "posix":
        os.setsid()
    server._send_turn_frame(channel, "ready", None)
    channel.send_bytes(b"{")


def _oversized_turn(channel, _request):
    if os.name == "posix":
        os.setsid()
    server._send_turn_frame(channel, "ready", None)
    channel.send_bytes(b"x" * (server._MAX_TURN_FRAME + 1))


def _crashed_turn(channel, _request):
    if os.name == "posix":
        os.setsid()
    server._send_turn_frame(channel, "ready", None)
    os._exit(7)


_IPC_PROVIDER_SECRET = "fixture-private-provider-body-and-exception"


def _provider_error_turn(channel, raw_request):
    query = json.loads(raw_request)["query"]

    class APIStatusError(Exception):
        def __init__(self, status):
            super().__init__(_IPC_PROVIDER_SECRET)
            self.status_code = status
            self.body = {"error": {"code": "insufficient_balance_error", "message": _IPC_PROVIDER_SECRET}}

    def failing_turn(*_args, **_kwargs):
        if query == "fixture-text-only":
            raise RuntimeError("insufficient_balance_error " + _IPC_PROVIDER_SECRET)
        raise APIStatusError(402 if query == "fixture-balance" else 403)

    with (
        mock.patch.dict(sys.modules, {"openai": SimpleNamespace(APIStatusError=APIStatusError)}),
        mock.patch.object(server, "provider_model_from_env", return_value=object()),
        mock.patch.object(server, "_provider_executor_factory", return_value=lambda: object()),
        mock.patch.object(adapter, "run_turn", side_effect=failing_turn),
    ):
        server._provider_turn_child(channel, raw_request)


def _untrusted_failure_turn(channel, raw_request):
    if os.name == "posix":
        os.setsid()
    server._send_turn_frame(channel, "ready", None)
    query = json.loads(raw_request)["query"]
    value = ({"code": server._PROVIDER_BALANCE_CODE, "message": _IPC_PROVIDER_SECRET}
             if query == "fixture-forged-object" else _IPC_PROVIDER_SECRET)
    server._send_turn_frame(channel, "failure", value)
    channel.close()


def _turn_with_descendant(channel, raw_request):
    request = json.loads(raw_request)
    os.setsid()
    server._send_turn_frame(channel, "ready", None)
    descendant = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
    Path(request["pid"]).write_text(str(descendant.pid), encoding="utf-8")
    if request["finish"]:
        server._send_turn_frame(channel, "result", {"answer": "8", "rounds": 1})
    else:
        time.sleep(30)
    channel.close()


class IsolatedTurnProcessTest(unittest.TestCase):
    def test_spawned_provider_failure_is_allowlisted_in_sse_and_record(self):
        balance = "a1_kernel_provider_insufficient_balance"
        generic = "a1_kernel_turn_failed"
        runner = server.IsolatedProviderKernelRunner(lambda: object(), str(UPSTREAM), adapter.KernelAgentOptions())
        cases = (
            (_provider_error_turn, "fixture-balance", balance),
            (_provider_error_turn, "fixture-wrong-status", generic),
            (_provider_error_turn, "fixture-text-only", generic),
            (_untrusted_failure_turn, "fixture-unknown-code", generic),
            (_untrusted_failure_turn, "fixture-forged-object", generic),
        )
        logs = io.StringIO()
        with mock.patch.object(sys, "stderr", logs), ServerFixture(runner) as fixture:
            for target, query, code in cases:
                with self.subTest(query=query), mock.patch.object(server, "_provider_turn_child", target):
                    conn, response = fixture.open_turn({"query": query, "turnId": query})
                    try:
                        self.assertEqual(response.status, 200)
                        frames = response.read().decode("utf-8")
                    finally:
                        conn.close()
                    status, record = fixture.request("GET", "/v1/chat/a1/kernel/turn/" + query)
                    self.assertEqual(status, 200)
                    self.assertEqual(record["status"], "failed")
                    self.assertEqual(record["error"]["code"], code)
                    self.assertEqual(record["error"]["retryable"], code == generic)
                    self.assertIn("event: error", frames)
                    self.assertIn(code, frames)
                    self.assertNotIn(_IPC_PROVIDER_SECRET, frames + json.dumps(record))
        self.assertNotIn(_IPC_PROVIDER_SECRET, logs.getvalue())

    def test_child_failure_line_classifies_without_reproducing_the_message(self):
        # The journal is the only place a child's death is explained, so it has
        # to carry enough to tell a missing module from an auth rejection — and
        # it must not carry the provider's own text, which is what an SDK error
        # message contains.
        logs = io.StringIO()
        with mock.patch.object(sys, "stderr", logs):
            server._report_child_failure(OSError(13, _IPC_PROVIDER_SECRET))
            server._report_child_failure(ImportError(_IPC_PROVIDER_SECRET, name="biomni.agent"))
            server._report_child_failure(RuntimeError(_IPC_PROVIDER_SECRET))
        text = logs.getvalue()
        self.assertIn("a1_kernel_child_failed PermissionError errno=13", text)
        self.assertIn("a1_kernel_child_failed ImportError module=biomni.agent", text)
        self.assertIn("a1_kernel_child_failed RuntimeError", text)
        self.assertNotIn(_IPC_PROVIDER_SECRET, text)

    def test_concurrent_turns_have_independent_cwd_and_event_streams(self):
        original_cwd = Path.cwd()
        with tempfile.TemporaryDirectory() as root, concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            base = Path(root)
            dirs = [base / "first", base / "second"]
            for directory in dirs:
                directory.mkdir()
            events = [[], []]
            futures = [
                pool.submit(
                    server._run_isolated_turn, _synthetic_turn,
                    {"directory": str(directory), "value": index * 10,
                     "ready": str(base / f"ready-{index}"), "peer": str(base / f"ready-{1-index}")},
                    events[index].append, threading.Event(), 8,
                )
                for index, directory in enumerate(dirs)
            ]
            self.assertEqual([future.result().answer for future in futures], ["1", "11"])
            # The supervisor emits `_kernel_heartbeat` keep-alives on this same
            # callback while it waits for the child's first frame (the SSE route
            # turns them into `: kernel turn active` comments, see
            # `_kernel_heartbeat` in a1_kernel_server). A spawn slower than the
            # one-second keep-alive therefore puts a payload-free frame at index
            # 0, so read the first *transcript* frame instead of assuming the
            # stream opens with one.
            for stream in events:
                for event in stream:
                    if event.get("type") == "_kernel_heartbeat":
                        self.assertEqual(set(event), {"type"})
            transcripts = [
                [event for event in stream if event.get("type") != "_kernel_heartbeat"]
                for stream in events
            ]
            self.assertEqual([stream[0]["type"] for stream in transcripts], ["think", "think"])
            pids = [stream[0]["text"] for stream in transcripts]
            self.assertNotEqual(pids[0], pids[1])
            self.assertNotIn(str(os.getpid()), pids)
            self.assertEqual([directory.joinpath("value.txt").read_text() for directory in dirs], ["0", "10"])
        self.assertEqual(Path.cwd(), original_cwd)

    def test_cancel_before_first_model_event_reaps_child(self):
        event = threading.Event()
        with tempfile.TemporaryDirectory() as root, concurrent.futures.ThreadPoolExecutor() as pool:
            marker = Path(root) / "pid"
            future = pool.submit(server._run_isolated_turn, _waiting_turn, {"pid": str(marker)}, lambda _: None, event, 15)
            deadline = time.monotonic() + 5
            while not marker.exists() and time.monotonic() < deadline:
                time.sleep(0.01)
            self.assertTrue(marker.exists())
            event.set()
            with self.assertRaisesRegex(adapter.KernelCancelledError, "cancelled"):
                future.result(timeout=4)
            self.assertNotIn(int(marker.read_text()), [child.pid for child in server.multiprocessing.active_children()])

    @unittest.skipUnless(sys.platform.startswith("linux"), "Linux process-group fixture")
    def test_finishing_or_cancelling_stops_descendants(self):
        for finish in (True, False):
            with self.subTest(finish=finish), tempfile.TemporaryDirectory() as root, concurrent.futures.ThreadPoolExecutor() as pool:
                marker = Path(root) / "pid"
                cancelled = threading.Event()
                future = pool.submit(server._run_isolated_turn, _turn_with_descendant,
                                     {"pid": str(marker), "finish": finish}, lambda _: None, cancelled, 8)
                deadline = time.monotonic() + 4
                while not marker.exists() and time.monotonic() < deadline:
                    time.sleep(0.01)
                self.assertTrue(marker.exists())
                if finish:
                    self.assertEqual(future.result(timeout=4).answer, "8")
                else:
                    cancelled.set()
                    with self.assertRaisesRegex(adapter.KernelCancelledError, "cancelled"):
                        future.result(timeout=4)
                stat = Path("/proc") / marker.read_text() / "stat"
                deadline = time.monotonic() + 2
                while time.monotonic() < deadline:
                    try:
                        if stat.read_text().rsplit(")", 1)[1].strip().startswith("Z"):
                            break
                    except FileNotFoundError:
                        break
                    except ProcessLookupError:
                        # The descendant can exit between writing the pid file and
                        # this read, and then /proc/<pid> is gone: open(2) returns
                        # ESRCH (ProcessLookupError), not ENOENT. Treat it the same
                        # as "already reaped" instead of failing the test.
                        break
                    time.sleep(0.02)
                else:
                    self.fail("child process group still has a running descendant")

    def test_deadline_and_bad_frames_fail_without_hanging(self):
        with tempfile.TemporaryDirectory() as root:
            with self.assertRaisesRegex(adapter.KernelCancelledError, "timeout"):
                server._run_isolated_turn(_waiting_turn, {"pid": str(Path(root) / "pid")}, lambda _: None, threading.Event(), 1)
        for target in (_invalid_turn, _oversized_turn, _crashed_turn):
            with self.subTest(target=target.__name__):
                with self.assertRaisesRegex(RuntimeError, "kernel_turn_child_failed"):
                    server._run_isolated_turn(target, {}, lambda _: None, threading.Event(), 4)

    def test_idle_disconnect_cancels_and_reaps_before_any_model_event(self):
        with tempfile.TemporaryDirectory() as root:
            marker = Path(root) / "pid"

            def runner(_query, *, on_event, cancel_event, timeout_seconds, **_kwargs):
                return server._run_isolated_turn(
                    _waiting_turn, {"pid": str(marker)}, on_event, cancel_event, timeout_seconds,
                )

            with ServerFixture(runner) as fixture:
                connection, response = fixture.open_turn({
                    "query": "7 + 1", "conversationId": "fixture",
                    "turnId": "turn-idle-abort", "timeoutSeconds": 8,
                })
                self.assertEqual(response.status, 200)
                self.assertEqual(response.readline(), b": kernel turn active\n")
                self.assertEqual(response.readline(), b"\n")
                # The comment above is the supervisor's one-second keep-alive, not a
                # child frame: `_run_isolated_turn` fires `_kernel_heartbeat` on the
                # same callback while the child is still importing, and the SSE route
                # turns it into this comment. So poll for the pid file instead of
                # assuming the child already got there — on a loaded runner the spawn
                # outlives the first keep-alive.
                marker_deadline = time.monotonic() + 5
                while not marker.exists() and time.monotonic() < marker_deadline:
                    time.sleep(0.01)
                self.assertTrue(marker.exists())
                response.fp.raw._sock.shutdown(socket.SHUT_RDWR)
                response.close()
                connection.close()
                deadline = time.monotonic() + 5
                while fixture.store.get("turn-idle-abort")["status"] not in {"cancelled", "failed"} and time.monotonic() < deadline:
                    time.sleep(0.02)
                record = fixture.store.get("turn-idle-abort")
                self.assertEqual(record["status"], "cancelled")
                self.assertEqual(record["events"], [])
                self.assertNotIn(int(marker.read_text()), [child.pid for child in server.multiprocessing.active_children()])

    def test_parent_closes_exact_http_session_after_child_cancellation(self):
        factory = server.HttpExecutorFactory({
            "BIOMNI_A1_KERNEL_HTTP_URL": "http://127.0.0.1:1",
            "BIOMNI_CHAT_A1_TOKEN": TOKEN,
        })
        runner = server.IsolatedProviderKernelRunner(factory, None, adapter.KernelAgentOptions())
        with (
            mock.patch.object(server, "_run_isolated_turn", side_effect=adapter.KernelCancelledError("cancelled")) as run,
            mock.patch.object(adapter.HttpChatSandboxExecutor, "close", autospec=True, return_value=True) as close,
        ):
            with self.assertRaises(adapter.KernelCancelledError):
                runner("7 + 1", history=[], on_event=lambda _: None, cancel_event=threading.Event(),
                       timeout_seconds=5, conversation_id="fixture", input_files=[], work_dir=".")
            self.assertEqual(run.call_args.args[1]["workerSession"], close.call_args.args[0].session_id)
            close.assert_called_once()
            self.assertTrue(close.call_args.kwargs["force"])

@unittest.skipUnless(UPSTREAM_A1_PRESENT, "pinned upstream source is not present")
class IsolatedProviderIntegrationTest(unittest.TestCase):
    def test_pinned_graph_streams_using_the_existing_loopback_worker_protocol(self):
        try:
            import langchain_openai  # noqa: F401
            import langgraph  # noqa: F401
        except ImportError as error:
            self.skipTest(str(error))

        calls = []

        class Loopback(BaseHTTPRequestHandler):
            def reply(self, data):
                encoded = json.dumps(data).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(encoded)))
                self.end_headers()
                self.wfile.write(encoded)

            def do_POST(self):
                payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                calls.append((self.path, payload))
                if self.path == "/v1/chat/completions":
                    completed = any(item[0] == "/v1/chat/a1/exec" for item in calls)
                    reply = "<solution>8</solution>" if completed else "<execute>print(7 + 1)</execute>"
                    self.reply({"id": "fixture", "object": "chat.completion", "model": "fixture-model",
                                "choices": [{"index": 0, "finish_reason": "stop",
                                             "message": {"role": "assistant", "content": reply}}]})
                elif self.path == "/v1/chat/a1/exec":
                    self.reply({"status": "completed", "text": "8"})
                else:
                    self.send_error(404)

            def do_DELETE(self):
                calls.append((self.path, {}))
                self.reply({"closed": True})

            def log_message(self, *_args):
                pass

        httpd = ThreadingHTTPServer(("127.0.0.1", 0), Loopback)
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            endpoint = f"http://127.0.0.1:{httpd.server_address[1]}"
            env = {"BIOMNI_A1_KERNEL_PROVIDER": "openai-compatible", "DEEPSEEK_BASE_URL": endpoint + "/v1",
                   "DEEPSEEK_API_KEY": TOKEN, "DEEPSEEK_MODEL": "fixture-model",
                   "BIOMNI_A1_KERNEL_EXECUTOR": "http", "BIOMNI_A1_KERNEL_HTTP_URL": endpoint,
                   "BIOMNI_CHAT_A1_TOKEN": TOKEN, "NO_PROXY": "127.0.0.1",
                   "HTTP_PROXY": "", "HTTPS_PROXY": "", "ALL_PROXY": ""}
            runner = server.IsolatedProviderKernelRunner(
                server.HttpExecutorFactory(env), str(UPSTREAM),
                adapter.KernelAgentOptions(use_tool_retriever=False),
            )
            with mock.patch.dict(os.environ, env), tempfile.TemporaryDirectory() as root:
                events = []
                result = runner("Add seven and one.", history=[{"role": "user", "content": "Earlier harmless question"}],
                                on_event=events.append, cancel_event=threading.Event(),
                                timeout_seconds=15, conversation_id="fixture", input_files=[], work_dir=root)
            self.assertEqual(result.answer, "8")
            self.assertIn("execute", [event["type"] for event in events])
            observations = [event["text"] for event in events if event["type"] == "observation"]
            self.assertEqual(observations, ["8"])
            model_requests = [payload for path, payload in calls if path == "/v1/chat/completions"]
            self.assertIn("Earlier harmless question", json.dumps(model_requests[0]["messages"]))
            executions = [payload for path, payload in calls if path == "/v1/chat/a1/exec"]
            self.assertEqual(len(executions), 1)
            self.assertEqual(executions[0]["code"], "print(7 + 1)")
            self.assertEqual(calls[-1][0], "/v1/chat/a1/session/" + executions[0]["sessionId"])
        finally:
            httpd.shutdown()
            httpd.server_close()
            thread.join(timeout=2)


class ProviderPersistentLifecycleTest(unittest.TestCase):
    def test_namespace_is_per_turn_and_released_without_changing_history(self):
        factory = server._provider_executor_factory({"BIOMNI_A1_KERNEL_EXECUTOR": "persistent"})
        runner = server.ProviderKernelRunner(None, factory)
        history = [{"role": "user", "content": "Earlier question"}, {"role": "assistant", "content": "Earlier reply"}]
        executors = []

        def run(query, *, executor, history: list, **_kwargs):
            self.assertEqual(history[0]["content"], "Earlier question")
            self.assertEqual(history[1]["content"], "Earlier reply")
            self.assertEqual(executor.namespace, {})
            executors.append(executor)
            self.assertTrue(executor.execute("fixture_value = 6")["ok"])
            result = executor.execute("print(fixture_value * 7)")
            self.assertEqual(result["stdout"].strip(), "42")
            if query == "fail":
                raise RuntimeError("synthetic turn failure")
            return result

        with tempfile.TemporaryDirectory() as work_dir:
            kwargs = dict(history=history, on_event=lambda event: None, cancel_event=threading.Event(),
                          timeout_seconds=1, conversation_id="fixture", input_files=[], work_dir=work_dir)
            with mock.patch("a1_kernel_server.kernel.run_turn", side_effect=run):
                runner("complete", **kwargs)
                self.assertEqual(executors[0].namespace, {})
                with self.assertRaisesRegex(RuntimeError, "synthetic turn failure"):
                    runner("fail", **kwargs)
                self.assertEqual(executors[1].namespace, {})
        self.assertIsNot(executors[0], executors[1])


class FakeWorker:
    def __init__(self, text: str = "42\n"):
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


def read_sse(response) -> list[tuple[str, dict]]:
    frames: list[tuple[str, dict]] = []
    event = "message"
    data: list[str] = []
    while True:
        line = response.readline()
        if not line:
            break
        text = line.decode("utf-8", "replace").rstrip("\r\n")
        if text.startswith("event:"):
            event = text[6:].strip()
        elif text.startswith("data:"):
            data.append(text[5:].strip())
        elif text == "":
            if data:
                frames.append((event, json.loads("\n".join(data))))
            event = "message"
            data = []
    if data:
        frames.append((event, json.loads("\n".join(data))))
    return frames


class ServerFixture:
    def __init__(self, runner, *, enabled: bool = True, input_max_bytes: int | None = None):
        self.config = server.KernelServerConfig(
            token=TOKEN,
            host="127.0.0.1",
            port=0,
            max_turns=16,
            max_active=4,
            default_timeout_seconds=30,
            enabled=enabled,
            **({} if input_max_bytes is None else {"input_max_bytes": input_max_bytes}),
        )
        self.store = server.TurnStore(self.config.max_turns)
        self.runtime = server.TurnRuntime(self.config.max_active)
        self.httpd = None
        self.thread = None
        self.port = 0
        self.runner = runner
        self._tmp = tempfile.TemporaryDirectory()
        self.work_root = Path(self._tmp.name)
        self._env_patch = None

    def __enter__(self):
        # A5-b: each fixture gets its own WORK_DIR so conversation subtrees never
        # touch a real kernel host path.
        self._env_patch = mock.patch.dict(
            os.environ, {"BIOMNI_A1_KERNEL_WORK_DIR": str(self.work_root)}
        )
        self._env_patch.start()
        self.httpd = server.ThreadingHTTPServer(
            ("127.0.0.1", 0),
            server.make_handler(self.config, self.store, self.runtime, self.runner),
        )
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        self.thread.start()
        return self

    def __exit__(self, exc_type, exc, tb):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=5)
        self._env_patch.stop()
        self._tmp.cleanup()

    def request(self, method: str, path: str, body=None, token: str | None = TOKEN, timeout: float = 10.0):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=timeout)
        headers = {}
        if token is not None:
            headers["Authorization"] = "Bearer " + token
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        try:
            connection.request(method, path, body=data, headers=headers)
            response = connection.getresponse()
            raw = response.read()
            payload = json.loads(raw) if raw else None
            return response.status, payload
        finally:
            connection.close()

    def open_turn(self, body: dict, token: str | None = TOKEN, timeout: float = 600.0):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=timeout)
        headers = {"Content-Type": "application/json"}
        if token is not None:
            headers["Authorization"] = "Bearer " + token
        connection.request("POST", "/v1/chat/a1/kernel/turn", body=json.dumps(body).encode("utf-8"), headers=headers)
        response = connection.getresponse()
        return connection, response


class KernelContractTest(unittest.TestCase):
    def test_http_cli_resolves_source_and_timeout_once(self):
        defaults = adapter.UpstreamConfigDefaults(
            llm="fixture", temperature=0.7, timeout_seconds=712,
            use_tool_retriever=True, commercial_mode=False, source=None, sha256="a" * 64,
        )
        base = ["--enable-upstream-kernel", "--query", "hello", "--responses", "[]",
                "--executor", "http", "--http-url", "http://127.0.0.1:9",
                "--http-token", TOKEN]
        for extra, overrides, expected_root, expected_timeout in (
            ([], {}, "environment-root", 712),
            ([], {"BIOMNI_TIMEOUT_SECONDS": "456"}, "environment-root", 456),
            ([], {"BIOMNI_TIMEOUT_SECONDS": "456", "BIOMNI_A1_KERNEL_TIMEOUT_SECONDS": "789"}, "environment-root", 789),
            (["--timeout-seconds", "123"], {"BIOMNI_TIMEOUT_SECONDS": "456"}, "environment-root", 123),
            (["--upstream-root", "explicit-root"], {}, "explicit-root", 712),
        ):
            with self.subTest(extra=extra), mock.patch.dict(os.environ, {
                "BIOMNI_A1_KERNEL_UPSTREAM_ROOT": "environment-root",
                **overrides,
            }, clear=True), mock.patch.object(adapter.UpstreamConfigDefaults, "load", return_value=defaults) as load, \
                    mock.patch.object(adapter, "run_turn") as run, mock.patch("sys.stdout", new_callable=io.StringIO):
                run.return_value.to_dict.return_value = {"ok": True}
                self.assertEqual(adapter.main(base + extra), 0)
                load.assert_called_once_with(expected_root)
                self.assertEqual(run.call_args.kwargs["upstream_root"], expected_root)
                self.assertEqual(run.call_args.kwargs["timeout_seconds"], expected_timeout)
                self.assertEqual(run.call_args.kwargs["executor"].timeout_seconds, expected_timeout)

    def test_cli_rejects_invalid_timeout_override_before_running(self):
        args = ["--enable-upstream-kernel", "--query", "hello"]
        for override in ("private-marker", "0", "3601"):
            with self.subTest(override=override), mock.patch.dict(os.environ, {"BIOMNI_TIMEOUT_SECONDS": override}, clear=True), \
                    mock.patch.object(adapter, "run_turn") as run, mock.patch("sys.stderr", new_callable=io.StringIO) as stderr:
                self.assertEqual(adapter.main(args), 2)
                self.assertEqual(json.loads(stderr.getvalue()), {"error": "a1_kernel_timeout_invalid"})
                run.assert_not_called()

    def test_adapter_events_map_to_existing_a1_stream_shape(self):
        self.assertEqual(
            contract.map_kernel_event({"type": "think", "round": 0, "text": "plan"}),
            {"type": "thinking", "round": 0, "text": "plan"},
        )
        self.assertEqual(
            contract.map_kernel_event({"type": "execute", "round": 1, "code": "print(1)"}),
            {"type": "execute", "round": 1, "code": "print(1)"},
        )
        self.assertEqual(
            contract.map_kernel_event({"type": "observation", "round": 1, "text": "1\n"}),
            {"type": "observation", "round": 1, "text": "1\n"},
        )
        self.assertEqual(
            contract.map_kernel_event({"type": "solution", "round": 2, "text": "one"}),
            {"type": "solution", "round": 2, "text": "one"},
        )
        self.assertEqual(
            contract.map_kernel_event({"type": "parse_error", "round": 0, "text": "no_tags"}),
            {"type": "parse_error", "round": 0, "text": "no_tags"},
        )
        self.assertIsNone(contract.map_kernel_event({"type": "unknown", "round": 0}))
        self.assertIsNone(contract.map_kernel_event({"type": "think", "round": -1}))

    def test_request_validation_and_sse_frame(self):
        request = contract.validate_turn_request(
            {
                "conversationId": "conv-1",
                "query": "hello",
                "turnId": "turn-1",
                "history": [{"role": "user", "content": "earlier"}],
                "timeoutSeconds": 30,
            }
        )
        self.assertEqual(request["conversationId"], "conv-1")
        self.assertEqual(request["turnId"], "turn-1")
        self.assertEqual(request["history"][0]["role"], "user")
        self.assertEqual(request["timeoutSeconds"], 30)
        frame = contract.sse_frame("a1", {"type": "thinking", "round": 0, "text": "hi"})
        self.assertTrue(frame.startswith(b"event: a1\ndata: "))
        self.assertTrue(frame.endswith(b"\n\n"))
        with self.assertRaises(contract.KernelRequestError):
            contract.validate_turn_request({"query": ""})
        with self.assertRaises(contract.KernelRequestError):
            contract.validate_turn_request({"query": "x", "history": [{"role": "system", "content": "x"}]})

    def test_server_config_is_flag_and_token_gated(self):
        with self.assertRaises(server.KernelServerDisabled):
            server.KernelServerConfig.from_env({})
        with self.assertRaises(server.KernelServerDisabled):
            server.KernelServerConfig.from_env({adapter.FLAG_ENV: "upstream"})
        config = server.KernelServerConfig.from_env(
            {adapter.FLAG_ENV: "upstream", "BIOMNI_CHAT_A1_TOKEN": TOKEN}
        )
        self.assertTrue(config.enabled)
        self.assertEqual(config.token, TOKEN)
        # Kernel-side defaults are explicit; see KernelAgentOptions.
        self.assertTrue(config.agent_options.use_tool_retriever)
        self.assertFalse(config.agent_options.commercial_mode)
        self.assertFalse(config.agent_options.self_critic)
        self.assertEqual(config.agent_options.test_time_scale_round, 0)

    def test_config_reads_upstream_defaults_without_running_source_or_disclosing_secrets(self):
        with tempfile.TemporaryDirectory() as root:
            package = Path(root) / "biomni"
            package.mkdir()
            (package / "config.py").write_text(
                "raise AssertionError('do not import config')\n"
                "class BiomniConfig:\n"
                "    llm: str = 'fixture-model'\n"
                "    source: str | None = None\n"
                "    temperature: float = 0.4\n"
                "    timeout_seconds: int = 712\n"
                "    use_tool_retriever: bool = False\n"
                "    commercial_mode: bool = True\n",
                encoding="utf-8",
            )
            env = {adapter.FLAG_ENV: "upstream", "BIOMNI_CHAT_A1_TOKEN": TOKEN,
                   "BIOMNI_A1_KERNEL_UPSTREAM_ROOT": root}
            config = server.KernelServerConfig.from_env(env)
            self.assertEqual(config.default_timeout_seconds, 712)
            self.assertEqual(adapter.kernel_temperature(env), 0.4)
            self.assertFalse(config.agent_options.use_tool_retriever)
            self.assertTrue(config.agent_options.commercial_mode)
            self.assertRegex(config.config_sources["upstreamConfigSha256"], r"^[a-f0-9]{64}$")
            self.assertEqual({key: value for key, value in config.config_sources.items() if key != "upstreamConfigSha256"}, {
                "upstreamConfig": "configured-source", "timeout": "upstream",
                "useToolRetriever": "upstream", "commercialMode": "upstream",
            })
            overridden = server.KernelServerConfig.from_env({
                **env, "BIOMNI_TIMEOUT_SECONDS": "800", "BIOMNI_USE_TOOL_RETRIEVER": "false",
                "BIOMNI_A1_KERNEL_USE_TOOL_RETRIEVER": "true", "BIOMNI_COMMERCIAL_MODE": "false",
            })
            self.assertEqual(overridden.default_timeout_seconds, 800)
            self.assertTrue(overridden.agent_options.use_tool_retriever)
            self.assertFalse(overridden.agent_options.commercial_mode)
            self.assertEqual(overridden.config_sources["timeout"], "deployment")
            self.assertNotIn(TOKEN, json.dumps(overridden.config_sources))

    def test_malformed_upstream_source_has_stable_startup_error(self):
        valid = (
            "class BiomniConfig:\n"
            "    llm: str = 'fixture-model'\n"
            "    source: str | None = None\n"
            "    temperature: float = 0.4\n"
            "    timeout_seconds: int = 712\n"
            "    use_tool_retriever: bool = False\n"
            "    commercial_mode: bool = True\n"
        )
        variants = {
            "missing": valid.replace("    llm: str = 'fixture-model'\n", ""),
            "wrong-type": valid.replace("timeout_seconds: int = 712", "timeout_seconds: int = '712'"),
            "nonliteral": valid.replace("temperature: float = 0.4", "temperature: float = float('0.4')"),
        }
        with tempfile.TemporaryDirectory() as root:
            package = Path(root) / "biomni"
            package.mkdir()
            env = {adapter.FLAG_ENV: "upstream", "BIOMNI_CHAT_A1_TOKEN": TOKEN,
                   "BIOMNI_A1_KERNEL_UPSTREAM_ROOT": root}
            for scenario, source in variants.items():
                with self.subTest(scenario=scenario):
                    (package / "config.py").write_text(source, encoding="utf-8")
                    with self.assertRaisesRegex(server.KernelServerDisabled, "^a1_kernel_upstream_config_unavailable$"):
                        server.KernelServerConfig.from_env(env)

    def test_provider_profile_and_explicit_override_without_model_network(self):
        fake_provider = mock.Mock()
        provider_module = mock.Mock(ChatOpenAI=fake_provider)
        defaults = adapter.UpstreamConfigDefaults.load()
        with mock.patch.dict(sys.modules, {"langchain_openai": provider_module}):
            sources = {}
            env = {"BIOMNI_A1_KERNEL_PROVIDER": "openai-compatible", "BIOMNI_CUSTOM_API_KEY": TOKEN,
                   "BIOMNI_CUSTOM_BASE_URL": "https://models.example.invalid"}
            server.provider_model_from_env(env, upstream_defaults=defaults, config_sources=sources)
            self.assertEqual(fake_provider.call_args.kwargs["model"], defaults.llm)
            self.assertEqual(fake_provider.call_args.kwargs["temperature"], defaults.temperature)
            self.assertEqual(sources["model"], "upstream")
            server.provider_model_from_env({
                **env, "BIOMNI_LLM_MODEL": "deployment-model", "BIOMNI_TEMPERATURE": "0.5",
            }, upstream_defaults=defaults, config_sources=sources)
            self.assertEqual(fake_provider.call_args.kwargs["model"], "deployment-model")
            self.assertEqual(fake_provider.call_args.kwargs["temperature"], 0.5)
            self.assertEqual(sources["model"], "deployment")
            server.provider_model_from_env({
                "BIOMNI_A1_KERNEL_PROVIDER": "deepseek", "DEEPSEEK_API_KEY": TOKEN,
            }, upstream_defaults=defaults, config_sources=sources)
            self.assertEqual(fake_provider.call_args.kwargs["model"], "deepseek-chat")
            self.assertEqual(sources["model"], "provider-profile")
            del env["BIOMNI_CUSTOM_BASE_URL"]
            with self.assertRaisesRegex(server.KernelServerDisabled, "provider_endpoint_missing"):
                server.provider_model_from_env(env, upstream_defaults=defaults, config_sources=sources)
            self.assertEqual(fake_provider.call_count, 3)

    def test_invalid_provider_temperature_is_redacted_at_startup(self):
        env = {adapter.FLAG_ENV: "upstream", "BIOMNI_CHAT_A1_TOKEN": TOKEN,
               "BIOMNI_A1_KERNEL_PROVIDER": "deepseek", "DEEPSEEK_API_KEY": TOKEN,
               "BIOMNI_TEMPERATURE": "private-marker"}
        provider = mock.Mock()
        with mock.patch.dict(os.environ, env, clear=True), \
                mock.patch.dict(sys.modules, {"langchain_openai": mock.Mock(ChatOpenAI=provider)}), \
                mock.patch("sys.stderr", new_callable=io.StringIO) as stderr:
            self.assertEqual(server.main([]), 2)
            self.assertEqual(json.loads(stderr.getvalue()), {"error": "a1_kernel_temperature_invalid"})
            provider.assert_not_called()

    def test_input_max_env_matches_the_client_rule(self):
        # src/lib/agent/biomni/a1-kernel-transport.ts `kernelInputMaxBytes` is
        # the other reader: plain digits only, invalid ignored, above-cap
        # clamped. The kernel must never refuse to start on a value the client
        # treats as "use the default".
        base = {adapter.FLAG_ENV: "upstream", "BIOMNI_CHAT_A1_TOKEN": TOKEN}
        for raw in ("", "0", "-5", "abc", "1e3", "1.5", "0x100", "  ", "64MiB"):
            with self.subTest(raw=raw):
                config = server.KernelServerConfig.from_env({**base, server._INPUT_MAX_ENV: raw})
                self.assertEqual(config.input_max_bytes, server.MAX_INPUT_BYTES)
        config = server.KernelServerConfig.from_env({**base, server._INPUT_MAX_ENV: "4194304"})
        self.assertEqual(config.input_max_bytes, 4 * 1024 * 1024)
        for raw in (str(server.MAX_INPUT_BYTES), str(server.MAX_INPUT_BYTES + 1), "9999999999"):
            with self.subTest(raw=raw):
                config = server.KernelServerConfig.from_env({**base, server._INPUT_MAX_ENV: raw})
                self.assertEqual(config.input_max_bytes, server.MAX_INPUT_BYTES)

    def test_server_config_parses_upstream_passthrough_from_env(self):
        config = server.KernelServerConfig.from_env(
            {
                adapter.FLAG_ENV: "upstream",
                "BIOMNI_CHAT_A1_TOKEN": TOKEN,
                "BIOMNI_A1_KERNEL_TIMEOUT_SECONDS": "900",
                "BIOMNI_A1_KERNEL_USE_TOOL_RETRIEVER": "true",
                "BIOMNI_A1_KERNEL_COMMERCIAL_MODE": "true",
                "BIOMNI_A1_KERNEL_SELF_CRITIC": "true",
                "BIOMNI_A1_KERNEL_TEST_TIME_SCALE_ROUND": "2",
                "BIOMNI_A1_KERNEL_CONVERSATION_EXPORT_DIR": "/var/lib/biomni-kernel/exports",
            }
        )
        self.assertEqual(config.default_timeout_seconds, 900)
        self.assertTrue(config.agent_options.use_tool_retriever)
        self.assertTrue(config.agent_options.commercial_mode)
        self.assertTrue(config.agent_options.self_critic)
        self.assertEqual(config.agent_options.test_time_scale_round, 2)
        self.assertEqual(config.agent_options.conversation_export_dir, "/var/lib/biomni-kernel/exports")

    def test_server_config_rejects_invalid_passthrough(self):
        with self.assertRaises(server.KernelServerDisabled) as caught:
            server.KernelServerConfig.from_env(
                {
                    adapter.FLAG_ENV: "upstream",
                    "BIOMNI_CHAT_A1_TOKEN": TOKEN,
                    "BIOMNI_A1_KERNEL_COMMERCIAL_MODE": "sometimes",
                }
            )
        self.assertEqual(str(caught.exception), "a1_kernel_commercial_mode_invalid")

    def test_turn_request_falls_back_to_server_default_timeout(self):
        request = contract.validate_turn_request({"query": "hello"}, default_timeout_seconds=840)
        self.assertEqual(request["timeoutSeconds"], 840)
        # A client-supplied value still wins.
        request = contract.validate_turn_request(
            {"query": "hello", "timeoutSeconds": 30}, default_timeout_seconds=840
        )
        self.assertEqual(request["timeoutSeconds"], 30)
        with self.assertRaises(contract.KernelRequestError):
            contract.validate_turn_request({"query": "hello"}, default_timeout_seconds=0)


@unittest.skipUnless(UPSTREAM_A1_PRESENT, "pinned upstream/biomni source is not present")
class KernelServerTurnTest(unittest.TestCase):
    def _real_runner(self, worker: FakeWorker):
        def runner(query, *, history, on_event, cancel_event, timeout_seconds, conversation_id, input_files, work_dir, project_context=""):
            return adapter.run_turn(
                query,
                [
                    "<think>Compute the product.</think><execute>print(6 * 7)</execute>",
                    "<think>The observation shows 42.</think><solution>The answer is 42.</solution>",
                ],
                executor=worker,
                upstream_root=UPSTREAM,
                work_dir=work_dir,
                enabled=True,
                timeout_seconds=timeout_seconds,
                history=history,
                on_event=on_event,
                cancel_event=cancel_event,
                input_files=input_files,
            )

        return runner

    def test_turn_streams_ordered_a1_events_and_persists_shape(self):
        worker = FakeWorker("42\n")
        with ServerFixture(self._real_runner(worker)) as fixture:
            connection, response = fixture.open_turn(
                {
                    "conversationId": "conv-1",
                    "query": "What is 6 * 7?",
                    "turnId": "turn-normal",
                    "history": [
                        {"role": "user", "content": "earlier question"},
                        {"role": "assistant", "content": "earlier answer"},
                    ],
                }
            )
            try:
                frames = read_sse(response)
            finally:
                connection.close()

            names = [name for name, _ in frames]
            self.assertEqual(names, ["a1", "a1", "a1", "a1", "a1", "reply", "done"])
            events = [payload for name, payload in frames if name == "a1"]
            self.assertEqual(
                [event["type"] for event in events],
                ["thinking", "execute", "observation", "thinking", "solution"],
            )
            self.assertEqual(events[0]["text"], "Compute the product.")
            self.assertEqual(events[1]["code"].strip(), "print(6 * 7)")
            self.assertEqual(events[2]["text"].strip(), "42")
            self.assertEqual(events[3]["text"], "The observation shows 42.")
            self.assertEqual(events[4]["text"], "The answer is 42.")

            reply = next(payload for name, payload in frames if name == "reply")
            self.assertEqual(reply, {"reply": "The answer is 42."})
            done = next(payload for name, payload in frames if name == "done")
            self.assertEqual(done["conversationId"], "conv-1")
            self.assertEqual(done["turnId"], "turn-normal")
            self.assertEqual(done["mode"], "biomni-a1-kernel")
            self.assertEqual(done["rounds"], 2)

            self.assertEqual(len(worker.calls), 1)
            self.assertEqual(worker.calls[0]["code"].strip(), "print(6 * 7)")

            status, record = fixture.request("GET", "/v1/chat/a1/kernel/turn/turn-normal")
            self.assertEqual(status, 200)
            self.assertEqual(record["status"], "completed")
            self.assertEqual(record["reply"], "The answer is 42.")
            self.assertEqual(record["history"][0]["content"], "earlier question")
            self.assertEqual([event["type"] for event in record["events"]], [event["type"] for event in events])
            self.assertEqual(record["mode"], "biomni-a1-kernel")

    def test_cancel_endpoint_stops_the_stream_and_marks_cancelled(self):
        started = threading.Event()

        def runner(query, *, history, on_event, cancel_event, timeout_seconds, conversation_id, input_files, work_dir, project_context=""):
            on_event({"type": "think", "round": 0, "text": "waiting"})
            on_event({"type": "execute", "round": 0, "code": "sleep(30)"})
            started.set()
            cancel_event.wait(5)
            raise adapter.KernelCancelledError("cancelled")

        with ServerFixture(runner) as fixture:
            frames: list[tuple[str, dict]] = []

            def consume() -> None:
                connection, response = fixture.open_turn(
                    {"conversationId": "conv-cancel", "query": "cancel me", "turnId": "turn-cancel"}
                )
                try:
                    frames.extend(read_sse(response))
                finally:
                    connection.close()

            reader = threading.Thread(target=consume, daemon=True)
            reader.start()
            self.assertTrue(started.wait(3))
            status, cancelled = fixture.request("DELETE", "/v1/chat/a1/kernel/turn/turn-cancel")
            self.assertEqual(status, 200)
            self.assertTrue(cancelled["cancelled"])
            reader.join(timeout=10)
            self.assertFalse(reader.is_alive())

            self.assertEqual([name for name, _ in frames], ["a1", "a1", "error"])
            error = frames[-1][1]
            self.assertEqual(error["code"], "turn_cancelled")
            status, record = fixture.request("GET", "/v1/chat/a1/kernel/turn/turn-cancel")
            self.assertEqual(status, 200)
            self.assertEqual(record["status"], "cancelled")
            self.assertEqual(record["error"]["code"], "turn_cancelled")

    def test_timeout_marks_turn_timeout(self):
        def runner(query, *, history, on_event, cancel_event, timeout_seconds, conversation_id, input_files, work_dir, project_context=""):
            on_event({"type": "think", "round": 0, "text": "slow"})
            cancel_event.wait(5)
            raise adapter.KernelCancelledError("cancelled")

        with ServerFixture(runner) as fixture:
            connection, response = fixture.open_turn(
                {
                    "conversationId": "conv-timeout",
                    "query": "timeout me",
                    "turnId": "turn-timeout",
                    "timeoutSeconds": 1,
                }
            )
            try:
                frames = read_sse(response)
            finally:
                connection.close()
            self.assertEqual([name for name, _ in frames], ["a1", "error"])
            self.assertEqual(frames[-1][1]["code"], "turn_timeout")
            status, record = fixture.request("GET", "/v1/chat/a1/kernel/turn/turn-timeout")
            self.assertEqual(status, 200)
            self.assertEqual(record["status"], "timeout")
            self.assertEqual(record["error"]["code"], "turn_timeout")


class KernelServerBoundaryTest(unittest.TestCase):
    def test_structured_provider_balance_error_is_the_only_sanitized_classification(self):
        sensitive = "fixture-secret-provider-response"

        class ProviderError(Exception):
            def __init__(self, status, detail):
                super().__init__(sensitive)
                self.status_code = status
                self.body = detail

        provider = SimpleNamespace(APIStatusError=ProviderError)
        normal = "a1_kernel_turn_failed"
        balance = "a1_kernel_provider_insufficient_balance"
        for cause, expected in (
            (ProviderError(402, {"error": {"code": "insufficient_balance_error", "message": sensitive}}), balance),
            (ProviderError(402, {"code": "insufficient_balance_error", "message": sensitive}), balance),
            # DeepSeek's own envelope: the funding fact sits in `type`, while
            # `code` says `invalid_request_error`. This is the shape that
            # reached production and was reported as "model unavailable".
            (ProviderError(402, {"error": {"type": "insufficient_balance_error",
                                           "code": "invalid_request_error",
                                           "message": sensitive}}), balance),
            (ProviderError(402, {"code": "other_error", "message": sensitive}), normal),
            (ProviderError(400, {"type": "invalid_request_error", "message": sensitive}), normal),
            (RuntimeError("insufficient_balance_error " + sensitive), normal),
        ):
            with self.subTest(status=getattr(cause, "status_code", None), expected=expected):
                def runner(*_args, **_kwargs):
                    raise cause

                logs = io.StringIO()
                with (mock.patch.dict(sys.modules, {"openai": provider}), mock.patch.object(sys, "stderr", logs),
                      ServerFixture(runner) as fixture):
                    conn, response = fixture.open_turn({"query": "7 + 1", "turnId": "turn-balance"})
                    try:
                        data = response.read().decode("utf-8")
                    finally:
                        conn.close()
                    _, record = fixture.request("GET", "/v1/chat/a1/kernel/turn/turn-balance")
                self.assertIn("event: error", data)
                self.assertEqual(record["error"]["code"], expected)
                self.assertEqual(record["error"]["retryable"], expected == normal)
                self.assertIn(expected, logs.getvalue())
                self.assertIn(type(cause).__name__, logs.getvalue())
                self.assertRegex(logs.getvalue(), r"test_a1_kernel_server.py:[0-9]+:runner")
                self.assertNotIn(sensitive, data + json.dumps(record) + logs.getvalue())

    def test_auth_validation_unknown_turn_and_disabled_route(self):
        runner = lambda query, **kwargs: None  # noqa: E731 - never called by these cases
        with ServerFixture(runner) as fixture:
            status, payload = fixture.request("POST", "/v1/chat/a1/kernel/turn", {"query": "x"}, token=None)
            self.assertEqual(status, 401)
            self.assertEqual(payload["code"], "unauthorized")
            status, payload = fixture.request("GET", "/v1/chat/a1/kernel/turn/missing")
            self.assertEqual(status, 404)
            self.assertEqual(payload["code"], "kernel_turn_not_found")
            status, payload = fixture.request("POST", "/v1/chat/a1/kernel/turn", {"query": ""})
            self.assertEqual(status, 422)
            self.assertEqual(payload["code"], "kernel_query_invalid")
            status, payload = fixture.request("GET", "/healthz", token=None)
            self.assertEqual(status, 200)
            self.assertEqual(payload["mode"], "biomni-a1-kernel")
            status, payload = fixture.request("GET", "/health", token=None)
            self.assertEqual(status, 200)
            self.assertEqual(payload["status"], "ok")
            self.assertEqual(payload["mode"], "biomni-a1-kernel")

        with ServerFixture(runner, enabled=False) as fixture:
            status, payload = fixture.request("POST", "/v1/chat/a1/kernel/turn", {"query": "x"})
            self.assertEqual(status, 404)
            self.assertEqual(payload["code"], "not_found")


if __name__ == "__main__":
    unittest.main()
