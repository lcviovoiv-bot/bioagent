"""Prepare two bounded external calls using an existing key held only on its host."""
import base64,hashlib,json,pathlib
root=pathlib.Path(__file__).parent
js=(root/'model-http-probe.mjs').read_text(encoding='utf-8')+r'''
let requests=0;
const started=performance.now();
try {
  const model=process.env.BIOAGENT_PROBE_MODEL;
  const data=await postAgentModel(process.env.BIOAGENT_PROBE_URL,process.env.BIOAGENT_PROBE_KEY,{
    model,max_tokens:256,temperature:0,...agentChatMode(process.env.BIOAGENT_PROBE_URL),
    messages:[{role:'user',content:'Use add_numbers to calculate 19 + 23. Call the tool instead of answering directly.'}],
    tools:[{type:'function',function:{name:'add_numbers',description:'Add two integers.',parameters:{type:'object',properties:{a:{type:'integer'},b:{type:'integer'}},required:['a','b'],additionalProperties:false}}}],
    tool_choice:'auto'
  },AbortSignal.timeout(30000),async(url,options)=>{
    if(++requests>1)throw new Error('probe_request_cap');
    if(new URL(url).hostname!=='api.deepseek.com')throw new Error('probe_destination_refused');
    return fetch(url,options);
  });
  const call=data.choices[0].message.tool_calls?.[0];
  let argumentsValid=false;
  try {const args=JSON.parse(call?.function.arguments||'{}');argumentsValid=args.a===19&&args.b===23;}catch{}
  console.log(JSON.stringify({probe:'bioagent_tool_http',status:'responded',requests,model,totalTokens:data.usage?.total_tokens??null,
    toolCallValid:call?.function.name==='add_numbers'&&argumentsValid,elapsedMs:Math.round(performance.now()-started),
    automaticFallback:false,toolExecuted:false}));
} catch(error) {
  console.log(JSON.stringify({probe:'bioagent_tool_http',status:'failed',requests,errorCode:error instanceof AgentModelHttpError?error.code:'model_probe_failed',elapsedMs:Math.round(performance.now()-started)}));
  process.exitCode=2;
}
'''
encoded=base64.b64encode(js.encode()).decode()
script=r'''#!/bin/sh
set -eu
export PYTHONDONTWRITEBYTECODE=1
/opt/biogenius-acceptance-20261025/runtime/bin/python -I -B - <<'PY'
import asyncio,base64,hashlib,json,os,pathlib,re,shlex,subprocess,time,urllib.parse
raise SystemExit('host_binding_redacted_from_evidence_copy')
values={}
for file in ('/opt/biogenius/biogenius.env','/opt/biogenius/app/.env.production.local','/opt/biogenius/app/.env.local','/opt/biogenius/app/.env.production','/opt/biogenius/app/.env'):
    path=pathlib.Path(file)
    if not path.is_file(): continue
    for line in path.read_text().splitlines():
        match=re.fullmatch(r'(?:export\s+)?(DEEPSEEK_API_KEY|LLM_API_KEY|DEEPSEEK_BASE_URL|DEEPSEEK_MODEL)\s*=\s*(.*)',line.strip())
        if match:
            parts=shlex.split(match[2],comments=False)
            if not parts: continue
            if len(parts)!=1: raise SystemExit('model_config_shape_invalid')
            values.setdefault(match[1],parts[0])
key=values.get('DEEPSEEK_API_KEY') or values.get('LLM_API_KEY','')
base=values.get('DEEPSEEK_BASE_URL','https://api.deepseek.com').rstrip('/')
model=values.get('DEEPSEEK_MODEL','deepseek-chat')
parsed=urllib.parse.urlsplit(base)
if not key or parsed.scheme!='https' or parsed.hostname!='api.deepseek.com' or parsed.path not in ('','/v1') or parsed.query or parsed.fragment or parsed.username or parsed.password or parsed.port not in (None,443) or model not in ('deepseek-chat','deepseek-reasoner','deepseek-flash'):
    raise SystemExit('model_config_unavailable_or_unapproved_destination')
import httpx
from langchain_openai import ChatOpenAI
attempts=0
def hook(request):
    global attempts
    attempts+=1
    if attempts>1 or request.method!='POST' or str(request.url)!=base+'/chat/completions' or len(request.content)>4096:
        raise RuntimeError('sdk_probe_request_cap_or_destination')
sync=httpx.Client(trust_env=False,follow_redirects=False,timeout=30,transport=httpx.HTTPTransport(retries=0),event_hooks={'request':[hook]})
async_client=httpx.AsyncClient(trust_env=False,follow_redirects=False,timeout=30,transport=httpx.AsyncHTTPTransport(retries=0))
started=time.monotonic()
try:
    llm=ChatOpenAI(model=model,base_url=base,api_key=key,max_tokens=256,max_retries=0,streaming=False,temperature=0,timeout=30,http_client=sync,http_async_client=async_client)
    answer=llm.invoke([('system','Reply concisely. Do not call any tools.'),('human','Reply with exactly the integer result of 19 + 23.')])
    usage=getattr(answer,'usage_metadata',None) or {}
    print(json.dumps({'probe':'biomni_chatopenai_pattern','status':'responded','requests':attempts,'model':model,
        'inputTokens':usage.get('input_tokens'),'outputTokens':usage.get('output_tokens'),'totalTokens':usage.get('total_tokens'),
        'answerCorrect':str(answer.content).strip()=='42','elapsedMs':round((time.monotonic()-started)*1000)}),flush=True)
except Exception:
    print(json.dumps({'probe':'biomni_chatopenai_pattern','status':'failed','requests':attempts,'errorCode':'model_probe_failed','elapsedMs':round((time.monotonic()-started)*1000)}),flush=True)
finally:
    sync.close();asyncio.run(async_client.aclose())
    print(json.dumps({'probe':'sdk_cleanup','syncClosed':sync.is_closed,'asyncClosed':async_client.is_closed}),flush=True)
env={'PATH':'/usr/bin:/bin','HOME':'/nonexistent','BIOAGENT_PROBE_KEY':key,'BIOAGENT_PROBE_MODEL':model,'BIOAGENT_PROBE_URL':base+'/chat/completions'}
code=base64.b64decode('__JAVASCRIPT__').decode()
result=subprocess.run(['/usr/bin/node','--input-type=module'],input=code,text=True,env=env,capture_output=True,timeout=40)
for line in result.stdout.splitlines():
    try: value=json.loads(line)
    except ValueError: continue
    if value.get('probe')=='bioagent_tool_http': print(json.dumps(value),flush=True)
print(json.dumps({'probe':'overall_bounds','maxHttpAttempts':2,'maxCompletionTokensPerAttempt':256,'automaticRetries':0,'productionConfigChanged':False,'productionBillingPath':False,'nodeExitCode':result.returncode}),flush=True)
PY
'''.replace('__JAVASCRIPT__',encoded)
path=root/'approved-live-model-probe-r3.sh'
path.write_text(script,encoding='utf-8',newline='\n')
print(json.dumps({'script':str(path),'scriptSha256':hashlib.sha256(path.read_bytes()).hexdigest(),'transpiledHelperSha256':hashlib.sha256((root/'model-http-probe.mjs').read_bytes()).hexdigest(),'encodedCommandBytes':len(base64.b64encode(path.read_bytes()))}))
