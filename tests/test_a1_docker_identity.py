from contextlib import closing
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "biomni-worker"))
from a1_docker_identity import DockerIdentityError, DockerIdentityStore

class IdentityTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(dir=os.environ.get("BIOAGENT_TEST_TMPDIR")))
        self.addCleanup(self.remove_temp)
        self.db = self.dir / "rpc.db"
        self.key = "00000000-0000-4000-8000-000000000091:1"
        self.digest = "a" * 64
        self.image = "sha256:" + "b" * 64
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("CREATE TABLE rpc_run(idempotency_key TEXT PRIMARY KEY, request_digest TEXT NOT NULL, status TEXT NOT NULL)")
            db.execute("INSERT INTO rpc_run VALUES(?,?,'running')", (self.key, self.digest))
        self.store = DockerIdentityStore(self.db)
        self.store.provision()
    def remove_temp(self):
        for name in ("rpc.db", "rpc.db-journal", "rpc.db-wal", "rpc.db-shm"):
            (self.dir / name).unlink(missing_ok=True)
        self.dir.rmdir()
    def set_status(self, status):
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("UPDATE rpc_run SET status=? WHERE idempotency_key=?", (status, self.key))
    def test_two_independent_controllers_cannot_both_dispatch(self):
        other = DockerIdentityStore(self.db)
        barrier = threading.Barrier(2)
        results, errors = [], []
        def work(store):
            try:
                barrier.wait(timeout=3)
                results.append(store.prepare_for_existing_run(self.key, self.digest, self.image))
            except BaseException as exc: errors.append(exc)
        ts = [threading.Thread(target=work, args=(s,)) for s in (self.store, other)]
        for t in ts: t.start()
        for t in ts: t.join(5)
        self.assertFalse(any(t.is_alive() for t in ts))
        self.assertEqual(errors, [])
        self.assertEqual(sum(nonce is not None for _, nonce in results), 1)
        self.assertEqual(results[0][0], results[1][0])
    def test_cancel_before_create_or_start_fails_closed(self):
        _, nonce = self.store.prepare_for_existing_run(self.key, self.digest, self.image)
        self.set_status("cancel_requested")
        self.assertFalse(self.store.begin(self.key, "prepared", nonce))
        self.set_status("running")
        self.assertTrue(self.store.begin(self.key, "prepared", nonce))
        self.assertTrue(self.store.bind_created(self.key, "c" * 64))
        self.set_status("cancel_requested")
        self.assertFalse(self.store.begin(self.key, "created", nonce))
    def test_cancellation_during_create_records_id_but_never_starts(self):
        _, nonce = self.store.prepare_for_existing_run(self.key, self.digest, self.image)
        self.assertTrue(self.store.begin(self.key, "prepared", nonce))
        self.set_status("cancel_requested")
        self.assertTrue(self.store.bind_created(self.key, "d" * 64))
        entry, is_new = self.store.prepare_for_existing_run(self.key, self.digest, self.image)
        self.assertIsNone(is_new)
        self.assertEqual((entry.state, entry.container_id), ("unknown", "d" * 64))
        self.assertFalse(self.store.begin(self.key, "created", nonce))
    def test_crash_after_create_intent_never_redispatches(self):
        _, nonce = self.store.prepare_for_existing_run(self.key, self.digest, self.image)
        self.assertTrue(self.store.begin(self.key, "prepared", nonce))
        restarted = DockerIdentityStore(self.db)
        entry, new = restarted.prepare_for_existing_run(self.key, self.digest, self.image)
        self.assertIsNone(new)
        self.assertEqual(entry.state, "create_pending")
        self.assertFalse(restarted.begin(self.key, "prepared", nonce))
    def test_restart_observer_cannot_take_over_prepared_intent(self):
        _, nonce = self.store.prepare_for_existing_run(self.key, self.digest, self.image)
        restarted = DockerIdentityStore(self.db)
        entry, observed_nonce = restarted.prepare_for_existing_run(self.key, self.digest, self.image)
        self.assertEqual(entry.state, "prepared")
        self.assertIsNone(observed_nonce)
        self.assertFalse(restarted.begin(self.key, "prepared", observed_nonce))
        self.assertFalse(restarted.begin(self.key, "prepared", "0" * 64))
        self.assertTrue(self.store.begin(self.key, "prepared", nonce))
    def test_late_create_id_is_retained_after_quarantine(self):
        _, nonce = self.store.prepare_for_existing_run(self.key, self.digest, self.image)
        self.assertTrue(self.store.begin(self.key, "prepared", nonce))
        self.store.mark_unknown(self.key)
        self.assertTrue(self.store.bind_created(self.key, "e" * 64))
        entry, observed_nonce = self.store.prepare_for_existing_run(self.key, self.digest, self.image)
        self.assertEqual((entry.state, entry.container_id), ("unknown", "e" * 64))
        self.assertIsNone(observed_nonce)
        self.assertFalse(self.store.begin(self.key, "created", nonce))
    def test_digest_image_id_and_owner_cannot_be_rebound(self):
        entry, nonce = self.store.prepare_for_existing_run(self.key, self.digest, self.image)
        with self.assertRaises(DockerIdentityError): self.store.prepare_for_existing_run(self.key, "f" * 64, self.image)
        with self.assertRaises(DockerIdentityError): self.store.prepare_for_existing_run(self.key, self.digest, "sha256:" + "f" * 64)
        self.assertTrue(self.store.begin(self.key, "prepared", nonce))
        self.assertTrue(self.store.bind_created(self.key, "c" * 64))
        self.assertFalse(self.store.bind_created(self.key, "d" * 64))
        same, _ = self.store.prepare_for_existing_run(self.key, self.digest, self.image)
        self.assertEqual((same.owner, same.container_id), (entry.owner, "c" * 64))
    def test_no_rpc_record_or_nonrunning_record_cannot_allocate(self):
        self.set_status("execution_unknown")
        with self.assertRaises(DockerIdentityError): self.store.prepare_for_existing_run(self.key, self.digest, self.image)
        with self.assertRaises(DockerIdentityError): self.store.prepare_for_existing_run("bad", self.digest, self.image)

if __name__ == "__main__": unittest.main()
