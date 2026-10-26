"""HTTP-to-ledger integration tests; localhost and a synthetic provider only."""
from __future__ import annotations

from dataclasses import replace
import hashlib
import json
from contextlib import closing
from pathlib import Path
import socket
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services/biomni-worker"))
import ledgered_model_broker as ledger_bridge
import model_broker as broker
import model_ledger


MODEL = "deepseek-chat"
API_KEY = "synthetic-api-key-never-real-123456789"
CLIENT_TOKEN = "synthetic-client-token-never-used-12345678901234567890"
RUN_ID = "http-ledger-run-01"
REVISION = "revision-1"
VALIDATOR_ID = "synthetic-http-validator-v1"
PATH = "/v1/chat/completions"


def request_body(content: str = "synthetic prompt", *, max_tokens: int = 4) -> bytes:
    return json.dumps({
        "model": MODEL,
        "messages": [{"role": "user", "content": content}],
        "max_tokens": max_tokens,
    }, separators=(",", ":")).encode()


def response_body(*, usage: bool = True, prompt: int = 3, completion: int = 2) -> bytes:
    response = {
        "id": "synthetic-response",
        "object": "chat.completion",
        "created": 1,
        "model": MODEL,
        "choices": [{"index": 0, "message": {"role": "assistant", "content": "synthetic answer"},
                     "finish_reason": "stop"}],
    }
    if usage:
        response["usage"] = {"prompt_tokens": prompt, "completion_tokens": completion,
                             "total_tokens": prompt + completion}
    return json.dumps(response, separators=(",", ":")).encode()


class HttpLedgerFixture:
    def __init__(self):
        self.temp = tempfile.TemporaryDirectory(prefix="model-broker-http-ledger-")
        self.root = Path(self.temp.name)
        try:
            self.root.chmod(0o700)
        except OSError:
            pass
        self.db_path = self.root / "ledger.sqlite3"
        self.ledger = model_ledger.ModelLedger(self.db_path)
        self.approval = model_ledger.Approval(
            RUN_ID, REVISION, "c" * 64, MODEL, "synthetic-rates-v1",
            500, 16, 128, 16, VALIDATOR_ID,
        )
        self.rate = model_ledger.RateCard(MODEL, "synthetic-rates-v1", 1_500_001, 2_500_001)
        self.capability = self.ledger.register_approval(self.approval, self.rate)
        self.provider_calls: list[tuple[bytes, str]] = []
        self.validator_calls = 0
        self.server_records: list[dict[str, object]] = []

    def validator(self, body: bytes) -> model_ledger.PromptTokenCeiling:
        self.validator_calls += 1
        return model_ledger.PromptTokenCeiling(
            8, VALIDATOR_ID, hashlib.sha256(body).hexdigest(),
        )

    def model(self, transport=None) -> broker.ModelBroker:
        if transport is None:
            transport = lambda payload, key, *_: self.provider_calls.append((payload, key)) or response_body()
        return broker.ModelBroker(broker.BrokerConfig(
            API_KEY, CLIENT_TOKEN, MODEL, frozenset({MODEL}),
            max_completion_tokens=16, max_total_completion_tokens=128, max_requests=32,
        ), transport)

    def wrapper(self, model: broker.ModelBroker, *, validator=True, approval=None,
                ledger=None) -> ledger_bridge.LedgeredModelBroker:
        return ledger_bridge.LedgeredModelBroker(
            ledger or self.ledger, model, approval or self.approval,
            self.validator if validator else None,
        )

    def start(self, model=None, wrapper=None) -> dict[str, object]:
        model = model or self.model()
        wrapper = wrapper or self.wrapper(model)
        server = broker._Server(("127.0.0.1", 0), model, wrapper)
        thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
        thread.start()
        record: dict[str, object] = {"server": server, "thread": thread, "closed": False}
        self.server_records.append(record)
        return record

    def close(self, record: dict[str, object]) -> None:
        if record["closed"]:
            return
        server = record["server"]
        thread = record["thread"]
        assert isinstance(server, broker._Server) and isinstance(thread, threading.Thread)
        if thread.is_alive():
            server.shutdown()
        server.server_close()
        if thread.is_alive():
            thread.join(timeout=3)
        record["closed"] = True

    def close_all(self) -> None:
        for record in reversed(self.server_records):
            self.close(record)
        self.temp.cleanup()

    def url(self, record: dict[str, object]) -> str:
        server = record["server"]
        assert isinstance(server, broker._Server)
        host, port = server.server_address
        return f"http://{host}:{port}{PATH}"

    def post(self, record: dict[str, object], body: bytes, request_id: str | None,
             capability: str | None = None) -> tuple[int, bytes]:
        headers = {
            "Authorization": "Bearer " + (capability or self.capability),
            "X-Biogenius-Run-Id": RUN_ID,
            "X-Biogenius-Revision": REVISION,
        }
        if request_id is not None:
            headers["Idempotency-Key"] = request_id
        request = Request(self.url(record), data=body, method="POST", headers=headers)
        try:
            with urlopen(request, timeout=4) as response:
                return response.status, response.read()
        except HTTPError as error:
            try:
                return error.code, error.read()
            finally:
                error.close()

    def raw_post(self, record: dict[str, object], headers: list[str], body: bytes = b"") -> tuple[int, bytes]:
        server = record["server"]
        assert isinstance(server, broker._Server)
        sock = socket.create_connection(server.server_address, timeout=3)
        sock.settimeout(3)
        try:
            wire = ("POST " + PATH + " HTTP/1.1\r\nHost: localhost\r\n" +
                    "Connection: close\r\n" + "".join(h + "\r\n" for h in headers) + "\r\n").encode() + body
            sock.sendall(wire)
            chunks = []
            while True:
                try:
                    chunk = sock.recv(4096)
                except socket.timeout:
                    break
                if not chunk:
                    break
                chunks.append(chunk)
            raw = b"".join(chunks)
        finally:
            sock.close()
        header, _, response = raw.partition(b"\r\n\r\n")
        status = int(header.split(b" ", 2)[1])
        return status, response

    def call_state(self, request_id: str) -> tuple[str, int, int]:
        with closing(sqlite3.connect(self.db_path, timeout=3)) as db:
            row = db.execute("SELECT status,reserved_cost,prompt_ceiling FROM calls WHERE run_id=? AND revision=? AND request_id=?",
                             (RUN_ID, REVISION, request_id)).fetchone()
            approval = db.execute("SELECT blocked,reserved_cost FROM approvals WHERE run_id=? AND revision=?",
                                  (RUN_ID, REVISION)).fetchone()
        assert row is not None and approval is not None
        return row[0], approval[0], approval[1]


class BrokerHttpLedgerTests(unittest.TestCase):
    def setUp(self):
        self.fx = HttpLedgerFixture()
        self.addCleanup(self.fx.close_all)

    def test_server_refuses_missing_binding_validator_and_altered_approval_before_provider(self):
        model = self.fx.model()
        with self.assertRaisesRegex(broker.BrokerError, "broker_approval_unavailable"):
            broker._Server(("127.0.0.1", 0), model)
        unvalidated = self.fx.wrapper(model, validator=False)
        with self.assertRaisesRegex(broker.BrokerError, "broker_tokenizer_unavailable"):
            broker._Server(("127.0.0.1", 0), model, unvalidated)
        changed = replace(self.fx.approval, max_cost_microfen=self.fx.approval.max_cost_microfen + 1)
        with self.assertRaisesRegex(broker.BrokerError, "broker_approval_mismatch"):
            self.fx.wrapper(model, approval=changed)
        self.assertEqual(self.fx.provider_calls, [])

    def test_wrong_capability_missing_or_duplicate_auth_missing_id_and_framing_never_call_provider(self):
        record = self.fx.start()
        body = request_body()
        valid = self.fx.capability
        requests = [
            ([f"Authorization: Bearer {'X' * 48}", f"X-Biogenius-Run-Id: {RUN_ID}", f"X-Biogenius-Revision: {REVISION}", "Idempotency-Key: bad-cap", f"Content-Length: {len(body)}"], body, 403),
            ([f"Authorization: Bearer {valid}", f"Authorization: Bearer {valid}", f"X-Biogenius-Run-Id: {RUN_ID}", f"X-Biogenius-Revision: {REVISION}", "Idempotency-Key: duplicate-auth", f"Content-Length: {len(body)}"], body, 401),
            ([f"Authorization: Bearer {valid}", f"X-Biogenius-Run-Id: {RUN_ID}", f"X-Biogenius-Revision: {REVISION}", f"Content-Length: {len(body)}"], body, 400),
            ([f"Authorization: Bearer {valid}", f"X-Biogenius-Run-Id: {RUN_ID}", f"X-Biogenius-Revision: {REVISION}", "Idempotency-Key: duplicate-id", "Idempotency-Key: duplicate-id", f"Content-Length: {len(body)}"], body, 400),
            ([f"Authorization: Bearer {valid}", f"X-Biogenius-Run-Id: {RUN_ID}", f"X-Biogenius-Revision: {REVISION}", "Idempotency-Key: bad id", f"Content-Length: {len(body)}"], body, 400),
            ([f"Authorization: Bearer {valid}", f"X-Biogenius-Run-Id: {RUN_ID}", f"X-Biogenius-Revision: {REVISION}", "Idempotency-Key: " + "A" * 129, f"Content-Length: {len(body)}"], body, 400),
            ([f"Authorization: Bearer {valid}", f"X-Biogenius-Revision: {REVISION}", "Idempotency-Key: missing-run", f"Content-Length: {len(body)}"], body, 403),
            ([f"Authorization: Bearer {valid}", f"X-Biogenius-Run-Id: wrong-{RUN_ID}", f"X-Biogenius-Revision: {REVISION}", "Idempotency-Key: wrong-scope", f"Content-Length: {len(body)}"], body, 403),
            ([f"Authorization: Bearer {valid}", f"X-Biogenius-Run-Id: {RUN_ID}", f"X-Biogenius-Run-Id: {RUN_ID}", f"X-Biogenius-Revision: {REVISION}", "Idempotency-Key: duplicate-run", f"Content-Length: {len(body)}"], body, 403),
            ([f"Authorization: Bearer {valid}", f"X-Biogenius-Run-Id: {RUN_ID}", "Idempotency-Key: missing-revision", f"Content-Length: {len(body)}"], body, 403),
            ([f"Authorization: Bearer {valid}", f"X-Biogenius-Run-Id: {RUN_ID}", "X-Biogenius-Revision: wrong-revision", "Idempotency-Key: wrong-revision", f"Content-Length: {len(body)}"], body, 403),
            ([f"Authorization: Bearer {valid}", f"X-Biogenius-Run-Id: {RUN_ID}", f"X-Biogenius-Revision: {REVISION}", f"X-Biogenius-Revision: {REVISION}", "Idempotency-Key: duplicate-scope", f"Content-Length: {len(body)}"], body, 403),
            ([f"Authorization: Bearer {valid}", f"X-Biogenius-Run-Id: {RUN_ID}", f"X-Biogenius-Revision: {REVISION}", "Idempotency-Key: no-length"], b"", 411),
            ([f"Authorization: Bearer {valid}", f"X-Biogenius-Run-Id: {RUN_ID}", f"X-Biogenius-Revision: {REVISION}", "Idempotency-Key: bad-length", "Content-Length: 2", "Content-Length: 2"], b"{}", 411),
            ([f"Authorization: Bearer {valid}", f"X-Biogenius-Run-Id: {RUN_ID}", f"X-Biogenius-Revision: {REVISION}", "Idempotency-Key: bad-length", "Content-Length: nope"], b"", 411),
            ([f"Authorization: Bearer {valid}", f"X-Biogenius-Run-Id: {RUN_ID}", f"X-Biogenius-Revision: {REVISION}", "Idempotency-Key: chunked", "Transfer-Encoding: chunked"], b"0\r\n\r\n", 400),
        ]
        for headers, raw_body, expected in requests:
            with self.subTest(headers=headers):
                status, _ = self.fx.raw_post(record, headers, raw_body)
                self.assertEqual(status, expected)
        self.assertEqual(self.fx.provider_calls, [])
        self.assertEqual(self.fx.validator_calls, 0)

    def test_settled_replay_returns_cached_response_changed_body_conflicts(self):
        record = self.fx.start()
        body = request_body()
        status, first = self.fx.post(record, body, "same-id")
        self.assertEqual(status, 200)
        status, replay = self.fx.post(record, body, "same-id")
        self.assertEqual(status, 200)
        self.assertEqual(replay, first)
        status, changed = self.fx.post(record, request_body("different prompt"), "same-id")
        self.assertEqual(status, 409)
        self.assertIn(b"broker_request_conflict", changed)
        self.assertEqual(len(self.fx.provider_calls), 1)

    def test_concurrent_duplicate_id_never_starts_a_second_provider_call(self):
        entered = threading.Event()
        release = threading.Event()
        calls = []

        def transport(payload, key, *_):
            calls.append((payload, key))
            entered.set()
            if not release.wait(timeout=5):
                raise TimeoutError("synthetic provider gate timed out")
            return response_body()

        model = self.fx.model(transport)
        record = self.fx.start(model=model)
        first_result = []
        first = threading.Thread(target=lambda: first_result.append(self.fx.post(record, request_body(), "concurrent-id")))
        first.start()
        try:
            self.assertTrue(entered.wait(timeout=3), "first request did not reach fake provider")
            status, body = self.fx.post(record, request_body(), "concurrent-id")
            self.assertEqual(status, 409)
            self.assertIn(b"broker_request_outcome_unknown", body)
        finally:
            release.set()
            first.join(timeout=5)
        self.assertFalse(first.is_alive())
        self.assertEqual(first_result[0][0], 200)
        self.assertEqual(len(calls), 1)

    def test_missing_usage_marks_unknown_and_keeps_reservation(self):
        calls = []
        model = self.fx.model(lambda payload, key, *_: calls.append(1) or response_body(usage=False))
        record = self.fx.start(model=model)
        status, body = self.fx.post(record, request_body(), "missing-usage")
        self.assertEqual(status, 502)
        self.assertIn(b"broker_usage_unavailable", body)
        state, blocked, reserved = self.fx.call_state("missing-usage")
        self.assertEqual(state, "unknown")
        self.assertEqual(blocked, 1)
        self.assertGreater(reserved, 0)
        status, body = self.fx.post(record, request_body(), "missing-usage")
        self.assertEqual(status, 409)
        self.assertIn(b"broker_request_outcome_unknown", body)
        self.assertEqual(calls, [1])

    def test_second_server_cannot_recover_live_reservation_while_lease_is_held(self):
        entered = threading.Event()
        release = threading.Event()
        calls = []

        def transport(payload, key, *_):
            calls.append(1)
            entered.set()
            if not release.wait(timeout=5):
                raise TimeoutError("synthetic provider gate timed out")
            return response_body()

        model = self.fx.model(transport)
        record = self.fx.start(model=model)
        result = []
        worker = threading.Thread(target=lambda: result.append(self.fx.post(record, request_body(), "live-reservation")))
        worker.start()
        try:
            self.assertTrue(entered.wait(timeout=3))
            self.assertEqual(self.fx.call_state("live-reservation")[0], "reserved")
            second_model = self.fx.model(lambda *_: self.fail("second broker must not call provider"))
            second_wrapper = self.fx.wrapper(second_model)
            with self.assertRaisesRegex(broker.BrokerError, "broker_ledger_unavailable"):
                broker._Server(("127.0.0.1", 0), second_model, second_wrapper)
            self.assertEqual(self.fx.call_state("live-reservation")[0], "reserved")
        finally:
            release.set()
            worker.join(timeout=5)
        self.assertFalse(worker.is_alive())
        self.assertEqual(result[0][0], 200)
        self.assertEqual(self.fx.call_state("live-reservation")[0], "settled")
        self.assertEqual(calls, [1])

    def test_restart_recovers_abandoned_reservation_to_unknown_and_blocks_resend(self):
        body = request_body()
        digest = hashlib.sha256(body).hexdigest()
        ceiling = self.fx.validator(body)
        reserved = self.fx.ledger.reserve(RUN_ID, REVISION, "restart-id", self.fx.capability,
                                          digest, ceiling, 4)
        self.assertEqual(reserved.status, "reserved")
        record = self.fx.start()
        self.assertEqual(self.fx.call_state("restart-id")[0], "unknown")
        self.assertEqual(self.fx.call_state("restart-id")[1], 1)
        status, response = self.fx.post(record, body, "restart-id")
        self.assertEqual(status, 409)
        self.assertIn(b"broker_request_outcome_unknown", response)
        self.assertEqual(self.fx.provider_calls, [])

    def test_socket_drop_then_same_id_returns_cached_result_without_resend(self):
        entered = threading.Event()
        release = threading.Event()
        calls = []

        def transport(payload, key, *_):
            calls.append(1)
            entered.set()
            if not release.wait(timeout=5):
                raise TimeoutError("synthetic provider gate timed out")
            return response_body()

        model = self.fx.model(transport)
        record = self.fx.start(model=model)
        body = request_body()
        server = record["server"]
        assert isinstance(server, broker._Server)
        sock = socket.create_connection(server.server_address, timeout=3)
        sock.sendall((f"POST {PATH} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n"
                      f"Authorization: Bearer {self.fx.capability}\r\nIdempotency-Key: dropped-socket\r\n"
                      f"X-Biogenius-Run-Id: {RUN_ID}\r\nX-Biogenius-Revision: {REVISION}\r\n"
                      f"Content-Length: {len(body)}\r\n\r\n").encode() + body)
        try:
            self.assertTrue(entered.wait(timeout=3))
        finally:
            sock.close()
            release.set()
        deadline = time.monotonic() + 4
        while time.monotonic() < deadline and self.fx.call_state("dropped-socket")[0] != "settled":
            time.sleep(0.02)
        self.assertEqual(self.fx.call_state("dropped-socket")[0], "settled")
        status, cached = self.fx.post(record, body, "dropped-socket")
        self.assertEqual(status, 200)
        self.assertEqual(cached, response_body())
        self.assertEqual(calls, [1])

    def test_server_close_waits_for_inflight_request_before_releasing_lease(self):
        entered = threading.Event()
        release = threading.Event()
        provider_calls = []

        def transport(payload, key, *_):
            provider_calls.append(1)
            entered.set()
            if not release.wait(timeout=5):
                raise TimeoutError("synthetic provider gate timed out")
            return response_body()

        model = self.fx.model(transport)
        record = self.fx.start(model=model)
        request_result = []
        request_thread = threading.Thread(target=lambda: request_result.append(
            self.fx.post(record, request_body(), "close-inflight")))
        request_thread.start()
        self.assertTrue(entered.wait(timeout=3))

        close_started = threading.Event()
        close_done = threading.Event()
        close_errors = []

        def close_server():
            close_started.set()
            try:
                self.fx.close(record)
            except Exception as error:
                close_errors.append(type(error).__name__)
            finally:
                close_done.set()

        closer = threading.Thread(target=close_server)
        closer.start()
        try:
            self.assertTrue(close_started.wait(timeout=2))
            time.sleep(0.15)
            self.assertFalse(close_done.is_set(), "server_close released ownership before the active handler finished")
            second_model = self.fx.model(lambda *_: self.fail("replacement broker must not call provider"))
            second_wrapper = self.fx.wrapper(second_model)
            with self.assertRaisesRegex(broker.BrokerError, "broker_ledger_unavailable"):
                broker._Server(("127.0.0.1", 0), second_model, second_wrapper)
        finally:
            release.set()
            request_thread.join(timeout=5)
            closer.join(timeout=5)
        self.assertFalse(request_thread.is_alive())
        self.assertFalse(closer.is_alive())
        self.assertEqual(close_errors, [])
        self.assertTrue(close_done.is_set())
        self.assertEqual(request_result[0][0], 200)
        self.assertEqual(self.fx.call_state("close-inflight")[0], "settled")
        self.assertEqual(provider_calls, [1])
        replacement = broker._Server(("127.0.0.1", 0), second_model, second_wrapper)
        replacement.server_close()


if __name__ == "__main__":
    unittest.main()
