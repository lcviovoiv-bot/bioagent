"""Standard-library contract tests; no Biomni dependencies or network access."""
from __future__ import annotations

import importlib.util
import http.client
from contextlib import closing
import json
import sqlite3
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("biomni_rpc_server", HERE / "rpc_server.py")
assert SPEC and SPEC.loader
rpc = importlib.util.module_from_spec(SPEC)
import sys
sys.modules[SPEC.name] = rpc
SPEC.loader.exec_module(rpc)


class FailingCommit:
    """Connection proxy that lets every statement through except COMMIT.

    Models a write that reaches the journal but cannot be made durable, which is
    the failure mode that must never be reported as a recorded cancellation.
    """

    def __init__(self, inner) -> None:
        self.inner = inner

    def execute(self, sql, params=()):
        if sql.strip().upper().startswith("COMMIT"):
            raise sqlite3.OperationalError("disk I/O error")
        return self.inner.execute(sql, params)

    def __getattr__(self, name):
        return getattr(self.inner, name)


class RpcContractTests(unittest.TestCase):
    def setUp(self) -> None:
        # These legacy tests exercise downstream RPC mechanics using synthetic
        # executors; separate gate tests run without this in-process patch.
        guard=patch.object(rpc,'_require_online_a1_grant',return_value=None)
        guard.start();self.addCleanup(guard.stop)
        self.temp = tempfile.TemporaryDirectory(prefix="biomni-rpc-test-")
        self.config = rpc.Config(
            token="test-only-token-value-with-more-than-32-characters",
            db_path=Path(self.temp.name) / "rpc.sqlite3",
            enabled=True,
            sandbox_policy="systemd-restricted-v1",
            max_cpu_seconds=120,
            max_memory_mb=4096,
            max_tool_calls=12,
            execution_timeout=120,
            duplicate_wait=2,
            source_root=Path(self.temp.name),
            data_path=Path(self.temp.name),
            service_uid=1000,
            egress_policy="allowlisted-proxy-v1",
            https_proxy="http://127.0.0.1:3128",
        )
        self.calls = 0

        def executor(plan, budget, config, run_id, revision, reference=None):
            self.calls += 1
            return {"status": "completed", "text": plan["params"]["goal"], "artifacts": []}

        self.app = rpc.RpcApplication(self.config, executor, lambda _config: None)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), rpc.make_handler(self.app))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_port}/v1/approved-runs/execute"
        self.run_id = "4f519a5e-85fb-4ba0-9a7e-10fd2c33dc53"
        self.payload = {
            "runId": self.run_id,
            "revision": 1,
            "inputHash": "a" * 64,
            "budget": {"cpuSeconds": 60, "memoryMb": 2048, "maxToolCalls": 3},
            "plan": {"planId": "plan-test", "pipelineId": "biogenius-v1", "params": {"goal": "inspect a test sequence"}},
        }

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.temp.cleanup()
        with rpc._PROCESS_LOCK:
            rpc._CANCELLED_KEYS.clear()
            rpc._CANCEL_WRITE_FAILED.clear()

    def post(self, payload=None, token=None):
        body = json.dumps(payload if payload is not None else self.payload).encode("utf-8")
        headers = {"Content-Type": "application/json", "Idempotency-Key": f"{self.run_id}:1"}
        if token is not None:
            headers["Authorization"] = f"Bearer {token}"
        return urlopen(Request(self.url, data=body, headers=headers, method="POST"), timeout=5)

    def test_health_does_not_require_a_token(self) -> None:
        for path in ("/healthz", "/health"):
            with closing(urlopen(f"http://127.0.0.1:{self.server.server_port}{path}", timeout=5)) as response:
                self.assertEqual(response.status, 200)
                self.assertEqual(json.loads(response.read()), {"status": "ok"})

    def test_authentication_idempotency_and_result_replay(self) -> None:
        with self.assertRaises(HTTPError) as denied:
            self.post(token="wrong")
        self.assertEqual(denied.exception.code, 401)
        denied.exception.close()
        with self.post(token=self.config.token) as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(json.loads(response.read())["text"], "inspect a test sequence")
        with self.post(token=self.config.token) as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(json.loads(response.read())["text"], "inspect a test sequence")
        self.assertEqual(self.calls, 1)

    def test_preclaim_cancel_persists_across_restart_and_rejects_changed_execution(self) -> None:
        key = f"{self.run_id}:1"
        digest = rpc.canonical_digest(rpc.validate_request(self.payload, key, self.config))
        url = f"http://127.0.0.1:{self.server.server_port}/v1/approved-runs/{self.run_id}"
        headers = {"Authorization": f"Bearer {self.config.token}", "Idempotency-Key": key,
                   "X-Biogenius-Request-Digest": digest}
        with self.assertRaises(HTTPError) as denied:
            urlopen(Request(url, headers={**headers, "Authorization": "Bearer wrong"}, method="DELETE"), timeout=5)
        self.assertEqual(denied.exception.code, 401); denied.exception.close()
        with self.assertRaises(HTTPError) as invalid:
            urlopen(Request(url, headers={**headers, "X-Biogenius-Request-Digest": ""}, method="DELETE"), timeout=5)
        self.assertEqual(invalid.exception.code, 400); invalid.exception.close()
        with urlopen(Request(url, headers=headers, method="DELETE"), timeout=5) as response:
            self.assertEqual(json.loads(response.read()), {"status": "cancelled", "cleanupVerified": True})
        restarted = rpc.RpcApplication(self.config, self.app.executor, lambda _config: None)
        self.assertEqual(restarted.cancel(self.run_id, key, digest)[0], 200)
        status, receipt = restarted.get_status(self.run_id, key)
        self.assertEqual((status, receipt["status"], receipt["requestDigest"], receipt["cleanupVerified"]), (200, "cancelled", digest, True))
        with self.assertRaisesRegex(rpc.RpcError, "execution_cancelled"):
            restarted.execute(self.payload, key)
        changed = {**self.payload, "inputHash": "b" * 64}
        with self.assertRaisesRegex(rpc.RpcError, "idempotency_payload_mismatch"):
            restarted.execute(changed, key)
        with self.assertRaisesRegex(rpc.RpcError, "idempotency_payload_mismatch"):
            restarted.cancel(self.run_id, key, "b" * 64)
        self.assertEqual(self.calls, 0)
        other = "4f519a5e-85fb-4ba0-9a7e-10fd2c33dc54"
        with self.assertRaisesRegex(rpc.RpcError, "execution_not_found"):
            restarted.cancel(other, f"{other}:1")

    def test_scientific_wire_digest_cross_language_fixture(self) -> None:
        value = {"runId": "run", "revision": 1, "inputHash": "a" * 64,
                 "budget": {"cpuSeconds": 30, "memoryMb": 1024, "maxToolCalls": 1},
                 "plan": {"planId": "plan", "pipelineId": "test"},
                 "stagedInputs": {"schema": 1, "name": "样本"},
                 "inputReceipts": [{"fileId": "f", "receiptId": "r", "identityDigest": "b" * 64}]}
        self.assertEqual(rpc.canonical_digest(value), "4604dc29c0832037d2f7dc9bcba2f51ab9e9a4ebee51c5fb7e67d98cfed7f989")

    def test_cancel_and_claim_serialize_without_duplicate_execution(self) -> None:
        key = f"{self.run_id}:1"
        digest = rpc.canonical_digest(rpc.validate_request(self.payload, key, self.config))
        barrier = threading.Barrier(2)
        results = []
        def invoke(operation):
            barrier.wait(timeout=5)
            try:
                results.append(operation())
            except rpc.RpcError as error:
                results.append(error.code)
        threads = [threading.Thread(target=invoke, args=(lambda: self.app.cancel(self.run_id, key, digest),)),
                   threading.Thread(target=invoke, args=(lambda: self.app.execute(self.payload, key),))]
        for thread in threads: thread.start()
        for thread in threads: thread.join(timeout=5)
        self.assertTrue(all(not thread.is_alive() for thread in threads))
        self.assertEqual(len(results), 2)
        self.assertLessEqual(self.calls, 1)
        with closing(self.app._connect()) as db:
            rows = db.execute("SELECT status,request_digest FROM rpc_run WHERE idempotency_key=?", (key,)).fetchall()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["request_digest"], digest)
        if self.calls == 0:
            self.assertEqual(rows[0]["status"], "cancelled")

    def test_running_cancel_requires_matching_digest_and_never_proves_cleanup(self) -> None:
        key = f"{self.run_id}:1"
        digest = rpc.canonical_digest(rpc.validate_request(self.payload, key, self.config))
        now = time.time()
        with closing(self.app._connect()) as db:
            db.execute("INSERT INTO rpc_run (idempotency_key, request_digest, status, response_json, error_code, started_at, updated_at) VALUES (?, ?, 'running', NULL, NULL, ?, ?)", (key, digest, now, now))
        with self.assertRaisesRegex(rpc.RpcError, "idempotency_payload_mismatch"):
            self.app.cancel(self.run_id, key, "b" * 64)
        with closing(self.app._connect()) as db:
            row = db.execute("SELECT status,updated_at FROM rpc_run WHERE idempotency_key=?", (key,)).fetchone()
        self.assertEqual((row["status"], row["updated_at"]), ("running", now))
        self.assertEqual(self.app.cancel(self.run_id, key, digest)[0], 202)
        _, receipt = self.app.get_status(self.run_id, key)
        self.assertEqual(receipt["status"], "cancel_requested")
        self.assertNotIn("cleanupVerified", receipt)
        with rpc._PROCESS_LOCK:
            rpc._CANCELLED_KEYS.discard(key)

    def test_duplicate_and_uppercase_digest_headers_are_rejected(self) -> None:
        path = f"/v1/approved-runs/{self.run_id}"
        for values in [("a" * 64, "a" * 64), ("A" * 64,)]:
            conn = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
            conn.putrequest("DELETE", path)
            conn.putheader("Authorization", f"Bearer {self.config.token}")
            conn.putheader("Idempotency-Key", f"{self.run_id}:1")
            for value in values: conn.putheader("X-Biogenius-Request-Digest", value)
            conn.endheaders()
            response = conn.getresponse()
            self.assertEqual(response.status, 400)
            response.read(); conn.close()
        with closing(self.app._connect()) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM rpc_run").fetchone()[0], 0)

    def test_authenticated_status_is_bound_to_exact_run_and_revision(self) -> None:
        status_url = f"http://127.0.0.1:{self.server.server_port}/v1/approved-runs/{self.run_id}"
        with self.assertRaises(HTTPError) as denied:
            urlopen(Request(status_url, headers={"Idempotency-Key": f"{self.run_id}:1"}), timeout=5)
        self.assertEqual(denied.exception.code, 401)
        denied.exception.close()
        headers = {"Authorization": f"Bearer {self.config.token}", "Idempotency-Key": f"{self.run_id}:1"}
        with self.assertRaises(HTTPError) as missing:
            urlopen(Request(status_url, headers=headers), timeout=5)
        self.assertEqual(missing.exception.code, 404)
        missing.exception.close()
        with self.post(token=self.config.token):
            pass
        with urlopen(Request(status_url, headers=headers), timeout=5) as response:
            body = json.loads(response.read())
        self.assertEqual(body["runId"], self.run_id)
        self.assertEqual(body["revision"], 1)
        self.assertEqual(body["requestDigest"], rpc.canonical_digest(rpc.validate_request(self.payload, f"{self.run_id}:1", self.config)))
        self.assertEqual(body["status"], "completed")
        self.assertEqual(body["response"]["text"], "inspect a test sequence")
        db = self.app._connect()
        try:
            completed_at = db.execute("SELECT updated_at FROM rpc_run WHERE idempotency_key=?", (f"{self.run_id}:1",)).fetchone()["updated_at"]
        finally:
            db.close()
        expected_ended_at = rpc.datetime.fromtimestamp(completed_at, rpc.timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")
        self.assertEqual(body["endedAt"], expected_ended_at)

        digest = rpc.canonical_digest(rpc.validate_request(self.payload, f"{self.run_id}:1", self.config))
        stored_time = 1_700_000_000.125
        db = self.app._connect()
        try:
            for revision, status, error_code in ((2, "failed", "a1_execution_failed"), (3, "cancelled", "cancelled"), (4, "running", None)):
                db.execute("INSERT INTO rpc_run (idempotency_key, request_digest, status, response_json, error_code, started_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?, ?)", (f"{self.run_id}:{revision}", digest, status, error_code, stored_time, stored_time))
        finally:
            db.close()
        expected_stored_time = rpc.datetime.fromtimestamp(stored_time, rpc.timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")
        for revision, status in ((2, "failed"), (3, "cancelled"), (4, "running")):
            with urlopen(Request(status_url, headers={"Authorization": f"Bearer {self.config.token}", "Idempotency-Key": f"{self.run_id}:{revision}"}), timeout=5) as response:
                outcome = json.loads(response.read())
            self.assertEqual(outcome["status"], status)
            if status in {"failed", "cancelled"}:
                self.assertEqual(outcome["endedAt"], expected_stored_time)
            else:
                self.assertNotIn("endedAt", outcome)
            self.assertNotIn("response", outcome)
        for wrong_key in (f"{self.run_id}:5", f"4f519a5e-85fb-4ba0-9a7e-10fd2c33dc54:1"):
            with self.assertRaises(HTTPError) as wrong:
                urlopen(Request(status_url, headers={"Authorization": f"Bearer {self.config.token}", "Idempotency-Key": wrong_key}), timeout=5)
            self.assertIn(wrong.exception.code, (400, 404))
            wrong.exception.close()

    def test_stale_cancel_request_becomes_unknown_and_is_not_replayed(self) -> None:
        key = f"{self.run_id}:1"
        digest = rpc.canonical_digest(rpc.validate_request(self.payload, key, self.config))
        db = self.app._connect()
        try:
            db.execute("INSERT INTO rpc_run (idempotency_key, request_digest, status, response_json, error_code, started_at, updated_at) VALUES (?, ?, 'cancel_requested', NULL, 'cancel_requested', ?, ?)", (key, digest, time.time(), time.time() - self.config.execution_timeout - 31))
        finally:
            db.close()
        self.app.get_status(self.run_id, key)
        for _ in range(2):
            with self.assertRaises(rpc.RpcError) as unknown:
                self.app.execute(self.payload, key)
            self.assertEqual(unknown.exception.code, "execution_outcome_unknown")
        self.assertEqual(self.calls, 0)

    def test_child_source_lock_recheck_detects_changed_source(self) -> None:
        source = Path(self.temp.name) / "child-source"
        (source / "biomni").mkdir(parents=True)
        (source / "biomni" / "__init__.py").write_text("# locked\n", encoding="utf-8")
        (source / "LICENSE").write_text("license\n", encoding="utf-8")
        (source / "pyproject.toml").write_text("[project]\n", encoding="utf-8")
        files = {}
        for item in (source / "biomni").rglob("*"):
            if item.is_file():
                raw = item.read_bytes().replace(b"\r\n", b"\n")
                files[item.relative_to(source).as_posix()] = rpc.hashlib.sha256(raw).hexdigest()
        for name in ("LICENSE", "pyproject.toml"):
            item = source / name
            files[name] = rpc.hashlib.sha256(item.read_bytes().replace(b"\r\n", b"\n")).hexdigest()
        lock = Path(self.temp.name) / "source.lock.json"
        lock.write_text(json.dumps({"files": files}), encoding="utf-8")
        from a1_executor import verify_source_lock as child_verify
        child_verify(source, lock)
        (source / "biomni" / "__init__.py").write_text("# changed\n", encoding="utf-8")
        with self.assertRaisesRegex(RuntimeError, "biomni_source_lock_mismatch"):
            child_verify(source, lock)

    def test_budget_and_idempotency_payload_are_bound(self) -> None:
        bad_budget = json.loads(json.dumps(self.payload))
        bad_budget["budget"]["cpuSeconds"] = 121
        with self.assertRaises(HTTPError) as over_budget:
            self.post(payload=bad_budget, token=self.config.token)
        self.assertEqual(over_budget.exception.code, 422)
        self.assertEqual(json.loads(over_budget.exception.read())["error"], "cpu_budget_exceeded")
        over_budget.exception.close()

        with self.post(token=self.config.token):
            pass
        changed = json.loads(json.dumps(self.payload))
        changed["plan"]["params"]["goal"] = "different approved plan"
        with self.assertRaises(HTTPError) as mismatch:
            self.post(payload=changed, token=self.config.token)
        self.assertEqual(mismatch.exception.code, 409)
        self.assertEqual(json.loads(mismatch.exception.read())["error"], "idempotency_payload_mismatch")
        mismatch.exception.close()
        self.assertEqual(self.calls, 1)

    def test_a1_child_env_allowlist_forwards_deepseek_custom_keys(self) -> None:
        # Sync check vs live biomni-a1 LLM allowlist patch (no secrets, no Popen).
        required = {
            "OPENAI_BASE_URL", "OPENAI_API_BASE",
            "DEEPSEEK_API_KEY", "DEEPSEEK_BASE_URL", "DEEPSEEK_MODEL",
            "BIOMNI_CUSTOM_API_KEY", "BIOMNI_CUSTOM_BASE_URL",
            "BIOMNI_LLM", "BIOMNI_LLM_MODEL", "BIOMNI_SOURCE", "BIOMNI_TEMPERATURE",
            "OPENAI_API_KEY", "HTTPS_PROXY", "SSL_CERT_FILE",
        }
        missing = required - rpc.A1_CHILD_ENV_ALLOWLIST
        self.assertFalse(missing, f"A1_CHILD_ENV_ALLOWLIST missing {sorted(missing)}")
        self.assertNotIn("PYTHONPATH", rpc.A1_CHILD_ENV_ALLOWLIST)
        self.assertNotIn("BIOMNI_RPC_TOKEN", rpc.A1_CHILD_ENV_ALLOWLIST)

    def test_a1_executor_fails_closed_without_exact_tool_counter(self) -> None:
        with patch.object(rpc, "A1_TOOL_CALL_COUNTER_SUPPORTED", False), \
                patch.object(rpc.subprocess, "Popen") as launch, \
                self.assertRaises(rpc.RpcError) as unavailable:
            rpc.execute_a1(
                self.payload["plan"],
                self.payload["budget"],
                self.config,
                self.run_id,
                1,
            )
        self.assertEqual(unavailable.exception.status, 503)
        self.assertEqual(unavailable.exception.code, "tool_call_budget_enforcement_unavailable")
        launch.assert_not_called()

    def test_a1_executor_fails_closed_without_process_tree_proof(self) -> None:
        old_counter = rpc.A1_TOOL_CALL_COUNTER_SUPPORTED
        old_tree_proof = rpc.A1_PROCESS_TREE_EXIT_PROVEN
        try:
            rpc.A1_TOOL_CALL_COUNTER_SUPPORTED = True
            rpc.A1_PROCESS_TREE_EXIT_PROVEN = False
            with self.assertRaises(rpc.RpcError) as unavailable:
                rpc.execute_a1(self.payload["plan"], self.payload["budget"], self.config, self.run_id, 1)
            self.assertEqual(unavailable.exception.status, 503)
            self.assertEqual(unavailable.exception.code, "process_tree_termination_unavailable")
        finally:
            rpc.A1_TOOL_CALL_COUNTER_SUPPORTED = old_counter
            rpc.A1_PROCESS_TREE_EXIT_PROVEN = old_tree_proof

    def test_source_lock_rejects_unlocked_import_hooks(self) -> None:
        source_root = Path(self.temp.name) / "source"
        source_root.mkdir()
        (source_root / "sitecustomize.py").write_text("raise RuntimeError('unlocked')", encoding="utf-8")
        with self.assertRaises(rpc.RpcError) as mismatch:
            rpc.verify_source_lock(source_root)
        self.assertEqual(mismatch.exception.code, "biomni_source_lock_mismatch")

    def test_stale_running_execution_is_quarantined_and_never_replayed(self) -> None:
        key = f"{self.run_id}:1"
        digest = rpc.canonical_digest(rpc.validate_request(self.payload, key, self.config))
        db = self.app._connect()
        try:
            db.execute(
                "INSERT INTO rpc_run (idempotency_key, request_digest, status, response_json, error_code, started_at, updated_at) VALUES (?, ?, 'running', NULL, NULL, ?, ?)",
                (key, digest, time.time() - self.config.execution_timeout - 31, time.time()),
            )
        finally:
            db.close()

        for _ in range(2):
            with self.assertRaises(rpc.RpcError) as unknown:
                self.app.execute(self.payload, key)
            self.assertEqual(unknown.exception.status, 409)
            self.assertEqual(unknown.exception.code, "execution_outcome_unknown")
        self.assertEqual(self.calls, 0)
        db = self.app._connect()
        try:
            row = db.execute("SELECT status, error_code FROM rpc_run WHERE idempotency_key=?", (key,)).fetchone()
        finally:
            db.close()
        self.assertEqual(row["status"], "execution_unknown")
        self.assertEqual(row["error_code"], "execution_outcome_unknown")

    def test_executor_error_is_persisted_and_propagated_without_detail_leak(self) -> None:
        self.app.executor = lambda *_args: (_ for _ in ()).throw(RuntimeError("secret-bearing error text"))
        with self.assertRaises(HTTPError) as failed:
            self.post(token=self.config.token)
        self.assertEqual(failed.exception.code, 502)
        self.assertEqual(json.loads(failed.exception.read())["error"], "a1_execution_failed")
        failed.exception.close()
        db = self.app._connect()
        try:
            row = db.execute("SELECT error_code FROM rpc_run").fetchone()
            self.assertEqual(row["error_code"], "a1_execution_failed")
            self.assertNotIn("secret-bearing", row["error_code"])
        finally:
            db.close()

    def test_authenticated_delete_cancels_inflight_execution(self) -> None:
        entered = threading.Event()
        release = threading.Event()

        def slow_executor(*_args):
            entered.set()
            release.wait(timeout=5)
            return {"status": "completed", "text": "should be discarded", "artifacts": []}

        self.app.executor = slow_executor
        post_error = []

        def post_request():
            try:
                with self.post(token=self.config.token):
                    pass
            except HTTPError as error:
                post_error.append(error)

        request_thread = threading.Thread(target=post_request, daemon=True)
        request_thread.start()
        self.assertTrue(entered.wait(timeout=2))
        delete = Request(
            f"http://127.0.0.1:{self.server.server_port}/v1/approved-runs/{self.run_id}",
            headers={"Authorization": f"Bearer {self.config.token}", "Idempotency-Key": f"{self.run_id}:1"},
            method="DELETE",
        )
        with urlopen(delete, timeout=5) as response:
            self.assertEqual(response.status, 202)
            self.assertEqual(json.loads(response.read())["status"], "cancellation_requested")
        db = self.app._connect()
        try:
            row = db.execute("SELECT status FROM rpc_run").fetchone()
        finally:
            db.close()
        self.assertEqual(row["status"], "cancel_requested")
        release.set()
        request_thread.join(timeout=3)
        self.assertEqual(len(post_error), 1)
        self.assertEqual(post_error[0].code, 409)
        self.assertEqual(json.loads(post_error[0].read())["error"], "execution_outcome_unknown")
        post_error[0].close()
        db = self.app._connect()
        try:
            row = db.execute("SELECT status FROM rpc_run").fetchone()
            self.assertEqual(row["status"], "execution_unknown")
        finally:
            db.close()

    def test_preclaim_tombstone_carries_a_retention_expiry(self) -> None:
        key = f"{self.run_id}:1"
        digest = rpc.canonical_digest(rpc.validate_request(self.payload, key, self.config))
        self.assertEqual(self.app.cancel(self.run_id, key, digest), (200, {"status": "cancelled", "cleanupVerified": True}))
        db = self.app._connect()
        try:
            row = db.execute("SELECT status,started_at,updated_at,expires_at FROM rpc_run WHERE idempotency_key=?", (key,)).fetchone()
        finally:
            db.close()
        self.assertEqual(row["status"], "cancelled")
        self.assertEqual(row["expires_at"], row["updated_at"] + self.config.tombstone_retention_seconds)
        _, receipt = self.app.get_status(self.run_id, key)
        self.assertEqual((receipt["status"], receipt["errorCode"]), ("cancelled", "execution_cancelled"))
        with self.assertRaisesRegex(rpc.RpcError, "execution_cancelled"):
            self.app.execute(self.payload, key)
        self.assertEqual(self.calls, 0)

    def test_retired_tombstone_never_reauthorises_the_run(self) -> None:
        key = f"{self.run_id}:1"
        digest = rpc.canonical_digest(rpc.validate_request(self.payload, key, self.config))
        self.app.cancel(self.run_id, key, digest)
        # Age the tombstone past its retention window without trusting the sweep.
        old = time.time() - self.config.tombstone_retention_seconds - 1
        db = self.app._connect()
        try:
            db.execute("UPDATE rpc_run SET expires_at=?, updated_at=? WHERE idempotency_key=?", (old, old, key))
        finally:
            db.close()
        _, receipt = self.app.get_status(self.run_id, key)
        self.assertEqual((receipt["status"], receipt["errorCode"]), ("cancellation_retention_expired", "cancellation_retention_expired"))
        for _ in range(2):
            with self.assertRaises(rpc.RpcError) as refused:
                self.app.execute(self.payload, key)
            self.assertEqual((refused.exception.status, refused.exception.code), (409, "cancellation_retention_expired"))
        # Re-cancelling must not silently extend a window that already closed.
        with self.assertRaises(rpc.RpcError) as rearmed:
            self.app.cancel(self.run_id, key, digest)
        self.assertEqual((rearmed.exception.status, rearmed.exception.code), (409, "cancellation_retention_expired"))
        self.assertEqual(self.app.sweep_retention()["expired"], 1)
        db = self.app._connect()
        try:
            row = db.execute("SELECT status,expires_at FROM rpc_run WHERE idempotency_key=?", (key,)).fetchone()
        finally:
            db.close()
        # Retired, but still the durable reason the run may not be claimed.
        self.assertEqual(row["status"], "cancellation_retention_expired")
        self.assertEqual(self.calls, 0)

    def test_retention_sweep_reaps_only_rows_without_cancel_intent(self) -> None:
        digest = rpc.canonical_digest(rpc.validate_request(self.payload, f"{self.run_id}:1", self.config))
        old = time.time() - self.config.terminal_retention_seconds - 1
        fresh = time.time()
        rows = [
            (":10", "completed", old, None), (":11", "failed", old, None),
            (":12", "completed", fresh, None), (":13", "failed", fresh, None),
            (":14", "cancelled", old, None), (":15", "cancel_requested", old, None),
            (":16", "running", old, None), (":17", "execution_unknown", old, None),
            (":18", "cancelled", old, old), (":19", "completed", old, None),
        ]
        db = self.app._connect()
        try:
            for suffix, status, updated_at, expires_at in rows:
                db.execute(
                    "INSERT INTO rpc_run (idempotency_key, request_digest, status, response_json, error_code, started_at, updated_at, expires_at)"
                    " VALUES (?, ?, ?, NULL, ?, ?, ?, ?)",
                    (f"{self.run_id}{suffix}", digest, status, status, old, updated_at, expires_at))
        finally:
            db.close()
        outcome = self.app.sweep_retention()
        db = self.app._connect()
        try:
            remaining = {row["idempotency_key"].split(":")[1]: (row["status"], row["expires_at"] is not None)
                         for row in db.execute("SELECT idempotency_key,status,expires_at FROM rpc_run").fetchall()}
        finally:
            db.close()
        self.assertEqual(sorted(remaining), ["12", "13", "14", "15", "16", "17", "18"])
        self.assertEqual(remaining["18"], ("cancellation_retention_expired", True))
        self.assertEqual(remaining["14"][0], "cancelled")
        self.assertEqual(outcome, {"expired": 1, "reaped": 3})

    def test_repeated_request_does_not_repeat_the_sweep_every_time(self) -> None:
        self.app._last_sweep_at = time.time()
        with patch.object(self.app, "sweep_retention", side_effect=AssertionError("swept too often")) as sweep:
            self.app.cancel(self.run_id, f"{self.run_id}:1", "a" * 64)
        sweep.assert_not_called()

    def test_preclaim_cancel_storage_failure_is_fail_closed_then_recovers(self) -> None:
        key = f"{self.run_id}:1"
        digest = rpc.canonical_digest(rpc.validate_request(self.payload, key, self.config))
        url = f"http://127.0.0.1:{self.server.server_port}/v1/approved-runs/{self.run_id}"
        headers = {"Authorization": f"Bearer {self.config.token}", "Idempotency-Key": key,
                   "X-Biogenius-Request-Digest": digest}
        with patch.object(rpc.sqlite3, "connect", side_effect=sqlite3.OperationalError("disk I/O error")):
            with self.assertRaises(HTTPError) as unavailable:
                urlopen(Request(url, headers=headers, method="DELETE"), timeout=5)
            self.assertEqual(unavailable.exception.code, 503)
            self.assertEqual(json.loads(unavailable.exception.read())["error"], "cancellation_storage_unavailable")
            unavailable.exception.close()
            for attempt in (lambda: self.app.cancel(self.run_id, key, digest), lambda: self.app.execute(self.payload, key)):
                with self.assertRaises(rpc.RpcError) as blocked:
                    attempt()
                self.assertEqual((blocked.exception.status, blocked.exception.code), (503, "cancellation_storage_unavailable"))
        with urlopen(Request(url, headers=headers, method="DELETE"), timeout=5) as response:
            self.assertEqual(json.loads(response.read()), {"status": "cancelled", "cleanupVerified": True})
        with self.assertRaisesRegex(rpc.RpcError, "execution_cancelled"):
            self.app.execute(self.payload, key)
        with rpc._PROCESS_LOCK:
            self.assertNotIn(key, rpc._CANCEL_WRITE_FAILED)
        self.assertEqual(self.calls, 0)

    def test_tombstone_commit_failure_rolls_back_without_recording_a_cancel(self) -> None:
        key = f"{self.run_id}:1"
        digest = rpc.canonical_digest(rpc.validate_request(self.payload, key, self.config))
        real_connect = rpc.sqlite3.connect
        with patch.object(rpc.sqlite3, "connect", lambda *args, **kwargs: FailingCommit(real_connect(*args, **kwargs))):
            with self.assertRaises(rpc.RpcError) as unavailable:
                self.app.cancel(self.run_id, key, digest)
            self.assertEqual((unavailable.exception.status, unavailable.exception.code), (503, "cancellation_storage_unavailable"))
            with self.assertRaises(rpc.RpcError) as blocked:
                self.app.execute(self.payload, key)
            self.assertEqual((blocked.exception.status, blocked.exception.code), (503, "cancellation_storage_unavailable"))
        db = self.app._connect()
        try:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM rpc_run").fetchone()[0], 0)
        finally:
            db.close()
        with self.assertRaisesRegex(rpc.RpcError, "execution_not_found"):
            self.app.get_status(self.run_id, key)
        self.assertEqual(self.calls, 0)

    def test_execution_claim_storage_failure_never_starts_the_executor(self) -> None:
        key = f"{self.run_id}:1"
        with patch.object(rpc.sqlite3, "connect", side_effect=sqlite3.OperationalError("disk I/O error")):
            with self.assertRaises(rpc.RpcError) as unavailable:
                self.app.execute(self.payload, key)
            self.assertEqual((unavailable.exception.status, unavailable.exception.code), (503, "execution_storage_unavailable"))
            with self.assertRaises(HTTPError) as denied:
                self.post(token=self.config.token)
            self.assertEqual(denied.exception.code, 503)
            self.assertEqual(json.loads(denied.exception.read())["error"], "execution_storage_unavailable")
            denied.exception.close()
        self.assertEqual(self.calls, 0)


if __name__ == "__main__":
    unittest.main()
