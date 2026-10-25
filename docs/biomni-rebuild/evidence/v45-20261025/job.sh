#!/bin/bash
#SBATCH -p ft_test
#SBATCH -N 1
#SBATCH -n 1
#SBATCH -t 00:02:00
#SBATCH -o /vol8/home/hnyy_lc/v45-sandbox-d8523cdc/final/slurm-%j.log
set -u
cd /vol8/home/hnyy_lc/v45-sandbox-d8523cdc/final
export PATH="/vol8/home/hnyy_lc/v45-sandbox-d8523cdc/bin:/usr/bin:/bin"
export PYTHONDONTWRITEBYTECODE=1
PY=/vol8/home/hnyy_lc/biomni-e1/mamba-root/envs/biomni_e1/bin/python
"$PY" -B -m unittest discover -s tests -p 'test_sandbox*.py' -v > sandbox-tests.log 2>&1
printf 'sandbox_tests=%s\n' "$?"
"$PY" -B -m unittest discover -s tests -p 'test_a1_execution_limits.py' -v > limits-tests.log 2>&1
printf 'limits_tests=%s\n' "$?"
"$PY" -B services/biomni-worker/test_rpc.py > rpc-tests.log 2>&1
printf 'rpc_tests=%s\n' "$?"
/usr/bin/python3 -B scripts/biomni-audit/probe-tool-sandbox.py result.json > probe.log 2>&1
printf 'file_network_probe=%s\n' "$?"
"$PY" -B - <<'PY'
import importlib.util,json,sys,hashlib
from pathlib import Path
manifest=json.loads(Path('manifest-final.json').read_text())
assert all(hashlib.sha256(Path(f).read_bytes()).hexdigest()==v for f,v in manifest['files'].items())
s=importlib.util.spec_from_file_location('sandbox_backend',Path('services/biomni-worker/sandbox_backend.py'));m=importlib.util.module_from_spec(s);sys.modules[s.name]=m;s.loader.exec_module(m)
r={}
for name,root in [('unconfigured',None),('observed_v2_mount',Path('/sys/fs/cgroup/unified'))]:
 c=m.SandboxConfig(root,Path.home()/'biomni-e1/Biomni',Path(sys.executable),Path(sys.executable).parent.parent)
 try:r[name]=m.preflight(c)
 except m.SandboxError as e:r[name]={'ready':False,'code':e.code,'payload_started':False}
Path('preflight.json').write_text(json.dumps(r,indent=2)+'\n');print(json.dumps(r))
PY
