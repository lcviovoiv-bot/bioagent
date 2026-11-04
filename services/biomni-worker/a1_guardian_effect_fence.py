"""Durable final-send fence. External I/O NEVER runs in its SQLite transaction.

The journal is trusted guardian storage, not an authorization source. Admissions
must come directly from the guardian's Node client. Reopening a registered journal
irreversibly denies execution; recovery is observation only. No cleanup or refund
claim is made by this module.
"""
from contextlib import contextmanager
import hashlib
import json
import math
import re
import sqlite3
import time
import base64
import secrets


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True, allow_nan=False)


def digest(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()


def build_exec_payload(language,source,max_runtime_ms):
    if (language not in ('python','bash','r') or type(source) is not str
            or type(max_runtime_ms) is not int or not 1<=max_runtime_ms<=604800000):
        raise ValueError('guardian_exec_payload_invalid')
    try: raw=source.encode('utf-8','strict')
    except UnicodeError: raise ValueError('guardian_exec_payload_invalid') from None
    if not 1<=len(raw)<=32768: raise ValueError('guardian_exec_payload_invalid')
    payload={'language':language,'maxRuntimeMs':max_runtime_ms,'sourceSha256':hashlib.sha256(raw).hexdigest()}
    return {**payload,'payloadDigest':digest(payload),'sourceBase64':base64.b64encode(raw).decode('ascii')}


def validate_exec_payload(payload):
    if type(payload) is not dict or set(payload)!={'language','maxRuntimeMs','sourceSha256','payloadDigest','sourceBase64'}:
        raise ValueError('guardian_exec_payload_invalid')
    try:
        if type(payload['sourceBase64']) is not str or len(payload['sourceBase64'])>43692:
            raise ValueError()
        raw=base64.b64decode(payload['sourceBase64'],validate=True)
        source=raw.decode('utf-8','strict')
        if build_exec_payload(payload['language'],source,payload['maxRuntimeMs'])!=payload:
            raise ValueError()
        return source
    except (ValueError,UnicodeError,TypeError):
        raise ValueError('guardian_exec_payload_invalid') from None


class EffectFence:
    def __init__(self, path, guardian_generation, storage_generation, *, busy_ms=200):
        if (any(type(v) is not str or re.fullmatch('[0-9a-f]{64}', v) is None
                for v in (guardian_generation, storage_generation))
                or type(busy_ms) is not int or not 1 <= busy_ms <= 500):
            raise ValueError('fence_configuration_invalid')
        self.path, self.generation, self.storage = str(path), guardian_generation, storage_generation
        self.busy_ms = busy_ms
        self._fresh = False
        with self._db() as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS effect_storage(singleton INTEGER PRIMARY KEY CHECK(singleton=1),
                    generation TEXT NOT NULL, storage TEXT NOT NULL, denied INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS effect_boot(singleton INTEGER PRIMARY KEY CHECK(singleton=1),
                    generation TEXT NOT NULL, storage TEXT NOT NULL, binding TEXT NOT NULL,
                    denied INTEGER NOT NULL, active TEXT);
                CREATE TABLE IF NOT EXISTS effect_commands(operation TEXT PRIMARY KEY,
                    slot TEXT NOT NULL, phase TEXT NOT NULL, payload_digest TEXT NOT NULL,
                    command TEXT NOT NULL, state TEXT NOT NULL, result TEXT,
                    UNIQUE(slot,phase));
            ''')
            db.execute('BEGIN IMMEDIATE')
            meta = db.execute('SELECT generation,storage FROM effect_storage').fetchone()
            if meta is None:
                db.execute('INSERT INTO effect_storage VALUES(1,?,?,0)', (self.generation,self.storage))
            else:
                db.execute('UPDATE effect_storage SET denied=1')
            if db.execute('SELECT 1 FROM effect_boot').fetchone():
                db.execute('UPDATE effect_boot SET denied=1')
                db.execute("UPDATE effect_commands SET state='unknown' WHERE state IN ('sending','allocated')")
            else:
                self._fresh = meta is None
            db.commit()

    @contextmanager
    def _db(self):
        db = sqlite3.connect(self.path, timeout=self.busy_ms / 1000, isolation_level=None)
        try:
            db.execute('PRAGMA synchronous=FULL')
            db.execute('PRAGMA busy_timeout=' + str(self.busy_ms))
            yield db
        finally:
            db.close()

    def install(self, projection):
        if not self._fresh or projection.get('guardianGeneration') != self.generation or projection.get('storageGeneration') != self.storage:
            raise PermissionError('fence_reconcile_only')
        encoded = canonical(projection)
        with self._db() as db:
            db.execute('BEGIN IMMEDIATE')
            meta = db.execute('SELECT generation,storage,denied FROM effect_storage').fetchone()
            if meta != (self.generation,self.storage,0):
                raise PermissionError('fence_install_denied')
            db.execute('INSERT INTO effect_boot VALUES(1,?,?,?,0,NULL)', (self.generation, self.storage, encoded))
            db.commit()
        self._fresh = False

    def allocate_exec(self,payload,container_id,daemon_id):
        """Tentatively reserve local sequence before Node's authoritative commit.

        No caller-selected sequence/operation. Any uncertainty after allocation
        quarantines the whole session; never advance to another slot on failure.
        """
        validate_exec_payload(payload)
        with self._db() as db:
            db.execute('BEGIN IMMEDIATE')
            boot=db.execute('SELECT generation,storage,binding,denied,active FROM effect_boot').fetchone()
            if boot is None or boot[:2]!=(self.generation,self.storage) or boot[3] or boot[4] is not None:
                raise PermissionError('guardian_exec_session_unavailable')
            p=json.loads(boot[2]); caps=p['executionCaps']
            # The approved run budget may exceed one holder's frame ceiling (the
            # biomni gate freezes 500 tool calls), while A1ExecAdmission still
            # bounds a single dispatch to 100 sequences. Cap here instead of
            # rejecting the whole session: a 500-run would otherwise be denied
            # before its first exec and could never start.
            approved=caps['maxToolCalls']
            maximum=min(approved,100) if type(approved) is int else approved
            per_call=min(json.loads(p['approvedPlanJson'])['timeSec'],caps['resources']['wall_seconds'])*1000
            if (type(maximum) is not int or not 1<=maximum<=100 or type(per_call) is not int
                    or payload['maxRuntimeMs']>per_call):
                raise PermissionError('guardian_exec_budget_denied')
            started=db.execute("SELECT result,state FROM effect_commands WHERE slot='container:0' AND phase='start'").fetchone()
            if started is None or started[1]!='confirmed': raise PermissionError('guardian_exec_not_started')
            receipt=json.loads(started[0])
            if (receipt.get('containerId')!=container_id or receipt.get('daemonId')!=daemon_id
                    or receipt.get('started') is not True or receipt.get('payloadReady') is not True):
                raise PermissionError('guardian_exec_identity_mismatch')
            rows=db.execute("SELECT state FROM effect_commands WHERE phase='exec'").fetchall()
            if any(row[0]!='confirmed' for row in rows): raise PermissionError('guardian_exec_previous_unknown')
            sequence=len(rows)+1
            if sequence>maximum: raise PermissionError('guardian_exec_budget_denied')
            command={'operationId':secrets.token_hex(32),'semanticSlot':'tool:'+str(sequence),'phase':'exec',
                     'phasePayloadDigest':payload['payloadDigest'],'guardianGeneration':self.generation,'storageGeneration':self.storage,
                     'containerId':container_id,'daemonId':daemon_id,'sequence':sequence,
                     **{k:payload[k] for k in ('language','sourceSha256','maxRuntimeMs')}}
            db.execute("INSERT INTO effect_commands VALUES(?,?,?,?,?,'allocated',NULL)",
                       (command['operationId'],command['semanticSlot'],'exec',command['phasePayloadDigest'],canonical(command)))
            db.execute('UPDATE effect_boot SET active=?',(command['operationId'],));db.commit()
        return command

    def begin_send(self, command, admission, deadline):
        """Short final linearization point, returns false for exact duplicates.

        Caller transfers this one fixed command directly to its supervised sender;
        any transfer failure or sender death must leave it unknown, never retry.
        The admitted command remains in-flight even if stop commits immediately.
        """
        required = {'operationId','semanticSlot','phase','phasePayloadDigest',
                    'guardianGeneration','storageGeneration'}
        if (not required.issubset(command) or type(deadline) not in (float,int)
                or not math.isfinite(deadline)):
            raise ValueError('fence_command_invalid')
        if any(admission.get(k) != v for k,v in command.items()):
            raise PermissionError('fence_admission_mismatch')
        if (command['guardianGeneration'] != self.generation or command['storageGeneration'] != self.storage
                or not ((command['semanticSlot']=='container:0' and command['phase'] in ('create','start'))
                        or (command['phase']=='exec' and type(command.get('sequence')) is int
                            and command['semanticSlot']=='tool:'+str(command['sequence'])))):
            # Model support requires trusted ledger allocation; no worker minting.
            raise PermissionError('fence_slot_denied')
        with self._db() as db:
            db.execute('BEGIN IMMEDIATE')
            boot = db.execute('SELECT generation,storage,binding,denied,active FROM effect_boot').fetchone()
            if boot is None or boot[:2] != (self.generation,self.storage):
                raise PermissionError('fence_generation_mismatch')
            projection = json.loads(boot[2])
            for key in ('runId','revisionId','revision','dispatchId','executionId','instance','startNonce','epoch','requestDigest','approvedContentDigest'):
                if admission.get(key) != projection.get(key) or key not in projection:
                    raise PermissionError('fence_binding_mismatch')
            old = db.execute('SELECT command,state FROM effect_commands WHERE slot=? AND phase=?',
                             (command['semanticSlot'],command['phase'])).fetchone()
            allocated=command['phase']=='exec' and old is not None and old[1]=='allocated'
            if allocated and old[0]!=canonical(command): raise PermissionError('guardian_exec_allocation_changed')
            if old and not allocated:
                return False
            if command['phase']=='exec' and not allocated: raise PermissionError('guardian_exec_allocation_required')
            if boot[3] or (boot[4] is not None and not (allocated and boot[4]==command['operationId'])) or time.monotonic() >= deadline:
                raise PermissionError('fence_denied')
            if command['phase'] == 'start':
                prior = db.execute("SELECT result,state FROM effect_commands WHERE slot='container:0' AND phase='create'").fetchone()
                if prior is None or prior[1] != 'confirmed':
                    raise PermissionError('fence_phase_denied')
                receipt = json.loads(prior[0])
                if any(command.get(k) != receipt.get(k) or k not in receipt for k in ('containerId','daemonId')):
                    raise PermissionError('fence_container_mismatch')
            encoded = canonical(command)
            if allocated:
                if db.execute("UPDATE effect_commands SET state='sending' WHERE operation=? AND state='allocated'",(command['operationId'],)).rowcount!=1:
                    raise PermissionError('guardian_exec_allocation_changed')
            else:
                db.execute('INSERT INTO effect_commands VALUES(?,?,?,?,?,\'sending\',NULL)',
                           (command['operationId'],command['semanticSlot'],command['phase'],command['phasePayloadDigest'],encoded))
            db.execute('UPDATE effect_boot SET active=?', (command['operationId'],))
            db.commit()
        return True

    def quarantine(self):
        """Irreversible session failure; allocated/sent quotas are never refunded."""
        with self._db() as db:
            db.execute('BEGIN IMMEDIATE')
            db.execute('UPDATE effect_storage SET denied=1');db.execute('UPDATE effect_boot SET denied=1')
            db.execute("UPDATE effect_commands SET state='unknown' WHERE state IN ('allocated','sending')")
            db.commit()
        return {'status':'deny_committed','cleanup':'unknown'}

    def finish(self, operation, receipt=None):
        """Only the trusted sender may provide a verified receipt."""
        encoded = None if receipt is None else canonical(receipt)
        if encoded is not None and len(encoded.encode()) > 48000:
            raise ValueError('fence_receipt_oversize')
        with self._db() as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT phase,state FROM effect_commands WHERE operation=?', (operation,)).fetchone()
            if row is None or row[1] != 'sending':
                raise PermissionError('fence_receipt_invalid')
            if receipt is not None and row[0] == 'create':
                if (type(receipt.get('containerId')) is not str or re.fullmatch('[0-9a-f]{64}',receipt['containerId']) is None
                        or type(receipt.get('daemonId')) is not str or re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}',receipt['daemonId']) is None):
                    raise ValueError('fence_identity_invalid')
            db.execute('UPDATE effect_commands SET state=?,result=? WHERE operation=?',
                       ('unknown' if receipt is None else 'confirmed',encoded,operation))
            if receipt is not None:
                db.execute('UPDATE effect_boot SET active=NULL WHERE active=?', (operation,))
            db.commit()

    def stop(self):
        try:
            with self._db() as db:
                db.execute('BEGIN IMMEDIATE')
                db.execute('UPDATE effect_storage SET denied=1')
                db.execute('UPDATE effect_boot SET denied=1')
                db.commit()
            return {'status':'deny_committed','drained':'unknown','cleanup':'unknown'}
        except sqlite3.OperationalError:
            return {'status':'stop_pending','drained':'unknown','cleanup':'unknown'}

    def status(self):
        with self._db() as db:
            row = db.execute('SELECT denied,active FROM effect_boot').fetchone()
            return {'status':'unregistered' if row is None else ('unknown' if row[1] else ('deny_committed' if row[0] else 'ready')),
                    'drained':'unknown','cleanup':'unknown'}
