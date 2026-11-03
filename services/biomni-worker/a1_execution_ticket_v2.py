"""Strict BAEG2 ticket verification; a valid signature is NOT an online claim.

Keys and expected values must come from independently trusted configuration and
control-plane state. This module does not load keys from ticket data, claim a
grant, start a process, or activate a backend. It intentionally supports only
V2 and P-256/SHA-256/P1363 signatures.
"""
from __future__ import annotations
import base64
import json
import re
from typing import Mapping

class TicketError(ValueError): pass

_KEYS=('version','action','issuer','audience','kid','jti','dispatchId','runId','revisionId','userId','projectId','approvedContentDigest','issuedAt','notBefore','expiresAt')
_EXPECT=('action','issuer','audience','dispatchId','runId','revisionId','userId','projectId','approvedContentDigest')
_ID=re.compile(r'[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}\Z');_HEX=re.compile(r'[0-9a-f]{64}\Z');_B64=re.compile(r'[A-Za-z0-9_-]+\Z');_SAFE=9007199254740991


def _decode(value):
    if not isinstance(value,str) or not _B64.fullmatch(value):raise TicketError('ticket_invalid')
    try:data=base64.urlsafe_b64decode(value+'='*((-len(value))%4))
    except (ValueError,TypeError):raise TicketError('ticket_invalid') from None
    if base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii')!=value:raise TicketError('ticket_invalid')
    return data


def verify_ticket(token:str, *, public_keys:Mapping[str,str], expected:Mapping[str,str], now_ms:int)->dict:
    """Verify canonical V2 signature, expected identities and bounded lifetime.

    A verified ticket must still be matched to a live, atomic online claim; it
    is never a local spawn permit. Existing holder recovery must not depend on
    ticket freshness. `public_keys` and `expected` must be trusted, not request
    fields; no production key loading or crypto dependency installation occurs.
    """
    if (not isinstance(token,str) or len(token)>8192 or type(now_ms) is not int or not 0<=now_ms<=_SAFE
        or not isinstance(public_keys,Mapping) or not isinstance(expected,Mapping) or set(expected)!=set(_EXPECT)):
        raise TicketError('ticket_invalid')
    parts=token.split('.')
    if len(parts)!=3 or parts[0]!='BAEG2':raise TicketError('ticket_invalid')
    raw=_decode(parts[1]);signature=_decode(parts[2])
    if len(signature)!=64:raise TicketError('ticket_invalid')
    try:
        def unique(pairs):
            out={}
            for k,v in pairs:
                if k in out:raise TicketError('ticket_invalid')
                out[k]=v
            return out
        payload=json.loads(raw.decode('utf-8','strict'),object_pairs_hook=unique,parse_constant=lambda _: (_ for _ in ()).throw(TicketError('ticket_invalid')))
    except (ValueError,UnicodeError,RecursionError):raise TicketError('ticket_invalid') from None
    if not isinstance(payload,dict) or tuple(payload)!=_KEYS:raise TicketError('ticket_invalid')
    if type(payload['version']) is not int or payload['version']!=2 or payload['action'] not in ('stage','execute'):raise TicketError('ticket_invalid')
    for k in ('issuer','audience','kid','jti','dispatchId','runId','revisionId','userId','projectId'):
        if not isinstance(payload[k],str) or not _ID.fullmatch(payload[k]):raise TicketError('ticket_invalid')
    if not isinstance(payload['approvedContentDigest'],str) or not _HEX.fullmatch(payload['approvedContentDigest']):raise TicketError('ticket_invalid')
    for k in ('issuedAt','notBefore','expiresAt'):
        if type(payload[k]) is not int or not 0<=payload[k]<=_SAFE:raise TicketError('ticket_invalid')
    if not (payload['issuedAt']<=payload['notBefore']<payload['expiresAt'] and payload['expiresAt']-payload['issuedAt']<=60000 and payload['issuedAt']<=now_ms and payload['notBefore']<=now_ms<payload['expiresAt']):raise TicketError('ticket_invalid')
    canonical=json.dumps(payload,ensure_ascii=True,separators=(',',':'),allow_nan=False).encode('ascii')
    if canonical!=raw or any(payload[k]!=expected[k] for k in _EXPECT):raise TicketError('ticket_invalid')
    pem=public_keys.get(payload['kid'])
    if not isinstance(pem,str) or len(pem)>16384:raise TicketError('ticket_invalid')
    try:
        from cryptography.hazmat.primitives import hashes,serialization
        from cryptography.hazmat.primitives.asymmetric import ec,utils
    except (ImportError,OSError):raise TicketError('verification_unavailable') from None
    try:
        key=serialization.load_pem_public_key(pem.encode('ascii'))
        if not isinstance(key,ec.EllipticCurvePublicKey) or not isinstance(key.curve,ec.SECP256R1):raise ValueError('invalid curve')
        der=utils.encode_dss_signature(int.from_bytes(signature[:32],'big'),int.from_bytes(signature[32:],'big'))
        key.verify(der,(parts[0]+'.'+parts[1]).encode('ascii'),ec.ECDSA(hashes.SHA256()))
    except Exception:raise TicketError('ticket_invalid') from None
    return payload
