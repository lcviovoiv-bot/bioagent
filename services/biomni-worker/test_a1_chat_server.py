from __future__ import annotations

import http.client
import json
import signal
import socket
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch

from a1_chat_server import _MAX_BODY, ChatConfig, ChatRuntime, close_sessions, make_handler
from a1_chat_sessions import ChatSessionError, ChatSessions
from a1_kernel_adapter import HttpChatSandboxExecutor, KernelCancelledError
from a1_kernel_server import HttpExecutorFactory, ProviderKernelRunner

TOKEN = "k" * 32
VALID = {"sessionId": "c1", "language": "python", "code": "print(1)", "timeoutSeconds": 600}


def wait_for(predicate, timeout: float = 5.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(0.01)
    return False


def raising(error: BaseException):
    def behavior(*_args):
        raise error

    return behavior


class FakeSandbox:
    def __init__(self, session_id: str, max_calls: int, behavior=None):
        self.session_id = session_id
        self.max_calls = max_calls
        self.behavior = behavior
        self.calls: list[tuple[str, str, int]] = []
        self.closed = False

    def execute(self, language: str, code: str, timeout_seconds: int = 600) -> dict:
        self.calls.append((language, code, timeout_seconds))
        if self.behavior is not None:
            return self.behavior(language, code, timeout_seconds)
        return {"status": "completed", "text": f"{self.session_id}:{code}"}

    def close(self) -> None:
        self.closed = True


class ChatHttpTest(unittest.TestCase):
    def setUp(self) -> None:
        self.config = ChatConfig()
        self.config.token = TOKEN
        self.created: list[FakeSandbox] = []
        self.behavior = None
        self.sessions = ChatSessions(self._factory, max_sessions=4, idle_seconds=60, max_calls=10)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.config, self.sessions))
        self.server.daemon_threads = True
        self.host, self.port = self.server.server_address
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        self.thread.start()

    def _factory(self, session_id: str, max_calls: int) -> FakeSandbox:
        sandbox = FakeSandbox(session_id, max_calls, self.behavior)
        self.created.append(sandbox)
        return sandbox

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)
        self.sessions.shutdown()

    def request(self, method: str, path: str, *, body=None, token=TOKEN, headers=None):
        connection = http.client.HTTPConnection(self.host, self.port, timeout=5)
        try:
            request_headers = {}
            if token is not None:
                request_headers["Authorization"] = "Bearer " + token
            request_headers.update(headers or {})
            data = None
            if body is not None:
                data = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")
            connection.request(method, path, body=data, headers=request_headers)
            response = connection.getresponse()
            raw = response.read()
            parsed = json.loads(raw) if raw else None
            return response.status, {name.lower(): value for name, value in response.getheaders()}, parsed
        finally:
            connection.close()

    def raw_request(self, method: str, path: str, headers: dict, body: bytes = b""):
        connection = http.client.HTTPConnection(self.host, self.port, timeout=5)
        try:
            connection.putrequest(method, path)
            for name, value in headers.items():
                connection.putheader(name, value)
            connection.endheaders()
            if body:
                connection.send(body)
            response = connection.getresponse()
            raw = response.read()
            parsed = json.loads(raw) if raw else None
            return response.status, {name.lower(): value for name, value in response.getheaders()}, parsed
        finally:
            connection.close()

    # -- routing / auth ---------------------------------------------------

    def test_provider_turn_closes_worker_session_on_every_exit(self) -> None:
        factory = HttpExecutorFactory({
            "BIOGENIUS_A1_KERNEL_HTTP_URL": f"http://{self.host}:{self.port}",
            "BIOMNI_CHAT_A1_TOKEN": TOKEN,
        })
        runner = ProviderKernelRunner(None, factory)
        outcome = object()

        for failure in (None, RuntimeError, KernelCancelledError, TimeoutError):
            with self.subTest(failure=failure):
                def run(_query, *, executor, **_kwargs):
                    self.assertTrue(executor.execute("print(6 * 7)")["ok"])
                    self.assertEqual(self.sessions.size, 1)
                    if failure is not None:
                        raise failure("fixture")
                    return outcome

                with patch("a1_kernel_server.kernel.run_turn", side_effect=run):
                    kwargs = dict(history=[], on_event=lambda event: None, cancel_event=threading.Event(),
                                  timeout_seconds=1, conversation_id="fixture", input_files=[], work_dir=".")
                    if failure is None:
                        self.assertIs(runner("fixture", **kwargs), outcome)
                    else:
                        with self.assertRaisesRegex(failure, "fixture"):
                            runner("fixture", **kwargs)
                self.assertTrue(self.created[-1].closed)
                self.assertEqual(self.sessions.size, 0)
        self.assertEqual(len({session.session_id for session in self.created}), 4)

    def test_provider_turn_reports_unconfirmed_cleanup_without_replacing_error(self) -> None:
        factory = HttpExecutorFactory({
            "BIOGENIUS_A1_KERNEL_HTTP_URL": f"http://{self.host}:{self.port}",
            "BIOMNI_CHAT_A1_TOKEN": TOKEN,
        })
        runner = ProviderKernelRunner(None, factory)
        with (
            patch("a1_kernel_server.kernel.run_turn", side_effect=TimeoutError("fixture")),
            patch("a1_kernel_server.kernel.HttpChatSandboxExecutor.close", return_value=False),
            patch("sys.stderr") as stderr,
            self.assertRaisesRegex(TimeoutError, "fixture"),
        ):
            runner("fixture", history=[], on_event=lambda event: None, cancel_event=threading.Event(),
                   timeout_seconds=1, conversation_id="fixture", input_files=[], work_dir=".")
        stderr.write.assert_any_call("a1_kernel_worker_session_close_unconfirmed")

    def test_http_executor_recognizes_only_the_worker_timeout_503(self) -> None:
        for code, timed_out in (("sandbox_timeout", True), ("chat_execution_failed", False)):
            with self.subTest(code=code):
                self.behavior = raising(ChatSessionError(code))
                executor = HttpChatSandboxExecutor(f"http://{self.host}:{self.port}", TOKEN, code)
                result = executor.execute("print(6 * 7)", timeout_seconds=1)
                self.assertEqual(result["errorCode"], code)
                self.assertIs(result["timedOut"], timed_out)
                self.assertTrue(executor.close())
                self.assertEqual(self.sessions.size, 0)

    def test_healthz_and_unknown_routes(self) -> None:
        status, headers, payload = self.request("GET", "/healthz", token=None)
        self.assertEqual(status, 200)
        self.assertEqual(payload, {"status": "ok"})
        self.assertEqual(headers["content-type"], "application/json; charset=utf-8")
        health_status, _, health_payload = self.request("GET", "/health", token=None)
        self.assertEqual(health_status, 200)
        self.assertEqual(health_payload, {"status": "ok"})

        for method, path in (
            ("GET", "/v1/chat/a1/exec"),
            ("GET", "/nope"),
            ("POST", "/v1/chat/a1/other"),
            ("POST", "/v1/chat/a1/exec/extra"),
            ("DELETE", "/v1/chat/a1"),
            ("DELETE", "/v1/chat/a1/session"),
        ):
            status, _, payload = self.request(method, path, body=VALID if method == "POST" else None)
            self.assertEqual(status, 404, (method, path, payload))
            self.assertEqual(payload, {"code": "not_found"})

    def test_unknown_post_route_is_404_even_without_auth(self) -> None:
        status, _, payload = self.request("POST", "/v1/chat/a1/other", body=VALID, token=None)
        self.assertEqual(status, 404)
        self.assertEqual(payload, {"code": "not_found"})

    def test_exec_requires_bearer_token(self) -> None:
        cases = [
            (None, None),
            ("wrong-token", None),
            (TOKEN, {"Authorization": "bearer " + TOKEN}),
            (TOKEN, {"Authorization": "Bearer  " + TOKEN}),
            (TOKEN, {"Authorization": "Basic " + TOKEN}),
            (None, {"Authorization": "Bearer \u00fcnicode"}),
        ]
        for token, headers in cases:
            status, _, payload = self.request("POST", "/v1/chat/a1/exec", body=VALID, token=token, headers=headers)
            self.assertEqual(status, 401, (token, headers))
            self.assertEqual(payload, {"code": "unauthorized"})
        self.assertEqual(self.created, [])

    # -- body parsing -----------------------------------------------------

    def test_exec_rejects_malformed_bodies(self) -> None:
        for raw in (b"", b"{", b"[]", b"null", b"\xff", b'"text"'):
            status, _, payload = self.request("POST", "/v1/chat/a1/exec", body=raw)
            self.assertEqual(status, 422, raw)
            self.assertEqual(payload, {"code": "chat_body_invalid"}, raw)
        self.assertEqual(self.created, [])

    def test_exec_rejects_oversized_or_malformed_content_length(self) -> None:
        auth = {"Authorization": "Bearer " + TOKEN}
        status, headers, payload = self.raw_request(
            "POST", "/v1/chat/a1/exec", {**auth, "Content-Length": str(_MAX_BODY + 1)},
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload, {"code": "chat_body_too_large"})
        self.assertEqual(headers.get("connection"), "close")

        for length in ("abc", "-5", ""):
            status, _, payload = self.raw_request("POST", "/v1/chat/a1/exec", {**auth, "Content-Length": length})
            self.assertEqual(status, 422)
            self.assertEqual(payload, {"code": "chat_body_invalid"}, length)
        self.assertEqual(self.created, [])

    # -- validation -------------------------------------------------------

    def test_exec_validates_language_session_and_timeout(self) -> None:
        cases = [
            ("language", "javascript", "chat_language_invalid"),
            ("language", ["python"], "chat_language_invalid"),
            ("language", {"python": 1}, "chat_language_invalid"),
            ("language", None, "chat_language_invalid"),
            ("language", 7, "chat_language_invalid"),
            ("sessionId", "../etc/passwd", "chat_session_id_invalid"),
            ("sessionId", "", "chat_session_id_invalid"),
            ("sessionId", ["c1"], "chat_session_id_invalid"),
            ("sessionId", None, "chat_session_id_invalid"),
            ("code", "", "chat_code_invalid"),
            ("code", "   ", "chat_code_invalid"),
            ("code", 5, "chat_code_invalid"),
            ("code", "\ud800", "chat_code_invalid"),
            ("timeoutSeconds", 0, "chat_timeout_invalid"),
            ("timeoutSeconds", 3601, "chat_timeout_invalid"),
            ("timeoutSeconds", True, "chat_timeout_invalid"),
            ("timeoutSeconds", "600", "chat_timeout_invalid"),
        ]
        for field, value, code in cases:
            body = dict(VALID)
            body[field] = value
            status, _, payload = self.request("POST", "/v1/chat/a1/exec", body=body)
            self.assertEqual(status, 422, (field, value))
            self.assertEqual(payload["code"], code, (field, value))
        self.assertEqual(self.created, [])

    # -- worker refusals --------------------------------------------------

    def test_worker_refusals_map_to_503(self) -> None:
        self.behavior = raising(ChatSessionError("chat_session_start_failed"))
        status, _, payload = self.request("POST", "/v1/chat/a1/exec", body=dict(VALID, sessionId="c1"))
        self.assertEqual(status, 503)
        self.assertEqual(payload, {"code": "chat_session_start_failed"})

        self.behavior = raising(RuntimeError("secret failure detail"))
        status, _, payload = self.request("POST", "/v1/chat/a1/exec", body=dict(VALID, sessionId="c2"))
        self.assertEqual(status, 503)
        self.assertEqual(payload, {"code": "chat_execution_failed"})
        self.assertNotIn("secret", json.dumps(payload))

        self.behavior = lambda *_args: {"status": "failed", "text": "partial"}
        status, _, payload = self.request("POST", "/v1/chat/a1/exec", body=dict(VALID, sessionId="c3"))
        self.assertEqual(status, 503)
        self.assertEqual(payload, {"code": "chat_execution_result_invalid"})

    def test_exec_after_owner_shutdown_maps_to_503(self) -> None:
        self.sessions.shutdown()
        status, _, payload = self.request("POST", "/v1/chat/a1/exec", body=VALID)
        self.assertEqual(status, 503)
        self.assertEqual(payload, {"code": "chat_session_owner_unavailable"})

    # -- success shape ----------------------------------------------------

    def test_success_response_shape_and_sandbox_reuse(self) -> None:
        status, headers, payload = self.request("POST", "/v1/chat/a1/exec", body=VALID)
        self.assertEqual(status, 200)
        self.assertEqual(payload, {"status": "completed", "text": "c1:print(1)"})
        self.assertEqual(headers["content-type"], "application/json; charset=utf-8")
        self.assertEqual(headers["cache-control"], "no-store")
        self.assertEqual(headers["content-length"], str(len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))))

        second = dict(VALID, code="x = 2", timeoutSeconds=42)
        status, _, payload = self.request("POST", "/v1/chat/a1/exec", body=second)
        self.assertEqual(status, 200)
        self.assertEqual(payload["text"], "c1:x = 2")
        self.assertEqual(len(self.created), 1)
        self.assertEqual(self.created[0].max_calls, 10)
        self.assertEqual(
            self.created[0].calls,
            [("python", "print(1)", 600), ("python", "x = 2", 42)],
        )

    def test_default_timeout_is_used_when_omitted(self) -> None:
        body = {key: value for key, value in VALID.items() if key != "timeoutSeconds"}
        status, _, _ = self.request("POST", "/v1/chat/a1/exec", body=body)
        self.assertEqual(status, 200)
        self.assertEqual(self.created[0].calls[0][2], 600)

    # -- delete -----------------------------------------------------------

    def test_delete_closes_session(self) -> None:
        status, _, _ = self.request("POST", "/v1/chat/a1/exec", body=VALID)
        self.assertEqual(status, 200)

        status, _, payload = self.request("DELETE", "/v1/chat/a1/session/c1")
        self.assertEqual(status, 200)
        self.assertEqual(payload, {"closed": True})
        self.assertTrue(self.created[0].closed)

        status, _, payload = self.request("DELETE", "/v1/chat/a1/session/c1")
        self.assertEqual(status, 200)
        self.assertEqual(payload, {"closed": False})

        for path in ("/v1/chat/a1/session/..%2Fetc", "/v1/chat/a1/session/", "/v1/chat/a1/session/%00"):
            status, _, payload = self.request("DELETE", path)
            self.assertEqual(status, 422, path)
            self.assertEqual(payload["code"], "chat_session_id_invalid")

        status, _, payload = self.request("DELETE", "/v1/chat/a1/session/c1", token=None)
        self.assertEqual(status, 401)
        self.assertEqual(payload, {"code": "unauthorized"})

    def test_delete_after_owner_shutdown_maps_to_503(self) -> None:
        self.sessions.execute("c1", "python", "1")
        self.sessions.shutdown()
        status, _, payload = self.request("DELETE", "/v1/chat/a1/session/c1")
        self.assertEqual(status, 503)
        self.assertEqual(payload, {"code": "chat_session_owner_unavailable"})


    # -- framing / redaction hardening ------------------------------------

    def test_transfer_encoding_is_rejected_and_connection_closed(self) -> None:
        auth = {"Authorization": "Bearer " + TOKEN}
        status, headers, payload = self.raw_request(
            "POST", "/v1/chat/a1/exec",
            {**auth, "Transfer-Encoding": "chunked", "Content-Length": "0"}, body=b"0\r\n\r\n",
        )
        self.assertEqual(status, 422)
        self.assertEqual(payload, {"code": "chat_body_invalid"})
        self.assertEqual(headers.get("connection"), "close")
        self.assertEqual(self.created, [])
        status, _, payload = self.request("GET", "/healthz", token=None)
        self.assertEqual(status, 200)
        self.assertEqual(payload, {"status": "ok"})

    def test_duplicate_content_length_is_rejected(self) -> None:
        body = json.dumps(VALID).encode("utf-8")
        connection = http.client.HTTPConnection(self.host, self.port, timeout=5)
        try:
            connection.putrequest("POST", "/v1/chat/a1/exec")
            connection.putheader("Authorization", "Bearer " + TOKEN)
            connection.putheader("Content-Length", str(len(body)))
            connection.putheader("Content-Length", str(len(body)))
            connection.endheaders()
            connection.send(body)
            response = connection.getresponse()
            raw = response.read()
            headers = {name.lower(): value for name, value in response.getheaders()}
            self.assertEqual(response.status, 422)
            self.assertEqual(json.loads(raw), {"code": "chat_body_invalid"})
            self.assertEqual(headers.get("connection"), "close")
        finally:
            connection.close()
        self.assertEqual(self.created, [])

    def test_deeply_nested_json_is_a_client_error(self) -> None:
        body = (b"[" * 2000) + b"0" + (b"]" * 2000)
        status, _, payload = self.request("POST", "/v1/chat/a1/exec", body=body)
        self.assertEqual(status, 422)
        self.assertEqual(payload, {"code": "chat_body_invalid"})

    def test_server_header_hides_interpreter_version(self) -> None:
        status, headers, _ = self.request("GET", "/healthz", token=None)
        self.assertEqual(status, 200)
        self.assertEqual(headers["server"], "biomni-chat-a1/1")

    def test_session_id_boundary_matches_run_id_limit(self) -> None:
        status, _, payload = self.request("POST", "/v1/chat/a1/exec", body=dict(VALID, sessionId="a" * 115))
        self.assertEqual(status, 200, payload)
        self.assertEqual(len(self.created), 1)

        status, _, payload = self.request("POST", "/v1/chat/a1/exec", body=dict(VALID, sessionId="a" * 116))
        self.assertEqual(status, 422)
        self.assertEqual(payload, {"code": "chat_session_id_invalid"})

        status, _, payload = self.request("DELETE", "/v1/chat/a1/session/" + "a" * 116)
        self.assertEqual(status, 422)
        self.assertEqual(payload, {"code": "chat_session_id_invalid"})

    def test_error_bodies_never_echo_request_input(self) -> None:
        marker = "MARKER_7b2a"
        cases = [
            dict(VALID, sessionId="bad/id", code=marker),
            dict(VALID, sessionId="c1", language="ruby", code=marker),
            dict(VALID, sessionId="c1", code=marker, timeoutSeconds=0),
            dict(VALID, sessionId="c1", code=marker, timeoutSeconds="600"),
        ]
        for body in cases:
            status, _, payload = self.request("POST", "/v1/chat/a1/exec", body=body)
            self.assertEqual(status, 422, body)
            self.assertEqual(set(payload), {"code"})
            self.assertNotIn(marker, json.dumps(payload))
        self.assertEqual(self.created, [])


class ChatRuntimeTest(unittest.TestCase):
    def make_runtime(self, sessions=None):
        config = ChatConfig()
        config.token = TOKEN
        created: list[FakeSandbox] = []

        def factory(session_id: str, max_calls: int) -> FakeSandbox:
            sandbox = FakeSandbox(session_id, max_calls, None)
            created.append(sandbox)
            return sandbox

        if sessions is None:
            sessions = ChatSessions(factory, max_sessions=2, idle_seconds=60, max_calls=5)
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(config, sessions))
        runtime = ChatRuntime(config, sessions=sessions, server=server)
        return runtime, sessions, created

    def start(self, runtime: ChatRuntime) -> threading.Thread:
        thread = threading.Thread(target=runtime.serve_forever, kwargs={"install_signals": False}, daemon=True)
        thread.start()
        self.assertTrue(wait_for(lambda: self.health_ok(runtime), 5), "server did not become ready")
        return thread

    def health_ok(self, runtime: ChatRuntime) -> bool:
        host, port = runtime.server.server_address
        try:
            connection = http.client.HTTPConnection(host, port, timeout=0.5)
            try:
                connection.request("GET", "/healthz")
                response = connection.getresponse()
                response.read()
                return response.status == 200
            finally:
                connection.close()
        except OSError:
            return False

    def assert_port_closed(self, runtime: ChatRuntime) -> None:
        host, port = runtime.server.server_address
        with self.assertRaises(OSError):
            socket.create_connection((host, port), timeout=1).close()

    def test_stop_is_idempotent_and_closes_sessions_once(self) -> None:
        runtime, sessions, created = self.make_runtime()
        thread = self.start(runtime)
        sessions.execute("c1", "python", "1")
        self.assertEqual(len(created), 1)

        runtime.stop(signal.SIGTERM, None)
        runtime.stop()
        runtime.stop(None, None)

        thread.join(timeout=5)
        self.assertFalse(thread.is_alive())
        self.assertTrue(runtime.shutdown_requested)
        self.assertTrue(sessions.stopped)
        self.assertTrue(created[0].closed)
        self.assert_port_closed(runtime)

        # Cleanup after the owner stopped must be a no-op, not a raise or hang.
        sessions.close_all()
        sessions.shutdown()
        self.assertEqual(sessions.size, 0)

    def test_finally_closes_sessions_when_loop_exits_without_stop(self) -> None:
        runtime, sessions, created = self.make_runtime()
        thread = self.start(runtime)
        sessions.execute("c1", "python", "1")

        runtime.server.shutdown()
        thread.join(timeout=5)
        self.assertFalse(thread.is_alive())
        self.assertFalse(runtime.shutdown_requested)
        self.assertTrue(sessions.stopped)
        self.assertTrue(created[0].closed)
        sessions.close_all()

    def test_finally_closes_sessions_when_loop_raises(self) -> None:
        runtime, sessions, created = self.make_runtime()
        sessions.execute("c1", "python", "1")

        def boom(**_kwargs):
            raise RuntimeError("boom")

        runtime.server.serve_forever = boom
        with self.assertRaises(RuntimeError):
            runtime.serve_forever(install_signals=False)
        self.assertTrue(sessions.stopped)
        self.assertTrue(created[0].closed)
        runtime.server.server_close()
        sessions.close_all()

    def test_stop_survives_failing_session_cleanup(self) -> None:
        class ExplodingSessions:
            def close_all(self) -> None:
                raise RuntimeError("close_all failed")

            def shutdown(self) -> None:
                raise RuntimeError("shutdown failed")

        runtime, _sessions, _created = self.make_runtime(sessions=ExplodingSessions())
        thread = self.start(runtime)
        runtime.stop()
        thread.join(timeout=5)
        self.assertFalse(thread.is_alive())
        self.assertTrue(runtime.shutdown_requested)

    def test_close_sessions_swallows_every_error(self) -> None:
        class ExplodingSessions:
            def close_all(self) -> None:
                raise RuntimeError("a")

            def shutdown(self) -> None:
                raise RuntimeError("b")

        close_sessions(ExplodingSessions())  # must not raise


if __name__ == "__main__":
    unittest.main()
