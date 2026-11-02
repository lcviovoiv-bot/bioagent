import json,subprocess,sys
image='sha256:b94016c961896f3d819d7a996fde7230621ef7a645f85a15cf4622d0031156ed'
cmd=[r'C:\Program Files\Docker\Docker\resources\bin\docker.exe','run','--rm','-i','--pull=never','--network=none','--read-only','--user=65534:65534','--memory=128m','--memory-swap=128m','--pids-limit=32','--cpus=0.25','--cap-drop=ALL','--security-opt=no-new-privileges','--tmpfs','/tmp:rw,nosuid,nodev,noexec,size=16m,mode=1777',image]
p=subprocess.run(cmd,input=b'{"id":"probe","language":"python","code":"print(2+3)"}\n',capture_output=True,timeout=30)
lines=p.stdout.decode('utf-8','strict').splitlines();frames=[json.loads(x) for x in lines]
result={'localImageId':image,'exitCode':p.returncode,'ready':bool(frames and frames[0]=={'type':'ready'}),'pythonFrameReturnedFive':any(x.get('id')=='probe' and x.get('ok') is True and x.get('text','').strip()=='5' for x in frames),'syntheticOnly':True,'realA1Controller':False,'providerCalled':False,'productionReady':False,'cleanupProof':'unknown'}
print(json.dumps(result,sort_keys=True));sys.exit(0 if result['exitCode']==0 and result['ready'] and result['pythonFrameReturnedFive'] else 1)
