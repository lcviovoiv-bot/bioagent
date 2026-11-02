import os
from pathlib import Path
import socket
import struct
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
import a1_guardian_ipc as ipc


@unittest.skipUnless(os.name == 'posix' and hasattr(socket, 'SO_PEERCRED'), 'Linux peer credentials required')
class GuardianIPCTests(unittest.TestCase):
    def setUp(self):
        # /tmp is typically world-writable and deliberately rejected.
        self.tmp = tempfile.TemporaryDirectory(dir=str(Path.home()))
        os.chmod(self.tmp.name, 0o700)
        self.path = os.path.join(self.tmp.name, 'guardian.sock')

    def tearDown(self):
        self.tmp.cleanup()

    def deadline(self):
        return time.monotonic() + 1

    def test_peer_uid_rejected_and_cleanup(self):
        called = []
        server = ipc.GuardianServer(self.path, os.geteuid() + 1, lambda *a: called.append(a))
        self.assertEqual(os.stat(self.path).st_mode & 0o777, 0o660)
        errors = []
        def serve():
            try:
                server.serve_once(self.deadline())
            except ipc.GuardianIPCError as e:
                errors.append(str(e))
        thread = threading.Thread(target=serve)
        thread.start()
        with socket.socket(socket.AF_UNIX) as client:
            client.connect(self.path)
        thread.join(2)
        self.assertFalse(thread.is_alive())
        self.assertEqual(errors, ['guardian_ipc_failure'])
        self.assertEqual(called, [])
        server.close()
        self.assertFalse(os.path.lexists(self.path))
        server.close()

    def test_server_requires_distinct_uid_dispatcher_and_safe_path(self):
        with self.assertRaises(ipc.GuardianIPCError):
            ipc.GuardianServer(self.path, os.geteuid(), lambda *a: {})
        with self.assertRaises(ipc.GuardianIPCError):
            ipc.GuardianServer(self.path, os.geteuid() + 1, None)
        os.chmod(self.tmp.name, 0o777)
        with self.assertRaises(ipc.GuardianIPCError):
            ipc.GuardianServer(self.path, os.geteuid() + 1, lambda *a: {})
        os.chmod(self.tmp.name, 0o700)
        Path(self.path).write_text('keep')
        with self.assertRaises(ipc.GuardianIPCError):
            ipc.GuardianServer(self.path, os.geteuid() + 1, lambda *a: {})
        self.assertEqual(Path(self.path).read_text(), 'keep')

    def test_frame_limit_disconnect_and_timeout(self):
        for payload in (struct.pack('!I', ipc.MAX_FRAME + 1), struct.pack('!I', 10) + b'x'):
            left, right = socket.socketpair()
            with left, right:
                right.sendall(payload)
                right.shutdown(socket.SHUT_WR)
                with self.assertRaises(ipc.GuardianIPCError):
                    ipc._receive(left, self.deadline())
        left, right = socket.socketpair()
        with left, right:
            start = time.monotonic()
            with self.assertRaises((TimeoutError, ipc.GuardianIPCError)):
                ipc._receive(left, start + .05)
            self.assertLess(time.monotonic() - start, 1)

    def test_models_reject_duplicates_and_invalid_responses(self):
        with self.assertRaises(ipc.GuardianIPCError):
            ipc._request({'id': 'a', 'method': 'status', 'params': {}, 'extra': 1})
        with self.assertRaises(ipc.GuardianIPCError):
            ipc._response({'id': 'a', 'ok': True, 'result': 'secret'}, 'a')
        left, right = socket.socketpair()
        with left, right:
            data = b'{"id":"a","id":"b"}'
            right.sendall(struct.pack('!I', len(data)) + data)
            with self.assertRaises(ipc.GuardianIPCError):
                ipc._receive(left, self.deadline())

    def test_dispatch_exception_is_sanitized(self):
        # Exercise the accepted-peer path without impersonating another OS user.
        class Accepted:
            def __init__(self, sock): self.sock = sock
            def __enter__(self): return self
            def __exit__(self, *args): self.sock.close()
            def getsockopt(self, *args): return struct.pack('3i', 1, os.geteuid() + 1, 1)
            def __getattr__(self, name): return getattr(self.sock, name)
        left, right = socket.socketpair()
        class Listener:
            def settimeout(self, value): pass
            def accept(self): return Accepted(left), None
            def close(self): pass
        server = ipc.GuardianServer(self.path, os.geteuid() + 1, lambda *_: {})
        server._socket.close()
        server._socket = Listener()
        def fail(*_): raise RuntimeError('/secret/token')
        server.dispatcher = fail
        with right:
            ipc._send(right, {'id': 'x', 'method': 'status', 'params': {}}, self.deadline())
            server.serve_once(self.deadline())
            self.assertEqual(ipc._receive(right, self.deadline()), {'id': 'x', 'ok': False, 'error': 'guardian_failure'})
        server.close()


if __name__ == '__main__':
    unittest.main()

class PortableModelTests(unittest.TestCase):
    def test_strict_request_and_response(self):
        request = {'id': '1', 'method': 'status', 'params': {}}
        self.assertEqual(ipc._request(request), request)
        self.assertEqual(ipc._response({'id': '1', 'ok': True, 'result': {}}, '1')['ok'], True)
        for bad in ({**request, 'extra': 1}, {**request, 'params': []}, {**request, 'method': 'other'}, {**request, 'method': 'register'}):
            with self.assertRaises(ipc.GuardianIPCError):
                ipc._request(bad)
        with self.assertRaises(ipc.GuardianIPCError):
            ipc._response({'id': '1', 'ok': False, 'error': 'secret'}, '1')



class ClientAuthenticationTests(unittest.TestCase):
    def test_wrong_server_peer_is_rejected_before_request(self):
        fake = mock.MagicMock()
        fake.__enter__.return_value = fake
        fake.getsockopt.return_value = struct.pack('3i', 123, 101, 1)
        with mock.patch.object(ipc, '_platform'), \
             mock.patch.object(ipc.os, 'geteuid', return_value=100, create=True), \
             mock.patch.object(ipc, '_directory', return_value='/trusted/socket'), \
             mock.patch.object(ipc, '_socket_identity', return_value=(1, 2)), \
             mock.patch.object(ipc.socket, 'SO_PEERCRED', 17, create=True), \
             mock.patch.object(ipc.socket, 'socket', return_value=fake):
            with self.assertRaises(ipc.GuardianIPCError):
                ipc.call('/trusted/socket', {'id': 'a', 'method': 'status', 'params': {}},
                         time.monotonic() + 1, server_uid=102)
        fake.send.assert_not_called()

    def test_server_uid_is_required(self):
        with self.assertRaises(TypeError):
            ipc.call('unused', {'id': 'a', 'method': 'status', 'params': {}}, time.monotonic() + 1)

    def test_dispatcher_is_not_interruptible_by_transport_deadline(self):
        # Exercise the server execution contract with an in-memory accepted socket.
        class Conn:
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def getsockopt(self, *args): return struct.pack('3i', 1, 101, 1)
        listener = mock.MagicMock()
        listener.accept.return_value = (Conn(), None)
        server = object.__new__(ipc.GuardianServer)
        server._socket = listener
        server.peer_uid = 101
        def slow(*args):
            time.sleep(.05)
            return {}
        server.dispatcher = slow
        with mock.patch.object(ipc.socket, 'SO_PEERCRED', 17, create=True), \
             mock.patch.object(ipc, '_receive', return_value={'id': 'a', 'method': 'status', 'params': {}}):
            start = time.monotonic()
            with self.assertRaises(ipc.GuardianIPCError):
                server.serve_once(start + .01)
            self.assertGreaterEqual(time.monotonic() - start, .05)
