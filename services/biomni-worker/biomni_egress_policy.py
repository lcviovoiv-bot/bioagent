"""B-batch egress policy: domain allowlist + rate limiting + injectable transport (B2-4).

The 64 B-batch tools call public databases (UniProt, NCBI E-utilities, RCSB, EBI,
FDA, ...). The plan requires their egress to leave through the GCP overseas node
with a **domain allowlist** and **rate limiting**, and their tests to replay
**recorded responses only** - never hit a real service.

This module is the worker-side, dependency-free half of that contract:

* :data:`ALLOWED_HOSTS` - the 40 literal hosts extracted from the B-batch
  evidence (`docs/biomni-tools/tool-batches-20261109.json` -> ``apiHosts``).
  A test re-derives the set from the JSON so the two cannot drift.
* :class:`EgressPolicy` - HTTPS-only, exact-host allowlist, deny-by-default,
  redirect target validation, and per-host/global token-bucket limits.
* An injectable ``transport``: there is **no default network transport**.
  Production wires the GCP egress proxy; tests wire
  ``tests/biomni-tools/replay_http.ReplayTransport`` (recorded fixtures). An
  unconfigured transport fails closed, which is how a test proves it never went
  online.

Failure semantics for B-batch tools (B2-4): transport/network exceptions are
re-raised **unchanged** so the tool returns exactly the upstream error text; a
policy denial raises :class:`EgressPolicyError` before any socket exists.
"""

from __future__ import annotations

import time
import urllib.parse
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping

# Literal API hosts extracted from the B-batch evidence. Keep sorted; the test
# `test_allowlist_matches_batch_json` re-derives this set from
# docs/biomni-tools/tool-batches-20261109.json.
ALLOWED_HOSTS = frozenset(
    {
        "alphafold.ebi.ac.uk",
        "api.fda.gov",
        "api.genome.ucsc.edu",
        "api.monarchinitiative.org",
        "api.platform.opentargets.org",
        "apiv3.iucnredlist.org",
        "biomni.stanford.edu",
        "clinicaltrials.gov",
        "dailymed.nlm.nih.gov",
        "data.rcsb.org",
        "doi.org",
        "eutils.ncbi.nlm.nih.gov",
        "files.rcsb.org",
        "github.com",
        "gnomad.broadinstitute.org",
        "iupred2a.elte.hu",
        "jaspar.elixir.no",
        "jaspar.genereg.net",
        "paleobiodb.org",
        "phenome.jax.org",
        "phenomedoc.jax.org",
        "pubchem.ncbi.nlm.nih.gov",
        "reactome.org",
        "regulomedb.org",
        "remap.univ-amu.fr",
        "rest.ensembl.org",
        "rest.kegg.jp",
        "rest.uniprot.org",
        "screen-beta-api.wenglab.org",
        "search.rcsb.org",
        "string-db.org",
        "version-12-0.string-db.org",
        "www.addgene.org",
        "www.cbioportal.org",
        "www.ebi.ac.uk",
        "www.encodeproject.org",
        "www.ensembl.org",
        "www.guidetopharmacology.org",
        "www.marinespecies.org",
        "www.protocols.io",
    }
)

ALLOWED_SCHEMES = frozenset({"https"})
ALLOWED_PORTS = frozenset({None, 443})
# Conservative defaults; the B-batch implementation may raise them per tool after
# the recorded-response suite establishes real request counts.
DEFAULT_HOST_RATE_PER_MINUTE = 30.0
DEFAULT_HOST_BURST = 5
DEFAULT_GLOBAL_RATE_PER_MINUTE = 120.0
DEFAULT_GLOBAL_BURST = 20


class EgressPolicyError(PermissionError):
    """The request was refused before any transport was used."""


class EgressRateLimited(EgressPolicyError):
    """The token bucket is empty; ``retry_after`` seconds until the next token."""

    def __init__(self, message: str, retry_after: float):
        super().__init__(message)
        self.retry_after = retry_after


def normalize_host(url: str) -> str:
    """Lowercase host without credentials, port or trailing dot."""
    parsed = urllib.parse.urlsplit(url)
    if not parsed.hostname:
        raise EgressPolicyError(f"egress policy: URL has no host: {url!r}")
    return parsed.hostname.strip().lower().rstrip(".")


def parse_host(url: str) -> tuple[str, str, int | None]:
    """Return (scheme, host, port) after validating the URL shape."""
    parsed = urllib.parse.urlsplit(url)
    scheme = (parsed.scheme or "").lower()
    host = normalize_host(url)
    try:
        port = parsed.port
    except ValueError as exc:  # invalid port text
        raise EgressPolicyError(f"egress policy: invalid port in {url!r}: {exc}") from exc
    return scheme, host, port


class TokenBucket:
    """Deterministic token bucket (injectable clock, no wall-clock dependency)."""

    def __init__(
        self,
        rate_per_minute: float,
        burst: int,
        *,
        clock: Callable[[], float] = time.monotonic,
    ):
        if rate_per_minute <= 0 or burst <= 0:
            raise ValueError("rate_per_minute and burst must be positive")
        self.rate_per_second = rate_per_minute / 60.0
        self.capacity = float(burst)
        self.tokens = float(burst)
        self.clock = clock
        self.updated_at = clock()

    def _refill(self) -> None:
        now = self.clock()
        elapsed = max(0.0, now - self.updated_at)
        self.tokens = min(self.capacity, self.tokens + elapsed * self.rate_per_second)
        self.updated_at = now

    def acquire(self, tokens: float = 1.0) -> None:
        """Consume ``tokens`` or raise EgressRateLimited with the wait time."""
        self._refill()
        if self.tokens >= tokens:
            self.tokens -= tokens
            return
        missing = tokens - self.tokens
        retry_after = missing / self.rate_per_second if self.rate_per_second else float("inf")
        raise EgressRateLimited(
            f"egress policy: rate limit exceeded (wait {retry_after:.2f}s)", retry_after
        )

    def reset(self) -> None:
        self.tokens = self.capacity
        self.updated_at = self.clock()


@dataclass
class EgressPolicy:
    """Deny-by-default HTTPS egress with per-host + global token buckets.

    ``transport(method, url, *, params=None, headers=None, timeout=None)`` must
    return the same shape as ``requests.Response`` (``status_code``/``text``/
    ``json()``). There is no implicit network fallback: when ``transport`` is
    ``None`` every request fails closed with :class:`EgressPolicyError`.
    """

    allowed_hosts: frozenset[str] = field(default_factory=lambda: ALLOWED_HOSTS)
    host_rate_per_minute: float = DEFAULT_HOST_RATE_PER_MINUTE
    host_burst: int = DEFAULT_HOST_BURST
    global_rate_per_minute: float = DEFAULT_GLOBAL_RATE_PER_MINUTE
    global_burst: int = DEFAULT_GLOBAL_BURST
    transport: Callable[..., Any] | None = None
    clock: Callable[[], float] = time.monotonic
    max_redirects: int = 3
    host_buckets: dict[str, TokenBucket] = field(default_factory=dict)
    global_bucket: TokenBucket | None = None

    def __post_init__(self) -> None:
        self.allowed_hosts = frozenset(host.lower().rstrip(".") for host in self.allowed_hosts)
        self.global_bucket = TokenBucket(
            self.global_rate_per_minute, self.global_burst, clock=self.clock
        )

    # -- checks ------------------------------------------------------------
    def check_url(self, url: str) -> str:
        """Validate scheme/host/port and return the host; raise otherwise."""
        scheme, host, port = parse_host(url)
        if scheme not in ALLOWED_SCHEMES:
            raise EgressPolicyError(f"egress policy: scheme {scheme!r} is not allowed (https only)")
        if port not in ALLOWED_PORTS:
            raise EgressPolicyError(f"egress policy: port {port} is not allowed (443 only)")
        if host not in self.allowed_hosts:
            raise EgressPolicyError(f"egress policy: host {host!r} is not in the allowlist")
        return host

    def _bucket_for(self, host: str) -> TokenBucket:
        bucket = self.host_buckets.get(host)
        if bucket is None:
            bucket = TokenBucket(self.host_rate_per_minute, self.host_burst, clock=self.clock)
            self.host_buckets[host] = bucket
        return bucket

    def acquire(self, host: str) -> None:
        assert self.global_bucket is not None
        self._bucket_for(host).acquire()
        self.global_bucket.acquire()

    # -- transport ---------------------------------------------------------
    def request(
        self,
        method: str,
        url: str,
        *,
        params: Mapping[str, Any] | None = None,
        headers: Mapping[str, str] | None = None,
        timeout: float | None = None,
    ) -> Any:
        """Checked request through the injected transport (never an implicit network)."""
        host = self.check_url(url)
        if self.transport is None:
            raise EgressPolicyError(
                "egress policy: no transport configured (tests must replay recorded responses)"
            )
        self.acquire(host)
        response = self.transport(
            method.upper(), url, params=params, headers=headers, timeout=timeout
        )
        return self._follow_redirects(method, response, timeout=timeout)

    def get(self, url: str, **kwargs: Any) -> Any:
        return self.request("GET", url, **kwargs)

    def _follow_redirects(self, method: str, response: Any, *, timeout: float | None) -> Any:
        """Validate redirect targets against the allowlist before following them."""
        redirects = 0
        while getattr(response, "is_redirect", False) or (
            getattr(response, "status_code", 200) in {301, 302, 303, 307, 308}
        ):
            location = (getattr(response, "headers", {}) or {}).get("location")
            if not location:
                break
            if redirects >= self.max_redirects:
                raise EgressPolicyError("egress policy: too many redirects")
            redirects += 1
            host = self.check_url(location)
            if self.transport is None:  # pragma: no cover - defensive
                raise EgressPolicyError("egress policy: no transport configured")
            self.acquire(host)
            response = self.transport(
                method.upper(), location, params=None, headers=None, timeout=timeout
            )
        return response

    # -- test/debug helpers ------------------------------------------------
    def reset_limits(self) -> None:
        self.host_buckets.clear()
        if self.global_bucket is not None:
            self.global_bucket.reset()
