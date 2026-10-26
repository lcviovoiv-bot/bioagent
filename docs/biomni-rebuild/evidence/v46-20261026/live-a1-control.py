from pathlib import Path
import sys,os,json,time,threading,secrets
sys.path.insert(0,'/opt/biogenius-acceptance-20261025/code/services/biomni-worker')
import model_broker as mb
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
report={'scope':'official_a1_real_isolated_execution_mock_inference','real_provider_called':False,'request_payload_keys':sorted(ChatOpenAI(model='deepseek-flash',api_key=token,base_url='http://127.0.0.1:1/v1',max_tokens=2048,streaming=False,temperature=.7)._get_request_payload([HumanMessage(content='synthetic')]).keys())}
diag=[];drain=runner._drain
def collect(stream,limit,chunks,overflow):
 drain(stream,limit,chunks,overflow);diag.append(b''.join(chunks)[:1200].decode('utf-8','replace'))
runner._drain=collect
try:
 result=runner.execute_controlled({'params':{'execution':'a1','goal':'Use Python to compute 6*7 and report the observed result.'}},{'cpuSeconds':30,'memoryMb':384,'maxToolCalls':3},base,client,'00000000-0000-4000-8000-000000000046',1,state)
 report.update(status='passed' if result.get('toolCalls')==1 and '42' in result.get('text','') else 'failed',result=result)
except runner.SandboxError as e:report.update(status='failed',code=e.code,synthetic_diagnostics=diag)
finally:server.shutdown();server.server_close();client.unlink(missing_ok=True)
report['requests']=requests;report['leftover_run_cgroups']=[p.name for p in root.glob('run-*')]
(state/'a1-control-synthetic-result.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report));raise SystemExit(0 if report['status']=='passed' else 1)
