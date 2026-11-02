"""Separate model bridge prepare cap; no provider calls or production custody."""
import dataclasses,json,os,sys,unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
import model_broker as broker
from ledgered_model_broker import LedgeredModelBroker
import test_model_prepared_wire as fixtures
class ModelBridgePreparedLimitTests(unittest.TestCase):
    setUp = fixtures.PreparedWireTests.setUp
    def test_bridge_large_response_is_ledger_fact_not_legacy_ipc(self):
        config=dataclasses.replace(self.broker.config,max_response_bytes=1048576)
        with patch.dict(os.environ,{},clear=True):
            b=broker.ModelBroker(config,lambda *_:self.fail('prepare must never send'))
        bridge=LedgeredModelBroker(self.db,b,self.approval,self.bridge.prompt_validator)
        with self.assertRaises(broker.BrokerError):bridge.prepare_for_run(self.body)
        prepared=bridge.prepare_for_model_bridge(self.body)
        self.assertEqual(self.validated[-1],prepared.request.provider_bytes)
        bridge.reserve_prepared('larger',self.cap,prepared)
        value=json.loads(fixtures.response());value['choices'][0]['message']['content']='x'*25000
        raw=json.dumps(value).encode();self.assertGreater(len(raw),24000)
        settled=bridge.finalize_prepared('larger',self.cap,prepared,raw)
        self.assertEqual(settled.status,'settled');self.assertEqual(settled.cached_response,raw)
        self.assertEqual(self.sent,[])
    def test_bridge_response_limit_and_request_limit_remain_bounded(self):
        for cfg in (dataclasses.replace(self.broker.config,max_response_bytes=1048577),dataclasses.replace(self.broker.config,max_request_bytes=24001)):
            with patch.dict(os.environ,{},clear=True):b=broker.ModelBroker(cfg,lambda *_:self.fail('must not send'))
            with self.assertRaises(broker.BrokerError):b.prepare_for_model_bridge(self.body)
    def test_bridge_retains_prompt_validator_and_profile_instance_stamp(self):
        b=LedgeredModelBroker(self.db,self.broker,self.approval,None)
        with self.assertRaises(broker.BrokerError):b.prepare_for_model_bridge(self.body)
        p=self.bridge.prepare_for_model_bridge(self.body)
        tampered=dataclasses.replace(p,prompt_ceiling=dataclasses.replace(p.prompt_ceiling,tokens=1))
        with self.assertRaises(broker.BrokerError):self.bridge.validate_prepared(tampered)

if __name__ == '__main__': unittest.main()
