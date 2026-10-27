"""Standard-library profile checks; synthetic metadata, no requests or keys."""
import sys
import unittest
from unittest.mock import patch
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services/biomni-worker'))
from llm_profile import validate_broker_profile, broker_temperature
import model_broker


class SharedProfileTests(unittest.TestCase):
    def test_matching_model_and_fixed_destination(self):
        validate_broker_profile('deepseek-flash', 'https://api.deepseek.com/chat/completions', {
            'BIOMNI_LLM': 'deepseek-flash', 'BIOMNI_SOURCE': 'Custom',
            'BIOMNI_CUSTOM_BASE_URL': 'https://api.deepseek.com', 'BIOMNI_TEMPERATURE': '0.7'})

    def test_mismatch_cannot_widen_the_broker(self):
        for env in [
            {'BIOMNI_LLM': 'claude-sonnet-4-5', 'BIOMNI_SOURCE': 'Anthropic'},
            {'BIOMNI_LLM': 'deepseek-flash', 'BIOMNI_CUSTOM_BASE_URL': 'https://other.invalid/v1'},
            {'LLM_MODEL': 'deepseek-chat'}, {'BIOMNI_SOURCE': 'Custom'},
            {'BIOMNI_LLM': 'deepseek-flash', 'BIOMNI_SOURCE': 'OpenAI'},
            {'BIOMNI_TEMPERATURE': 'NaN'}, {'BIOMNI_TEMPERATURE': '3'},
        ]:
            with self.assertRaisesRegex(ValueError, 'broker_model_profile_mismatch'):
                validate_broker_profile('deepseek-flash', 'https://api.deepseek.com/chat/completions', env)

    def test_legacy_and_explicit_profile_precedence(self):
        validate_broker_profile('deepseek-flash', 'https://api.deepseek.com/chat/completions', {})
        validate_broker_profile('deepseek-flash', 'https://api.deepseek.com/chat/completions', {
            'BIOMNI_LLM': 'deepseek-flash', 'BIOMNI_SOURCE': 'Custom', 'DEEPSEEK_MODEL': 'old-legacy'})
        self.assertEqual(broker_temperature({'BIOMNI_TEMPERATURE': '0.2'}), 0.2)
        self.assertIsNone(broker_temperature({}))

    def test_actual_broker_rejects_divergence_before_a_provider_request(self):
        calls = []
        config = model_broker.BrokerConfig('synthetic-key-123456789012345', 'synthetic-token-12345678901234567890', 'deepseek-flash', frozenset({'deepseek-flash'}))
        with patch.dict('os.environ', {'BIOMNI_LLM': 'different-model'}, clear=True):
            with self.assertRaisesRegex(model_broker.BrokerError, 'broker_model_profile_mismatch'):
                model_broker.ModelBroker(config, lambda *args: calls.append(args))
        self.assertEqual(calls, [])


if __name__ == '__main__':
    unittest.main()
