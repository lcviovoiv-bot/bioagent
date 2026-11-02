"""Independent encoding vector only; this is NOT the worker authorization implementation."""
import hashlib
import json
from pathlib import Path

vector = json.loads(Path(__file__).with_name('approved-content-vector.json').read_text(encoding='utf-8'))
keys = ('schema', 'runId', 'revisionId', 'revision', 'userId', 'projectId', 'inputHash', 'planDigest', 'budgetDigest', 'modelPolicyDigest', 'executionPolicyDigest', 'imageDigest', 'inputs', 'outputs')
manifest = {key: vector['manifest'][key] for key in keys}
manifest['inputs'] = [{key: item[key] for key in ('fileId', 'sizeBytes', 'sha256')} for item in manifest['inputs']]
canonical = json.dumps(manifest, ensure_ascii=True, separators=(',', ':'))
assert canonical == vector['canonical']
digest = hashlib.sha256(('bioagent-approved-content-v1\n' + canonical).encode('utf-8')).hexdigest()
assert digest == vector['digest']
print('Python / TypeScript approved-content encoding matches:', digest)
