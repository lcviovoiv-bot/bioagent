import base64, hashlib, json, tempfile, unittest
from pathlib import Path
import test_a1_guardian_docker_sender as docker_fixture
from a1_effect_guardian import EffectGuardian
from a1_guardian_service import BoundGuardianDispatcher
from a1_guardian_sender_router import GuardianSenderRouter
from a1_guardian_docker_sender import GuardianDockerSender
from a1_guardian_model_sender import GuardianModelSender
from ledgered_model_broker import LedgeredModelBroker
from model_broker import BrokerConfig, ModelBroker
from model_ledger import Approval, ModelLedger, PromptTokenCeiling, RateCard

class CombinedSenderTest(unittest.TestCase):
    def test_real_adapters_and_synthetic_effects(self):
        f=docker_fixture.SenderTests('test_guardian_exact_request_and_no_replay'); f.setUp(); self.addCleanup(f.doCleanups)
        docker=GuardianDockerSender(**f.args)
        approval=Approval(f.run,'1','f'*64,'deepseek-chat','v1',100000,5,100,100,'synthetic',f.binding.approved_content_digest)
        ledger=ModelLedger(Path(f.tmp.name)/'model.db')
        capability=ledger.register_approval(approval,RateCard('deepseek-chat','v1',100,100))
        response=json.dumps({'model':'deepseek-chat','choices':[{'message':{'role':'assistant','content':'synthetic'}}], 'usage':{'prompt_tokens':2,'completion_tokens':1,'total_tokens':3}}).encode()
        calls=[]
        def transport(*args): calls.append('send'); return response
        broker=ModelBroker(BrokerConfig('x'*20,'y'*32,'deepseek-chat',frozenset({'deepseek-chat'}), max_response_bytes=47000),transport)
        ledgered=LedgeredModelBroker(ledger,broker,approval,lambda body:PromptTokenCeiling(10,'synthetic',hashlib.sha256(body).hexdigest()))
        model=GuardianModelSender(f.binding,ledgered,capability,live_authorizer=lambda *_:True)
        router=GuardianSenderRouter(f.binding,docker_sender=docker,model_sender=model)
        core=EffectGuardian(str(Path(f.tmp.name)/'guard'),handler=router,bootstrap_authorizer=lambda *_:True)
        core.register(f.binding,None)
        dispatch=BoundGuardianDispatcher(core,f.binding,request_validator=router.validate_request)
        d={'operationId':f.binding.dispatch_id,'payload':{'kind':'docker','request':{'action':'create_start'}}}
        self.assertEqual(dispatch('execute',d)['status'],'completed')
        body=json.dumps({'model':'deepseek-chat','messages':[{'role':'user','content':'hello'}],'max_tokens':4}).encode()
        m={'operationId':'model-op','payload':{'kind':'model','request':{'requestId':'model-op','bodyBase64':base64.b64encode(body).decode()}}}
        result=dispatch('execute',m)
        self.assertEqual(base64.b64decode(result['result']['bodyBase64']),response)
        self.assertEqual(dispatch('execute',m)['status'],'duplicate')
        self.assertEqual(f.engine.calls,['create','verify','start']);self.assertEqual(calls,['send'])
        self.assertEqual(dispatch('stop',{})['drained'],'unknown')
        m['operationId']='other';m['payload']['request']['requestId']='other'
        self.assertEqual(dispatch('execute',m)['status'],'denied')
        self.assertEqual(calls,['send'])

if __name__=='__main__':unittest.main()



