"""Bounded source/hook/capability probe: no agent.go(), model requests or installs."""
import importlib
import importlib.util
import json
import os
from pathlib import Path
import socket
import subprocess
import sys

root = Path(__file__).resolve().parent
source = Path.home() / 'biomni-e1/Biomni'
spec = importlib.util.spec_from_file_location('budget_probe_executor', root / 'services/biomni-worker/a1_executor.py')
executor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(executor)
result = {'node': socket.gethostname(), 'llm_inference': False, 'agent_go_called': False}
probe = subprocess.run(['unshare', '--user', '--map-root-user', 'true'], capture_output=True, timeout=5)
result['user_namespace_exit'] = probe.returncode
result['cgroup_root_writable'] = os.access('/sys/fs/cgroup', os.W_OK)
result['cgroup_membership'] = Path('/proc/self/cgroup').read_text().splitlines()
try:
    executor.verify_source_lock(source, root / 'services/biomni-worker/SOURCE.lock.json')
    result['source_lock'] = 'passed'
except RuntimeError:
    result['source_lock'] = 'mismatch'
if result['source_lock'] == 'passed':
    sys.path.insert(0, str(source))
    module = importlib.import_module('biomni.agent.a1')
    counter = executor.install_tool_call_counter(module, max_tool_calls=1)
    first = module.run_with_timeout(lambda: 7, timeout=3)
    result['first_call_returned_seven'] = first == 7
    try:
        module.run_with_timeout(lambda: 9, timeout=3)
        result['second_call_rejected'] = False
    except executor.ToolCallBudgetExceeded:
        result['second_call_rejected'] = True
    result['observed_calls'] = counter['count']
    result['hook_probe'] = 'passed' if result['first_call_returned_seven'] and result['second_call_rejected'] else 'failed'
else:
    result['hook_probe'] = 'blocked_source_lock_mismatch'
(root / 'results/real-source-probe.json').write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result))
raise SystemExit(0 if result['hook_probe'] == 'passed' else 1)
