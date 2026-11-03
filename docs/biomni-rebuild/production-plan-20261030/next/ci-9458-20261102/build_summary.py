import hashlib
import json
from pathlib import Path

root = Path(r'E:\ResDomain\outputs\pr439-9458-node-log-audit-20261102')
metadata = json.loads((root / 'run-metadata.json').read_text(encoding='utf-8'))
summary = {
    'runConclusion': metadata['runConclusion'],
    'jobs': {
        'node-integration': {
            'id': 125336264265, 'conclusion': 'failure',
            'groups': [
                {'group': 'Execution grant, approved-content and persistent runtime APIs', 'tests': 145, 'passed': 145, 'failed': 0, 'skipped': 0},
                {'group': 'Runtime watchdog, job cancel/reapprove and control-ledger loop', 'tests': 23, 'passed': 23, 'failed': 0, 'skipped': 0},
                {'group': 'Broad approval, execution outcome and artifact integration', 'tests': 300, 'passed': 288, 'failed': 12, 'skipped': 0},
            ],
            'total': {'tests': 468, 'passed': 456, 'failed': 12, 'skipped': 0},
        },
        'linux-contracts': {
            'id': 125336264112, 'conclusion': 'success',
            'focusedSixSuites': [
                {'name': 'test_a1_model_registration_contract.py', 'tests': 3, 'passed': 3, 'failed': 0},
                {'name': 'test_model_guardian_storage.py', 'tests': 16, 'passed': 16, 'failed': 0},
                {'name': 'test_model_prepared_wire.py', 'tests': 9, 'passed': 9, 'failed': 0},
                {'name': 'test_model_ledger_content_digest.py', 'tests': 8, 'passed': 8, 'failed': 0},
                {'name': 'test_model_ledger_ddl_recovery.py', 'tests': 3, 'passed': 3, 'failed': 0},
                {'name': 'test_a1_model_registration_client.py', 'tests': 15, 'passed': 15, 'failed': 0},
            ],
            'focusedSixSuiteTotals': {'tests': 54, 'passed': 54, 'failed': 0},
        },
    },
    'nodeFailureComparison': json.loads((root / 'failure-comparison-normalized.json').read_text(encoding='utf-8')),
}
(root / 'summary.json').write_text(json.dumps(summary, indent=2), encoding='utf-8')
lines = []
for name in ('pr439-9458-node-integration.log', 'pr439-9458-linux-contracts.log', 'run-metadata.json', 'summary.json', 'failure-comparison.json', 'failure-comparison-normalized.json'):
    data = (root / name).read_bytes()
    lines.append(f'{hashlib.sha256(data).hexdigest()}  {name}')
(root / 'artifact-sha256.txt').write_text('\n'.join(lines) + '\n', encoding='utf-8')
print((root / 'summary.json').read_text(encoding='utf-8'))
print((root / 'artifact-sha256.txt').read_text(encoding='utf-8'))
