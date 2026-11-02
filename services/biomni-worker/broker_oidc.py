"""OIDC issuer for the preprod GCP Workload Identity Federation provider.

Default-off. Discovery and JWKS are served only for the agreed issuer
``https://broker-preprod.bioagent.cloud`` after an owner-only P-256 key loads.
Subject tokens are minted for the configured ``sub`` only. The public gateway
must not proxy the mint path; direct loopback callers must present a separate
mint token. This module does not call STS or KMS and does not enable A1.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import stat
import sys
import time
from dataclasses import dataclass

ISSUER = 'https://broker-preprod.bioagent.cloud'
# JWT aud configured on pool biogenius-preprod / provider broker-runtime.
OIDC_AUDIENCE = (
    'https://iam.googleapis.com/projects/81413412308/locations/global/'
    'workloadIdentityPools/biogenius-preprod/providers/broker-runtime'
)
# STS token-exchange audience. Distinct from OIDC_AUDIENCE; never placed in JWT aud.
STS_AUDIENCE = (
    '//iam.googleapis.com/projects/81413412308/locations/global/'
    'workloadIdentityPools/biogenius-preprod/providers/broker-runtime'
)
DISCOVERY_PATH = '/.well-known/openid-configuration'
JWKS_PATH = '/.well-known/jwks.json'
MINT_PATH = '/internal/oidc/token'
AUTHORIZE_PATH = '/oidc/authorize'

_SUBJECT = re.compile(r'[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z')
_KID = re.compile(r'[A-Za-z0-9][A-Za-z0-9._-]{0,63}\Z')
_TTL = re.compile(r'[1-9][0-9]{0,3}\Z')
_MINT_TOKEN = re.compile(rb'[A-Za-z0-9._~+/=-]{32,256}\Z')
_JWT = re.compile(r'[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\Z')
_FORWARDED = ('X-Forwarded-For', 'X-Forwarded-Proto', 'X-Forwarded-Host', 'Forwarded', 'X-Real-IP')
_P256_N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
_DEFAULT_TTL = 300


class _Off(Exception):
    """Issuer is not active. Callers must not include paths or key material."""


@dataclass(frozen=True, eq=False)
class _Material:
    kid: str
    private_key: object
    jwks: dict
    subject: str | None
    ttl: int
    mint_token: bytes | None

    def __repr__(self) -> str:
        return f'_Material(kid={self.kid!r}, subject_set={self.subject is not None}, ttl={self.ttl})'


def discovery_document() -> dict:
    """Public metadata. Implicit ``id_token`` only, so no token endpoint is advertised."""
    return {
        'issuer': ISSUER,
        'jwks_uri': ISSUER + JWKS_PATH,
        'authorization_endpoint': ISSUER + AUTHORIZE_PATH,
        'response_types_supported': ['id_token'],
        'subject_types_supported': ['public'],
        'id_token_signing_alg_values_supported': ['ES256'],
        'claims_supported': ['iss', 'sub', 'aud', 'exp', 'iat', 'nbf', 'jti'],
        'scopes_supported': ['openid'],
    }


def load(env: dict[str, str] | None = None) -> _Material | None:
    env = os.environ if env is None else env
    try:
        return _load(env)
    except _Off:
        return None


def mint_subject_token(material: _Material, now: int) -> str:
    if material.subject is None or type(now) is not int or now < 0:
        raise _Off()
    if material.ttl < 60 or material.ttl > 600 or now > 4_000_000_000 - material.ttl:
        raise _Off()
    header = {'alg': 'ES256', 'kid': material.kid, 'typ': 'JWT'}
    payload = {
        'aud': OIDC_AUDIENCE,
        'exp': now + material.ttl,
        'iat': now,
        'iss': ISSUER,
        'jti': secrets.token_urlsafe(16),
        'nbf': now,
        'sub': material.subject,
    }
    signing = (_b64(_dumps(header)) + '.' + _b64(_dumps(payload))).encode('ascii')
    ec, hashes, _serialization, utils = _crypto()
    der = material.private_key.sign(signing, ec.ECDSA(hashes.SHA256()))
    token = signing.decode('ascii') + '.' + _b64(_raw_es256(der, utils))
    if not _JWT.fullmatch(token):
        raise _Off()
    return token


def handle_http(handler, method: str) -> bool:
    """Serve discovery, JWKS, or the loopback mint path. Return False for other routes."""
    if handler.path not in (DISCOVERY_PATH, JWKS_PATH, MINT_PATH):
        return False
    try:
        _handle(handler, method)
    except Exception:
        # Do not print the traceback: library errors can echo submitted key material.
        handler.close_connection = True
    return True


def write_subject_token(destination: Path) -> None:
    """Mint as the key owner and install a mode-0600 file. Does not print the token."""
    if os.name != 'posix':
        raise _Off()
    material = load()
    if material is None or material.subject is None:
        raise _Off()
    token = mint_subject_token(material, _now())
    _install_token(destination, token)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description='Write a short-lived WIF subject token to a local file')
    parser.add_argument('--write-token', required=True, type=Path)
    args = parser.parse_args(argv)
    try:
        write_subject_token(args.write_token)
    except _Off:
        print('broker_oidc_unavailable', file=sys.stderr)
        return 2
    return 0


def _handle(handler, method: str) -> None:
    material = load()
    if material is None:
        _send(handler, 404, {'error': 'broker_route_not_found'}, 'no-store')
        return
    if handler.path == DISCOVERY_PATH:
        if method != 'GET':
            _send(handler, 404, {'error': 'broker_route_not_found'}, 'no-store')
            return
        _send(handler, 200, discovery_document(), 'public, max-age=300')
        return
    if handler.path == JWKS_PATH:
        if method != 'GET':
            _send(handler, 404, {'error': 'broker_route_not_found'}, 'no-store')
            return
        _send(handler, 200, material.jwks, 'public, max-age=300')
        return
    if method != 'POST' or _from_gateway(handler) or material.subject is None or material.mint_token is None:
        _send(handler, 404, {'error': 'broker_route_not_found'}, 'no-store')
        return
    if not _authorized(handler, material.mint_token):
        _send(handler, 403, {'error': 'broker_controller_token_invalid'}, 'no-store')
        return
    if not _empty_body(handler):
        _send(handler, 400, {'error': 'broker_request_invalid'}, 'no-store')
        return
    try:
        token = mint_subject_token(material, _now())
    except _Off:
        _send(handler, 404, {'error': 'broker_route_not_found'}, 'no-store')
        return
    _send(handler, 200, {
        'expires_in': material.ttl,
        'issued_token_type': 'urn:ietf:params:oauth:token-type:jwt',
        'token': token,
        'token_type': 'Bearer',
    }, 'no-store')


def _load(env: dict[str, str]) -> _Material | None:
    issuer = env.get('BROKER_OIDC_ISSUER', '').strip()
    if not issuer:
        return None
    if issuer != ISSUER:
        raise _Off()
    audience = env.get('BROKER_WIF_AUDIENCE', '').strip()
    if audience and audience != OIDC_AUDIENCE:
        raise _Off()
    kid = env.get('BROKER_OIDC_SIGNING_KID', '').strip()
    if not _KID.fullmatch(kid):
        raise _Off()
    ttl = _ttl(env.get('BROKER_OIDC_TOKEN_TTL_SECONDS', ''))
    subject_raw = env.get('BROKER_OIDC_SUBJECT', '').strip()
    subject = None
    if subject_raw:
        if not _SUBJECT.fullmatch(subject_raw):
            raise _Off()
        subject = subject_raw
    key_path = _required_path(env, 'BROKER_OIDC_SIGNING_KEY_FILE')
    previous = _previous(env, kid, key_path)
    private = _load_private(_read_restricted(key_path))
    public = private.public_key()
    keys = [_jwk(public, kid)]
    if previous is not None:
        prev_kid, prev_path = previous
        if prev_path == key_path:
            raise _Off()
        keys.append(_jwk(_load_public(_read_restricted(prev_path)), prev_kid))
    mint_token = _mint_token(env, key_path, previous)
    return _Material(kid, private, {'keys': keys}, subject, ttl, mint_token)


def _ttl(raw: str) -> int:
    text = raw.strip()
    if not text:
        return _DEFAULT_TTL
    if not _TTL.fullmatch(text):
        raise _Off()
    value = int(text)
    if not 60 <= value <= 600:
        raise _Off()
    return value


def _previous(env: dict[str, str], kid: str, key_path: Path) -> tuple[str, Path] | None:
    prev_kid = env.get('BROKER_OIDC_PREVIOUS_KID', '').strip()
    prev_raw = env.get('BROKER_OIDC_PREVIOUS_PUBLIC_KEY_FILE', '').strip()
    if not prev_kid and not prev_raw:
        return None
    if not prev_kid or not prev_raw or not _KID.fullmatch(prev_kid) or prev_kid == kid:
        raise _Off()
    path = _as_path(prev_raw)
    if path == key_path:
        raise _Off()
    return prev_kid, path


def _mint_token(env: dict[str, str], key_path: Path, previous: tuple[str, Path] | None) -> bytes | None:
    """Mint gate only. A bad token file leaves discovery up and mint off."""
    raw_path = env.get('BROKER_OIDC_MINT_TOKEN_FILE', '').strip()
    if not raw_path:
        return None
    try:
        path = _as_path(raw_path)
        if path == key_path or (previous is not None and path == previous[1]):
            return None
        data = _read_restricted(path, 512)
        if data.endswith(b'\n'):
            data = data[:-1]
        if data.endswith(b'\r'):
            data = data[:-1]
        if not _MINT_TOKEN.fullmatch(data):
            return None
        return data
    except _Off:
        return None


def _required_path(env: dict[str, str], name: str) -> Path:
    raw = env.get(name, '').strip()
    if not raw:
        raise _Off()
    return _as_path(raw)


def _as_path(raw: str) -> Path:
    if '\x00' in raw or len(raw) > 4096:
        raise _Off()
    path = Path(raw)
    if not path.is_absolute():
        raise _Off()
    return path


def _read_restricted(path: Path, limit: int = 4096) -> bytes:
    if os.name != 'posix' or not hasattr(os, 'geteuid') or not path.is_absolute():
        raise _Off()
    try:
        parent = path.parent.lstat()
    except OSError:
        raise _Off() from None
    if (stat.S_ISLNK(parent.st_mode) or not stat.S_ISDIR(parent.st_mode)
            or stat.S_IMODE(parent.st_mode) & 0o022 or parent.st_uid not in (os.geteuid(), 0)):
        raise _Off()
    flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_CLOEXEC', 0)
    try:
        fd = os.open(path, flags)
    except OSError:
        raise _Off() from None
    try:
        info = os.fstat(fd)
        current = path.lstat()
        if (not stat.S_ISREG(info.st_mode) or stat.S_ISLNK(current.st_mode) or info.st_nlink != 1
                or info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) not in (0o400, 0o600)
                or (info.st_dev, info.st_ino) != (current.st_dev, current.st_ino)
                or info.st_size <= 0 or info.st_size > limit):
            raise _Off()
        raw = os.read(fd, limit + 1)
        if len(raw) != info.st_size:
            raise _Off()
        return raw
    except OSError:
        raise _Off() from None
    finally:
        os.close(fd)


def _crypto():
    try:
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives.asymmetric import utils
    except ImportError:
        raise _Off() from None
    return ec, hashes, serialization, utils


def _load_private(pem: bytes):
    if b'ENCRYPTED' in pem:
        raise _Off()
    ec, _hashes, serialization, _utils = _crypto()
    try:
        key = serialization.load_pem_private_key(pem, password=None)
    except (ValueError, TypeError):
        raise _Off() from None
    if not isinstance(key, ec.EllipticCurvePrivateKey) or not isinstance(key.curve, ec.SECP256R1):
        raise _Off()
    return key


def _load_public(pem: bytes):
    if b'PRIVATE' in pem or b'ENCRYPTED' in pem:
        raise _Off()
    ec, _hashes, serialization, _utils = _crypto()
    try:
        key = serialization.load_pem_public_key(pem)
    except (ValueError, TypeError):
        raise _Off() from None
    if not isinstance(key, ec.EllipticCurvePublicKey) or not isinstance(key.curve, ec.SECP256R1):
        raise _Off()
    return key


def _jwk(public_key, kid: str) -> dict:
    ec, _hashes, _serialization, _utils = _crypto()
    if not isinstance(public_key.curve, ec.SECP256R1):
        raise _Off()
    numbers = public_key.public_numbers()
    try:
        x = numbers.x.to_bytes(32, 'big')
        y = numbers.y.to_bytes(32, 'big')
    except OverflowError:
        raise _Off() from None
    jwk = {'alg': 'ES256', 'crv': 'P-256', 'kid': kid, 'kty': 'EC', 'use': 'sig', 'x': _b64(x), 'y': _b64(y)}
    if set(jwk) != {'alg', 'crv', 'kid', 'kty', 'use', 'x', 'y'}:
        raise _Off()
    return jwk


def _raw_es256(der: bytes, utils) -> bytes:
    r, s = utils.decode_dss_signature(der)
    if s > _P256_N // 2:
        s = _P256_N - s
    if not (1 <= r < _P256_N and 1 <= s <= _P256_N // 2):
        raise _Off()
    return r.to_bytes(32, 'big') + s.to_bytes(32, 'big')


def _now() -> int:
    value = time.time()
    if type(value) not in (int, float):
        raise _Off()
    now = int(value)
    if now < 1_700_000_000 or now > 4_000_000_000:
        raise _Off()
    return now


def _from_gateway(handler) -> bool:
    address = getattr(handler, 'client_address', None)
    peer = address[0] if address else ''
    if peer not in {'127.0.0.1', '::1'}:
        return True
    headers = handler.headers
    for name in _FORWARDED:
        if headers.get_all(name):
            return True
    return False


def _authorized(handler, expected: bytes) -> bool:
    auth = handler.headers.get_all('Authorization') or []
    if len(auth) != 1 or not isinstance(auth[0], str) or not auth[0].startswith('Bearer ') or len(auth[0]) > 512:
        return False
    presented = auth[0][7:].encode('utf-8', 'surrogateescape')
    return hmac.compare_digest(hashlib.sha256(presented).digest(), hashlib.sha256(expected).digest())


def _empty_body(handler) -> bool:
    if handler.headers.get('Transfer-Encoding') is not None:
        return False
    lengths = handler.headers.get_all('Content-Length') or []
    if lengths in ([], ['0']):
        return True
    if len(lengths) != 1 or len(lengths[0]) > 4 or not lengths[0].isascii() or not lengths[0].isdecimal():
        return False
    return int(lengths[0]) == 0


def _send(handler, status: int, payload: dict, cache: str) -> None:
    raw = _dumps(payload)
    handler.send_response(status)
    handler.send_header('Content-Type', 'application/json')
    handler.send_header('Cache-Control', cache)
    handler.send_header('X-Content-Type-Options', 'nosniff')
    handler.send_header('Content-Length', str(len(raw)))
    handler.send_header('Connection', 'close')
    handler.end_headers()
    handler.wfile.write(raw)
    handler.close_connection = True


def _dumps(value) -> bytes:
    return json.dumps(value, separators=(',', ':'), sort_keys=True).encode('utf-8')


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii')


def _install_token(destination: Path, token: str) -> None:
    if not _JWT.fullmatch(token) or len(token) > 8192:
        raise _Off()
    if not isinstance(destination, Path) or not destination.is_absolute():
        raise _Off()
    if destination.name in {'', '.', '..'} or destination.name.startswith('.') or '.tmp-' in destination.name:
        raise _Off()
    try:
        parent_info = destination.parent.lstat()
    except OSError:
        raise _Off() from None
    if (stat.S_ISLNK(parent_info.st_mode) or not stat.S_ISDIR(parent_info.st_mode)
            or parent_info.st_uid != os.geteuid() or stat.S_IMODE(parent_info.st_mode) & 0o022):
        raise _Off()
    real_parent = Path(os.path.realpath(destination.parent))
    if not _sink_allowed(real_parent):
        raise _Off()
    real_dest = real_parent / destination.name
    if real_dest in _sensitive_paths():
        raise _Off()
    try:
        current = destination.lstat()
    except FileNotFoundError:
        current = None
    except OSError:
        raise _Off() from None
    if current is not None and (stat.S_ISLNK(current.st_mode) or not stat.S_ISREG(current.st_mode)):
        raise _Off()
    tmp = destination.parent / f'.{destination.name}.{secrets.token_hex(8)}.tmp'
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_CLOEXEC', 0)
    try:
        fd = os.open(tmp, flags, 0o600)
        try:
            os.fchmod(fd, 0o600)
            payload = (token + '\n').encode('ascii')
            if os.write(fd, payload) != len(payload):
                raise _Off()
            os.fsync(fd)
        finally:
            os.close(fd)
        os.replace(tmp, destination)
    except OSError:
        _unlink_quiet(tmp)
        raise _Off() from None
    except _Off:
        _unlink_quiet(tmp)
        raise
    final = destination.lstat()
    if (stat.S_ISLNK(final.st_mode) or not stat.S_ISREG(final.st_mode)
            or stat.S_IMODE(final.st_mode) != 0o600 or final.st_nlink != 1):
        try:
            destination.unlink()
        except OSError:
            pass
        raise _Off()
    try:
        dirfd = os.open(destination.parent, os.O_RDONLY | getattr(os, 'O_DIRECTORY', 0) | getattr(os, 'O_CLOEXEC', 0))
        try:
            os.fsync(dirfd)
        finally:
            os.close(dirfd)
    except OSError:
        pass


def _unlink_quiet(path: Path) -> None:
    try:
        if path.exists():
            path.unlink()
    except OSError:
        pass


def _sink_allowed(real_parent: Path) -> bool:
    run = Path('/run').resolve()
    if real_parent != run and real_parent.is_relative_to(run):
        info = real_parent.lstat()
        if info.st_uid == os.geteuid() and not (stat.S_IMODE(info.st_mode) & 0o022):
            return True
    extra = os.environ.get('BROKER_OIDC_TOKEN_SINK_DIR', '').strip()
    if not extra or extra == '/' or '\x00' in extra:
        return False
    root = Path(extra)
    if not root.is_absolute() or root.is_symlink():
        return False
    try:
        info = root.lstat()
        real_root = root.resolve(strict=True)
    except OSError:
        return False
    if (stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode) or real_root in {Path('/'), run}
            or info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) & 0o022):
        return False
    return real_parent == real_root or real_parent.is_relative_to(real_root)


def _sensitive_paths() -> set[Path]:
    found = set()
    for name in ('BROKER_OIDC_SIGNING_KEY_FILE', 'BROKER_OIDC_MINT_TOKEN_FILE',
                 'BROKER_OIDC_PREVIOUS_PUBLIC_KEY_FILE'):
        raw = os.environ.get(name, '').strip()
        if not raw:
            continue
        try:
            found.add(Path(os.path.realpath(raw)))
        except OSError:
            continue
    return found


if __name__ == '__main__':
    raise SystemExit(main())
