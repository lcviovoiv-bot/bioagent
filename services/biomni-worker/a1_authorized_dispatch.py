"""Low-privilege RPC→authenticated guardian IPC. No Node/provider credential code."""
import hashlib
import json
import re
import time
from a1_guardian_ipc import call, GuardianIPCError

_HASH=re.compile(r'[0-9a-f]{64}\Z')
_ID=re.compile(r'[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}\Z')

class AuthorizedDispatchError(Exception):
    def __init__(self, code='authorized_dispatch_unavailable'):
        super().__init__(code)
        self.code=code


def _unique(pairs):
    result={}
    for key,value in pairs:
        if key in result: raise AuthorizedDispatchError('authorized_request_invalid')
        result[key]=value
    return result


def parse_json(raw):
    try:
        return json.loads(raw.decode('utf-8'),object_pairs_hook=_unique,
                          parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
    except (ValueError,UnicodeError): raise AuthorizedDispatchError('authorized_request_invalid') from None


def canonical_digest(request):
    try:
        value=json.dumps(request,sort_keys=True,separators=(',',':'),ensure_ascii=False,allow_nan=False)
        return hashlib.sha256(value.encode('utf-8')).hexdigest()
    except (ValueError,TypeError): raise AuthorizedDispatchError('authorized_request_invalid') from None


def envelope_from_headers(headers, request):
    names={'ticket':'X-Biogenius-Execution-Ticket','dispatchId':'X-Biogenius-Dispatch-Id',
           'holder':'X-Biogenius-Execution-Holder','requestDigest':'X-Biogenius-Request-Digest'}
    values={}
    for key,name in names.items():
        all_values=headers.get_all(name) or []
        if len(all_values)!=1 or len(all_values[0])>8192: raise AuthorizedDispatchError('authorized_envelope_invalid')
        values[key]=all_values[0]
    if not values['ticket'].startswith('BAEG2.') or not 1<=len(values['ticket'])<=8192: raise AuthorizedDispatchError('authorized_envelope_invalid')
    if any(not _HASH.fullmatch(values[k]) for k in ('dispatchId','requestDigest')): raise AuthorizedDispatchError('authorized_envelope_invalid')
    holder=parse_json(values['holder'].encode('utf-8'))
    if type(holder) is not dict or set(holder)!={'executionId','instance','startNonce','epoch'}: raise AuthorizedDispatchError('authorized_envelope_invalid')
    if any(type(holder[k]) is not str or not _ID.fullmatch(holder[k]) for k in ('executionId','instance','startNonce')): raise AuthorizedDispatchError('authorized_envelope_invalid')
    if type(holder['epoch']) is not int or not 1<=holder['epoch']<=9007199254740991: raise AuthorizedDispatchError('authorized_envelope_invalid')
    if canonical_digest(request)!=values['requestDigest']: raise AuthorizedDispatchError('authorized_request_digest_mismatch')
    return {**values,'holder':holder}


class GuardianAuthorizedGateway:
    """Installed by the trusted RPC launcher; IPC config carries no service bearer.

    Guardian validates and bootstraps the envelope independently through its own
    Node client. This gateway never treats a plain forwarded projection as authority.
    """
    def __init__(self, socket_path, server_uid, timeout_seconds=2.0):
        if type(socket_path) is not str or type(server_uid) is not int or server_uid<0 or type(timeout_seconds) not in (int,float) or not 0<timeout_seconds<=2:
            raise AuthorizedDispatchError()
        self._socket_path=socket_path
        self._server_uid=server_uid
        self._timeout=timeout_seconds

    def _call(self, method, params, request_id):
        try:
            response=call(self._socket_path,{'id':request_id,'method':method,'params':params},time.monotonic()+self._timeout,server_uid=self._server_uid)
            if response.get('ok') is not True or type(response.get('result')) is not dict: raise AuthorizedDispatchError()
            result=response['result']
            # No arbitrary projection/secret-bearing dictionaries leave guardian.
            allowed={'status','runId','revision','requestDigest','errorCode','dispatchId','action'}
            if set(result)-allowed or type(result.get('status')) is not str: raise AuthorizedDispatchError()
            if result['status'] not in ('accepted','running','reconcile','execution_unknown','cancel_requested','deny_committed'):
                raise AuthorizedDispatchError('authorized_terminal_evidence_required')
            return result
        except (GuardianIPCError,AuthorizedDispatchError): raise AuthorizedDispatchError() from None
        except Exception: raise AuthorizedDispatchError() from None

    def execute(self, envelope, effect_request):
        return self._call('execute',{'operationId':envelope['dispatchId'],'payload':{'kind':'authorized_dispatch','envelope':envelope,'effectRequest':effect_request}},envelope['dispatchId'])

    def status(self, locator):
        return self._call('status',locator,f"{locator['runId']}:{locator['revision']}")

    def stop(self, locator):
        return self._call('stop',locator,f"{locator['runId']}:{locator['revision']}")
