from pathlib import Path
import os,sys,json,time
sys.path.insert(0,'/opt/biogenius-acceptance-20261025/code/services/biomni-worker')
import sandbox_backend as b
from a1_sandbox_session import A1SandboxSession,SessionConfig
root=Path('/sys/fs/cgroup/system.slice/biogenius-sandbox-acceptance-v46.service');state=Path('/var/lib/biogenius-acceptance-v46').resolve();(root/'cgroup.subtree_control').write_text('+cpu +memory +pids')
base=b.SandboxConfig(root,Path('/opt/biogenius-acceptance-20261025/code/upstream/biomni'),Path('/opt/biogenius-acceptance-20261025/runtime/bin/python'),Path('/opt/biogenius-acceptance-20261025/runtime'),timeout_seconds=10,max_pids=16,bwrap_executable=Path('/opt/biogenius-acceptance-20261025/bin/bwrap'))
sc=SessionConfig(base,Path('/opt/biogenius-acceptance-20261025/code/services/biomni-worker/SOURCE.lock.json'),session_wall_seconds=15)
s=A1SandboxSession(sc,{'cpuSeconds':8,'memoryMb':128,'maxToolCalls':1},'rate-pressure')
try:
 cg=s._cgroup;start=b._cpu_usage(cg);t=time.monotonic()
 code='import subprocess\ncode="import time; end=time.monotonic()+3; exec(\\\"while time.monotonic()<end: pass\\\")"\na=[subprocess.Popen(["/runtime/bin/python","-c",code]) for _ in range(2)]\n[p.wait() for p in a]\nprint("two_workers_finished")'
 # Build the child source without relying on nested shell escaping.
 code='import subprocess\nchild="import time\\nend=time.monotonic()+3\\nwhile time.monotonic()<end: pass"\na=[subprocess.Popen(["/runtime/bin/python","-c",child]) for _ in range(2)]\n[p.wait() for p in a]\nprint("two_workers_finished")'
 result=s.execute('python',code,8)
 elapsed=time.monotonic()-t;usage=b._cpu_usage(cg)-start
 stats=(cg/'cpu.stat').read_text();fields=dict(line.split() for line in stats.splitlines() if len(line.split())==2)
 report={'scope':'live_per_run_cpu_rate_pressure','LLM_called':False,'parent_cpu_quota_percent':150,'cpu.max':(cg/'cpu.max').read_text().strip(),'cpu.stat':stats,'elapsed_seconds':elapsed,'usage_usec':usage,'average_cores':usage/1e6/elapsed,'result':result['text']}
 report['status']='passed' if report['cpu.max']=='100000 100000' and int(fields['nr_throttled'])>0 and elapsed>=2 and report['average_cores']<=1.25 and result['text'].strip()=='two_workers_finished' else 'inconclusive'
finally:s.close()
report['whole_tree_removed']=not list(root.glob('run-*'))
if not report['whole_tree_removed']:report['status']='failed'
(state/'cpu-rate-result.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report));raise SystemExit(0 if report['status']=='passed' else 1)
