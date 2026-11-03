"""Deterministic final-write boundary tests; no Docker/provider claims."""
import sys,time,threading,unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_guardian_restricted_engine import SenderLease,RestrictedDockerEngine,holder_binding
from a1_guardian_effect_fence import build_exec_payload
from a1_docker_transport import A1DockerTransport

IDENTITY={'guardianGeneration':'a'*64,'storageGeneration':'b'*64,'dispatchId':'d'*64,'executionId':'e','instance':'i','startNonce':'n','epoch':1,'runId':'run','revision':1,'revisionId':'rev','requestDigest':'f'*64}

class WriteBoundaryTests(unittest.TestCase):
    def lease(self,deadline=20):return SenderLease(IDENTITY,deadline,30)
    def test_slow_verify_crossing_permit_or_holder_expiry_writes_zero(self):
        for expiry in ('permit','holder'):
            with self.subTest(expiry=expiry),patch('a1_guardian_restricted_engine.time.monotonic',return_value=10) as clock:
                lease=self.lease(11 if expiry=='holder' else 20)
                engine=RestrictedDockerEngine.__new__(RestrictedDockerEngine)
                engine._frame_gate=None;engine.daemon_id='daemon';writes=[]
                engine._lease=lease
                engine._permit=lease.admit({'operationId':'1'*64,'phase':'docker_exec'},11 if expiry=='permit' else 12,holder_binding(IDENTITY))
                def verify(cid):clock.return_value=12;return {'State':{'Running':True}}
                engine.verify=verify
                class Frames:
                    def execute(self,*args):return engine._guarded_frame_write(lambda:writes.append(b'frame'))
                engine._frames=Frames()
                expected='sender_send_permit_expired' if expiry=='permit' else 'sender_lease_expired'
                with self.assertRaisesRegex(PermissionError,expected):
                    engine.execute('c'*64,build_exec_payload('python','x=1',5000),15,lease=lease,send_deadline=11 if expiry=='permit' else 14)
                self.assertEqual(writes,[]);self.assertIsNone(engine._frame_gate)

    def test_armed_unexpired_guardian_frame_writes_successfully(self):
        with patch('a1_guardian_restricted_engine.time.monotonic',return_value=10):
            lease=self.lease();engine=RestrictedDockerEngine.__new__(RestrictedDockerEngine);writes=[]
            engine._lease=lease;engine._frame_gate=None;engine.daemon_id='daemon'
            engine._permit=lease.admit({'operationId':'1'*64,'phase':'docker_exec'},11,holder_binding(IDENTITY))
            engine.verify=lambda cid:{'State':{'Running':True}}
            class Frames:
                def execute(self,*args):
                    def write():writes.append(b'frame');return {'ok':True}
                    return engine._guarded_frame_write(write)
            engine._frames=Frames()
            result=engine.execute('c'*64,build_exec_payload('python','x=1',5000),15,lease=lease,send_deadline=11)
            self.assertEqual(writes,[b'frame']);self.assertTrue(result['frame']['ok']);self.assertIsNone(engine._frame_gate)

    def transport(self,lease,deadline):
        t=A1DockerTransport.__new__(A1DockerTransport)
        t._lock=threading.Lock();t._write_lock=threading.Lock();t._closed=False;t._in=123
        t._write_gate=lambda write:lease.write(deadline,write)
        t._enter=lambda:None;t._leave=lambda:None
        t._acquire=lambda lock,end:lock.acquire();t._wait=lambda *args:None;t._check=lambda *args:None
        t.close=lambda:setattr(t,'_closed',True)
        return t

    def test_partial_writes_recheck_and_deny_prevents_next_bytes(self):
        with patch('a1_guardian_restricted_engine.time.monotonic',return_value=10):
            lease=self.lease();t=self.transport(lease,15);writes=[]
            def write(fd,view):writes.append(bytes(view[:2]));return 2
            waits=0
            def wait(*args):
                nonlocal waits
                waits+=1
                if waits==2:lease.command({**lease.identity,'action':'deny','sequence':1,'deadline':None})
            t._wait=wait
            with patch('a1_docker_transport.os.write',side_effect=write),self.assertRaises(PermissionError):t.send(b'abcde\n',1)
            self.assertEqual(writes,[b'ab']);self.assertTrue(t._closed)

    def test_normal_partial_writes_complete_exactly_one_frame(self):
        with patch('a1_guardian_restricted_engine.time.monotonic',return_value=10):
            lease=self.lease();t=self.transport(lease,15);writes=[]
            def write(fd,view):part=bytes(view[:2]);writes.append(part);return len(part)
            with patch('a1_docker_transport.os.write',side_effect=write):t.send(b'abcde\n',1)
            self.assertEqual(b''.join(writes),b'abcde\n');self.assertEqual(len(writes),3)

    def test_expired_permit_between_partial_writes_stops_remaining_bytes(self):
        with patch('a1_guardian_restricted_engine.time.monotonic',return_value=10) as clock:
            lease=self.lease();t=self.transport(lease,11);writes=[]
            def write(fd,view):writes.append(bytes(view[:2]));clock.return_value=12;return 2
            with patch('a1_docker_transport.os.write',side_effect=write),self.assertRaises(PermissionError):t.send(b'abcde\n',5)
            self.assertEqual(writes,[b'ab'])

    def test_execution_deadline_also_gates_final_write(self):
        with patch('a1_guardian_restricted_engine.time.monotonic',return_value=10):
            engine=RestrictedDockerEngine.__new__(RestrictedDockerEngine)
            lease=self.lease();engine._lease=lease
            engine._permit=lease.admit({'operationId':'1'*64,'phase':'docker_exec'},11,holder_binding(IDENTITY))
            engine._frame_gate=(lease,15,9)
            with self.assertRaisesRegex(PermissionError,'sender_send_permit_expired'):engine._guarded_frame_write(lambda:self.fail('expired execution wrote'))

    def test_deny_linearizes_after_inflight_write_and_blocks_later_write(self):
        lease=SenderLease(IDENTITY,time.monotonic()+5,time.monotonic()+10)
        entered=threading.Event();release=threading.Event();denied=threading.Event();events=[]
        def write():entered.set();assert release.wait(1);events.append('write');return 1
        writer=threading.Thread(target=lambda:lease.write(time.monotonic()+2,write))
        writer.start();self.assertTrue(entered.wait(1))
        def deny():lease.command({**lease.identity,'action':'deny','sequence':1,'deadline':None});events.append('deny');denied.set()
        stopper=threading.Thread(target=deny);stopper.start();self.assertFalse(denied.wait(.02))
        release.set();writer.join(1);stopper.join(1)
        self.assertEqual(events,['write','deny'])
        with self.assertRaises(PermissionError):lease.write(time.monotonic()+2,lambda:events.append('late'))

    def test_unarmed_guardian_write_is_denied(self):
        engine=RestrictedDockerEngine.__new__(RestrictedDockerEngine);engine._frame_gate=None
        with self.assertRaises(PermissionError):engine._guarded_frame_write(lambda:self.fail('write without permit'))

if __name__=='__main__':unittest.main()
