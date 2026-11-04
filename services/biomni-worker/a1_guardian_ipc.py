"""Fail-closed, local POSIX guardian transport; no authorization is implied.

The launcher must supply a trusted dispatcher and provision a private directory.
Linux SO_PEERCRED and distinct peer UIDs are mandatory; processes sharing a UID
are not isolated. Registration belongs to trusted control-plane bootstrap and is
not exposed by this protocol.
Deadlines are absolute values from time.monotonic().
"""
from __future__ import annotations

import json
import math
import os
import socket
import stat
import struct
import time
from typing import Callable

MAX_FRAME = 65536
_METHODS = frozenset(('execute', 'stop', 'status', 'recover_result', 'finish'))


class GuardianIPCError(Exception):
    """A deliberately non-diagnostic transport or protocol failure."""


def _fail():
    raise GuardianIPCError('guardian_ipc_failure')


def _timeout(deadline):
    if isinstance(deadline, bool) or not isinstance(deadline, (int, float)) or not math.isfinite(deadline):
        _fail()
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        _fail()
    return remaining


def _pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            _fail()
        result[key] = value
    return result


def _json_value(value, depth=0):
    if depth > 16:
        _fail()
    if value is None or type(value) in (bool, int, str):
        return
    if type(value) is float and math.isfinite(value):
        return
    if type(value) is list:
        for item in value:
            _json_value(item, depth + 1)
        return
    if type(value) is dict and all(type(k) is str for k in value):
        for item in value.values():
            _json_value(item, depth + 1)
        return
    _fail()


def _request(value):
    if type(value) is not dict or set(value) != {'id', 'method', 'params'}:
        _fail()
    if type(value['id']) is not str or not 1 <= len(value['id']) <= 128:
        _fail()
    if type(value['method']) is not str or value['method'] not in _METHODS or type(value['params']) is not dict:
        _fail()
    _json_value(value)
    return value


def _response(value, request_id):
    if type(value) is not dict or value.get('id') != request_id or type(value.get('ok')) is not bool:
        _fail()
    if value['ok']:
        if set(value) != {'id', 'ok', 'result'} or type(value['result']) is not dict:
            _fail()
    elif set(value) != {'id', 'ok', 'error'} or value['error'] != 'guardian_failure':
        _fail()
    _json_value(value)
    return value


def _read_exact(sock, count, deadline):
    chunks = []
    while count:
        sock.settimeout(_timeout(deadline))
        chunk = sock.recv(count)
        if not chunk:
            _fail()
        chunks.append(chunk)
        count -= len(chunk)
    return b''.join(chunks)


def _receive(sock, deadline):
    size = struct.unpack('!I', _read_exact(sock, 4, deadline))[0]
    if size == 0 or size > MAX_FRAME:
        _fail()
    raw = _read_exact(sock, size, deadline)
    return json.loads(raw.decode('utf-8'), object_pairs_hook=_pairs,
                      parse_constant=lambda _: _fail())


def _send(sock, value, deadline):
    raw = json.dumps(value, ensure_ascii=True, allow_nan=False, separators=(',', ':')).encode('ascii')
    if not 0 < len(raw) <= MAX_FRAME:
        _fail()
    data = memoryview(struct.pack('!I', len(raw)) + raw)
    while data:
        sock.settimeout(_timeout(deadline))
        sent = sock.send(data)
        if sent <= 0:
            _fail()
        data = data[sent:]


def _platform():
    if os.name != 'posix' or not hasattr(socket, 'SO_PEERCRED') or not hasattr(os, 'getuid'):
        _fail()


def _directory(path, owner_uid):
    # No symlinks in the path: the trusted launcher owns every directory that
    # can replace a component, and no other user can write any component.
    absolute = os.path.abspath(os.fspath(path))
    if absolute != os.fspath(path) or os.path.normpath(absolute) != absolute:
        _fail()
    parent = os.path.dirname(absolute)
    current = parent
    while True:
        info = os.lstat(current)
        if not stat.S_ISDIR(info.st_mode) or info.st_uid not in (0, owner_uid) or info.st_mode & 0o022:
            _fail()
        if current == parent and info.st_uid != owner_uid:
            _fail()
        nxt = os.path.dirname(current)
        if nxt == current:
            break
        current = nxt
    return absolute


class GuardianServer:
    """One-request-per-connection server. Dispatcher is installed only by launcher."""

    def __init__(self, path: str, peer_uid: int, dispatcher: Callable, *, socket_mode: int = 0o660):
        self._socket = None
        self._identity = None
        try:
            _platform()
            if type(peer_uid) is not int or peer_uid < 0 or peer_uid == os.geteuid() or not callable(dispatcher):
                _fail()
            if type(socket_mode) is not int or socket_mode not in (0o600, 0o660):
                _fail()
            self.path = _directory(path, os.geteuid())
            self.peer_uid = peer_uid
            self.dispatcher = dispatcher
            # Never remove a pre-existing object, even one that appears stale.
            if os.path.lexists(self.path):
                _fail()
            self._socket = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            self._socket.bind(self.path)
            info = os.lstat(self.path)
            self._identity = (info.st_dev, info.st_ino)
            if not stat.S_ISSOCK(info.st_mode) or info.st_uid != os.geteuid():
                _fail()
            os.chmod(self.path, socket_mode)
            self._socket.listen(8)
        except Exception:
            self.close()
            raise GuardianIPCError('guardian_ipc_failure') from None

    def close(self):
        if self._socket is not None:
            self._socket.close()
            self._socket = None
        if self._identity is not None:
            try:
                info = os.lstat(self.path)
                if stat.S_ISSOCK(info.st_mode) and (info.st_dev, info.st_ino) == self._identity:
                    os.unlink(self.path)
            except OSError:
                pass
            self._identity = None

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def serve_once(self, deadline: float):
        """Accept and process at most one request before the transport deadline.

        Dispatcher execution itself is synchronous and cannot be preempted by
        this transport deadline. The trusted dispatcher must bound its own work.
        """
        try:
            if self._socket is None:
                _fail()
            self._socket.settimeout(_timeout(deadline))
            conn, _ = self._socket.accept()
            with conn:
                creds = conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize('3i'))
                _, uid, _ = struct.unpack('3i', creds)
                if uid != self.peer_uid:
                    _fail()
                req = _request(_receive(conn, deadline))
                try:
                    result = self.dispatcher(req['method'], req['params'])
                    if type(result) is not dict:
                        _fail()
                    response = {'id': req['id'], 'ok': True, 'result': result}
                    _response(response, req['id'])
                    # Validate serialization before claiming success.
                    json.dumps(response, allow_nan=False)
                except Exception:
                    response = {'id': req['id'], 'ok': False, 'error': 'guardian_failure'}
                _send(conn, response, deadline)
        except Exception:
            raise GuardianIPCError('guardian_ipc_failure') from None


def _socket_identity(path, owner_uid):
    info = os.lstat(path)
    if (not stat.S_ISSOCK(info.st_mode) or info.st_uid != owner_uid
            or stat.S_IMODE(info.st_mode) not in (0o600, 0o660)):
        _fail()
    return info.st_dev, info.st_ino


def call(path: str, request: dict, deadline: float, *, server_uid: int) -> dict:
    """Call a guardian authenticated by a separately configured Linux UID.

    The transport deadline cannot interrupt synchronous dispatcher execution.
    Production use requires a separately enforced dispatcher execution bound.
    """
    try:
        _platform()
        if type(server_uid) is not int or server_uid < 0 or server_uid == os.geteuid():
            _fail()
        request = _request(request)
        path = _directory(path, server_uid)
        identity = _socket_identity(path, server_uid)
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
            sock.settimeout(_timeout(deadline))
            sock.connect(path)
            creds = sock.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize('3i'))
            _, uid, _ = struct.unpack('3i', creds)
            if uid != server_uid or _socket_identity(path, server_uid) != identity:
                _fail()
            _send(sock, request, deadline)
            return _response(_receive(sock, deadline), request['id'])
    except Exception:
        raise GuardianIPCError('guardian_ipc_failure') from None

