from pathlib import Path
import sys,json
sys.path.insert(0,'/opt/biogenius-acceptance-20261025/code/services/biomni-worker')
import sandbox_backend as b
from a1_sandbox_session import A1SandboxSession,SessionConfig
root=Path('/sys/fs/cgroup/system.slice/biogenius-sandbox-acceptance-v46.service');state=Path('/var/lib/biogenius-acceptance-v46').resolve();(root/'cgroup.subtree_control').write_text('+cpu +memory +pids')
base=b.SandboxConfig(root,Path('/opt/biogenius-acceptance-20261025/code/upstream/biomni'),Path('/opt/biogenius-acceptance-20261025/runtime/bin/python'),Path('/opt/biogenius-acceptance-20261025/runtime'),timeout_seconds=10,max_pids=8,bwrap_executable=Path('/opt/biogenius-acceptance-20261025/bin/bwrap'))
s=A1SandboxSession(SessionConfig(base,Path('/opt/biogenius-acceptance-20261025/code/services/biomni-worker/SOURCE.lock.json'),session_wall_seconds=15),{'cpuSeconds':8,'memoryMb':128,'maxToolCalls':1},'pid-pressure')
code='''import subprocess,json,errno
children=[];blocked=False
try:
 for _ in range(32):
  try: children.append(subprocess.Popen(['/runtime/bin/python','-c','import time;time.sleep(10)'],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL))
  except OSError as e:
   blocked=e.errno==errno.EAGAIN;break
 print(json.dumps({'children_started':len(children),'EAGAIN':blocked}))
finally:
 for p in children:
  if p.poll() is None:p.kill()
 for p in children:p.wait()
'''
try:
 result=json.loads(s.execute('python',code,8)['text']);cg=s._cgroup
 report={'scope':'live_runtime_pid_pressure','LLM_called':False,'payload':result,'pids.max':(cg/'pids.max').read_text().strip(),'pids.events':(cg/'pids.events').read_text(),'pids.peak':int((cg/'pids.peak').read_text())}
 events=dict(line.split() for line in report['pids.events'].splitlines())
 report['status']='passed' if result['children_started']>0 and result['EAGAIN'] and int(events['max'])>0 and report['pids.peak']<=8 and report['pids.max']=='8' else 'inconclusive'
finally:s.close()
report['whole_tree_removed']=not list(root.glob('run-*'))
if not report['whole_tree_removed']:report['status']='failed'
(state/'pid-runtime-result.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report));raise SystemExit(0 if report['status']=='passed' else 1)
