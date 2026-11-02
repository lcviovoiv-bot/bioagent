import contextlib, hashlib, importlib.util, io, json, os, platform, subprocess, sys, traceback
from pathlib import Path
root=Path('/tmp/context'); result={'offline':True,'providerCalled':False,'productionReady':False,'realA1Initialized':False}
try:
    spec=importlib.util.spec_from_file_location('verify_manifest',root/'verify_manifest.py'); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    manifest=(root/'manifest.json').read_bytes()
    verified=m.verify_artifacts(manifest,str(root/'wheels'),architecture='x86_64',python_version='3.12.13',image_sha256='d50fb7611f86d04a3b0471b46d7557818d88983fc3136726336b2a4c657aa30b',source_tree_sha256='7cddddea7dda7f7284dfdcfd58e8592bedaeb4fc9f2809c0589b6459ea7d9f7d')
    result['strictManifestVerified']=True; result['wheelCount']=len(verified['artifacts'])
    source=root/'source'/'biomni'; records=json.loads((root/'source'/'files.json').read_text()); expected={x['name'] for x in records}; actual={p.relative_to(source).as_posix() for p in source.rglob('*') if p.is_file()}
    if actual!=expected or any(hashlib.sha256((source/x['name']).read_bytes()).hexdigest()!=x['sha256'] for x in records): raise ValueError('source_snapshot_mismatch')
    result['sourceSnapshotFiles']=len(records); result['sourceSnapshotVerified']=True
    env={'PATH':'/usr/local/bin:/usr/bin:/bin','HOME':'/tmp','PIP_CONFIG_FILE':'/dev/null','PIP_NO_CACHE_DIR':'1','PIP_DISABLE_PIP_VERSION_CHECK':'1','PYTHONDONTWRITEBYTECODE':'1'}
    p=subprocess.run([sys.executable,'-m','pip','install','--no-index','--find-links='+str(root/'wheels'),'--require-hashes','--target=/tmp/site','-r',str(root/'requirements.lock')],env=env,text=True,capture_output=True,timeout=180)
    result['installExitCode']=p.returncode
    if p.returncode: raise RuntimeError('pip install: '+p.stderr[-1500:])
    check=subprocess.run([sys.executable,'-m','pip','check'],env=dict(env,PYTHONPATH='/tmp/site'),text=True,capture_output=True,timeout=30); result['pipCheckExitCode']=check.returncode
    if check.returncode: raise RuntimeError('pip check: '+check.stdout[-1000:])
    sys.path[:0]=['/tmp/site',str(root/'source')]
    from biomni.agent.a1 import A1
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        agent=A1(path='/tmp/a1-work',llm='offline-test',source='Custom',base_url='http://127.0.0.1:9/v1',api_key='offline-placeholder',use_tool_retriever=False,commercial_mode=False,expected_data_lake_files=[])
    result['realA1Initialized']=True; result['a1Class']=type(agent).__module__+'.'+type(agent).__name__; result['a1Sha256']=hashlib.sha256((source/'agent/a1.py').read_bytes()).hexdigest(); result['toolDescriptionModules']=len(agent.module2api); result['knowHowDocuments']=len(agent.know_how_loader.documents); result['graphConfigured']=hasattr(agent,'app'); result['llmClientClass']=type(agent.llm).__module__+'.'+type(agent.llm).__name__
    from langchain_core.messages import AIMessage, HumanMessage
    class OfflineLLM:
        def __init__(self): self.calls=0
        def invoke(self, messages):
            self.calls+=1
            return AIMessage(content='<execute>print(2 + 3)</execute>' if self.calls==1 else '<solution>offline fixture done</solution>')
    agent.llm=OfflineLLM()
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        output=agent.app.invoke({'messages':[HumanMessage(content='Run the deterministic offline fixture')], 'next_step':'generate'},config={'configurable':{'thread_id':'offline-fixture'},'recursion_limit':8})
    messages=[str(x.content) for x in output['messages']]
    result['syntheticModelCalls']=agent.llm.calls
    result['offlineGraphFinished']=any('<solution>offline fixture done</solution>' in x for x in messages)
    result['realReplObservedFive']=any(x.strip() == '<observation>5\n</observation>' for x in messages)
    result['observation']=[x[:600] for x in messages if '<observation>' in x]
    fixture_input=Path('/tmp/a1-work/input.txt'); fixture_input.write_bytes(b'biomni fixture input\n')
    class MultiTurnLLM:
        def __init__(self): self.calls=0
        def invoke(self, messages):
            self.calls+=1
            replies=["<execute>from pathlib import Path; data=Path('/tmp/a1-work/input.txt').read_bytes(); Path('/tmp/a1-work/output.txt').write_bytes(data.upper()); print('artifact created')</execute>","<execute>print(open('/tmp/a1-work/output.txt').read().strip())</execute>",'<solution>fixture finished</solution>']
            return AIMessage(content=replies[min(self.calls-1,2)])
    agent.llm=MultiTurnLLM()
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        multi=agent.app.invoke({'messages':[HumanMessage(content='Process the fixed offline fixture')], 'next_step':'generate'},config={'configurable':{'thread_id':'offline-multi'},'recursion_limit':10})
    outputs=[str(x.content) for x in multi['messages']]
    artifact=Path('/tmp/a1-work/output.txt').read_bytes()
    result['syntheticInputSha256']=hashlib.sha256(fixture_input.read_bytes()).hexdigest()
    result['syntheticArtifactSha256']=hashlib.sha256(artifact).hexdigest()
    result['syntheticArtifactVerified']=artifact==b'BIOMNI FIXTURE INPUT\n'
    result['multiTurnModelCalls']=agent.llm.calls
    result['multiTurnRealReplVerified']=(agent.llm.calls==3 and any(x.strip()=='<observation>BIOMNI FIXTURE INPUT\n</observation>' for x in outputs) and any('<solution>fixture finished</solution>' in x for x in outputs))
    import threading
    sys.path.insert(0,str(root/'worker'))
    from a1_docker_sealed import seal_approved_chunks
    from a1_docker_input_stream import send_sealed,receive_sealed_descriptors
    from a1_docker_deadline_stream import DeadlinePipe
    payload=b'locked real A1 sealed input\n';sha=hashlib.sha256(payload).hexdigest()
    manifest={'requestDigest':'a'*64,'inputs':[{'alias':'f_fixture','size':len(payload),'sha256':sha}]}
    source_fd=seal_approved_chunks([payload],expected_size=len(payload),expected_sha256=sha,max_bytes=1024)
    class Snapshot: pass
    snap=Snapshot();snap.descriptors={'f_fixture':source_fd}
    r,w=os.pipe(); reader=DeadlinePipe(r,direction='read',timeout=10);writer=DeadlinePipe(w,direction='write',timeout=10);writer_errors=[]
    def send():
        try: send_sealed(writer,snap,manifest)
        except BaseException as exc: writer_errors.append(type(exc).__name__)
        finally: writer.close();os.close(w)
    thread=threading.Thread(target=send);thread.start();received={}
    try:
        received=receive_sealed_descriptors(reader,manifest);thread.join(2)
        if thread.is_alive() or writer_errors: raise RuntimeError('sender_failed')
        fd=received['f_fixture']
        class FDModel:
            def __init__(self):self.calls=0
            def invoke(self,messages):
                self.calls+=1
                return AIMessage(content=("<execute>print(open('/proc/self/fd/"+str(fd)+"').read().strip())</execute>" if self.calls==1 else '<solution>sealed input read</solution>'))
        agent.llm=FDModel()
        with contextlib.redirect_stdout(io.StringIO()),contextlib.redirect_stderr(io.StringIO()):
            response=agent.app.invoke({'messages':[HumanMessage(content='Read the sealed test input')],'next_step':'generate'},config={'configurable':{'thread_id':'offline-sealed-fd'},'recursion_limit':8})
        texts=[str(m.content) for m in response['messages']]
        result['a1ReadSealedFd']=any(x.strip()=='<observation>locked real A1 sealed input\n</observation>' for x in texts)
        result['sealedFdModelCalls']=agent.llm.calls
        try:os.write(fd,b'x');result['sealedFdWriteRejected']=False
        except OSError:result['sealedFdWriteRejected']=True
    finally:
        reader.close();writer.close();os.close(r);os.close(source_fd)
        for fd in received.values():os.close(fd)
        thread.join(2)
    result['fdFixtureClosed']=not thread.is_alive()
except Exception as e:
    result['exceptionType']=type(e).__name__; result['exception']=str(e)[:800]; result['traceback']=traceback.format_exc(limit=10)[-2500:]
print(json.dumps(result,sort_keys=True))

if not all(result.get(k) for k in ('strictManifestVerified','sourceSnapshotVerified','realA1Initialized','graphConfigured','offlineGraphFinished','realReplObservedFive','syntheticArtifactVerified','multiTurnRealReplVerified','a1ReadSealedFd','sealedFdWriteRejected','fdFixtureClosed')) or result.get('pipCheckExitCode') != 0 or result.get('syntheticModelCalls') != 2:
    sys.exit(1)
