"""Bridge the existing fixed-destination broker to durable run reservations.

The rate snapshot and prompt ceiling are trusted-control inputs. This bridge
does not discover pricing or tokenize prompts; without an injected validator it
fails closed before reserving or calling the provider.
"""
from __future__ import annotations

import hashlib
import json
import hmac
import secrets
from dataclasses import dataclass, field
from typing import Callable, Optional

import model_broker
import model_ledger


PromptValidator = Callable[[bytes], model_ledger.PromptTokenCeiling]


@dataclass(frozen=True)
class PreparedLedgerRequest:
    run_id: str
    revision: str
    request: model_broker.PreparedModelRequest
    prompt_ceiling: model_ledger.PromptTokenCeiling
    _stamp: bytes = field(repr=False, compare=False)


class LedgeredModelBroker:
    """A run-scoped protocol wrapper around ``model_broker.ModelBroker``.

    ``approval`` must be the immutable approval object supplied to the trusted
    control-plane registration call. The same run/revision is bound to this
    wrapper instance; callers cannot select an approval or model over HTTP.
    """

    def __init__(self, ledger: model_ledger.ModelLedger,
                 broker: model_broker.ModelBroker,
                 approval: model_ledger.Approval,
                 prompt_validator: Optional[PromptValidator] = None):
        if not isinstance(approval, model_ledger.Approval):
            raise model_broker.BrokerError(503, "broker_approval_unavailable")
        if broker.config.model != approval.model:
            raise model_broker.BrokerError(503, "broker_model_approval_mismatch")
        if prompt_validator is not None and not callable(prompt_validator):
            raise model_broker.BrokerError(503, "broker_tokenizer_unavailable")
        try:
            ledger.validate_registered_approval(approval)
        except model_ledger.LedgerError as error:
            raise self._public_ledger_error(error) from None
        self.ledger = ledger
        self.broker = broker
        self.approval = approval
        self.prompt_validator = prompt_validator
        self._prepare_key = secrets.token_bytes(32)

    def _prepared_stamp(self, prepared: PreparedLedgerRequest) -> bytes:
        value = [prepared.run_id, prepared.revision, prepared.request.input_body_sha256,
                 prepared.request.provider_body_sha256, prepared.request.provider_profile_digest,
                 prepared.request.effective_completion_limit, prepared.prompt_ceiling.tokens,
                 prepared.prompt_ceiling.source_id, prepared.prompt_ceiling.payload_digest]
        return hmac.digest(self._prepare_key, json.dumps(value, separators=(',', ':'),
                           ensure_ascii=True, allow_nan=False).encode('ascii'), 'sha256')

    def prepare_for_run(self, body: bytes) -> PreparedLedgerRequest:
        """Legacy preparation retains the original request/response caps."""
        return self._prepare_for_entrypoint(body, model_bridge=False)

    def prepare_for_model_bridge(self, body: bytes) -> PreparedLedgerRequest:
        """Pure preparation with ledger-bound response cap; no send authority."""
        return self._prepare_for_entrypoint(body, model_bridge=True)

    def _prepare_for_entrypoint(self, body: bytes, *, model_bridge: bool) -> PreparedLedgerRequest:
        """The same prompt validator and immutable stamp bind both entrypoints."""
        if self.prompt_validator is None:
            raise model_broker.BrokerError(503, 'broker_tokenizer_unavailable')
        request = (self.broker.prepare_for_model_bridge(body) if model_bridge
                   else self.broker.prepare(body))
        try:
            ceiling = self.prompt_validator(request.provider_bytes)
            if (type(ceiling) is not model_ledger.PromptTokenCeiling
                    or ceiling.source_id != self.approval.prompt_validator_id
                    or ceiling.payload_digest != request.provider_body_sha256
                    or type(ceiling.tokens) is not int or ceiling.tokens < 1):
                raise ValueError()
        except Exception:
            raise model_broker.BrokerError(503, 'broker_tokenizer_unavailable') from None
        unsigned = PreparedLedgerRequest(self.approval.run_id, self.approval.revision, request, ceiling, b'')
        return PreparedLedgerRequest(unsigned.run_id, unsigned.revision, request, ceiling, self._prepared_stamp(unsigned))

    def validate_prepared(self, prepared: PreparedLedgerRequest) -> None:
        if (type(prepared) is not PreparedLedgerRequest
                or prepared.run_id != self.approval.run_id or prepared.revision != self.approval.revision
                or type(prepared.prompt_ceiling) is not model_ledger.PromptTokenCeiling
                or type(prepared._stamp) is not bytes
                or not hmac.compare_digest(prepared._stamp, self._prepared_stamp(prepared))):
            raise model_broker.BrokerError(403, 'broker_prepared_request_invalid')
        self.broker.validate_prepared(prepared.request)

    def reserve_prepared(self, request_id: str, capability: str,
                         prepared: PreparedLedgerRequest) -> model_ledger.Reservation:
        """After Node admit, before a separate fresh final-write authorization gate."""
        self.validate_prepared(prepared)
        try:
            return self.ledger.reserve(prepared.run_id, prepared.revision, request_id, capability,
                prepared.request.provider_body_sha256, prepared.prompt_ceiling,
                prepared.request.effective_completion_limit)
        except model_ledger.LedgerError as error:
            raise self._public_ledger_error(error) from None

    def finalize_prepared(self, request_id: str, capability: str,
                          prepared: PreparedLedgerRequest, response: bytes) -> model_ledger.Reservation:
        """Persist actual bounded usage; never clip unknown/overrun into success."""
        self.validate_prepared(prepared)
        try:
            model_broker._validate_response(response, self.broker.config)
            decoded = json.loads(response.decode('utf-8'))
            if model_broker._contains_secret(decoded,(self.broker.config.api_key,self.broker.config.client_token)):
                raise model_broker.BrokerError(502,'broker_upstream_unavailable')
            if decoded['model'] != prepared.request.model:
                raise model_broker.BrokerError(502, 'broker_upstream_model_mismatch')
            usage = self._required_usage(response)
            if usage is None:
                raise model_broker.BrokerError(502, 'broker_usage_unavailable')
        except Exception:
            self._mark_unknown(prepared.run_id, prepared.revision, request_id, capability,
                               prepared.request.provider_body_sha256)
            raise model_broker.BrokerError(502, 'broker_usage_unavailable') from None
        try:
            return self.ledger.finalize(prepared.run_id, prepared.revision, request_id, capability,
                                       prepared.request.provider_body_sha256, usage, response)
        except model_ledger.LedgerError as error:
            raise self._public_ledger_error(error) from None

    def authorize(self, capability: str) -> None:
        try:
            self.ledger.authorize(self.approval.run_id, self.approval.revision, capability)
        except model_ledger.LedgerError as error:
            raise self._public_ledger_error(error) from None

    def complete_for_run(self, run_id: str, revision: str, request_id: str,
                         capability: str, body: bytes) -> bytes:
        """Reserve, call at most once, validate provider usage and settle/cache."""
        if self.prompt_validator is None:
            raise model_broker.BrokerError(503, "broker_tokenizer_unavailable")
        if run_id != self.approval.run_id or revision != self.approval.revision:
            raise model_broker.BrokerError(403, "broker_run_scope_invalid")
        if not isinstance(body, bytes):
            raise model_broker.BrokerError(400, "broker_request_invalid")
        if len(body) > self.broker.config.max_request_bytes:
            raise model_broker.BrokerError(413, "broker_request_too_large")

        # Reuse the broker's allowlist parser before any reservation or provider
        # side effect. The rebuilt body remains the broker's responsibility.
        try:
            parsed = model_broker._parse_request(body, self.broker.config)
            prompt_ceiling = self.prompt_validator(body)
        except model_broker.BrokerError:
            raise
        except Exception:
            raise model_broker.BrokerError(503, "broker_tokenizer_unavailable") from None

        digest = hashlib.sha256(body).hexdigest()
        if (not isinstance(prompt_ceiling, model_ledger.PromptTokenCeiling)
                or prompt_ceiling.source_id != self.approval.prompt_validator_id
                or prompt_ceiling.payload_digest != digest):
            raise model_broker.BrokerError(503, "broker_tokenizer_unavailable")

        try:
            reservation = self.ledger.reserve(
                run_id, revision, request_id, capability, digest, prompt_ceiling,
                parsed["max_tokens"],
            )
        except model_ledger.LedgerError as error:
            raise self._public_ledger_error(error) from None

        if reservation.status == "settled" and reservation.cached_response is not None:
            return reservation.cached_response
        if reservation.status != "reserved" or not reservation.is_new:
            # Existing reserved/unknown/overrun calls are a replay barrier.
            raise model_broker.BrokerError(409, "broker_request_outcome_unknown")

        try:
            response = self.broker.complete(body)
        except model_broker.BrokerError:
            self._mark_unknown(run_id, revision, request_id, capability, digest)
            raise
        except Exception:
            self._mark_unknown(run_id, revision, request_id, capability, digest)
            raise model_broker.BrokerError(502, "broker_upstream_unavailable") from None

        usage = self._required_usage(response)
        if usage is None:
            self._mark_unknown(run_id, revision, request_id, capability, digest)
            raise model_broker.BrokerError(502, "broker_usage_unavailable")
        try:
            settled = self.ledger.finalize(
                run_id, revision, request_id, capability, digest, usage, response,
            )
        except model_ledger.LedgerError as error:
            # finalize marks quota/usage overruns blocked and keeps the quote.
            raise self._public_ledger_error(error) from None
        if settled.status != "settled" or settled.cached_response is None:
            raise model_broker.BrokerError(502, "broker_usage_unavailable")
        return settled.cached_response

    @staticmethod
    def _required_usage(response: bytes) -> Optional[model_ledger.Usage]:
        try:
            value = json.loads(response.decode("utf-8"), object_pairs_hook=model_broker._unique_object)
            usage = value["usage"]
            prompt = usage["prompt_tokens"]
            completion = usage["completion_tokens"]
            if (isinstance(prompt, bool) or not isinstance(prompt, int) or prompt < 0
                    or isinstance(completion, bool) or not isinstance(completion, int) or completion < 0):
                return None
            if 'total_tokens' in usage and (type(usage['total_tokens']) is not int
                                           or usage['total_tokens'] != prompt + completion):
                return None
            return model_ledger.Usage(prompt, completion)
        except (UnicodeError, ValueError, TypeError, KeyError):
            return None

    def _mark_unknown(self, run_id: str, revision: str, request_id: str,
                      capability: str, digest: str) -> None:
        try:
            self.ledger.mark_unknown(run_id, revision, request_id, capability, digest)
        except model_ledger.LedgerError:
            # Keep the provider-facing error stable; the durable reservation
            # itself remains and startup recovery can fail the run closed.
            pass

    @staticmethod
    def _public_ledger_error(error: model_ledger.LedgerError) -> model_broker.BrokerError:
        status = {
            "ledger_capability_invalid": 403,
            "ledger_budget_exceeded": 429,
            "ledger_run_blocked": 409,
            "ledger_run_closed": 409,
            "ledger_run_unresolved": 409,
            "ledger_request_conflict": 409,
            "ledger_approval_immutable": 409,
            "ledger_approval_mismatch": 503,
            "ledger_storage_unavailable": 503,
            "ledger_private_storage_unavailable": 503,
            "ledger_rate_unverified": 503,
            "ledger_prompt_ceiling_unverified": 503,
            "ledger_usage_overrun": 502,
            "ledger_cost_overrun": 502,
            "ledger_cached_response_invalid": 503,
            "ledger_response_invalid": 502,
        }.get(error.code, 400)
        code = "broker_" + error.code.removeprefix("ledger_")
        return model_broker.BrokerError(status, code)
