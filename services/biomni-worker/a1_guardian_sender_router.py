"""Closed action router for a single trusted guardian binding.

Only a trusted launcher may construct this object and install it as the
EffectGuardian handler and dispatcher validator. This is wiring, not live
authority, operating-system isolation, or permission to enable production.
"""
from a1_effect_guardian import GuardianBinding


class GuardianSenderRouter:
    def __init__(self, binding, *, docker_sender=None, model_sender=None):
        if not isinstance(binding, GuardianBinding):
            raise ValueError('router_binding_invalid')
        self._binding = binding
        self._senders = {}
        for kind, sender in (('docker', docker_sender), ('model', model_sender)):
            if sender is not None:
                if not callable(sender) or not callable(getattr(sender, 'validate_request', None)):
                    raise ValueError('router_sender_invalid')
                self._senders[kind] = sender

    def _unpack(self, payload):
        if type(payload) is not dict or set(payload) != {'kind', 'request'}:
            raise ValueError('router_request_invalid')
        kind = payload['kind']
        if type(kind) is not str or kind not in self._senders:
            raise ValueError('router_request_invalid')
        return self._senders[kind], payload['request']

    def validate_request(self, binding, operation_id, payload):
        try:
            sender, request = self._unpack(payload)
            return binding == self._binding and sender.validate_request(binding, operation_id, request) is True
        except (TypeError, ValueError):
            return False

    def __call__(self, payload):
        sender, request = self._unpack(payload)
        return sender(request)
