"""Strict exec/started authority wire validation, no network/provider calls."""
import sys
from pathlib import Path
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_node_grant_client import GuardianNodeClient,NodeGrantError
from a1_guardian_effect_fence import build_exec_payload


class ExecClientTests(unittest.TestCase):
    def setUp(self):
        self.client=GuardianNodeClient.__new__(GuardianNodeClient)
        self.envelope={'dispatchId':'d'*64,'ticket':'BAEG2.test','requestDigest':'e'*64,
                       'holder':{'executionId':'exec','instance':'instance','startNonce':'nonce','epoch':1}}
        payload=build_exec_payload('python','x=1',250)
        self.command={'guardianGeneration':'a'*64,'storageGeneration':'b'*64,'operationId':'f'*64,'phase':'docker_exec',
                      'slot':'tool:1','sequence':1,'containerId':'c'*64,'daemonId':'daemon-uuid',
                      **{k:payload[k] for k in ('language','maxRuntimeMs','sourceSha256','payloadDigest')}}
        self.calls=[]
    def transport(self,operation,dispatch,body):
        self.calls.append((operation,body))
        if operation=='exec-admit':return {**self.command,'schema':1,'action':'admit','dispatchId':dispatch,'serverNowMs':1000,'deadlineMs':2000}
        if operation=='exec-report':return {'schema':1,'action':'recorded','dispatchId':dispatch,'operationId':body['operationId'],
                                           'slot':body['slot'],'sequence':body['sequence'],'observation':body['observation']}
        return {'schema':1,'action':'recorded','dispatchId':dispatch,'operationId':body['operationId'],
                'observation':body['observation'],'containerId':body['containerId']}
    def test_admit_and_report_have_exact_holder_source_and_response_binding(self):
        self.client._call=self.transport
        self.client.exec_admit(self.envelope['dispatchId'],self.envelope,self.command)
        self.client.exec_report(self.envelope['dispatchId'],self.envelope,self.command,'finished','1'*64)
        self.assertEqual(self.calls[0][1]['epoch'],1)
        self.assertNotIn('sourceBase64',self.calls[0][1]);self.assertEqual(self.calls[1][1]['responseDigest'],'1'*64)
    def test_changed_source_digest_is_rejected_before_http(self):
        self.client._call=self.transport
        with self.assertRaises(NodeGrantError):self.client.exec_admit(self.envelope['dispatchId'],self.envelope,{**self.command,'sourceSha256':'0'*64})
        self.assertEqual(self.calls,[])
    def test_reply_extra_or_changed_sequence_rejected(self):
        for mutation in ({'sequence':True},{'slot':'tool:2'},{'bearer':'do-not-accept'}):
            self.client._call=lambda *args:{**self.transport(*args),**mutation}
            with self.assertRaises(NodeGrantError):self.client.exec_admit(self.envelope['dispatchId'],self.envelope,self.command)
    def test_started_report_supported_without_claiming_cleanup(self):
        self.client._call=self.transport
        command={k:v for k,v in self.command.items() if k in {'guardianGeneration','storageGeneration','operationId','payloadDigest','containerId','daemonId'}}
        self.client.fence_report(self.envelope['dispatchId'],self.envelope,{**command,'phase':'docker_start','observation':'started'})
        self.assertEqual(self.calls[0][0],'fence-report')
    def test_unknown_must_not_carry_response_receipt(self):
        self.client._call=self.transport
        with self.assertRaises(NodeGrantError):self.client.exec_report(self.envelope['dispatchId'],self.envelope,self.command,'unknown','1'*64)
        self.client.exec_report(self.envelope['dispatchId'],self.envelope,self.command,'unknown',None)
        self.assertIsNone(self.calls[-1][1]['responseDigest'])


if __name__=='__main__':unittest.main()
