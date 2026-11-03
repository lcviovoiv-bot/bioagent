"""Real prepare/ledger/journal/crypto flow; provider and Node HTTP are recorded fixtures."""
import base64,json,os,pathlib,secrets,sys,tempfile,time,unittest
ROOT=pathlib.Path(__file__).resolve().parents[2]
WORKER=ROOT/'services'/'biomni-worker'
sys.path[:0]=[str(WORKER),str(pathlib.Path(__file__).resolve().parent)]
from test_primitives import fixture
from model_ledger import ModelLedger,Approval,RateCard,PromptTokenCeiling
from model_broker import ModelBroker,BrokerConfig
from ledgered_model_broker import LedgeredModelBroker
from a1_guardian_model_journal import Journal
from a1_guardian_model_bridge import GuardianModelBridge
from a1_guardian_model_evidence import WitnessEvidenceService,verify_token,digest,sha
from a1_model_registration import binding_digest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization

class RecordedNodeFixture:
    def __init__(self,key):self.key=key;self.admissions=[];self.reports=[]
    def model_admit(self,identity,proof):
        envelope=verify_token(proof['token'],self.key);assert envelope['kind']=='allocation';assert envelope['identity']==identity
        self.admissions.append(envelope);now=int(time.time()*1000)
        return dict(schema=1,action='admit',identityDigest=digest(identity),sequence=identity['sequence'],requestId=identity['requestId'],operationId=identity['operationId'],serverNowMs=now,deadlineMs=now+2000)
    def model_report(self,identity,variant,proof):
        envelope=verify_token(proof['token'],self.key);assert envelope['kind']==variant;assert envelope['identity']==identity
        self.reports.append(envelope)
        return dict(schema=1,action='observed',identityDigest=digest(identity),proofId=proof['proofId'],variant=variant,dispatchQuarantined=envelope['facts'].get('quarantine') is not None)

@unittest.skipUnless(os.name=='posix','real journal/key custody requires POSIX')
class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);os.chmod(self.tmp.name,0o700);root=pathlib.Path(self.tmp.name)
        ledger=ModelLedger.create_guardian(root/'ledger.db');self.lease=ledger.acquire_broker_lease();self.addCleanup(self.lease.close)
        _,base=fixture();binding=base['identity']['binding'];binding['runId']='run-bridge';h='a'*64
        config=BrokerConfig('synthetic-test-only-provider-key-not-a-credential','f'*64,'deepseek-chat',frozenset({'deepseek-chat'}),max_request_bytes=24000,max_response_bytes=1048576,max_completion_tokens=100)
        provider=ModelBroker(config,transport=lambda *args:(_ for _ in ()).throw(AssertionError('legacy provider path forbidden')))
        approval=Approval(binding['runId'],'1',h,'deepseek-chat','rate1',1000,10,100,100,'test-validator',h)
        rate=RateCard('deepseek-chat','rate1',1000000,1000000);self.cap=ledger.issue_control_approval(approval,rate)
        registration=ledger.register_guardian(approval,rate,binding,h,provider.provider_profile_digest)
        self.broker=LedgeredModelBroker(ledger,provider,approval,lambda raw:PromptTokenCeiling(4,'test-validator',sha(raw)))
        deployment=base['identity']['deploymentPin'];deployment['ledgerInstanceId']=registration['ledgerInstanceId'];deployment['providerProfileDigest']=provider.provider_profile_digest
        self.authority=dict(binding=binding,bindingDigest=binding_digest(binding),registrationDigest=registration['registrationDigest'],policyPin=base['identity']['policyPin'],deploymentPin=deployment)
        self.key=Ed25519PrivateKey.generate();path=root/'key.pem';path.write_bytes(self.key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()));os.chmod(path,0o600)
        spki=self.key.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)
        evidence=WitnessEvidenceService(key_path=path,deployment_id='deployment',signer_id='test-only',kid='key',expected_spki_sha256=sha(spki))
        self.node=RecordedNodeFixture(self.key.public_key());self.journal=Journal(root/'journal.db',h,create=True);self.sent=0;self.content='answer'
        owner=self
        class RecordedProviderFixture:
            def send_prepared_once(self,prepared,identity,**permit):
                assert time.monotonic()<permit['deadline'];assert sha(prepared.provider_bytes)==identity['providerBodySha256']
                owner.sent+=1
                return json.dumps(dict(id='fixture',object='chat.completion',created=1,model='deepseek-chat',choices=[dict(index=0,message=dict(role='assistant',content=owner.content),finish_reason='stop')],usage=dict(prompt_tokens=2,completion_tokens=3,total_tokens=5))).encode()
            def deny(self):pass
        self.bridge=GuardianModelBridge(broker=self.broker,journal=self.journal,node=self.node,evidence=evidence,sender_factory=RecordedProviderFixture,fresh_authority=lambda:dict(self.authority,monotonicDeadline=time.monotonic()+2),controller_session_id='f'*64)
        self.body=json.dumps(dict(model='deepseek-chat',messages=[dict(role='user',content='hello')],max_tokens=8,stream=False)).encode()
    def invoke(self,invocation=None):return self.bridge.invoke(self.body,self.cap,client_invocation_id=invocation or secrets.token_hex(32))
    def ack_params(self,offer):
        raw=base64.b64decode(offer['bodyBase64'])
        params={key:offer[key] for key in ('requestId','operationId','sequence','responseSha256','deliveryNonce')}
        params['receiptDigest']=sha(b'a1-model-delivery-v1\0'+offer['identityDigest'].encode()+bytes.fromhex(offer['deliveryNonce'])+raw)
        return params
    def ack(self,offer):
        return self.bridge.acknowledge(self.ack_params(offer),controller_session_id='f'*64)
    def test_completed_ack_rejects_every_conflicting_field_and_exact_type(self):
        offer=self.invoke();params=self.ack_params(offer);ack=self.ack(offer)
        report_count=len(self.node.reports)
        for field in params:
            replacements=([True,1.0,'1',2,None] if field=='sequence' else ['0'*64,True,1,[],None])
            for replacement in replacements:
                with self.subTest(field=field,value=replacement):
                    altered=dict(params);altered[field]=replacement
                    with self.assertRaises((ValueError,RuntimeError,TypeError)):
                        self.bridge.acknowledge(altered,controller_session_id='f'*64)
                    self.assertEqual(self.ack(offer),ack)
        for session in (None,True,'0'*64):
            with self.assertRaises(RuntimeError):self.bridge.acknowledge(params,controller_session_id=session)
        self.assertEqual(self.sent,1);self.assertEqual(len(self.node.reports),report_count)
        state=self.journal.read(offer['requestId'])
        self.assertEqual(sum(kind=='delivery_offer' for kind in state['events']),1)
        self.assertEqual(sum(kind=='sending_consumed' for kind in state['events']),1)
    def test_actual_prepare_settle_receipt_next_sequence(self):
        invocation='d'*64;offer=self.invoke(invocation);self.assertEqual(self.sent,1);self.assertIsNone(self.node.reports[0]['facts']['delivery'])
        ack=self.ack(offer);self.assertEqual(ack['status'],'delivery_committed');self.assertIsNotNone(self.node.reports[-1]['facts']['delivery'])
        self.assertEqual(self.ack(offer),ack);self.assertEqual(self.sent,1)
        with self.assertRaises(RuntimeError):self.invoke(invocation)
        second=self.invoke();self.assertEqual(second['sequence'],2);self.assertEqual(self.sent,2)
        predecessor=self.node.admissions[-1]['facts'];self.assertEqual(predecessor['allocation']['previousCompletedProofId'],ack['proofId']);self.assertEqual(predecessor['precedingDeliveryProofId'],ack['proofId'])
    def test_oversize_first_settled_report_already_quarantined(self):
        self.content='x'*24500;result=self.invoke();self.assertEqual(result['status'],'settled_delivery_unavailable');self.assertEqual(self.sent,1)
        self.assertEqual(len(self.node.reports),1);report=self.node.reports[0];self.assertEqual(report['facts']['quarantine']['reason'],'delivery_oversize');self.assertEqual(report['facts']['ledger']['call']['status'],'settled');self.assertIsNone(report['facts']['delivery'])
        with self.assertRaises(RuntimeError):self.invoke()
    def test_lost_offer_late_ack_never_clears_quarantine(self):
        offer=self.invoke();self.bridge.delivery_failed(offer['requestId']);ack=self.ack(offer)
        self.assertEqual(ack['status'],'delivery_committed');self.assertEqual(self.node.reports[-1]['facts']['quarantine']['reason'],'delivery_lost');self.assertIsNotNone(self.node.reports[-1]['facts']['delivery'])
        with self.assertRaises(RuntimeError):self.invoke()
        self.assertEqual(self.sent,1)

if __name__=='__main__':unittest.main()
