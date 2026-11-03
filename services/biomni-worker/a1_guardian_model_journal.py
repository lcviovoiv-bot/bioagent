"""Private durable lifecycle journal. Contains no monetary accounting."""
from __future__ import annotations
import json
import os
import secrets
import sqlite3
import stat
import threading
from contextlib import contextmanager
from pathlib import Path
from a1_guardian_model_evidence import canonical, digest, validate

SCHEMA = 'a1-model-bridge-journal-v1'
EVENTS = {'allocated', 'reserve_attempted', 'reservation_observed', 'sending_consumed',
          'finalize_attempted', 'finalize_readback_pending', 'settled_observed',
          'delivery_offer', 'delivery_received', 'completed', 'quarantined'}
EVENTS.update({'reservation_returned','never_armed_barrier'})

def _install_schema(db):
    for statement in (
        'CREATE TABLE identity(id INTEGER PRIMARY KEY CHECK(id=1), instance TEXT NOT NULL, generation TEXT NOT NULL)',
        'CREATE TABLE allocations(id INTEGER PRIMARY KEY, dispatch TEXT NOT NULL, sequence INTEGER NOT NULL, request TEXT UNIQUE NOT NULL, operation TEXT UNIQUE NOT NULL, identity_json TEXT NOT NULL, identity_digest TEXT UNIQUE NOT NULL, UNIQUE(dispatch,sequence))',
        'CREATE TABLE events(id INTEGER PRIMARY KEY, request TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, digest TEXT UNIQUE NOT NULL, previous TEXT, UNIQUE(request,kind))',
        'CREATE TABLE quarantines(id INTEGER PRIMARY KEY, dispatch TEXT UNIQUE NOT NULL, request TEXT NOT NULL, reason TEXT NOT NULL)'):
        db.execute(statement)
    for table in ('identity','allocations','events','quarantines'):
        for operation in ('UPDATE','DELETE'):
            db.execute(f"CREATE TRIGGER {table}_{operation} BEFORE {operation} ON {table} BEGIN SELECT RAISE(ABORT,'immutable'); END")
        keys={'identity':['id'],'allocations':['id','request','operation','identity_digest'],'events':['id','digest'],'quarantines':['id','dispatch']}[table]
        conditions=[f'{key}=NEW.{key}' for key in keys]
        if table=='allocations':conditions.append('(dispatch=NEW.dispatch AND sequence=NEW.sequence)')
        if table=='events':conditions.append('(request=NEW.request AND kind=NEW.kind)')
        db.execute(f"CREATE TRIGGER {table}_replace BEFORE INSERT ON {table} WHEN EXISTS(SELECT 1 FROM {table} WHERE {' OR '.join(conditions)}) BEGIN SELECT RAISE(ABORT,'immutable'); END")

def _schema_rows(db):
    return db.execute("SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name").fetchall()

with sqlite3.connect(':memory:') as _schema_db:
    _install_schema(_schema_db)
    EXPECTED_SCHEMA=_schema_rows(_schema_db)
_schema_db.close()

class Journal:
    def __init__(self, path, storage_generation, *, create=False):
        self.path = Path(path).absolute()
        self.lock = threading.RLock()
        self.storage_generation = storage_generation
        self._initializing=create
        if os.name != 'posix': raise RuntimeError('journal_requires_posix_private_storage')
        info = self.path.parent.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
            raise RuntimeError('journal_private_directory')
        if create:
            fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
            os.close(fd)
        info = self.path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
            raise RuntimeError('journal_private_file')
        self.inode = (info.st_dev, info.st_ino)
        if create:
            with self._db() as db:
                _install_schema(db)
                db.execute('INSERT INTO identity VALUES(1,?,?)', (secrets.token_hex(32), storage_generation))
            fd = os.open(self.path.parent, os.O_RDONLY | os.O_DIRECTORY)
            try: os.fsync(fd)
            finally: os.close(fd)
        self._initializing=False
        with self._db() as db:
            row = db.execute('SELECT instance,generation FROM identity WHERE id=1').fetchone()
            if not row or row[1] != storage_generation: raise RuntimeError('journal_identity')
            self.instance = row[0]

    @contextmanager
    def _db(self):
        with self.lock:
            info = self.path.lstat()
            if (info.st_dev, info.st_ino) != self.inode or not stat.S_ISREG(info.st_mode): raise RuntimeError('journal_replaced')
            db = sqlite3.connect(self.path.as_uri() + '?mode=rw', uri=True)
            try:
                db.execute('PRAGMA synchronous=FULL')
                db.execute('PRAGMA journal_mode=DELETE')
                db.execute('BEGIN IMMEDIATE')
                if not self._initializing:
                    if _schema_rows(db)!=EXPECTED_SCHEMA:raise RuntimeError('journal_schema_invalid')
                    rows=db.execute('SELECT id,instance,generation FROM identity').fetchall()
                    if len(rows)!=1 or rows[0][0]!=1 or rows[0][2]!=self.storage_generation or (hasattr(self,'instance') and rows[0][1]!=self.instance):raise RuntimeError('journal_identity')
                yield db
                db.commit()
            except BaseException:
                db.rollback()
                raise
            finally: db.close()

    def _event(self, db, request, kind, payload):
        previous = db.execute('SELECT digest FROM events ORDER BY id DESC LIMIT 1').fetchone()
        previous = previous[0] if previous else None
        sequence = db.execute('SELECT COALESCE(MAX(id),0)+1 FROM events').fetchone()[0]
        hashed = digest(dict(eventSequence=sequence, requestId=request, kind=kind, payload=payload, previousEventDigest=previous))
        db.execute('INSERT INTO events VALUES(?,?,?,?,?,?)', (sequence,request,kind,canonical(payload).decode(),hashed,previous))
        return dict(journalSchemaId=SCHEMA,journalInstanceId=self.instance,storageGeneration=self.storage_generation,
                    eventSequence=sequence,eventDigest=hashed,previousEventDigest=previous)

    def allocate(self, template, *, invocation_id=None):
        """Caller has already validated fresh authority. No caller chooses sequence/IDs."""
        dispatch = template['binding']['dispatchId']
        if template['binding']['storageGeneration']!=self.storage_generation:raise RuntimeError('journal_storage_generation_mismatch')
        with self._db() as db:
            if db.execute('SELECT 1 FROM quarantines WHERE dispatch=?',(dispatch,)).fetchone(): raise RuntimeError('dispatch_quarantined')
            if invocation_id is not None:
                for payload, in db.execute("SELECT events.payload FROM events JOIN allocations ON allocations.request=events.request WHERE allocations.dispatch=? AND events.kind='allocated'",(dispatch,)):
                    if json.loads(payload).get('clientInvocationId')==invocation_id:raise RuntimeError('invocation_reconcile')
            prior = db.execute('SELECT sequence,request FROM allocations WHERE dispatch=? ORDER BY sequence DESC LIMIT 1',(dispatch,)).fetchone()
            if prior and not db.execute("SELECT 1 FROM events WHERE request=? AND kind='completed'",(prior[1],)).fetchone(): raise RuntimeError('unresolved_prefix')
            if prior:
                prior_identity=json.loads(db.execute('SELECT identity_json FROM allocations WHERE request=?',(prior[1],)).fetchone()[0])
                if any(prior_identity[key]!=template[key] for key in ('binding','bindingDigest','registrationDigest','policyPin','deploymentPin')):raise RuntimeError('dispatch_journal_binding_changed')
            identity = dict(template,sequence=prior[0]+1 if prior else 1, requestId=secrets.token_hex(32),operationId=secrets.token_hex(32))
            validate('ModelIdentityV1',identity)
            db.execute('INSERT INTO allocations(dispatch,sequence,request,operation,identity_json,identity_digest) VALUES(?,?,?,?,?,?)',
                       (dispatch,identity['sequence'],identity['requestId'],identity['operationId'],canonical(identity).decode(),digest(identity)))
            payload={'identityDigest':digest(identity)}
            if invocation_id is not None:payload['clientInvocationId']=invocation_id
            if prior:
                completed=json.loads(db.execute("SELECT payload FROM events WHERE request=? AND kind='completed'",(prior[1],)).fetchone()[0])
                for key in ('previousCompletedProofId','precedingSettledProjectionDigest','precedingDeliveryProofId'):
                    payload[key]=completed[key]
            self._event(db,identity['requestId'],'allocated',payload)
        return self.read(identity['requestId'])

    def append(self, request, kind, payload):
        if kind not in EVENTS or kind in ('allocated','quarantined'): raise ValueError('event_kind')
        with self._db() as db:
            row = db.execute('SELECT dispatch FROM allocations WHERE request=?',(request,)).fetchone()
            if not row: raise RuntimeError('allocation_missing')
            existing = {r[0] for r in db.execute('SELECT kind FROM events WHERE request=?',(request,))}
            requires = {'reserve_attempted':{'allocated'},'reservation_observed':{'reserve_attempted'},
                        'reservation_returned':{'reserve_attempted'},
                        'sending_consumed':{'reservation_observed'},'finalize_attempted':{'sending_consumed'},
                        'finalize_readback_pending':{'finalize_attempted'},'settled_observed':{'finalize_attempted'},
                        'delivery_offer':{'settled_observed'},'delivery_received':{'delivery_offer'},
                        'completed':{'settled_observed','delivery_received','sending_consumed'}}
            if not requires[kind] <= existing: raise RuntimeError('event_order')
            if kind in ('reserve_attempted','sending_consumed','delivery_offer','completed') and db.execute('SELECT 1 FROM quarantines WHERE dispatch=?',row).fetchone(): raise RuntimeError('dispatch_quarantined')
            self._event(db,request,kind,payload)
        return self.read(request)

    def pending_requests(self):
        with self._db() as db:
            return [row[0] for row in db.execute("SELECT request FROM allocations WHERE NOT EXISTS(SELECT 1 FROM events WHERE events.request=allocations.request AND kind='completed') ORDER BY id")]

    def never_armed_barrier(self,request,admission_digest,reason):
        """Atomic permanent allocation denial + dispatch quarantine, before ledger fencing."""
        if reason not in ('proven_absent','reservation_unresolved'):raise ValueError('barrier_reason')
        with self._db() as db:
            row=db.execute('SELECT dispatch,identity_digest FROM allocations WHERE request=?',(request,)).fetchone()
            if not row:raise RuntimeError('allocation_missing')
            kinds={r[0] for r in db.execute('SELECT kind FROM events WHERE request=?',(request,))}
            if kinds & {'reservation_returned','reservation_observed','sending_consumed','finalize_attempted'}:raise RuntimeError('never_armed_unprovable')
            if 'never_armed_barrier' not in kinds:self._event(db,request,'never_armed_barrier',{'identityDigest':row[1],'admissionDigest':admission_digest})
            if not db.execute('SELECT 1 FROM quarantines WHERE dispatch=?',(row[0],)).fetchone():
                db.execute('INSERT INTO quarantines(dispatch,request,reason) VALUES(?,?,?)',(row[0],request,reason))
                self._event(db,request,'quarantined',{'reason':reason})
        return self.read(request)

    def quarantine(self, request, reason):
        allowed={'admission_reconcile','reservation_unresolved','provider_send_unknown','finalize_readback_pending','known_reservation_lost','delivery_oversize','delivery_lost','delivery_ack_unknown','proven_absent','integrity_failure','stopped'}
        if reason not in allowed:raise ValueError('quarantine_reason')
        with self._db() as db:
            row = db.execute('SELECT dispatch FROM allocations WHERE request=?',(request,)).fetchone()
            if not row: raise RuntimeError('allocation_missing')
            if not db.execute('SELECT 1 FROM quarantines WHERE dispatch=?',row).fetchone():
                db.execute('INSERT INTO quarantines(dispatch,request,reason) VALUES(?,?,?)',(row[0],request,reason))
                self._event(db,request,'quarantined',{'reason':reason})
        return self.read(request)

    def read(self, request):
        with self._db() as db:
            row = db.execute('SELECT identity_json FROM allocations WHERE request=?',(request,)).fetchone()
            if not row: raise RuntimeError('allocation_missing')
            identity=json.loads(row[0]); events={}
            for seq,kind,payload,hashed,previous in db.execute('SELECT id,kind,payload,digest,previous FROM events WHERE request=? ORDER BY id',(request,)):
                payload=json.loads(payload)
                if digest(dict(eventSequence=seq,requestId=request,kind=kind,payload=payload,previousEventDigest=previous))!=hashed: raise RuntimeError('journal_corrupt')
                events[kind]={'payload':payload,'fact':dict(journalSchemaId=SCHEMA,journalInstanceId=self.instance,storageGeneration=self.storage_generation,eventSequence=seq,eventDigest=hashed,previousEventDigest=previous)}
            quarantine_row=db.execute('SELECT request,reason FROM quarantines WHERE dispatch=?',(identity['binding']['dispatchId'],)).fetchone()
            quarantine=None
            if quarantine_row:
                trigger_identity=json.loads(db.execute('SELECT identity_json FROM allocations WHERE request=?',(quarantine_row[0],)).fetchone()[0])
                seq,payload,hashed,previous=db.execute("SELECT id,payload,digest,previous FROM events WHERE request=? AND kind='quarantined'",(quarantine_row[0],)).fetchone()
                payload=json.loads(payload)
                if payload!={'reason':quarantine_row[1]} or digest(dict(eventSequence=seq,requestId=quarantine_row[0],kind='quarantined',payload=payload,previousEventDigest=previous))!=hashed:raise RuntimeError('quarantine_corrupt')
                quarantine=dict(schema=1,dispatchId=identity['binding']['dispatchId'],identityDigest=digest(trigger_identity),reason=quarantine_row[1],fact=dict(journalSchemaId=SCHEMA,journalInstanceId=self.instance,storageGeneration=self.storage_generation,eventSequence=seq,eventDigest=hashed,previousEventDigest=previous),permanent=True)
            return {'identity':identity,'events':events,'quarantined':quarantine is not None,'quarantine':quarantine}
