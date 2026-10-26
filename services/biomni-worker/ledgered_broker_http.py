"""Run-scoped HTTP transport for the durable model ledger.

No public approval/price registration endpoint exists. A trusted operator must
register immutable approvals in ModelLedger and deliver their capabilities.
This module does not debit the application wallet or claim provider-invoice
pricing. Its run receipts are the input to that separate reconciliation step.
"""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import stat
from typing import Callable

import model_broker
from model_ledger import ModelLedger, Approval, PromptTokenCeiling, LedgerError
from ledgered_model_broker import LedgeredModelBroker

_IDENTITY = r'[A-Za-z0-9][A-Za-z0-9_-]{0,127}'
_ROUTE = re.compile(rf'/v1/approved-runs/({_IDENTITY})/revisions/({_IDENTITY})/(chat/completions|usage)\Z')
_REQUEST_ID = re.compile(_IDENTITY + r'\Z')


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
                if length > self.server.broker.config.max_request_bytes:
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

    def do_POST(self):
        self._request('POST')

    def do_GET(self):
        self._request('GET')


class LedgeredHTTPServer(model_broker._Server):
    """One live process per ledger; acquire ownership before crash recovery.

    Close only after serve_forever has stopped. Handler threads drain before
    releasing the lock, so a second server cannot mark active calls unknown.
    """
    daemon_threads = False

    def __init__(self, address: tuple[str, int], service: LedgeredService):
        self._lease = None
        self._initialized = False
        if os.name != 'posix':
            raise model_broker.BrokerError(503, 'broker_posix_required')
        import fcntl
        path = service.ledger.path.with_suffix(service.ledger.path.suffix + '.listener.lock')
        try:
            fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
            self._lease = fd
            info = os.fstat(fd)
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                    or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1):
                raise model_broker.BrokerError(503, 'broker_ledger_lease_unavailable')
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.service = service
            super().__init__(address, service.broker)
            self._initialized = True
            self.RequestHandlerClass = _Handler
            self.recovered_calls = service.ledger.recover_interrupted_calls()
        except BaseException as error:
            self.server_close()
            if isinstance(error, OSError):
                raise model_broker.BrokerError(503, 'broker_ledger_lease_unavailable') from None
            raise

    def server_close(self):
        try:
            if hasattr(self, 'socket'):
                super().server_close()
        finally:
            if self._lease is not None:
                os.close(self._lease)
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
