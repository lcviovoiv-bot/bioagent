"""Experimental POSIX pipe transport for a controller-owned subprocess.

Windows is deliberately unsupported: anonymous pipe writes cannot be reliably
interrupted here. The controller owns process/container lifecycle and cleanup;
closing this transport is not evidence that either has stopped. Pipes must be
exclusive, binary and unbuffered, and must not be used elsewhere after binding.
No worker threads are created. POSIX descriptors are nonblocking and operations
wake through a self-pipe. This module does not launch or authorize a process.
"""
from __future__ import annotations

import io
import math
import stat
import os
import select
import subprocess
import threading
import time

MAX_FRAME_BYTES = 1_048_576


class TransportError(Exception):
    """Transport outcome is unknown; the transport cannot be reused."""


def _deadline(timeout: float) -> float:
    if (isinstance(timeout, bool) or not isinstance(timeout, (int, float))
            or timeout <= 0 or timeout > 3600 or not math.isfinite(timeout)):
        raise ValueError("invalid timeout")
    return time.monotonic() + timeout


class A1DockerTransport:
    def __init__(self, process: subprocess.Popen, *, write_gate=None):
        if os.name != "posix":
            raise TransportError("platform_unsupported")
        if not isinstance(process, subprocess.Popen) or process.stdin is None or process.stdout is None:
            raise TransportError("invalid_process")
        if not isinstance(process.stdin, io.FileIO) or not isinstance(process.stdout, io.FileIO):
            raise TransportError("unbuffered_binary_pipes_required")
        if process.poll() is not None:
            raise TransportError("process_exited")
        self._process = process
        # Trusted constructor-only guard. It must perform one nonblocking write
        # without waiting; it is invoked under the transport state lock.
        if write_gate is not None and not callable(write_gate):
            raise TransportError("invalid_write_gate")
        self._write_gate = write_gate
        self._lock = threading.Lock()
        self._read_lock = threading.Lock()
        self._write_lock = threading.Lock()
        self._closed = False
        self._active = 0
        self._buffer = bytearray()
        self._fds = []
        try:
            if not stat.S_ISFIFO(os.fstat(process.stdin.fileno()).st_mode) or not stat.S_ISFIFO(os.fstat(process.stdout.fileno()).st_mode):
                raise OSError("pipes required")
            self._in = os.dup(process.stdin.fileno())
            self._fds.append(self._in)
            self._out = os.dup(process.stdout.fileno())
            self._fds.append(self._out)
            self._wake_r, self._wake_w = os.pipe()
            self._fds.extend((self._wake_r, self._wake_w))
            for fd in self._fds:
                os.set_blocking(fd, False)
            # select() has an FD_SETSIZE limit on many systems; reject instead
            # of silently losing cancellation or deadline guarantees.
            select.select([self._wake_r, self._out], [self._in], [], 0)
        except BaseException as exc:
            for fd in self._fds:
                try: os.close(fd)
                except OSError: pass
            if not isinstance(exc, Exception):
                raise
            raise TransportError("pipe_unavailable") from None

    def _enter(self):
        with self._lock:
            if self._closed:
                raise TransportError("transport_closed")
            self._active += 1

    def _leave(self):
        with self._lock:
            self._active -= 1
            if self._closed and not self._active:
                self._release_locked()

    def _release_locked(self):
        fds, self._fds = self._fds, []
        for fd in fds:
            try: os.close(fd)
            except OSError: pass

    def close(self):
        # Wake all select waiters; do not drain this pipe. Descriptors are held
        # until operations leave so they cannot be reused underneath select.
        with self._lock:
            if self._closed:
                return
            self._closed = True
            try: os.write(self._wake_w, b"x")
            except OSError: pass
            if not self._active:
                self._release_locked()

    def _check(self, deadline):
        with self._lock:
            if self._closed:
                raise TransportError("transport_closed")
        if self._process.poll() is not None:
            raise TransportError("process_exited")
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TransportError("timeout")
        return remaining

    def _wait(self, fd, writing, deadline):
        while True:
            remaining = self._check(deadline)
            # Poll the child even if a descendant still holds its pipe open.
            reads = [self._wake_r] + ([] if writing else [fd])
            ready_r, ready_w, _ = select.select(reads, [fd] if writing else [], [], min(remaining, .05))
            if self._wake_r in ready_r:
                raise TransportError("transport_closed")
            if (ready_w if writing else fd in ready_r):
                self._check(deadline)
                return

    def _acquire(self, lock, deadline):
        while True:
            remaining = self._check(deadline)
            if lock.acquire(timeout=min(remaining, .05)):
                return True

    def send(self, data: bytes, timeout: float) -> None:
        deadline = _deadline(timeout)
        if not isinstance(data, bytes) or not data.endswith(b"\n") or b"\n" in data[:-1] or len(data) > MAX_FRAME_BYTES:
            raise ValueError("invalid frame")
        self._enter()
        acquired = False
        try:
            acquired = self._acquire(self._write_lock, deadline)
            view = memoryview(data)
            while view:
                self._wait(self._in, True, deadline)
                try:
                    # The write is nonblocking. Serialize the final state check
                    # and write with close so no write begins after close returns.
                    with self._lock:
                        if self._closed:
                            raise TransportError("transport_closed")
                        if time.monotonic() >= deadline:
                            raise TransportError("timeout")
                        write = lambda: os.write(self._in, view)
                        written = write() if self._write_gate is None else self._write_gate(write)
                except BlockingIOError:
                    continue
                if written <= 0: raise TransportError("pipe_closed")
                view = view[written:]
            self._check(deadline)
        except BaseException:
            self.close()
            raise
        finally:
            if acquired: self._write_lock.release()
            self._leave()

    def recv(self, timeout: float) -> bytes:
        deadline = _deadline(timeout)
        self._enter()
        acquired = False
        try:
            acquired = self._acquire(self._read_lock, deadline)
            while True:
                self._check(deadline)
                index = self._buffer.find(b"\n")
                if index >= 0:
                    if index + 1 > MAX_FRAME_BYTES: raise TransportError("frame_too_large")
                    with self._lock:
                        if self._closed:
                            raise TransportError("transport_closed")
                        if time.monotonic() >= deadline:
                            raise TransportError("timeout")
                        result = bytes(self._buffer[:index + 1])
                        del self._buffer[:index + 1]
                        return result
                if len(self._buffer) >= MAX_FRAME_BYTES:
                    raise TransportError("frame_too_large")
                self._wait(self._out, False, deadline)
                try: block = os.read(self._out, min(65536, MAX_FRAME_BYTES - len(self._buffer)))
                except BlockingIOError: continue
                if not block: raise TransportError("pipe_closed")
                self._buffer.extend(block)
        except BaseException:
            self.close()
            raise
        finally:
            if acquired: self._read_lock.release()
            self._leave()
