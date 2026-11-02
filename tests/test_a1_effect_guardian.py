import dataclasses
import sqlite3
from contextlib import contextmanager, closing
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest

WORKER = Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'
sys.path.insert(0, str(WORKER))
from a1_effect_guardian import EffectGuardian, GuardianBinding, GuardianEffectResult


def binding():
    return GuardianBinding('run', 'rev', 'user', 'project', 'a' * 64, 'b' * 64,
                           'execution', 'instance', 'nonce', 1, 'c' * 64, 'sha256:' + 'd' * 64, 'e' * 64)


class GuardianTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = str(Path(self.tmp.name) / 'guardian.db')
        self.calls = []
        def confirmed(payload):
            self.calls.append(payload)
            return GuardianEffectResult('confirmed', {'created': 'full-id'})
        self.g = EffectGuardian(self.db, handler=confirmed,
                                bootstrap_authorizer=lambda b, e: e == 'synthetic')
        self.b = binding()

    def test_bootstrap_and_every_binding_field(self):
        with self.assertRaises(PermissionError):
            EffectGuardian(self.db, handler=self.calls.append).register(self.b, 'synthetic')
        with self.assertRaises(PermissionError):
            self.g.register(self.b, 'bad')
        self.g.register(self.b, 'synthetic')
        with self.assertRaises(PermissionError):
            self.g.register(self.b, 'synthetic')
        for field in dataclasses.fields(self.b):
            old = getattr(self.b, field.name)
            if field.name == 'epoch':
                changed = old + 1
            elif field.name in ('dispatch_id', 'approved_content_digest', 'daemon_id', 'owner_id'):
                changed = 'f' * 64
            elif field.name == 'image_digest':
                changed = 'sha256:' + 'f' * 64
            else:
                changed = old + '-other'
            wrong = dataclasses.replace(self.b, **{field.name: changed})
            for call in (lambda: self.g.execute(wrong, 'x', {}),
                         lambda: self.g.stop(wrong), lambda: self.g.status(wrong)):
                with self.subTest(field=field.name), self.assertRaises(PermissionError):
                    call()
        self.assertEqual(self.g.status(self.b)['status'], 'ready')

    def test_binding_rejects_invalid_v2_fields(self):
        for field, value in [('epoch', True), ('epoch', 0), ('epoch', 9007199254740992),
                             ('run_id', 'x' * 257), ('run_id', 'bad space'),
                             ('instance_id', 'x' * 257), ('start_nonce', 'x\x00y'),
                             ('dispatch_id', 'A' * 64), ('approved_content_digest', 'z' * 64),
                             ('daemon_id', 'f' * 63), ('owner_id', 'f' * 65),
                             ('image_digest', 'sha256:' + 'F' * 64)]:
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                dataclasses.replace(self.b, **{field: value})
    def test_unique_intent_and_irreversible_stop_across_reopen(self):
        self.g.register(self.b, 'synthetic')
        self.assertEqual(self.g.execute(self.b, 'op', {'a': 1}), {'status': 'completed', 'result': {'created': 'full-id'}})
        self.assertEqual(self.g.execute(self.b, 'op', {'a': 1}), {'status': 'duplicate', 'operation_state': 'completed'})
        self.assertNotIn(b'full-id', Path(self.db).read_bytes())
        with self.assertRaises(ValueError):
            self.g.execute(self.b, 'op', {'a': 2})
        self.assertEqual(self.g.stop(self.b), {'status': 'deny_committed', 'local_queue_empty': True, 'drained': 'unknown'})
        reopened = EffectGuardian(self.db, handler=self.calls.append,
                                  bootstrap_authorizer=lambda *_: True)
        self.assertEqual(reopened.execute(self.b, 'new', {})['status'], 'denied')
        with self.assertRaises(PermissionError):
            reopened.register(self.b, 'synthetic')
        self.assertEqual(self.calls, [{'a': 1}])

    def test_stop_during_admitted_handler_and_concurrent_busy(self):
        entered, release = threading.Event(), threading.Event()
        def handler(payload):
            entered.set()
            self.assertTrue(release.wait(5))
            return GuardianEffectResult('confirmed', None)
        self.g = EffectGuardian(self.db, handler=handler, bootstrap_authorizer=lambda *_: True)
        self.g.register(self.b, None)
        result = []
        t = threading.Thread(target=lambda: result.append(self.g.execute(self.b, 'op', {})))
        t.start()
        self.assertTrue(entered.wait(5))
        self.assertEqual(self.g.execute(self.b, 'other', {})['status'], 'busy')
        self.assertEqual(self.g.stop(self.b)['status'], 'deny_committed')
        self.assertEqual(self.g.status(self.b), {'status': 'unknown', 'deny_committed': True, 'local_queue_empty': False, 'drained': 'unknown'})
        self.assertEqual(self.g.execute(self.b, 'after', {})['status'], 'denied')
        release.set()
        t.join(5)
        self.assertFalse(t.is_alive())
        self.assertEqual(result[0]['status'], 'completed')
        self.assertEqual(self.g.status(self.b), {'status': 'deny_committed', 'deny_committed': True, 'local_queue_empty': True, 'drained': 'unknown'})

    def test_admitted_effect_may_finish_after_stop_and_never_claims_drained(self):
        entered,release=threading.Event(),threading.Event();effects=[]
        def handler(payload):
            entered.set();self.assertTrue(release.wait(3));effects.append(payload)
            return GuardianEffectResult('confirmed',{'fixture':True})
        guardian=EffectGuardian(self.db,handler=handler,bootstrap_authorizer=lambda *_:True);guardian.register(self.b,None);results=[]
        t=threading.Thread(target=lambda:results.append(guardian.execute(self.b,'op',{'fixture':1})));t.start();self.assertTrue(entered.wait(2))
        stop=guardian.stop(self.b);self.assertEqual(stop['status'],'deny_committed');self.assertEqual(stop['drained'],'unknown');self.assertEqual(effects,[])
        self.assertEqual(guardian.execute(self.b,'later',{})['status'],'denied');release.set();t.join(2)
        self.assertFalse(t.is_alive());self.assertEqual(effects,[{'fixture':1}]);self.assertEqual(guardian.status(self.b)['drained'],'unknown')
    def test_result_commit_failure_never_allows_replay(self):
        guardian=self.g;guardian.register(self.b,'synthetic');original=guardian._connect
        class Proxy:
            def __init__(self,db):self.db=db
            def execute(self,sql,*args):
                if sql.startswith('UPDATE operations SET state='):raise sqlite3.OperationalError('synthetic commit failure')
                return self.db.execute(sql,*args)
            def __getattr__(self,name):return getattr(self.db,name)
        @contextmanager
        def fault():
            with original() as db:yield Proxy(db)
        guardian._connect=fault
        with self.assertRaises(sqlite3.OperationalError):guardian.execute(self.b,'op',{'x':1})
        guardian._connect=original
        self.assertEqual(guardian.execute(self.b,'op',{'x':1})['operation_state'],'unknown')
        self.assertFalse(guardian.stop(self.b)['local_queue_empty']);self.assertEqual(guardian.status(self.b)['drained'],'unknown')
    def test_handler_failure_is_never_retried(self):
        def fail(payload):
            self.calls.append(payload)
            raise RuntimeError('uncertain effect')
        self.g = EffectGuardian(self.db, handler=fail, bootstrap_authorizer=lambda *_: True)
        self.g.register(self.b, None)
        self.assertEqual(self.g.execute(self.b, 'op', 1)['status'], 'unknown')
        self.assertEqual(self.g.execute(self.b, 'op', 1)['operation_state'], 'unknown')
        self.assertEqual(self.calls, [1])
        self.assertEqual(self.g.stop(self.b)['status'], 'deny_committed')
        self.assertEqual(self.g.status(self.b)['status'], 'unknown')

    def test_unknown_and_invalid_handler_outcomes_fail_closed(self):
        outcomes = [GuardianEffectResult('unknown'), None, {'status': 'confirmed'},
                    GuardianEffectResult('confirmed', object())]
        for index, outcome in enumerate(outcomes):
            with self.subTest(index=index):
                db = str(Path(self.tmp.name) / ('case%d.db' % index))
                calls = []
                def handler(payload):
                    calls.append(payload)
                    return outcome
                guardian = EffectGuardian(db, handler=handler, bootstrap_authorizer=lambda *_: True)
                guardian.register(self.b, None)
                self.assertEqual(guardian.execute(self.b, 'op', 1), {'status': 'unknown'})
                self.assertEqual(guardian.execute(self.b, 'op', 1),
                                 {'status': 'duplicate', 'operation_state': 'unknown'})
                self.assertEqual(guardian.stop(self.b),
                                 {'status': 'deny_committed', 'local_queue_empty': False, 'drained': 'unknown'})
                self.assertEqual(calls, [1])

    def test_lost_response_is_not_replayed_or_persisted(self):
        self.g.register(self.b, 'synthetic')
        self.g.execute(self.b, 'op', {'id': 42})  # caller loses the first reply
        reopened = EffectGuardian(self.db, handler=lambda _: self.fail('must not resend'))
        self.assertEqual(reopened.execute(self.b, 'op', {'id': 42}),
                         {'status': 'duplicate', 'operation_state': 'completed'})
        self.assertNotIn(b'full-id', Path(self.db).read_bytes())
        self.assertEqual(self.calls, [{'id': 42}])
    def test_private_recovery_and_stop(self):
        self.g.register(self.b, 'synthetic')
        self.g.execute(self.b, 'legacy', {})
        with closing(sqlite3.connect(self.db)) as db:
            self.assertIsNone(db.execute("SELECT name FROM sqlite_master WHERE name='private_results'").fetchone())
        token = object()
        g = EffectGuardian(self.db, handler=lambda _: GuardianEffectResult('confirmed', 'secret'),
            store_results=True, result_authorizer=lambda *a: a[-1] is token)
        self.assertEqual(g.recover_result(self.b, 'legacy', {}, token), {'status': 'unavailable'})
        self.assertEqual(g.execute(self.b, 'op', {'x': 1})['status'], 'completed')
        with self.assertRaises(PermissionError): g.recover_result(self.b, 'op', {'x': 1}, object())
        with self.assertRaises(ValueError): g.recover_result(self.b, 'op', {'x': 2}, token)
        self.assertEqual(g.recover_result(self.b, 'op', {'x': 1}, token)['result'], 'secret')
        g.stop(self.b)
        with self.assertRaises(PermissionError): g.recover_result(self.b, 'op', {'x': 1}, token)
        g = EffectGuardian(self.db, handler=lambda _: self.fail('replayed'), store_results=True,
            result_authorizer=lambda *a: a[-1] is token, stopped_result_authorizer=lambda *a: a[-1] is token)
        self.assertEqual(g.recover_result(self.b, 'op', {'x': 1}, token)['result'], 'secret')
        self.assertEqual(g.execute(self.b, 'op', {'x': 1})['operation_state'], 'completed')

    def test_private_result_failure_and_limit(self):
        g = EffectGuardian(self.db, handler=lambda _: GuardianEffectResult('confirmed', 'large'),
            bootstrap_authorizer=lambda *_: True, store_results=True, max_result_bytes=2,
            result_authorizer=lambda *_: True)
        g.register(self.b, None)
        self.assertEqual(g.execute(self.b, 'oversize', {})['status'], 'unknown')
        self.assertEqual(g.recover_result(self.b, 'oversize', {}, None)['status'], 'unavailable')
        other = str(Path(self.tmp.name) / 'failure.db')
        g = EffectGuardian(other, handler=lambda _: GuardianEffectResult('confirmed', 'ok'),
            bootstrap_authorizer=lambda *_: True, store_results=True, result_authorizer=lambda *_: True)
        g.register(self.b, None)
        original = g._connect
        class Proxy:
            def __init__(self, db): self.db = db
            def execute(self, sql, *args):
                if sql.startswith('UPDATE operations SET state='): raise sqlite3.OperationalError('injected')
                return self.db.execute(sql, *args)
            def __getattr__(self, name): return getattr(self.db, name)
        @contextmanager
        def fault():
            with original() as db: yield Proxy(db)
        g._connect = fault
        with self.assertRaises(sqlite3.OperationalError): g.execute(self.b, 'op', {})
        g._connect = original
        self.assertEqual(g.execute(self.b, 'op', {})['operation_state'], 'unknown')
        self.assertEqual(g.recover_result(self.b, 'op', {}, None)['status'], 'unavailable')
        with closing(sqlite3.connect(other)) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM private_results').fetchone()[0], 0)

    def test_private_recovery_during_admission(self):
        entered, release = threading.Event(), threading.Event()
        calls = []
        def handler(payload):
            calls.append(payload); entered.set(); release.wait(5)
            return GuardianEffectResult('confirmed', 'ok')
        g = EffectGuardian(self.db, handler=handler, bootstrap_authorizer=lambda *_: True,
                           store_results=True, result_authorizer=lambda *_: True)
        g.register(self.b, None)
        t = threading.Thread(target=lambda: g.execute(self.b, 'op', {})); t.start()
        try:
            self.assertTrue(entered.wait(5))
            self.assertEqual(g.recover_result(self.b, 'op', {}, None)['status'], 'unavailable')
            self.assertEqual(g.execute(self.b, 'op', {})['operation_state'], 'unknown')
        finally:
            release.set(); t.join(5)
        self.assertEqual(g.recover_result(self.b, 'op', {}, None)['result'], 'ok')
        self.assertEqual(calls, [{}])

    def test_killed_process_keeps_unknown_admission_and_stop(self):
        self.g.register(self.b, 'synthetic')
        marker = str(Path(self.tmp.name) / 'entered')
        code = '''
import sys, time
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from a1_effect_guardian import EffectGuardian, GuardianBinding, GuardianEffectResult
b = GuardianBinding('run','rev','user','project','a'*64,'b'*64,'execution','instance','nonce',1,'c'*64,'sha256:'+'d'*64,'e'*64)
def handler(payload):
    Path(sys.argv[3]).write_text('entered')
    time.sleep(60)
EffectGuardian(sys.argv[2], handler=handler).execute(b, 'crash', {'x': 1})
'''
        p = subprocess.Popen([sys.executable, '-c', code, str(WORKER), self.db, marker])
        try:
            deadline = time.monotonic() + 10
            while not Path(marker).exists() and p.poll() is None and time.monotonic() < deadline:
                time.sleep(.02)
            self.assertTrue(Path(marker).exists())
            p.kill()
            p.wait(timeout=5)
            self.assertEqual(self.g.stop(self.b)['status'], 'deny_committed')
            again = EffectGuardian(self.db, handler=self.calls.append)
            self.assertEqual(again.status(self.b), {'status': 'unknown', 'deny_committed': True, 'local_queue_empty': False, 'drained': 'unknown'})
            self.assertEqual(again.execute(self.b, 'crash', {'x': 1})['operation_state'], 'unknown')
            self.assertEqual(again.execute(self.b, 'new', {})['status'], 'denied')
            self.assertEqual(self.calls, [])
        finally:
            if p.poll() is None:
                p.kill()
                p.wait(timeout=5)


if __name__ == '__main__':
    unittest.main()
