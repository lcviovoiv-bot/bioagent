import tempfile
import unittest
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
from a1_effect_guardian import EffectGuardian, GuardianBinding, GuardianEffectResult
from a1_guardian_sender_router import GuardianSenderRouter
from a1_guardian_service import BoundGuardianDispatcher

class Sender:
    def __init__(self, op): self.op=op; self.calls=[]
    def validate_request(self, binding, operation_id, request):
        return operation_id == self.op and request == {'value':self.op}
    def __call__(self, request):
        self.calls.append(request)
        return GuardianEffectResult('confirmed', {'effect':self.op})

class RouterTest(unittest.TestCase):
    def test_routing_replay_and_stop(self):
        b=GuardianBinding('run','rev','user','project','a'*64,'b'*64,'exec','instance','nonce',1,'c'*64,'sha256:'+'d'*64,'e'*64)
        docker,model=Sender('docker-op'),Sender('model-op')
        router=GuardianSenderRouter(b,docker_sender=docker,model_sender=model)
        with tempfile.TemporaryDirectory() as directory:
            guardian=EffectGuardian(str(Path(directory)/'g.db'),handler=router,bootstrap_authorizer=lambda *_:True)
            guardian.register(b,None)
            dispatch=BoundGuardianDispatcher(guardian,b,request_validator=router.validate_request)
            request={'operationId':'docker-op','payload':{'kind':'docker','request':{'value':'docker-op'}}}
            self.assertEqual(dispatch('execute',request)['status'],'completed')
            self.assertEqual(dispatch('execute',request)['status'],'duplicate')
            with self.assertRaises(ValueError):
                dispatch('execute',{'operationId':'docker-op','payload':{'kind':'model','request':{'value':'docker-op'}}})
            with self.assertRaises(ValueError):
                dispatch('execute',{'operationId':'x','payload':{'kind':'shell','request':{}}})
            self.assertEqual(dispatch('stop',{})['drained'],'unknown')
            result=dispatch('execute',{'operationId':'model-op','payload':{'kind':'model','request':{'value':'model-op'}}})
            self.assertEqual(result['status'],'denied')
            self.assertEqual(len(docker.calls),1)
            self.assertEqual(model.calls,[])

if __name__ == '__main__': unittest.main()
