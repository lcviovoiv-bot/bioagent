"""Record/replay HTTP layer for B-batch (public database / API) oracle tests.

WP4 rule: B-batch tests replay recorded responses and never call a live service.
This module is the replay half of that contract. It is deliberately independent of
`requests`: a fixture maps a request key (METHOD URL [+ params]) to a recorded
response, and `ReplayTransport` raises `ReplayMiss` with the exact unmatched request
instead of falling back to the network.

The `--selftest` mode proves the mechanism with a *synthetic* fixture: it is not a
recorded UniProt/NCBI response and must never be cited as one.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
EXAMPLE_FIXTURE = Path(__file__).resolve().parent / "fixtures" / "http-replay-example-20261109.json"


class ReplayMiss(KeyError):
    """No recorded response for the requested call; tests must fail, not go online."""


class ReplayResponse:
    """The subset of `requests.Response` that upstream tool bodies read."""

    def __init__(self, record: dict):
        self.status_code = int(record.get("status", 200))
        self.headers = dict(record.get("headers", {}))
        self._body = record.get("body", "")
        self._json = record.get("json")
        self.url = record.get("url", "")
        self.text = self._body if isinstance(self._body, str) else json.dumps(self._body)

    def json(self):
        if self._json is not None:
            return self._json
        return json.loads(self.text)

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"replayed HTTP {self.status_code} for {self.url}")


def request_key(method: str, url: str, params: dict | None = None) -> str:
    if not params:
        return f"{method.upper()} {url}"
    encoded = "&".join(f"{k}={v}" for k, v in sorted(params.items()))
    return f"{method.upper()} {url}?{encoded}"


class ReplayTransport:
    """Deterministic in-memory HTTP transport backed by a recorded fixture."""

    def __init__(self, fixture: dict):
        self.fixture = fixture
        self.calls: list[str] = []
        self._responses: dict[str, dict] = {}
        for case in fixture.get("exchanges", []):
            key = request_key(
                case["request"].get("method", "GET"),
                case["request"]["url"],
                case["request"].get("params"),
            )
            self._responses[key] = case["response"]

    def get(self, url: str, params: dict | None = None, **kwargs) -> ReplayResponse:
        return self.request("GET", url, params=params, **kwargs)

    def post(self, url: str, json_body=None, **kwargs) -> ReplayResponse:
        key = request_key("POST", url)
        self.calls.append(key)
        if key not in self._responses:
            raise ReplayMiss(f"no recorded response for {key}")
        return ReplayResponse(self._responses[key])

    def request(self, method: str, url: str, params: dict | None = None, **kwargs) -> ReplayResponse:
        key = request_key(method, url, params)
        self.calls.append(key)
        record = self._responses.get(key)
        if record is None:
            raise ReplayMiss(
                f"no recorded response for {key}; recorded keys: {sorted(self._responses)}"
            )
        merged = dict(record)
        merged.setdefault("url", url)
        return ReplayResponse(merged)


def load_fixture(path: Path = EXAMPLE_FIXTURE) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def install_requests_replay(requests_module, transport: ReplayTransport) -> None:
    """Monkeypatch a `requests`-like module onto the replay transport.

    Upstream database tools call `requests.get(url, headers=..., timeout=...)`; the
    patch keeps that signature and ignores every keyword except `params`.
    """

    def get(url, params=None, **kwargs):
        return transport.request("GET", url, params=params, **kwargs)

    requests_module.get = get  # type: ignore[attr-defined]
    requests_module.request = transport.request  # type: ignore[attr-defined]
    requests_module.Session = lambda: transport  # type: ignore[assignment]


def _selftest() -> int:
    fixture = load_fixture()
    if not fixture.get("synthetic", False):
        print("example fixture must be marked synthetic=true", file=sys.stderr)
        return 1
    transport = ReplayTransport(fixture)
    exchange = fixture["exchanges"][0]
    response = transport.get(exchange["request"]["url"], params=exchange["request"].get("params"))
    expected = exchange["response"].get("json")
    assert response.status_code == exchange["response"].get("status", 200)
    assert response.json() == expected, (response.json(), expected)
    try:
        transport.get("https://example.invalid/not-recorded")
    except ReplayMiss:
        pass
    else:  # pragma: no cover
        print("unrecorded request did not raise ReplayMiss", file=sys.stderr)
        return 1
    print(
        f"replay selftest ok: {len(transport.calls)} transport call(s), "
        f"{len(fixture['exchanges'])} recorded exchange(s), no network used"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(_selftest())
