"""Bounded protocol tests. HTTP fixtures are not Node authority/claim evidence."""
import hashlib
import http.client
import json
import os
from pathlib import Path
import sys
import copy
import struct
import threading
import unittest
from email.message import Message
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
import a1_authorized_dispatch as dispatch
import a1_node_grant_client as client
import test_rpc

H='a'*64
HOLDER={'executionId':'execution','instance':'instance','startNonce':'nonce','epoch':1}
REQUEST={'runId':'4f519a5e-85fb-4ba0-9a7e-10fd2c33dc53','revision':1,'inputHash':H,'plan':{'planId':'plan','pipelineId':'biogenius-v1','params':{'execution':'a1','goal':'bounded test'}},'budget':{'cpuSeconds':30,'memoryMb':256,'maxToolCalls':1}}
def headers():
    h=Message()
    for k,v in {'X-Biogenius-Execution-Ticket':'BAEG2.synthetic.transport','X-Biogenius-Dispatch-Id':H,'X-Biogenius-Execution-Holder':json.dumps(HOLDER),'X-Biogenius-Request-Digest':dispatch.canonical_digest(REQUEST)}.items():h[k]=v
    return h

class AuthorizedClientBoundary(unittest.TestCase):
    def test_node_generated_number_vectors(self):
        data=json.loads((Path(__file__).resolve().parents[1]/'authorized-number-vectors.json').read_text(encoding='utf-8-sig'))
        vectors=data['vectors']
        self.assertEqual(data['expectedCount'],522)
        self.assertEqual(len(vectors),data['expectedCount'])
        self.assertEqual(set(data['required']),{'0.1','1e-7','1e-6','1e20','1e21','negative-zero','min','max','large-integer','rounding'})
        self.assertEqual({v['name'] for v in vectors if not v['name'].startswith('random-')},set(data['required']))
        for vector in vectors:
            with self.subTest(bits=vector['hex']):
                self.assertEqual(client._js_number(struct.unpack('>d',bytes.fromhex(vector['hex']))[0]),vector['expected'])

    def test_node_generated_projection_and_binding_mutations(self):
        vector=json.loads((Path(__file__).resolve().parents[1]/'authorized-projection-vector.json').read_text(encoding='utf-8-sig'))
        def validate(v):
            p=v['projection']
            return client.validate_projection(p,v['envelope'],v['request'],v['principal'],'f'*64,'b'*64)
        validate(vector)
        for record in vector['records']:
            self.assertEqual(hashlib.sha256(client._stable(record['value']).encode('utf-8')).hexdigest(),record['digest'])
        for key,value in [('schema',True),('guardianGeneration','c'*64),('storageGeneration','c'*64),('revisionId','other'),('userId','other')]:
            v=copy.deepcopy(vector);v['projection'][key]=value
            with self.subTest(field=key),self.assertRaises(client.NodeGrantError):validate(v)
        for key in ('plan','budget'):
            v=copy.deepcopy(vector);v['request'][key]['injected']=1
            with self.subTest(field=key),self.assertRaises(client.NodeGrantError):validate(v)
        v=copy.deepcopy(vector);v['principal']['deploymentId']='other'
        with self.assertRaises(client.NodeGrantError):validate(v)

    def test_transport_total_bound_and_no_accumulating_retry(self):
        entered=threading.Event();release=threading.Event()
        def stalled(*args):
            entered.set();release.wait(5);return {'late':'not authority'}
        with patch.object(client,'_post_json_io',stalled):
            try:
                with self.assertRaises(client.NodeGrantError):client._post_json('unused','unused','unused',{},0.05)
                self.assertTrue(entered.is_set())
                with self.assertRaises(client.NodeGrantError):client._post_json('unused','unused','unused',{},0.05)
            finally:
                release.set()
        self.assertTrue(client._TRANSPORT_SLOT.acquire(timeout=3))
        client._TRANSPORT_SLOT.release()

    def test_exact_envelope_and_digest_no_plan_pollution(self):
        before=json.dumps(REQUEST,sort_keys=True)
        result=dispatch.envelope_from_headers(headers(),REQUEST)
        self.assertEqual(result['holder'],HOLDER)
        self.assertEqual(json.dumps(REQUEST,sort_keys=True),before)
        for field in ['X-Biogenius-Execution-Ticket','X-Biogenius-Dispatch-Id','X-Biogenius-Execution-Holder','X-Biogenius-Request-Digest']:
            h=headers();h[field]=h[field]
            with self.assertRaises(dispatch.AuthorizedDispatchError):dispatch.envelope_from_headers(h,REQUEST)
        altered={**REQUEST,'revision':2}
        with self.assertRaises(dispatch.AuthorizedDispatchError):dispatch.envelope_from_headers(headers(),altered)

    def test_duplicate_json_nonfinite_and_holder_bool_rejected(self):
        for raw in [b'{"a":1,"a":2}',b'{"a":NaN}',b'{"a":Infinity}']:
            with self.assertRaises(dispatch.AuthorizedDispatchError):dispatch.parse_json(raw)
            with self.assertRaises(client.NodeGrantError):client.strict_json(raw)
        envelope=dispatch.envelope_from_headers(headers(),REQUEST)
        envelope['holder']['epoch']=True
        with self.assertRaises(client.NodeGrantError):client.holder_body(envelope)

    def test_node_transport_no_redirect_or_credential_replay(self):
        requests=[]
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                requests.append(self.path)
                self.rfile.read(int(self.headers['Content-Length']))
                self.send_response(307 if len(requests)==1 else 308)
                self.send_header('Location','/legacy-effect')
                self.send_header('Content-Length','0');self.end_headers()
            def log_message(self,*args):pass
        server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        try:
            for _ in range(2):
                with self.assertRaises(client.NodeGrantError):
                    # Exercise the real transport redirect boundary separately
                    # from the caller deadline / occupied-slot test below.
                    client._post_json_io(f'http://127.0.0.1:{server.server_port}','a'*43,f'/api/internal/a1/grants/{H}/status',{},2)
            self.assertEqual(requests,[f'/api/internal/a1/grants/{H}/status']*2)
        finally:server.shutdown();server.server_close();thread.join(3)

    def test_rpc_missing_gateway_refuses_without_legacy_executor(self):
        f=test_rpc.RpcContractTests(methodName='runTest');f.setUp()
        try:
            f.url=f.url.replace('/v1/approved-runs/execute','/v2/authorized-runs/execute')
            with patch.object(f.app,'execute',side_effect=AssertionError('legacy executor entered')) as legacy:
                connection=http.client.HTTPConnection('127.0.0.1',f.server.server_port,timeout=30)
                h={k:v for k,v in headers().items()}
                h.update({'Authorization':'Bearer '+f.config.token,'Content-Type':'application/json','Idempotency-Key':REQUEST['runId']+':1'})
                connection.request('POST','/v2/authorized-runs/execute',json.dumps(REQUEST),h)
                response=connection.getresponse();self.assertEqual(response.status,503);response.read();connection.close()
                legacy.assert_not_called();self.assertEqual(f.calls,0)
        finally:f.tearDown()

    def test_rpc_never_imports_node_credential_client(self):
        source=Path(test_rpc.rpc.__file__).read_text(encoding='utf-8-sig')
        self.assertNotIn('a1_node_grant_client',source)
        self.assertNotIn('a1_node_grant_client',Path(dispatch.__file__).read_text(encoding='utf-8-sig'))
        if os.name!='posix':
            with self.assertRaises(client.NodeGrantError):client.GuardianNodeClient.from_service_config(client.GuardianServiceConfig('http://127.0.0.1',10001,Path('missing')))

if __name__=='__main__':unittest.main()
