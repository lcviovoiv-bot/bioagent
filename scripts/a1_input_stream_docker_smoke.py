from pathlib import Path
import argparse,base64,hashlib,json,subprocess,sys
parser=argparse.ArgumentParser(); parser.add_argument('--docker',default='docker'); args=parser.parse_args()
root=Path(__file__).resolve().parents[1]; mod=base64.b64encode((root/'services/biomni-worker/a1_docker_input_stream.py').read_bytes()).decode(); sealed=base64.b64encode((root/'services/biomni-worker/a1_docker_sealed.py').read_bytes()).decode()
data=b'fixture '+bytes(range(256))*400; manifest={'requestDigest':'a'*64,'inputs':[{'alias':'f_file1','size':len(data),'sha256':hashlib.sha256(data).hexdigest()}]}
common="import base64,types,sys,json,os,hashlib\nm=types.ModuleType('stream');exec(compile(base64.b64decode('"+mod+"'),'stream','exec'),m.__dict__)\nmanifest=json.loads(base64.b64decode('"+base64.b64encode(json.dumps(manifest).encode()).decode()+"'))\n"
sender=common+"s=types.ModuleType('sealed');exec(compile(base64.b64decode('"+sealed+"'),'sealed','exec'),s.__dict__)\ndata=b'fixture '+bytes(range(256))*400\nfd=s.seal_approved_chunks([data],expected_size=len(data),expected_sha256=manifest['inputs'][0]['sha256'],max_bytes=256*1024*1024)\nclass Snap: pass\nsnap=Snap();snap.descriptors={'f_file1':fd}\nm.send_sealed(sys.stdout.buffer,snap,manifest);os.close(fd)\n"
receiver=common+"os.mkdir('/tmp/input',0o700); d=os.open('/tmp/input',os.O_RDONLY|os.O_DIRECTORY);m.receive_sealed(sys.stdin.buffer,d,manifest);os.close(d);p='/tmp/input/f_file1';data=open(p,'rb').read();print(json.dumps({'receivedSize':len(data),'sha256':hashlib.sha256(data).hexdigest(),'mode':oct(os.stat(p).st_mode&0o777),'syntheticOnly':True,'a1Executed':False,'productionReady':False}))\n"
cmd=[args.docker,'run','--rm','-i','--pull=never','--network=none','--read-only','--user=65534:65534','--memory=128m','--memory-swap=128m','--pids-limit=32','--cpus=0.25','--cap-drop=ALL','--security-opt=no-new-privileges','--tmpfs','/tmp:rw,nosuid,nodev,size=32m,mode=1777','--entrypoint','/usr/local/bin/python','python@sha256:d50fb7611f86d04a3b0471b46d7557818d88983fc3136726336b2a4c657aa30b','-I','-c']
a=subprocess.run(cmd+[sender],capture_output=True,timeout=60);assert a.returncode==0,a.stderr.decode()[-1000:]
b=subprocess.run(cmd+[receiver],input=a.stdout,capture_output=True,timeout=60);assert b.returncode==0,b.stderr.decode()[-1000:]
evidence=json.loads(b.stdout);assert evidence['sha256']==manifest['inputs'][0]['sha256'] and evidence['mode']=='0o400'
print(json.dumps(evidence,sort_keys=True))
