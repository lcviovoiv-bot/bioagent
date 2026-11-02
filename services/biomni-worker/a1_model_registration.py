"""Public immutable model registration hashes. No capability or monetary ledger."""
import hashlib,json,re

LEDGER_SCHEMA_ID='model-ledger-guardian-v1'
BINDING_FIELDS=frozenset(('runId','revisionId','revision','userId','projectId','dispatchId',
    'executionId','instance','startNonce','epoch','guardianGeneration','storageGeneration',
    'requestDigest','approvedContentDigest','modelPolicyHash'))
REGISTRATION_FIELDS=frozenset(('schema','ledgerSchemaId','ledgerInstanceId','bindingDigest',
    'modelPolicyHash','approvedContentDigest','contextRegistryDigest','providerProfileDigest'))
_HEX=re.compile('[0-9a-f]{64}\\Z')

def canonical(value):
    return json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode('utf-8','strict')

def binding_digest(binding):
    if type(binding) is not dict or set(binding)!=BINDING_FIELDS:raise ValueError('model_binding_invalid')
    for key,value in binding.items():
        if key in ('revision','epoch'):
            if type(value) is not int or not 1<=value<=9007199254740991:raise ValueError('model_binding_invalid')
        elif type(value) is not str or not 1<=len(value)<=256:raise ValueError('model_binding_invalid')
        if key in ('guardianGeneration','storageGeneration','requestDigest','approvedContentDigest','modelPolicyHash') and not _HEX.fullmatch(value):
            raise ValueError('model_binding_invalid')
    return hashlib.sha256(canonical(binding)).hexdigest()

def registration_digest(metadata):
    if (type(metadata) is not dict or set(metadata)!=REGISTRATION_FIELDS
            or type(metadata['schema']) is not int or metadata['schema']!=1
            or metadata['ledgerSchemaId']!=LEDGER_SCHEMA_ID):raise ValueError('model_registration_invalid')
    for key,value in metadata.items():
        if key not in ('schema','ledgerSchemaId') and (type(value) is not str or not _HEX.fullmatch(value)):
            raise ValueError('model_registration_invalid')
    return hashlib.sha256(canonical(metadata)).hexdigest()
