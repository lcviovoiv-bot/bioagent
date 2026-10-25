from pathlib import Path
import sys,os,json,time,threading,secrets
sys.path.insert(0,'/opt/biogenius-acceptance-20261025/code/services/biomni-worker')
import model_broker as mb
import rpc_server as rpc
from http.server import ThreadingHTTPServer
from urllib.request import Request,urlopen
from urllib.error import HTTPError
import a1_control_runner as runner
import sandbox_backend as b
from langchain_openai import ChatOpenAI
from langchain_core.messages import HumanMessage
state=Path('/var/lib/biogenius-acceptance-v46').resolve();root=Path('/sys/fs/cgroup/system.slice/biogenius-sandbox-acceptance-v46.service')
(root/'cgroup.subtree_control').write_text('+cpu +memory +pids')
requests=[]
def fake_transport(payload,key,timeout,limit):
 value=json.loads(payload);requests.append({'model':value['model'],'message_count':len(value['messages'])})
 content='<execute>import os; assert "OPENAI_API_KEY" not in os.environ; print("isolated="+str(6*7))</execute>' if len(requests)==1 else '<solution>isolated=42</solution>'
 return json.dumps({'id':'acceptance-'+str(len(requests)),'object':'chat.completion','created':int(time.time()),'model':'deepseek-flash','choices':[{'index':0,'message':{'role':'assistant','content':content},'finish_reason':'stop'}],'usage':{'prompt_tokens':50,'completion_tokens':50,'total_tokens':100}}).encode()
token=secrets.token_hex(32)
server=mb._Server(('127.0.0.1',0),mb.ModelBroker(mb.BrokerConfig('synthetic-only-not-a-provider-key',token,'deepseek-flash',frozenset({'deepseek-flash'}),max_requests=4,max_total_completion_tokens=8192),fake_transport))
threading.Thread(target=server.serve_forever,daemon=True).start()
client=state/'client-synthetic.json';client.write_text(json.dumps({'baseUrl':'http://127.0.0.1:'+str(server.server_address[1])+'/v1','token':token,'model':'deepseek-flash'}));client.chmod(0o600)
base=b.SandboxConfig(root,Path('/opt/biogenius-acceptance-20261025/code/upstream/biomni'),Path('/opt/biogenius-acceptance-20261025/runtime/bin/python'),Path('/opt/biogenius-acceptance-20261025/runtime'),timeout_seconds=60,max_pids=32,bwrap_executable=Path('/opt/biogenius-acceptance-20261025/bin/bwrap'))
report={'scope':'authenticated_rpc_official_a1_real_isolation_mock_inference','real_provider_called':False,'request_payload_keys':sorted(ChatOpenAI(model='deepseek-flash',api_key=token,base_url='http://127.0.0.1:1/v1',max_tokens=2048,streaming=False,temperature=.7)._get_request_payload([HumanMessage(content='synthetic')]).keys())}
diag=[];drain=runner._drain
def collect(stream,limit,chunks,overflow):
 drain(stream,limit,chunks,overflow);diag.append(b''.join(chunks)[:1200].decode('utf-8','replace'))
runner._drain=collect
try:
 cfg=rpc.Config(token=secrets.token_hex(32),db_path=state/'a1-rpc.sqlite3',enabled=True,sandbox_policy=rpc.A1_BROKER_POLICY,max_cpu_seconds=120,max_memory_mb=512,max_tool_calls=12,execution_timeout=60,duplicate_wait=70,source_root=base.source_root,data_path=state,service_uid=os.getuid(),egress_policy='broker-only-v1',https_proxy='',sandbox_cgroup_root=root,sandbox_python_executable=base.python_executable,sandbox_runtime_root=base.runtime_root,sandbox_max_pids=32,sandbox_bwrap_executable=base.bwrap_executable,a1_broker_enabled=True,a1_broker_client_config=client)
 api=ThreadingHTTPServer(('127.0.0.1',0),rpc.make_handler(rpc.RpcApplication(cfg)));threading.Thread(target=api.serve_forever,daemon=True).start()
 run_id='00000000-0000-4000-8000-000000000048';idem=run_id+':1'
 body={'runId':run_id,'revision':1,'inputHash':'a'*64,'budget':{'cpuSeconds':30,'memoryMb':384,'maxToolCalls':3,'maxCostFen':1500},'plan':{'planId':'synthetic','pipelineId':'biogenius-v1','params':{'execution':'a1','goal':'Use Python to compute 6*7 and report the observed result.'}}}
 url='http://127.0.0.1:'+str(api.server_address[1]);headers={'Authorization':'Bearer '+cfg.token,'Content-Type':'application/json','Idempotency-Key':idem}
 def post(value):
  with urlopen(Request(url+'/v1/approved-runs/execute',data=json.dumps(value).encode(),headers=headers),timeout=70) as response:return json.load(response)
 try:
  result=post(body)
  with urlopen(Request(url+'/v1/approved-runs/'+run_id,headers=headers),timeout=5) as response:terminal=json.load(response)
  assert terminal['status']=='completed' and terminal['requestDigest']==rpc.canonical_digest(body)
  assert result==post(body) and len(requests)==2
  changed={**body,'budget':{**body['budget'],'maxCostFen':1501}}
  try:post(changed);raise AssertionError('changed approval was accepted')
  except HTTPError as error:assert error.code==409
  report['authenticated_http_and_durable_replay']=True
 finally:api.shutdown();api.server_close()
 report.update(status='passed' if result.get('toolCalls')==1 and '42' in result.get('text','') else 'failed',result=result)
except Exception as e:report.update(status='failed',code=getattr(e,'code',type(e).__name__),synthetic_diagnostics=diag)
finally:server.shutdown();server.server_close();client.unlink(missing_ok=True)
report['requests']=requests;report['leftover_run_cgroups']=[p.name for p in root.glob('run-*')]
(state/'a1-rpc-synthetic-result.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report));raise SystemExit(0 if report['status']=='passed' else 1)
