"""Deterministic lifecycle races; fake sender/authority, no daemon or network."""
import threading
import time
import unittest
from unittest.mock import patch
from pathlib import Path
from test_a1_guardian_launcher_fence import LauncherFenceTests


class StopLifecycleTests(LauncherFenceTests):
    def setUp(self):
        super().setUp()
        d=self.d
        d._envelope['requestDigest']='f'*64
        d._stop=threading.Event();d._effect_lock=threading.Lock()
        d._state='running';d._locator={'runId':'run','revision':1}
        d._execution_thread=None;d._wall_deadline=time.monotonic()+60
        d._principal={};d._container_id=None
        d._lifecycle()
        self.controls=[];self.closes=[]
        def control(action,deadline=None):
            self.controls.append(action)
            return {'sequence':len(self.controls),'action':action,'deny':action=='deny'}
        d._sender.control=control;d._sender.close=lambda:self.closes.append(True)

    def run_thread(self,fn):
        errors=[]
        def run():
            try:fn()
            except BaseException as exc:errors.append(exc)
        thread=threading.Thread(target=run);thread.start()
        self.addCleanup(lambda:thread.join(3))
        return thread,errors

    def test_deny_precedes_blocked_sqlite_and_lock_is_free(self):
        entered=threading.Event();release=threading.Event()
        self.addCleanup(release.set)
        stop=self.d._fence.stop
        def blocked():
            self.assertEqual(self.controls,['deny']);entered.set()
            release.wait(2);return stop()
        self.d._fence.stop=blocked
        thread,errors=self.run_thread(lambda:self.d.control('stop',self.d._locator))
        self.assertTrue(entered.wait(1))
        self.assertTrue(self.d._lifecycle_lock.acquire(timeout=.1))
        self.d._lifecycle_lock.release()
        self.assertTrue(self.d._closing)
        release.set();thread.join(2);self.assertEqual(errors,[])
        self.assertEqual(self.d._state,'deny_committed')

    def test_actual_sqlite_writer_cannot_delay_deny(self):
        import sqlite3
        from contextlib import closing
        denied=threading.Event()
        original=self.d._sender.control
        def control(*args):
            reply=original(*args);denied.set();return reply
        self.d._sender.control=control
        with closing(sqlite3.connect(str(Path(self.temp.name)/'db'))) as db:
            db.execute('BEGIN IMMEDIATE')
            result=[]
            thread,errors=self.run_thread(lambda:result.append(self.d.control('stop',self.d._locator)))
            self.assertTrue(denied.wait(1))
            self.assertTrue(self.d._closing)
            thread.join(2)
            self.assertFalse(thread.is_alive());self.assertEqual(errors,[])
            self.assertEqual(result[0]['status'],'cancel_requested')
            db.rollback()

    def test_malformed_or_lost_ack_never_claims_committed(self):
        for value in (None,{'sequence':True,'action':'deny','deny':True},{'sequence':1,'action':'deny','deny':False}):
            self.d._sender.control=lambda *a:value
            self.assertEqual(self.d.control('stop',self.d._locator)['status'],'cancel_requested')
        def lost(*a):raise OSError('lost')
        self.d._sender.control=lost
        self.assertEqual(self.d.control('stop',self.d._locator)['status'],'cancel_requested')

    def test_stop_during_each_launch_is_sticky_unknown(self):
        for phase in ('create','start'):
            with self.subTest(phase=phase):
                if phase=='start':self.tearDown();self.setUp();self.d._phase('create',None)
                entered=threading.Event();release=threading.Event();self.addCleanup(release.set)
                original=self.d._sender.send
                def blocked(*args,**kwargs):entered.set();release.wait(2);return original(*args,**kwargs)
                self.d._sender.send=blocked
                thread,errors=self.run_thread(lambda:self.d._phase(phase,None if phase=='create' else 'e'*64))
                self.assertTrue(entered.wait(1))
                self.assertEqual(self.d.control('stop',self.d._locator)['status'],'cancel_requested')
                release.set();thread.join(2)
                self.assertEqual(len(errors),1)
                self.assertEqual(self.d.control('stop',self.d._locator)['status'],'cancel_requested')
                self.assertNotEqual(self.d._state,'running')

    def test_late_renew_cannot_install_or_control(self):
        entered=threading.Event();release=threading.Event();self.addCleanup(release.set)
        old=self.d._deadline
        def renew(*a):
            entered.set();release.wait(2)
            return {'action':'continue','leaseDurationMs':30000,'serverNowMs':1000,'leaseUntil':31000}
        self.d._node.renew=renew
        thread,errors=self.run_thread(self.d._renew_once)
        self.assertTrue(entered.wait(1));self.d.control('stop',self.d._locator)
        release.set();thread.join(2)
        self.assertEqual(errors,[]);self.assertEqual(self.d._deadline,old)
        self.assertEqual(self.controls,['deny'])

    def bootstrap(self):
        self.d._projection['leaseDurationMs']=30000
        self.d._projection['executionCaps']['resources'].update(wall_seconds=60,cumulative_cpu_millis=1000,payload_cpu_millis=100)
        self.d._fence.install=lambda p:None
        self.d._node.bootstrap=lambda *a:{'action':'start','projection':self.d._projection}
        self.d._sender=None
        self.d._path=str(Path(self.temp.name)/'db')

    def test_stop_during_creation_denies_and_closes_late_sender(self):
        sender=self.d._sender;self.bootstrap()
        entered=threading.Event();release=threading.Event();self.addCleanup(release.set)
        def create(*a,**kw):entered.set();release.wait(2);return sender
        with patch('a1_node_grant_client.validate_projection',side_effect=lambda p,*a:p),patch('a1_guardian_launcher.SupervisedDockerSender',side_effect=create):
            thread,errors=self.run_thread(lambda:self.d._execute({}))
            self.assertTrue(entered.wait(1))
            self.assertEqual(self.d.control('stop',self.d._locator)['status'],'cancel_requested')
            release.set();thread.join(2)
        self.assertEqual(errors,[]);self.assertIsNone(self.d._sender)
        self.assertEqual(sender.sent,[]);self.assertEqual(self.controls,['deny']);self.assertEqual(self.closes,[True])
        self.assertEqual(self.d._state,'cancel_requested')
        ack=next(e for e in self.d._stop_evidence if 'ack' in e)
        self.assertEqual(ack['epoch'],self.d._epoch)
        self.assertIs(ack['sender'],sender)

    def test_late_bootstrap_has_no_install_creation_or_deadline(self):
        self.bootstrap();old=self.d._deadline
        entered=threading.Event();release=threading.Event();self.addCleanup(release.set)
        def bootstrap(*a):entered.set();release.wait(2);return {'action':'start','projection':self.d._projection}
        self.d._node.bootstrap=bootstrap
        with patch('a1_node_grant_client.validate_projection',side_effect=lambda p,*a:p),patch('a1_guardian_launcher.SupervisedDockerSender') as create,patch.object(self.d._fence,'install') as install:
            thread,errors=self.run_thread(lambda:self.d._execute({}))
            self.assertTrue(entered.wait(1));self.d.control('stop',self.d._locator)
            release.set();thread.join(2)
            create.assert_not_called();install.assert_not_called()
        self.assertEqual(self.d._deadline,old);self.assertEqual(errors,[])
        self.assertEqual(self.d._state,'cancel_requested')

    def test_concurrent_stops_share_epoch_and_scope_ack(self):
        threads=[self.run_thread(lambda:self.d.control('stop',self.d._locator)) for _ in range(4)]
        for thread,errors in threads:thread.join(2);self.assertEqual(errors,[])
        self.assertEqual(self.d._epoch,1)
        acks=[e for e in self.d._stop_evidence if 'ack' in e]
        self.assertGreaterEqual(len(acks),1)
        self.assertTrue(all(e['sender'] is self.d._sender and e['epoch']==1 and e['execDenied'] for e in acks))

    def test_repeat_stop_keeps_ack_but_not_failed_fence(self):
        first=self.d.control('stop',self.d._locator)
        self.assertEqual(first['status'],'deny_committed')
        def eof(*a):raise EOFError()
        self.d._sender.control=eof
        self.assertEqual(self.d.control('stop',self.d._locator)['status'],'deny_committed')
        self.d._fence.stop=lambda:{'status':'stop_pending'}
        self.assertEqual(self.d.control('stop',self.d._locator)['status'],'cancel_requested')
        self.assertEqual(self.controls,['deny'])

    def test_renew_control_crossing_old_deadline_never_installs(self):
        clock=[100.0];self.d._deadline=110.0;self.d._wall_deadline=160.0
        self.d._node.renew=lambda *a:{'action':'continue','leaseDurationMs':30000,'serverNowMs':1000,'leaseUntil':31000}
        def control(*a):clock[0]=111.0;return {'sequence':1,'action':'renew','deny':False}
        self.d._sender.control=control
        with patch('a1_guardian_launcher.time.monotonic',side_effect=lambda:clock[0]):
            self.assertFalse(self.d._renew_once())
        self.assertEqual(self.d._deadline,110.0)
        # The actual sender also rejects renewal once its old lease expires.
        from a1_guardian_restricted_engine import SenderLease
        lease=SenderLease(self.d._projection,110.0,160.0)
        with patch('a1_guardian_restricted_engine.time.monotonic',return_value=111.0):
            with self.assertRaises(PermissionError):
                lease.command({**lease.identity,'sequence':1,'action':'renew','deadline':130.0})
        self.assertTrue(lease.denied)

    def test_receipt_commit_after_shutdown_cannot_overwrite_closing(self):
        import sqlite3
        from contextlib import closing
        import a1_guardian_launcher as launcher
        d=self.d;d._path=str(Path(self.temp.name)/'db');d._lock=threading.Lock()
        d._state='ready';d._locator=None;d._sender=None
        with closing(sqlite3.connect(d._path)) as db,db:
            db.execute('CREATE TABLE authorized_intent(singleton INTEGER PRIMARY KEY,envelope TEXT,request TEXT)')
        entered=threading.Event();release=threading.Event();self.addCleanup(release.set)
        connect=sqlite3.connect
        class ReceiptConnection:
            def __init__(self):self.db=connect(d._path)
            def __enter__(self):self.db.__enter__();return self
            def __exit__(self,*args):
                result=self.db.__exit__(*args)
                entered.set();release.wait(2)
                return result
            def execute(self,*args):return self.db.execute(*args)
            def close(self):self.db.close()
        def connection(*args,**kwargs):
            if threading.current_thread().name=='receipt':return ReceiptConnection()
            return connect(*args,**kwargs)
        result=[];errors=[]
        request={'runId':'run','revision':1};envelope=dict(d._envelope)
        payload={'operationId':envelope['dispatchId'],'payload':{'kind':'authorized_dispatch','envelope':envelope,'effectRequest':request}}
        def run():
            try:result.append(d.data('execute',payload))
            except BaseException as exc:errors.append(exc)
        with patch.object(launcher.sqlite3,'connect',side_effect=connection),patch('a1_node_grant_client.holder_body'),patch('a1_authorized_dispatch.canonical_digest',return_value=envelope['requestDigest']):
            thread=threading.Thread(target=run,name='receipt');thread.start()
            try:
                self.assertTrue(entered.wait(1))
                d.shutdown();state=d._state
            finally:release.set();thread.join(2)
        self.assertEqual(errors,[]);self.assertFalse(thread.is_alive())
        self.assertEqual(d._state,state);self.assertEqual(result[0]['status'],state)
        self.assertIsNone(d._execution_thread)
        with closing(connect(d._path)) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM authorized_intent').fetchone()[0],1)

    def admission_fixture(self):
        import sqlite3
        from contextlib import closing
        d=self.d;d._path=str(Path(self.temp.name)/'db');d._lock=threading.Lock()
        d._state='ready';d._locator=None;d._sender=None
        with closing(sqlite3.connect(d._path)) as db,db:
            db.execute('CREATE TABLE authorized_intent(singleton INTEGER PRIMARY KEY,envelope TEXT,request TEXT)')
        envelope=dict(d._envelope)
        return {'operationId':envelope['dispatchId'],'payload':{'kind':'authorized_dispatch','envelope':envelope,'effectRequest':{'runId':'run','revision':1}}}

    def test_shutdown_between_thread_publication_and_start(self):
        params=self.admission_fixture();d=self.d
        published=threading.Event();release=threading.Event();joined=threading.Event()
        self.addCleanup(release.set)
        start=threading.Thread.start;join=threading.Thread.join
        def start_barrier(thread):
            if thread is d._execution_thread:
                published.set();release.wait(3)
            return start(thread)
        def checked_join(thread,*args,**kwargs):
            if thread is d._execution_thread:
                self.assertTrue(d._execution_start_complete.is_set())
                self.assertTrue(d._execution_started);joined.set()
            return join(thread,*args,**kwargs)
        results=[]
        with patch('a1_node_grant_client.holder_body'),patch('a1_authorized_dispatch.canonical_digest',return_value=d._envelope['requestDigest']),patch.object(threading.Thread,'start',start_barrier),patch.object(threading.Thread,'join',checked_join):
            data,errors=self.run_thread(lambda:results.append(d.data('execute',params)))
            self.assertTrue(published.wait(1))
            self.assertTrue(d._execution_pending)
            self.assertEqual(d.control('stop',d._locator)['status'],'cancel_requested')
            shutdown,shutdown_errors=self.run_thread(d.shutdown)
            self.assertFalse(joined.is_set())
            release.set();data.join(2);shutdown.join(2)
        self.assertFalse(data.is_alive());self.assertFalse(shutdown.is_alive())
        self.assertEqual(errors,[]);self.assertEqual(shutdown_errors,[])
        self.assertTrue(joined.is_set());self.assertIsNone(d._sender)
        self.assertEqual(d._state,'cancel_requested');self.assertEqual(results[0]['status'],'cancel_requested')

    def test_started_thread_before_execute_entry_is_unresolved(self):
        params=self.admission_fixture();d=self.d
        entered=threading.Event();release=threading.Event();self.addCleanup(release.set)
        execute=d._execute
        def delayed(request):entered.set();release.wait(3);execute(request)
        d._execute=delayed
        with patch('a1_node_grant_client.holder_body'),patch('a1_authorized_dispatch.canonical_digest',return_value=d._envelope['requestDigest']),patch.object(d._node,'bootstrap',create=True) as bootstrap:
            result=d.data('execute',params)
            self.assertEqual(result['status'],'accepted');self.assertTrue(entered.wait(1))
            self.assertTrue(d._execution_started);self.assertTrue(d._execution_pending)
            self.assertEqual(d.control('stop',d._locator)['status'],'cancel_requested')
            release.set();d.shutdown()
            bootstrap.assert_not_called()
        self.assertFalse(d._execution_thread.is_alive())
        self.assertEqual(d._state,'cancel_requested');self.assertIsNone(d._sender)

    def test_shutdown_and_quarantine_use_deny_first(self):
        def fence():
            self.assertEqual(self.controls[-1],'deny')
            return {'status':'deny_committed'}
        self.d._fence.stop=fence;self.d._fence.quarantine=fence
        self.d._quarantine();self.d.shutdown()
        self.assertEqual(self.controls,['deny'])

if __name__=='__main__':unittest.main()


