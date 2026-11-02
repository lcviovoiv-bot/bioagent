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
                def blocked(*args):entered.set();release.wait(2);return original(*args)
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

    def test_stop_during_creation_denies_and_closes_late_sender(self):
        sender=self.d._sender;self.bootstrap()
        entered=threading.Event();release=threading.Event();self.addCleanup(release.set)
        def create(*a):entered.set();release.wait(2);return sender
        with patch('a1_node_grant_client.validate_projection',side_effect=lambda p,*a:p),patch('a1_guardian_launcher.SupervisedDockerSender',side_effect=create):
            thread,errors=self.run_thread(lambda:self.d._execute({}))
            self.assertTrue(entered.wait(1))
            self.assertEqual(self.d.control('stop',self.d._locator)['status'],'cancel_requested')
            release.set();thread.join(2)
        self.assertEqual(errors,[]);self.assertIsNone(self.d._sender)
        self.assertEqual(sender.sent,[]);self.assertEqual(self.controls,['deny']);self.assertEqual(self.closes,[True])
        self.assertEqual(self.d._state,'cancel_requested')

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
        self.assertEqual(self.d._state,'deny_committed')

    def test_concurrent_stops_share_epoch_and_scope_ack(self):
        threads=[self.run_thread(lambda:self.d.control('stop',self.d._locator)) for _ in range(4)]
        for thread,errors in threads:thread.join(2);self.assertEqual(errors,[])
        self.assertEqual(self.d._epoch,1)
        acks=[e for e in self.d._stop_evidence if 'ack' in e]
        self.assertEqual(len(acks),4)
        self.assertTrue(all(e['sender'] is self.d._sender and e['epoch']==1 and e['execDenied'] for e in acks))

    def test_shutdown_and_quarantine_use_deny_first(self):
        def fence():
            self.assertEqual(self.controls[-1],'deny')
            return {'status':'deny_committed'}
        self.d._fence.stop=fence;self.d._fence.quarantine=fence
        self.d._quarantine();self.d.shutdown()
        self.assertEqual(self.controls,['deny','deny'])

if __name__=='__main__':unittest.main()


