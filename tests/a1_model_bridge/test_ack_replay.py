"""Portable ACK guard unit tests with explicit readback fault-injection fixtures.

Real durable journal/ledger/signature integration remains in test_stage2_bridge.
"""
import copy,pathlib,sys,threading,unittest
ROOT=pathlib.Path(__file__).resolve().parents[2]
WORKER=ROOT/'services'/'biomni-worker'
sys.path.insert(0,str(WORKER))
from a1_guardian_model_bridge import GuardianModelBridge
from a1_guardian_model_evidence import sha,digest

class AckReplayTests(unittest.TestCase):
    def setUp(self):
        self.request='1'*64;self.operation='2'*64;self.nonce='3'*64;self.session='4'*64;self.proof='5'*64
        self.body=b'synthetic-received-response';self.identity=dict(requestId=self.request,operationId=self.operation,sequence=1)
        receipt=sha(b'a1-model-delivery-v1\0'+digest(self.identity).encode()+bytes.fromhex(self.nonce)+self.body)
        self.params=dict(requestId=self.request,operationId=self.operation,sequence=1,responseSha256=sha(self.body),deliveryNonce=self.nonce,receiptDigest=receipt)
        self.state=dict(identity=self.identity,events={
            'delivery_offer':dict(payload=dict(controllerSessionId=self.session,deliveryNonce=self.nonce,responseSha256=sha(self.body))),
            'delivery_received':dict(payload=dict(receiptDigest=receipt)),
            'completed':dict(payload=dict(previousCompletedProofId=self.proof,precedingDeliveryProofId=self.proof,precedingSettledProjectionDigest='6'*64))})
        owner=self
        class JournalReadbackFixture:
            def read(self,request):
                if request!=owner.request:raise RuntimeError('allocation_missing')
                return copy.deepcopy(owner.state)
            def quarantine(self,request,reason):pass
            def append(self,*args):raise AssertionError('ACK replay must not append offer or receipt')
        class LedgerReadbackFixture:
            def read(self,identity):return {'presence':'present','call':{'status':'settled'}},owner.body
        self.bridge=object.__new__(GuardianModelBridge)
        self.bridge._controller_session_id=self.session;self.bridge._serial=threading.RLock()
        self.bridge.journal=JournalReadbackFixture();self.bridge.witness=LedgerReadbackFixture()
        # No node, signer, broker, sender or provider fields exist on this targeted fixture.
        self.expected=dict(status='delivery_committed',identityDigest=digest(self.identity),proofId=self.proof)
    def ack(self,params=None):return self.bridge.acknowledge(self.params if params is None else params,controller_session_id=self.session)
    def test_exact_replay_returns_original_proof_without_new_effects(self):
        for _ in range(3):self.assertEqual(self.ack(),self.expected)
        self.assertEqual(len(self.state['events']),3)
    def test_each_conflicting_field_and_type_rejected(self):
        for field in self.params:
            for value in ([True,1.0,'1',2,None] if field=='sequence' else ['0'*64,True,[],None]):
                with self.subTest(field=field,value=value):
                    altered=dict(self.params);altered[field]=value
                    with self.assertRaises((ValueError,RuntimeError,TypeError)):self.ack(altered)
                    self.assertEqual(self.ack(),self.expected)
    def test_persisted_receipt_missing_conflicting_or_malformed_rejected(self):
        original=copy.deepcopy(self.state)
        for payload in (None,{},dict(receiptDigest='0'*64),dict(receiptDigest=True),dict(receiptDigest=self.params['receiptDigest'],extra=1)):
            with self.subTest(payload=payload):
                self.state=copy.deepcopy(original)
                if payload is None:del self.state['events']['delivery_received']
                else:self.state['events']['delivery_received']['payload']=payload
                with self.assertRaises(RuntimeError):self.ack()
        self.state=original;self.assertEqual(self.ack(),self.expected)

if __name__=='__main__':unittest.main()
