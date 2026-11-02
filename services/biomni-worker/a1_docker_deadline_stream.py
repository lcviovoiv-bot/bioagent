"""POSIX exclusive pipe with one monotonic deadline and interruptible cancel.

This adapter owns only duplicate pipe descriptors and its wake pipe; caller
owns producer/consumer processes, original fds, container and their cleanup.
Duplicate descriptors share O_NONBLOCK with originals: use exclusive pipes only.
Never treat close, EOF, timeout or cancellation as a process/container receipt.
"""
import math
import os
import select
import stat
import threading
import time


class DeadlineStreamError(Exception):
    pass


class DeadlinePipe:
    def __init__(self, fd, *, direction, timeout):
        if (os.name != 'posix' or direction not in ('read','write') or isinstance(timeout,bool)
            or not isinstance(timeout,(int,float)) or not math.isfinite(timeout) or not 0 < timeout <= 3600):
            raise DeadlineStreamError('invalid_configuration')
        if not stat.S_ISFIFO(os.fstat(fd).st_mode): raise DeadlineStreamError('pipe_required')
        self._deadline=time.monotonic()+timeout; self._direction=direction
        self._lock=threading.Lock(); self._io_lock=threading.Lock(); self._closed=False; self._active=0; self._fds=[]
        try:
            self._fd=os.dup(fd); self._fds.append(self._fd)
            self._wake_r,self._wake_w=os.pipe(); self._fds.extend((self._wake_r,self._wake_w))
            for f in self._fds: os.set_blocking(f,False)
            select.select([self._wake_r],[],[],0)
        except BaseException:
            for f in self._fds:
                try: os.close(f)
                except OSError: pass
            raise
    def _release(self):
        fds,self._fds=self._fds,[]
        for f in fds:
            try: os.close(f)
            except OSError: pass
    def close(self):
        with self._lock:
            if self._closed: return
            self._closed=True
            try: os.write(self._wake_w,b'x')
            except OSError: pass
            if not self._active: self._release()
    cancel=close
    def _check(self):
        with self._lock:
            if self._closed: raise DeadlineStreamError('stream_cancelled')
        left=self._deadline-time.monotonic()
        if left<=0: raise DeadlineStreamError('stream_timeout')
        return left
    def _io(self, direction, value):
        if direction!=self._direction: raise DeadlineStreamError('wrong_direction')
        with self._lock:
            if self._closed: raise DeadlineStreamError('stream_cancelled')
            self._active+=1
        acquired=False
        try:
            while not acquired:
                acquired=self._io_lock.acquire(timeout=min(self._check(),0.05))
            while True:
                left=self._check()
                r=[self._wake_r]+([self._fd] if direction=='read' else [])
                w=[self._fd] if direction=='write' else []
                try: rr,ww,_=select.select(r,w,[],min(left,0.05))
                except (OSError,ValueError): raise DeadlineStreamError('pipe_unavailable') from None
                if self._wake_r in rr: raise DeadlineStreamError('stream_cancelled')
                if self._fd not in (rr if direction=='read' else ww): continue
                self._check()
                try: result = os.read(self._fd,value) if direction=='read' else os.write(self._fd,value)
                except BlockingIOError: continue
                except OSError: raise DeadlineStreamError('pipe_unavailable') from None
                # Linearize completion against cancel: a successful result wins
                # only while holding the same lock used to mark cancellation.
                with self._lock:
                    if self._closed: raise DeadlineStreamError('stream_cancelled')
                    if time.monotonic() >= self._deadline: raise DeadlineStreamError('stream_timeout')
                    return result
        finally:
            if acquired: self._io_lock.release()
            with self._lock:
                self._active-=1
                if self._closed and not self._active: self._release()
    def read(self, size):
        if type(size) is not int or not 0<size<=1048576: raise DeadlineStreamError('invalid_size')
        return self._io('read',size)
    def write(self, data):
        if not isinstance(data,(bytes,bytearray,memoryview)) or not data: raise DeadlineStreamError('invalid_data')
        return self._io('write',data)
    def flush(self): self._check()
