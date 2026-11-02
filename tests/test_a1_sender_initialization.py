"""Initialization failure matrix: explicit close/EOF/bounded reap, no GC."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from types import SimpleNamespace
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
import a1_guardian_restricted_engine as module
from test_a1_docker_wire_gate import projection


class InitializationTests(unittest.TestCase):
    def exercise(self,fault):
        events=[];sockets=[];processes=[];records=[];clock=[10.0];pairs=[0];reads=[0]
        class Socket:
            def __init__(self,label):self.label=label;self.closed=False
            def settimeout(self,value):events.append(('timeout',self.label,value))
            def close(self):self.closed=True;events.append(('close',self.label))
        def pair():
            pairs[0]+=1
            if fault=='socketpair'+str(pairs[0]):raise OSError('fixture_socketpair')
            result=tuple(Socket(str(pairs[0])+side) for side in ('parent','child'))
            sockets.extend(result);return result
        class Process:
            def __init__(self,**kwargs):
                self.role='helper' if kwargs['target'] is module._containment_main else 'sender'
                self.pid=None;self.alive=False;self.joins=[];self.killed=False
                if fault==self.role+'_factory':raise OSError('fixture_process_factory')
                processes.append(self)
            def start(self):
                if fault==self.role+'_start':raise OSError('fixture_process_start')
                self.pid=len(processes);self.alive=True;events.append(('started',self.role))
                if fault==self.role+'_start_partial':raise OSError('fixture_process_start_partial')
            def join(self,timeout=None):self.joins.append(timeout);events.append(('join',self.role,timeout))
            def is_alive(self):return self.alive
            def kill(self):self.killed=True;self.alive=False;events.append(('kill',self.role))
        context=SimpleNamespace(Process=Process)
        class Thread:
            def __init__(self,**kwargs):pass
            def start(self):
                if fault=='watcher_start':raise RuntimeError('fixture_watcher_start')
        def receive(sock):
            reads[0]+=1
            if reads[0]==1:
                if fault=='helper_timeout':raise TimeoutError('fixture_helper_timeout')
                if fault=='helper_ack':return {'containmentReady':False}
                if fault=='deadline':clock[0]=12.0
                return {'containmentReady':True}
            if fault=='sender_timeout':raise TimeoutError('fixture_sender_timeout')
            if fault=='sender_ack':return {'ready':True,'daemonId':'different'}
            return {'ready':True,'daemonId':'daemon'}
        sender=module.SupervisedDockerSender.__new__(module.SupervisedDockerSender)
        with patch.object(module.socket,'socketpair',side_effect=pair),patch.object(module.multiprocessing,'get_context',return_value=context),patch.object(module.threading,'Thread',Thread),patch.object(module,'_recv',side_effect=receive),patch.object(module,'_containment_record',side_effect=lambda *args:records.append(args)),patch.object(module.time,'monotonic',side_effect=lambda:clock[0]):
            with self.assertRaises((OSError,PermissionError,RuntimeError)):
                sender.__init__({'daemon_id':'daemon','owner_id':'b'*64},projection(),{},12,20,fence_path='/fixture-only')
        self.assertTrue(sender._containment_requested)
        self.assertTrue(sender._dead)
        self.assertTrue(all(sock.closed for sock in sockets))
        self.assertTrue(any(row[2]=='containment_pending_sender_init_failed' for row in records))
        for process in processes:
            self.assertFalse(process.alive)
            if process.pid is not None:
                self.assertTrue(process.killed);self.assertEqual(process.joins,[.5,.5])
            else:self.assertEqual(process.joins,[])
        joins=[i for i,event in enumerate(events) if event[0]=='join']
        if joins:
            self.assertLess(next(i for i,event in enumerate(events) if event==('close','1parent')),min(joins))
        return sender,events

    def test_expired_after_ready_explicitly_closes_liveness_and_reaps(self):self.exercise('deadline')
    def test_helper_start_failure_before_and_after_pid(self):
        for fault in ('helper_start','helper_start_partial'):
            with self.subTest(fault=fault):self.exercise(fault)
    def test_helper_readiness_timeout_or_bad_ack(self):
        for fault in ('helper_timeout','helper_ack'):
            with self.subTest(fault=fault):self.exercise(fault)
    def test_every_socketpair_and_process_factory_failure(self):
        for fault in ('socketpair1','socketpair2','socketpair3','helper_factory','sender_factory'):
            with self.subTest(fault=fault):self.exercise(fault)
    def test_sender_start_readiness_and_watcher_failure(self):
        for fault in ('sender_start','sender_start_partial','sender_timeout','sender_ack','watcher_start'):
            with self.subTest(fault=fault):self.exercise(fault)

    def test_lost_business_response_requests_containment_and_no_retry(self):
        import threading,time
        events=[]
        class Socket:
            def __init__(self,label):self.label=label
            def close(self):events.append(('close',self.label))
        class Process:
            def is_alive(self):return True
            def kill(self):events.append(('kill','sender'))
            def join(self,timeout):events.append(('join',timeout))
        sender=module.SupervisedDockerSender.__new__(module.SupervisedDockerSender)
        sender._dead=False;sender._lock=threading.Lock();sender._containment_lock=threading.Lock();sender._containment_requested=False
        sender._sock=Socket('business');sender._control=Socket('control');sender._supervisor_control=Socket('liveness');sender._process=Process()
        sender.generation='a'*64;sender._binding=module.holder_binding(projection())
        with patch.object(module,'_send') as sent,patch.object(module,'_recv',side_effect=EOFError('sender_closed')):
            with self.assertRaises(EOFError):sender.send('create',None,command={'operationId':'1'*64},send_deadline=time.monotonic()+1)
            self.assertEqual(sent.call_count,1)
        self.assertTrue(sender._dead);self.assertTrue(sender._containment_requested)
        self.assertIn(('close','liveness'),events);self.assertIn(('kill','sender'),events)

if __name__=='__main__':unittest.main()

