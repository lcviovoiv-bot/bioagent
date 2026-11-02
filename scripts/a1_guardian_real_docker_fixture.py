"""Operator-only offline Docker Desktop experiment; not production A1.

The parent imposes a 90 second ceiling. If Docker times out during create, its
outcome is unknown and no guessed-name or broad cleanup is attempted. The
fixture authority is synthetic and grants no real execution authorization.
"""
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import uuid
from contextlib import closing

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
from a1_docker_grant_binding import DockerGrantBinding
from a1_docker_identity import DockerIdentityStore
from a1_effect_guardian import EffectGuardian, GuardianBinding
from a1_guardian_docker_engine import FixtureDockerEngine, DIGEST
from a1_guardian_docker_sender import GuardianDockerSender
from a1_guardian_sender_router import GuardianSenderRouter
from a1_guardian_service import BoundGuardianDispatcher


class RecordingFixtureEngine(FixtureDockerEngine):
    def create(self, identity):
        cid = super().create(identity)
        event = {'event':'created','containerId':cid,'name':identity.name,
                 'labels':{'a1.fixture.owner':identity.owner,'a1.fixture.image':DIGEST}}
        evidence = Path(r'D:\BioGenius-A1') / ('guardian-docker-created-' + uuid.uuid4().hex + '.json')
        with evidence.open('x', encoding='utf-8') as output:
            json.dump(event,output,sort_keys=True); output.flush(); os.fsync(output.fileno())
        print(json.dumps({'event':'created_evidence','path':str(evidence)}), flush=True)
        return cid


def child():
    engine = None; identity = None; result = {'fixture': 'offline-only', 'status': 'unknown'}
    try:
        engine = RecordingFixtureEngine()
        with tempfile.TemporaryDirectory(prefix='a1-guardian-fixture-') as tmp:
            path = Path(tmp) / 'fixture.db'; run = str(uuid.uuid4()); key = run + ':1'
            with closing(sqlite3.connect(path)) as db, db:
                db.execute('CREATE TABLE rpc_run(idempotency_key TEXT PRIMARY KEY,request_digest TEXT,status TEXT)')
                db.execute('INSERT INTO rpc_run VALUES(?,?,?)', (key, 'a'*64, 'running'))
            ids = DockerIdentityStore(path); ids.provision(); identity, nonce = ids.prepare_for_existing_run(key, 'a'*64, DIGEST)
            grants = DockerGrantBinding(path); grants.provision()
            raw = json.dumps({'runId':run,'revisionId':'1','userId':'fixture','projectId':'fixture','imageDigest':DIGEST}, separators=(',',':'))
            digest = hashlib.sha256(b'bioagent-approved-content-v1\n' + raw.encode()).hexdigest()
            claim = {'runId':run,'revisionId':'1','userId':'fixture','projectId':'fixture','approvedContentDigest':digest,'manifestJson':raw,'state':'claimed','executionId':'fixture','instance':'fixture','startNonce':'fixture','epoch':1,'leaseUntil':1,'cancelPending':0,'terminalReason':None,'dispatchId':hashlib.sha256(uuid.uuid4().bytes).hexdigest()}
            binding = GuardianBinding(run,'1','fixture','fixture',digest,claim['dispatchId'],'fixture','fixture','fixture',1,engine.daemon_id,DIGEST,identity.owner)
            intent = {'event':'create_intent','runKey':key,'daemonId':engine.daemon_id,
                      'endpoint':'npipe:////./pipe/dockerDesktopLinuxEngine','image':DIGEST,
                      'name':identity.name,'owner':identity.owner,'dispatchId':binding.dispatch_id}
            evidence = Path(r'D:\BioGenius-A1') / ('guardian-docker-intent-' + uuid.uuid4().hex + '.json')
            with evidence.open('x', encoding='utf-8') as output:
                json.dump(intent,output,sort_keys=True); output.flush(); os.fsync(output.fileno())
            print(json.dumps({'event':'intent_persisted','path':str(evidence)}),flush=True)
            sender = GuardianDockerSender(binding=binding, claim=claim, grant_store=grants, identity_store=ids, identity=identity, dispatch_nonce=nonce, engine=engine, authority=lambda _binding, _phase: True)
            router = GuardianSenderRouter(binding, docker_sender=sender)
            guardian = EffectGuardian(str(Path(tmp)/'guardian.db'), handler=router, bootstrap_authorizer=lambda _binding, _evidence: True)
            guardian.register(binding, None)
            dispatcher = BoundGuardianDispatcher(guardian, binding, request_validator=router.validate_request)
            result['dispatch'] = dispatcher('execute', {'operationId':binding.dispatch_id, 'payload':{'kind':'docker','request':{'action':'create_start'}}})
            result['status'] = 'completed' if result['dispatch'].get('status') == 'completed' else 'unknown'
    except Exception as exc:
        result['error'] = type(exc).__name__
    finally:
        if engine is not None:
            if identity is not None and engine.created_id is not None:
                result['containerId'] = engine.created_id
                result['name'] = identity.name
                result['labels'] = {'a1.fixture.owner':identity.owner, 'a1.fixture.image':DIGEST}
                try:
                    engine.remove_owned(identity, engine.created_id)
                    result['cleanup'] = 'removed'
                except Exception:
                    result['cleanup'] = 'unknown'
            else:
                result['cleanup'] = 'unknown'
            engine.close()
    print(json.dumps(result, sort_keys=True))
    return 0 if result['status'] == 'completed' and result.get('cleanup') == 'removed' else 1


def main():
    if sys.argv[1:] == ['--fixture-child']:
        return child()
    if sys.argv[1:]:
        raise SystemExit('no arguments supported')
    try:
        proc = subprocess.run([sys.executable, str(Path(__file__).resolve()), '--fixture-child'], timeout=90, check=False)
        return proc.returncode
    except subprocess.TimeoutExpired:
        print(json.dumps({'fixture':'offline-only','status':'unknown','cleanup':'unknown','error':'outer_timeout'}))
        return 1

if __name__ == '__main__':
    raise SystemExit(main())



