"""Real per-run broker HTTP/SQLite; synthetic provider and issuer crash seams."""
from __future__ import annotations

from dataclasses import replace
import importlib.util
import json
import os
from pathlib import Path
import sys
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services/biomni-worker'))
import a1_control_adapter as adapter
import model_ledger as ledger
import model_broker
from model_capability_issuer import issue_run_client, store_controller_client
from scoped_model_client import ScopedModelClient
import test_ledgered_broker_http as fixture


@unittest.skipUnless(os.name == 'posix', 'private capability issuance requires POSIX')
class ScopedClientTests(unittest.TestCase):
    def setUp(self):
        self.fixture = fixture.LedgeredHttpTests(methodName='runTest')
        self.fixture.setUp()
        self.addCleanup(self.fixture.tearDown)
        self.ledger = self.fixture.ledger
        self.approval = replace(self.fixture.approvals['run-a'], run_id='run-issued',
                                approved_input_hash='c' * 64)
        self.rate = ledger.RateCard('deepseek-chat', 'synthetic-v1', 1_000_000, 2_000_000)
        self.base_url = 'http://127.0.0.1:' + str(self.fixture.server.server_port) + '/v1'

    def issue(self, approval=None, rate=None):
        return issue_run_client(self.ledger, approval or self.approval, rate or self.rate, self.base_url)

    @staticmethod
    def scope(client):
        return client.run_id, client.revision, client.approved_input_hash

    def test_issuance_is_durable_idempotent_and_per_run_client_replays(self):
        config = self.issue()
        again = self.issue()
        self.assertEqual(config, again)
        client = ScopedModelClient(config)
        self.assertEqual(client.complete(self.fixture.body(), 'logical-1'), client.complete(self.fixture.body(), 'logical-1'))
        self.assertEqual(len(self.fixture.calls), 1)
        self.assertEqual(client.usage()['approvedInputHash'], self.approval.approved_input_hash)
        self.assertNotIn(config.token, repr(config))
        self.assertNotIn(config.token, repr(client))

    def test_crash_between_record_and_registration_recovers_original_capability(self):
        with mock.patch.object(self.ledger, 'register_approval', side_effect=ledger.LedgerError('ledger_storage_unavailable')):
            with self.assertRaisesRegex(adapter.A1ControlError, 'issuance_unavailable'):
                self.issue()
        record = self.ledger.path.parent / 'issued/run-issued.json'
        saved = json.loads(record.read_text())
        config = self.issue()
        self.assertEqual(config.token, saved['capability'])
        self.assertEqual(self.ledger.authorized_approval(config.run_id, config.revision, config.token), self.approval)
        self.assertEqual(self.ledger.authorized_rate(config.run_id, config.revision, config.token), self.rate)
        self.assertEqual(self.fixture.calls, [])

    def test_changed_approval_or_price_cannot_reset_issued_budget(self):
        original = self.issue()
        for approval, rate in [(replace(self.approval, max_cost_microfen=20_000), self.rate),
                               (replace(self.approval, revision='rev-2'), self.rate),
                               (self.approval, replace(self.rate, input_microfen_per_million=1))]:
            with self.assertRaisesRegex(adapter.A1ControlError, 'issuance_scope_invalid'):
                self.issue(approval, rate)
        self.assertEqual(self.issue(), original)

    def test_preexisting_approval_without_issuer_record_is_not_replaced(self):
        with self.assertRaisesRegex(adapter.A1ControlError, 'issuance_unavailable'):
            self.issue(self.fixture.approvals['run-a'])
        self.assertEqual(self.ledger.authorized_approval('run-a', 'rev-1', self.fixture.tokens['run-a']),
                         self.fixture.approvals['run-a'])

    def test_controller_file_handoff_checks_scope_private_mode_and_preserves_identity(self):
        client = self.issue()
        path = self.ledger.path.parent / 'controller.json'
        with self.assertRaisesRegex(adapter.A1ControlError, 'run_scope_invalid'):
            store_controller_client(path, client, ('wrong-run', client.revision, client.approved_input_hash))
        self.assertFalse(path.exists())
        store_controller_client(path, client, self.scope(client))
        store_controller_client(path, client, self.scope(client))
        self.assertEqual(adapter.load_broker_client_config(path), client)
        for scope in [None, ('wrong-run', client.revision, client.approved_input_hash),
                      (client.run_id, client.revision, 'd' * 64)]:
            with self.assertRaisesRegex(adapter.A1ControlError, 'run_scope_invalid'):
                adapter.create_broker_llm(path, expected_scope=scope)
        path.chmod(0o644)
        with self.assertRaisesRegex(adapter.A1ControlError, 'client_config_unavailable'):
            store_controller_client(path, client, self.scope(client))

    def test_partial_duplicate_and_hardlinked_client_configs_are_refused(self):
        config = self.issue()
        path = self.ledger.path.parent / 'controller.json'
        partial = {'baseUrl': config.base_url, 'token': config.token, 'model': config.model, 'runId': config.run_id}
        for raw in [json.dumps(partial), '{"baseUrl":"first","baseUrl":"second"}']:
            path.write_text(raw); path.chmod(0o600)
            with self.assertRaisesRegex(adapter.A1ControlError, 'client_config_unavailable'):
                adapter.load_broker_client_config(path)
        path.unlink()
        store_controller_client(path, config, self.scope(config))
        os.link(path, path.with_suffix('.linked'))
        with self.assertRaisesRegex(adapter.A1ControlError, 'client_config_unavailable'):
            adapter.load_broker_client_config(path)

    def test_bad_issuance_record_modes_links_and_partial_writes_fail_closed(self):
        self.issue()
        path = self.ledger.path.parent / 'issued/run-issued.json'
        original = path.read_bytes()
        path.chmod(0o644)
        with self.assertRaisesRegex(adapter.A1ControlError, 'issuance_unavailable'):
            self.issue()
        path.chmod(0o600)
        path.write_bytes(b'{')
        with self.assertRaisesRegex(adapter.A1ControlError, 'issuance_unavailable'):
            self.issue()
        path.write_bytes(original)
        os.link(path, path.with_suffix('.linked'))
        with self.assertRaisesRegex(adapter.A1ControlError, 'issuance_unavailable'):
            self.issue()

    def test_uncertain_response_is_not_implicitly_retried_or_refunded(self):
        config = self.issue()
        client = ScopedModelClient(config)
        def fail():
            raise model_broker.BrokerError(502, 'broker_upstream_unavailable')
        self.fixture.provider = fail
        for _ in range(2):
            with self.assertRaisesRegex(adapter.A1ControlError, 'request_outcome_unavailable'):
                client.complete(self.fixture.body(), 'logical-timeout')
        self.assertEqual(len(self.fixture.calls), 1)
        self.assertTrue(client.usage()['blocked'])
        self.assertGreater(client.usage()['reservedCostMicrofen'], 0)

    @unittest.skipUnless(importlib.util.find_spec('langchain_core'), 'real LangChain is checked in the installed cloud runtime')
    def test_real_langchain_invoke_replays_and_serializes_without_capability(self):
        from langchain_core.messages import HumanMessage, SystemMessage
        approval = replace(self.approval, max_completion_tokens=2048, max_cost_microfen=30_000)
        config = self.issue(approval)
        broker = self.fixture.server.service.broker
        self.fixture.server.service.broker = model_broker.ModelBroker(replace(broker.config, max_completion_tokens=2048), self.fixture.transport)
        self.fixture.server.broker = self.fixture.server.service.broker
        path = self.ledger.path.parent / 'controller.json'
        store_controller_client(path, config, self.scope(config))
        llm = adapter.create_broker_llm(path, expected_scope=self.scope(config))
        messages = [SystemMessage(content='synthetic system'), HumanMessage(content='synthetic prompt')]
        first = llm.invoke(messages, broker_request_id='logical-langchain-1')
        second = llm.invoke(messages, broker_request_id='logical-langchain-1')
        self.assertEqual(first.content, 'synthetic answer')
        self.assertEqual(second.content, first.content)
        self.assertEqual(len(self.fixture.calls), 1)
        self.assertNotIn(config.token, repr(llm))
        self.assertNotIn(config.token, str(llm.model_dump()))
        with self.assertRaisesRegex(adapter.A1ControlError, 'request_invalid'):
            llm.invoke(messages, extra_headers={'redirect': 'no'})
        self.assertEqual(len(self.fixture.calls), 1)


if __name__ == '__main__':
    unittest.main()
