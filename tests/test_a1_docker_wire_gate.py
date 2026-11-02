"""Local deterministic wire/permit negatives; never access a real daemon."""
import json
from pathlib import Path
import sys
import threading
import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
import a1_docker_wire_transport as wire
WIRE_SOCKET=wire.WireSocket
from a1_guardian_restricted_engine import SenderLease,RestrictedDockerEngine,holder_binding
from a1_guardian_effect_fence import digest


def projection():
    return {'guardianGeneration':'a'*64,'storageGeneration':'b'*64,'dispatchId':'d'*64,
        'executionId':'e','instance':'i','startNonce':'n','epoch':1,'runId':'run','revision':1,
        'revisionId':'rev','requestDigest':'f'*64}


class SocketFixture:
    def __init__(self,chunk=7):self.sent=[];self.chunk=chunk;self.closed=False
    def send(self,data,flags=0):
        if self.closed:raise OSError('closed')
        part=bytes(data[:self.chunk]);self.sent.append(part);return len(part)
    def shutdown(self,*a):pass
    def close(self):self.closed=True


def stream(gate,raw=b'',chunk=7):
    obj=WIRE_SOCKET.__new__(WIRE_SOCKET)
    obj._gate=gate;obj._buffer=bytearray(raw);obj._closed=threading.Event();obj._socket=SocketFixture(chunk)
    obj._wait=lambda writing,end:wire._deadline(end)
    obj._read=lambda end:(_ for _ in ()).throw(wire.WireError('fixture_truncated'))
    return obj


class WireTests(unittest.TestCase):
    def lease(self):return SenderLease(projection(),time.monotonic()+20,time.monotonic()+30)
    def arm(self,lease,operation='1'*64,deadline=None):
        return lease.admit({'operationId':operation,'phase':'docker_start'},deadline or time.monotonic()+1,holder_binding(projection()))

    def test_all_partial_boundaries_recheck_permanent_deny(self):
        # Representative serialized requests and every bootstrap component.
        pieces=[b'POST /v1.48/containers/create HTTP/1.1\r\n\r\n',b'{"Image":"approved"}',
                b'POST /v1.48/containers/c/start HTTP/1.1\r\n\r\n',b'attach headers',b'MAGIC',
                b'\0\0\0\x10',b'{"manifest":1}',b'sealed bytes'*5,b'{"language":"python"}\n']
        for payload in pieces:
            for boundary in range((len(payload)+6)//7):
                with self.subTest(size=len(payload),boundary=boundary):
                    lease=self.lease();permit=self.arm(lease)
                    obj=stream(lambda write:lease.write(permit.deadline,write,permit=permit))
                    waits=[0]
                    def wait(*a):
                        if waits[0]==boundary:lease.command({**lease.identity,'action':'deny','sequence':1,'deadline':None})
                        waits[0]+=1
                    obj._wait=wait
                    with self.assertRaises(PermissionError):obj.write(payload,time.monotonic()+1)
                    self.assertEqual(b''.join(obj._socket.sent),payload[:boundary*7])

    def test_eagain_returns_to_wait_and_deny_blocks_retry(self):
        lease=self.lease();permit=self.arm(lease);obj=stream(lambda write:lease.write(permit.deadline,write,permit=permit))
        obj._socket.send=lambda *a:(_ for _ in ()).throw(BlockingIOError())
        waits=[0]
        def wait(*a):
            waits[0]+=1
            if waits[0]==2:lease.command({**lease.identity,'action':'deny','sequence':1,'deadline':None})
        obj._wait=wait
        with self.assertRaises(PermissionError):obj.write(b'body',time.monotonic()+1)
        self.assertEqual(waits[0],2)

    def test_connection_reset_is_unknown_with_cause_and_no_retry(self):
        obj=stream(lambda write:write());reset=ConnectionResetError('fixture reset');attempts=[]
        def receive(*args):attempts.append('recv');raise reset
        obj._socket.recv=receive
        with self.assertRaises(wire.WireError) as error:WIRE_SOCKET._read(obj,time.monotonic()+1)
        self.assertIs(error.exception.__cause__,reset)
        self.assertEqual(str(error.exception),'docker_read_unknown');self.assertEqual(attempts,['recv'])
        broken=BrokenPipeError('fixture broken')
        def send(*args):attempts.append('send');raise broken
        obj._socket.send=send
        with self.assertRaises(wire.WireError) as error:obj.write(b'create bytes',time.monotonic()+1)
        self.assertIs(error.exception.__cause__,broken)
        self.assertEqual(str(error.exception),'docker_write_unknown');self.assertEqual(attempts,['recv','send'])

    def test_duplicate_operation_old_binding_and_expired_permit_denied(self):
        lease=self.lease();self.arm(lease)
        with self.assertRaises(PermissionError):self.arm(lease)
        self.assertFalse(lease.check())
        lease=self.lease();binding=holder_binding(projection());binding['epoch']=0
        with self.assertRaises(PermissionError):lease.admit({'operationId':'2'*64,'phase':'docker_create'},time.monotonic()+1,binding)
        with self.assertRaises(PermissionError):self.arm(lease,deadline=time.monotonic()-1)

    def test_renew_never_extends_original_operation(self):
        with patch('a1_guardian_restricted_engine.time.monotonic',return_value=10) as clock:
            lease=SenderLease(projection(),12,100);permit=self.arm(lease,deadline=11)
            lease.command({**lease.identity,'action':'renew','sequence':1,'deadline':30})
            clock.return_value=11.1
            with self.assertRaises(PermissionError):lease.write(permit.deadline,lambda:self.fail('expired write'),permit=permit)

    def test_partial_progress_never_resets_two_second_operation(self):
        with patch('a1_guardian_restricted_engine.time.monotonic',return_value=10) as clock:
            lease=SenderLease(projection(),20,30);permit=self.arm(lease,deadline=12)
            obj=stream(lambda write:lease.write(permit.deadline,write,permit=permit),chunk=1)
            original=obj._socket.send
            def partial(*args):
                result=original(*args);clock.return_value+=.75;return result
            obj._socket.send=partial
            with self.assertRaises((PermissionError,wire.WireError)):obj.write(b'long-input',12)
            self.assertEqual(b''.join(obj._socket.sent),b'lon')
            self.assertEqual(permit.deadline,12)

    def test_endpoint_rebinding_denied_before_connect(self):
        info=SimpleNamespace(st_mode=0o140600,st_dev=1,st_ino=99)
        with patch.object(wire.os,'lstat',return_value=info),patch.object(wire.socket,'socket') as connect:
            with self.assertRaises(wire.WireError):wire.WireSocket('/fixture',123,None,time.monotonic()+1,(1,1))
            connect.assert_not_called()

    def test_hijack_preserves_preread_and_demultiplexes(self):
        payload=b'{"type":"ready"}\n'
        mux=b'\x02\0\0\0'+(3).to_bytes(4,'big')+b'err'+b'\x01\0\0\0'+len(payload).to_bytes(4,'big')+payload
        obj=stream(lambda f:f(),b'HTTP/1.1 101 UPGRADED\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n'+mux)
        self.assertEqual(obj.response(time.monotonic()+1,True),(101,b''))
        self.assertEqual(wire.HijackFrames(obj,None).recv(1),payload)

    def test_strict_headers_framing_and_mux_limits(self):
        cases=[b'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nContent-Length: 2\r\n\r\n{}',
            b'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nTransfer-Encoding: chunked\r\n\r\n{}',
            b'HTTP/1.1 200 OK\r\nContent-Length: 1048577\r\n\r\n',
            b'HTTP/1.1 200 OK\r\nX: '+b'x'*16384+b'\r\n\r\n',
            b'HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\n{}',
            b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1;evil\r\nx\r\n0\r\n\r\n']
        for raw in cases:
            with self.subTest(raw=raw[:40]),self.assertRaises(wire.WireError):stream(lambda f:f(),raw).response(time.monotonic()+1)
        for header in (b'\x03\0\0\0\0\0\0\x01',b'\x01\1\0\0\0\0\0\x01',b'\x01\0\0\0\0\x20\0\0'):
            with self.assertRaises(wire.WireError):wire.HijackFrames(stream(None,header),None).recv(1)

    def test_route_methods_never_accept_arbitrary_targets(self):
        client=wire.DockerWireClient.__new__(wire.DockerWireClient)
        for target in ('/etc/passwd','a'*12,'a'*64+'?force=1','../x'):
            with self.assertRaises(wire.WireError):client.stop(target,None,time.monotonic()+1)
            with self.assertRaises(wire.WireError):client.inspect(target,None,time.monotonic()+1)

    def engine(self):
        e=RestrictedDockerEngine.__new__(RestrictedDockerEngine);p=projection()
        p['executionCaps']={'image':'repo@sha256:'+'1'*64,'resources':{}}
        e.projection=p;e._lease=SenderLease(p,time.monotonic()+20,time.monotonic()+30)
        e._permit=None;e._frame_gate=None;e._frames=None;e._attach=None
        e.daemon_id='daemon';e._daemon=lambda:'daemon';e.verify=lambda *a,**k:{'State':{'Running':True}}
        e.resources=SimpleNamespace(pids=32,payload_memory_mib=128,payload_cpu_millis=500,scratch_mib=16)
        e.image=p['executionCaps']['image'];e._image_env=[];e.name='bioagent-a1-'+'a'*32;e.labels={'a1.owner':'b'*64}
        e._input_manifest={'requestDigest':'f'*64,'inputs':[]};e._snapshot=SimpleNamespace(close=lambda:None)
        e._wire=wire.DockerWireClient.__new__(wire.DockerWireClient)
        e._wire.endpoint='/fake-only';e._wire.peer_uid=1;e._wire.endpoint_identity=(1,1)
        return e

    def test_actual_engine_routes_create_start_bootstrap_through_gate(self):
        e=self.engine();opened=[];cid='c'*64
        ready=b'{"type":"ready"}\n'
        replies=[b'HTTP/1.1 201 Created\r\nContent-Length: 73\r\n\r\n'+json.dumps({'Id':cid},separators=(',',':')).encode(),
            b'HTTP/1.1 101 UPGRADED\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n'+b'\x01\0\0\0'+len(ready).to_bytes(4,'big')+ready,
            b'HTTP/1.1 204 No Content\r\n\r\n']
        def connect(endpoint,uid,gate,end,identity):
            obj=stream(gate,replies.pop(0));opened.append(obj);return obj
        with patch.object(wire,'WireSocket',side_effect=connect),patch('a1_docker_input_stream.send_sealed',side_effect=lambda stream,*a:stream.write(b'SEALED')):
            with e.admitted({'operationId':'1'*64,'phase':'docker_create'},time.monotonic()+1,holder_binding(e.projection)):
                self.assertEqual(e.create()['containerId'],cid)
            with e.admitted({'operationId':'2'*64,'phase':'docker_start'},time.monotonic()+1,holder_binding(e.projection)):
                self.assertTrue(e.start(cid)['payloadReady'])
        create=b''.join(opened[0]._socket.sent);attach=b''.join(opened[1]._socket.sent);start=b''.join(opened[2]._socket.sent)
        self.assertIn(b'POST /v1.48/containers/create?name=bioagent-a1-',create)
        self.assertIn(b'"ReadonlyRootfs":true',create);self.assertIn(b'"NetworkMode":"none"',create)
        self.assertIn(b'/attach?stream=1&stdin=1&stdout=1&stderr=1',attach)
        from a1_guardian_payload_bootstrap import MAGIC
        self.assertIn(MAGIC,attach);self.assertTrue(attach.endswith(b'SEALED'))
        self.assertIn(b'/start HTTP/1.1',start)

if __name__=='__main__':unittest.main()

