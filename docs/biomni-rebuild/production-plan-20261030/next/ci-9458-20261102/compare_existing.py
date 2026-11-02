import json
import re
from pathlib import Path

root = Path(r'E:\ResDomain\outputs\pr439-9458-node-log-audit-20261102')
old = Path(r'E:\ResDomain\outputs\pr439-c82eb8-node-log-audit-20261102\results\pr439-c82eb8-node.log')

def parse(path):
    lines = [re.sub(r'^\d{4}-\d\d-\d\dT\S+Z ', '', x) for x in path.read_text(encoding='utf-8-sig').splitlines()]
    failures = {}
    for i, line in enumerate(lines):
        m = re.match(r'^\s*not ok (\d+) - (.*)$', line)
        if not m:
            continue
        end = i + 1
        while end < len(lines) and lines[end].strip() != '...':
            end += 1
        block = lines[i:end + 1]
        if any("failureType: 'subtestsFailed'" in x for x in block):
            continue
        diag = [x for x in block[1:] if not re.match(r'^\s*duration_ms:', x)]
        normalized = [re.sub(r'((?:tests|services)/[^\s():]+\.tsx?):\d+:\d+', r'\1:<line>:<column>', x.strip()) for x in diag]
        failures[m.group(2)] = {'tapIndex': int(m.group(1)), 'logLine': i + 1, 'diagnostic': diag, 'normalizedDiagnostic': normalized}
    return failures

a = parse(old)
b = parse(root / 'pr439-9458-node-integration.log')
names = set(a) & set(b)
comparison = {
    'previousLeafFailures': len(a), 'currentLeafFailures': len(b),
    'removedFailureNames': sorted(set(a) - set(b)), 'newFailureNames': sorted(set(b) - set(a)),
    'sameNormalizedDiagnostics': sorted(n for n in names if a[n]['normalizedDiagnostic'] == b[n]['normalizedDiagnostic']),
    'changedNormalizedDiagnostics': sorted(n for n in names if a[n]['normalizedDiagnostic'] != b[n]['normalizedDiagnostic']),
    'currentFailureDetails': [{'name': n, **b[n]} for n in sorted(b)],
}
(root / 'failure-comparison-normalized.json').write_text(json.dumps(comparison, indent=2), encoding='utf-8')
print(json.dumps({k: comparison[k] for k in ('previousLeafFailures', 'currentLeafFailures', 'removedFailureNames', 'newFailureNames', 'sameNormalizedDiagnostics', 'changedNormalizedDiagnostics')}, ensure_ascii=False))
