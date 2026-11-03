"""One connection TLS sender core for an already isolated low-privilege child.

Launcher must exec this in a distinct UID/network namespace and supply only the
provider credential/request descriptor. This module does not spawn or confer isolation.
No ModelLedger, signer, Node client, SDK, retry, redirect or reconnect imports.
"""
import hashlib
import socket
import select
import ssl
import threading
import time
import base64
import json
import os
import secrets
import struct
import subprocess
import sys

class OneShotSender:
    HOST='api.deepseek.com'
    PATH='/chat/completions'
    def __init__(self):
        self._lock=threading.Lock(); self._consumed=False; self._denied=False
    def deny(self):
        with self._lock:self._denied=True
    def _gate(self, deadline):
        if self._denied or time.monotonic()>=deadline: raise RuntimeError('provider_send_denied')
    def send(self, body, *, body_sha256, api_key, deadline, admitted_at):
        if type(body) is not bytes or not 0<len(body)<=24000 or hashlib.sha256(body).hexdigest()!=body_sha256: raise ValueError('provider_body')
        if not 0<deadline-admitted_at<=2 or time.monotonic()<admitted_at: raise ValueError('provider_permit')
        if type(api_key) is not str or not api_key or any(ord(c)<33 or ord(c)>126 for c in api_key): raise ValueError('provider_credential')
        with self._lock:
            if self._consumed: raise RuntimeError('provider_operation_consumed')
            self._consumed=True
            self._gate(deadline)
        # Choose exactly one address. DNS delay consumes the same permit.
        addresses=socket.getaddrinfo(self.HOST,443,type=socket.SOCK_STREAM)
        family,kind,proto,_,address=addresses[0]
        sock=socket.socket(family,kind,proto)
        incoming=ssl.MemoryBIO(); outgoing=ssl.MemoryBIO()
        context=ssl.create_default_context(); context.minimum_version=ssl.TLSVersion.TLSv1_2
        context.set_alpn_protocols(['http/1.1'])
        tls=context.wrap_bio(incoming,outgoing,server_side=False,server_hostname=self.HOST)
        def flush():
            while outgoing.pending:
                pending=outgoing.read()
                offset=0
                while offset<len(pending):
                    with self._lock:self._gate(deadline)
                    if not select.select([], [sock], [], max(0,deadline-time.monotonic()))[1]:
                        raise RuntimeError('provider_permit_expired')
                    # Every raw partial socket write owns the original permit.
                    with self._lock:
                        self._gate(deadline)
                        sock.setblocking(False)
                        try:sent=sock.send(pending[offset:])
                        except BlockingIOError:continue
                    if sent<=0: raise RuntimeError('provider_partial_write')
                    offset+=sent
        def receive(handshake=False):
            if handshake:
                with self._lock:self._gate(deadline)
                sock.settimeout(max(0.001,deadline-time.monotonic()))
            else:sock.settimeout(90)
            chunk=sock.recv(65536)
            if not chunk: raise RuntimeError('provider_eof')
            incoming.write(chunk)
        try:
            with self._lock:self._gate(deadline)
            sock.settimeout(max(0.001,deadline-time.monotonic()));sock.connect(address)
            while True:
                try:tls.do_handshake();flush();break
                except ssl.SSLWantReadError:flush();receive(True)
                except ssl.SSLWantWriteError:flush()
            if tls.selected_alpn_protocol() not in (None,'http/1.1'): raise RuntimeError('provider_http_version')
            wire=(f'POST {self.PATH} HTTP/1.1\r\nHost: {self.HOST}\r\nAuthorization: Bearer {api_key}\r\nContent-Type: application/json\r\nContent-Length: {len(body)}\r\nConnection: close\r\n\r\n').encode('ascii')+body
            offset=0
            while offset<len(wire):
                with self._lock:self._gate(deadline)
                try:offset+=tls.write(wire[offset:]);flush()
                except ssl.SSLWantWriteError:flush()
                except ssl.SSLWantReadError:flush();receive(True)
            # Strict bounded HTTP/1.1 Content-Length only. Unsupported framing is unknown.
            response=bytearray();header_end=-1;expected=None
            while True:
                try:
                    chunk=tls.read(65536)
                    if not chunk: raise RuntimeError('provider_eof')
                    response.extend(chunk)
                except ssl.SSLWantReadError:flush();receive();continue
                except ssl.SSLWantWriteError:flush();continue
                if len(response)>1064960: raise RuntimeError('provider_response_size')
                if header_end<0:
                    header_end=response.find(b'\r\n\r\n')
                    if header_end<0:
                        if len(response)>16384: raise RuntimeError('provider_header_size')
                        continue
                    lines=bytes(response[:header_end]).split(b'\r\n')
                    if not lines[0].startswith(b'HTTP/1.1 200 '): raise RuntimeError('provider_status')
                    headers={}
                    for line in lines[1:]:
                        key,value=line.split(b':',1);key=key.lower()
                        if key in headers: raise RuntimeError('provider_duplicate_header')
                        headers[key]=value.strip()
                    if b'transfer-encoding' in headers or b'content-encoding' in headers: raise RuntimeError('provider_framing')
                    length=headers.get(b'content-length',b'')
                    if not length.isdigit(): raise RuntimeError('provider_framing')
                    expected=int(length)
                    if not 0<expected<=1048576: raise RuntimeError('provider_response_size')
                size=len(response)-header_end-4
                if size>expected: raise RuntimeError('provider_framing')
                if size==expected:return bytes(response[header_end+4:])
        finally:
            self.deny();sock.close()

def _frame_write(channel,value,limit):
    raw=json.dumps(value,separators=(',',':'),ensure_ascii=True,allow_nan=False).encode('ascii')
    if len(raw)>limit:raise RuntimeError('child_frame_size')
    channel.sendall(struct.pack('!I',len(raw))+raw)

def _frame_read(channel,limit):
    def exact(size):
        data=bytearray()
        while len(data)<size:
            part=channel.recv(size-len(data))
            if not part:raise RuntimeError('child_frame_eof')
            data.extend(part)
        return bytes(data)
    size=struct.unpack('!I',exact(4))[0]
    if not 0<size<=limit:raise RuntimeError('child_frame_size')
    def pairs(items):
        result={}
        for key,value in items:
            if key in result:raise ValueError('child_duplicate')
            result[key]=value
        return result
    return json.loads(exact(size),object_pairs_hook=pairs)

class ProviderChildProxy:
    """Spawn/exec child under an explicit distinct UID; no forked Python worker.

    Only root launcher-owned guardian may use direct UID dropping. Other custody
    topologies require a reviewed launcher helper and are unavailable here.
    """
    def __init__(self,*,child_uid,child_gid,api_key,profile_digest):
        if os.name!='posix' or os.geteuid()!=0 or type(child_uid) is not int or child_uid<=0 or type(child_gid) is not int or child_gid<=0:
            raise RuntimeError('provider_child_custody_unavailable')
        self._lock=threading.Lock();self._denied=False;self._used=False
        self._uid=child_uid;self._gid=child_gid;self._api_key=api_key;self._profile=profile_digest
        self._process=None;self._control=None;self._channel=None
        self.sender_instance_id=secrets.token_hex(32);self._control_sequence=0

    def _spawn(self):
        parent,child=socket.socketpair();control_parent,control_child=socket.socketpair()
        try:
            process=subprocess.Popen([sys.executable,'-I','-B',os.path.abspath(__file__),'--child',str(child.fileno()),str(control_child.fileno()),str(self._uid),str(self._gid)],
                pass_fds=(child.fileno(),control_child.fileno()),close_fds=True,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                cwd='/',env={'PATH':'/usr/bin:/bin'},start_new_session=True)
        except BaseException:
            parent.close();control_parent.close();raise
        finally:child.close();control_child.close()
        with self._lock:
            self._process=process;self._control=control_parent;self._channel=parent
            denied=self._denied
        parent.settimeout(2)
        ready=_frame_read(parent,4096)
        if ready!={'status':'ready','uid':self._uid,'gid':self._gid}:self.deny();raise RuntimeError('provider_child_identity')
        if denied:self.deny();raise RuntimeError('provider_child_denied')

    def send_prepared_once(self,prepared,identity,*,deadline,admitted_at):
        with self._lock:
            if self._used or self._denied:raise RuntimeError('provider_child_consumed')
            self._used=True
        if prepared.provider_profile_digest!=self._profile or identity['providerBodySha256']!=prepared.provider_body_sha256 or identity['deploymentPin']['providerProfileDigest']!=self._profile:raise RuntimeError('provider_child_profile')
        self._spawn()
        request=dict(body=base64.b64encode(prepared.provider_bytes).decode(),bodySha256=prepared.provider_body_sha256,
                     profileDigest=self._profile,apiKey=self._api_key,deadline=deadline,admittedAt=admitted_at,
                     operationId=identity['operationId'],senderInstanceId=self.sender_instance_id)
        try:
            with self._lock:
                if self._denied:raise RuntimeError('provider_child_denied')
                channel=self._channel
            channel.settimeout(max(0.001,deadline-time.monotonic()))
            _frame_write(channel,request,65536)
            self._api_key=None
            channel.settimeout(95)
            result=_frame_read(channel,1500000)
            if type(result) is not dict or set(result)!={'status','body'} or result['status']!='response':raise RuntimeError('provider_child_unknown')
            raw=base64.b64decode(result['body'],validate=True)
            if not 0<len(raw)<=1048576:raise RuntimeError('provider_child_response_size')
            return raw
        finally:
            self._api_key=None
            self.deny()

    def deny(self):
        with self._lock:
            self._denied=True;control=self._control;process=self._process
            self._control_sequence+=1;sequence=self._control_sequence
        if control is None:return {'state':'never_created','wasArmed':self._used is True}
        try:
            control.settimeout(0.2)
            _frame_write(control,{'kind':'deny','sequence':sequence},4096)
            ack=_frame_read(control,4096)
            if ack=={'kind':'deny_ack','sequence':sequence}:return {'state':'deny_ack','controlSequence':sequence}
        except (OSError,ValueError,RuntimeError):pass
        if process.poll() is not None:return {'state':'exited','exitCode':process.returncode}
        # Failed ACK remains unknown; termination does not assert no bytes escaped.
        try:process.terminate()
        except ProcessLookupError:pass
        return {'state':'unknown'}

    def close(self):
        self.deny()
        with self._lock:
            process=self._process;channels=(self._channel,self._control)
            self._channel=None;self._control=None
        for channel in channels:
            if channel is not None:channel.close()
        if process is not None:
            try:process.wait(timeout=1)
            except subprocess.TimeoutExpired:
                process.kill();process.wait(timeout=1)

def _child_main(request_fd,control_fd,uid,gid):
    if os.name!='posix' or os.geteuid()!=0 or uid<=0 or gid<=0:raise RuntimeError('child_privilege')
    os.setgroups([]);os.setgid(gid);os.setuid(uid)
    if os.geteuid()!=uid or os.getegid()!=gid or os.getgroups():raise RuntimeError('child_privilege')
    channel=socket.socket(fileno=request_fd);control=socket.socket(fileno=control_fd)
    sender=OneShotSender()
    def controls():
        try:
            while True:
                message=_frame_read(control,4096)
                if type(message) is not dict or set(message)!={'kind','sequence'} or message['kind']!='deny':raise RuntimeError('child_control')
                sender.deny()
                _frame_write(control,{'kind':'deny_ack','sequence':message['sequence']},4096)
        except BaseException:sender.deny()
    threading.Thread(target=controls,daemon=True).start()
    _frame_write(channel,{'status':'ready','uid':os.geteuid(),'gid':os.getegid()},4096)
    channel.settimeout(2)
    request=_frame_read(channel,65536)
    if type(request) is not dict or set(request)!={'body','bodySha256','profileDigest','apiKey','deadline','admittedAt','operationId','senderInstanceId'}:raise RuntimeError('child_request')
    for key in ('bodySha256','profileDigest','operationId','senderInstanceId'):
        if type(request[key]) is not str or len(request[key])!=64 or any(c not in '0123456789abcdef' for c in request[key]):raise RuntimeError('child_identity')
    body=base64.b64decode(request['body'],validate=True)
    response=sender.send(body,body_sha256=request['bodySha256'],api_key=request['apiKey'],deadline=request['deadline'],admitted_at=request['admittedAt'])
    channel.settimeout(5)
    _frame_write(channel,{'status':'response','body':base64.b64encode(response).decode()},1500000)
    channel.close();control.close()

if __name__=='__main__':
    if len(sys.argv)!=6 or sys.argv[1]!='--child':raise SystemExit(2)
    try:_child_main(*(int(arg) for arg in sys.argv[2:]))
    except BaseException:raise SystemExit(1)
