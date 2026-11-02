from pathlib import Path
import tarfile,subprocess,sys
base=Path(r'D:\BioGenius-A1\controller-lock-20261102');snap=Path(r'D:\BioGenius-A1\a1-worker-snapshot-9f0e224-20261102');archive=Path(r'D:\BioGenius-A1\a1-fd-reader-20261102-v2.tar')
with tarfile.open(archive,'x') as t:
    for source,arc in [(base/'release-wheels-20261102-v2','wheels'),(base/'source-snapshot-20261102-v2','source'),(base/'controller-wheel-manifest.json','manifest.json'),(base/'requirements-controller-linux-x64-py312.lock','requirements.lock'),(Path(r'D:\BioGenius-A1\a1-fd-reader-probe.py'),'probe.py'),(Path(r'D:\BioGenius-A1\a1-docker-real-20261102\services\biomni-worker\a1_runtime_manifest.py'),'verify_manifest.py')]:t.add(source,arcname=arc)
    for name in ('a1_docker_sealed.py','a1_docker_input_stream.py','a1_docker_deadline_stream.py'):t.add(snap/'services/biomni-worker'/name,arcname='worker/'+name)
bootstrap="import sys,tarfile,pathlib; p=pathlib.Path('/tmp/context'); p.mkdir(); tarfile.open(fileobj=sys.stdin.buffer,mode='r|').extractall(p,filter='data'); exec(compile((p/'probe.py').read_bytes(),str(p/'probe.py'),'exec'))"
cmd=[r'C:\Program Files\Docker\Docker\resources\bin\docker.exe','run','--rm','-i','--pull=never','--network=none','--read-only','--user=65534:65534','--memory=768m','--memory-swap=768m','--pids-limit=64','--cpus=0.5','--cap-drop=ALL','--security-opt=no-new-privileges','--tmpfs','/tmp:rw,exec,nosuid,nodev,size=600m,mode=1777','--workdir','/tmp','--entrypoint','/usr/local/bin/python','python@sha256:d50fb7611f86d04a3b0471b46d7557818d88983fc3136726336b2a4c657aa30b','-B','-c',bootstrap]
with archive.open('rb') as f:r=subprocess.run(cmd,stdin=f,capture_output=True,timeout=300)
Path(r'D:\BioGenius-A1\a1-fd-reader-result-20261102-v2.json').write_bytes(r.stdout)
if r.stderr:Path(r'D:\BioGenius-A1\a1-fd-reader-stderr-20261102-v2.log').write_bytes(r.stderr[-4000:])
print('dockerExitCode=',r.returncode);print(r.stdout.decode('utf-8','replace')[-3500:]);sys.exit(r.returncode)
