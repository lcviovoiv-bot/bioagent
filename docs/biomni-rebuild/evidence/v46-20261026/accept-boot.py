from pathlib import Path
import os,sys,subprocess
unit='biogenius-sandbox-acceptance-v46.service'
selfcg=next(line.split(':',2)[2] for line in Path('/proc/self/cgroup').read_text().splitlines() if line.startswith('0::'))
base=Path('/sys/fs/cgroup') / selfcg.lstrip('/')
if base.name=='supervisor':base=base.parent
if base.name!=unit or base.stat().st_uid!=os.getuid():raise SystemExit('unexpected delegated unit')
if (base/'cgroup.procs').read_text().split():raise SystemExit('delegated root has internal processes')
if not {'cpu','memory','pids'}<=set((base/'cgroup.controllers').read_text().split()):raise SystemExit('controllers unavailable')
(base/'cgroup.subtree_control').write_text('+cpu +memory +pids')
if not (base/'cgroup.kill').exists():raise SystemExit('cgroup.kill unavailable')
status=subprocess.run(['/usr/bin/python3','-B','/opt/biogenius-acceptance-20261025/probe.py','/var/lib/biogenius-acceptance-v46/probe.json'],capture_output=True,text=True,timeout=20)
print('namespace_probe_exit='+str(status.returncode),flush=True)
if status.returncode:raise SystemExit(3)
os.execv(sys.executable,[sys.executable,'-B','/opt/biogenius-acceptance-20261025/accept.py','--code','/opt/biogenius-acceptance-20261025/code','--runtime','/opt/biogenius-acceptance-20261025/runtime','--cgroup',str(base),'--out','/var/lib/biogenius-acceptance-v46/result.json'])
