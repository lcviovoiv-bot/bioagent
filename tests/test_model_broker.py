"""Credential broker tests use synthetic credentials and a fake upstream."""
from __future__ import annotations

import json
import hashlib
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest import mock
from urllib.request import Request, urlopen

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services/biomni-worker"))
import ledgered_model_broker as ledger_bridge
import model_broker as broker
import model_ledger as ledger_module


KEY = "synthetic-api-key-never-real-123456789"
TOKEN = "synthetic-client-token-never-real-12345678901234567890"
MODEL = "deepseek-chat"


def good_response(model=MODEL):
    return json.dumps({"id": "synthetic", "object": "chat.completion", "created": 1,
                       "model": model, "choices": [{"index": 0, "message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}],
                       "usage": {"prompt_tokens": 2, "completion_tokens": 1, "total_tokens": 3}}).encode()


def request_body(**changes):
    value = {"model": MODEL, "messages": [{"role": "user", "content": "synthetic prompt"}], "max_tokens": 8}
    value.update(changes)
    return json.dumps(value).encode()


class BrokerTests(unittest.TestCase):
    def config(self, **changes):
        values = dict(api_key=KEY, client_token=TOKEN, model=MODEL, allowed_models=frozenset({MODEL}),
                      max_completion_tokens=32, max_total_completion_tokens=64, max_requests=8)
        values.update(changes)
        return broker.BrokerConfig(**values)

    def test_sdk_completion_alias_is_normalized_and_duplicate_limits_rejected(self):
        seen = []
        instance = broker.ModelBroker(self.config(), lambda payload, *_: seen.append(json.loads(payload)) or good_response())
        value = json.loads(request_body())
        value['max_completion_tokens'] = value.pop('max_tokens')
        instance.complete(json.dumps(value).encode())
        self.assertEqual(seen[0]['max_tokens'], 8)
        self.assertNotIn('max_completion_tokens', seen[0])
        value['max_tokens'] = 8
        with self.assertRaisesRegex(broker.BrokerError, 'broker_request_invalid'):
            instance.complete(json.dumps(value).encode())

    @unittest.skipUnless(os.name == "posix", "mode and uid checks require POSIX")
    def test_private_config_loads_only_exact_owner_mode_and_shape(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "broker.json"
            path.write_text(json.dumps({"apiKey": KEY, "clientToken": TOKEN, "model": MODEL, "allowedModels": [MODEL]}))
            path.chmod(0o600)
            loaded = broker.load_config(path)
            self.assertEqual(loaded.model, MODEL)
            path.chmod(0o640)
            with self.assertRaisesRegex(broker.BrokerError, "broker_private_config_unavailable"):
                broker.load_config(path)

    @unittest.skipUnless(os.name == "posix", "symlink and uid checks require POSIX")
    def test_private_config_rejects_symlink_and_short_tokens_without_echo(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); target = root / "target"; link = root / "link"
            target.write_text(json.dumps({"apiKey": KEY, "clientToken": "short", "model": MODEL, "allowedModels": [MODEL]})); target.chmod(0o600)
            link.symlink_to(target)
            for path in (target, link):
                with self.assertRaises(broker.BrokerError) as caught:
                    broker.load_config(path)
                self.assertNotIn(KEY, str(caught.exception))

    def test_request_is_allowlisted_rebuilt_and_api_key_passed_only_to_transport(self):
        seen = []
        def transport(payload, key, timeout, response_limit):
            seen.append((json.loads(payload), key, timeout, response_limit))
            return good_response()
        instance = broker.ModelBroker(self.config(), transport)
        body = request_body(temperature=0.5)
        result = instance.complete(body)
        self.assertEqual(result, good_response())
        self.assertEqual(seen[0][0]["model"], MODEL)
        self.assertNotIn(KEY, result.decode())
        self.assertEqual(seen[0][1], KEY)
        self.assertEqual(seen[0][0]["temperature"], 0.5)

    def test_transport_pins_https_host_disables_proxies_and_redirects(self):
        class Response:
            status = 200
            def __enter__(self): return self
            def __exit__(self, *args): return None
            def read(self, size): return good_response()
        class Opener:
            def open(self, request, timeout):
                self.request = request
                self.timeout = timeout
                return Response()
        opener = Opener()
        with mock.patch.object(broker, "build_opener", return_value=opener) as build:
            result = broker._transport(request_body(), KEY, 5, 8192)
        self.assertEqual(result, good_response())
        self.assertEqual(opener.request.full_url, broker.UPSTREAM)
        self.assertEqual(opener.request.get_method(), "POST")
        self.assertEqual(opener.request.get_header("Authorization"), "Bearer " + KEY)
        self.assertEqual(opener.timeout, 5)
        self.assertTrue(any(isinstance(handler, broker.ProxyHandler) and handler.proxies == {} for handler in build.call_args.args))
        self.assertTrue(any(isinstance(handler, broker._NoRedirect) for handler in build.call_args.args))

    def test_rejects_arbitrary_url_model_tools_messages_and_streaming(self):
        instance = broker.ModelBroker(self.config(), lambda *args: self.fail("upstream must not be called"))
        messages = [{"role": "user", "content": "hello"}]
        invalid = [
            {"model": MODEL, "messages": messages, "base_url": "https://attacker.invalid"},
            {"model": MODEL, "messages": messages, "tools": []},
            {"model": "other-model", "messages": messages},
            {"model": MODEL, "messages": [{"role": "user", "content": [{"type": "text", "text": "x"}]}]},
            {"model": MODEL, "messages": messages, "stream": True},
            {"model": MODEL, "messages": [{"role": "assistant", "content": "x", "tool_calls": []}]},
        ]
        for value in invalid:
            with self.subTest(value=value), self.assertRaisesRegex(broker.BrokerError, "broker_request_invalid"):
                instance.complete(json.dumps(value).encode())
        with self.assertRaisesRegex(broker.BrokerError, "broker_request_invalid"):
            instance.complete(b'{"model":"deepseek-chat","model":"attacker","messages":[{"role":"user","content":"x"}]}')

    def test_budget_limits_requests_completion_tokens_and_response_bytes(self):
        instance = broker.ModelBroker(self.config(max_requests=1), lambda *args: good_response())
        instance.complete(request_body(max_tokens=8))
        with self.assertRaisesRegex(broker.BrokerError, "broker_budget_exhausted"):
            instance.complete(request_body(max_tokens=8))
        token_instance = broker.ModelBroker(self.config(max_completion_tokens=16, max_total_completion_tokens=16), lambda *args: good_response())
        token_instance.complete(request_body(max_tokens=8))
        with self.assertRaisesRegex(broker.BrokerError, "broker_budget_exhausted"):
            token_instance.complete(request_body(max_tokens=9))

    def test_transport_exception_and_upstream_key_echo_are_redacted(self):
        for transport in (lambda *args: (_ for _ in ()).throw(RuntimeError(KEY)),
                          lambda *args: (KEY + TOKEN).encode(),
                          lambda *args: json.dumps({"model": MODEL, "choices": [{"message": {"role": "assistant", "content": KEY}}]}).encode(),
                          lambda *args: json.dumps({"model": MODEL, "choices": [{"message": {"role": "assistant", "content": TOKEN}}]}).encode()):
            instance = broker.ModelBroker(self.config(), transport)
            with self.assertRaises(broker.BrokerError) as caught:
                instance.complete(request_body())
            self.assertEqual(caught.exception.code, "broker_upstream_unavailable")
            self.assertNotIn(KEY, str(caught.exception)); self.assertNotIn(TOKEN, str(caught.exception))

    def test_response_shape_and_model_are_checked(self):
        for response in (b"not json", good_response("foreign-model"), json.dumps({"model": MODEL, "choices": []}).encode()):
            instance = broker.ModelBroker(self.config(), lambda *args, raw=response: raw)
            with self.assertRaisesRegex(broker.BrokerError, "broker_upstream_unavailable"):
                instance.complete(request_body())

    def test_loopback_http_auth_route_and_content_limits(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            try:
                root.chmod(0o700)
            except OSError:
                pass
            ledger = ledger_module.ModelLedger(root / "ledger.sqlite3")
            approval = ledger_module.Approval(
                "run-http-smoke", "revision-1", "b" * 64, MODEL, "rates-http-v1",
                100, 4, 64, 16, "synthetic-validator-http-v1",
            )
            rate = ledger_module.RateCard(MODEL, "rates-http-v1", 1_500_001, 2_500_001)
            capability = ledger.register_approval(approval, rate)
            calls = []
            instance = broker.ModelBroker(self.config(), lambda *args: calls.append(args) or good_response())
            validator = lambda body: ledger_module.PromptTokenCeiling(
                8, approval.prompt_validator_id, hashlib.sha256(body).hexdigest(),
            )
            bound = ledger_bridge.LedgeredModelBroker(ledger, instance, approval, validator)
            server = broker._Server(("127.0.0.1", 0), instance, bound)
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            host, port = server.server_address
            base = f"http://{host}:{port}"
            from urllib.error import HTTPError
            try:
                with self.assertRaises(HTTPError) as unauthorized:
                    urlopen(Request(base + "/v1/chat/completions", data=request_body(), method="POST"), timeout=2)
                self.assertEqual(unauthorized.exception.code, 401)
                unauthorized.exception.close()
                request = Request(base + "/v1/chat/completions", data=request_body(), method="POST", headers={
                    "Authorization": "Bearer " + capability, "Idempotency-Key": "http-smoke-1",
                    "X-Biogenius-Run-Id": approval.run_id, "X-Biogenius-Revision": approval.revision,
                })
                with urlopen(request, timeout=2) as response:
                    self.assertEqual(response.status, 200)
                    self.assertEqual(json.load(response)["model"], MODEL)
                missing_id = Request(base + "/v1/chat/completions", data=request_body(), method="POST", headers={
                    "Authorization": "Bearer " + capability,
                    "X-Biogenius-Run-Id": approval.run_id, "X-Biogenius-Revision": approval.revision,
                })
                with self.assertRaises(HTTPError) as no_id:
                    urlopen(missing_id, timeout=2)
                self.assertEqual(no_id.exception.code, 400)
                self.assertIn("broker_request_id_required", no_id.exception.read().decode())
                no_id.exception.close()
                bad = Request(base + "/v1/other", data=request_body(), method="POST", headers={
                    "Authorization": "Bearer " + capability,
                })
                with self.assertRaises(HTTPError) as unknown:
                    urlopen(bad, timeout=2)
                self.assertEqual(unknown.exception.code, 404)
                self.assertNotIn(KEY, unknown.exception.read().decode())
                unknown.exception.close()
                self.assertEqual(len(calls), 1)
            finally:
                server.shutdown()
                server.server_close()
                worker.join(2)

    def test_non_loopback_bind_is_rejected(self):
        with self.assertRaisesRegex(broker.BrokerError, "broker_loopback_only"):
            broker._Server(("0.0.0.0", 0), broker.ModelBroker(self.config()))


class ThinkingPolicyTests(unittest.TestCase):
    def test_only_operator_configuration_disables_thinking_without_raising_tokens(self):
        from dataclasses import replace
        config = broker.BrokerConfig(KEY, TOKEN, MODEL, frozenset({MODEL}))
        body = json.dumps({'model': MODEL, 'messages': [{'role': 'user', 'content': 'compute'}], 'max_tokens': 128}).encode()
        original = json.loads(broker._parse_request(body, config)['payload'])
        self.assertNotIn('thinking', original)
        enabled = json.loads(broker._parse_request(body, replace(config, thinking_disabled=True))['payload'])
        self.assertEqual(enabled['thinking'], {'type': 'disabled'})
        self.assertEqual(enabled['max_tokens'], 128)
        changed = json.loads(body)
        changed['thinking'] = {'type': 'enabled'}
        with self.assertRaises(broker.BrokerError):
            broker._parse_request(json.dumps(changed).encode(), replace(config, thinking_disabled=True))


if __name__ == "__main__":
    unittest.main()
