import base64
import dataclasses
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
from a1_effect_guardian import EffectGuardian, GuardianBinding
from a1_guardian_service import BoundGuardianDispatcher
from a1_guardian_model_sender import GuardianModelSender
from ledgered_model_broker import LedgeredModelBroker
from model_broker import BrokerConfig, ModelBroker
from model_ledger import Approval, ModelLedger, PromptTokenCeiling, RateCard


class GuardianModelSenderTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.binding = GuardianBinding('run', 'rev', 'user', 'project', 'a'*64, 'b'*64,
                                       'execution', 'instance', 'nonce', 1, 'c'*64,
                                       'sha256:'+'d'*64, 'e'*64)
        approval = Approval('run', 'rev', 'f'*64, 'deepseek-chat', 'v1', 100000, 5, 100, 100, 'synthetic', 'a'*64)
        ledger = ModelLedger(Path(self.tmp.name) / 'ledger.db')
        self.capability = ledger.register_approval(approval, RateCard('deepseek-chat', 'v1', 100, 100))
        self.calls = []
        self.response = json.dumps({'model': 'deepseek-chat', 'choices': [{'message': {'role': 'assistant', 'content': 'synthetic'}}],
                                    'usage': {'prompt_tokens': 2, 'completion_tokens': 1, 'total_tokens': 3}}).encode()
        def transport(*args):
            self.calls.append(args)
            return self.response
        config = BrokerConfig('x'*20, 'y'*32, 'deepseek-chat', frozenset({'deepseek-chat'}), max_response_bytes=47000)
        self.broker = LedgeredModelBroker(ledger, ModelBroker(config, transport), approval,
            lambda body: PromptTokenCeiling(10, 'synthetic', hashlib.sha256(body).hexdigest()))
        self.body = json.dumps({'model': 'deepseek-chat', 'messages': [{'role':'user', 'content':'hello'}], 'max_tokens': 4}).encode()
        self.payload = {'requestId': 'op', 'bodyBase64': base64.b64encode(self.body).decode()}

    def make_dispatcher(self, authorizer):
        sender = GuardianModelSender(self.binding, self.broker, self.capability, live_authorizer=authorizer)
        guardian = EffectGuardian(str(Path(self.tmp.name) / 'guardian.db'), handler=sender, bootstrap_authorizer=lambda *_: True)
        guardian.register(self.binding, None)
        return BoundGuardianDispatcher(guardian, self.binding, request_validator=sender.validate_request)

    def test_actual_ledger_and_broker_only_send_once(self):
        seen = []
        dispatcher = self.make_dispatcher(lambda *args: seen.append(args) or True)
        params = {'operationId': 'op', 'payload': self.payload}
        result = dispatcher('execute', params)
        self.assertEqual(base64.b64decode(result['result']['bodyBase64']), self.response)
        self.assertEqual(dispatcher('execute', params), {'status': 'duplicate', 'operation_state': 'completed'})
        self.assertEqual(len(self.calls), 1)
        receipt = self.broker.ledger.usage_receipt('run', 'rev', self.capability, schema=2)
        self.assertEqual(receipt['approvedInputHash'], 'f'*64)
        self.assertEqual(receipt['approvedContentDigest'], 'a'*64)
        self.assertEqual(receipt['calls'][0]['payloadSha256'], hashlib.sha256(self.body).hexdigest())
        self.assertEqual(seen, [(self.binding, 'op', hashlib.sha256(self.body).hexdigest())])
        with self.assertRaises(ValueError):
            dispatcher('execute', {'operationId': 'different', 'payload': self.payload})

    def test_missing_or_failed_live_authorization_is_unknown_no_send(self):
        dispatcher = self.make_dispatcher(None)
        params = {'operationId': 'op', 'payload': self.payload}
        self.assertEqual(dispatcher('execute', params)['status'], 'unknown')
        self.assertEqual(dispatcher('execute', params)['status'], 'duplicate')
        self.assertEqual(self.calls, [])

    def test_transport_failure_is_never_retried(self):
        def fail(*args):
            self.calls.append(args)
            raise TimeoutError()
        self.broker.broker._transport = fail
        dispatcher = self.make_dispatcher(lambda *_: True)
        params = {'operationId': 'op', 'payload': self.payload}
        self.assertEqual(dispatcher('execute', params)['status'], 'unknown')
        self.assertEqual(dispatcher('execute', params)['status'], 'duplicate')
        self.assertEqual(len(self.calls), 1)

    def test_oversized_cached_response_is_unknown_and_not_sent(self):
        self.broker.complete_for_run = lambda *_: b'x' * 47001
        dispatcher = self.make_dispatcher(lambda *_: True)
        params = {'operationId': 'op', 'payload': self.payload}
        self.assertEqual(dispatcher('execute', params)['status'], 'unknown')
        self.assertEqual(dispatcher('execute', params)['status'], 'duplicate')
        self.assertEqual(self.calls, [])
    def test_maximum_reply_fits_ipc_frame(self):
        from a1_guardian_ipc import MAX_FRAME
        envelope = {'id': chr(0x1f600)*128, 'ok': True, 'result': {'status':'completed',
                    'result': {'bodyBase64': base64.b64encode(b'x'*47000).decode('ascii')}}}
        raw = json.dumps(envelope, ensure_ascii=True, allow_nan=False, separators=(',', ':')).encode('ascii')
        self.assertLessEqual(len(raw), MAX_FRAME)
    def test_oversized_ipc_response_config_rejected_before_effect(self):
        self.broker.broker.config = dataclasses.replace(self.broker.broker.config, max_response_bytes=47001)
        with self.assertRaises(ValueError):
            GuardianModelSender(self.binding, self.broker, self.capability, live_authorizer=lambda *_: True)
        self.assertEqual(self.calls, [])
    def test_binding_and_payload_validation(self):
        with self.assertRaises(ValueError):
            GuardianModelSender(dataclasses.replace(self.binding, approved_content_digest='f'*64), self.broker, self.capability)
        sender = GuardianModelSender(self.binding, self.broker, self.capability)
        self.assertFalse(sender.validate_request(self.binding, 'op', {'requestId':'op', 'bodyBase64':'!!'}))
        self.assertFalse(sender.validate_request(self.binding, 'op', {**self.payload, 'url':'https://example.com'}))
        self.assertFalse(sender.validate_request(dataclasses.replace(self.binding, epoch=2), 'op', self.payload))


if __name__ == '__main__':
    unittest.main()





