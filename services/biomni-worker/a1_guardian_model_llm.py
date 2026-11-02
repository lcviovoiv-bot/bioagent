"""Mandatory httpx IPC transports. No HTTP/network fallback exists."""
import asyncio
import httpx
import contextlib
import importlib.metadata
import json

def _body(raw):
    if not 0<len(raw)<=24000:raise RuntimeError('model_transport_body_size')
    def pairs(items):
        value={}
        for key,item in items:
            if key in value:raise RuntimeError('model_transport_duplicate_key')
            value[key]=item
        return value
    body=json.loads(raw,object_pairs_hook=pairs)
    if type(body) is not dict or body.get('stream',False) is not False:raise RuntimeError('model_transport_streaming_forbidden')
    return raw

class ModelTransport(httpx.BaseTransport):
    def __init__(self, session): self.session=session
    def handle_request(self, request):
        if request.method!='POST' or str(request.url)!='http://guardian.invalid/v1/chat/completions': raise RuntimeError('model_transport_route')
        return httpx.Response(200,content=self.session.invoke(_body(request.read())),headers={'content-type':'application/json'},request=request)

class AsyncModelTransport(httpx.AsyncBaseTransport):
    def __init__(self, session): self.session=session
    async def handle_async_request(self, request):
        if request.method!='POST' or str(request.url)!='http://guardian.invalid/v1/chat/completions': raise RuntimeError('model_transport_route')
        body=await request.aread()
        response=await asyncio.to_thread(self.session.invoke,_body(body))
        return httpx.Response(200,content=response,headers={'content-type':'application/json'},request=request)

def clients(session):
    return (httpx.Client(transport=ModelTransport(session),trust_env=False,follow_redirects=False),
            httpx.AsyncClient(transport=AsyncModelTransport(session),trust_env=False,follow_redirects=False))

def build_chat_model(session,*,model,max_tokens=2048,temperature=0.7):
    """Return (real ChatOpenAI, owned sync client, owned async client). No legacy factory."""
    for package,version in (('langchain-openai','0.3.35'),('openai','2.54.0'),('httpx','0.28.1')):
        if importlib.metadata.version(package)!=version:raise RuntimeError('model_adapter_dependency_unreviewed')
    from langchain_openai import ChatOpenAI
    sync,asynchronous=clients(session)
    llm=ChatOpenAI(model=model,base_url='http://guardian.invalid/v1',api_key='guardian-ipc-no-provider-secret',
                   max_tokens=max_tokens,temperature=temperature,streaming=False,disable_streaming=True,
                   max_retries=0,cache=False,use_responses_api=False,openai_proxy='',
                   http_client=sync,http_async_client=asynchronous)
    if llm.http_client is not sync or llm.http_async_client is not asynchronous:raise RuntimeError('model_adapter_transport_mismatch')
    return llm,sync,asynchronous

@contextlib.contextmanager
def create_guardian_llm(session,**options):
    try:asyncio.get_running_loop()
    except RuntimeError:pass
    else:raise RuntimeError('use_async_guardian_llm_context')
    llm,sync,asynchronous=build_chat_model(session,**options)
    try:yield llm
    finally:
        sync.close()
        asyncio.run(asynchronous.aclose())

@contextlib.asynccontextmanager
async def create_guardian_llm_async(session,**options):
    llm,sync,asynchronous=build_chat_model(session,**options)
    try:yield llm
    finally:
        sync.close();await asynchronous.aclose()
