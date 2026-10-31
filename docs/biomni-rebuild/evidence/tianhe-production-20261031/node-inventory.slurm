#!/bin/bash
#SBATCH --job-name=a1-node-inventory
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem=512M
#SBATCH --time=00:03:00
#SBATCH --output=a1-inventory-%j.log
set -u
umask 077
uname -m
printf 'node=%s job=%s\n' "$SLURMD_NODENAME" "$SLURM_JOB_ID"
command -v bwrap || true
ls -l /usr/bin/bwrap /bin/bwrap 2>/dev/null || true
cat /proc/self/cgroup
findmnt -rn -t cgroup2
for file in /sys/fs/cgroup/unified/cgroup.controllers /sys/fs/cgroup/unified/cgroup.subtree_control; do
  if [[ -r "$file" ]]; then printf '%s=' "$file"; cat "$file"; fi
done
unshare -Ur true
printf 'userns_exit=%s\n' "$?"
"$HOME/biomni-e1/mamba-root/envs/biomni_e1/bin/python" -B - <<'PY'
import importlib.metadata as m
import json, pathlib, os
names=['langchain','langchain-core','langchain-openai','langgraph','openai','httpx','numpy','biopython']
versions={}
for name in names:
 try: versions[name]=m.version(name)
 except m.PackageNotFoundError: versions[name]=None
print(json.dumps({'installedVersions':versions},sort_keys=True))
rel=None
for line in pathlib.Path('/proc/self/cgroup').read_text().splitlines():
 if line.startswith('0::'): rel=line[3:]
if rel:
 root=pathlib.Path('/sys/fs/cgroup/unified') / rel.lstrip('/')
 print(json.dumps({'currentV2Exists':root.exists(),'owned':root.exists() and root.stat().st_uid==os.getuid(),'writeable':os.access(root,os.W_OK)}))
 for name in ['cgroup.controllers','cgroup.subtree_control','cpu.max','memory.max','pids.max','cgroup.events']:
  try: print(name+'='+ (root/name).read_text().strip())
  except OSError: print(name+'=unavailable')
PY
