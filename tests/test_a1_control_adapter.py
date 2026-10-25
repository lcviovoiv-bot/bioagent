"""A1 control adapter tests use fake function objects and a fake sandbox session."""
from __future__ import annotations

import builtins
import json
import os
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services/biomni-worker"))
import a1_control_adapter as control


TOKEN = "synthetic-loopback-client-token-not-a-provider-key-123"
MODEL = "deepseek-chat"


def fake_module():
    module = types.SimpleNamespace()
    module.run_with_timeout = lambda *args, **kwargs: "ORIGINAL_RUNNER_RAN"
    module.run_python_repl = lambda code: "ORIGINAL_PYTHON_RAN"
    module.run_r_code = lambda code: "ORIGINAL_R_RAN"
    module.run_bash_script = lambda code: "ORIGINAL_BASH_RAN"
    return module


class Session:
    def __init__(self): self.calls = []
    def execute(self, language, code, timeout_seconds):
        self.calls.append((language, code, timeout_seconds))
        return {"status": "completed", "text": "isolated:" + language}


class AdapterTests(unittest.TestCase):
    def test_exact_original_callback_identities_are_dispatched_and_never_called(self):
        module = fake_module()
        original_functions = {name: getattr(module, name) for name in ("run_python_repl", "run_r_code", "run_bash_script")}
        original_runner = module.run_with_timeout
        session = Session()
        state = control.install_isolated_execution(module, session, 4)
        self.assertEqual(module.run_with_timeout(original_functions["run_python_repl"], ["print('p')"], timeout=7), "isolated:python")
        self.assertEqual(module.run_with_timeout(original_functions["run_r_code"], ("print('r')",), timeout=8), "isolated:r")
        self.assertEqual(module.run_with_timeout(original_functions["run_bash_script"], ["echo b"], timeout=9), "isolated:bash")
        self.assertEqual(session.calls, [("python", "print('p')", 7), ("r", "print('r')", 8), ("bash", "echo b", 9)])
        self.assertEqual(state.calls_used, 3)
        self.assertIsNot(module.run_with_timeout, original_runner)
        self.assertTrue(all(not str(result).startswith("ORIGINAL_") for result in ("isolated:python", "isolated:r", "isolated:bash")))

    def test_direct_callback_aliases_use_same_isolated_dispatch(self):
        module = fake_module(); session = Session()
        state = control.install_isolated_execution(module, session, 4)
        self.assertEqual(module.run_python_repl("p"), "isolated:python")
        self.assertEqual(module.run_r_code("r"), "isolated:r")
        self.assertEqual(module.run_bash_script("b"), "isolated:bash")
        self.assertEqual(module.run_with_timeout(module.run_bash_script, ["bb"], timeout=11), "isolated:bash")
        self.assertEqual(state.calls_used, 4)
        self.assertEqual([call[0] for call in session.calls], ["python", "r", "bash", "bash"])

    def test_unknown_function_callback_arguments_and_bad_code_are_rejected(self):
        module = fake_module(); session = Session()
        control.install_isolated_execution(module, session, 4)
        invalid_calls = [
            (lambda: None, ["x"], None, 1),
            (module.run_python_repl, ["x"], {"arbitrary": True}, 1),
            (module.run_python_repl, [], None, 1),
            (module.run_python_repl, [b"bytes"], None, 1),
            (module.run_python_repl, ["x"], None, True),
        ]
        for args in invalid_calls:
            with self.subTest(args=args), self.assertRaises(control.A1ControlError):
                module.run_with_timeout(*args)
        self.assertEqual(session.calls, [])

    def test_parent_counts_calls_and_refuses_budget_overflow_before_session(self):
        module = fake_module(); session = Session()
        state = control.install_isolated_execution(module, session, 1)
        module.run_with_timeout(module.run_python_repl, ["first"])
        with self.assertRaisesRegex(control.A1ControlError, "a1_execution_budget_exhausted"):
            module.run_with_timeout(module.run_r_code, ["second"])
        self.assertEqual(state.calls_used, 1)
        self.assertEqual(len(session.calls), 1)

    def test_session_failure_is_stable_and_invalid_result_is_rejected(self):
        class Leaky:
            def execute(self, *args): raise RuntimeError("prompt and secret must not appear")
        module = fake_module(); control.install_isolated_execution(module, Leaky(), 1)
        with self.assertRaisesRegex(control.A1ControlError, "a1_isolated_execution_failed") as caught:
            module.run_with_timeout(module.run_python_repl, ["x"])
        self.assertNotIn("prompt", str(caught.exception))
        module = fake_module()
        class Malformed:
            def execute(self, *args): return {"status": "failed", "text": "fake"}
        control.install_isolated_execution(module, Malformed(), 1)
        with self.assertRaisesRegex(control.A1ControlError, "a1_isolated_result_invalid"):
            module.run_with_timeout(module.run_python_repl, ["x"])

    def test_configure_agent_rejects_parent_custom_functions_and_disables_injection_when_empty(self):
        module = fake_module()
        class Agent:
            _custom_functions = {}
            _custom_tools = {}
            def _inject_custom_functions_to_repl(self): raise AssertionError("must be replaced")
        Agent.__module__ = "fake_a1_control_adapter_test"
        fake_a1 = types.ModuleType(Agent.__module__); fake_a1.A1 = Agent
        for name in ("run_with_timeout", "run_python_repl", "run_r_code", "run_bash_script"):
            setattr(fake_a1, name, getattr(module, name))
        sys.modules[fake_a1.__name__] = fake_a1
        try:
            agent = Agent(); session = Session()
            state = control.configure_agent_execution(agent, session, 2)
            self.assertEqual(agent._inject_custom_functions_to_repl(), None)
            self.assertEqual(state.calls_used, 0)
            agent = Agent(); agent._custom_functions = {"danger": lambda: None}
            with self.assertRaisesRegex(control.A1ControlError, "a1_parent_custom_functions_forbidden"):
                control.configure_agent_execution(agent, Session(), 2)
        finally:
            sys.modules.pop(fake_a1.__name__, None)

    @unittest.skipUnless(os.name == "posix", "private config ownership and mode require POSIX")
    def test_broker_client_config_accepts_only_private_loopback_model_and_token(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "client.json"
            payload = {"baseUrl": "http://127.0.0.1:18790/v1", "token": TOKEN, "model": MODEL}
            path.write_text(json.dumps(payload)); path.chmod(0o600)
            self.assertEqual(control.load_broker_client_config(path), control.BrokerClientConfig(payload["baseUrl"], TOKEN, MODEL))
            for bad in ({**payload, "baseUrl": "https://evil.invalid/v1"},
                        {**payload, "baseUrl": "http://127.0.0.1:18790/v1?redirect=x"},
                        {**payload, "model": "attacker"}, {**payload, "token": "short"}):
                path.write_text(json.dumps(bad)); path.chmod(0o600)
                with self.assertRaisesRegex(control.A1ControlError, "a1_broker_client_config_unavailable"):
                    control.load_broker_client_config(path)
            path.write_text(json.dumps(payload)); path.chmod(0o644)
            with self.assertRaisesRegex(control.A1ControlError, "a1_broker_client_config_unavailable"):
                control.load_broker_client_config(path)

    def test_llm_factory_receives_only_broker_token_and_fixed_options(self):
        path = Path("synthetic-config-unused-on-purpose")
        config = control.BrokerClientConfig("http://[::1]:18790/v1", TOKEN, MODEL)
        captured = {}
        marker = object()
        def factory(**kwargs): captured.update(kwargs); return marker
        with mock.patch.object(control, "load_broker_client_config", return_value=config):
            self.assertIs(control.create_broker_llm(path, factory), marker)
        self.assertEqual(captured, {"model": MODEL, "base_url": "http://[::1]:18790/v1", "api_key": TOKEN,
                                    "max_tokens": 2048, "streaming": False, "temperature": 0.7})
        self.assertNotIn("api.deepseek.com", captured["base_url"])


if __name__ == "__main__":
    unittest.main()
