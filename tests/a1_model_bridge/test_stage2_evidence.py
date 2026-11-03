import base64,copy,json,os,pathlib,secrets,sys,tempfile,unittest
from types import SimpleNamespace
ROOT=pathlib.Path(__file__).resolve().parents[2]
WORKER=ROOT/'services'/'biomni-worker'
sys.path[:0]=[str(WORKER),str(pathlib.Path(__file__).resolve().parent)]
import test_witness_journal as ledger_fixtures
from a1_guardian_model_journal import Journal
from a1_guardian_model_evidence import WitnessEvidenceService,verify_token,sha,digest,canonical,validate
from a1_guardian_model_bridge import GuardianModelBridge
from model_ledger import PromptTokenCeiling,Usage
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization

@unittest.skipUnless(os.name=='posix','real POSIX key custody/journal required')
class Stage2EvidenceTests(unittest.TestCase):
    setUpLedger=ledger_fixtures.WitnessTests.setUp
    def setUp(self):
        self.setUpLedger()
        self.journal=Journal(pathlib.Path(self.tmp.name)/'journal.db','a'*64,create=True)
        self.key=Ed25519PrivateKey.generate();keypath=pathlib.Path(self.tmp.name)/'key.pem'
        keypath.write_bytes(self.key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()));os.chmod(keypath,0o600)
        spki=self.key.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)
        self.service=WitnessEvidenceService(key_path=keypath,deployment_id='deployment',signer_id='test-only',kid='test-key',expected_spki_sha256=sha(spki))
        template={k:v for k,v in self.identity.items() if k not in ('sequence','requestId','operationId')}
        self.state=self.journal.allocate(template,invocation_id='e'*64);self.identity=self.state['identity'];self.request=self.identity['requestId']
    def settle(self,response=b'actual-response'):
        i=self.identity;r=self.request
        self.journal.append(r,'reserve_attempted',{'admissionDigest':'a'*64})
        self.ledger.reserve(i['binding']['runId'],'1',r,self.cap,i['providerBodySha256'],PromptTokenCeiling(4,'test-validator',i['providerBodySha256']),8)
        self.journal.append(r,'reservation_returned',{})
        p,_=self.witness.read(i);self.journal.append(r,'reservation_observed',{'projectionDigest':digest(p)})
        self.journal.append(r,'sending_consumed',dict(identityDigest=digest(i),admissionDigest='a'*64,reservationProjectionDigest=digest(p)))
        self.journal.append(r,'finalize_attempted',{})
        self.ledger.finalize(i['binding']['runId'],'1',r,self.cap,i['providerBodySha256'],Usage(2,3),response)
        p,_=self.witness.read(i);self.journal.append(r,'settled_observed',{'projectionDigest':digest(p)})
        return response
    def test_allocation_real_readback_and_fake_source_rejected(self):
        proof=self.service.allocation_from_readback(self.journal,self.witness,self.request)
        envelope=verify_token(proof['token'],self.key.public_key());self.assertEqual(envelope['kind'],'allocation')
        with self.assertRaises(RuntimeError):self.service.allocation_from_readback(object(),self.witness,self.request)
        self.assertFalse(hasattr(self.service,'sign'))
        self.assertFalse(hasattr(self.service,'_emit_readback'))
    def test_settled_independent_late_receipt_retains_quarantine(self):
        response=self.settle();r=self.request;i=self.identity;nonce=secrets.token_hex(32)
        proof=self.service.settled_from_readback(self.journal,self.witness,r)
        first=verify_token(proof['token'],self.key.public_key());self.assertIsNone(first['facts']['delivery']);self.assertIsNone(first['facts']['quarantine'])
        self.journal.append(r,'delivery_offer',dict(deliveryNonce=nonce,responseSha256=sha(response),controllerSessionId='f'*64,offeredAtMs=1))
        self.journal.quarantine(r,'delivery_lost')
        receipt=sha(b'a1-model-delivery-v1\0'+digest(i).encode()+bytes.fromhex(nonce)+response)
        self.journal.append(r,'delivery_received',{'receiptDigest':receipt})
        late=self.service.settled_from_readback(self.journal,self.witness,r)
        envelope=verify_token(late['token'],self.key.public_key())
        self.assertEqual(envelope['facts']['delivery']['state'],'received_no_replay');self.assertEqual(envelope['facts']['quarantine']['reason'],'delivery_lost')
        self.assertNotEqual(late['proofId'],proof['proofId'])
        with self.assertRaises(RuntimeError):self.journal.append(r,'completed',{})
        template={k:v for k,v in i.items() if k not in ('sequence','requestId','operationId')}
        with self.assertRaises(RuntimeError):self.journal.allocate(template)
    def test_oversize_settled_proof_has_real_quarantine(self):
        self.settle(b'x'*24001);self.journal.quarantine(self.request,'delivery_oversize')
        proof=self.service.settled_from_readback(self.journal,self.witness,self.request)
        envelope=verify_token(proof['token'],self.key.public_key());self.assertEqual(envelope['facts']['ledger']['call']['responseBytes'],24001);self.assertEqual(envelope['facts']['quarantine']['reason'],'delivery_oversize')
        missing=copy.deepcopy(envelope);del missing['facts']['quarantine']
        with self.assertRaises(ValueError):validate('ModelEvidenceV1',missing)
        illegal=copy.deepcopy(envelope);illegal['facts']['quarantine']['reason']='unknown'
        with self.assertRaises(ValueError):validate('ModelEvidenceV1',illegal)
    def test_barrier_prevents_reserve_send_and_false_absence(self):
        self.journal.never_armed_barrier(self.request,'a'*64,'proven_absent')
        with self.assertRaises(RuntimeError):self.journal.append(self.request,'reserve_attempted',{})
        with self.assertRaises(RuntimeError):self.journal.append(self.request,'sending_consumed',{})
        with self.assertRaises(ValueError):self.journal.quarantine(self.request,'unknown')

    def test_real_fenced_absence_and_no_false_commit_unknown(self):
        self.journal.append(self.request,'reserve_attempted',{'admissionDigest':'a'*64})
        bridge=GuardianModelBridge(broker=SimpleNamespace(ledger=self.ledger),journal=self.journal,node=None,evidence=self.service,sender_factory=None,fresh_authority=None,controller_session_id='f'*64)
        proof=self.service.proven_absent_from_bridge(bridge,self.request)
        envelope=verify_token(proof['token'],self.key.public_key())
        self.assertEqual(envelope['kind'],'proven_absent');self.assertTrue(envelope['facts']['ledger']['approval']['sealed']);self.assertFalse(envelope['facts']['child']['wasArmed'])
        with self.assertRaises(RuntimeError):self.service.commit_unknown_from_bridge(bridge,self.request)

    def test_reserved_unknown_truth_and_no_absent_after_observation(self):
        self.journal.append(self.request,'reserve_attempted',{'admissionDigest':'a'*64})
        i=self.identity
        self.ledger.reserve(i['binding']['runId'],'1',self.request,self.cap,i['providerBodySha256'],PromptTokenCeiling(4,'test-validator',i['providerBodySha256']),8)
        self.journal.append(self.request,'reservation_returned',{})
        proof=self.service.reserved_unknown_from_readback(self.journal,self.witness,self.request)
        envelope=verify_token(proof['token'],self.key.public_key());self.assertEqual(envelope['facts']['ledger']['call']['status'],'reserved');self.assertEqual(envelope['facts']['ledger']['approval']['reservedCostMicrofen'],12)
        with self.assertRaises(RuntimeError):self.journal.never_armed_barrier(self.request,'a'*64,'proven_absent')

if __name__=='__main__':unittest.main()
