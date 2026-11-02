"""Cross-language fixture check, NOT a production worker authorization adapter."""
import base64
import json
from pathlib import Path
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, utils

fixture = json.loads(Path(__file__).with_name('execution-ticket-vector.json').read_text(encoding='utf-8'))
prefix, body, signature = fixture['token'].split('.')
assert prefix == 'BAEG2'
def decode(s):
    result = base64.urlsafe_b64decode(s + '=' * (-len(s) % 4))
    assert base64.urlsafe_b64encode(result).rstrip(b'=').decode('ascii') == s
    return result
raw = decode(body)
payload = json.loads(raw.decode('utf-8', errors='strict'))
assert raw == json.dumps(payload, ensure_ascii=True, separators=(',', ':')).encode('utf-8')
assert payload == fixture['expected']
assert type(payload['version']) is int and payload['version'] == 2
for field in ('issuedAt', 'notBefore', 'expiresAt'):
    assert type(payload[field]) is int and 0 <= payload[field] <= 9007199254740991
assert payload['issuedAt'] <= payload['notBefore'] <= fixture['nowMs'] < payload['expiresAt']
assert payload['expiresAt'] - payload['issuedAt'] <= 60000
key = serialization.load_pem_public_key(fixture['publicKey'].encode('ascii'))
assert isinstance(key, ec.EllipticCurvePublicKey) and isinstance(key.curve, ec.SECP256R1)
sig = decode(signature)
assert len(sig) == 64
der = utils.encode_dss_signature(int.from_bytes(sig[:32], 'big'), int.from_bytes(sig[32:], 'big'))
key.verify(der, (prefix + '.' + body).encode('ascii'), ec.ECDSA(hashes.SHA256()))
print('Synthetic TypeScript ES256/P1363 execution ticket verified by Python; no production authorization exercised.')
