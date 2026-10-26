"""Retire the failed trial conservatively; prepare a distinct approved trial.

Run only after both acceptance units stop. Never refunds or resets the old
model reservation. No credential value is printed.
"""
from pathlib import Path
import json
import os
import secrets

root = Path('/opt/biogenius-acceptance-20261026/private')
state = Path('/var/lib/private/biogenius-acceptance-v46')
audit = Path('/var/lib/private/biogenius-model-acceptance-v49/audit-nonthinking.jsonl')
if os.geteuid() != 0:
    raise SystemExit('operator_required')
records = [json.loads(line) for line in audit.read_text().splitlines()]
retired = {'status': 'retired_unknown_reservation_held', 'maxRequestsReserved': 3,
           'completionTokensReserved': 6144, 'knownSuccessfulResponses': len(records),
           'knownUsage': [row['response'].get('usage') for row in records],
           'unloggedOutcomesAssumedReserved': True, 'oldCapabilityRevoked': True}
fd = os.open(root / 'retired-nonthinking-reservation.json', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, 'w') as output:
    json.dump(retired, output, indent=2)
source = json.loads((root / 'provider-source.json').read_text())
key = next(source[name] for name in ('apiKey', 'api_key', 'key', 'DEEPSEEK_API_KEY') if isinstance(source.get(name), str) and len(source[name]) >= 20)
model, token, rpc_token = source.get('model', 'deepseek-flash'), secrets.token_hex(32), secrets.token_hex(32)
def create(path, value, uid=0):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as output:
        output.write(value)
    os.chown(path, uid, uid)
create(root / 'provider-r-discovery.json', json.dumps({'apiKey': key, 'clientToken': token, 'model': model, 'allowedModels': [model]}))
client_tmp = state / 'v49-broker-client-next.json'
token_tmp = state / 'v49-rpc-token-next.txt'
create(client_tmp, json.dumps({'baseUrl': 'http://127.0.0.1:18792/v1', 'token': token, 'model': model}), 63952)
create(token_tmp, rpc_token + '\n', 63952)
os.replace(client_tmp, state / 'v49-broker-client.json')
os.replace(token_tmp, state / 'v49-rpc-token.txt')
print(json.dumps({'retiredReservationHeld': True, 'newCapabilityPrepared': True, 'newMaxRequests': 3, 'newCompletionEnvelope': 6144}))
