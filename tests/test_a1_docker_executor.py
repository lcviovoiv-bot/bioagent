from contextlib import closing
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
from a1_docker_executor import A1DockerExecutor, ExecutorError
from a1_docker_identity import DockerIdentityStore

KEY = '00000000-0000-4000-8000-000000000091:1'
DIGEST = 'a' * 64
IMAGE = 'sha256:' + 'b' * 64
ARGS = dict(run_id=KEY[:-2], revision=1, idempotency_key=KEY, request_digest=DIGEST)

class Gate:
    def validate(self, **kwargs): pass

class Engine:
    def __init__(self):
        self.calls = []
        self.created = threading.Event()
        self.release = threading.Event()
    def create(self, identity):
        self.calls.append('create'); self.created.set()
        self.release.wait(2)
        return 'c' * 64
    def verify(self, identity, cid): self.calls.append('verify')
    def start(self, identity, cid): self.calls.append('start')
    def wait(self, identity, cid, cancelled): self.calls.append('wait')
    def stop(self, identity, cid):
        self.calls.append('stop'); self.stopped = (identity.owner, cid)

class ExecutorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = Path(self.tmp.name) / 'rpc.db'
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute('CREATE TABLE rpc_run(idempotency_key TEXT PRIMARY KEY, request_digest TEXT NOT NULL, status TEXT NOT NULL)')
            db.execute("INSERT INTO rpc_run VALUES (?, ?, 'running')", (KEY, DIGEST))
        self.store = DockerIdentityStore(self.db); self.store.provision()
        self.engine = Engine()
        self.executor = A1DockerExecutor(store=self.store, gate=Gate(), engine=self.engine, image_id=IMAGE)
    def invoke(self):
        with self.assertRaises(ExecutorError) as caught: self.executor.execute(**ARGS)
        self.assertEqual(caught.exception.code, 'docker_execution_unknown')
        self.assertFalse(caught.exception.cleanup_verified)
    def test_fixture_lifecycle_and_no_replay(self):
        self.engine.release.set(); self.invoke(); self.invoke()
        self.assertEqual(self.engine.calls, ['create', 'verify', 'start', 'wait', 'stop'])
    def test_cancel_during_create_prevents_start(self):
        thread = threading.Thread(target=self.invoke); thread.start()
        self.assertTrue(self.engine.created.wait(2))
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("UPDATE rpc_run SET status='cancel_requested' WHERE idempotency_key=?", (KEY,))
        errors = []
        def cancel():
            try: self.executor.cancel(**ARGS)
            except ExecutorError as exc: errors.append(exc.code)
        cancellation = threading.Thread(target=cancel); cancellation.start()
        self.assertTrue(self.executor._active[KEY].cancelled.wait(2))
        self.engine.release.set(); thread.join(3); cancellation.join(3)
        self.assertFalse(thread.is_alive() or cancellation.is_alive())
        self.assertEqual(errors, ['docker_cleanup_unverified'])
        self.assertNotIn('start', self.engine.calls)
        self.assertIn('stop', self.engine.calls)
    def test_cancel_after_start_transition_still_stops_exact_container(self):
        self.engine.release.set()
        start_entered = threading.Event()
        release_start = threading.Event()
        def start(identity, cid):
            start_entered.set()
            self.assertTrue(release_start.wait(2))
            self.engine.calls.append('start')
        self.engine.start = start
        execution = threading.Thread(target=self.invoke)
        execution.start()
        self.assertTrue(start_entered.wait(2))
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute("UPDATE rpc_run SET status='cancel_requested' WHERE idempotency_key=?", (KEY,))
        errors = []
        def cancel():
            try: self.executor.cancel(**ARGS)
            except ExecutorError as exc: errors.append((exc.code, exc.cleanup_verified))
        cancellation = threading.Thread(target=cancel)
        cancellation.start()
        self.assertTrue(self.executor._active[KEY].cancelled.wait(2))
        release_start.set()
        execution.join(3); cancellation.join(3)
        self.assertFalse(execution.is_alive() or cancellation.is_alive())
        self.assertEqual(errors, [('docker_cleanup_unverified', False)])
        with closing(sqlite3.connect(self.db)) as db:
            owner, state = db.execute("SELECT owner, state FROM docker_identity WHERE run_key=?", (KEY,)).fetchone()
        self.assertEqual(state, 'unknown')
        self.assertIn('start', self.engine.calls)
        self.assertEqual(self.engine.stopped, (owner, 'c' * 64))

    def test_gate_rejection_never_dispatches(self):
        class Reject:
            def validate(self, **kwargs): raise ValueError('secret')
        self.executor = A1DockerExecutor(store=self.store, gate=Reject(), engine=self.engine, image_id=IMAGE)
        self.invoke(); self.assertEqual(self.engine.calls, [])
    def test_missing_capability_and_invalid_binding(self):
        with self.assertRaises(ExecutorError): A1DockerExecutor(store=self.store, gate=None, engine=self.engine, image_id=IMAGE)
        with self.assertRaises(ExecutorError): self.executor.execute(**dict(ARGS, revision=2))
        self.assertEqual(self.engine.calls, [])
    def test_bind_failure_stops_exact_created_identity(self):
        for raises in (False, True):
            with self.subTest(raises=raises):
                # Each attempt needs a fresh RPC identity.
                if raises:
                    with closing(sqlite3.connect(self.db)) as db, db:
                        db.execute("DELETE FROM docker_identity")
                self.engine = Engine(); self.engine.release.set()
                self.executor = A1DockerExecutor(store=self.store, gate=Gate(), engine=self.engine, image_id=IMAGE)
                original = self.store.bind_created
                def fail(key, cid):
                    if raises: raise OSError('journal unavailable')
                    return False
                self.store.bind_created = fail
                try: self.invoke()
                finally: self.store.bind_created = original
                with closing(sqlite3.connect(self.db)) as db:
                    owner = db.execute("SELECT owner FROM docker_identity WHERE run_key=?", (KEY,)).fetchone()[0]
                self.assertEqual(self.engine.stopped, (owner, 'c' * 64))
                self.assertNotIn('start', self.engine.calls)

    def test_engine_exception_is_unknown_and_no_retry(self):
        def bad(identity): self.engine.calls.append('create'); raise OSError('daemon disconnected')
        self.engine.create = bad
        self.invoke(); self.invoke()
        self.assertEqual(self.engine.calls, ['create'])

if __name__ == '__main__': unittest.main()
