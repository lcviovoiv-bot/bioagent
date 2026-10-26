"""Collect non-secret scientific provenance, then revoke temporary credentials.

Both model/RPC units must already be stopped. Preserve original private audits;
publish only usage and actual execute-block code, never reasoning or headers.
"""
from pathlib import Path
import hashlib
import json
import os
import re

base = Path('/opt/biogenius-acceptance-20261026')
audit_root = Path('/var/lib/private/biogenius-model-acceptance-v49')
public = base / 'scientific-public-evidence'
public.mkdir(mode=0o755, exist_ok=True)
summary = []
for name in ('audit.jsonl', 'audit-nonthinking.jsonl', 'audit-r-discovery.jsonl'):
    path = audit_root / name
    rows = [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []
    calls = []
    for index, row in enumerate(rows, 1):
        response = row['response']
        choice = response['choices'][0]
        usage = response.get('usage')
        calls.append({'finishReason': choice.get('finish_reason'), 'usage': usage,
            'thinkingDisabled': name != 'audit.jsonl', 'requestSha256': hashlib.sha256(json.dumps(row['request'], sort_keys=True).encode()).hexdigest()})
        if name == 'audit-r-discovery.jsonl':
            text = choice['message'].get('content', '')
            for part, code in enumerate(re.findall(r'<execute>(.*?)</execute>', text, re.S), 1):
                (public / f'generated-execution-{index}-{part}.txt').write_text(code.strip() + '\n')
    summary.append({'audit': name, 'successfulResponses': len(rows), 'calls': calls})
(public / 'model-usage-summary.json').write_text(json.dumps(summary, indent=2) + '\n')
private = base / 'private'
removed = []
for name in ('provider-source.json', 'provider.json', 'provider-nonthinking.json', 'provider-r-discovery.json'):
    path = private / name
    if path.is_symlink():
        raise RuntimeError('unexpected_credential_symlink')
    if path.exists():
        path.unlink()
        removed.append(name)
state = Path('/var/lib/private/biogenius-acceptance-v46')
for name in ('v49-broker-client.json', 'v49-rpc-token.txt'):
    path = state / name
    if path.is_symlink():
        raise RuntimeError('unexpected_capability_symlink')
    if path.exists():
        path.unlink()
        removed.append(name)
(public / 'credential-revocation.json').write_text(json.dumps({'temporaryFilesRemoved': removed,
    'originalTianheCredentialUntouched': True, 'credentialContentsPublished': False}, indent=2) + '\n')
print(json.dumps({'usageReceiptsCollected': len(summary), 'temporaryCredentialsRemoved': len(removed)}))
