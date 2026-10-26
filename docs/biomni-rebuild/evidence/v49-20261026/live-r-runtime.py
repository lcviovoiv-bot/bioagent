"""Credential-free R startup/package probe inside the actual bounded session."""
from pathlib import Path
import json
import os
import sys
import time

BASE = Path('/opt/biogenius-acceptance-20261025')
RROOT = Path('/opt/biogenius-acceptance-20261026/r-runtime')
sys.path.insert(0, str(BASE / 'v49-code/services/biomni-worker'))
from a1_sandbox_session import A1SandboxSession, SessionConfig
from sandbox_backend import SandboxConfig

state = Path('/var/lib/biogenius-acceptance-v46').resolve()
root = Path('/sys/fs/cgroup/system.slice/biogenius-sandbox-acceptance-v46.service')
if os.getuid() != 63952 or root.stat().st_uid != os.getuid():
    raise SystemExit('unexpected_acceptance_identity')
(root / 'cgroup.subtree_control').write_text('+cpu +memory +pids')
config = SandboxConfig(root, BASE / 'code/upstream/biomni', BASE / 'runtime/bin/python', BASE / 'runtime',
                       timeout_seconds=120, max_pids=48, bwrap_executable=BASE / 'bin/bwrap')
session = A1SandboxSession(SessionConfig(config, BASE / 'v49-code/services/biomni-worker/SOURCE.lock.json',
    rscript=RROOT / 'bin/Rscript', r_runtime_root=RROOT, session_wall_seconds=150, preserve_r_prefix=True),
    {'cpuSeconds': 100, 'memoryMb': 768, 'maxToolCalls': 2}, 'r-startup')
report = {'scope': 'real_isolated_r_startup', 'providerCalled': False}
try:
    result = session.execute('r', '''suppressPackageStartupMessages(library(DESeq2))
suppressPackageStartupMessages(library(apeglm))
stopifnot(!dir.exists('/root'), Sys.getenv('OMP_NUM_THREADS') == '1', Sys.getenv('OPENBLAS_NUM_THREADS') == '1')
stopifnot(identical(list.files('/etc', all.files=TRUE, no..=TRUE), 'alternatives'),
          identical(list.files('/etc/alternatives', all.files=TRUE, no..=TRUE), 'which'),
          !dir.exists('/opt/biogenius-acceptance-20261026/private'),
          Sys.getenv('OPENAI_API_KEY') == '', Sys.getenv('DEEPSEEK_API_KEY') == '')
mounts <- strsplit(readLines('/proc/self/mountinfo'), ' ', fixed=TRUE)
for (prefix in c('/r-runtime', '/opt/biogenius-acceptance-20261026/r-runtime')) {
  stopifnot(any(vapply(mounts, function(m) m[5] == prefix && 'ro' %in% strsplit(m[6], ',', fixed=TRUE)[[1]], logical(1))))
  writable <- suppressWarnings(file.create(paste0(prefix, '/biogenius-write-probe')))
  stopifnot(!writable)
}
cat(paste0('R=',getRversion()), paste0('DESeq2=',packageVersion('DESeq2')),
    paste0('apeglm=',packageVersion('apeglm')),
    paste0('SummarizedExperiment=',packageVersion('SummarizedExperiment')),
    paste0('R_HOME=',R.home()), 'RuntimeReadonly=true', 'PrivateSiblingHidden=true', 'EtcOnlyWhich=true', sep='\n')''', 120)
    text = result['text']
    bash = session.execute('bash', 'test "$BIOMNI_RSCRIPT" = /r-runtime/bin/Rscript && command -v Rscript && "$BIOMNI_RSCRIPT" --version', 15)['text']
    report['bashRuntimeDiscovery'] = bash
    expected = ['R=4.5.3', 'DESeq2=1.50.2', 'apeglm=1.32.0', 'SummarizedExperiment=1.40.0']
    report.update(status='passed' if all(value in text for value in expected) and '[exit status' not in text and '/r-runtime/bin/Rscript' in bash and '4.5.3' in bash else 'failed', output=text)
    for name in ('memory.peak', 'memory.events', 'cpu.stat', 'pids.peak'):
        if session._cgroup is not None and (session._cgroup / name).is_file():
            report[name] = (session._cgroup / name).read_text()
except Exception as error:
    report.update(status='failed', code=getattr(error, 'code', type(error).__name__))
finally:
    session.close()
report['leftoverCgroups'] = [p.name for p in root.glob('run-*')]
if report['leftoverCgroups']:
    report['status'] = 'failed'
(state / 'r-startup-result.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report), flush=True)
raise SystemExit(0 if report['status'] == 'passed' else 1)
