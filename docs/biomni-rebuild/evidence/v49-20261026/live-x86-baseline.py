"""One fixed independent baseline in the same isolated x86 runtime; no model."""
from pathlib import Path
import hashlib
import json
import os
import sys
import uuid

BASE = Path('/opt/biogenius-acceptance-20261025')
RROOT = Path('/opt/biogenius-acceptance-20261026/r-runtime')
sys.path.insert(0, str(BASE / 'v49-code/services/biomni-worker'))
from a1_sandbox_session import A1SandboxSession, SessionConfig
from sandbox_backend import SandboxConfig

state = Path('/var/lib/biogenius-acceptance-v46').resolve()
root = Path('/sys/fs/cgroup/system.slice/biogenius-sandbox-acceptance-v46.service')
assert os.getuid() == 63952 and root.stat().st_uid == os.getuid()
(root / 'cgroup.subtree_control').write_text('+cpu +memory +pids')
files = {'counts': BASE / 'v48-code/test-inputs/counts.tsv',
         'metadata': BASE / 'v48-code/test-inputs/metadata.tsv',
         'baseline': RROOT.parent / 'airway-baseline-v2.R'}
approved = {alias: (path, hashlib.sha256(path.read_bytes()).hexdigest()) for alias, path in files.items()}
base = SandboxConfig(root, BASE / 'code/upstream/biomni', BASE / 'runtime/bin/python', BASE / 'runtime',
                     timeout_seconds=600, max_pids=48, bwrap_executable=BASE / 'bin/bwrap')
config = SessionConfig(base, BASE / 'v49-code/services/biomni-worker/SOURCE.lock.json',
    approved_inputs=approved, rscript=RROOT / 'bin/Rscript', r_runtime_root=RROOT,
    session_wall_seconds=630, preserve_r_prefix=True)
output = state / ('baseline-x86-' + uuid.uuid4().hex)
output.mkdir(mode=0o700)
session = A1SandboxSession(config, {'cpuSeconds': 500, 'memoryMb': 1280, 'maxToolCalls': 1}, 'independent-x86-baseline')
report = {'scope': 'independent_x86_baseline_same_fixed_script', 'modelCalled': False,
          'inputHashes': {alias: item[1] for alias, item in approved.items()}}
try:
    result = session.execute('bash', '"$BIOMNI_RSCRIPT" --vanilla /inputs/baseline --counts /inputs/counts --metadata /inputs/metadata --outdir /work', 600)
    report['executionText'] = result['text']
    if 'baseline ok:' not in result['text'] or '[exit status' in result['text']:
        raise RuntimeError('independent_baseline_failed')
    for name in ('memory.peak', 'memory.events', 'cpu.stat', 'pids.peak'):
        report[name] = (session._cgroup / name).read_text()
    exported = session.export_artifacts(['airway_baseline_results.tsv', 'airway_baseline_significant.tsv',
        'airway_baseline_summary.tsv', 'baseline-session-info.txt'], output)
    report.update(status='passed', artifacts=exported['artifacts'], outputDir=str(output))
except Exception as error:
    report.update(status='failed', code=getattr(error, 'code', type(error).__name__))
finally:
    session.close()
report['leftoverCgroups'] = [path.name for path in root.glob('run-*')]
(state / 'x86-baseline-result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report), flush=True)
raise SystemExit(0 if report['status'] == 'passed' and not report['leftoverCgroups'] else 1)
