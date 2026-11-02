"""Bind a guardian IPC dispatcher to one pre-registered exact execution.

Registration is an out-of-band trusted bootstrap action, not an IPC method.
A real service must provide independently verified authorization, a fixed
strict effect handler, bounded dispatch, OS identity isolation and recovery.
This module does not supply those capabilities or enable production execution.
"""
import re
import json
from a1_effect_guardian import EffectGuardian, GuardianBinding


class BoundGuardianDispatcher:
    def __init__(self, guardian: EffectGuardian, binding: GuardianBinding, *, request_validator=None, recovery_context_factory=None):
        if not isinstance(guardian,EffectGuardian) or not isinstance(binding,GuardianBinding):
            raise ValueError('guardian_binding_invalid')
        self._guardian=guardian
        self._binding=binding
        if request_validator is not None and not callable(request_validator):raise ValueError('guardian_validator_invalid')
        self._validator=request_validator
        if recovery_context_factory is not None and not callable(recovery_context_factory):raise ValueError('guardian_recovery_context_invalid')
        self._recovery_context_factory=recovery_context_factory

    def __call__(self, method, params):
        if not isinstance(params,dict):raise ValueError('guardian_request_invalid')
        if method=='execute' and set(params)=={'operationId','payload'}:
            op=params['operationId']
            if (not isinstance(op,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}',op)
                or self._validator is None or self._validator(self._binding,op,params['payload']) is not True):
                raise ValueError('guardian_request_invalid')
            return self._guardian.execute(self._binding,op,params['payload'])
        if method=='recover_result' and set(params)=={'operationId','payload'}:
            op=params['operationId']
            if (not isinstance(op,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}',op)
                or self._recovery_context_factory is None):
                raise ValueError('guardian_request_invalid')
            result=self._guardian.recover_result(self._binding,op,params['payload'],self._recovery_context_factory())
            # Reserve space for a maximally escaped 128-character IPC id.
            raw=json.dumps(result,ensure_ascii=True,allow_nan=False,separators=(',',':')).encode('ascii')
            return result if len(raw)<=63000 else {'status':'unavailable'}
        if method=='stop' and not params:
            return self._guardian.stop(self._binding)
        if method=='status' and not params:
            return self._guardian.status(self._binding)
        raise ValueError('guardian_request_invalid')

