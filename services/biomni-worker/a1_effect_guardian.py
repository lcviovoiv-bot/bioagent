"""Persistent fail-closed candidate for a separately hosted effect guardian.

This module is not an OS fence or an authority by itself. Deployments must supply
trusted bootstrap verification, protect the database and process with OS/peer
ACLs, and provide a fixed handler. Docker, provider and Node integration are not
implemented. Effects already admitted cannot be recalled by stop().
"""
from dataclasses import asdict, dataclass
from contextlib import contextmanager
import hashlib
import json
import re
import sqlite3
from typing import Any, Callable, Optional


@dataclass(frozen=True)
class GuardianBinding:
    run_id: str
    revision: str
    user_id: str
    project_id: str
    approved_content_digest: str
    dispatch_id: str
    execution_id: str
    instance_id: str
    start_nonce: str
    epoch: int
    daemon_id: str
    image_digest: str
    owner_id: str

    def __post_init__(self):
        for name, value in asdict(self).items():
            if name == 'epoch':
                valid = type(value) is int and 1 <= value <= 9007199254740991
            elif name in ('dispatch_id', 'approved_content_digest', 'daemon_id', 'owner_id'):
                valid = isinstance(value, str) and re.fullmatch(r'[0-9a-f]{64}', value) is not None
            elif name == 'image_digest':
                valid = isinstance(value, str) and re.fullmatch(r'sha256:[0-9a-f]{64}', value) is not None
            elif name in ('run_id', 'revision', 'user_id', 'project_id'):
                valid = isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}', value) is not None
            else:
                valid = isinstance(value, str) and 0 < len(value) <= 256 and '\x00' not in value
            if not valid:
                raise ValueError('invalid binding field: ' + name)

@dataclass(frozen=True)
class GuardianEffectResult:
    """Trusted handler outcome; persistence requires explicit opt-in."""
    status: str
    value: Any = None

    def __post_init__(self):
        if self.status not in ('confirmed', 'unknown'):
            raise ValueError('invalid effect result status')
        if self.status == 'unknown' and self.value is not None:
            raise ValueError('unknown effect cannot carry a value')


def _json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True, allow_nan=False)


class EffectGuardian:
    """SQLite-backed admission ledger; one database represents one binding.

    The authorizer is an injected *trusted bootstrap* capability, not a claim
    supplied by the worker. With no authorizer, registration is disabled. The
    handler is installed by the hosting process and is never returned to callers.
    Only one operation may be in flight; concurrent requests receive ``busy``.
    A crashed or uncertain operation remains active/unknown forever and is
    never retried. A handler must return only after its synchronous effect has
    definitively finished. Local queue emptiness does not prove system drain.
    """
    def __init__(self, db_path: str, *, handler: Callable[[Any], Any],
                 bootstrap_authorizer: Optional[Callable[[GuardianBinding, Any], bool]] = None,
                 store_results: bool = False, max_result_bytes: int = 1048576,
                 result_authorizer: Optional[Callable[..., bool]] = None,
                 stopped_result_authorizer: Optional[Callable[..., bool]] = None):
        if not callable(handler):
            raise TypeError('handler must be callable')
        if type(store_results) is not bool or type(max_result_bytes) is not int or not 1 <= max_result_bytes <= 1048576:
            raise ValueError('invalid result storage configuration')
        self._store_results = store_results
        self._max_result_bytes = max_result_bytes
        self._result_authorizer = result_authorizer
        self._stopped_result_authorizer = stopped_result_authorizer
        self._db_path = str(db_path)
        self._handler = handler
        self._authorizer = bootstrap_authorizer
        with self._connect() as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS guardian (
                    singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
                    binding TEXT NOT NULL, stopped INTEGER NOT NULL DEFAULT 0,
                    active_operation TEXT
                );
                CREATE TABLE IF NOT EXISTS operations (
                    operation_id TEXT PRIMARY KEY, payload_digest TEXT NOT NULL,
                    state TEXT NOT NULL CHECK(state IN ('admitted','completed','unknown'))
                );
            ''')
            if store_results:
                db.execute('CREATE TABLE IF NOT EXISTS private_results (operation_id TEXT PRIMARY KEY, result_json TEXT NOT NULL)')

    @contextmanager
    def _connect(self):
        db = sqlite3.connect(self._db_path, timeout=30, isolation_level=None)
        try:
            db.execute('PRAGMA synchronous=FULL')
            db.execute('PRAGMA busy_timeout=30000')
            yield db
        finally:
            db.close()

    @staticmethod
    def _binding(binding):
        if not isinstance(binding, GuardianBinding):
            raise TypeError('binding must be GuardianBinding')
        return _json(asdict(binding))

    @staticmethod
    def _check(db, binding_json):
        row = db.execute('SELECT binding, stopped, active_operation FROM guardian WHERE singleton=1').fetchone()
        if row is None or row[0] != binding_json:
            raise PermissionError('unregistered or mismatched binding')
        return row

    def register(self, binding: GuardianBinding, bootstrap_evidence: Any) -> None:
        binding_json = self._binding(binding)
        if self._authorizer is None or self._authorizer(binding, bootstrap_evidence) is not True:
            raise PermissionError('trusted bootstrap authorization required')
        with self._connect() as db:
            db.execute('BEGIN IMMEDIATE')
            if db.execute('SELECT 1 FROM guardian WHERE singleton=1').fetchone():
                db.rollback()
                raise PermissionError('guardian already registered')
            db.execute('INSERT INTO guardian(singleton, binding) VALUES(1, ?)', (binding_json,))
            db.commit()

    def execute(self, binding: GuardianBinding, operation_id: str, payload: Any) -> dict:
        binding_json = self._binding(binding)
        if not isinstance(operation_id, str) or not operation_id:
            raise ValueError('operation_id must be a nonempty string')
        payload_json = _json(payload)
        payload_digest = hashlib.sha256(payload_json.encode('utf-8')).hexdigest()
        with self._connect() as db:
            db.execute('BEGIN IMMEDIATE')
            _, stopped, active = self._check(db, binding_json)
            old = db.execute('SELECT payload_digest, state FROM operations WHERE operation_id=?', (operation_id,)).fetchone()
            if old:
                if old[0] != payload_digest:
                    raise ValueError('operation_id already bound to another intent')
                return {'status': 'duplicate', 'operation_state': 'unknown' if old[1] == 'admitted' else old[1]}
            if stopped:
                return {'status': 'denied'}
            if active is not None:
                return {'status': 'busy'}
            db.execute('INSERT INTO operations VALUES(?, ?, ?)', (operation_id, payload_digest, 'admitted'))
            db.execute('UPDATE guardian SET active_operation=? WHERE singleton=1', (operation_id,))
            db.commit()
        value = None
        try:
            outcome = self._handler(json.loads(payload_json))
            if type(outcome) is not GuardianEffectResult or outcome.status != 'confirmed':
                state = 'unknown'
            else:
                result_json = _json(outcome.value)
                if self._store_results and len(result_json.encode('utf-8')) > self._max_result_bytes:
                    raise ValueError('result exceeds configured limit')
                value = json.loads(result_json)
                state = 'completed'
        except BaseException:
            # The external effect may have occurred even when the handler fails.
            state = 'unknown'
        with self._connect() as db:
            db.execute('BEGIN IMMEDIATE')
            if state == 'completed' and self._store_results:
                db.execute('INSERT INTO private_results(operation_id, result_json) VALUES(?, ?)', (operation_id, result_json))
            db.execute('UPDATE operations SET state=? WHERE operation_id=? AND state=?', (state, operation_id, 'admitted'))
            if state == 'completed':
                db.execute('UPDATE guardian SET active_operation=NULL WHERE singleton=1 AND active_operation=?', (operation_id,))
            db.commit()
        if state == 'completed':
            return {'status': state, 'result': value}
        return {'status': state}

    def recover_result(self, binding: GuardianBinding, operation_id: str, payload: Any,
                       authorization_context: Any) -> dict:
        """Read without executing. Host policy must authenticate the caller.

        The host must protect database files, journals and backups with OS controls.
        Policy callbacks run under the SQLite lock and must not re-enter the guardian.
        A stopped guardian requires a separate additional authorization policy.
        """
        if not self._store_results or self._result_authorizer is None:
            raise PermissionError('trusted result authorization required')
        binding_json = self._binding(binding)
        if not isinstance(operation_id, str) or not operation_id:
            raise ValueError('operation_id must be a nonempty string')
        digest = hashlib.sha256(_json(payload).encode('utf-8')).hexdigest()
        with self._connect() as db:
            db.execute('BEGIN IMMEDIATE')
            _, stopped, _ = self._check(db, binding_json)
            args = (binding, operation_id, digest, authorization_context)
            if self._result_authorizer(*args) is not True or (stopped and
                    (self._stopped_result_authorizer is None or
                     self._stopped_result_authorizer(*args) is not True)):
                raise PermissionError('trusted result authorization required')
            row = db.execute('SELECT payload_digest, state FROM operations WHERE operation_id=?', (operation_id,)).fetchone()
            if row is None:
                return {'status': 'unavailable'}
            if row[0] != digest:
                raise ValueError('operation_id already bound to another intent')
            if row[1] != 'completed':
                return {'status': 'unavailable'}
            result = db.execute('SELECT result_json FROM private_results WHERE operation_id=?', (operation_id,)).fetchone()
            if result is None:
                return {'status': 'unavailable'}
            return {'status': 'completed', 'result': json.loads(result[0])}

    def stop(self, binding: GuardianBinding) -> dict:
        with self._connect() as db:
            db.execute('BEGIN IMMEDIATE')
            _, _, active = self._check(db, self._binding(binding))
            db.execute('UPDATE guardian SET stopped=1 WHERE singleton=1')
            db.commit()
        return {'status': 'deny_committed', 'local_queue_empty': active is None, 'drained': 'unknown'}

    def status(self, binding: GuardianBinding) -> dict:
        with self._connect() as db:
            _, stopped, active = self._check(db, self._binding(binding))
            return {'status': 'unknown' if active is not None else ('deny_committed' if stopped else 'ready'),
                    'deny_committed': bool(stopped),
                    'local_queue_empty': active is None, 'drained': 'unknown'}
