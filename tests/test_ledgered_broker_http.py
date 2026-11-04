"""Real loopback HTTP and private SQLite, deliberately synthetic provider/rates."""
from __future__ import annotations

import hashlib
import http.client
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services/biomni-worker'))
import model_broker
import model_ledger as ledger
from ledgered_broker_http import ContextLimit, LedgeredService, LedgeredHTTPServer
import ledgered_broker_http
from ledgered_model_broker import LedgeredModelBroker
from model_request_journal import ModelRequestJournal
from types import SimpleNamespace


class LedgeredHttpTests(unittest.TestCase):
    def setUp(self):
        # Exercise the real HTTP/SQLite/ownership composition on Windows too.
        # Only the deployment platform gate is patched; the shared ledger uses
        # real msvcrt locking here and flock on POSIX. Production stays POSIX.
        if os.name != 'posix':
            platform_gate = patch.object(ledgered_broker_http, '_require_posix')
            platform_gate.start()
            self.addCleanup(platform_gate.stop)
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / 'ledger.sqlite3'
        self.path.parent.chmod(0o700)
        self.ledger = ledger.ModelLedger(self.path)
        self.approvals = {}
        self.tokens = {}
        for run, digest in [('run-a', 'a' * 64), ('run-b', 'b' * 64)]:
            approval = ledger.Approval(run, 'rev-1', digest, 'deepseek-chat', 'synthetic-v1',
                                       10_000, 8, 64, 8, 'synthetic-context-v1')
            self.approvals[run] = approval
            self.tokens[run] = self.ledger.register_approval(approval, ledger.RateCard(
                'deepseek-chat', 'synthetic-v1', 1_000_000, 2_000_000))
        self.calls = []
        self.provider = self.response
        self.server = self.thread = None
        self.start()

    @staticmethod
    def response():
        return json.dumps({'id': 'fake', 'object': 'chat.completion', 'created': 1,
                           'model': 'deepseek-chat', 'choices': [{'index': 0,
                           'message': {'role': 'assistant', 'content': 'synthetic answer'}, 'finish_reason': 'stop'}],
                           'usage': {'prompt_tokens': 5, 'completion_tokens': 2, 'total_tokens': 7}}).encode()

    def transport(self, payload, *_):
        self.calls.append(payload)
        return self.provider()

    def start(self):
        self.ledger = ledger.ModelLedger(self.path)
        broker = model_broker.ModelBroker(model_broker.BrokerConfig(
            'synthetic-private-api-key-123456789', 'synthetic-global-token-12345678901234567890',
            'deepseek-chat', frozenset({'deepseek-chat'}), max_completion_tokens=8), self.transport)
        service = LedgeredService(self.ledger, broker, (ContextLimit('deepseek-chat', 'synthetic-context-v1', 64),))
        self.server = LedgeredHTTPServer(('127.0.0.1', 0), service)
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': .01})
        self.thread.start()

    def stop(self):
        if self.server:
            self.server.shutdown()
            self.server.server_close()
            self.thread.join(timeout=5)
            self.assertFalse(self.thread.is_alive())
            self.server = None

    def tearDown(self):
        self.stop()
        self.temp.cleanup()

    @staticmethod
    def body(content='synthetic prompt'):
        return json.dumps({'model': 'deepseek-chat', 'messages': [{'role': 'user', 'content': content}],
                           'max_tokens': 4}).encode()

    def request(self, *, run='run-a', token=None, request_id='req-1', body=None, usage=False, headers=None):
        connection = http.client.HTTPConnection(*self.server.server_address, timeout=5)
        auth = {'Authorization': 'Bearer ' + (token or self.tokens[run])}
        if not usage:
            auth['X-Biogenius-Request-Id'] = request_id
        auth.update(headers or {})
        path = f'/v1/approved-runs/{run}/revisions/rev-1/' + ('usage' if usage else 'chat/completions')
        connection.request('GET' if usage else 'POST', path, None if usage else (body or self.body()), auth)
        response = connection.getresponse()
        result = response.status, response.read()
        connection.close()
        return result

    def receipt(self, run='run-a'):
        status, raw = self.request(run=run, usage=True)
        self.assertEqual(status, 200)
        return json.loads(raw)

    def revision_close(self, token='x' * 32, run='run-a', revision='rev-1'):
        connection = http.client.HTTPConnection(*self.server.server_address, timeout=5)
        headers = {'Authorization': f'Bearer {token}', 'Content-Length': '0'}
        connection.request('POST', f'/v1/approved-runs/{run}/revisions/{revision}/close', None, headers)
        response = connection.getresponse()
        return response.status, response.read()
    def run_close(self, body='{"revisionId":"rev-1"}', token='x' * 32, run='run-a'):
        connection = http.client.HTTPConnection(*self.server.server_address, timeout=5)
        headers = {'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'}
        connection.request('POST', f'/v1/runs/{run}/close', body, headers)
        response = connection.getresponse()
        result = response.status, response.read()
        connection.close()
        return result

    def test_run_close_alias_requires_controller_token_and_revision(self):
        self.assertEqual(self.run_close()[0], 404)
        with patch.dict(os.environ, {ledgered_broker_http._CONTROLLER_ENV: 'x' * 32}, clear=False):
            self.assertEqual(self.run_close(token='wrong-token')[0], 403)
            self.assertEqual(self.run_close(body='{}')[0], 400)
            self.assertEqual(self.run_close(body='{"revisionId":"rev-1","extra":1}')[0], 400)
            self.assertEqual(self.run_close(body='{"revisionId":"../rev"}')[0], 400)
            first = self.run_close()
            self.assertEqual(first[0], 200)
            self.assertEqual(json.loads(first[1]), {'closed': True})
            self.assertEqual(self.run_close()[0], 200)
            self.assertTrue(self.receipt()['runClosed'])

    def test_revision_close_rejects_a_wrong_controller_token_with_403(self):
        # Regression: `_close` raised BrokerError out of the handler, so the
        # connection died and nginx answered 502 instead of the contract 403.
        self.assertEqual(self.revision_close()[0], 404)
        with patch.dict(os.environ, {ledgered_broker_http._CONTROLLER_ENV: 'x' * 32}, clear=False):
            status, body = self.revision_close(token='wrong-token')
            self.assertEqual(status, 403)
            self.assertEqual(json.loads(body), {'error': 'broker_controller_token_invalid'})
            self.assertEqual(self.revision_close()[0], 200)
    def test_run_capabilities_and_budgets_are_independent(self):
        self.assertEqual(self.request()[0], 200)
        self.assertEqual(self.request(run='run-b', token=self.tokens['run-a'])[0], 403)
        self.assertEqual(self.request(run='run-b')[0], 200)
        self.assertEqual(len(self.calls), 2)
        for run in self.tokens:
            receipt = self.receipt(run)
            self.assertEqual(receipt['committedCostMicrofen'], 9)
            self.assertEqual(receipt['reservedCostMicrofen'], 0)
            self.assertFalse(receipt['reconciliationReady'], 'an open run can still spend')
            self.assertNotIn('synthetic answer', json.dumps(receipt))
            self.assertNotIn(self.tokens[run], json.dumps(receipt))

    def test_controller_journal_headers_drive_real_scoped_http_replay(self):
        approval = ledger.Approval('run-c', '7', 'c' * 64, 'deepseek-chat', 'synthetic-v1',
                                   10_000, 8, 64, 8, 'synthetic-context-v1')
        token = self.ledger.issue_control_approval(approval, ledger.RateCard('deepseek-chat', 'synthetic-v1', 1_000_000, 2_000_000))
        host, port = self.server.server_address
        path = '/v1/approved-runs/run-c/revisions/7/chat/completions'
        journal = ModelRequestJournal(self.path.parent / 'journal', 'run-c', 7, f'http://{host}:{port}{path}')
        request = SimpleNamespace(method='POST', url=f'http://{host}:{port}{path}', content=self.body(), headers={})
        journal.bind(request)
        def send():
            conn = http.client.HTTPConnection(host, port, timeout=5)
            conn.request('POST', path, request.content, {**request.headers, 'Authorization': 'Bearer ' + token})
            response = conn.getresponse()
            result = response.status, response.read()
            conn.close()
            return result
        first = send()
        self.assertEqual(first[0], 200)
        journal.bind(request)
        self.assertEqual(first, send())
        self.assertEqual(len(self.calls), 1)
        request.content = self.body('changed')
        with self.assertRaises(Exception): journal.bind(request)

    def test_restart_replays_identical_response_without_send_and_conflict_is_refused(self):
        first = self.request()
        self.stop(); self.start()
        self.assertEqual(self.request(), first)
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.request(body=self.body('different content'))[0], 409)
        self.assertEqual(len(self.calls), 1)

    def test_missing_or_inconsistent_usage_blocks_new_sends_and_preserves_quote(self):
        value = json.loads(self.response())
        value['usage']['total_tokens'] = 999
        self.provider = lambda: json.dumps(value).encode()
        self.assertEqual(self.request()[0], 502)
        receipt = self.receipt()
        self.assertTrue(receipt['blocked'])
        self.assertEqual(receipt['committedCostMicrofen'], 0)
        self.assertEqual(receipt['reservedCostMicrofen'], 72)
        self.assertEqual(receipt['calls'][0]['status'], 'unknown')
        self.assertEqual(self.request(request_id='req-2')[0], 409)
        self.assertEqual(len(self.calls), 1)

    def test_close_is_immutable_future_spend_barrier_but_allows_cached_replay(self):
        first = self.request()
        self.ledger.close_run('run-a', 'rev-1', self.tokens['run-a'])
        self.ledger.close_run('run-a', 'rev-1', self.tokens['run-a'])
        self.assertTrue(self.receipt()['reconciliationReady'])
        self.assertEqual(self.request(), first)
        self.assertEqual(self.request(request_id='req-2')[0], 409)
        self.stop(); self.start()
        self.assertTrue(self.receipt()['runClosed'])
        self.assertEqual(self.request(request_id='req-3')[0], 409)
        self.assertEqual(len(self.calls), 1)

    def reserve_unfinished(self):
        digest = hashlib.sha256(self.body()).hexdigest()
        self.ledger.reserve('run-a', 'rev-1', 'req-interrupted', self.tokens['run-a'], digest,
                            ledger.PromptTokenCeiling(64, 'synthetic-context-v1', digest), 4)

    def test_second_listener_cannot_recover_a_live_owners_reservations(self):
        self.reserve_unfinished()
        with self.assertRaisesRegex(model_broker.BrokerError, 'broker_ledger_lease_unavailable'):
            LedgeredHTTPServer(('127.0.0.1', 0), self.server.service)
        self.assertEqual(self.receipt()['calls'][0]['status'], 'reserved')
        with self.assertRaisesRegex(ledger.LedgerError, 'ledger_run_unresolved'):
            self.ledger.close_run('run-a', 'rev-1', self.tokens['run-a'])

    def bound_broker(self, service):
        approval = self.approvals['run-a']
        validator = ContextLimit('deepseek-chat', 'synthetic-context-v1', 64).validator(approval)
        return LedgeredModelBroker(self.ledger, service.broker, approval, validator)

    def test_bound_listener_cannot_recover_run_scoped_listeners_live_calls(self):
        self.reserve_unfinished()
        service = self.server.service
        with self.assertRaisesRegex(model_broker.BrokerError, 'broker_ledger_unavailable'):
            model_broker._Server(('127.0.0.1', 0), service.broker, self.bound_broker(service))
        self.assertEqual(self.receipt()['calls'][0]['status'], 'reserved')

    def test_run_scoped_listener_cannot_recover_bound_listeners_live_calls(self):
        service = self.server.service
        self.stop()
        owner = model_broker._Server(('127.0.0.1', 0), service.broker, self.bound_broker(service))
        try:
            self.reserve_unfinished()
            with self.assertRaisesRegex(model_broker.BrokerError, 'broker_ledger_lease_unavailable'):
                LedgeredHTTPServer(('127.0.0.1', 0), service)
            receipt = self.ledger.usage_receipt('run-a', 'rev-1', self.tokens['run-a'])
            self.assertEqual(receipt['calls'][0]['status'], 'reserved')
        finally:
            owner.server_close()

    def test_restart_converts_interrupted_call_to_unknown_and_never_releases_it(self):
        self.reserve_unfinished()
        self.stop(); self.start()
        self.assertEqual(self.server.recovered_calls, 1)
        self.ledger.close_run('run-a', 'rev-1', self.tokens['run-a'])
        receipt = self.receipt()
        self.assertTrue(receipt['runClosed'])
        self.assertFalse(receipt['reconciliationReady'])
        self.assertEqual(receipt['reservedCostMicrofen'], 72)
        self.assertEqual(self.request(request_id='req-interrupted')[0], 409)
        self.assertEqual(self.calls, [])

    def test_request_id_framing_and_unsupported_validator_fail_before_provider(self):
        self.assertEqual(self.request(request_id='contains spaces')[0], 400)
        self.assertEqual(self.request(headers={'Transfer-Encoding': 'chunked'})[0], 400)
        self.server.service.limits.clear()
        self.assertEqual(self.request()[0], 503)
        self.assertEqual(self.receipt()['calls'], [])
        self.assertEqual(self.calls, [])

    def test_duplicate_headers_are_refused_before_spending(self):
        for duplicate, expected in [('Authorization', 403), ('Content-Length', 411), ('X-Biogenius-Request-Id', 400)]:
            connection = http.client.HTTPConnection(*self.server.server_address, timeout=5)
            connection.putrequest('POST', '/v1/approved-runs/run-a/revisions/rev-1/chat/completions')
            headers = {'Authorization': 'Bearer ' + self.tokens['run-a'],
                       'Content-Length': str(len(self.body())), 'X-Biogenius-Request-Id': 'req-header'}
            for name, value in headers.items():
                connection.putheader(name, value)
                if name == duplicate:
                    connection.putheader(name, value)
            connection.endheaders(self.body())
            response = connection.getresponse()
            self.assertEqual(response.status, expected)
            response.read(); connection.close()
        self.assertEqual(self.receipt()['calls'], [])

    def test_ceiling_cannot_be_smaller_than_verified_context_by_using_plan_limits(self):
        approval = self.approvals['run-a']
        from dataclasses import replace
        with self.assertRaisesRegex(model_broker.BrokerError, 'broker_prompt_ceiling_unverified'):
            ContextLimit('deepseek-chat', 'synthetic-context-v1', 64).validator(
                replace(approval, max_prompt_tokens=63))


class PlatformGateTests(unittest.TestCase):
    @unittest.skipIf(os.name == 'posix', 'non-POSIX production refusal')
    def test_unpatched_server_refuses_non_posix_before_using_service(self):
        with self.assertRaisesRegex(model_broker.BrokerError, 'broker_posix_required'):
            LedgeredHTTPServer(('127.0.0.1', 0), None)


if __name__ == '__main__':
    unittest.main()
