"""Exec-admission contract tests. Run after the reviewed implementation lands.

These are protocol/journal fixtures, never real provider or Docker acceptance.
The source bytes are deliberately independent of transport operation IDs.
"""
import base64
import hashlib
import json
from pathlib import Path
import sys
import unittest
import tempfile
import threading
import time
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_guardian_effect_fence import EffectFence,build_exec_payload,digest
from a1_guardian_launcher import AuthorizedGuardianDispatcher
from a1_guardian_restricted_engine import SenderLease


class NodeProtocolFixture:
    def __init__(self):self.commands=[];self.reports=[];self.action='admit';self.before_return=None
    def exec_admit(self,dispatch,envelope,command):
        self.commands.append(command)
        if self.before_return:self.before_return()
        return {**command,'schema':1,'action':self.action,'dispatchId':dispatch,'serverNowMs':1000,'deadlineMs':2000}
    def exec_report(self,dispatch,envelope,command,observation,response_digest):
        self.reports.append((observation,response_digest));return {}


class SenderProtocolFixture:
    def __init__(self):self.commands=[];self.fail=False;self.denied=False
    def execute(self,command,payload,send_deadline,execution_deadline):
        self.commands.append(command)
        if self.fail:raise OSError('lost_response')
        frame={'id':'observed-frame','ok':True,'text':'actual protocol fixture response'}
        return {'containerId':command['containerId'],'daemonId':command['daemonId'],'frame':frame,'responseDigest':digest(frame)}
    def control(self,action,*args):self.denied=action=='deny';return {}


class ExecFenceLifecycleTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.path=str(Path(self.temp.name)/'db')
        d=AuthorizedGuardianDispatcher.__new__(AuthorizedGuardianDispatcher)
        d._generation='a'*64;d._storage='b'*64;d._effect_lock=threading.Lock();d._authority_lock=threading.Lock()
        d._stop=threading.Event();d._state='running';d._container_id='c'*64
        d._deadline=time.monotonic()+10;d._wall_deadline=time.monotonic()+20
        d._engine_config={'daemon_id':'daemon-uuid'};d._envelope={'dispatchId':'d'*64}
        d._node=NodeProtocolFixture();d._sender=SenderProtocolFixture()
        p={k:k for k in ('runId','revisionId','executionId','instance','startNonce','requestDigest','approvedContentDigest')}
        p.update(revision=1,epoch=1,dispatchId='d'*64,guardianGeneration=d._generation,storageGeneration=d._storage,
                 executionCaps={'maxToolCalls':2,'resources':{'wall_seconds':30}},approvedPlanJson='{"timeSec":30}')
        d._projection=p;d._fence=EffectFence(self.path,d._generation,d._storage);d._fence.install(p)
        for phase in ('create','start'):
            command={'operationId':phase,'semanticSlot':'container:0','phase':phase,'phasePayloadDigest':'e'*64,
                     'guardianGeneration':d._generation,'storageGeneration':d._storage,'containerId':None if phase=='create' else d._container_id,'daemonId':'daemon-uuid'}
            d._fence.begin_send(command,{**p,**command},time.monotonic()+1)
            d._fence.finish(phase,{'containerId':d._container_id,'daemonId':'daemon-uuid','started':True,'payloadReady':True})
        self.d=d
    def tearDown(self):self.temp.cleanup()

    def test_successful_frames_use_monotonic_unique_slots_and_charge_quota(self):
        for expected in (1,2):
            result=self.d.execute_frame('python','x=1',250)
            self.assertEqual(result['callCount'],expected)
        self.assertEqual([c['slot'] for c in self.d._sender.commands],['tool:1','tool:2'])
        self.assertTrue(all(x[0]=='finished' for x in self.d._node.reports))
        with self.assertRaises(PermissionError):self.d.execute_frame('python','x=2',250)
        self.assertEqual(len(self.d._sender.commands),2)

    def test_reconcile_never_sends_or_advances_after_allocated_unknown(self):
        self.d._node.action='reconcile'
        with self.assertRaises(PermissionError):self.d.execute_frame('python','x=1',250)
        self.assertEqual(self.d._sender.commands,[]);self.assertTrue(self.d._stop.is_set())
        self.d._node.action='admit'
        with self.assertRaises(PermissionError):self.d.execute_frame('python','x=2',250)
        self.assertEqual(len(self.d._node.commands),1)

    def test_lost_sender_response_quarantines_entire_session(self):
        self.d._sender.fail=True
        with self.assertRaises(OSError):self.d.execute_frame('python','x=1',250)
        self.assertEqual(self.d._node.reports[-1],('unknown',None))
        self.assertTrue(self.d._sender.denied)
        with self.assertRaises(PermissionError):self.d.execute_frame('python','x=2',250)
        self.assertEqual(len(self.d._sender.commands),1)

    def test_stop_after_node_admit_before_sending_has_zero_frames(self):
        self.d._node.before_return=self.d._fence.stop
        with self.assertRaises(PermissionError):self.d.execute_frame('python','x=1',250)
        self.assertEqual(self.d._sender.commands,[])

    def test_allocated_crash_restart_cannot_reuse_old_slot(self):
        self.d._fence.allocate_exec(build_exec_payload('python','x=1',250),self.d._container_id,'daemon-uuid')
        reopened=EffectFence(self.path,'f'*64,'b'*64)
        with self.assertRaises(PermissionError):reopened.allocate_exec(build_exec_payload('python','x=2',250),self.d._container_id,'daemon-uuid')

    def test_tampering_with_allocated_source_digest_is_denied(self):
        command=self.d._fence.allocate_exec(build_exec_payload('python','x=1',250),self.d._container_id,'daemon-uuid')
        command['sourceSha256']='0'*64
        with self.assertRaises(PermissionError):self.d._fence.begin_send(command,{**self.d._projection,**command},time.monotonic()+1)


class SenderLeaseTests(unittest.TestCase):
    def projection(self):return {'guardianGeneration':'a'*64,'storageGeneration':'b'*64,'dispatchId':'d'*64,'executionId':'e','instance':'i','startNonce':'n','epoch':1,'runId':'run','revision':1,'revisionId':'rev','requestDigest':'f'*64}
    def test_renew_extends_initial_lease_but_never_resurrects_denial(self):
        p=self.projection()
        with patch('a1_guardian_restricted_engine.time.monotonic',return_value=10):
            lease=SenderLease(p,12,100)
            lease.command({**lease.identity,'action':'renew','sequence':1,'deadline':30})
            self.assertEqual(lease.deadline,30)
            lease.command({**lease.identity,'action':'deny','sequence':2,'deadline':None})
            with self.assertRaises(PermissionError):lease.command({**lease.identity,'action':'renew','sequence':3,'deadline':35})
    def test_stale_generation_or_duplicate_renew_sequence_denies(self):
        p=self.projection()
        with patch('a1_guardian_restricted_engine.time.monotonic',return_value=10):
            lease=SenderLease(p,20,100)
            with self.assertRaises(PermissionError):lease.command({**lease.identity,'storageGeneration':'f'*64,'action':'renew','sequence':1,'deadline':30})
            self.assertFalse(lease.check())
    def test_lease_renew_remains_independent_of_effect_lock(self):
        p=self.projection();effect=threading.Lock();effect.acquire()
        try:
            with patch('a1_guardian_restricted_engine.time.monotonic',return_value=10):
                lease=SenderLease(p,12,100);lease.command({**lease.identity,'action':'renew','sequence':1,'deadline':30})
                self.assertTrue(lease.check())
        finally:effect.release()

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))


class ExecPayloadContractTests(unittest.TestCase):
    def build(self,language,source,runtime):
        from a1_guardian_effect_fence import build_exec_payload
        return build_exec_payload(language,source,runtime)

    def test_exact_utf8_source_hash_and_canonical_ascii_digest(self):
        source="print('你好')\n"
        payload=self.build('python',source,250)
        expected={'language':'python','maxRuntimeMs':250,'sourceSha256':hashlib.sha256(source.encode('utf-8')).hexdigest()}
        self.assertEqual(payload['sourceBase64'],base64.b64encode(source.encode()).decode('ascii'))
        self.assertEqual(payload['sourceSha256'],expected['sourceSha256'])
        self.assertEqual(payload['payloadDigest'],hashlib.sha256(json.dumps(expected,sort_keys=True,separators=(',',':'),ensure_ascii=True).encode('ascii')).hexdigest())

    def test_source_is_not_stripped_or_newline_normalized(self):
        values=[self.build('python',source,250)['payloadDigest'] for source in ('x=1','x=1\n','x=1\r\n',' x=1')]
        self.assertEqual(len(set(values)),4)

    def test_language_and_runtime_are_part_of_digest(self):
        values=[self.build(language,'x=1',runtime)['payloadDigest'] for language,runtime in (('python',250),('bash',250),('python',251))]
        self.assertEqual(len(set(values)),3)

    def test_unsafe_runtime_language_and_oversize_source_refused(self):
        for language,source,runtime in (('shell','x',1),('python','x',True),('python','x',0),('python','x',1.5),('python','x'*32769,1),('python','\ud800',1)):
            with self.subTest(language=language,runtime=runtime):
                with self.assertRaises((ValueError,PermissionError)): self.build(language,source,runtime)


if __name__=='__main__': unittest.main()
