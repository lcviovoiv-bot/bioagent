"""Fail-closed A1 dispatch until an online grant client exists."""
from contextlib import closing
from dataclasses import replace
from pathlib import Path
import http.client,json,sqlite3,sys,tempfile,threading,unittest
from http.server import ThreadingHTTPServer
from unittest.mock import Mock
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
import rpc_server as rpc

class Backend:
    def __init__(self):self.execute=Mock();self.cancel=Mock();self.preflight=Mock(return_value=None)

class OnlineGrantGateTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);root=Path(self.tmp.name)
        self.run='00000000-0000-4000-8000-000000000101';self.key=self.run+':1'
        self.body={'runId':self.run,'revision':1,'inputHash':'a'*64,'budget':{'cpuSeconds':10,'memoryMb':128,'maxToolCalls':1},'plan':{'planId':'p','pipelineId':'p','params':{'execution':'a1'}}}
        self.cfg=rpc.Config(token='x'*32,db_path=root/'rpc.db',enabled=True,sandbox_policy=rpc.A1_BROKER_POLICY,max_cpu_seconds=60,max_memory_mb=512,max_tool_calls=2,execution_timeout=30,duplicate_wait=1,source_root=root,data_path=root,service_uid=None,egress_policy='broker-only-v1',https_proxy='',a1_broker_enabled=True,a1_broker_client_config=root/'broker')
    def test_all_a1_paths_reject_before_persist_or_dispatch(self):
        for i,policy in enumerate((rpc.A1_BROKER_POLICY,rpc.A1_DOCKER_POLICY,'systemd-restricted-v1')):
            cfg=replace(self.cfg,sandbox_policy=policy,db_path=self.cfg.db_path.with_name('rpc'+str(i)+'.db'));backend=Backend();executor=Mock(return_value={'status':'completed'})
            if policy==rpc.A1_DOCKER_POLICY:
                app=rpc.RpcApplication(cfg,docker_backend=backend);app.preflight_fn=lambda _:None
            else:app=rpc.RpcApplication(cfg,executor=executor,preflight_fn=lambda _:None)
            with self.assertRaisesRegex(rpc.RpcError,'a1_online_grant_unavailable'):app.execute(self.body,self.key)
            executor.assert_not_called();backend.execute.assert_not_called();backend.preflight.assert_not_called()
            with closing(sqlite3.connect(cfg.db_path)) as db:self.assertEqual(db.execute('SELECT COUNT(*) FROM rpc_run').fetchone()[0],0)
    def test_a1_body_cannot_use_reviewed_tool_policy_to_bypass(self):
        cfg=replace(self.cfg,sandbox_policy=rpc.TOOL_SANDBOX_POLICY);executor=Mock(return_value={'status':'completed'})
        app=rpc.RpcApplication(cfg,executor=executor,preflight_fn=lambda _:None)
        with self.assertRaisesRegex(rpc.RpcError,'a1_online_grant_unavailable'):app.execute(self.body,self.key)
        executor.assert_not_called()
    def test_shared_bearer_cannot_execute_but_status_cancel_remain_available(self):
        executor=Mock(return_value={'status':'completed'});app=rpc.RpcApplication(self.cfg,executor=executor,preflight_fn=lambda _:None)
        server=ThreadingHTTPServer(('127.0.0.1',0),rpc.make_handler(app));thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        self.addCleanup(server.server_close);self.addCleanup(thread.join,2);self.addCleanup(server.shutdown)
        headers={'Authorization':'Bearer '+self.cfg.token,'Idempotency-Key':self.key,'Content-Type':'application/json'}
        def request(method,path,body=None,extra=None):
            conn=http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=3)
            try:
                conn.request(method,path,body=body,headers={**headers,**(extra or {})});response=conn.getresponse();return response.status,json.loads(response.read())
            finally:conn.close()
        status,result=request('POST','/v1/approved-runs/execute',json.dumps(self.body));self.assertEqual((status,result['error']),(503,'a1_online_grant_unavailable'));executor.assert_not_called()
        path='/v1/approved-runs/'+self.run;status,_=request('GET',path);self.assertEqual(status,404)
        digest=rpc.canonical_digest(rpc.validate_request(self.body,self.key,self.cfg))
        status,result=request('DELETE',path,extra={'X-Biogenius-Request-Digest':digest});self.assertEqual((status,result['status']),(200,'cancelled'))
        status,result=request('GET',path);self.assertEqual((status,result['status']),(200,'cancelled'))
    def test_reviewed_tool_path_still_executes(self):
        cfg=replace(self.cfg,sandbox_policy=rpc.TOOL_SANDBOX_POLICY);executor=Mock(return_value={'status':'completed','completed':True})
        app=rpc.RpcApplication(cfg,executor=executor,preflight_fn=lambda _:None)
        body={**self.body,'plan':{**self.body['plan'],'params':{'execution':'reviewed-upstream-tool','reviewedTool':'pcr_simple','biomniArgs':{}}}}
        status,result=app.execute(body,self.key);self.assertEqual(status,200);executor.assert_called_once()

if __name__=='__main__':unittest.main()
