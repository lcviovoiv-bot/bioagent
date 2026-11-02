"""Generate a synthetic public interoperability fixture; never persist its private key."""
import base64
import json
from pathlib import Path
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, utils

root = Path(__file__).parent
payload = json.loads((root / 'execution-ticket-vector.json').read_text(encoding='utf-8'))['expected']
payload['kid'] = 'python-fixture-key'
payload['jti'] = 'python-fixture-ticket'
key = ec.generate_private_key(ec.SECP256R1())
raw = json.dumps(payload, ensure_ascii=True, separators=(',', ':')).encode('utf-8')
signed = b'BAEG2.' + base64.urlsafe_b64encode(raw).rstrip(b'=')
der = key.sign(signed, ec.ECDSA(hashes.SHA256()))
r, s = utils.decode_dss_signature(der)
sig = r.to_bytes(32, 'big') + s.to_bytes(32, 'big')
token = signed.decode('ascii') + '.' + base64.urlsafe_b64encode(sig).rstrip(b'=').decode('ascii')
public = key.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo).decode('ascii')
(root / 'python-execution-ticket-vector.json').write_text(json.dumps({'publicKey': public, 'token': token, 'expected': payload, 'nowMs': 1500}, indent=2), encoding='utf-8')
print('Created synthetic Python-signed fixture with public key only.')
