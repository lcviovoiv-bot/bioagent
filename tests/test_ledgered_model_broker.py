"""Protocol bridge tests use a real temporary ledger and fake provider only."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services/biomni-worker"))
import ledgered_model_broker as bridge
import model_broker
import model_ledger


MODEL = "deepseek-chat"
API_KEY = "synthetic-api-key-never-real-123456789"
CLIENT_TOKEN = "synthetic-client-token-never-used-12345678901234567890"
RUN_ID = "run-broker-01"
REVISION = "rev-1"
VALIDATOR_ID = "synthetic-validator-v1"


def request_body(**changes):
    value = {"model": MODEL, "messages": [{"role": "user", "content": "synthetic prompt"}], "max_tokens": 4}
    value.update(changes)
    return json.dumps(value, separators=(",", ":")).encode()


def response_body(*, usage=True, prompt=3, completion=2):
    result = {"id": "fake", "object": "chat.completion", "created": 1, "model": MODEL,
              "choices": [{"index": 0, "message": {"role": "assistant", "content": "safe answer"}, "finish_reason": "stop"}]}
    if usage:
        result["usage"] = {"prompt_tokens": prompt, "completion_tokens": completion,
                           "total_tokens": prompt + completion}
    return json.dumps(result, separators=(",", ":")).encode()


class LedgeredBrokerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        try:
            self.root.chmod(0o700)
        except OSError:
            pass
        self.db_path = self.root / "ledger.sqlite3"
        self.ledger = model_ledger.ModelLedger(self.db_path)
        self.approval = model_ledger.Approval(
            RUN_ID, REVISION, "a" * 64, MODEL, "synthetic-rates-v1",
            100, 12, 128, 10, VALIDATOR_ID,
        )
        self.rate = model_ledger.RateCard(MODEL, "synthetic-rates-v1", 1_500_001, 2_500_001)
        self.capability = self.ledger.register_approval(self.approval, self.rate)
        self.calls = []
        self.transport = lambda payload, key, *_: self.calls.append((payload, key)) or response_body()
        self.model = model_broker.ModelBroker(model_broker.BrokerConfig(
            API_KEY, CLIENT_TOKEN, MODEL, frozenset({MODEL}), max_completion_tokens=16,
            max_total_completion_tokens=64, max_requests=16,
        ), self.transport)
        self.validator = lambda body: model_ledger.PromptTokenCeiling(
            8, VALIDATOR_ID, hashlib.sha256(body).hexdigest(),
        )
        self.wrapper = bridge.LedgeredModelBroker(self.ledger, self.model, self.approval, self.validator)

    def tearDown(self):
        self.temp.cleanup()

    def complete(self, request_id="request-1", body=None, wrapper=None):
        return (wrapper or self.wrapper).complete_for_run(
            RUN_ID, REVISION, request_id, self.capability, body or request_body(),
        )

    def test_call_reserves_settles_and_redelivers_cached_response_without_provider(self):
        original = self.complete()
        self.assertEqual(original, response_body())
        self.assertEqual(len(self.calls), 1)
        self.model._transport = lambda *_: self.fail("settled replay must not call provider")
        replay = self.complete()
        self.assertEqual(replay, original)
        self.assertEqual(len(self.calls), 1)

    def test_validator_absent_or_mismatched_fails_before_reservation_and_provider(self):
        disabled = bridge.LedgeredModelBroker(self.ledger, self.model, self.approval)
        with self.assertRaisesRegex(model_broker.BrokerError, "broker_tokenizer_unavailable"):
            self.complete(wrapper=disabled)
        bad = bridge.LedgeredModelBroker(
            self.ledger, self.model, self.approval,
            lambda body: model_ledger.PromptTokenCeiling(8, "other-validator", hashlib.sha256(body).hexdigest()),
        )
        with self.assertRaisesRegex(model_broker.BrokerError, "broker_tokenizer_unavailable"):
            self.complete(wrapper=bad)
        self.assertEqual(self.calls, [])
        # The same id remains usable because no quota or request was reserved.
        self.assertEqual(self.complete(), response_body())

    def test_request_body_conflict_never_reaches_provider_again(self):
        self.complete()
        with self.assertRaisesRegex(model_broker.BrokerError, "broker_request_conflict"):
            self.complete(body=request_body(temperature=0.25))
        self.assertEqual(len(self.calls), 1)

    def test_restart_returns_cached_bytes_and_does_not_send_again(self):
        original = self.complete()
        reopened = model_ledger.ModelLedger(self.db_path)
        new_model = model_broker.ModelBroker(self.model.config,
                                             lambda *_: self.fail("restarted replay must stay local"))
        restarted = bridge.LedgeredModelBroker(reopened, new_model, self.approval, self.validator)
        replay = self.complete(wrapper=restarted)
        self.assertEqual(replay, original)
        self.assertEqual(len(self.calls), 1)

    def test_concurrent_duplicate_request_calls_provider_once(self):
        entered = threading.Event()
        release = threading.Event()
        count = []

        def slow_transport(payload, key, *_):
            count.append(1); entered.set()
            self.assertTrue(release.wait(timeout=5))
            return response_body()

        concurrent_model = model_broker.ModelBroker(self.model.config, slow_transport)
        concurrent = bridge.LedgeredModelBroker(self.ledger, concurrent_model, self.approval, self.validator)
        results = []

        def first():
            try: results.append(("ok", self.complete(wrapper=concurrent)))
            except Exception as exc: results.append(("error", str(exc)))

        worker = threading.Thread(target=first)
        worker.start()
        self.assertTrue(entered.wait(timeout=5))
        with self.assertRaisesRegex(model_broker.BrokerError, "broker_request_outcome_unknown"):
            self.complete(wrapper=concurrent)
        release.set(); worker.join(timeout=10)
        self.assertFalse(worker.is_alive())
        self.assertEqual(count, [1])
        self.assertEqual(results[0][0], "ok")

    def test_timeout_marks_unknown_and_replay_never_retries_provider(self):
        count = []

        def timeout(*_):
            count.append(1)
            raise TimeoutError("synthetic provider timeout")

        failing_model = model_broker.ModelBroker(self.model.config, timeout)
        failing = bridge.LedgeredModelBroker(self.ledger, failing_model, self.approval, self.validator)
        with self.assertRaisesRegex(model_broker.BrokerError, "broker_upstream_unavailable"):
            self.complete(wrapper=failing)
        with self.assertRaisesRegex(model_broker.BrokerError, "broker_request_outcome_unknown"):
            self.complete(wrapper=failing)
        self.assertEqual(count, [1])

    def test_missing_or_invalid_usage_blocks_run_without_refund(self):
        missing_model = model_broker.ModelBroker(self.model.config,
                                                 lambda *_: response_body(usage=False))
        missing = bridge.LedgeredModelBroker(self.ledger, missing_model, self.approval, self.validator)
        with self.assertRaisesRegex(model_broker.BrokerError, "broker_usage_unavailable"):
            self.complete(wrapper=missing)
        with self.assertRaisesRegex(model_broker.BrokerError, "broker_request_outcome_unknown"):
            self.complete(wrapper=missing)
        self.assertEqual(self.calls, [])

    def test_usage_over_approved_prompt_ceiling_blocks_and_keeps_reservation(self):
        over = model_broker.ModelBroker(
            self.model.config, lambda *_: response_body(prompt=9, completion=2),
        )
        over_wrapper = bridge.LedgeredModelBroker(self.ledger, over, self.approval, self.validator)
        with self.assertRaisesRegex(model_broker.BrokerError, "broker_usage_overrun"):
            self.complete(wrapper=over_wrapper)
        with self.assertRaisesRegex(model_broker.BrokerError, "broker_run_blocked"):
            self.complete(request_id="request-2", wrapper=over_wrapper)

    def test_invalid_request_and_run_scope_are_rejected_without_provider(self):
        with self.assertRaisesRegex(model_broker.BrokerError, "broker_request_invalid"):
            self.complete(body=request_body(model="unapproved"))
        with self.assertRaisesRegex(model_broker.BrokerError, "broker_run_scope_invalid"):
            self.wrapper.complete_for_run("other-run", REVISION, "request-x", self.capability, request_body())
        self.assertEqual(self.calls, [])


if __name__ == "__main__":
    unittest.main()
