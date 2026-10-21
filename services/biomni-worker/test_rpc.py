"""Standard-library contract tests; no Biomni dependencies or network access."""
from __future__ import annotations

import importlib.util
import json
import tempfile
import threading
import time
import unittest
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


class RpcContractTests(unittest.TestCase):
    def setUp(self) -> None:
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

        def executor(plan, budget, config, run_id, revision):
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

    def post(self, payload=None, token=None):
        body = json.dumps(payload if payload is not None else self.payload).encode("utf-8")
        headers = {"Content-Type": "application/json", "Idempotency-Key": f"{self.run_id}:1"}
        if token is not None:
            headers["Authorization"] = f"Bearer {token}"
        return urlopen(Request(self.url, data=body, headers=headers, method="POST"), timeout=5)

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

    def test_a1_executor_fails_closed_without_exact_tool_counter(self) -> None:
        with self.assertRaises(rpc.RpcError) as unavailable:
            rpc.execute_a1(
                self.payload["plan"],
                self.payload["budget"],
                self.config,
                self.run_id,
                1,
            )
        self.assertEqual(unavailable.exception.status, 503)
        self.assertEqual(unavailable.exception.code, "tool_call_budget_enforcement_unavailable")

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
                "INSERT INTO rpc_run VALUES (?, ?, 'running', NULL, NULL, ?, ?)",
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
        self.assertEqual(json.loads(post_error[0].read())["error"], "execution_cancelled")
        post_error[0].close()
        db = self.app._connect()
        try:
            row = db.execute("SELECT status FROM rpc_run").fetchone()
            self.assertEqual(row["status"], "cancelled")
        finally:
            db.close()


if __name__ == "__main__":
    unittest.main()
