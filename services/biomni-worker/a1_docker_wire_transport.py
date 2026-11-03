"""Fixed Docker API 1.48 Unix transport. No CLI, TCP, retry, or reconnection.

Every request and hijacked-input partial write passes its supplied permanent
lease gate. Socket readiness, framing, JSON, and parsing stay outside that gate.
"""
import errno
import json
import math
import os
import re
import select
import socket
import struct
import stat
import threading
import time
from urllib.parse import quote

API='/v1.48'
HEADER_LIMIT=16384
BODY_LIMIT=1048576
CHUNK=16384
FRAME_LIMIT=1048576

class WireError(RuntimeError):pass


def _deadline(value):
    if type(value) not in (int,float) or not math.isfinite(value) or value<=time.monotonic():
        raise WireError('docker_deadline')
    return value


def _json(raw):
    def pairs(items):
        out={}
        for key,value in items:
            if key in out:raise WireError('docker_duplicate_json_key')
            out[key]=value
        return out
    try:return json.loads(raw,object_pairs_hook=pairs,parse_constant=lambda _:(_ for _ in ()).throw(ValueError()))
    except (ValueError,UnicodeError,RecursionError):raise WireError('docker_json_invalid') from None


class WireSocket:
    def __init__(self,endpoint,peer_uid,gate,deadline,endpoint_identity):
        if not os.path.isabs(endpoint):raise WireError('docker_endpoint_invalid')
        info=os.lstat(endpoint)
        if not stat.S_ISSOCK(info.st_mode) or (info.st_dev,info.st_ino)!=endpoint_identity:
            raise WireError('docker_endpoint_rebound')
        self._gate=gate;self._buffer=bytearray();self._closed=threading.Event()
        self._socket=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)
        self._socket.setblocking(False)
        try:
            code=self._socket.connect_ex(endpoint)
            if code not in (0,errno.EINPROGRESS,errno.EWOULDBLOCK,errno.EAGAIN):raise WireError('docker_connect_failed')
            if code:
                self._wait(True,deadline)
                if self._socket.getsockopt(socket.SOL_SOCKET,socket.SO_ERROR):raise WireError('docker_connect_failed')
            if not hasattr(socket,'SO_PEERCRED'):raise WireError('docker_peer_unavailable')
            _,uid,_=struct.unpack('3i',self._socket.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
            if uid!=peer_uid:raise WireError('docker_peer_mismatch')
            after=os.lstat(endpoint)
            if (after.st_dev,after.st_ino)!=endpoint_identity:raise WireError('docker_endpoint_rebound')
        except BaseException:self.close();raise

    def close(self):
        self._closed.set()
        try:self._socket.shutdown(socket.SHUT_RDWR)
        except OSError:pass
        self._socket.close()

    def _wait(self,writing,deadline):
        while True:
            if self._closed.is_set():raise WireError('docker_closed')
            left=_deadline(deadline)-time.monotonic()
            try:r,w,_=select.select([] if writing else [self._socket],[self._socket] if writing else [],[],min(.05,max(0,left)))
            except OSError as exc:raise WireError('docker_wait_unknown') from exc
            if w if writing else r:return

    def write(self,data,deadline):
        view=memoryview(data)
        while view:
            self._wait(True,deadline)
            try:
                # One bounded nonblocking syscall. No wait/parse/serialization in gate.
                part=view[:CHUNK]
                count=self._gate(lambda:self._socket.send(part,getattr(socket,'MSG_DONTWAIT',0)))
            except BlockingIOError:continue
            except PermissionError:raise  # preserve a lease/permit denial from the gate
            except OSError as exc:raise WireError('docker_write_unknown') from exc
            if count<=0:raise WireError('docker_write_unknown')
            view=view[count:]
        return len(data)

    def _read(self,deadline):
        while True:
            self._wait(False,deadline)
            try:part=self._socket.recv(CHUNK)
            except BlockingIOError:continue
            except OSError as exc:raise WireError('docker_read_unknown') from exc
            if not part:raise WireError('docker_eof_unknown')
            self._buffer.extend(part);return

    def exact(self,count,deadline):
        if not 0<=count<=BODY_LIMIT:raise WireError('docker_read_limit')
        while len(self._buffer)<count:self._read(deadline)
        out=bytes(self._buffer[:count]);del self._buffer[:count];return out

    def line(self,deadline,limit=HEADER_LIMIT):
        while True:
            pos=self._buffer.find(b'\r\n')
            if pos>=0:
                if pos+2>limit:raise WireError('docker_header_limit')
                out=bytes(self._buffer[:pos]);del self._buffer[:pos+2];return out
            if len(self._buffer)>=limit:raise WireError('docker_header_limit')
            self._read(deadline)

    def response(self,deadline,hijack=False):
        line=self.line(deadline);used=len(line)+2
        match=re.fullmatch(rb'HTTP/1\.[01] ([0-9]{3}) [\x20-\x7e]*',line)
        if not match:raise WireError('docker_status_invalid')
        status=int(match[1]);headers={}
        while True:
            line=self.line(deadline,HEADER_LIMIT-used);used+=len(line)+2
            if not line:break
            if b':' not in line:raise WireError('docker_header_invalid')
            key,value=line.split(b':',1);key=key.lower();value=value.strip()
            if not re.fullmatch(rb'[a-z0-9-]+',key) or key in headers or any(c<32 or c>126 for c in value):
                raise WireError('docker_header_invalid')
            headers[key]=value
        if hijack:
            if (status!=101 or headers.get(b'upgrade',b'').lower()!=b'tcp'
                    or headers.get(b'connection',b'').lower()!=b'upgrade'
                    or b'transfer-encoding' in headers or headers.get(b'content-length',b'0')!=b'0'):
                raise WireError('docker_hijack_invalid')
            # Keep every pre-read multiplex byte in _buffer.
            return status,b''
        length=headers.get(b'content-length');transfer=headers.get(b'transfer-encoding')
        if length is not None and transfer is not None:raise WireError('docker_framing_ambiguous')
        if length is not None:
            if not re.fullmatch(rb'0|[1-9][0-9]{0,9}',length) or int(length)>BODY_LIMIT:raise WireError('docker_body_limit')
            return status,self.exact(int(length),deadline)
        if transfer==b'chunked':
            body=bytearray()
            while True:
                size=self.line(deadline,32)
                if not re.fullmatch(rb'[0-9A-Fa-f]{1,8}',size):raise WireError('docker_chunk_invalid')
                count=int(size,16)
                if len(body)+count>BODY_LIMIT:raise WireError('docker_body_limit')
                if count==0:
                    if self.line(deadline,2)!=b'':raise WireError('docker_trailer_denied')
                    return status,bytes(body)
                body.extend(self.exact(count,deadline))
                if self.exact(2,deadline)!=b'\r\n':raise WireError('docker_chunk_invalid')
        if status in (204,304) and transfer is None:return status,b''
        raise WireError('docker_framing_missing')


class DockerWireClient:
    """Only fixed routes; callers never supply a method, path or endpoint override."""
    def __init__(self,config):
        self.endpoint=config['docker_socket'];self.peer_uid=config['daemon_socket_uid']
        info=os.lstat(self.endpoint)
        if not stat.S_ISSOCK(info.st_mode) or info.st_uid!=self.peer_uid:raise WireError('docker_endpoint_invalid')
        self.endpoint_identity=(info.st_dev,info.st_ino)
    def _request(self,method,path,gate,deadline,body=None,hijack=False):
        _deadline(deadline)
        raw=b'' if body is None else json.dumps(body,separators=(',',':'),allow_nan=False).encode()
        if len(raw)>BODY_LIMIT:raise WireError('docker_request_limit')
        headers=(f'{method} {API}{path} HTTP/1.1\r\nHost: docker\r\nContent-Length: {len(raw)}\r\nContent-Type: application/json\r\n'
                 +('Connection: Upgrade\r\nUpgrade: tcp\r\n' if hijack else 'Connection: close\r\n')+'\r\n').encode('ascii')
        stream=WireSocket(self.endpoint,self.peer_uid,gate,deadline,self.endpoint_identity)
        try:
            stream.write(headers,deadline);stream.write(raw,deadline)
            status,response=stream.response(deadline,hijack)
            if hijack:return stream
            return status,response
        finally:
            if not hijack:stream.close()
            # Failed upgrade is also irreversibly closed.
            elif 'status' not in locals():stream.close()
    def _json_get(self,path,gate,deadline):
        status,raw=self._request('GET',path,gate,deadline)
        if status!=200:raise WireError('docker_inspection_unknown')
        result=_json(raw)
        if type(result) is not dict:raise WireError('docker_inspection_invalid')
        return result
    def info(self,gate,deadline):return self._json_get('/info',gate,deadline)
    def image(self,image,gate,deadline):return self._json_get('/images/'+quote(image,safe='')+'/json',gate,deadline)
    def inspect(self,target,gate,deadline):
        if not re.fullmatch(r'(?:[0-9a-f]{64}|bioagent-a1-[0-9a-f]{32})',target):raise WireError('docker_target_invalid')
        status,raw=self._request('GET','/containers/'+target+'/json',gate,deadline)
        if status==404:return None
        if status!=200:raise WireError('docker_inspection_unknown')
        value=_json(raw)
        if type(value) is not dict:raise WireError('docker_inspection_invalid')
        return value
    def create(self,name,body,gate,deadline):
        if not re.fullmatch('bioagent-a1-[0-9a-f]{32}',name):raise WireError('docker_name_invalid')
        status,raw=self._request('POST','/containers/create?name='+name,gate,deadline,body)
        if status!=201:raise WireError('docker_create_unknown')
        obj=_json(raw);cid=obj.get('Id') if type(obj) is dict else None
        if type(cid) is not str or not re.fullmatch('[0-9a-f]{64}',cid):raise WireError('docker_create_unknown')
        return cid
    def _cid(self,cid):
        if type(cid) is not str or not re.fullmatch('[0-9a-f]{64}',cid):raise WireError('docker_cid_invalid')
        return '/containers/'+cid
    def start(self,cid,gate,deadline):
        status,_=self._request('POST',self._cid(cid)+'/start',gate,deadline)
        if status!=204:raise WireError('docker_start_unknown')
    def attach(self,cid,gate,deadline):
        return self._request('POST',self._cid(cid)+'/attach?stream=1&stdin=1&stdout=1&stderr=1',gate,deadline,hijack=True)
    def stop(self,cid,gate,deadline):
        status,_=self._request('POST',self._cid(cid)+'/stop?t=1',gate,deadline)
        if status not in (204,304):raise WireError('docker_stop_unknown')
    def remove(self,cid,gate,deadline):
        status,_=self._request('DELETE',self._cid(cid)+'?force=0&v=0',gate,deadline)
        if status!=204:raise WireError('docker_remove_unknown')


class HijackFrames:
    """Non-TTY Docker stdout/stderr demux with bounded cumulative output."""
    def __init__(self,wire,write_gate):
        self.wire=wire;self.write_gate=write_gate;self.buffer=bytearray();self.output=0
    def close(self):self.wire.close()
    def send(self,data,timeout):
        if type(data) is not bytes or not data.endswith(b'\n') or b'\n' in data[:-1] or len(data)>FRAME_LIMIT:raise WireError('docker_frame_invalid')
        self.wire.write(data,time.monotonic()+timeout)
    def recv(self,timeout):
        end=time.monotonic()+timeout
        while True:
            pos=self.buffer.find(b'\n')
            if pos>=0:
                out=bytes(self.buffer[:pos+1]);del self.buffer[:pos+1];return out
            if len(self.buffer)>=FRAME_LIMIT:raise WireError('docker_frame_limit')
            head=self.wire.exact(8,end)
            if head[0] not in (1,2) or head[1:4]!=b'\0\0\0':raise WireError('docker_mux_invalid')
            count=int.from_bytes(head[4:],'big');self.output+=count
            if not 0<count<=FRAME_LIMIT or self.output>8*FRAME_LIMIT:raise WireError('docker_output_limit')
            body=self.wire.exact(count,end)
            if head[0]==1:
                self.buffer.extend(body)
                if len(self.buffer)>FRAME_LIMIT:raise WireError('docker_frame_limit')
