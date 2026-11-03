"""Candidate guardian-side adapter for the existing ledgered model broker.

Only install inside a trusted guardian process. The live authorizer must consult
trusted current state; this module supplies no such authority. Authorization is
not atomic with the provider call, and an admitted call cannot be recalled.
Guardian duplicate operations never replay the cached broker response.
"""
import base64
import binascii
import hashlib
import re

from a1_effect_guardian import GuardianBinding, GuardianEffectResult
from ledgered_model_broker import LedgeredModelBroker


class GuardianModelSender:
    """Fixed binding, capability and ledgered broker; no caller-selected endpoint."""

    def __init__(self, binding, ledgered_broker, capability, *, live_authorizer=None):
        if not isinstance(binding, GuardianBinding) or not isinstance(ledgered_broker, LedgeredModelBroker):
            raise ValueError('guardian_model_binding_invalid')
        # An IPC reply includes base64 and protocol framing. Refuse unsafe
        # broker configurations before any reservation or provider call.
        limit = ledgered_broker.broker.config.max_response_bytes
        if type(limit) is not int or not 0 < limit <= 47000:
            raise ValueError('guardian_model_response_limit_invalid')
        approval = ledgered_broker.approval
        if (approval.run_id != binding.run_id or approval.revision != binding.revision
                or approval.approved_content_digest is None
                or approval.approved_content_digest != binding.approved_content_digest):
            raise ValueError('guardian_model_binding_invalid')
        if not isinstance(capability, str) or not capability:
            raise ValueError('guardian_model_capability_invalid')
        if live_authorizer is not None and not callable(live_authorizer):
            raise ValueError('guardian_model_authorizer_invalid')
        self._response_limit = limit
        self._binding = binding
        self._broker = ledgered_broker
        self._capability = capability
        self._authorizer = live_authorizer

    def _parse(self, payload):
        if type(payload) is not dict or set(payload) != {'requestId', 'bodyBase64'}:
            raise ValueError('guardian_model_request_invalid')
        request_id, encoded = payload['requestId'], payload['bodyBase64']
        if (not isinstance(request_id, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}', request_id)
                or not isinstance(encoded, str)
                or len(encoded) > 4 * ((self._broker.broker.config.max_request_bytes + 2) // 3)):
            raise ValueError('guardian_model_request_invalid')
        try:
            body = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error):
            raise ValueError('guardian_model_request_invalid') from None
        if (len(body) > self._broker.broker.config.max_request_bytes
                or base64.b64encode(body).decode('ascii') != encoded):
            raise ValueError('guardian_model_request_invalid')
        return request_id, body

    def validate_request(self, binding, operation_id, payload):
        """Install as BoundGuardianDispatcher.request_validator."""
        try:
            request_id, _ = self._parse(payload)
            return binding == self._binding and operation_id == request_id
        except (ValueError, TypeError):
            return False

    def __call__(self, payload):
        """Install as EffectGuardian.handler; errors leave the operation unknown."""
        request_id, body = self._parse(payload)
        digest = hashlib.sha256(body).hexdigest()
        if self._authorizer is None or self._authorizer(self._binding, request_id, digest) is not True:
            raise PermissionError('guardian_model_authorization_required')
        response = self._broker.complete_for_run(
            self._binding.run_id, self._binding.revision, request_id, self._capability, body)
        if not isinstance(response, bytes) or len(response) > self._response_limit:
            raise ValueError('guardian_model_response_invalid')
        return GuardianEffectResult('confirmed', {'bodyBase64': base64.b64encode(response).decode('ascii')})



