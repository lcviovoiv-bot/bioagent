"""Discovery, JWKS, and loopback WIF subject tokens. Ephemeral keys only."""
from __future__ import annotations

import base64
import http.client
import json
import os
from pathlib import Path
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, utils
from cryptography.exceptions import InvalidSignature

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services/biomni-worker'))
import broker_oidc
import model_broker
import model_ledger as ledger
from ledgered_broker_http import ContextLimit, LedgeredHTTPServer, LedgeredService

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'services/biomni-worker/broker_oidc.py'
MINT = 'm' * 32
SUBJECT = 'broker-preprod-runtime'
KID = 'broker-preprod-1'
NOW = 1_800_000_000
ENV_NAMES = (
    'BROKER_OIDC_ISSUER', 'BROKER_OIDC_SIGNING_KEY_FILE', 'BROKER_OIDC_SIGNING_KID',
    'BROKER_OIDC_SUBJECT', 'BROKER_OIDC_TOKEN_TTL_SECONDS', 'BROKER_OIDC_MINT_TOKEN_FILE',
    'BROKER_OIDC_PREVIOUS_PUBLIC_KEY_FILE', 'BROKER_OIDC_PREVIOUS_KID', 'BROKER_WIF_AUDIENCE',
    'BROKER_OIDC_TOKEN_SINK_DIR', 'BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN',
)


def b64decode(part: str) -> bytes:
    return base64.urlsafe_b64decode(part + '=' * (-len(part) % 4))


def b64encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii')


def write_private(path: Path, key=None, mode=0o600):
    key = key or ec.generate_private_key(ec.SECP256R1())
    path.write_bytes(key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    path.chmod(mode)
    return key


def write_public(path: Path, key, mode=0o600) -> None:
    path.write_bytes(key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo))
    path.chmod(mode)


def verify_with_jwk(token: str, jwk: dict) -> dict:
    header_b, payload_b, sig_b = token.split('.')
    signature = b64decode(sig_b)
    if len(signature) != 64:
        raise AssertionError('signature length')
    r = int.from_bytes(signature[:32], 'big')
    s = int.from_bytes(signature[32:], 'big')
    if s > broker_oidc._P256_N // 2:
        raise AssertionError('high-S signature')
    x = int.from_bytes(b64decode(jwk['x']), 'big')
    y = int.from_bytes(b64decode(jwk['y']), 'big')
    public = ec.EllipticCurvePublicNumbers(x, y, ec.SECP256R1()).public_key()
    public.verify(utils.encode_dss_signature(r, s), f'{header_b}.{payload_b}'.encode('ascii'),
                  ec.ECDSA(hashes.SHA256()))
    return json.loads(b64decode(header_b)), json.loads(b64decode(payload_b))


class IssuerMaterialTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.root.chmod(0o700)
        self.key_path = self.root / 'signing.pem'
        self.key = write_private(self.key_path)
        self.mint_path = self.root / 'mint-token'
        self.mint_path.write_text(MINT + '\n')
        self.mint_path.chmod(0o600)
        self.env = {
            'BROKER_OIDC_ISSUER': broker_oidc.ISSUER,
            'BROKER_OIDC_SIGNING_KEY_FILE': str(self.key_path),
            'BROKER_OIDC_SIGNING_KID': KID,
            'BROKER_OIDC_SUBJECT': SUBJECT,
            'BROKER_WIF_AUDIENCE': broker_oidc.OIDC_AUDIENCE,
            'BROKER_OIDC_MINT_TOKEN_FILE': str(self.mint_path),
        }

    def tearDown(self):
        self.temp.cleanup()

    def load(self, **updates):
        env = {name: '' for name in ENV_NAMES}
        env.update(self.env)
        env.update(updates)
        with patch.dict(os.environ, env, clear=False):
            return broker_oidc.load()

    def test_disabled_without_issuer_and_rejects_any_other_issuer(self):
        blank = {name: '' for name in ENV_NAMES}
        with patch.dict(os.environ, blank, clear=False):
            self.assertIsNone(broker_oidc.load())
        self.assertIsNone(self.load(BROKER_OIDC_ISSUER='https://other.example'))
        self.assertIsNone(self.load(BROKER_OIDC_SIGNING_KEY_FILE='relative.pem'))
        self.assertIsNone(self.load(BROKER_WIF_AUDIENCE=broker_oidc.STS_AUDIENCE))
        self.assertIsNone(self.load(BROKER_OIDC_SIGNING_KID='bad kid'))
        self.assertIsNone(self.load(BROKER_OIDC_SUBJECT='bad/subject'))
        self.assertIsNone(self.load(BROKER_OIDC_TOKEN_TTL_SECONDS='601'))
        self.assertIsNone(self.load(BROKER_OIDC_TOKEN_TTL_SECONDS='59'))

    def test_key_must_be_owner_only_regular_p256(self):
        self.key_path.chmod(0o640)
        self.assertIsNone(self.load())
        self.key_path.chmod(0o400)
        material = self.load()
        self.assertEqual(material.kid, KID)
        self.assertEqual(material.jwks['keys'][0]['alg'], 'ES256')
        link = self.root / 'link.pem'
        link.symlink_to(self.key_path)
        self.assertIsNone(self.load(BROKER_OIDC_SIGNING_KEY_FILE=str(link)))
        other = self.root / 'hard.pem'
        os.link(self.key_path, other)
        self.assertIsNone(self.load())
        other.unlink()
        self.key_path.chmod(0o600)
        open_dir = self.root / 'open'
        open_dir.mkdir()
        open_dir.chmod(0o777)
        loose = open_dir / 'key.pem'
        write_private(loose)
        self.assertIsNone(self.load(BROKER_OIDC_SIGNING_KEY_FILE=str(loose)))
        encrypted = self.key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
            serialization.BestAvailableEncryption(b'test-password'))
        self.key_path.write_bytes(encrypted)
        self.key_path.chmod(0o600)
        self.assertIsNone(self.load())
        write_private(self.key_path, ec.generate_private_key(ec.SECP384R1()))
        self.assertIsNone(self.load())

    def test_discovery_shape_jwks_and_jwt_claims(self):
        material = self.load(BROKER_OIDC_TOKEN_TTL_SECONDS='600')
        document = broker_oidc.discovery_document()
        self.assertEqual(set(document), {
            'issuer', 'jwks_uri', 'authorization_endpoint', 'response_types_supported',
            'subject_types_supported', 'id_token_signing_alg_values_supported',
            'claims_supported', 'scopes_supported',
        })
        self.assertEqual(document['issuer'], broker_oidc.ISSUER)
        self.assertEqual(document['jwks_uri'], broker_oidc.ISSUER + '/.well-known/jwks.json')
        self.assertEqual(document['response_types_supported'], ['id_token'])
        self.assertEqual(document['subject_types_supported'], ['public'])
        self.assertEqual(document['id_token_signing_alg_values_supported'], ['ES256'])
        self.assertIn('sub', document['claims_supported'])
        self.assertNotIn('token_endpoint', document)
        self.assertTrue(document['authorization_endpoint'].endswith('/oidc/authorize'))
        self.assertNotIn('internal', document['authorization_endpoint'])
        jwk = material.jwks['keys'][0]
        self.assertEqual(set(jwk), {'alg', 'crv', 'kid', 'kty', 'use', 'x', 'y'})
        self.assertEqual(len(b64decode(jwk['x'])), 32)
        self.assertNotIn(b'PRIVATE', json.dumps(material.jwks).encode())
        first = broker_oidc.mint_subject_token(material, NOW)
        second = broker_oidc.mint_subject_token(material, NOW)
        self.assertNotEqual(first, second)
        self.assertNotIn('=', first)
        header, payload = verify_with_jwk(first, jwk)
        self.assertEqual(set(header), {'alg', 'kid', 'typ'})
        self.assertEqual(header['alg'], 'ES256')
        self.assertNotIn('crit', header)
        self.assertEqual(payload['iss'], broker_oidc.ISSUER)
        self.assertEqual(payload['aud'], broker_oidc.OIDC_AUDIENCE)
        self.assertNotEqual(payload['aud'], broker_oidc.STS_AUDIENCE)
        self.assertEqual(payload['sub'], SUBJECT)
        self.assertEqual(payload['iat'], NOW)
        self.assertEqual(payload['nbf'], NOW)
        self.assertEqual(payload['exp'] - payload['iat'], 600)
        self.assertLessEqual(payload['exp'] - payload['iat'], 600)
        parts = first.split('.')
        signature = bytearray(b64decode(parts[2]))
        signature[0] ^= 0x01
        tampered = f'{parts[0]}.{parts[1]}.{b64encode(bytes(signature))}'
        with self.assertRaises(InvalidSignature):
            verify_with_jwk(tampered, jwk)

    def test_previous_public_key_is_published_and_not_used_to_sign(self):
        previous = ec.generate_private_key(ec.SECP256R1())
        previous_path = self.root / 'previous.pem'
        write_public(previous_path, previous)
        material = self.load(
            BROKER_OIDC_PREVIOUS_PUBLIC_KEY_FILE=str(previous_path),
            BROKER_OIDC_PREVIOUS_KID='broker-preprod-0')
        kids = [key['kid'] for key in material.jwks['keys']]
        self.assertEqual(kids, [KID, 'broker-preprod-0'])
        token = broker_oidc.mint_subject_token(material, NOW)
        verify_with_jwk(token, material.jwks['keys'][0])
        with self.assertRaises(InvalidSignature):
            verify_with_jwk(token, material.jwks['keys'][1])
        private_path = self.root / 'previous-private.pem'
        write_private(private_path, previous)
        self.assertIsNone(self.load(
            BROKER_OIDC_PREVIOUS_PUBLIC_KEY_FILE=str(private_path),
            BROKER_OIDC_PREVIOUS_KID='broker-preprod-0'))
        self.assertIsNone(self.load(BROKER_OIDC_PREVIOUS_KID='broker-preprod-0'))

    def test_missing_subject_or_mint_token_keeps_discovery_material(self):
        self.assertIsNotNone(self.load(BROKER_OIDC_SUBJECT='').jwks)
        self.assertIsNone(self.load(BROKER_OIDC_SUBJECT='').subject)
        self.mint_path.chmod(0o644)
        material = self.load()
        self.assertIsNotNone(material.jwks)
        self.assertIsNone(material.mint_token)
        self.mint_path.chmod(0o600)

    def test_cli_writes_a_private_file_and_refuses_overrides(self):
        sink = self.root / 'sink'
        sink.mkdir(mode=0o700)
        destination = sink / 'wif-subject-token'
        env = self.child_env({'BROKER_OIDC_TOKEN_SINK_DIR': str(sink)})
        proc = subprocess.run(
            [sys.executable, str(SCRIPT), '--write-token', str(destination)],
            env=env, capture_output=True, check=False)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(proc.stdout, b'')
        text = destination.read_text()
        self.assertTrue(text.endswith('\n'))
        self.assertNotIn(text.strip().encode(), proc.stderr)
        self.assertEqual(stat.S_IMODE(destination.lstat().st_mode), 0o600)
        self.assertFalse(destination.is_symlink())
        self.assertEqual(list(sink.glob('.*tmp')), [])
        header, payload = verify_with_jwk(text.strip(), self.load().jwks['keys'][0])
        self.assertEqual(header['kid'], KID)
        self.assertEqual(payload['sub'], SUBJECT)
        refused = subprocess.run(
            [sys.executable, str(SCRIPT), '--write-token', str(destination), '--subject', 'admin'],
            env=env, capture_output=True, check=False)
        self.assertNotEqual(refused.returncode, 0)
        self.assertNotIn(b'eyJ', refused.stdout + refused.stderr)
        outside = Path(self.temp.name + '-outside')
        outside.mkdir(mode=0o700)
        self.addCleanup(lambda: outside.rmdir() if outside.exists() else None)
        with patch.dict(os.environ, env, clear=False):
            with self.assertRaises(broker_oidc._Off):
                broker_oidc.write_subject_token(outside / 'token')
            self.assertFalse((outside / 'token').exists())
            link_target = sink / 'keep'
            link_target.write_text('keep')
            link = sink / 'linked-token'
            link.symlink_to(link_target)
            with self.assertRaises(broker_oidc._Off):
                broker_oidc.write_subject_token(link)
            self.assertEqual(link_target.read_text(), 'keep')
            before = self.key_path.read_bytes()
            with self.assertRaises(broker_oidc._Off):
                broker_oidc.write_subject_token(self.key_path)
            self.assertEqual(self.key_path.read_bytes(), before)

    def child_env(self, extra: dict[str, str]) -> dict[str, str]:
        env = {name: '' for name in ENV_NAMES}
        for name in ('PATH', 'HOME', 'LANG', 'LD_LIBRARY_PATH'):
            if os.environ.get(name):
                env[name] = os.environ[name]
        env.update(self.env)
        env.update(extra)
        return env

    def test_module_does_not_call_sts_or_enable_a1(self):
        text = SCRIPT.read_text()
        self.assertNotIn('cloudkms', text)
        self.assertNotIn('sts.googleapis.com', text)
        self.assertNotIn('BIOGENIUS_A1_ENABLED', text)
        self.assertNotIn('urlopen', text)
        nginx = (ROOT / 'deploy/broker/nginx-broker-preprod.conf').read_text()
        mint = nginx.split('location = /internal/oidc/token', 1)[1].split('location', 1)[0]
        self.assertIn('return 404', mint)
        self.assertNotIn('proxy_pass', mint)
        self.assertIn('location = /.well-known/openid-configuration', nginx)
        self.assertIn('location = /.well-known/jwks.json', nginx)
        self.assertEqual(nginx.count('proxy_pass http://127.0.0.1:18791;'), 3)


class HttpIssuerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        root = Path(cls.temp.name)
        root.chmod(0o700)
        cls.key_path = root / 'signing.pem'
        cls.key = write_private(cls.key_path)
        cls.mint_path = root / 'mint-token'
        cls.mint_path.write_text(MINT + '\n')
        cls.mint_path.chmod(0o600)
        cls.env = {
            'BROKER_OIDC_ISSUER': broker_oidc.ISSUER,
            'BROKER_OIDC_SIGNING_KEY_FILE': str(cls.key_path),
            'BROKER_OIDC_SIGNING_KID': KID,
            'BROKER_OIDC_SUBJECT': SUBJECT,
            'BROKER_WIF_AUDIENCE': broker_oidc.OIDC_AUDIENCE,
            'BROKER_OIDC_MINT_TOKEN_FILE': str(cls.mint_path),
        }
        db = root / 'ledger.sqlite3'
        cls.ledger = ledger.ModelLedger(db)
        inner = model_broker.ModelBroker(model_broker.BrokerConfig(
            'synthetic-private-api-key-123456789', 'synthetic-global-token-12345678901234567890',
            'deepseek-chat', frozenset({'deepseek-chat'}), max_completion_tokens=8),
            lambda *_: (_ for _ in ()).throw(AssertionError('provider transport is not used')))
        cls.server = LedgeredHTTPServer(('127.0.0.1', 0), LedgeredService(
            cls.ledger, inner, (ContextLimit('deepseek-chat', 'synthetic-context-v1', 64),)))
        cls.thread = threading.Thread(target=cls.server.serve_forever, kwargs={'poll_interval': 0.01})
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=5)
        cls.temp.cleanup()

    def use(self, **updates):
        env = {name: '' for name in ENV_NAMES}
        env.update(self.env)
        env.update(updates)
        return patch.dict(os.environ, env, clear=False)

    def request(self, method: str, path: str, body: bytes | None = None, headers: dict | None = None):
        connection = http.client.HTTPConnection(*self.server.server_address, timeout=5)
        connection.request(method, path, body, headers or {})
        response = connection.getresponse()
        result = response.status, response.read(), {key.lower(): value for key, value in response.getheaders()}
        connection.close()
        return result

    def test_default_off_and_other_routes_still_fail_closed(self):
        with self.use(BROKER_OIDC_ISSUER='', BROKER_OIDC_SIGNING_KEY_FILE='', BROKER_OIDC_SIGNING_KID='',
                      BROKER_OIDC_SUBJECT='', BROKER_WIF_AUDIENCE='', BROKER_OIDC_MINT_TOKEN_FILE=''):
            for path in ('/.well-known/openid-configuration', '/.well-known/jwks.json', '/internal/oidc/token'):
                status, body, _headers = self.request('GET', path)
                self.assertEqual(status, 404, path)
                self.assertNotIn(b'eyJ', body)
            status, body, _headers = self.request('GET', '/v1/approved-runs/run-a/revisions/rev-1/usage')
            self.assertNotEqual(status, 200)
            self.assertNotIn(b'jwks_uri', body)
        self.assertFalse(broker_oidc.handle_http(type('H', (), {'path': '/.well-known/jwks.json?x=1'})(), 'GET'))

    def test_public_documents_and_loopback_mint_claims(self):
        with self.use(), patch('broker_oidc.time.time', return_value=NOW):
            status, body, headers = self.request('GET', '/.well-known/openid-configuration')
            self.assertEqual(status, 200)
            self.assertEqual(headers.get('cache-control'), 'public, max-age=300')
            document = json.loads(body)
            self.assertEqual(document['issuer'], broker_oidc.ISSUER)
            self.assertEqual(document['jwks_uri'], broker_oidc.ISSUER + '/.well-known/jwks.json')
            self.assertNotIn('token_endpoint', document)
            self.assertNotIn(b'PRIVATE', body)
            status, body, _headers = self.request('GET', '/.well-known/jwks.json')
            self.assertEqual(status, 200)
            jwks = json.loads(body)
            self.assertNotIn('"d"', body.decode())
            status, body, headers = self.request(
                'POST', '/internal/oidc/token', b'', {'Authorization': 'Bearer ' + MINT})
            self.assertEqual(status, 200)
            self.assertEqual(headers.get('cache-control'), 'no-store')
            minted = json.loads(body)
            self.assertEqual(minted['expires_in'], 300)
            self.assertEqual(minted['token_type'], 'Bearer')
            header, payload = verify_with_jwk(minted['token'], jwks['keys'][0])
            self.assertEqual(header['alg'], 'ES256')
            self.assertEqual(payload['iss'], broker_oidc.ISSUER)
            self.assertEqual(payload['aud'], broker_oidc.OIDC_AUDIENCE)
            self.assertEqual(payload['sub'], SUBJECT)
            self.assertEqual(payload['exp'] - payload['iat'], 300)
            self.assertLessEqual(payload['exp'] - payload['iat'], 600)

    def test_mint_is_not_world_open(self):
        with self.use(), patch('broker_oidc.time.time', return_value=NOW):
            status, body, _headers = self.request('POST', '/internal/oidc/token', b'')
            self.assertEqual(status, 403)
            self.assertNotIn('token', json.loads(body))
            self.assertNotIn(b'eyJ', body)
            status, body, _headers = self.request('GET', '/internal/oidc/token')
            self.assertEqual(status, 404)
            self.assertNotIn(b'eyJ', body)
            status, body, _headers = self.request(
                'POST', '/internal/oidc/token', b'',
                {'Authorization': 'Bearer ' + MINT, 'X-Forwarded-For': '203.0.113.8'})
            self.assertEqual(status, 404)
            self.assertNotIn('token', json.loads(body))
            status, body, _headers = self.request(
                'POST', '/internal/oidc/token', b'',
                {'Authorization': 'Bearer ' + MINT, 'X-Forwarded-Proto': 'https'})
            self.assertEqual(status, 404)
            close = 'c' * 32
            with self.use(BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN=close):
                status, body, _headers = self.request(
                    'POST', '/internal/oidc/token', b'', {'Authorization': 'Bearer ' + close})
            self.assertEqual(status, 403)
            self.assertNotIn(b'eyJ', body)
            status, body, _headers = self.request(
                'POST', '/internal/oidc/token', b'{"sub":"admin"}',
                {'Authorization': 'Bearer ' + MINT, 'Content-Type': 'application/json'})
            self.assertEqual(status, 400)
            self.assertNotIn(b'eyJ', body)
            status, raw = self.raw_post(b'Transfer-Encoding: chunked\r\n', b'0\r\n\r\n')
            self.assertEqual(status, 400)
            self.assertNotIn(b'eyJ', raw)
            with self.use(BROKER_OIDC_MINT_TOKEN_FILE=''):
                status, body, _headers = self.request(
                    'POST', '/internal/oidc/token', b'', {'Authorization': 'Bearer ' + MINT})
                self.assertEqual(status, 404)
                self.assertNotIn(b'eyJ', body)
                status, body, _headers = self.request('GET', '/.well-known/jwks.json')
                self.assertEqual(status, 200)

    def raw_post(self, extra: bytes, payload: bytes) -> tuple[int, bytes]:
        sock = socket.create_connection(self.server.server_address, timeout=5)
        request = (
            b'POST /internal/oidc/token HTTP/1.1\r\nHost: localhost\r\n'
            b'Authorization: Bearer ' + MINT.encode() + b'\r\n' + extra + b'\r\n' + payload
        )
        sock.sendall(request)
        data = b''
        while b'\r\n\r\n' not in data:
            block = sock.recv(4096)
            if not block:
                break
            data += block
        sock.close()
        status = int(data.split(b' ', 2)[1])
        return status, data
