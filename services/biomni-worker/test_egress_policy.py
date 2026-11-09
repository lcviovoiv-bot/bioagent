"""B2-4 worker-side egress policy tests (stdlib only, no network).

Covers `services/biomni-worker/biomni_egress_policy.py`:

* the allowlist is exactly the 40 B-batch literal API hosts (re-derived from
  `docs/biomni-tools/tool-batches-20261109.json` so it cannot drift);
* HTTPS-only, exact-host matching, port checks, denial of look-alike hosts;
* redirect targets are validated before being followed;
* per-host and global token buckets with an injected clock (deterministic);
* no implicit network: without a transport every request fails closed;
* transport exceptions are re-raised unchanged (B2-4: upstream-identical error
  text), and the recorded-response replay harness works through the policy
  without ever opening a socket.

Run (no third-party packages):

    python -B -S services/biomni-worker/test_egress_policy.py
"""

from __future__ import annotations

import importlib.util
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
BATCH_JSON = REPO / "docs" / "biomni-tools" / "tool-batches-20261109.json"
REPLAY_DIR = REPO / "tests" / "biomni-tools"

sys.path.insert(0, str(HERE))

import oracle_support  # noqa: E402


def load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


egress = load_module("biomni_egress_policy_under_test", HERE / "biomni_egress_policy.py")


class FakeClock:
    def __init__(self, start: float = 1000.0):
        self.now = start

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


class FakeResponse:
    def __init__(self, status_code: int = 200, text: str = "ok", headers: dict | None = None):
        self.status_code = status_code
        self.text = text
        self.headers = headers or {}
        self.is_redirect = status_code in {301, 302, 303, 307, 308}

    def json(self):
        return json.loads(self.text)


class RecordingTransport:
    def __init__(self, routes: dict):
        self.routes = routes
        self.calls: list[tuple[str, str]] = []

    def __call__(self, method, url, *, params=None, headers=None, timeout=None):
        self.calls.append((method, url))
        if url not in self.routes:
            raise AssertionError(f"unexpected URL in test transport: {url}")
        return self.routes[url]


class AllowlistTests(unittest.TestCase):
    def test_allowlist_matches_batch_json(self):
        data = json.loads(BATCH_JSON.read_text(encoding="utf-8"))
        derived = {
            host
            for row in data["tools"]
            if row["batch"] == "B"
            for host in row["apiHosts"]
        }
        self.assertEqual(len(derived), 40, f"B-batch literal host count changed: {len(derived)}")
        self.assertEqual(set(egress.ALLOWED_HOSTS), derived)

    def test_allowed_host_passes(self):
        policy = egress.EgressPolicy()
        self.assertEqual(policy.check_url("https://rest.uniprot.org/uniprotkb/P01308"), "rest.uniprot.org")

    def test_lookalike_hosts_are_denied(self):
        policy = egress.EgressPolicy()
        for url in (
            "https://rest.uniprot.org.evil.example/x",
            "https://evil.example/rest.uniprot.org",
            "https://notrest.uniprot.org/x",
        ):
            with self.subTest(url=url):
                with self.assertRaises(egress.EgressPolicyError):
                    policy.check_url(url)

    def test_host_normalisation(self):
        policy = egress.EgressPolicy()
        for url in (
            "https://REST.UNIPROT.ORG/x",
            "https://rest.uniprot.org./x",
            "https://user:pass@rest.uniprot.org/x",
        ):
            with self.subTest(url=url):
                self.assertEqual(policy.check_url(url), "rest.uniprot.org")

    def test_scheme_and_port_are_restricted(self):
        policy = egress.EgressPolicy()
        for url in (
            "http://rest.uniprot.org/x",
            "ftp://rest.uniprot.org/x",
            "https://rest.uniprot.org:8443/x",
        ):
            with self.subTest(url=url):
                with self.assertRaises(egress.EgressPolicyError):
                    policy.check_url(url)

    def test_url_without_host_is_denied(self):
        policy = egress.EgressPolicy()
        with self.assertRaises(egress.EgressPolicyError):
            policy.check_url("not-a-url")


class TransportTests(unittest.TestCase):
    def test_no_transport_fails_closed(self):
        policy = egress.EgressPolicy()
        with self.assertRaises(egress.EgressPolicyError) as caught:
            policy.get("https://rest.uniprot.org/x")
        self.assertIn("no transport configured", str(caught.exception))

    def test_transport_exception_is_re_raised_unchanged(self):
        class Boom(Exception):
            pass

        def boom(*args, **kwargs):
            raise Boom("upstream tool error text")

        policy = egress.EgressPolicy(transport=boom)
        with self.assertRaises(Boom) as caught:
            policy.get("https://rest.uniprot.org/x")
        self.assertEqual(str(caught.exception), "upstream tool error text")

    def test_redirect_to_unlisted_host_is_denied(self):
        routes = {
            "https://rest.uniprot.org/start": FakeResponse(302, headers={"location": "https://evil.example/x"}),
        }
        policy = egress.EgressPolicy(transport=RecordingTransport(routes))
        with self.assertRaises(egress.EgressPolicyError):
            policy.get("https://rest.uniprot.org/start")

    def test_redirect_to_listed_host_is_followed(self):
        routes = {
            "https://rest.uniprot.org/start": FakeResponse(
                302, headers={"location": "https://www.ebi.ac.uk/final"}
            ),
            "https://www.ebi.ac.uk/final": FakeResponse(200, text='{"ok": true}'),
        }
        transport = RecordingTransport(routes)
        policy = egress.EgressPolicy(transport=transport)
        response = policy.get("https://rest.uniprot.org/start")
        self.assertEqual(response.json(), {"ok": True})
        self.assertEqual([url for _, url in transport.calls], [
            "https://rest.uniprot.org/start",
            "https://www.ebi.ac.uk/final",
        ])


class RateLimitTests(unittest.TestCase):
    def test_per_host_bucket_blocks_and_recovers(self):
        clock = FakeClock()
        policy = egress.EgressPolicy(
            host_rate_per_minute=60.0, host_burst=2, global_burst=10, clock=clock,
            transport=lambda *a, **k: FakeResponse(),
        )
        policy.get("https://rest.uniprot.org/a")
        policy.get("https://rest.uniprot.org/b")
        with self.assertRaises(egress.EgressRateLimited) as caught:
            policy.get("https://rest.uniprot.org/c")
        self.assertGreater(caught.exception.retry_after, 0)
        clock.advance(caught.exception.retry_after + 0.01)
        policy.get("https://rest.uniprot.org/c")

    def test_global_bucket_limits_across_hosts(self):
        clock = FakeClock()
        policy = egress.EgressPolicy(
            host_burst=10, global_rate_per_minute=60.0, global_burst=1, clock=clock,
            transport=lambda *a, **k: FakeResponse(),
        )
        policy.get("https://rest.uniprot.org/a")
        with self.assertRaises(egress.EgressRateLimited):
            policy.get("https://www.ebi.ac.uk/b")


class ReplayIntegrationTests(unittest.TestCase):
    def test_recorded_response_replays_through_policy_without_network(self):
        replay = load_module("biomni_replay_http_under_test", REPLAY_DIR / "replay_http.py")
        fixture = replay.load_fixture(REPLAY_DIR / "fixtures" / "http-replay-example-20261109.json")
        transport = replay.ReplayTransport(fixture)
        policy = egress.EgressPolicy(
            allowed_hosts=frozenset({"rest.uniprot.org"}),
            transport=lambda method, url, **kwargs: transport.get(url, params=kwargs.get("params")),
        )
        exchange = fixture["exchanges"][0]
        with oracle_support.network_disabled():
            response = policy.get(exchange["request"]["url"], params=exchange["request"].get("params"))
        self.assertEqual(response.json(), exchange["response"]["json"])

    def test_unrecorded_request_raises_replay_miss_not_network(self):
        replay = load_module("biomni_replay_http_under_test2", REPLAY_DIR / "replay_http.py")
        fixture = replay.load_fixture(REPLAY_DIR / "fixtures" / "http-replay-example-20261109.json")
        transport = replay.ReplayTransport(fixture)
        policy = egress.EgressPolicy(
            allowed_hosts=frozenset({"rest.uniprot.org"}),
            transport=lambda method, url, **kwargs: transport.get(url, params=kwargs.get("params")),
        )
        with oracle_support.network_disabled():
            with self.assertRaises(replay.ReplayMiss):
                policy.get("https://rest.uniprot.org/not-recorded")


if __name__ == "__main__":
    unittest.main(verbosity=2)
