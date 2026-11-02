import os,json,pathlib
print(json.dumps({'jobId':os.environ.get('SLURM_JOB_ID'),'stepId':os.environ.get('SLURM_STEP_ID'),'pid':os.getpid()}))
print(pathlib.Path('/proc/self/cgroup').read_text())
for line in pathlib.Path('/proc/self/mountinfo').read_text().splitlines():
 if ' - cgroup ' in line or ' - cgroup2 ' in line: print(line)
for path in ['/etc/slurm/cgroup.conf','/etc/slurm-llnl/cgroup.conf']:
 try:
  lines=pathlib.Path(path).read_text().splitlines()
 except OSError:
  print(json.dumps({'configPath':path,'readable':False}));continue
 allowed={'CgroupPlugin','ConstrainCores','ConstrainRAMSpace','ConstrainSwapSpace','ConstrainDevices','AllowedRAMSpace','AllowedSwapSpace'}
 values={}
 for line in lines:
  line=line.split('#',1)[0].strip()
  if '=' in line:
   k,v=line.split('=',1)
   if k.strip() in allowed: values[k.strip()]=v.strip()
 print(json.dumps({'configPath':path,'readable':True,'values':values}))
