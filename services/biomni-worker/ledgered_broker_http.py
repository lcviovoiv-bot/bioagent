"""Run-scoped HTTP transport for the durable model ledger.

No public approval/price registration endpoint exists. A trusted operator must
register immutable approvals in ModelLedger and deliver their capabilities.
This module does not debit the application wallet or claim provider-invoice
pricing. Its run receipts are the input to that separate reconciliation step.
Optional OIDC discovery for workload identity is default-off; see broker_oidc.py.
"""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
from typing import Callable

import broker_oidc
import model_broker
from model_ledger import ModelLedger, Approval, PromptTokenCeiling, LedgerError
from ledgered_model_broker import LedgeredModelBroker

_IDENTITY = r'[A-Za-z0-9][A-Za-z0-9_-]{0,127}'
_ROUTE = re.compile(rf'/v1/approved-runs/({_IDENTITY})/revisions/({_IDENTITY})/(chat/completions|usage)\Z')
_CLOSE_ROUTE = re.compile(rf'/v1/approved-runs/({_IDENTITY})/revisions/({_IDENTITY})/close\Z')
_REVOKE_ROUTE = re.compile(rf'/v1/approved-runs/({_IDENTITY})/revisions/({_IDENTITY})/revoke\Z')
_REVOKE_ENV = 'BIOGENIUS_A1_BROKER_ENABLE_REVOCATION'
_RUN_CLOSE_ROUTE = re.compile(rf'/v1/runs/({_IDENTITY})/close\Z')
_CONTROLLER_ENV = 'BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN'
_REQUEST_ID = re.compile(_IDENTITY + r'\Z')


def _controller_token() -> str:
    """Controller secret, or empty when this deployment keeps the route off."""
    token = os.environ.get(_CONTROLLER_ENV, '').strip()
    return token if len(token) >= 32 else ''


def _is_controller(headers) -> bool:
    expected = _controller_token()
    if not expected:
        return False
    auth = headers.get_all('Authorization') or []
    if len(auth) != 1 or not auth[0].startswith('Bearer '):
        return False
    return hmac.compare_digest(auth[0][7:].encode('utf-8', 'surrogateescape'), expected.encode())


@dataclass(frozen=True)
class ContextLimit:
    """Operator-verified provider input-context ceiling, not a tokenizer estimate.

    All prompts reserve the entire declared input window. The operator must
    establish this limit from the pinned model documentation before enabling
    it. Unsupported model/validator pairs fail closed. Never load from a plan.
    """
    model: str
    validator_id: str
    prompt_tokens: int

    def validator(self, approval: Approval) -> Callable[[bytes], PromptTokenCeiling]:
        if (self.model != approval.model or self.validator_id != approval.prompt_validator_id
                or type(self.prompt_tokens) is not int or not 1 <= self.prompt_tokens <= 16_777_216
                or self.prompt_tokens > approval.max_prompt_tokens):
            raise model_broker.BrokerError(503, 'broker_prompt_ceiling_unverified')
        return lambda body: PromptTokenCeiling(self.prompt_tokens, self.validator_id,
                                               hashlib.sha256(body).hexdigest())


class LedgeredService:
    def __init__(self, ledger: ModelLedger, broker: model_broker.ModelBroker,
                 limits: tuple[ContextLimit, ...]):
        self.ledger, self.broker = ledger, broker
        self.limits = {}
        for limit in limits:
            key = (limit.model, limit.validator_id)
            if key in self.limits:
                raise model_broker.BrokerError(503, 'broker_prompt_ceiling_unverified')
            self.limits[key] = limit

    def authorize(self, run: str, revision: str, token: str) -> Approval:
        try:
            return self.ledger.authorized_approval(run, revision, token)
        except LedgerError as error:
            raise LedgeredModelBroker._public_ledger_error(error) from None

    def complete(self, approval: Approval, token: str, request_id: str, body: bytes) -> bytes:
        limit = self.limits.get((approval.model, approval.prompt_validator_id))
        if limit is None:
            raise model_broker.BrokerError(503, 'broker_prompt_ceiling_unverified')
        wrapper = LedgeredModelBroker(self.ledger, self.broker, approval, limit.validator(approval))
        return wrapper.complete_for_run(approval.run_id, approval.revision, request_id, token, body)


class _Handler(model_broker._Handler):
    def _request(self, method: str) -> None:
        if broker_oidc.handle_http(self, method):
            return
        controller = _is_controller(self.headers)
        revoke_match = _REVOKE_ROUTE.fullmatch(self.path)
        if revoke_match is not None:
            self._revoke(method, revoke_match[1], revoke_match[2], controller)
            return
        close_match = _CLOSE_ROUTE.fullmatch(self.path)
        if close_match is not None:
            self._close(method, close_match[1], close_match[2], controller)
            return
        run_close_match = _RUN_CLOSE_ROUTE.fullmatch(self.path)
        if run_close_match is not None:
            self._close_run(method, run_close_match[1], controller)
            return
        match = _ROUTE.fullmatch(self.path)
        if match is None or (method == 'GET') != (match[3] == 'usage'):
            self._reply(404, {'error': 'broker_route_not_found'})
            return
        try:
            auth = self.headers.get_all('Authorization') or []
            if len(auth) != 1 or not auth[0].startswith('Bearer ') or len(auth[0]) > 520:
                raise model_broker.BrokerError(403, 'broker_capability_invalid')
            token = auth[0][7:]
            run, revision = match[1], match[2]
            if controller and match[3] == 'usage':
                # The controller reads the same conservative snapshot without a
                # run capability; prompts and response text never leave the ledger.
                lengths = self.headers.get_all('Content-Length') or []
                if method != 'GET' or lengths not in ([], ['0']):
                    raise model_broker.BrokerError(404, 'broker_route_not_found')
                result = json.dumps(self.server.service.ledger.usage_summary_controller(run, revision),
                                    separators=(',', ':')).encode()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(result)))
                self.send_header('Connection', 'close')
                self.end_headers()
                self.wfile.write(result)
                self.close_connection = True
                return
            approval = self.server.service.authorize(run, revision, token)
            if self.headers.get('Transfer-Encoding') is not None:
                raise model_broker.BrokerError(400, 'broker_request_invalid')
            lengths = self.headers.get_all('Content-Length') or []
            if method == 'GET':
                if lengths not in ([], ['0']):
                    raise model_broker.BrokerError(400, 'broker_request_invalid')
                result = json.dumps(self.server.service.ledger.usage_receipt(run, revision, token),
                                    separators=(',', ':')).encode()
            else:
                ids = self.headers.get_all('X-Biogenius-Request-Id') or []
                if len(ids) != 1 or not _REQUEST_ID.fullmatch(ids[0]):
                    raise model_broker.BrokerError(400, 'broker_request_id_required')
                if len(lengths) != 1 or len(lengths[0]) > 9 or not lengths[0].isascii() or not lengths[0].isdecimal():
                    raise model_broker.BrokerError(411, 'broker_content_length_required')
                length = int(lengths[0])
                if length > self.server.service.broker.config.max_request_bytes:
                    raise model_broker.BrokerError(413, 'broker_request_too_large')
                body = self.rfile.read(length)
                if len(body) != length:
                    raise model_broker.BrokerError(400, 'broker_request_invalid')
                result = self.server.service.complete(approval, token, ids[0], body)
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(result)))
            self.send_header('Connection', 'close')
            self.end_headers()
            self.wfile.write(result)
            self.close_connection = True
        except model_broker.BrokerError as error:
            self._reply(error.status, {'error': error.code})
        except LedgerError as error:
            mapped = LedgeredModelBroker._public_ledger_error(error)
            self._reply(mapped.status, {'error': mapped.code})
        except (OSError, ValueError):
            self._reply(400, {'error': 'broker_request_invalid'})

    def _revoke(self, method: str, run: str, revision: str, controller: bool) -> None:
        """Explicitly enabled, controller-only, revision-bound revocation."""
        if method != 'POST' or os.environ.get(_REVOKE_ENV) != '1' or not _controller_token():
            self._reply(404, {'error': 'broker_route_not_found'})
            return
        try:
            if not controller:
                raise model_broker.BrokerError(403, 'broker_controller_token_invalid')
            if self.headers.get('Transfer-Encoding') is not None:
                raise model_broker.BrokerError(400, 'broker_request_invalid')
            if (self.headers.get_all('Content-Length') or []) not in ([], ['0']):
                raise model_broker.BrokerError(400, 'broker_request_invalid')
            self.server.service.ledger.revoke_capability_controller(run, revision)
            body = b'{"revoked":true}'
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Connection', 'close')
            self.end_headers()
            self.wfile.write(body)
            self.close_connection = True
        except model_broker.BrokerError as error:
            self._reply(error.status, {'error': error.code})
        except LedgerError as error:
            mapped = LedgeredModelBroker._public_ledger_error(error)
            self._reply(mapped.status, {'error': mapped.code})

    def _close(self, method: str, run: str, revision: str, controller: bool) -> None:
        """Controller-only close. Idempotent; off unless a controller token is set."""
        if method != 'POST' or not _controller_token():
            self._reply(404, {'error': 'broker_route_not_found'})
            return
        try:
            if not controller:
                raise model_broker.BrokerError(403, 'broker_controller_token_invalid')
            lengths = self.headers.get_all('Content-Length') or []
            if lengths not in ([], ['0']):
                raise model_broker.BrokerError(400, 'broker_request_invalid')
            self.server.service.ledger.close_run_controller(run, revision)
            body = json.dumps({'closed': True}, separators=(',', ':')).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Connection', 'close')
            self.end_headers()
            self.wfile.write(body)
            self.close_connection = True
        except model_broker.BrokerError as error:
            # A rejected controller token is a normal 403, not a dead connection:
            # an uncaught BrokerError kills the handler thread and the client sees
            # nginx 502 instead of the contract's status.
            self._reply(error.status, {'error': error.code})
        except LedgerError as error:
            mapped = LedgeredModelBroker._public_ledger_error(error)
            self._reply(mapped.status, {'error': mapped.code})

    def _close_run(self, method: str, run: str, controller: bool) -> None:
        """Compatibility alias: POST /v1/runs/{runId}/close.

        The pre-production contract names the close route by run only; the
        existing broker key is (run, revision). The body must therefore carry
        revisionId. The underlying ledger close stays idempotent and the
        controller token is still required.
        """
        if method != 'POST' or not _controller_token():
            self._reply(404, {'error': 'broker_route_not_found'})
            return
        try:
            if not controller:
                raise model_broker.BrokerError(403, 'broker_controller_token_invalid')
            if self.headers.get('Transfer-Encoding') is not None:
                raise model_broker.BrokerError(400, 'broker_request_invalid')
            lengths = self.headers.get_all('Content-Length') or []
            if len(lengths) != 1 or len(lengths[0]) > 5 or not lengths[0].isascii() or not lengths[0].isdecimal():
                raise model_broker.BrokerError(411, 'broker_content_length_required')
            length = int(lengths[0])
            if length < 2 or length > 4096:
                raise model_broker.BrokerError(400, 'broker_request_invalid')
            raw = self.rfile.read(length)
            if len(raw) != length:
                raise model_broker.BrokerError(400, 'broker_request_invalid')
            body = json.loads(raw.decode('utf-8'))
            if not isinstance(body, dict) or set(body) - {'revisionId', 'policyHash', 'reason'}:
                raise model_broker.BrokerError(400, 'broker_request_invalid')
            revision = body.get('revisionId')
            if not isinstance(revision, str) or not _REQUEST_ID.fullmatch(revision):
                raise model_broker.BrokerError(400, 'broker_request_invalid')
            for field in ('policyHash', 'reason'):
                value = body.get(field)
                if value is not None and (not isinstance(value, str) or len(value) > 128):
                    raise model_broker.BrokerError(400, 'broker_request_invalid')
            self.server.service.ledger.close_run_controller(run, revision)
            result = json.dumps({'closed': True}, separators=(',', ':')).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(result)))
            self.send_header('Connection', 'close')
            self.end_headers()
            self.wfile.write(result)
            self.close_connection = True
        except model_broker.BrokerError as error:
            self._reply(error.status, {'error': error.code})
        except LedgerError as error:
            mapped = LedgeredModelBroker._public_ledger_error(error)
            self._reply(mapped.status, {'error': mapped.code})
        except (OSError, ValueError, UnicodeError):
            self._reply(400, {'error': 'broker_request_invalid'})

    def do_POST(self):
        self._request('POST')

    def do_GET(self):
        self._request('GET')


def _require_posix() -> None:
    if os.name != 'posix':
        raise model_broker.BrokerError(503, 'broker_posix_required')


class LedgeredHTTPServer(model_broker._BoundedHTTPServer):
    """One live process per ledger; acquire ownership before crash recovery.

    Close only after serve_forever has stopped. Handler threads drain before
    releasing the lock, so a second server cannot mark active calls unknown.
    """
    daemon_threads = False

    def __init__(self, address: tuple[str, int], service: LedgeredService):
        self._lease = None
        _require_posix()
        if address[0] not in {'127.0.0.1', '::1'}:
            raise model_broker.BrokerError(503, 'broker_loopback_only')
        try:
            # Both HTTP entry points share one ownership boundary. Recovery is
            # performed only by the winner, before any request is accepted.
            self._lease = service.ledger.acquire_broker_lease()
            self.service = service
            super().__init__(address, _Handler)
            self.recovered_calls = self._lease.recovered_calls
        except BaseException as error:
            self.server_close()
            if isinstance(error, (OSError, LedgerError)):
                raise model_broker.BrokerError(503, 'broker_ledger_lease_unavailable') from None
            raise

    def server_close(self):
        try:
            if hasattr(self, 'socket'):
                super().server_close()
        finally:
            if self._lease is not None:
                self._lease.close()
                self._lease = None


def main() -> int:
    import argparse
    parser = argparse.ArgumentParser(description='Run-scoped durable DeepSeek broker (loopback only)')
    parser.add_argument('--provider-config', required=True, type=Path)
    parser.add_argument('--ledger', required=True, type=Path)
    parser.add_argument('--context-limits', required=True, type=Path)
    parser.add_argument('--port', type=int, default=18791)
    args = parser.parse_args()
    try:
        raw = json.loads(model_broker._private_file(args.context_limits).decode('utf-8'),
                         object_pairs_hook=model_broker._unique_object)
        if not isinstance(raw, list) or not 1 <= len(raw) <= 16:
            raise ValueError
        limits = []
        for item in raw:
            if not isinstance(item, dict) or set(item) != {'model', 'validatorId', 'promptTokens'}:
                raise ValueError
            if (not isinstance(item['model'], str) or not model_broker._MODEL.fullmatch(item['model'])
                    or not isinstance(item['validatorId'], str) or not _REQUEST_ID.fullmatch(item['validatorId'])
                    or type(item['promptTokens']) is not int or not 1 <= item['promptTokens'] <= 16_777_216):
                raise ValueError
            limits.append(ContextLimit(item['model'], item['validatorId'], item['promptTokens']))
        ledger = ModelLedger(args.ledger)
        broker = model_broker.ModelBroker(model_broker.load_config(args.provider_config))
        server = LedgeredHTTPServer(('127.0.0.1', args.port), LedgeredService(ledger, broker, tuple(limits)))
        try:
            server.serve_forever(poll_interval=0.25)
        finally:
            server.server_close()
        return 0
    except (model_broker.BrokerError, LedgerError) as error:
        print(error.code)
        return 2
    except (ValueError, TypeError, KeyError):
        print('broker_context_configuration_invalid')
        return 2
    except KeyboardInterrupt:
        return 0


if __name__ == '__main__':
    raise SystemExit(main())
