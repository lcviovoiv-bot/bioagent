import hashlib
import json
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from dataclasses import replace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
from a1_docker_grant_binding import DockerGrantBinding
from a1_docker_identity import DockerIdentityStore
from a1_effect_guardian import EffectGuardian, GuardianBinding
from a1_guardian_service import BoundGuardianDispatcher
from a1_guardian_docker_sender import GuardianDockerSender

class Engine:
    def __init__(self): self.calls = []
    def create(self, identity): self.calls.append('create'); return 'd' * 64
    def verify(self, identity, cid): self.calls.append('verify'); return True
    def start(self, identity, cid): self.calls.append('start')

class SenderTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'db'; self.run = '00000000-0000-4000-8000-000000000091'; self.key = self.run + ':1'
        self.image = 'sha256:' + 'b' * 64
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('CREATE TABLE rpc_run(idempotency_key TEXT PRIMARY KEY,request_digest TEXT,status TEXT)')
            db.execute('INSERT INTO rpc_run VALUES(?,?,?)', (self.key, 'a'*64, 'running'))
        self.ids = DockerIdentityStore(self.path); self.ids.provision()
        self.identity, self.nonce = self.ids.prepare_for_existing_run(self.key, 'a'*64, self.image)
        self.grants = DockerGrantBinding(self.path); self.grants.provision()
        raw = json.dumps({'runId':self.run,'revisionId':'1','userId':'u','projectId':'p','imageDigest':self.image}, separators=(',',':'))
        digest = hashlib.sha256(b'bioagent-approved-content-v1\n' + raw.encode()).hexdigest()
        self.claim = {'runId':self.run,'revisionId':'1','userId':'u','projectId':'p','approvedContentDigest':digest,'manifestJson':raw,'state':'claimed','executionId':'e','instance':'i','startNonce':'n','epoch':1,'leaseUntil':1000,'cancelPending':0,'terminalReason':None,'dispatchId':'f'*64}
        self.binding = GuardianBinding(self.run,'1','u','p',digest,'f'*64,'e','i','n',1,'c'*64,self.image,self.identity.owner)
        self.engine = Engine()
        self.args = dict(binding=self.binding, claim=self.claim, grant_store=self.grants, identity_store=self.ids, identity=self.identity, dispatch_nonce=self.nonce, engine=self.engine, authority=lambda b,p: True)
    def test_guardian_exact_request_and_no_replay(self):
        sender = GuardianDockerSender(**self.args)
        guardian = EffectGuardian(str(Path(self.tmp.name)/'guardian'), handler=sender, bootstrap_authorizer=lambda b,e: True)
        guardian.register(self.binding, None)
        dispatch = BoundGuardianDispatcher(guardian, self.binding, request_validator=sender.validate_request)
        with self.assertRaises(ValueError): dispatch('execute', {'operationId':'other','payload':{'action':'create_start'}})
        with self.assertRaises(ValueError): dispatch('execute', {'operationId':'f'*64,'payload':{'action':'create_start','command':'evil'}})
        result = dispatch('execute', {'operationId':'f'*64,'payload':{'action':'create_start'}})
        self.assertEqual(result['status'], 'completed'); self.assertEqual(self.engine.calls, ['create','verify','start'])
        self.assertEqual(dispatch('execute', {'operationId':'f'*64,'payload':{'action':'create_start'}})['status'], 'duplicate')
        with self.assertRaises(ValueError): GuardianDockerSender(**self.args)
        self.assertEqual(self.engine.calls, ['create','verify','start'])
    def test_default_denied_and_identity_mismatch(self):
        with self.assertRaises(ValueError): GuardianDockerSender(**{**self.args,'authority':None})
        with self.assertRaises(ValueError): GuardianDockerSender(**{**self.args,'identity':replace(self.identity, owner='1'*64)})
        self.assertEqual(self.engine.calls, [])
    def test_cancel_at_start_quarantines(self):
        sender = GuardianDockerSender(**{**self.args,'authority':lambda b,p: p == 'create'})
        self.assertEqual(sender({'action':'create_start'}).status, 'unknown')
        self.assertEqual(sender({'action':'create_start'}).status, 'unknown')
        self.assertEqual(self.engine.calls, ['create','verify'])
        with closing(sqlite3.connect(self.path)) as db:
            self.assertEqual(db.execute('SELECT localState,containerId FROM docker_grant_binding').fetchone(), ('quarantined','d'*64))
            self.assertEqual(db.execute('SELECT state FROM docker_identity').fetchone()[0], 'unknown')
    def test_create_exception_is_unknown(self):
        def fail(identity): self.engine.calls.append('create'); raise RuntimeError('ambiguous')
        self.engine.create = fail
        sender = GuardianDockerSender(**self.args)
        self.assertEqual(sender({'action':'create_start'}).status, 'unknown')
        self.assertEqual(self.engine.calls, ['create'])
        with closing(sqlite3.connect(self.path)) as db:
            self.assertEqual(db.execute('SELECT localState FROM docker_grant_binding').fetchone()[0], 'quarantined')

if __name__ == '__main__': unittest.main()
