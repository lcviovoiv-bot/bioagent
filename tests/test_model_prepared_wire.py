"""Real temporary ModelLedger plus fake provider; never calls a public endpoint."""
import dataclasses,hashlib,json,os,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
import model_broker as broker
import model_ledger as ledger
from ledgered_model_broker import LedgeredModelBroker

def response(model='deepseek-chat',usage=True):
    obj={'model':model,'choices':[{'message':{'role':'assistant','content':'fixture answer'}}]}
    if usage:obj['usage']={'prompt_tokens':2,'completion_tokens':1,'total_tokens':3}
    return json.dumps(obj).encode()

class PreparedWireTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        Path(self.temp.name).chmod(0o700)
        self.db=ledger.ModelLedger(Path(self.temp.name)/'ledger.db')
        self.approval=ledger.Approval('run','rev','a'*64,'deepseek-chat','fixture-rates',10000,10,100,16,'fixture-validator','b'*64)
        self.cap=self.db.issue_control_approval(self.approval,ledger.RateCard('deepseek-chat','fixture-rates',1000000,2000000))
        self.sent=[];self.validated=[]
        config=broker.BrokerConfig('fake-key-never-provider-123456','fake-client-token-never-provider-123456','deepseek-chat',frozenset({'deepseek-chat','deepseek-reasoner'}),thinking_disabled=True,max_request_bytes=24000,max_response_bytes=24000)
        with patch.dict(os.environ,{'BIOMNI_TEMPERATURE':'0.25'},clear=True):
            self.broker=broker.ModelBroker(config,lambda wire,*_:self.sent.append(wire) or response())
        def validator(wire):
            self.validated.append(wire)
            return ledger.PromptTokenCeiling(10,'fixture-validator',hashlib.sha256(wire).hexdigest())
        self.bridge=LedgeredModelBroker(self.db,self.broker,self.approval,validator)
        self.body=json.dumps({'model':'deepseek-chat','messages':[{'role':'user','content':'精确 bytes'}],'max_completion_tokens':8,'temperature':1.5}).encode()
    def test_prepare_once_pins_environment_and_exact_provider_bytes(self):
        prepared=self.bridge.prepare_for_run(self.body)
        obj=json.loads(prepared.request.provider_bytes)
        self.assertEqual(obj['thinking'],{'type':'disabled'});self.assertEqual(obj['temperature'],.25)
        self.assertEqual(obj['max_tokens'],8);self.assertNotIn('max_completion_tokens',obj)
        self.assertEqual(self.validated,[prepared.request.provider_bytes])
        self.assertNotEqual(prepared.request.input_body_sha256,prepared.request.provider_body_sha256)
        reserved=self.bridge.reserve_prepared('request',self.cap,prepared);self.assertTrue(reserved.is_new)
        with patch.dict(os.environ,{'BIOMNI_TEMPERATURE':'1.8'},clear=True),patch.object(broker,'_parse_request',side_effect=AssertionError('must not reparse')):
            output=self.broker.complete_prepared(prepared.request)
        self.assertEqual(self.sent,[prepared.request.provider_bytes])
        self.assertEqual(self.bridge.finalize_prepared('request',self.cap,prepared,output).status,'settled')
        receipt=self.db.usage_receipt('run','rev',self.cap,schema=2)
        self.assertEqual(receipt['calls'][0]['payloadSha256'],prepared.request.provider_body_sha256)
    def test_tampered_bytes_even_with_updated_digest_are_not_valid_preparation(self):
        prepared=self.broker.prepare(self.body)
        wire=prepared.provider_bytes+b' '
        changed=dataclasses.replace(prepared,provider_bytes=wire,provider_body_sha256=hashlib.sha256(wire).hexdigest())
        with self.assertRaises(broker.BrokerError):self.broker.complete_prepared(changed)
        self.assertEqual(self.sent,[])
    def test_preparation_belongs_to_single_broker_profile_instance(self):
        prepared=self.broker.prepare(self.body)
        with patch.dict(os.environ,{},clear=True):other=broker.ModelBroker(self.broker.config,lambda *_:self.fail('must not send'))
        with self.assertRaises(broker.BrokerError):other.complete_prepared(prepared)
        self.broker.config=dataclasses.replace(self.broker.config,thinking_disabled=False)
        with self.assertRaises(broker.BrokerError):self.broker.complete_prepared(prepared)
    def test_prompt_ceiling_cannot_be_changed_after_prepare(self):
        prepared=self.bridge.prepare_for_run(self.body)
        modified=dataclasses.replace(prepared,prompt_ceiling=dataclasses.replace(prepared.prompt_ceiling,tokens=1))
        with self.assertRaises(broker.BrokerError):self.bridge.reserve_prepared('request',self.cap,modified)
        self.assertEqual(self.db.usage_summary_controller('run','rev')['calls'],0)
    def test_different_allowlisted_response_model_is_unknown_not_settled(self):
        prepared=self.bridge.prepare_for_run(self.body);self.bridge.reserve_prepared('request',self.cap,prepared)
        with self.assertRaises(broker.BrokerError):self.bridge.finalize_prepared('request',self.cap,prepared,response('deepseek-reasoner'))
        summary=self.db.usage_summary_controller('run','rev')
        self.assertGreater(summary['reservedCostMicrofen'],0);self.assertEqual(summary['committedCostMicrofen'],0)
    def test_missing_usage_keeps_reservation_unknown(self):
        prepared=self.bridge.prepare_for_run(self.body);self.bridge.reserve_prepared('request',self.cap,prepared)
        with self.assertRaises(broker.BrokerError):self.bridge.finalize_prepared('request',self.cap,prepared,response(usage=False))
        self.assertEqual(self.db.usage_receipt('run','rev',self.cap)['calls'][0]['status'],'unknown')
    def test_exact_repeated_reserve_does_not_reauthorize_send(self):
        prepared=self.bridge.prepare_for_run(self.body)
        self.assertTrue(self.bridge.reserve_prepared('request',self.cap,prepared).is_new)
        self.assertFalse(self.bridge.reserve_prepared('request',self.cap,prepared).is_new)
        self.assertEqual(self.sent,[])
    def test_duplicate_alias_boolean_and_extra_routing_rejected(self):
        for body in (self.body[:-1]+b',"model":"deepseek-chat"}',self.body.replace(b'8',b'true'),self.body[:-1]+b',"url":"https://invalid.example"}'):
            with self.subTest(body=body),self.assertRaises(broker.BrokerError):self.broker.prepare(body)
        self.assertEqual(self.sent,[])
    def test_oversized_prepared_configuration_refused_before_provider(self):
        with patch.dict(os.environ,{},clear=True):
            oversized=broker.ModelBroker(dataclasses.replace(self.broker.config,max_response_bytes=1048576),lambda *_:self.fail('must not send'))
        with self.assertRaisesRegex(broker.BrokerError,'broker_prepared_limits_invalid'):oversized.prepare(self.body)

if __name__=='__main__':unittest.main()
