"""Protocol fixtures only: do not assert actual Node/Docker production acceptance."""
import sys
from pathlib import Path
import tempfile
import threading
import time
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_guardian_launcher import AuthorizedGuardianDispatcher
from a1_guardian_effect_fence import EffectFence


class NodeFixture:
    def effect_admit(self,dispatch,envelope,command):
        return {'schema':1,'action':'admit','dispatchId':dispatch,'slot':'container:0',
                'serverNowMs':1000,'deadlineMs':3000,**command}


class SenderFixture:
    def __init__(self): self.sent=[]
    def send(self,phase,cid,*,command,send_deadline):
        assert command['phase']=='docker_'+phase and send_deadline>time.monotonic()
        self.sent.append(phase)
        return {'containerId':cid or 'e'*64,'daemonId':'d'*64}


class LauncherFenceTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        d=AuthorizedGuardianDispatcher.__new__(AuthorizedGuardianDispatcher)
        d._authority_lock=threading.Lock()
        d._generation='a'*64; d._storage='b'*64
        p={k:k for k in ('runId','revisionId','executionId','instance','startNonce','requestDigest','approvedContentDigest')}
        p.update(revision=1,epoch=1,dispatchId='f'*64,guardianGeneration=d._generation,storageGeneration=d._storage,
                 executionCaps={'image':'repo@sha256:'+'1'*64,'resources':{'pids':1}})
        d._projection=p; d._envelope={'dispatchId':p['dispatchId']}; d._engine_config={'daemon_id':'d'*64,'owner_id':'2'*64}
        d._node=NodeFixture(); d._sender=SenderFixture(); d._deadline=time.monotonic()+20;d._wall_deadline=time.monotonic()+30
        d._fence=EffectFence(str(Path(self.temp.name)/'db'),d._generation,d._storage); d._fence.install(p)
        self.d=d

    def tearDown(self): self.temp.cleanup()

    def test_actual_wire_names_reach_two_local_phases(self):
        created=self.d._phase('create',None)
        self.assertEqual(created['command']['phase'],'docker_create')
        self.d._phase('start',created['receipt']['containerId'])
        self.assertEqual(self.d._sender.sent,['create','start'])
        with self.assertRaises(PermissionError): self.d._phase('create',None)
        self.assertEqual(self.d._sender.sent,['create','start'])

    def test_stop_after_online_admit_before_local_fence_sends_nothing(self):
        node=self.d._node
        original=node.effect_admit
        def stop_then_reply(*args):
            result=original(*args); self.d._fence.stop(); return result
        node.effect_admit=stop_then_reply
        with self.assertRaises(PermissionError): self.d._phase('create',None)
        self.assertEqual(self.d._sender.sent,[])

    def test_stop_during_blocked_sender_commits_without_waiting(self):
        entered=threading.Event(); release=threading.Event()
        original=self.d._sender.send
        def blocked(*args,**kwargs):
            entered.set(); release.wait(2); return original(*args,**kwargs)
        self.d._sender.send=blocked
        thread=threading.Thread(target=lambda:self.d._phase('create',None))
        thread.start(); self.assertTrue(entered.wait(1))
        began=time.monotonic(); response=self.d._fence.stop()
        self.assertLess(time.monotonic()-began,.5)
        self.assertEqual(response['status'],'deny_committed'); self.assertEqual(response['drained'],'unknown')
        release.set(); thread.join(2)
        self.assertEqual(self.d._sender.sent,['create'])
        with self.assertRaises(PermissionError): self.d._phase('start','e'*64)


if __name__=='__main__': unittest.main()
