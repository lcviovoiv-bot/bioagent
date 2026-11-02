"""Candidate trusted-side Docker sender for one guardian dispatch.

This is not enabled by RPC and is not an authorization service. Bootstrap must
independently verify the claim, isolate this process and install a fixed engine
bound to the specified daemon. The injected authority is required and checked
before both effects; a callback alone cannot prove live authorization, revoke an
admitted effect atomically, or close cancellation races. All ambiguous effects
remain quarantined and require independent reconciliation.
"""
from __future__ import annotations

from contextlib import closing
import hashlib
import re
import sqlite3
import threading

from a1_docker_grant_binding import DockerGrantBinding
from a1_docker_identity import DockerIdentityStore, Identity
from a1_effect_guardian import GuardianBinding, GuardianEffectResult


class GuardianDockerSender:
    """One-shot handler and validator, constructed only by trusted bootstrap.

    ``engine`` is a fixed trusted capability with bounded create(identity),
    verify(identity, full_id) -> True, and start(identity, full_id) methods.
    It must enforce the named daemon, exact immutable image, owner, name and
    container restrictions. Neither engine nor authority is supplied by IPC.
    ``authority(binding, phase)`` must return exactly True to admit each phase.
    A real authority must additionally implement a fence at the effect boundary.
    """
    def __init__(self, *, binding, claim, grant_store, identity_store, identity, dispatch_nonce, engine, authority=None):
        if not isinstance(binding, GuardianBinding) or not isinstance(grant_store, DockerGrantBinding) or not isinstance(identity_store, DockerIdentityStore) or not isinstance(identity, Identity):
            raise ValueError('sender_binding_invalid')
        if not isinstance(dispatch_nonce, str) or not re.fullmatch(r'[0-9a-f]{64}', dispatch_nonce):
            raise ValueError('sender_nonce_invalid')
        if not callable(authority) or any(not callable(getattr(engine, name, None)) for name in ('create', 'verify', 'start')):
            raise ValueError('sender_capability_unavailable')
        fields = {'runId': 'run_id', 'revisionId': 'revision', 'userId': 'user_id',
                  'projectId': 'project_id', 'approvedContentDigest': 'approved_content_digest',
                  'dispatchId': 'dispatch_id', 'executionId': 'execution_id', 'instance': 'instance_id',
                  'startNonce': 'start_nonce', 'epoch': 'epoch'}
        if not isinstance(claim, dict) or any(claim.get(k) != getattr(binding, v) for k, v in fields.items()):
            raise ValueError('sender_binding_invalid')
        key = binding.run_id + ':' + binding.revision
        name = 'bioagent-a1-' + hashlib.sha256(key.encode('ascii')).hexdigest()[:32]
        if (identity.run_key != key or identity.name != name or identity.owner != binding.owner_id
                or identity.image_id != binding.image_digest or identity.state != 'prepared'
                or identity.container_id is not None or not isinstance(identity.request_digest, str)
                or not re.fullmatch(r'[0-9a-f]{64}', identity.request_digest)):
            raise ValueError('sender_identity_invalid')
        # Require an already journaled exact identity and running RPC record.
        # Never reconstruct a dispatch nonce or create an identity here.
        with closing(identity_store._connect()) as db:
            db.row_factory = sqlite3.Row
            row = db.execute('SELECT * FROM docker_identity WHERE run_key=?', (key,)).fetchone()
            run = db.execute('SELECT request_digest,status FROM rpc_run WHERE idempotency_key=?', (key,)).fetchone()
            if (row is None or run is None or identity_store._identity(row) != identity
                    or run['status'] != 'running' or run['request_digest'] != identity.request_digest):
                raise ValueError('sender_identity_unregistered')
        # This also validates the exact manifest and persists the immutable claim.
        # Existing records are never eligible for another dispatch.
        if grant_store.prepare(claim, daemon_identity=binding.daemon_id,
                               image_digest=binding.image_digest, owner=binding.owner_id) != 'prepared':
            raise ValueError('sender_reconcile_only')
        self._binding, self._store, self._identity = binding, grant_store, identity
        self._engine, self._authority = engine, authority
        self._identity_store, self._nonce = identity_store, dispatch_nonce
        self._holder = {k: claim[k] for k in ('executionId', 'instance', 'startNonce', 'epoch')}
        self._lock = threading.Lock()
        self._spent = False

    def validate_request(self, binding, operation_id, payload):
        return (binding == self._binding and operation_id == self._binding.dispatch_id
                and type(payload) is dict and payload == {'action': 'create_start'})

    def __call__(self, payload):
        # Defense in depth if a host accidentally bypasses its dispatcher.
        if type(payload) is not dict or payload != {'action': 'create_start'}:
            return GuardianEffectResult('unknown')
        with self._lock:
            if self._spent:
                return GuardianEffectResult('unknown')
            self._spent = True
        b = self._binding
        try:
            if self._authority(b, 'create') is not True:
                raise PermissionError('create_denied')
            if not self._identity_store.begin(self._identity.run_key, 'prepared', self._nonce):
                raise PermissionError('create_transition_denied')
            cid = self._engine.create(self._identity)
            if not isinstance(cid, str) or not re.fullmatch(r'[0-9a-f]{64}', cid):
                raise ValueError('container_id_invalid')
            if not self._identity_store.bind_created(self._identity.run_key, cid):
                raise ValueError('identity_binding_invalid')
            if self._store.bind_container(b.run_id, b.revision, self._holder, cid, dispatch_id=b.dispatch_id) != 'bound':
                raise ValueError('container_binding_invalid')
            if self._engine.verify(self._identity, cid) is not True:
                raise ValueError('container_verification_failed')
            # Recheck cancellation/lease through the trusted authority. An
            # ordinary callback still leaves a race before the actual start.
            if self._authority(b, 'start') is not True:
                raise PermissionError('start_denied')
            if not self._identity_store.begin(self._identity.run_key, 'created', self._nonce):
                raise PermissionError('start_transition_denied')
            self._engine.start(self._identity, cid)
            return GuardianEffectResult('confirmed', {'containerId': cid})
        except BaseException:
            try:
                self._identity_store.mark_unknown(self._identity.run_key)
            except BaseException:
                pass
            try:
                self._store.quarantine(b.run_id, b.revision, self._holder, dispatch_id=b.dispatch_id)
            except BaseException:
                pass
            return GuardianEffectResult('unknown')
