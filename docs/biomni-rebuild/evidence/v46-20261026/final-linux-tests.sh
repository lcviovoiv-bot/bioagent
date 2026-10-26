#!/bin/bash
set -eu
cd /opt/biogenius-acceptance-20261025/code
OUT=/var/lib/biogenius-acceptance-v46
export PYTHONDONTWRITEBYTECODE=1
export OPENBLAS_NUM_THREADS=1
PY=/opt/biogenius-acceptance-20261025/runtime/bin/python
"$PY" -B - <<'PY'
import json,hashlib
from pathlib import Path
m=json.loads(Path('v46-source-manifest.json').read_text())
assert all(hashlib.sha256(Path(f).read_bytes()).hexdigest()==v for f,v in m['files'].items())
print('verified_source_commit='+m['commit'])
PY
for pattern in test_sandbox*.py test_a1_control*.py test_a1_sandbox_session.py test_model_broker.py test_a1_execution_limits.py; do
 "$PY" -B -m unittest discover -s tests -p "$pattern" -v > "$OUT/final-$pattern.log" 2>&1
 tail -5 "$OUT/final-$pattern.log"
done
"$PY" -B services/biomni-worker/test_rpc.py > "$OUT/final-old-rpc.log" 2>&1
tail -5 "$OUT/final-old-rpc.log"
