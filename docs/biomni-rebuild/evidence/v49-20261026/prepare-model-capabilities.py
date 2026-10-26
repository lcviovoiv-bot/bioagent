"""Root-only preparation; values stay in protected files, never stdout."""
from pathlib import Path
import json
import os
import secrets

root = Path('/opt/biogenius-acceptance-20261026/private')
state = Path('/var/lib/private/biogenius-acceptance-v46')
if os.geteuid() != 0 or root.is_symlink() or state.is_symlink():
    raise SystemExit('private_operator_context_required')
source = json.loads((root / 'provider-source.json').read_text())
key = next((source.get(name) for name in ('apiKey', 'api_key', 'key', 'DEEPSEEK_API_KEY')
            if isinstance(source.get(name), str) and len(source[name]) >= 20), None)
if key is None:
    raise SystemExit('provider_source_shape_invalid')
model = source.get('model', 'deepseek-flash')
if not isinstance(model, str) or not 1 <= len(model) <= 80:
    raise SystemExit('provider_source_model_invalid')
capability, rpc_token = secrets.token_hex(32), secrets.token_hex(32)

def write_private(path, value, uid=0):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as output:
        output.write(value)
    os.chown(path, uid, uid)

write_private(root / 'provider.json', json.dumps(dict(apiKey=key, clientToken=capability, model=model, allowedModels=[model])))
write_private(state / 'v49-broker-client.json', json.dumps(dict(baseUrl='http://127.0.0.1:18792/v1', token=capability, model=model)), 63952)
write_private(state / 'v49-rpc-token.txt', rpc_token + '\n', 63952)
print(json.dumps(dict(status='prepared', model=model, providerKeyPrinted=False, controllerHasOnlyClientCapability=True)))
