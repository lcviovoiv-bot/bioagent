"""Bounded fake TLS over real local socketpair writes; never DNS/provider traffic.

SSL state transitions are deterministic fixtures. Raw send/select/buffer behavior
uses OS sockets, including real capped partial sends and a saturated send buffer.
This does not substitute for certificate or privileged child-isolation testing.
"""
import contextlib
import hashlib
import pathlib
import socket
import ssl
import sys
import threading
import unittest
from unittest.mock import patch
ROOT=pathlib.Path(__file__).resolve().parents[2]
WORKER=ROOT/'services'/'biomni-worker'
sys.path.insert(0,str(WORKER))
import a1_guardian_provider_sender as module

class RawSocket:
    def __init__(self,sock,clock,cap=7):
        self.sock=sock;self.clock=clock;self.cap=cap;self.writes=[];self.connects=0
    def fileno(self):return self.sock.fileno()
    def settimeout(self,value):self.sock.settimeout(value)
    def setblocking(self,value):self.sock.setblocking(value)
    def connect(self,address):self.connects+=1
    def recv(self,count):return self.sock.recv(count)
    def close(self):self.sock.close()
    def send(self,data):
        sent=self.sock.send(data[:self.cap])
        self.writes.append((bytes(data[:sent]),self.clock[0],len(data)))
        return sent

class TLSFixture:
    def __init__(self,outgoing,clock,*,wants=False,response_write=False):
        self.outgoing=outgoing;self.clock=clock;self.wants=wants
        self.handshakes=0;self.write_calls=0;self.read_calls=0
        self.produced=bytearray();self.request=bytearray();self.response_write=response_write
    def emit(self,data):self.produced.extend(data);self.outgoing.write(data)
    def do_handshake(self):
        self.handshakes+=1
        if self.wants and self.handshakes==1:
            self.emit(b'handshake-want-write');raise ssl.SSLWantWriteError()
        if self.wants and self.handshakes==2:
            self.emit(b'handshake-want-read');raise ssl.SSLWantReadError()
    def selected_alpn_protocol(self):return 'http/1.1'
    def write(self,data):
        self.write_calls+=1
        if self.wants and self.write_calls==1:
            self.emit(b'request-want-write');raise ssl.SSLWantWriteError()
        if self.wants and self.write_calls==2:
            self.emit(b'request-want-read');raise ssl.SSLWantReadError()
        # TLS partial plaintext acceptance plus separately capped raw socket writes.
        accepted=min(len(data),23);self.request.extend(data[:accepted]);self.emit(data[:accepted]);return accepted
    def read(self,count):
        self.read_calls+=1
        if self.response_write:
            self.clock[0]=12.01
            self.emit(b'response-phase-TLS-control-record')
            raise ssl.SSLWantWriteError()
        if self.wants and self.read_calls==1:
            self.emit(b'response-want-write');raise ssl.SSLWantWriteError()
        if self.wants and self.read_calls==2:
            self.emit(b'response-want-read');raise ssl.SSLWantReadError()
        return b'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}'

class ContextFixture:
    def __init__(self,owner):self.owner=owner
    def set_alpn_protocols(self,protocols):assert protocols==['http/1.1']
    def wrap_bio(self,incoming,outgoing,**kwargs):
        assert kwargs==dict(server_side=False,server_hostname='api.deepseek.com')
        self.owner.tls=TLSFixture(outgoing,self.owner.clock,wants=self.owner.wants,response_write=self.owner.response_write)
        return self.owner.tls

class Harness:
    def __init__(self,*,wants=False,response_write=False,full_buffer=False,select_action=None):
        self.clock=[10.0];self.wants=wants;self.response_write=response_write
        client,self.peer=socket.socketpair();self.peer.settimeout(0.3)
        self.raw=RawSocket(client,self.clock);self.sender=module.OneShotSender();self.select_action=select_action;self.select_calls=0
        self.real_select=module.select.select;self.full_buffer=full_buffer
        self.filled=0
        if full_buffer:
            client.setsockopt(socket.SOL_SOCKET,socket.SO_SNDBUF,4096);client.setblocking(False)
            for _ in range(1024):
                try:self.filled+=client.send(b'x'*4096)
                except BlockingIOError:break
            else:raise AssertionError('could not bound/fill local socket buffer')
            assert self.filled>0 and not self.real_select([], [client], [], 0)[1]
        self.stack=contextlib.ExitStack()
    def select(self,read,write,error,timeout):
        self.select_calls+=1
        if self.select_calls>512:raise AssertionError('unbounded retry')
        if self.select_action:self.select_action(self)
        return self.real_select(read,write,error,0)
    def receive(self,count):
        # Supply local handshake input on demand; it never comes from a provider.
        self.peer.sendall(b'fixture-peer-input')
        return self.raw.sock.recv(count)
    def __enter__(self):
        self.stack.enter_context(patch.object(module.socket,'getaddrinfo',return_value=[(self.raw.sock.family,socket.SOCK_STREAM,0,'',('local-fixture',443))]))
        self.stack.enter_context(patch.object(module.socket,'socket',return_value=self.raw))
        self.stack.enter_context(patch.object(module.ssl,'create_default_context',return_value=ContextFixture(self)))
        self.stack.enter_context(patch.object(module.time,'monotonic',side_effect=lambda:self.clock[0]))
        self.stack.enter_context(patch.object(module.select,'select',side_effect=self.select))
        self.raw.recv=self.receive
        return self
    def run(self):
        body=b'{"model":"fixture-only"}'
        return self.sender.send(body,body_sha256=hashlib.sha256(body).hexdigest(),api_key='synthetic-not-a-credential',admitted_at=10.0,deadline=12.0)
    def collected(self):
        result=bytearray()
        while True:
            try:part=self.peer.recv(65536)
            except socket.timeout:break
            if not part:break
            result.extend(part)
        return bytes(result)
    def __exit__(self,*args):
        self.stack.close();self.raw.close();self.peer.close()

class FakeTLSTests(unittest.TestCase):
    def test_actual_partial_writes_and_all_want_read_write_phases(self):
        with Harness(wants=True) as h:
            self.assertEqual(h.run(),b'{}')
            self.assertEqual(h.collected(),bytes(h.tls.produced))
            self.assertTrue(any(len(data)<attempted for data,_,attempted in h.raw.writes))
            self.assertTrue(all(at<12 for _,at,_ in h.raw.writes))
            self.assertEqual(h.raw.connects,1);self.assertEqual(h.tls.handshakes,3);self.assertEqual(h.tls.read_calls,3)
            self.assertTrue(bytes(h.tls.request).endswith(b'{"model":"fixture-only"}'))
    def test_deny_between_actual_partial_raw_sends(self):
        def deny_after_one(h):
            if h.raw.writes:h.sender.deny()
        with Harness(select_action=deny_after_one) as h:
            with self.assertRaisesRegex(RuntimeError,'provider_send_denied'):h.run()
            self.assertEqual(len(h.raw.writes),1);self.assertEqual(len(h.collected()),7)
    def test_expiry_between_actual_partial_raw_sends(self):
        def expire_after_one(h):
            if h.raw.writes:h.clock[0]=12.0
        with Harness(select_action=expire_after_one) as h:
            with self.assertRaisesRegex(RuntimeError,'provider_send_denied'):h.run()
            self.assertEqual(len(h.raw.writes),1);self.assertEqual(len(h.collected()),7)
    def test_expiry_after_select_before_first_raw_send(self):
        with Harness(select_action=lambda h:h.clock.__setitem__(0,12.0)) as h:
            with self.assertRaisesRegex(RuntimeError,'provider_send_denied'):h.run()
            self.assertEqual(h.raw.writes,[]);self.assertEqual(h.collected(),b'')
    def test_full_os_buffer_deny_does_not_hold_lifecycle_lock(self):
        def deny_on_wait(h):
            completed=threading.Event()
            thread=threading.Thread(target=lambda:(h.sender.deny(),completed.set()),daemon=True);thread.start()
            if not completed.wait(0.5):raise AssertionError('deny blocked by sender lifecycle lock')
            thread.join(0.5)
        with Harness(full_buffer=True,select_action=deny_on_wait) as h:
            with self.assertRaises(RuntimeError):h.run()
            self.assertEqual(h.raw.writes,[]);self.assertEqual(len(h.collected()),h.filled)
            self.assertTrue(h.sender._denied)
    def test_response_phase_tls_write_still_uses_original_permit(self):
        with Harness(response_write=True) as h:
            with self.assertRaisesRegex(RuntimeError,'provider_send_denied'):h.run()
            received=h.collected()
            self.assertEqual(received,bytes(h.tls.request))
            self.assertNotIn(b'response-phase-TLS-control-record',received)
            self.assertEqual(h.raw.connects,1)

if __name__=='__main__':unittest.main()
