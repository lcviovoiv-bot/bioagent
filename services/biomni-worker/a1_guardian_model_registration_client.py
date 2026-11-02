"""Trusted model registration only: no ledger provisioning or provider send."""
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import math
import re
import time
from a1_node_grant_client import _deny, _HASH, _ID, strict_json, holder_body, conservative_deadline
from a1_model_registration import binding_digest, registration_digest, canonical, LEDGER_SCHEMA_ID
from model_ledger import ModelLedger, Approval, RateCard

PIN_FIELDS = frozenset(('schema','deploymentId','configVersion','configHash','ledgerSchemaId',
                       'ledgerInstanceId','contextRegistryDigest','providerProfileDigest'))
REGISTER_FIELDS = frozenset(('ledgerInstanceId','registrationDigest','modelPolicyHash',
                            'approvedContentDigest','contextRegistryDigest','providerProfileDigest'))

@dataclass(frozen=True)
class ModelPolicySnapshot:
    """Validated private guardian snapshot; never supplied by RPC/controller JSON.

    Construction is a trusted in-process seam, not a cryptographic admission.
    This snapshot authorizes neither fresh ledger creation nor provider I/O.
    """
    reply_bytes: bytes
    reply_sha256: str
    lease_deadline: float

    def projection(self):
        require_fresh(self)
        return strict_json(self.reply_bytes)


def require_fresh(snapshot):
    if (type(snapshot) is not ModelPolicySnapshot or type(snapshot.reply_bytes) is not bytes
            or hashlib.sha256(snapshot.reply_bytes).hexdigest() != snapshot.reply_sha256
            or type(snapshot.lease_deadline) not in (int,float)
            or not math.isfinite(snapshot.lease_deadline) or time.monotonic() >= snapshot.lease_deadline): _deny()


def model_common(dispatch_id, envelope, binding):
    common = holder_body(envelope)
    try: binding_digest(binding)
    except (ValueError,TypeError,UnicodeError): _deny()
    if (dispatch_id != envelope['dispatchId'] or binding['dispatchId'] != dispatch_id
            or any(binding[k] != v for k,v in common.items())): _deny()
    return {**common, 'guardianGeneration': binding['guardianGeneration'],
            'storageGeneration': binding['storageGeneration']}


def validate_pin(pin):
    if (type(pin) is not dict or set(pin) != PIN_FIELDS or type(pin['schema']) is not int
            or pin['schema'] != 1 or pin['ledgerSchemaId'] != LEDGER_SCHEMA_ID
            or type(pin['configVersion']) is not int or not 1 <= pin['configVersion'] <= 9007199254740991
            or type(pin['deploymentId']) is not str or not _ID.fullmatch(pin['deploymentId'])): _deny()
    for key in ('configHash','ledgerInstanceId','contextRegistryDigest','providerProfileDigest'):
        if type(pin[key]) is not str or not _HASH.fullmatch(pin[key]): _deny()


def validate_policy(raw, binding, expected_input_hash, server_now, lease_until):
    if type(raw) is not str or len(raw.encode('utf-8','strict')) > 65536: _deny()
    if type(expected_input_hash) is not str or not _HASH.fullmatch(expected_input_hash): _deny()
    policy = strict_json(raw.encode('utf-8','strict'))
    fields={'schemaVersion','payer','runId','revisionId','revision','userId','projectId','inputHash',
            'configNamespace','configKey','configVersion','configHash','policy'}
    if (type(policy) is not dict or set(policy) != fields or type(policy['schemaVersion']) is not int
            or policy['schemaVersion'] != 1 or policy['payer'] != 'platform'
            or policy['configNamespace'] != 'model-routing' or policy['configKey'] != 'a1-platform-model-policy'
            or type(policy['configVersion']) is not int or not 1 <= policy['configVersion'] <= 9007199254740991
            or type(policy['configHash']) is not str or not _HASH.fullmatch(policy['configHash'])
            or policy['inputHash'] != expected_input_hash or type(policy['revision']) is not int
            or any(policy[k] != binding[k] for k in ('runId','revisionId','revision','userId','projectId'))): _deny()
    p = policy['policy']
    keys={'enabled','model','rateVersion','rateSource','inputMicrofenPerMillion','outputMicrofenPerMillion',
          'promptValidatorId','contextSource','validUntil','maxCostMicrofen','maxRequests','maxPromptTokens','maxCompletionTokens'}
    if type(p) is not dict or set(p) != keys or p['enabled'] is not True: _deny()
    for k in ('model','rateVersion','promptValidatorId'):
        if type(p[k]) is not str or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,127}',p[k]): _deny()
    for k in ('rateSource','contextSource'):
        if type(p[k]) is not str or not 1 <= len(p[k]) <= 500: _deny()
    for k in ('inputMicrofenPerMillion','outputMicrofenPerMillion','maxCostMicrofen','maxRequests','maxPromptTokens','maxCompletionTokens'):
        if type(p[k]) is not int or not (0 if 'PerMillion' in k else 1) <= p[k] <= 1000000000: _deny()
    quote=sum((p[t]*p[r]+999999)//1000000 for t,r in (('maxPromptTokens','inputMicrofenPerMillion'),('maxCompletionTokens','outputMicrofenPerMillion')))
    if not 0 < quote <= p['maxCostMicrofen']: _deny()
    if type(p['validUntil']) is not str or not re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z',p['validUntil']): _deny()
    try:
        expiry = datetime.strptime(p['validUntil'],'%Y-%m-%dT%H:%M:%S.%fZ').replace(tzinfo=timezone.utc)
        expiry_ms = int(expiry.timestamp()*1000)
    except (ValueError,OverflowError): _deny()
    if expiry_ms <= server_now or lease_until > expiry_ms: _deny()
    return policy


def validate_bootstrap(reply, expected_binding, expected_pin, expected_input_hash, started):
    try:
        validate_pin(expected_pin)
        expected_digest=binding_digest(expected_binding)
        fields={'schema','action','binding','bindingDigest','deploymentPin','policyJson','policyHash',
                'serverNowMs','leaseUntil','leaseDurationMs'}
        if (type(reply) is not dict or set(reply) != fields or type(reply['schema']) is not int
                or reply['schema'] != 1 or reply['action'] != 'model_policy'): _deny()
        validate_pin(reply['deploymentPin'])
        if (binding_digest(reply['binding']) != expected_digest or reply['binding'] != expected_binding
                or reply['bindingDigest'] != expected_digest or reply['deploymentPin'] != expected_pin
                or reply['policyHash'] != expected_binding['modelPolicyHash']): _deny()
        for key in ('serverNowMs','leaseUntil','leaseDurationMs'):
            if type(reply[key]) is not int or not 0 <= reply[key] <= 9007199254740991: _deny()
        if reply['leaseDurationMs'] != reply['leaseUntil']-reply['serverNowMs']: _deny()
        raw=reply['policyJson']
        validate_policy(raw, expected_binding, expected_input_hash, reply['serverNowMs'], reply['leaseUntil'])
        if hashlib.sha256(raw.encode('utf-8','strict')).hexdigest() != reply['policyHash']: _deny()
        deadline=conservative_deadline(started,reply['serverNowMs'],reply['leaseUntil'],max_duration_ms=30000)
        encoded=canonical(reply)
        return ModelPolicySnapshot(encoded,hashlib.sha256(encoded).hexdigest(),deadline)
    except (ValueError,TypeError,UnicodeError,KeyError,OverflowError): _deny()


def registration_body(dispatch_id, envelope, snapshot, ledger):
    require_fresh(snapshot)
    if type(ledger) is not ModelLedger: _deny()
    p=snapshot.projection(); b=p['binding']; pin=p['deploymentPin']
    common=model_common(dispatch_id,envelope,b)
    if ledger.guardian_identity()['ledgerInstanceId'] != pin['ledgerInstanceId']: _deny()
    metadata={'schema':1,'ledgerSchemaId':LEDGER_SCHEMA_ID,'ledgerInstanceId':pin['ledgerInstanceId'],
              'bindingDigest':p['bindingDigest'],'modelPolicyHash':p['policyHash'],
              'approvedContentDigest':b['approvedContentDigest'],'contextRegistryDigest':pin['contextRegistryDigest'],
              'providerProfileDigest':pin['providerProfileDigest']}
    expected={**metadata,'registrationDigest':registration_digest(metadata)}
    actual=ledger.guardian_registration_controller(b['runId'],str(b['revision']))
    if actual != expected: _deny()
    require_fresh(snapshot)
    return {**common,**{k:actual[k] for k in REGISTER_FIELDS}}


def register_committed_model(client, envelope, snapshot, ledger, approval, rate):
    """Commit/readback before HTTP; failure never creates/reinitializes a ledger.

    Caller supplies the existing sole ledger opened with the operator-pinned ID
    and its held broker lease. Capability/provider credentials never cross HTTP.
    """
    require_fresh(snapshot)
    if type(ledger) is not ModelLedger or type(approval) is not Approval or type(rate) is not RateCard: _deny()
    projection=snapshot.projection(); b=projection['binding']; pin=projection['deploymentPin']
    policy=strict_json(projection['policyJson'].encode('utf-8')); p=policy['policy']
    expected_approval=Approval(b['runId'],str(b['revision']),policy['inputHash'],p['model'],p['rateVersion'],
        p['maxCostMicrofen'],p['maxRequests'],p['maxPromptTokens'],p['maxCompletionTokens'],p['promptValidatorId'],b['approvedContentDigest'])
    expected_rate=RateCard(p['model'],p['rateVersion'],p['inputMicrofenPerMillion'],p['outputMicrofenPerMillion'])
    if approval != expected_approval or rate != expected_rate or ledger.guardian_identity()['ledgerInstanceId'] != pin['ledgerInstanceId']: _deny()
    model_common(b['dispatchId'],envelope,b)
    ledger.register_guardian(approval,rate,b,pin['contextRegistryDigest'],pin['providerProfileDigest'])
    return client.model_register(b['dispatchId'],envelope,snapshot,ledger)
