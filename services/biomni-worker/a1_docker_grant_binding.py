"""Experimental immutable binding of a claimed grant to Docker identity.

No signature verification, authorization, lease decision, Docker API, watchdog
or production migration is implemented. Callers MUST supply a verified current
control-plane claim and never treat this journal as an approval authority.
"""
from __future__ import annotations
import hashlib
import json
from pathlib import Path
import re
import sqlite3
from contextlib import closing

_HEX=re.compile(r'[0-9a-f]{64}\Z')
_KEYS=('runId','revisionId','userId','projectId','approvedContentDigest','manifestJson','state',
       'executionId','instance','startNonce','epoch','leaseUntil','cancelPending','terminalReason','dispatchId')
_HOLDER=('executionId','instance','startNonce','epoch')

class BindingError(Exception): pass

class DockerGrantBinding:
    def __init__(self,path:Path):
        self.path=Path(path)
        if self.path.is_symlink() or not self.path.is_file():raise BindingError('database_unavailable')
    def _connect(self):
        db=sqlite3.connect(self.path,timeout=10,isolation_level=None);db.row_factory=sqlite3.Row;return db
    def provision(self):
        """Operator-controlled migration; not called by startup."""
        with closing(self._connect()) as db:
            db.execute('''CREATE TABLE IF NOT EXISTS docker_grant_binding (
              runId TEXT NOT NULL, revisionId TEXT NOT NULL, userId TEXT NOT NULL, projectId TEXT NOT NULL,
              approvedContentDigest TEXT NOT NULL, manifestJson TEXT NOT NULL, dispatchId TEXT NOT NULL, executionId TEXT NOT NULL,
              instance TEXT NOT NULL, startNonce TEXT NOT NULL, epoch INTEGER NOT NULL, leaseUntil INTEGER NOT NULL,
              grantState TEXT NOT NULL, cancelPending INTEGER NOT NULL, daemonIdentity TEXT NOT NULL, imageDigest TEXT NOT NULL, owner TEXT NOT NULL, containerId TEXT,
              localState TEXT NOT NULL CHECK(localState IN ('prepared','bound','quarantined')),
              PRIMARY KEY(runId,revisionId))''')
    @staticmethod
    def _validate(grant,daemon,image,owner):
        if not isinstance(grant,dict) or set(grant)!=set(_KEYS) or grant['state']!='claimed' or grant['terminalReason'] is not None or grant['cancelPending']!=0 or type(grant['cancelPending']) is not int:
            raise BindingError('claim_invalid')
        for k in ('runId','revisionId','userId','projectId','executionId','instance','startNonce'):
            v=grant[k]
            if not isinstance(v,str) or not 0<len(v)<=256 or '\x00' in v:raise BindingError('claim_invalid')
        for k in ('epoch','leaseUntil'):
            if type(grant[k]) is not int or not 1<=grant[k]<=9007199254740991:raise BindingError('claim_invalid')
        if (not isinstance(grant['approvedContentDigest'],str) or not _HEX.fullmatch(grant['approvedContentDigest'])
            or not isinstance(grant['dispatchId'],str) or not _HEX.fullmatch(grant['dispatchId'])):raise BindingError('claim_invalid')
        raw=grant['manifestJson']
        if not isinstance(raw,str) or len(raw.encode('utf-8'))>1048576:raise BindingError('claim_invalid')
        if hashlib.sha256(b'bioagent-approved-content-v1\n'+raw.encode('utf-8')).hexdigest()!=grant['approvedContentDigest']:raise BindingError('manifest_digest_mismatch')
        try:
            def unique(pairs):
                out={}
                for k,v in pairs:
                    if k in out:raise ValueError('duplicate')
                    out[k]=v
                return out
            manifest=json.loads(raw,object_pairs_hook=unique)
        except (ValueError,TypeError):raise BindingError('manifest_invalid') from None
        if not isinstance(manifest,dict) or any(manifest.get(k)!=grant[k] for k in ('runId','revisionId','userId','projectId')) or manifest.get('imageDigest')!=image:raise BindingError('manifest_binding_mismatch')
        if not isinstance(daemon,str) or not _HEX.fullmatch(daemon) or not isinstance(owner,str) or not _HEX.fullmatch(owner) or not isinstance(image,str) or not re.fullmatch(r'sha256:[0-9a-f]{64}',image):raise BindingError('docker_identity_invalid')
    def prepare(self,grant,*,daemon_identity,image_digest,owner):
        """Persist a control-plane-verified claim; existing binding never dispatches."""
        self._validate(grant,daemon_identity,image_digest,owner)
        values=tuple(grant[k] for k in ('runId','revisionId','userId','projectId','approvedContentDigest','manifestJson','dispatchId','executionId','instance','startNonce','epoch','leaseUntil'))+(grant['state'],grant['cancelPending'],daemon_identity,image_digest,owner)
        with closing(self._connect()) as db:
            try:
                db.execute('BEGIN IMMEDIATE')
                row=db.execute('SELECT * FROM docker_grant_binding WHERE runId=? AND revisionId=?',values[:2]).fetchone()
                if row is not None:
                    columns=('runId','revisionId','userId','projectId','approvedContentDigest','manifestJson','dispatchId','executionId','instance','startNonce','epoch','leaseUntil','grantState','cancelPending','daemonIdentity','imageDigest','owner')
                    # Lease can renew in the control store. This initial value
                    # is diagnostic only and is never live lease authority.
                    if any(row[k] != values[i] for i,k in enumerate(columns) if k!='leaseUntil'):
                        raise BindingError('binding_conflict')
                    db.execute('COMMIT');return 'reconcile_only'
                db.execute('INSERT INTO docker_grant_binding VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,\'prepared\')',values)
                db.execute('COMMIT');return 'prepared'
            except BaseException:
                if db.in_transaction:db.execute('ROLLBACK')
                raise
    @staticmethod
    def _validate_holder(holder):
        if (not isinstance(holder,dict) or set(holder)!=set(_HOLDER)
            or any(not isinstance(holder[k],str) or not 0<len(holder[k])<=256 or '\x00' in holder[k] for k in ('executionId','instance','startNonce'))
            or type(holder['epoch']) is not int or not 1<=holder['epoch']<=9007199254740991):
            raise BindingError('holder_invalid')

    def quarantine(self,run_id,revision_id,holder,*,dispatch_id):
        """Durably preserve an ambiguous attempt; never grants cleanup or replay."""
        self._validate_holder(holder)
        if not isinstance(dispatch_id,str) or not _HEX.fullmatch(dispatch_id):raise BindingError('dispatch_invalid')
        with closing(self._connect()) as db:
            try:
                db.execute('BEGIN IMMEDIATE');row=db.execute('SELECT * FROM docker_grant_binding WHERE runId=? AND revisionId=?',(run_id,revision_id)).fetchone()
                if row is None or row['dispatchId']!=dispatch_id or any(row[k]!=holder[k] for k in _HOLDER):raise BindingError('holder_mismatch')
                if row['localState']=='quarantined':db.execute('COMMIT');return 'quarantined'
                if row['localState'] not in ('prepared','bound'):raise BindingError('state_invalid')
                db.execute("UPDATE docker_grant_binding SET localState='quarantined' WHERE runId=? AND revisionId=?",(run_id,revision_id));db.execute('COMMIT');return 'quarantined'
            except BaseException:
                if db.in_transaction:db.execute('ROLLBACK')
                raise

    def request_local_stop(self,run_id,revision_id,holder,*,dispatch_id):
        """Persist an irreversible local stop request for an existing holder.

        This is NOT a Docker/broker fence: the experimental executor currently
        uses a separate journal and an already-admitted operation may continue.
        Independent cancellation, capability revocation and exact cleanup must
        still run. No control-plane or cleanup status is implied by this marker.
        """
        self.quarantine(run_id,revision_id,holder,dispatch_id=dispatch_id)
        return 'local_stop_recorded'

    def bind_container(self,run_id,revision_id,holder,container_id,*,dispatch_id):
        """Bind exact full ID once; any later observation is reconcile-only."""
        self._validate_holder(holder)
        if not isinstance(dispatch_id,str) or not _HEX.fullmatch(dispatch_id):raise BindingError('dispatch_invalid')
        if not isinstance(container_id,str) or not _HEX.fullmatch(container_id):raise BindingError('binding_invalid')
        with closing(self._connect()) as db:
            try:
                db.execute('BEGIN IMMEDIATE');row=db.execute('SELECT * FROM docker_grant_binding WHERE runId=? AND revisionId=?',(run_id,revision_id)).fetchone()
                if row is None or row['dispatchId']!=dispatch_id or any(row[k]!=holder[k] for k in _HOLDER):raise BindingError('holder_mismatch')
                if row['containerId'] is not None:
                    if row['containerId']!=container_id:raise BindingError('container_conflict')
                    db.execute('COMMIT');return 'reconcile_only'
                if row['localState'] not in ('prepared','quarantined'):raise BindingError('state_invalid')
                state='quarantined' if row['localState']=='quarantined' else 'bound'
                db.execute("UPDATE docker_grant_binding SET containerId=?,localState=? WHERE runId=? AND revisionId=?",(container_id,state,run_id,revision_id));db.execute('COMMIT');return state
            except BaseException:
                if db.in_transaction:db.execute('ROLLBACK')
                raise
