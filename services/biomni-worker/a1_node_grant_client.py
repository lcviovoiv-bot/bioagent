"""Node authority client for the trusted guardian/supervisor process only.

This module has no environment, RPC bearer, payload credential or fixture fallback.
The low-privilege RPC imports only a1_authorized_dispatch, never this client.
"""
from dataclasses import dataclass
import http.client
import json
import os
from pathlib import Path
import re
import ssl
import stat
import time
import threading
import queue
from urllib.parse import urlsplit

_HASH = re.compile(r"[0-9a-f]{64}\Z")
_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}\Z")
_MAX_RESPONSE = 1_048_576
_TRANSPORT_SLOT = threading.BoundedSemaphore(1)

class NodeGrantError(Exception):
    """Sanitized authority failure; never carries response or credential text."""


def _deny():
    raise NodeGrantError("node_grant_unavailable")


def _unique(pairs):
    value = {}
    for key, item in pairs:
        if key in value: _deny()
        value[key] = item
    return value


def strict_json(raw):
    try:
        return json.loads(raw.decode('utf-8'), object_pairs_hook=_unique,
                          parse_constant=lambda _: _deny())
    except (ValueError, UnicodeError):
        _deny()


def holder_body(envelope):
    if type(envelope) is not dict or set(envelope) != {'ticket','dispatchId','holder','requestDigest'}: _deny()
    holder=envelope['holder']
    if type(holder) is not dict or set(holder) != {'executionId','instance','startNonce','epoch'}: _deny()
    if any(type(holder[x]) is not str or not _ID.fullmatch(holder[x]) for x in ('executionId','instance','startNonce')): _deny()
    if type(holder['epoch']) is not int or not 1<=holder['epoch']<=9007199254740991: _deny()
    if any(type(envelope[x]) is not str or not _HASH.fullmatch(envelope[x]) for x in ('dispatchId','requestDigest')): _deny()
    if type(envelope['ticket']) is not str or not 1<=len(envelope['ticket'])<=8192: _deny()
    return {**holder,'requestDigest':envelope['requestDigest']}


def _origin(value):
    try:
        p=urlsplit(value)
        if (p.scheme not in ('http','https') or not p.hostname or p.username or p.password
                or p.path not in ('','/') or p.query or p.fragment): _deny()
        if p.scheme=='http' and p.hostname not in ('127.0.0.1','localhost','::1'): _deny()
        return p
    except (ValueError, TypeError): _deny()


def _post_json(origin, bearer, path, body, timeout_seconds):
    """Bound total caller wait, including DNS/TLS/header stalls.

    A timed-out request may have reached Node; its outcome is unknown. It never
    returns an admission afterward. One process-wide occupied slot prevents
    accumulating threads when the OS resolver cannot be interrupted. The slot
    remains occupied until that request actually exits; no automatic retry.
    """
    if type(timeout_seconds) not in (int,float) or not 0<timeout_seconds<=2: _deny()
    if not _TRANSPORT_SLOT.acquire(blocking=False): _deny()
    results=queue.Queue(maxsize=1)
    def run():
        try:
            result=(True,_post_json_io(origin,bearer,path,body,timeout_seconds))
        except Exception:
            result=(False,None)
        finally:
            _TRANSPORT_SLOT.release()
        results.put(result)
    try:
        worker=threading.Thread(target=run,daemon=True,name='a1-node-authority')
        worker.start()
    except Exception:
        _TRANSPORT_SLOT.release()
        _deny()
    try: ok,value=results.get(timeout=timeout_seconds)
    except queue.Empty: _deny()
    if not ok: _deny()
    return value


def _post_json_io(origin, bearer, path, body, timeout_seconds):
    """Bounded direct transport. No environment proxy and no redirect handling."""
    parsed=_origin(origin)
    if type(bearer) is not str or not re.fullmatch(r'[A-Za-z0-9_-]{43}',bearer): _deny()
    if not re.fullmatch(r'/api/internal/a1/grants/[0-9a-f]{64}/(?:claim|bootstrap|renew|status|effect-admit|fence-report|exec-admit|exec-report|model-bootstrap|model-register)',path): _deny()
    if type(timeout_seconds) not in (int,float) or not 0<timeout_seconds<=2: _deny()
    try: raw=json.dumps(body,ensure_ascii=True,allow_nan=False,separators=(',',':')).encode('ascii')
    except (ValueError,TypeError): _deny()
    if len(raw)>65536: _deny()
    deadline=time.monotonic()+timeout_seconds
    conn=None
    try:
        if parsed.scheme=='https':
            conn=http.client.HTTPSConnection(parsed.hostname,parsed.port,timeout=timeout_seconds,context=ssl.create_default_context())
        else: conn=http.client.HTTPConnection(parsed.hostname,parsed.port,timeout=timeout_seconds)
        conn.request('POST',path,body=raw,headers={'Authorization':'Bearer '+bearer,'Content-Type':'application/json','Accept':'application/json','Connection':'close'})
        remaining=deadline-time.monotonic()
        if remaining<=0 or conn.sock is None: _deny()
        conn.sock.settimeout(remaining)
        response=conn.getresponse()
        # Redirects, including 307/308, are errors; credentials/body are never replayed.
        if response.status!=200: _deny()
        if response.getheader('Content-Encoding') is not None: _deny()
        if not re.fullmatch(r'application/json(?:;\s*charset=utf-8)?',response.getheader('Content-Type',''),re.I): _deny()
        declared=response.getheader('Content-Length')
        if declared is not None and (not declared.isdigit() or int(declared)>_MAX_RESPONSE): _deny()
        chunks=[];total=0
        while True:
            remaining=deadline-time.monotonic()
            if remaining<=0: _deny()
            # read1 performs a single underlying read, so drip responses cannot
            # reset a whole-body timeout. Guardian supervision is a second bound.
            if response.fp is not None and getattr(response.fp,'raw',None) is not None:
                response.fp.raw._sock.settimeout(remaining)
            chunk=response.read1(min(16384,_MAX_RESPONSE+1-total))
            if not chunk: break
            total+=len(chunk)
            if total>_MAX_RESPONSE: _deny()
            chunks.append(chunk)
        value=strict_json(b''.join(chunks))
        if type(value) is not dict: _deny()
        return value
    except NodeGrantError: raise
    except Exception: _deny()
    finally:
        if conn is not None: conn.close()


@dataclass(frozen=True)
class GuardianServiceConfig:
    node_origin: str
    guardian_uid: int
    credential_file: Path
    timeout_seconds: float = 2.0


class GuardianNodeClient:
    def __init__(self, config: GuardianServiceConfig):
        if type(config) is not GuardianServiceConfig: _deny()
        _origin(config.node_origin)
        self._config=config
        self._credential()  # fail before bootstrap if custody/platform unavailable

    @classmethod
    def from_service_config(cls, config):
        return cls(config)

    def _credential(self):
        c=self._config
        if os.name!='posix' or type(c.guardian_uid) is not int or os.geteuid()!=c.guardian_uid: _deny()
        path=Path(c.credential_file)
        if not path.is_absolute(): _deny()
        try:
            for parent in (path.parent,*path.parents[1:]):
                info=parent.lstat()
                if not stat.S_ISDIR(info.st_mode) or info.st_uid not in (0,c.guardian_uid) or info.st_mode&0o022: _deny()
            fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
            try:
                info=os.fstat(fd)
                if not stat.S_ISREG(info.st_mode) or info.st_uid!=c.guardian_uid or stat.S_IMODE(info.st_mode)!=0o600 or info.st_nlink!=1 or info.st_size>128: _deny()
                token=os.read(fd,129).decode('ascii').rstrip('\n')
            finally: os.close(fd)
            if not re.fullmatch(r'[A-Za-z0-9_-]{43}',token): _deny()
            return token
        except NodeGrantError: raise
        except Exception: _deny()

    def _call(self, operation, dispatch_id, body):
        if type(dispatch_id) is not str or not _HASH.fullmatch(dispatch_id): _deny()
        return _post_json(self._config.node_origin,self._credential(),f'/api/internal/a1/grants/{dispatch_id}/{operation}',body,self._config.timeout_seconds)

    def bootstrap(self, dispatch_id, envelope, guardian_generation, storage_generation):
        body=holder_body(envelope)
        if dispatch_id!=envelope['dispatchId'] or any(type(v) is not str or not _HASH.fullmatch(v) for v in (guardian_generation,storage_generation)): _deny()
        reply=self._call('bootstrap',dispatch_id,{**body,'ticket':envelope['ticket'],'guardianGeneration':guardian_generation,'storageGeneration':storage_generation})
        if reply.get('action')=='start':
            if set(reply)!={'action','state','leaseUntil','projection'} or reply['state']!='claimed' or type(reply['leaseUntil']) is not int or type(reply['projection']) is not dict: _deny()
        elif reply.get('action')=='reconcile':
            if 'projection' in reply or set(reply)-{'action','state','authority','leaseUntil','cancelPending','serverNowMs','leaseDurationMs'}: _deny()
        else: _deny()
        return reply

    def model_bootstrap(self, dispatch_id, envelope, expected_binding,
                        expected_deployment_pin, expected_input_hash):
        from a1_guardian_model_registration_client import model_common, validate_bootstrap
        body = model_common(dispatch_id, envelope, expected_binding)
        started = time.monotonic()
        reply = self._call('model-bootstrap', dispatch_id, body)
        return validate_bootstrap(reply, expected_binding, expected_deployment_pin,
                                  expected_input_hash, started)

    def model_register(self, dispatch_id, envelope, snapshot, ledger):
        # No arbitrary caller metadata: read back the committed sole-ledger record.
        from a1_guardian_model_registration_client import registration_body, require_fresh
        body = registration_body(dispatch_id, envelope, snapshot, ledger)
        reply = self._call('model-register', dispatch_id, body)
        expected = {k: body[k] for k in ('ledgerInstanceId', 'registrationDigest',
                    'modelPolicyHash', 'approvedContentDigest', 'contextRegistryDigest',
                    'providerProfileDigest')}
        if (type(reply) is not dict or set(reply) != set(expected) | {'schema','action','dispatchId'}
                or type(reply['schema']) is not int or reply['schema'] != 1
                or reply['action'] not in ('registered','reconcile') or reply['dispatchId'] != dispatch_id
                or any(reply[k] != v for k,v in expected.items())): _deny()
        require_fresh(snapshot)
        return reply

    def claim(self, dispatch_id, envelope):
        body=holder_body(envelope)
        if dispatch_id!=envelope['dispatchId']: _deny()
        return self._call('claim',dispatch_id,{**body,'ticket':envelope['ticket']})

    def renew(self, dispatch_id, envelope):
        body=holder_body(envelope)
        if dispatch_id!=envelope['dispatchId']: _deny()
        return self._call('renew',dispatch_id,body)

    def status(self, dispatch_id, envelope):
        body=holder_body(envelope)
        if dispatch_id!=envelope['dispatchId']: _deny()
        return self._call('status',dispatch_id,body)

    def effect_admit(self, dispatch_id, envelope, command):
        common=holder_body(envelope)
        fields={'guardianGeneration','storageGeneration','operationId','phase','payloadDigest','containerId','daemonId'}
        if dispatch_id!=envelope['dispatchId'] or type(command) is not dict or set(command)!=fields: _deny()
        for key in ('guardianGeneration','storageGeneration','operationId','payloadDigest'):
            if type(command[key]) is not str or not _HASH.fullmatch(command[key]): _deny()
        if command['phase'] not in ('docker_create','docker_start') or type(command['daemonId']) is not str or not _ID.fullmatch(command['daemonId']): _deny()
        if command['phase']=='docker_create':
            if command['containerId'] is not None: _deny()
        elif type(command['containerId']) is not str or not _HASH.fullmatch(command['containerId']): _deny()
        reply=self._call('effect-admit',dispatch_id,{**common,**command})
        expected={'schema','action','dispatchId','guardianGeneration','storageGeneration','operationId','slot','phase','payloadDigest','containerId','daemonId','serverNowMs','deadlineMs'}
        if set(reply)!=expected or type(reply['schema']) is not int or reply['schema']!=1 or reply['action'] not in ('admit','reconcile') or reply['dispatchId']!=dispatch_id or reply['slot']!='container:0': _deny()
        if any(reply[k]!=v for k,v in command.items()): _deny()
        if any(type(reply[k]) is not int or not 0<=reply[k]<=9007199254740991 for k in ('serverNowMs','deadlineMs')): _deny()
        if reply['action']=='admit' and not 0<reply['deadlineMs']-reply['serverNowMs']<=2000: _deny()
        return reply

    def fence_report(self, dispatch_id, envelope, report):
        common=holder_body(envelope)
        fields={'guardianGeneration','storageGeneration','operationId','phase','payloadDigest','containerId','daemonId','observation'}
        if (dispatch_id!=envelope['dispatchId'] or type(report) is not dict or set(report)!=fields
                or (report['phase'],report['observation']) not in (('docker_create','created'),('docker_start','started'))): _deny()
        for key in ('guardianGeneration','storageGeneration','operationId','payloadDigest','containerId'):
            if type(report[key]) is not str or not _HASH.fullmatch(report[key]): _deny()
        if type(report['daemonId']) is not str or not _ID.fullmatch(report['daemonId']): _deny()
        reply=self._call('fence-report',dispatch_id,{**common,**report})
        expected={'schema':1,'action':'recorded','dispatchId':dispatch_id,'operationId':report['operationId'],'observation':report['observation'],'containerId':report['containerId']}
        if reply!=expected or type(reply.get('schema')) is not int: _deny()
        return reply

    @staticmethod
    def _exec_command(command):
        import hashlib
        fields={'guardianGeneration','storageGeneration','operationId','phase','slot','sequence','payloadDigest',
                'containerId','daemonId','language','sourceSha256','maxRuntimeMs'}
        if type(command) is not dict or set(command)!=fields: _deny()
        for key in ('guardianGeneration','storageGeneration','operationId','payloadDigest','containerId','sourceSha256'):
            if type(command[key]) is not str or not _HASH.fullmatch(command[key]): _deny()
        if (command['phase']!='docker_exec' or type(command['sequence']) is not int or not 1<=command['sequence']<=100
                or command['slot']!='tool:'+str(command['sequence']) or command['language'] not in ('python','bash','r')
                or type(command['maxRuntimeMs']) is not int or not 1<=command['maxRuntimeMs']<=604800000
                or type(command['daemonId']) is not str or not _ID.fullmatch(command['daemonId'])): _deny()
        payload={k:command[k] for k in ('language','maxRuntimeMs','sourceSha256')}
        encoded=json.dumps(payload,sort_keys=True,separators=(',',':'),ensure_ascii=True).encode('ascii')
        if hashlib.sha256(encoded).hexdigest()!=command['payloadDigest']: _deny()

    def exec_admit(self,dispatch_id,envelope,command):
        common=holder_body(envelope)
        if dispatch_id!=envelope['dispatchId']: _deny()
        self._exec_command(command)
        reply=self._call('exec-admit',dispatch_id,{**common,**command})
        expected=set(command)|{'schema','action','dispatchId','serverNowMs','deadlineMs'}
        if (type(reply) is not dict or set(reply)!=expected or type(reply['schema']) is not int or reply['schema']!=1
                or reply['action'] not in ('admit','reconcile') or reply['dispatchId']!=dispatch_id
                or any(type(reply[k]) is not type(v) or reply[k]!=v for k,v in command.items())): _deny()
        if any(type(reply[k]) is not int or not 0<=reply[k]<=9007199254740991 for k in ('serverNowMs','deadlineMs')): _deny()
        if reply['action']=='admit' and not 0<reply['deadlineMs']-reply['serverNowMs']<=2000: _deny()
        return reply

    def exec_report(self,dispatch_id,envelope,command,observation,response_digest=None):
        common=holder_body(envelope)
        if dispatch_id!=envelope['dispatchId'] or observation not in ('finished','unknown'): _deny()
        if observation=='finished':
            if type(response_digest) is not str or not _HASH.fullmatch(response_digest): _deny()
        elif response_digest is not None: _deny()
        self._exec_command(command)
        reply=self._call('exec-report',dispatch_id,{**common,**command,'observation':observation,'responseDigest':response_digest})
        expected={'schema':1,'action':'recorded','dispatchId':dispatch_id,'operationId':command['operationId'],
                  'slot':command['slot'],'sequence':command['sequence'],'observation':observation}
        if reply!=expected or type(reply.get('schema')) is not int or type(reply.get('sequence')) is not int: _deny()
        return reply


def conservative_deadline(request_started_monotonic, server_now_ms, until_ms, *, max_duration_ms, safety_ms=250):
    """No response-arrival lease extension and no local/remote wallclock equivalence."""
    if type(request_started_monotonic) not in (int,float) or any(type(x) is not int for x in (server_now_ms,until_ms,max_duration_ms,safety_ms)): _deny()
    duration=until_ms-server_now_ms
    if not 0<duration<=max_duration_ms or not 0<=safety_ms<duration: _deny()
    deadline=request_started_monotonic+(duration-safety_ms)/1000
    if deadline<=time.monotonic(): _deny()
    return deadline


def _js_number(value):
    """ECMAScript Number::toString decimal shortest-roundtrip selection.

    Exact integer ratios choose nearest candidate (ties even), not decimal
    rounding guesses. Formatting uses ECMAScript's fixed/exponent thresholds.
    Spec: https://tc39.es/ecma262/#sec-numeric-types-number-tostring
    """
    import math
    from fractions import Fraction
    try: x=float(value)
    except (ValueError,OverflowError): _deny()
    if not math.isfinite(x): _deny()
    if x==0: return '0'
    sign='-' if x<0 else '';x=abs(x)
    numerator,denominator=x.as_integer_ratio()
    original=Fraction(numerator,denominator)
    exponent=len(str(numerator))-len(str(denominator))
    def power(n): return Fraction(10**n,1) if n>=0 else Fraction(1,10**(-n))
    while original<power(exponent): exponent-=1
    while original>=power(exponent+1): exponent+=1
    chosen=None
    for digits in range(1,18):
        q=exponent-digits+1
        scaled=original/power(q)
        floor=scaled.numerator//scaled.denominator
        candidates=[]
        for n in (floor,floor+1):
            if n<=0: continue
            try: roundtrip=float(str(n)+'e'+str(q))
            except (ValueError,OverflowError): continue
            if roundtrip==x:
                candidates.append((abs(Fraction(n)*power(q)-original),n%2,n,q))
        if candidates:
            _,_,n,q=min(candidates);chosen=(n,q);break
    if chosen is None: _deny()
    n,q=chosen
    while n%10==0: n//=10;q+=1
    digits=str(n);point=len(digits)+q
    if 0<point<=21:
        result=digits+'0'*q if q>=0 else digits[:point]+'.'+digits[point:]
    elif -6<point<=0:
        result='0.'+'0'*(-point)+digits
    else:
        exp=point-1
        result=digits[0]+('.'+digits[1:] if len(digits)>1 else '')+'e'+('+' if exp>=0 else '-')+str(abs(exp))
    return sign+result


def _string(value):
    encoded=json.dumps(value,ensure_ascii=False,separators=(',',':'))
    # JSON.stringify emits unpaired UTF-16 surrogates as lowercase escapes.
    return ''.join('\\u%04x'%ord(c) if 0xd800<=ord(c)<=0xdfff else c for c in encoded)


def _stable(value):
    if value is None or type(value) is bool: return json.dumps(value,separators=(',',':'))
    if type(value) is str: return _string(value)
    if type(value) in (int,float): return _js_number(value)
    if type(value) is list: return '['+','.join(_stable(v) for v in value)+']'
    if type(value) is dict and all(type(k) is str for k in value):
        keys=sorted(value,key=lambda k:k.encode('utf-16-be','surrogatepass'))
        return '{'+','.join(_string(k)+':'+_stable(value[k]) for k in keys)+'}'
    _deny()


def validate_projection(projection, envelope, effect_request, expected_principal, guardian_generation, storage_generation):
    """Only call on a guardian's direct authenticated Node bootstrap response.

    This verifier provides no authority to low-privilege forwarded JSON. It pins
    the actual request, not merely the self-consistency of a supplied manifest.
    """
    import hashlib
    from a1_approval_snapshot import _policy
    holder=holder_body(envelope)
    identity={'runId','revisionId','revision','userId','projectId','dispatchId','executionId','instance','startNonce','epoch','approvedContentDigest','requestDigest'}
    fields=identity|{'schema','guardianGeneration','storageGeneration','manifestJson','executionPolicyJson','executionPolicyDigest','approvedPlanJson','approvedBudgetJson','executionCaps','principal','serverNowMs','leaseUntil','leaseDurationMs'}
    p=projection
    if type(p) is not dict or set(p)!=fields or type(p['schema']) is not int or p['schema']!=1: _deny()
    if p['dispatchId']!=envelope['dispatchId'] or any(p[k]!=v for k,v in holder.items()): _deny()
    if p['guardianGeneration']!=guardian_generation or p['storageGeneration']!=storage_generation: _deny()
    if p['principal']!=expected_principal or p['principal'].get('instance')!=p['instance']: _deny()
    if any(type(p[k]) is not str or not _ID.fullmatch(p[k]) for k in ('runId','revisionId','userId','projectId')): _deny()
    if type(p['revision']) is not int or p['revision']<1: _deny()
    for key in ('manifestJson','executionPolicyJson','approvedPlanJson','approvedBudgetJson'):
        if type(p[key]) is not str or len(p[key].encode('utf-8'))>_MAX_RESPONSE: _deny()
    manifest=strict_json(p['manifestJson'].encode('utf-8'))
    manifest_keys=['schema','runId','revisionId','revision','userId','projectId','inputHash','planDigest','budgetDigest','modelPolicyDigest','executionPolicyDigest','imageDigest','inputs','outputs']
    if type(manifest) is not dict or set(manifest)!=set(manifest_keys): _deny()
    canonical=json.dumps({k:manifest[k] for k in manifest_keys},ensure_ascii=False,separators=(',',':'),allow_nan=False)
    if canonical!=p['manifestJson'] or hashlib.sha256(('bioagent-approved-content-v1\n'+canonical).encode('utf-8')).hexdigest()!=p['approvedContentDigest']: _deny()
    if any(manifest[k]!=p[k] for k in ('runId','revisionId','revision','userId','projectId')): _deny()
    if type(effect_request) is not dict or set(effect_request)-{'runId','revision','inputHash','plan','budget','stagedInputs','inputReceipts'}: _deny()
    if any(effect_request.get(k)!=manifest[k] for k in ('runId','revision','inputHash')): _deny()
    for key,label in (('plan','approvedPlanJson'),('budget','approvedBudgetJson')):
        approved=strict_json(p[label].encode('utf-8'))
        if _stable(effect_request.get(key))!=_stable(approved): _deny()
        if hashlib.sha256(_stable(approved).encode('utf-8')).hexdigest()!=manifest[key+'Digest']: _deny()
    # RPC uses Python-compatible sorted-codepoint canonical bytes separately
    # from Node approved-record (UTF-16 sorted-key) digests.
    effect_bytes=json.dumps(effect_request,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False).encode('utf-8')
    if hashlib.sha256(effect_bytes).hexdigest()!=p['requestDigest']: _deny()
    policy=strict_json(p['executionPolicyJson'].encode('utf-8'))
    if hashlib.sha256(_stable(policy).encode('utf-8')).hexdigest()!=p['executionPolicyDigest'] or p['executionPolicyDigest']!=manifest['executionPolicyDigest']: _deny()
    if type(policy) is not dict or set(policy)!={'schema','configNamespace','configKey','configVersion','configHash','policy','outputLimits','planBytesSha256','budgetBytesSha256'}: _deny()
    if policy['schema']!=1 or policy['configNamespace']!='a1-execution' or policy['configKey']!='docker-policy': _deny()
    if policy['planBytesSha256']!=hashlib.sha256(p['approvedPlanJson'].encode()).hexdigest() or policy['budgetBytesSha256']!=hashlib.sha256(p['approvedBudgetJson'].encode()).hexdigest(): _deny()
    try: _policy(policy['policy'],p['approvedPlanJson'],p['approvedBudgetJson'])
    except Exception: _deny()
    approved_budget=strict_json(p['approvedBudgetJson'].encode())
    caps={'image':policy['policy']['image'],'resources':policy['policy']['resources'],'outputLimits':policy['outputLimits'],'maxToolCalls':approved_budget['maxToolCalls'],'maxCostFen':approved_budget['maxCostFen']}
    if p['executionCaps']!=caps or caps['image'].rsplit('@',1)[-1]!=manifest['imageDigest']: _deny()
    if any(type(p[k]) is not int or not 0<=p[k]<=9007199254740991 for k in ('serverNowMs','leaseUntil','leaseDurationMs')): _deny()
    if not 0<p['leaseDurationMs']<=30000 or p['leaseUntil']-p['serverNowMs']!=p['leaseDurationMs']: _deny()
    return p
