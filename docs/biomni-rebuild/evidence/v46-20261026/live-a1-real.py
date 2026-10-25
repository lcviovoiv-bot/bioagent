from pathlib import Path
import os,sys,json,hashlib
sys.path.insert(0,'/opt/biogenius-acceptance-20261025/code/services/biomni-worker')
import sandbox_backend as b
import a1_control_runner as runner
root=Path('/sys/fs/cgroup/system.slice/biogenius-sandbox-acceptance-v46.service');state=Path('/var/lib/biogenius-acceptance-v46').resolve()
(root/'cgroup.subtree_control').write_text('+cpu +memory +pids')
base=b.SandboxConfig(root,Path('/opt/biogenius-acceptance-20261025/code/upstream/biomni'),Path('/opt/biogenius-acceptance-20261025/runtime/bin/python'),Path('/opt/biogenius-acceptance-20261025/runtime'),timeout_seconds=150,max_pids=32,bwrap_executable=Path('/opt/biogenius-acceptance-20261025/bin/bwrap'))
sequence='ACGTGCAAGTTC';expected=hashlib.sha256(sequence.encode()).hexdigest()
report={'scope':'bounded_real_model_official_a1_isolated_code_smoke','provider_called':True,'scientific_airway_acceptance':False,'production_flags_enabled':False,'completion_token_reservation_cap':8192,'model_request_cap':4}
try:
 result=runner.execute_controlled({'params':{'execution':'a1','goal':'Use one Python execution block with the hashlib standard library to compute the SHA256 hex digest of the exact ASCII DNA string ACGTGCAAGTTC. Print the computed digest, then return the observed digest in your solution. Do not guess or answer without executing code.'}},{'cpuSeconds':30,'memoryMb':384,'maxToolCalls':3},base,state/'client-real.json','00000000-0000-4000-8000-000000000047',1,state)
 report.update(status='passed' if 1<=result.get('toolCalls',0)<=3 and expected in result.get('text','').lower() else 'failed',result=result,expected_digest=expected)
except runner.SandboxError as e:report.update(status='failed',code=e.code)
report['leftover_run_cgroups']=[p.name for p in root.glob('run-*')]
if report['leftover_run_cgroups']:report['status']='failed'
(state/'a1-control-real-result.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report));raise SystemExit(0 if report['status']=='passed' else 1)
