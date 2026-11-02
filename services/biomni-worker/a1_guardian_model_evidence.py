"""Canonical model evidence primitives. No default key, network or signing service."""
from __future__ import annotations
import base64
import hashlib
import json
import re
import os
import stat
import time
from pathlib import Path

DOMAIN = 'a1-model-evidence-v1'
MAX_SAFE = 9007199254740991
HEX = re.compile(r'[0-9a-f]{64}\Z')
DEFINITIONS = json.loads(Path(__file__).with_name('contracts-v3.json').read_text('utf-8-sig'))['definitions']

def _validate_tree(value):
    if value is None or type(value) is bool: return
    if type(value) is int:
        if abs(value) > MAX_SAFE: raise ValueError('unsafe_integer')
    elif type(value) is str:
        value.encode('utf-8', 'strict')
    elif type(value) is list:
        for item in value: _validate_tree(item)
    elif type(value) is dict:
        for key, item in value.items():
            if type(key) is not str or not key.isascii(): raise ValueError('non_ascii_key')
            _validate_tree(item)
    else: raise ValueError('unsupported_json_type')

def canonical(value):
    _validate_tree(value)
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('utf-8')

def _pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result: raise ValueError('duplicate_key')
        result[key] = value
    return result

def parse_canonical(raw):
    def integer(text):
        if text == '-0': raise ValueError('negative_zero')
        return int(text)
    def reject(_): raise ValueError('non_integer')
    value = json.loads(raw.decode('utf-8', 'strict'), object_pairs_hook=_pairs,
                       parse_int=integer, parse_float=reject, parse_constant=reject)
    if canonical(value) != raw: raise ValueError('non_canonical')
    return value

def digest(value): return hashlib.sha256(canonical(value)).hexdigest()
def sha(raw): return hashlib.sha256(raw).hexdigest()
def b64(raw): return base64.urlsafe_b64encode(raw).rstrip(b'=').decode('ascii')

def validate(name, value):
    """Exact structural validation; witness additionally enforces relational facts."""
    fields = DEFINITIONS[name]['exactFields']
    if type(value) is not dict or set(value) != set(fields): raise ValueError('fields_' + name)
    canonical(value)
    for key, spec in fields.items():
        item = value[key]
        if item is None and ('|null' in spec or spec == 'literal:null'): continue
        base = spec.removesuffix('|null')
        if base in DEFINITIONS: validate(base, item)
        elif base.startswith('literal:'):
            literal = base[8:]
            expected = {'1': 1, 'true': True, 'false': False}.get(literal, literal)
            if type(item) is not type(expected) or item != expected: raise ValueError(key)
        elif base.startswith('sha256') or base == 'hex32bytes':
            if type(item) is not str or not HEX.fullmatch(item): raise ValueError(key)
        elif base.startswith('safeInt'):
            if type(item) is not int or not (1 if '>=1' in base else 0) <= item <= MAX_SAFE: raise ValueError(key)
        elif base == 'integer':
            if type(item) is not int or abs(item) > MAX_SAFE: raise ValueError(key)
        elif base == 'boolean':
            if type(item) is not bool: raise ValueError(key)
        elif base == 'canonical positive decimal string':
            if type(item) is not str or not re.fullmatch(r'[1-9][0-9]*', item) or int(item) > MAX_SAFE: raise ValueError(key)
        elif base in ('id', 'fixed stable code'):
            if type(item) is not str or not 1 <= len(item) <= 256: raise ValueError(key)
        elif base == 'kind-specific FactsV1':
            validate({'allocation':'AllocationFactsV1','settled':'SettledFactsV1','reserved_unknown':'ReservedUnknownFactsV1','commit_unknown':'CommitUnknownFactsV1','proven_absent':'ProvenAbsentFactsV1'}[value['kind']], item)
        elif '|' in base:
            if item not in base.split('|'): raise ValueError(key)
        else: raise ValueError('unsupported_contract_type:' + base)
    if name=='ModelEvidenceV1':
        if value['identityDigest']!=digest(value['identity']):raise ValueError('identity_digest')
        generation=value['identity']['binding']['storageGeneration'];instance=value['journal']['journalInstanceId']
        for fact in _fact_refs(value):
            if fact['storageGeneration']!=generation or fact['journalInstanceId']!=instance:raise ValueError('journal_binding_mismatch')
            if fact['eventSequence']>value['journal']['eventSequence']:raise ValueError('journal_event_order')
    return value

def _fact_refs(value):
    if type(value) is dict:
        if value.get('journalSchemaId')=='a1-model-bridge-journal-v1':yield value
        else:
            for item in value.values():yield from _fact_refs(item)
    elif type(value) is list:
        for item in value:yield from _fact_refs(item)

def signing_input(envelope):
    validate('ModelEvidenceV1', envelope)
    raw = canonical(envelope)
    return (DOMAIN + '.' + b64(raw)).encode('ascii')

def proof_id(envelope): return sha(DOMAIN.encode() + b'\n' + canonical(envelope))

class EvidenceSignerUnavailable:
    def sign_observation(self, observation): raise RuntimeError('model_signer_custody_unavailable')

class WitnessEvidenceService:
    """Trusted parent-only readback/signing service. No arbitrary bytes sign API.

    Explicit key identity/fingerprint come from reviewed operator configuration;
    absent custody is an error, never auto-generated or fetched over a network.
    Node independently authenticates registry/current revocation/frozen principal.
    """
    def __init__(self, *, key_path=None, deployment_id=None, signer_id=None, kid=None, expected_spki_sha256=None):
        self._available=False
        if key_path is None:return
        if os.name!='posix':raise RuntimeError('model_signer_custody_unavailable')
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
        fd=os.open(key_path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
        try:
            info=os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_uid!=os.geteuid() or stat.S_IMODE(info.st_mode)!=0o600 or info.st_nlink!=1 or not 0<info.st_size<=8192:raise RuntimeError('model_signer_custody_invalid')
            raw=os.read(fd,8193)
        finally:os.close(fd)
        key=serialization.load_pem_private_key(raw,password=None)
        if type(key) is not Ed25519PrivateKey and not isinstance(key,Ed25519PrivateKey):raise RuntimeError('model_signer_algorithm')
        spki=key.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)
        if sha(spki)!=expected_spki_sha256:raise RuntimeError('model_signer_fingerprint')
        if any(type(item) is not str or not 1<=len(item)<=256 for item in (deployment_id,signer_id,kid)):raise ValueError('model_signer_identity')
        self._available=True;self._identity=dict(deploymentId=deployment_id,signerId=signer_id,kid=kid)
        # The signing key and signing closure are not exposed as instance methods.
        # Public closures always run the fixed real-source readback implementation.
        def sign_envelope(envelope):
            payload=signing_input(envelope)
            token=payload.decode('ascii')+'.'+b64(key.sign(payload))
            if len(token)>16384:raise RuntimeError('model_evidence_size')
            return {'token':token,'proofId':proof_id(envelope)}
        def allocation(journal,witness,request):
            return sign_envelope(WitnessEvidenceService.allocation_from_readback(self,journal,witness,request))
        def settled(journal,witness,request,delivery=None):
            return sign_envelope(WitnessEvidenceService.settled_from_readback(self,journal,witness,request,delivery))
        def reserved(journal,witness,request):
            return sign_envelope(WitnessEvidenceService.reserved_unknown_from_readback(self,journal,witness,request))
        def absent(bridge,request):
            return sign_envelope(WitnessEvidenceService.proven_absent_from_bridge(self,bridge,request))
        def uncertain(bridge,request):
            return sign_envelope(WitnessEvidenceService.commit_unknown_from_bridge(self,bridge,request))
        self.allocation_from_readback=allocation
        self.settled_from_readback=settled
        self.reserved_unknown_from_readback=reserved
        self.proven_absent_from_bridge=absent
        self.commit_unknown_from_bridge=uncertain

    def _envelope_from_readback(self, state, kind, facts, fact):
        """Build unsigned JSON only. This method cannot access the key or sign."""
        if not self._available:raise RuntimeError('model_signer_custody_unavailable')
        identity=state['identity']
        if identity['deploymentPin']['deploymentId']!=self._identity['deploymentId']:raise RuntimeError('model_signer_deployment')
        fact=max([fact,*_fact_refs(facts)],key=lambda item:item['eventSequence'])
        envelope=dict(schema=1,protocol=DOMAIN,alg='Ed25519',**self._identity,identity=identity,identityDigest=digest(identity),kind=kind,journal=fact,facts=facts,issuedAtMs=int(time.time()*1000))
        validate('ModelEvidenceV1',envelope)
        return envelope

    @staticmethod
    def _trusted_sources(journal,witness):
        from a1_guardian_model_journal import Journal
        from a1_model_ledger_witness import LedgerWitness
        if type(journal) is not Journal or type(witness) is not LedgerWitness:
            raise RuntimeError('model_witness_source_untrusted')
        witness.ledger._require_guardian_lease()

    def allocation_from_readback(self,journal,witness,request):
        self._trusted_sources(journal,witness)
        state=journal.read(request);identity=state['identity'];events=state['events']
        projection,_=witness.read(identity)
        if projection['presence']!='absent' or state['quarantined'] or set(events)!={'allocated'}:raise RuntimeError('allocation_readback_invalid')
        # Sequence >1 requires durable preceding proof links; not inferable from a boolean.
        previous=events['allocated']['payload'].get('previousCompletedProofId')
        if identity['sequence']>1 and previous is None:raise RuntimeError('allocation_prefix_proof_missing')
        allocation=dict(schema=1,identityDigest=digest(identity),allocated=True,fact=events['allocated']['fact'],previousCompletedProofId=previous)
        return self._envelope_from_readback(state,'allocation',dict(allocation=allocation,registrationDigest=identity['registrationDigest'],precedingSettledProjectionDigest=events['allocated']['payload'].get('precedingSettledProjectionDigest'),precedingDeliveryProofId=events['allocated']['payload'].get('precedingDeliveryProofId')),events['allocated']['fact'])

    def settled_from_readback(self,journal,witness,request,delivery=None):
        self._trusted_sources(journal,witness)
        if delivery is not None:raise RuntimeError('caller_delivery_forbidden')
        state=journal.read(request);events=state['events'];identity=state['identity']
        projection,response=witness.read(identity)
        if projection['presence']!='present' or projection['call']['status']!='settled' or 'sending_consumed' not in events:raise RuntimeError('settled_readback_invalid')
        sending=dict(schema=1,**events['sending_consumed']['payload'],state='sending_consumed',fact=events['sending_consumed']['fact'])
        facts=dict(ledger=projection,sending=sending,delivery=None)
        if 'delivery_received' in events:
            offer=events['delivery_offer'];receipt=events['delivery_received']
            raw_nonce=bytes.fromhex(offer['payload']['deliveryNonce'])
            expected=sha(b'a1-model-delivery-v1\0'+digest(identity).encode('ascii')+raw_nonce+response)
            if receipt['payload']['receiptDigest']!=expected or offer['payload']['responseSha256']!=sha(response):raise RuntimeError('delivery_readback_invalid')
            facts['delivery']=dict(schema=1,identityDigest=digest(identity),responseSha256=sha(response),responseBytes=len(response),offerFact=offer['fact'],receiptFact=receipt['fact'],nonceSha256=sha(raw_nonce),receiptDigest=expected,controllerSessionId=offer['payload']['controllerSessionId'],offerAttempts=1,state='received_no_replay')
        if 'quarantine' in DEFINITIONS['SettledFactsV1']['exactFields']:
            facts['quarantine']=state['quarantine']
        elif state['quarantined']:raise RuntimeError('settled_quarantine_contract_unavailable')
        latest=max(events.values(),key=lambda event:event['fact']['eventSequence'])['fact']
        return self._envelope_from_readback(state,'settled',facts,latest)

    def reserved_unknown_from_readback(self,journal,witness,request):
        self._trusted_sources(journal,witness)
        journal.quarantine(request,'reservation_unresolved')
        state=journal.read(request);identity=state['identity'];events=state['events']
        projection,_=witness.read(identity)
        if projection['presence']!='present' or projection['call']['status'] not in ('reserved','unknown','overrun'):raise RuntimeError('reserved_unknown_readback_invalid')
        sending=None
        if 'sending_consumed' in events:sending=dict(schema=1,**events['sending_consumed']['payload'],state='sending_consumed',fact=events['sending_consumed']['fact'])
        facts=dict(ledger=projection,sending=sending,responseSha256=None,quarantine=state['quarantine'])
        latest=max(events.values(),key=lambda event:event['fact']['eventSequence'])['fact']
        return self._envelope_from_readback(state,'reserved_unknown',facts,latest)

    def proven_absent_from_bridge(self,bridge,request):
        from a1_guardian_model_bridge import GuardianModelBridge
        if type(bridge) is not GuardianModelBridge:raise RuntimeError('model_bridge_source_untrusted')
        self._trusted_sources(bridge.journal,bridge.witness)
        projection,child=bridge.fence_never_armed(request)
        state=bridge.journal.read(request);event=state['events']['never_armed_barrier']
        barrier=dict(schema=1,**event['payload'],state='never_armed_barrier',fact=event['fact'])
        facts=dict(ledger=projection,allocationBarrier=barrier,child=child,quarantine=state['quarantine'])
        latest=max(state['events'].values(),key=lambda event:event['fact']['eventSequence'])['fact']
        return self._envelope_from_readback(state,'proven_absent',facts,latest)

    def commit_unknown_from_bridge(self,bridge,request):
        from a1_guardian_model_bridge import GuardianModelBridge
        from model_ledger import LedgerError
        import sqlite3
        if type(bridge) is not GuardianModelBridge:raise RuntimeError('model_bridge_source_untrusted')
        self._trusted_sources(bridge.journal,bridge.witness)
        state=bridge.barrier_never_armed(request)
        try:bridge.witness.read(state['identity'])
        except LedgerError as error:
            if error.code not in ('ledger_storage_unavailable','ledger_identity_unavailable'):raise
        except sqlite3.OperationalError:pass
        else:raise RuntimeError('commit_unknown_requires_unreadable_attempt')
        event=state['events']['never_armed_barrier']
        barrier=dict(schema=1,**event['payload'],state='never_armed_barrier',fact=event['fact'])
        facts=dict(ledger=None,allocationBarrier=barrier,quarantine=state['quarantine'])
        latest=max(state['events'].values(),key=lambda event:event['fact']['eventSequence'])['fact']
        return self._envelope_from_readback(state,'commit_unknown',facts,latest)

def verify_token(token, public_key):
    """Cryptographic parser only; registry/principal/window checks are the Node owner's job."""
    if type(token) is not str or len(token.encode('ascii')) > 16384: raise ValueError('token_size')
    parts = token.split('.')
    if len(parts) != 3 or parts[0] != DOMAIN: raise ValueError('domain')
    def decode(text):
        if not re.fullmatch(r'[A-Za-z0-9_-]+', text): raise ValueError('base64')
        raw = base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))
        if b64(raw) != text: raise ValueError('base64')
        return raw
    envelope = parse_canonical(decode(parts[1]))
    validate('ModelEvidenceV1', envelope)
    signature = decode(parts[2])
    if len(signature) != 64: raise ValueError('signature_length')
    public_key.verify(signature, signing_input(envelope))
    if envelope['identityDigest'] != digest(envelope['identity']): raise ValueError('identity_digest')
    return envelope
