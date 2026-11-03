import sys,unittest
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
import a1_guardian_host as host

class FakeServer:
    instances=[]
    def __init__(self,path,uid,dispatcher):self.path=path;self.uid=uid;self.dispatcher=dispatcher;self.closed=False;self.instances.append(self)
    def close(self):self.closed=True

class HostTests(unittest.TestCase):
    def test_roles_are_separated_and_worker_cannot_stop(self):
        FakeServer.instances=[]
        class Dispatcher:
            def __init__(self,*_,**__):pass
            def __call__(self,method,params):return {'method':method}
        with patch.object(host,'GuardianServer',FakeServer),patch.object(host,'BoundGuardianDispatcher',Dispatcher):
            value=host.GuardianHost(guardian=object(),binding=object(),data_path='/data',worker_uid=1001,control_path='/control',control_uid=1002)
        data,control=FakeServer.instances
        self.assertEqual(data.dispatcher('execute',{})['method'],'execute')
        with self.assertRaises(ValueError):data.dispatcher('stop',{})
        with self.assertRaises(ValueError):data.dispatcher('recover_result',{})
        self.assertEqual(control.dispatcher('recover_result',{})['method'],'recover_result')
        self.assertEqual(control.dispatcher('stop',{})['method'],'stop')
        with self.assertRaises(ValueError):control.dispatcher('execute',{})
        value.close();self.assertTrue(data.closed and control.closed)
    def test_identical_roles_rejected_before_listen(self):
        with self.assertRaises(ValueError):host.GuardianHost(guardian=None,binding=None,data_path='/x',worker_uid=1,control_path='/y',control_uid=1)
        with self.assertRaises(ValueError):host.GuardianHost(guardian=None,binding=None,data_path='/x',worker_uid=1,control_path='/x',control_uid=2)

if __name__=='__main__':unittest.main()

