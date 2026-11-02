import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
import unittest
from unittest import mock

MODULE = Path(__file__).resolve().parents[1] / "services" / "biomni-worker" / "a1_docker_transport.py"
spec = importlib.util.spec_from_file_location("a1_docker_transport", MODULE)
t = importlib.util.module_from_spec(spec)
spec.loader.exec_module(t)


class PortableTests(unittest.TestCase):
    def test_timeout_validation(self):
        for value in (True, 0, -1, float("nan"), float("inf"), 3601, 10**1000, "1"):
            with self.subTest(value=value), self.assertRaises(ValueError): t._deadline(value)

    @unittest.skipIf(os.name == "posix", "Windows fail-closed behavior")
    def test_windows_refuses_before_accessing_process(self):
        with self.assertRaises(t.TransportError) as error: t.A1DockerTransport(None)
        self.assertEqual(str(error.exception), "platform_unsupported")


@unittest.skipUnless(os.name == "posix", "POSIX nonblocking pipes required")
class PosixTests(unittest.TestCase):
    def process(self, source):
        p = subprocess.Popen([sys.executable, "-u", "-c", source], stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=0)
        self.addCleanup(self.cleanup_process, p)
        return p

    @staticmethod
    def cleanup_process(p):
        if p.poll() is None: p.kill()
        p.wait(timeout=2)
        p.stdin.close(); p.stdout.close()

    def test_deadline_after_wait_prevents_write(self):
        p = self.process("import time; time.sleep(5)")
        transport = t.A1DockerTransport(p)
        entered, proceed = threading.Event(), threading.Event()
        original_write = os.write
        writes, errors = [], []
        def pause(fd, writing, deadline):
            entered.set()
            if not proceed.wait(2): raise TimeoutError()
        def tracked(fd, data):
            if fd == transport._in: writes.append(bytes(data))
            return original_write(fd, data)
        def send():
            try: transport.send(b"test\n", .1)
            except BaseException as exc: errors.append(exc)
        with mock.patch.object(transport, "_wait", side_effect=pause), mock.patch.object(t.os, "write", side_effect=tracked):
            worker = threading.Thread(target=send); worker.start()
            self.assertTrue(entered.wait(1))
            time.sleep(.15); proceed.set(); worker.join(1)
        self.assertFalse(worker.is_alive())
        self.assertFalse(writes)
        self.assertEqual(str(errors[0]), "timeout")
        self.assertFalse(transport._fds)

    def test_recv_rechecks_deadline_and_close_before_return(self):
        for close in (False, True):
            with self.subTest(close=close):
                p = self.process("import time; time.sleep(5)")
                transport = t.A1DockerTransport(p)
                transport._buffer.extend(b"frame\n")
                entered, proceed = threading.Event(), threading.Event()
                original_check = transport._check
                errors, results = [], []
                calls = []
                def paused_check(deadline):
                    value = original_check(deadline)
                    calls.append(1)
                    # First check is in _acquire; pause only after the second,
                    # immediately before recv inspects its buffered frame.
                    if len(calls) == 2:
                        entered.set()
                        if not proceed.wait(2): raise TimeoutError()
                    return value
                def recv():
                    try: results.append(transport.recv(.1))
                    except BaseException as exc: errors.append(exc)
                with mock.patch.object(transport, "_check", side_effect=paused_check):
                    worker = threading.Thread(target=recv); worker.start()
                    self.assertTrue(entered.wait(1))
                    if close: transport.close()
                    else: time.sleep(.15)
                    proceed.set(); worker.join(1)
                self.assertFalse(worker.is_alive())
                self.assertFalse(results)
                self.assertEqual(len(calls), 2)
                self.assertEqual(str(errors[0]), "transport_closed" if close else "timeout")
                self.assertFalse(transport._fds)

    def test_close_before_write_prevents_write(self):
        p = self.process("import time; time.sleep(5)")
        transport = t.A1DockerTransport(p)
        entered, proceed = threading.Event(), threading.Event()
        original_write = os.write
        writes = []
        errors = []
        def pause_before_write(fd, writing, deadline):
            entered.set()
            if not proceed.wait(2): raise TimeoutError()
        def tracked_write(fd, data):
            if fd == transport._in: writes.append(bytes(data))
            return original_write(fd, data)
        def send():
            try: transport.send(b"test\n", 2)
            except BaseException as exc: errors.append(exc)
        with mock.patch.object(transport, "_wait", side_effect=pause_before_write), mock.patch.object(t.os, "write", side_effect=tracked_write):
            worker = threading.Thread(target=send)
            worker.start()
            self.assertTrue(entered.wait(1))
            transport.close()
            proceed.set()
            worker.join(1)
        self.assertFalse(worker.is_alive())
        self.assertFalse(writes)
        self.assertEqual(len(errors), 1)
        self.assertFalse(transport._fds)

    def test_init_interrupt_closes_duplicated_descriptors(self):
        p = self.process("import time; time.sleep(5)")
        original_dup = os.dup
        descriptors = []
        def interrupt_dup(fd):
            if descriptors: raise KeyboardInterrupt()
            result = original_dup(fd)
            descriptors.append(result)
            return result
        with mock.patch.object(t.os, "dup", side_effect=interrupt_dup):
            with self.assertRaises(KeyboardInterrupt): t.A1DockerTransport(p)
        with self.assertRaises(OSError): os.fstat(descriptors[0])

    def test_frames_and_bounded_reads(self):
        p = self.process("import sys,time; sys.stdout.buffer.write(b'a\\nb\\n'); sys.stdout.flush(); time.sleep(3)")
        transport = t.A1DockerTransport(p); self.addCleanup(transport.close)
        self.assertEqual(transport.recv(1), b"a\n")
        self.assertEqual(transport.recv(1), b"b\n")

    def test_oversized_frame_poison(self):
        p = self.process("import sys,time; sys.stdout.buffer.write(b'x'*1048576); sys.stdout.flush(); time.sleep(3)")
        transport = t.A1DockerTransport(p)
        with self.assertRaises(t.TransportError): transport.recv(2)
        with self.assertRaises(t.TransportError): transport.recv(1)

    def test_close_interrupts_read_and_blocked_write(self):
        p = self.process("import time; time.sleep(5)")
        transport = t.A1DockerTransport(p)
        errors = []
        def run(fn):
            try: fn()
            except BaseException as exc: errors.append(exc)
        reader = threading.Thread(target=run, args=(lambda: transport.recv(4),))
        writer = threading.Thread(target=run, args=(lambda: transport.send(b'x' * 1000000 + b'\n', 4),))
        reader.start(); writer.start(); time.sleep(.1); transport.close()
        reader.join(1); writer.join(1)
        self.assertFalse(reader.is_alive()); self.assertFalse(writer.is_alive())
        self.assertEqual(len(errors), 2)
        self.assertFalse(transport._fds)

    def test_timeout_poison_and_exit(self):
        p = self.process("import time; time.sleep(3)")
        transport = t.A1DockerTransport(p)
        with self.assertRaises(t.TransportError): transport.recv(.05)
        with self.assertRaises(t.TransportError): transport.send(b'x\n', 1)
        p2 = self.process("import time; time.sleep(.1)")
        transport2 = t.A1DockerTransport(p2)
        with self.assertRaises(t.TransportError): transport2.recv(1)
        with self.assertRaises(t.TransportError): transport2.recv(1)

    def test_rejects_buffered_pipes(self):
        p = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(2)"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
        self.addCleanup(self.cleanup_process, p)
        with self.assertRaises(t.TransportError): t.A1DockerTransport(p)

if __name__ == "__main__": unittest.main()
