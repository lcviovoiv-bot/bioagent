import sys,tempfile,unittest,json
from unittest.mock import patch
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_effect_guardian import EffectGuardian,GuardianBinding,GuardianEffectResult
from a1_guardian_service import BoundGuardianDispatcher

class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.binding=GuardianBinding('run','rev','user','project','a'*64,'b'*64,'exec','instance','nonce',1,'c'*64,'sha256:'+'d'*64,'e'*64)
        self.effects=[]
        def handler(value):self.effects.append(value);return GuardianEffectResult('confirmed',{'synthetic':True})
        self.guardian=EffectGuardian(str(Path(self.tmp.name)/'db'),handler=handler,bootstrap_authorizer=lambda b,e:e=='test-only')
        self.guardian.register(self.binding,'test-only');self.service=BoundGuardianDispatcher(self.guardian,self.binding,request_validator=lambda *_:True)
    def test_one_bound_guardian_dispatch_and_irreversible_stop(self):
        result=self.service('execute',{'operationId':'op','payload':{'value':1}});self.assertEqual(result['status'],'completed');self.assertEqual(self.effects,[{'value':1}])
        self.assertEqual(self.service('execute',{'operationId':'op','payload':{'value':1}})['status'],'duplicate')
        self.assertEqual(self.service('stop',{})['status'],'deny_committed')
        self.assertEqual(self.service('execute',{'operationId':'later','payload':{}})['status'],'denied');self.assertEqual(len(self.effects),1)
        self.assertEqual(self.service('status',{})['drained'],'unknown')
    def test_missing_validator_denies_execute_without_calling_handler(self):
        service=BoundGuardianDispatcher(self.guardian,self.binding)
        with self.assertRaises(ValueError):service('execute',{'operationId':'one','payload':{}})
        self.assertEqual(self.effects,[])
    def test_control_recovery_requires_trusted_context_and_never_executes(self):
        context=object(); seen=[]
        core=EffectGuardian(str(Path(self.tmp.name)/'recovery'),handler=lambda _: GuardianEffectResult('confirmed',{'value':'ok'}),
            bootstrap_authorizer=lambda *_:True,store_results=True,
            result_authorizer=lambda b,op,digest,ctx: seen.append(ctx) or ctx is context)
        core.register(self.binding,None)
        core.execute(self.binding,'op',{'a':1})
        no_context=BoundGuardianDispatcher(core,self.binding)
        with self.assertRaises(ValueError):no_context('recover_result',{'operationId':'op','payload':{'a':1}})
        service=BoundGuardianDispatcher(core,self.binding,recovery_context_factory=lambda:context)
        self.assertEqual(service('recover_result',{'operationId':'op','payload':{'a':1}})['result'],{'value':'ok'})
        self.assertEqual(seen,[context])
        with self.assertRaises(ValueError):service('recover_result',{'operationId':'op','payload':{'a':2}})
        core.stop(self.binding)
        with self.assertRaises(PermissionError):service('recover_result',{'operationId':'op','payload':{'a':1}})
    def test_recovery_frame_boundary_fails_closed(self):
        service=BoundGuardianDispatcher(self.guardian,self.binding,recovery_context_factory=lambda:'controller')
        def value(size):
            result={'status':'completed','result':{'value':''}}
            overhead=len(json.dumps(result,ensure_ascii=True,separators=(',',':')).encode('ascii'))
            result['result']['value']='x'*(size-overhead)
            return result
        with patch.object(self.guardian,'recover_result',return_value=value(63000)):
            self.assertEqual(service('recover_result',{'operationId':'op','payload':{}})['status'],'completed')
        with patch.object(self.guardian,'recover_result',return_value=value(63001)):
            self.assertEqual(service('recover_result',{'operationId':'op','payload':{}}),{'status':'unavailable'})
    def test_worker_cannot_register_or_change_binding(self):
        for method,params in (('register',{}),('status',{'binding':{}}),('execute',{'operationId':'x','payload':{},'holder':'other'})):
            with self.assertRaises(ValueError):self.service(method,params)
        self.assertEqual(self.effects,[])

if __name__=='__main__':unittest.main()


