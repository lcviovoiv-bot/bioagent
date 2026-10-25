from pathlib import Path
import sys,os,json,hashlib,socket,time
sys.path.insert(0,'/opt/biogenius-acceptance-20261025/code/services/biomni-worker')
import sandbox_backend as b
from a1_sandbox_session import SessionConfig,A1SandboxSession,SessionError
root=Path('/sys/fs/cgroup/system.slice/biogenius-sandbox-acceptance-v46.service')
state=Path('/var/lib/biogenius-acceptance-v46').resolve()
(root/'cgroup.subtree_control').write_text('+cpu +memory +pids')
seq=state/'sequence.txt';seq.write_text('GAATTC')
os.environ['SANDBOX_HOST_CANARY']='synthetic-canary-not-secret'
config=b.SandboxConfig(root,Path('/opt/biogenius-acceptance-20261025/code/upstream/biomni'),Path('/opt/biogenius-acceptance-20261025/runtime/bin/python'),Path('/opt/biogenius-acceptance-20261025/runtime'),timeout_seconds=10,bwrap_executable=Path('/opt/biogenius-acceptance-20261025/bin/bwrap'))
sc=SessionConfig(config,Path('/opt/biogenius-acceptance-20261025/code/services/biomni-worker/SOURCE.lock.json'),{'sequence':(seq,hashlib.sha256(seq.read_bytes()).hexdigest())},session_wall_seconds=30)
report={'scope':'live_stateful_session_no_model','checks':{},'uid':os.getuid()}
listener=socket.socket();listener.bind(('127.0.0.1',0));listener.listen(1)
code='''import os,json,socket
from pathlib import Path
x=42
checks={'input':Path('/inputs/sequence').read_text()=='GAATTC','env':'SANDBOX_HOST_CANARY' not in os.environ,'home_hidden':not Path('/root').exists(),'control_hidden':not Path('/opt/biogenius-acceptance-20261025').exists()}
try:Path('/inputs/sequence').write_text('changed');checks['readonly']=False
except OSError:checks['readonly']=True
s=socket.socket();s.settimeout(.3)
try:s.connect(('127.0.0.1',PORT));checks['network']=False
except OSError:checks['network']=True
s.close()
print(json.dumps(checks))
'''.replace('PORT',str(listener.getsockname()[1]))
session=A1SandboxSession(sc,{'cpuSeconds':8,'memoryMb':192,'maxToolCalls':6},'live-session')
try:
 report['checks']=json.loads(session.execute('python',code,5)['text'])
 report['checks']['persistent']=session.execute('python','print(x+1)',5)['text'].strip()=='43'
 report['checks']['bash']=session.execute('bash','printf 44',5)['text'].strip()=='44'
 session.execute('python','import subprocess; subprocess.Popen(["/runtime/bin/python","-c","import os,time;os.setsid();time.sleep(60)"],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL);print("spawned")',5)
finally:session.close();listener.close()
report['checks']['whole_tree_removed']=not list(root.glob('run-*'))
report['status']='passed' if all(report['checks'].values()) else 'failed'
(state/'session-result.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report))
raise SystemExit(0 if report['status']=='passed' else 1)
