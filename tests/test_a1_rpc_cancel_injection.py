import os
from contextlib import closing
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import Mock, patch

worker = Path(__file__).resolve().parents[1] / "services" / "biomni-worker"
sys.path.insert(0, str(worker))
import rpc_server as rpc


class RpcCancelExecutorTests(unittest.TestCase):
    def setUp(self):
        self.path = Path(tempfile.mkdtemp(dir=os.environ.get("BIOAGENT_TEST_TMPDIR")))
        self.addCleanup(self.remove_temp)
        self.run_id = "00000000-0000-4000-8000-000000000071"
        self.key = self.run_id + ":1"
        self.digest = "a" * 64
        self.config = rpc.Config(token="test", db_path=self.path / "rpc.db", enabled=True,
            sandbox_policy=rpc.A1_BROKER_POLICY, max_cpu_seconds=60, max_memory_mb=512, max_tool_calls=4,
            execution_timeout=60, duplicate_wait=1, source_root=self.path, data_path=self.path,
            service_uid=None, egress_policy="broker-only-v1", https_proxy="")
        self.addCleanup(rpc._CANCELLED_KEYS.discard, self.key)

    def remove_temp(self):
        for name in ("rpc.db", "rpc.db-wal", "rpc.db-shm"):
            (self.path / name).unlink(missing_ok=True)
        self.path.rmdir()

    def application(self, cancel=None):
        app = rpc.RpcApplication(self.config, cancel_executor=cancel)
        now = time.time()
        with closing(sqlite3.connect(self.config.db_path)) as db, db:
            db.execute("INSERT INTO rpc_run(idempotency_key,request_digest,status,started_at,updated_at) VALUES (?,?, 'running',?,?)",
                       (self.key, self.digest, now, now))
        return app

    def stored_status(self):
        with closing(sqlite3.connect(self.config.db_path)) as db, db:
            return db.execute("SELECT status FROM rpc_run WHERE idempotency_key=?", (self.key,)).fetchone()[0]

    def test_injected_handler_receives_exact_key_only_after_durable_cancel_intent(self):
        calls = []
        def cancel(key):
            calls.append((key, self.stored_status()))
        app = self.application(cancel)
        with patch.object(rpc, "control_runner", side_effect=AssertionError("legacy runner must not be selected")):
            status, body = app.cancel(self.run_id, self.key, self.digest)
        self.assertEqual((status, body), (202, {"status": "cancellation_requested"}))
        self.assertEqual(calls, [(self.key, "cancel_requested")])
        self.assertEqual(self.stored_status(), "cancel_requested")
        self.assertNotIn("cleanupVerified", body)

    def test_handler_may_wait_for_execution_thread_acquiring_process_lock(self):
        acquired = threading.Event()
        threads = []
        def worker():
            with rpc._PROCESS_LOCK:
                acquired.set()
        def cancel(_key):
            thread = threading.Thread(target=worker)
            threads.append(thread)
            thread.start()
            if not acquired.wait(1): raise RuntimeError("execution thread blocked")
        app = self.application(cancel)
        try:
            self.assertEqual(app.cancel(self.run_id, self.key, self.digest)[0], 202)
            self.assertTrue(acquired.is_set())
        finally:
            for thread in threads: thread.join(timeout=2)

    def test_mismatched_digest_never_calls_handler(self):
        handler = Mock()
        app = self.application(handler)
        with self.assertRaises(rpc.RpcError) as err: app.cancel(self.run_id, self.key, "b" * 64)
        self.assertEqual(err.exception.code, "idempotency_payload_mismatch")
        handler.assert_not_called()
        self.assertEqual(self.stored_status(), "running")

    def test_handler_failure_preserves_unknown_instead_of_cancel_success(self):
        def fail(_key): raise RuntimeError("synthetic failure")
        app = self.application(fail)
        with self.assertRaises(rpc.RpcError) as err: app.cancel(self.run_id, self.key, self.digest)
        self.assertEqual(err.exception.code, "execution_outcome_unknown")
        self.assertEqual(self.stored_status(), "execution_unknown")

    def test_handler_failure_does_not_overwrite_concurrent_terminal_state(self):
        def fail_after_terminal(_key):
            with closing(sqlite3.connect(self.config.db_path)) as db, db:
                db.execute("UPDATE rpc_run SET status='completed' WHERE idempotency_key=?", (self.key,))
            raise RuntimeError("synthetic failure after terminal commit")
        app = self.application(fail_after_terminal)
        with self.assertRaises(rpc.RpcError) as err: app.cancel(self.run_id, self.key, self.digest)
        self.assertEqual(err.exception.code, "execution_outcome_unknown")
        self.assertEqual(self.stored_status(), "completed")

    def test_default_still_calls_existing_runner(self):
        runner = Mock()
        runner.SandboxError = type("SandboxError", (Exception,), {})
        app = self.application()
        with patch.object(rpc, "control_runner", return_value=runner):
            self.assertEqual(app.cancel(self.run_id, self.key, self.digest)[0], 202)
        runner.cancel.assert_called_once_with(self.key)
        self.assertEqual(self.stored_status(), "cancel_requested")


if __name__ == "__main__": unittest.main()
