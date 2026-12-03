"""Experimental approval snapshot verifier; never an approval authority.

Call only after authenticating a trusted control-plane grant and its approved
content binding. No production selector is registered by this module. Raw
plan/budget bytes are returned unchanged for consumption; do not reserialize.
"""
from __future__ import annotations
from dataclasses import dataclass
import hashlib
import hmac
import json
import math
import re
from a1_docker_policy import ResourceEnvelope, ContainerPolicyError

class SnapshotError(ValueError): pass

_SNAPSHOT_KEYS={'schema','runId','revisionId','revision','userId','projectId','inputHash','approvedPlanJson','approvedBudgetJson','planBytesSha256','budgetBytesSha256','planDigest','budgetDigest','modelPolicyDigest','imageDigest','executionPolicyJson','executionPolicyDigest','configNamespace','configKey','configVersion','configJson','configHash'}
_POLICY_KEYS={'schema','executorSelector','policyVersion','outputPolicyVersion','image','resources'}
_ENVELOPE_KEYS={'schema','configNamespace','configKey','configVersion','configHash','policy','outputLimits','planBytesSha256','budgetBytesSha256'}
_RESOURCES={'total_memory_mib','controller_memory_mib','payload_memory_mib','total_cpu_millis','controller_cpu_millis','payload_cpu_millis','cumulative_cpu_millis','pids','scratch_mib','wall_seconds'}
_LIMITS={'maxFiles':16,'maxFileBytes':16777216,'maxTotalBytes':33554432,'maxNameLength':128}
_HEX=re.compile(r'[a-f0-9]{64}\Z');_IDENT=re.compile(r'[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}\Z')
_IMAGE=re.compile(r'[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,240}@sha256:[a-f0-9]{64}\Z')
# 128 UTF-8 bytes, ASCII + Han/kana/Hangul: mirrors a1_sandbox_payload/session
# and a1_docker_frames. The frozen outputLimits.maxNameLength stays 128, which this
# byte cap always satisfies (1 byte per code point minimum).
_NAME=re.compile(r'[0-9A-Za-z\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af][0-9A-Za-z\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af._-]*\Z');_DEVICE=re.compile(r'^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)',re.I)
_MAX_NAME_BYTES=128
def _name_ok(name):
    if not isinstance(name,str) or '..' in name:return False
    try:size=len(name.encode('utf-8'))
    except UnicodeEncodeError:return False  # lone surrogate
    return size<=_MAX_NAME_BYTES and bool(_NAME.fullmatch(name))
_SAFE=9007199254740991

@dataclass(frozen=True)
class VerifiedPolicySnapshot:
    plan_bytes: bytes
    budget_bytes: bytes
    image: str
    resources: ResourceEnvelope
    output_names: tuple[str,...]
    execution_policy_digest: str


def _parse(raw):
    def unique(pairs):
        out={}
        for k,v in pairs:
            if k in out:raise SnapshotError('duplicate_json_key')
            out[k]=v
        return out
    def invalid(_):raise SnapshotError('invalid_json_number')
    if not isinstance(raw,str):raise SnapshotError('invalid_json')
    try:
        if len(raw.encode('utf-8','strict'))>1048576:raise SnapshotError('invalid_json')
        obj=json.loads(raw,object_pairs_hook=unique,parse_constant=invalid)
    except (ValueError,TypeError,UnicodeError,RecursionError):raise SnapshotError('invalid_json') from None
    if not isinstance(obj,dict):raise SnapshotError('invalid_json')
    return obj


def _int(v,lo,hi=_SAFE):
    if isinstance(v,bool) or not isinstance(v,(int,float)) or not lo<=v<=hi:raise SnapshotError('invalid_integer')
    if isinstance(v,float) and (not math.isfinite(v) or v!=int(v)):raise SnapshotError('invalid_integer')
    return int(v)


def _sha(raw):return hashlib.sha256(raw).hexdigest()
def _hash(v):
    if not isinstance(v,str) or not _HEX.fullmatch(v):raise SnapshotError('invalid_digest')
    return v

def _bytes(value):
    if not isinstance(value,str):raise SnapshotError('invalid_text')
    try:return value.encode('utf-8','strict')
    except UnicodeError:raise SnapshotError('invalid_utf8') from None


def _policy(raw,plan,budget):
    if not isinstance(raw,dict) or set(raw)!=_POLICY_KEYS:raise SnapshotError('policy_fields')
    if (_int(raw['schema'],1,1)!=1 or raw['executorSelector']!='a1-broker-docker-v1' or raw['policyVersion']!='a1-docker-policy-candidate-v1'
        or raw['outputPolicyVersion']!='a1-output-policy-candidate-v1' or not isinstance(raw['image'],str) or not _IMAGE.fullmatch(raw['image'])):raise SnapshotError('unsupported_policy')
    r=raw['resources']
    if not isinstance(r,dict) or set(r)!=_RESOURCES:raise SnapshotError('resource_fields')
    values={k:_int(r[k],1) for k in _RESOURCES}
    try:envelope=ResourceEnvelope(**values);envelope.validate()
    except (ContainerPolicyError,TypeError):raise SnapshotError('invalid_resources') from None
    p=_parse(plan);b=_parse(budget);params=p.get('params')
    if not isinstance(params,dict) or params.get('execution')!='a1':raise SnapshotError('invalid_plan')
    cpus=_int(p.get('cpus'),1);memory=_int(p.get('memMb'),1);seconds=_int(p.get('timeSec'),1)
    budget_cpu=_int(b.get('cpuSeconds'),1);budget_memory=_int(b.get('memoryMb'),1)
    # Executor semantic ceiling (Biomni recursion_limit) — mirrors
    # toolCallBudgetCeiling() in src/lib/agent/loop-budget.ts.
    _int(b.get('maxToolCalls'),1,500);_int(b.get('maxCostFen'),0)
    if cpus*seconds>budget_cpu or memory>budget_memory:raise SnapshotError('invalid_budget')
    if (envelope.total_memory_mib>memory or envelope.total_memory_mib>budget_memory or envelope.total_cpu_millis>cpus*1000
        or envelope.cumulative_cpu_millis>budget_cpu*1000 or envelope.cumulative_cpu_millis>cpus*seconds*1000
        or envelope.wall_seconds>seconds):raise SnapshotError('resources_exceed_approval')
    outputs=params.get('outputFiles')
    if outputs is None:outputs=[]
    if not isinstance(outputs,list) or len(outputs)>16:raise SnapshotError('invalid_outputs')
    seen=set()
    for name in outputs:
        if (not _name_ok(name) or not re.search(r'\.(csv|tsv|json|txt|png|pdf)\Z',name)
            or _DEVICE.match(name) or name.lower() in seen):raise SnapshotError('invalid_outputs')
        seen.add(name.lower())
    return envelope,tuple(outputs)


def verify_snapshot(snapshot,*,verified_binding,plan_bytes,budget_bytes,actual_policy):
    """Verify a candidate against caller-verified binding; not signature checking.

    `verified_binding` must be derived by a trusted verifier from a current,
    non-replayed grant. `actual_policy` must describe trusted launch settings,
    not payload/user input. OS enforcement, image provenance, model/accounting,
    approvals, revocation and cleanup require independent checks.
    """
    if not isinstance(snapshot,dict) or set(snapshot)!=_SNAPSHOT_KEYS:raise SnapshotError('snapshot_fields')
    if not isinstance(verified_binding,dict) or set(verified_binding)!={'runId','revisionId','revision','userId','projectId','inputHash','planDigest','budgetDigest','executionPolicyDigest','modelPolicyDigest','imageDigest'}:raise SnapshotError('binding_fields')
    if any(snapshot[k]!=v or (k=='revision' and (isinstance(v,bool) or not isinstance(v,(int,float)))) for k,v in verified_binding.items()):raise SnapshotError('binding_mismatch')
    for k in ('runId','revisionId','userId','projectId'):
        if not isinstance(snapshot[k],str) or not _IDENT.fullmatch(snapshot[k]):raise SnapshotError('binding_invalid')
    _int(snapshot['schema'],1,1);_int(snapshot['revision'],1)
    for k in ('inputHash','planBytesSha256','budgetBytesSha256','planDigest','budgetDigest','modelPolicyDigest','executionPolicyDigest','configHash'):_hash(snapshot[k])
    if snapshot['configNamespace']!='a1-execution' or snapshot['configKey']!='docker-policy':raise SnapshotError('config_binding')
    version=_int(snapshot['configVersion'],1)
    plan=_bytes(snapshot['approvedPlanJson']);budget=_bytes(snapshot['approvedBudgetJson']);config=_bytes(snapshot['configJson'])
    if not isinstance(plan_bytes,bytes) or not isinstance(budget_bytes,bytes) or not hmac.compare_digest(plan,plan_bytes) or not hmac.compare_digest(budget,budget_bytes):raise SnapshotError('approved_bytes_mismatch')
    if _sha(plan)!=snapshot['planBytesSha256'] or _sha(budget)!=snapshot['budgetBytesSha256'] or _sha(config)!=snapshot['configHash']:raise SnapshotError('approved_hash_mismatch')
    policy=_parse(snapshot['configJson']);envelope,names=_policy(policy,snapshot['approvedPlanJson'],snapshot['approvedBudgetJson'])
    if not isinstance(actual_policy,dict):raise SnapshotError('runtime_policy_mismatch')
    _policy(actual_policy,snapshot['approvedPlanJson'],snapshot['approvedBudgetJson'])
    if actual_policy!=policy:raise SnapshotError('runtime_policy_mismatch')
    image_digest=policy['image'][policy['image'].rfind('@')+1:]
    if snapshot['imageDigest']!=image_digest:raise SnapshotError('image_binding_mismatch')
    body=_parse(snapshot['executionPolicyJson'])
    if set(body)!=_ENVELOPE_KEYS:raise SnapshotError('envelope_mismatch')
    _int(body['schema'],1,1);_int(body['configVersion'],1)
    if not isinstance(body['outputLimits'],dict) or set(body['outputLimits'])!=set(_LIMITS):raise SnapshotError('envelope_mismatch')
    for k,v in _LIMITS.items():
        if _int(body['outputLimits'][k],v,v)!=v:raise SnapshotError('envelope_mismatch')
    _policy(body['policy'],snapshot['approvedPlanJson'],snapshot['approvedBudgetJson'])
    if body!={'schema':1,'configNamespace':'a1-execution','configKey':'docker-policy','configVersion':version,'configHash':snapshot['configHash'],'policy':policy,'outputLimits':_LIMITS,'planBytesSha256':snapshot['planBytesSha256'],'budgetBytesSha256':snapshot['budgetBytesSha256']}:raise SnapshotError('envelope_mismatch')
    # Envelope is restricted to ASCII keys/strings and safe integers above; JS
    # stable JSON and Python sorted compact JSON therefore have identical bytes.
    stable=json.dumps(body,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False).encode('utf-8')
    if _sha(stable)!=snapshot['executionPolicyDigest']:raise SnapshotError('execution_digest_mismatch')
    return VerifiedPolicySnapshot(plan,budget,policy['image'],envelope,names,snapshot['executionPolicyDigest'])
