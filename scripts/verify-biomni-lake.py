#!/usr/bin/env python3
"""Measure, fill and verify ``data/biomni-data-lake/manifest.json``.

Why this script exists
----------------------
The biomni data lake is ~11 GB of reference files served from
``https://biomni-release.s3.amazonaws.com/data_lake``. The manifest that pins
them ships ``sha256`` / ``sizeBytes`` / ``license`` as ``null`` on purpose: the
lake is not mounted in CI and the project rule is *never fabricate hashes*.
This script is the honest way to replace those ``null``s with measured values.

Modes (mutually exclusive)
--------------------------
``--probe``
    Cheap ``Range: bytes=0-0`` request per object: total size + ETag only.
    Useful to see what the lake looks like without transferring 11 GB.

``--fill``
    Stream every object once and hash it on the fly (``hashlib.sha256`` over the
    socket, 1 MiB chunks). Nothing is written to disk -- the 11 GB never lands
    on the box, which matters because the runner only has ~18 GB free. The
    measured ``sha256`` / ``sizeBytes`` are written back into the manifest.

``--verify`` (default)
    No network at all. Validates the manifest contract and, when evidence JSONL
    exists, cross-checks every locked ``sha256`` / ``sizeBytes`` against the
    measurement that produced it.

Evidence
--------
Every measurement is appended to
``data/biomni-data-lake/evidence/lake-hashes-<UTC>.jsonl``, one JSON object per
line::

    {"id": ..., "url": ..., "httpStatus": 200, "bytes": 5587239,
     "sha256": "<64 lowercase hex>", "etag": ..., "elapsedMs": 1234,
     "ts": "2026-12-05T08:39:35Z"}

The same files are the **resume index**: ``--fill`` skips any id that already
has a good record (HTTP 200, positive byte count, well-formed sha256), so an
interrupted 11 GB run restarts where it stopped instead of re-downloading.

``license`` is deliberately **not** filled. The upstream release bucket
publishes no per-dataset license, and the manifest contract forbids inventing
one; it stays ``null`` and is reported as pending instead.

Exit code is 0 only when every selected resource is measured and the manifest is
consistent, so CI can gate on it.

Usage
-----
    python scripts/verify-biomni-lake.py --verify --json
    python scripts/verify-biomni-lake.py --probe --json
    python scripts/verify-biomni-lake.py --fill --jobs 4 --json
    python scripts/verify-biomni-lake.py --fill --only DepMap_Model.csv,hp.obo
"""

from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import json
import os
import pathlib
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Iterable, Sequence

# --------------------------------------------------------------------------- #
# constants
# --------------------------------------------------------------------------- #

#: Repository root (``<repo>/scripts/verify-biomni-lake.py`` -> ``<repo>``).
ROOT = pathlib.Path(__file__).resolve().parents[1]

#: Default manifest location.
DEFAULT_MANIFEST = ROOT / "data" / "biomni-data-lake" / "manifest.json"

#: Directory holding the measurement evidence (one JSONL per run).
EVIDENCE_DIRNAME = "evidence"

#: Read size for the streaming hash loop.
CHUNK = 1 << 20

#: A manifest ``sha256`` is exactly this: 64 lowercase hex characters.
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")

#: S3 refuses requests without a browser-ish UA from some networks; be explicit.
USER_AGENT = "bioagent-lake-verifier/1 (+https://github.com/; biomni-data-lake)"

#: HTTP statuses worth retrying (the rest fail fast).
RETRYABLE_STATUS = frozenset({408, 425, 429, 500, 502, 503, 504})

#: Manifest formats that must be flagged ``untrusted`` (pickle deserialisation).
UNTRUSTED_FORMATS = frozenset({"pkl"})

#: Characters S3 accepts in an object key for this prefix; used to reject
#: hand-edited ``sourceUrl`` values that would smuggle a path traversal in.
_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/@+-]*$")


class MeasurementError(RuntimeError):
    """A single object could not be measured (network, HTTP status, short read)."""


# --------------------------------------------------------------------------- #
# manifest IO
# --------------------------------------------------------------------------- #
def load_manifest(path: pathlib.Path) -> dict[str, Any]:
    """Read the manifest document, preserving key order for a minimal diff."""
    with path.open("r", encoding="utf-8") as handle:
        doc = json.load(handle)
    if not isinstance(doc, dict) or not isinstance(doc.get("resources"), list):
        raise ValueError(f"{path}: not a data lake manifest (no resources array)")
    return doc


def dump_manifest(doc: dict[str, Any]) -> str:
    """Serialise the manifest exactly as the repo stores it: 2-space, LF, final newline."""
    return json.dumps(doc, ensure_ascii=False, indent=2) + "\n"


def write_manifest(path: pathlib.Path, doc: dict[str, Any]) -> bool:
    """Write ``doc`` to ``path`` as UTF-8/LF. Returns True when bytes changed."""
    payload = dump_manifest(doc).encode("utf-8")
    try:
        if path.read_bytes() == payload:
            return False
    except OSError:
        pass
    with path.open("wb") as handle:
        handle.write(payload)
    return True


def select_resources(
    resources: Sequence[dict[str, Any]], only: str | None
) -> list[dict[str, Any]]:
    """Filter resources by a comma separated ``--only`` spec.

    A token matches an id exactly, otherwise as a case-insensitive substring, so
    ``--only parquet`` works for a smoke test and ``--only hp.obo`` for one file.
    Unknown tokens raise instead of silently measuring nothing.

    Raises:
        ValueError: when a token matches no resource at all.
    """
    if not only:
        return list(resources)
    tokens = [token.strip() for token in only.split(",") if token.strip()]
    if not tokens:
        return list(resources)
    chosen: list[dict[str, Any]] = []
    unknown: list[str] = []
    for token in tokens:
        lowered = token.lower()
        exact = [r for r in resources if r.get("id") == token]
        hits = exact or [r for r in resources if lowered in str(r.get("id", "")).lower()]
        if not hits:
            unknown.append(token)
            continue
        for hit in hits:
            if hit not in chosen:
                chosen.append(hit)
    if unknown:
        raise ValueError(f"--only matched no resource: {', '.join(unknown)}")
    return chosen


# --------------------------------------------------------------------------- #
# measurement (network)
# --------------------------------------------------------------------------- #
def _throttle(started: float, transferred: int, rate_limit_bps: int) -> None:
    """Sleep just enough to keep the average rate at or below ``rate_limit_bps``."""
    if rate_limit_bps <= 0:
        return
    expected = transferred / float(rate_limit_bps)
    elapsed = time.monotonic() - started
    if expected > elapsed:
        time.sleep(min(expected - elapsed, 5.0))


def _request(url: str, range_bytes: str | None) -> urllib.request.Request:
    """Build a GET request with the headers this bucket needs."""
    headers = {"User-Agent": USER_AGENT, "Accept-Encoding": "identity"}
    if range_bytes is not None:
        headers["Range"] = f"bytes={range_bytes}"
    return urllib.request.Request(url, headers=headers, method="GET")


def measure_stream(
    url: str,
    *,
    timeout: float = 180.0,
    retries: int = 3,
    rate_limit_bps: int = 0,
) -> dict[str, Any]:
    """Stream ``url`` once and return ``{httpStatus, bytes, sha256, etag, elapsedMs}``.

    The body is hashed as it arrives and then dropped, so the caller pays no disk
    cost regardless of object size. ``bytes`` is the number of bytes actually
    read off the socket, which is the only trustworthy size when the server uses
    chunked transfer encoding.

    Raises:
        MeasurementError: after ``retries`` attempts fail (network error, retryable
            HTTP status, or an empty/short body).
    """
    last_error = "no attempt made"
    for attempt in range(retries + 1):
        started = time.monotonic()
        digest = hashlib.sha256()
        transferred = 0
        try:
            with urllib.request.urlopen(_request(url, None), timeout=timeout) as response:
                status = int(getattr(response, "status", 0) or 0)
                etag = (response.headers.get("ETag") or "").strip('"') or None
                while True:
                    chunk = response.read(CHUNK)
                    if not chunk:
                        break
                    transferred += len(chunk)
                    digest.update(chunk)
                    _throttle(started, transferred, rate_limit_bps)
            elapsed_ms = int((time.monotonic() - started) * 1000)
            if status != 200:
                raise MeasurementError(f"HTTP {status}")
            if transferred <= 0:
                raise MeasurementError("empty body (0 bytes)")
            return {
                "httpStatus": status,
                "bytes": transferred,
                "sha256": digest.hexdigest(),
                "etag": etag,
                "elapsedMs": elapsed_ms,
            }
        except urllib.error.HTTPError as exc:
            elapsed_ms = int((time.monotonic() - started) * 1000)
            last_error = f"HTTP {exc.code}"
            if exc.code not in RETRYABLE_STATUS:
                raise MeasurementError(last_error) from exc
            # A retryable status still yields a usable record for the evidence.
            if attempt >= retries:
                return {
                    "httpStatus": int(exc.code),
                    "bytes": 0,
                    "sha256": None,
                    "etag": None,
                    "elapsedMs": elapsed_ms,
                }
        except (urllib.error.URLError, TimeoutError, OSError, MeasurementError) as exc:
            last_error = f"{type(exc).__name__}: {exc}"
        if attempt < retries:
            time.sleep(min(2.0 * (attempt + 1), 10.0))
    raise MeasurementError(f"{url}: {last_error}")


def probe_object(
    url: str, *, timeout: float = 60.0, retries: int = 2
) -> dict[str, Any]:
    """Return ``{httpStatus, bytes, etag, elapsedMs}`` from a 1-byte range request.

    ``bytes`` comes from ``Content-Range: bytes 0-0/<total>``, i.e. the full
    object size, not the 1 byte actually transferred. This is the cheap way to
    learn the lake's shape (and to pick small files for a smoke test).

    Raises:
        MeasurementError: when the size cannot be determined.
    """
    last_error = "no attempt made"
    for attempt in range(retries + 1):
        started = time.monotonic()
        try:
            with urllib.request.urlopen(
                _request(url, "0-0"), timeout=timeout
            ) as response:
                status = int(getattr(response, "status", 0) or 0)
                etag = (response.headers.get("ETag") or "").strip('"') or None
                content_range = response.headers.get("Content-Range") or ""
                response.read(1)
            elapsed_ms = int((time.monotonic() - started) * 1000)
            total = _total_from_content_range(content_range)
            if total is None:
                raise MeasurementError(
                    f"no Content-Range total (status {status}, Content-Range {content_range!r})"
                )
            return {"httpStatus": status, "bytes": total, "etag": etag, "elapsedMs": elapsed_ms}
        except urllib.error.HTTPError as exc:
            last_error = f"HTTP {exc.code}"
            if exc.code not in RETRYABLE_STATUS:
                raise MeasurementError(last_error) from exc
        except (urllib.error.URLError, TimeoutError, OSError, MeasurementError) as exc:
            last_error = f"{type(exc).__name__}: {exc}"
        if attempt < retries:
            time.sleep(min(2.0 * (attempt + 1), 10.0))
    raise MeasurementError(f"{url}: {last_error}")


def _total_from_content_range(value: str) -> int | None:
    """Parse ``bytes 0-0/12345`` -> ``12345`` (``None`` when the server omits it)."""
    if "/" not in value:
        return None
    tail = value.rsplit("/", 1)[1].strip()
    if not tail.isdigit():
        return None
    return int(tail)


# --------------------------------------------------------------------------- #
# evidence JSONL
# --------------------------------------------------------------------------- #
def evidence_path(manifest_path: pathlib.Path, stamp: str) -> pathlib.Path:
    """Return ``<manifest dir>/evidence/lake-hashes-<stamp>.jsonl``."""
    return manifest_path.parent / EVIDENCE_DIRNAME / f"lake-hashes-{stamp}.jsonl"


def utc_stamp(moment: float | None = None) -> str:
    """Compact UTC stamp for file names: ``20261205T083912Z``."""
    return time.strftime("%Y%m%dT%H%M%SZ", time.gmtime(moment))


def utc_iso(moment: float | None = None) -> str:
    """RFC3339 UTC timestamp used inside evidence rows."""
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(moment))


def read_evidence(paths: Iterable[pathlib.Path]) -> dict[str, dict[str, Any]]:
    """Merge evidence JSONL files into ``{id: newest good record}``.

    Malformed lines are skipped rather than aborting: a half-written tail after a
    hard kill must not invalidate the rest of the file. When the same id appears
    twice, the later ``ts`` wins.
    """
    index: dict[str, dict[str, Any]] = {}
    for path in paths:
        try:
            text = path.read_text(encoding="utf-8")
        except OSError:
            continue
        for line in text.splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(row, dict):
                continue
            identifier = row.get("id")
            if not isinstance(identifier, str) or not identifier:
                continue
            previous = index.get(identifier)
            if previous is None or str(row.get("ts", "")) >= str(previous.get("ts", "")):
                index[identifier] = row
    return index


def is_good_record(record: dict[str, Any] | None) -> bool:
    """True when ``record`` is a usable measurement (200, positive bytes, valid sha256)."""
    if not isinstance(record, dict):
        return False
    if record.get("httpStatus") != 200:
        return False
    size = record.get("bytes")
    if not isinstance(size, int) or size <= 0:
        return False
    digest = record.get("sha256")
    return isinstance(digest, str) and bool(SHA256_RE.match(digest))


class EvidenceWriter:
    """Append-only JSONL writer; flushes each row so a kill loses at most one."""

    def __init__(self, path: pathlib.Path) -> None:
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._handle = path.open("a", encoding="utf-8", newline="\n")

    def append(self, record: dict[str, Any]) -> None:
        """Write one record as a single JSON line and flush it."""
        line = json.dumps(record, ensure_ascii=False, sort_keys=True)
        with self._lock:
            self._handle.write(line + "\n")
            self._handle.flush()
            os.fsync(self._handle.fileno())

    def close(self) -> None:
        """Close the underlying handle (idempotent)."""
        with self._lock:
            if not self._handle.closed:
                self._handle.close()

    def __enter__(self) -> "EvidenceWriter":
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()


# --------------------------------------------------------------------------- #
# manifest mutation
# --------------------------------------------------------------------------- #
def apply_measurements(
    doc: dict[str, Any], index: dict[str, dict[str, Any]]
) -> dict[str, Any]:
    """Copy measured ``sha256`` / ``sizeBytes`` from ``index`` into the manifest.

    Only good records are applied, so a failed object keeps its ``null`` instead
    of inheriting a wrong value. ``license`` is never touched: the upstream bucket
    publishes no per-dataset license and the contract forbids guessing one.

    Returns:
        ``{"measured": n, "total": n, "pending": [ids without a good record]}``.
    """
    resources = doc["resources"]
    measured = 0
    pending: list[str] = []
    for resource in resources:
        record = index.get(str(resource.get("id", "")))
        if is_good_record(record):
            resource["sha256"] = record["sha256"]
            resource["sizeBytes"] = int(record["bytes"])
            measured += 1
        else:
            pending.append(str(resource.get("id", "")))
    return {"measured": measured, "total": len(resources), "pending": pending}


def coverage_of(doc: dict[str, Any]) -> dict[str, Any]:
    """Return ``{measured, total, pending}`` computed from the manifest itself."""
    resources = doc["resources"]
    pending = [
        str(resource.get("id", ""))
        for resource in resources
        if not (
            isinstance(resource.get("sha256"), str)
            and SHA256_RE.match(str(resource["sha256"]))
            and isinstance(resource.get("sizeBytes"), int)
            and not isinstance(resource.get("sizeBytes"), bool)
            and int(resource["sizeBytes"]) > 0
        )
    ]
    return {"measured": len(resources) - len(pending), "total": len(resources), "pending": pending}


def describe_note(doc: dict[str, Any], evidence_rel: str | None) -> str:
    """Build the manifest ``note``: what was measured, what is still open."""
    coverage = coverage_of(doc)
    measured, total = coverage["measured"], coverage["total"]
    where = evidence_rel or f"data/biomni-data-lake/{EVIDENCE_DIRNAME}/lake-hashes-<UTC>.jsonl"
    if total and measured == total:
        state = f"Coverage {measured}/{total} resources; verified=true because every one is locked."
    else:
        state = (
            f"Coverage {measured}/{total} resources; verified stays false until "
            f"{total}/{total} are measured."
        )
    return (
        "sha256/sizeBytes are measured, never invented: scripts/verify-biomni-lake.py --fill "
        f"streams each object from the S3 origin and hashes it in flight (evidence: {where}). "
        f"{state} verified only means 'the hash is locked', not 're-hashed on this disk' -- the "
        "on-disk comparison is verifyLakeManifest()/--verify against that evidence. license stays "
        "null on purpose -- the upstream release bucket publishes no per-dataset license, so none "
        "is guessed (pending gate, see docs/biomni-parity)."
    )


def finalise(doc: dict[str, Any], evidence_rel: str | None) -> dict[str, Any]:
    """Recompute ``verified`` and ``note`` from the current resource values."""
    coverage = coverage_of(doc)
    doc["verified"] = coverage["measured"] == coverage["total"] and coverage["total"] > 0
    doc["note"] = describe_note(doc, evidence_rel)
    return coverage


# --------------------------------------------------------------------------- #
# contract verification (no network)
# --------------------------------------------------------------------------- #
def verify_contract(doc: dict[str, Any]) -> list[str]:
    """Validate the manifest contract; returns violations (empty list = valid).

    Mirrors ``validateDataLakeManifest`` in
    ``src/lib/agent/biomni/data-lake-manifest.ts`` so the TypeScript suite and this
    script agree on what a legal manifest looks like.
    """
    errors: list[str] = []
    if doc.get("schemaVersion") != 1:
        errors.append("schemaVersion must be 1")
    s3_root = doc.get("s3Root")
    if not isinstance(s3_root, str) or not s3_root.startswith("https://"):
        errors.append("s3Root must be an https URL")
        return errors
    resources = doc.get("resources")
    if not isinstance(resources, list):
        return errors + ["resources must be an array"]

    seen: set[str] = set()
    for resource in resources:
        if not isinstance(resource, dict):
            errors.append("resource must be an object")
            continue
        identifier = resource.get("id")
        if not isinstance(identifier, str) or not identifier:
            errors.append("resource must have a non-empty string id")
            continue
        if identifier in seen:
            errors.append(f"duplicate id '{identifier}'")
            continue
        seen.add(identifier)
        if not _SAFE_ID_RE.match(identifier):
            errors.append(f"'{identifier}': id contains characters that are unsafe in a URL")
        url = resource.get("sourceUrl")
        if not isinstance(url, str) or not url.startswith(s3_root + "/"):
            errors.append(f"'{identifier}': sourceUrl must start with s3Root")
        elif url != f"{s3_root}/{identifier}":
            errors.append(f"'{identifier}': sourceUrl must be exactly s3Root + '/' + id")
        digest = resource.get("sha256")
        if digest is not None and not (isinstance(digest, str) and SHA256_RE.match(digest)):
            errors.append(f"'{identifier}': sha256 must be 64 lowercase hex or null")
        size = resource.get("sizeBytes")
        if size is not None and (
            not isinstance(size, int) or isinstance(size, bool) or size <= 0
        ):
            errors.append(f"'{identifier}': sizeBytes must be a positive integer or null")
        if not isinstance(resource.get("untrusted"), bool):
            errors.append(f"'{identifier}': untrusted must be boolean")
        if resource.get("format") in UNTRUSTED_FORMATS and resource.get("untrusted") is not True:
            errors.append(f"'{identifier}': pkl format must be marked untrusted")
    return errors


def cross_check_evidence(
    doc: dict[str, Any], index: dict[str, dict[str, Any]]
) -> list[str]:
    """Compare locked manifest values against the evidence that produced them."""
    problems: list[str] = []
    for resource in doc["resources"]:
        identifier = str(resource.get("id", ""))
        digest = resource.get("sha256")
        if not isinstance(digest, str):
            continue
        record = index.get(identifier)
        if record is None:
            problems.append(f"'{identifier}': has a locked sha256 but no evidence record")
            continue
        if not is_good_record(record):
            problems.append(f"'{identifier}': evidence record is not a successful measurement")
            continue
        if record["sha256"] != digest:
            problems.append(
                f"'{identifier}': locked sha256 differs from evidence ({record['sha256']})"
            )
        if int(record["bytes"]) != resource.get("sizeBytes"):
            problems.append(
                f"'{identifier}': locked sizeBytes {resource.get('sizeBytes')} "
                f"differs from evidence ({record['bytes']})"
            )
    return problems


def verify_document(
    doc: dict[str, Any], index: dict[str, dict[str, Any]]
) -> dict[str, Any]:
    """Run the full offline verification and return a machine readable report."""
    contract = verify_contract(doc)
    evidence = cross_check_evidence(doc, index)
    coverage = coverage_of(doc)
    expected_verified = coverage["measured"] == coverage["total"] and coverage["total"] > 0
    flag_problems: list[str] = []
    if bool(doc.get("verified")) != expected_verified:
        flag_problems.append(
            f"verified={doc.get('verified')} but coverage is "
            f"{coverage['measured']}/{coverage['total']}"
        )
    licenses_pending = [str(r.get("id", "")) for r in doc["resources"] if r.get("license") is None]
    return {
        "mode": "verify",
        "ok": not (contract or evidence or flag_problems),
        "coverage": {"measured": coverage["measured"], "total": coverage["total"]},
        "pending": coverage["pending"],
        "contractErrors": contract,
        "evidenceErrors": evidence,
        "flagErrors": flag_problems,
        "evidenceRecords": len(index),
        "licensePending": len(licenses_pending),
        "verified": bool(doc.get("verified")),
    }


# --------------------------------------------------------------------------- #
# runners
# --------------------------------------------------------------------------- #
def run_fill(
    doc: dict[str, Any],
    targets: Sequence[dict[str, Any]],
    *,
    writer: EvidenceWriter,
    index: dict[str, dict[str, Any]],
    jobs: int,
    timeout: float,
    retries: int,
    rate_limit_bps: int,
    resume: bool,
    progress: bool,
) -> tuple[dict[str, Any], list[dict[str, str]]]:
    """Measure ``targets`` concurrently, appending every result to ``writer``.

    Returns:
        ``(report, failures)`` where ``failures`` lists ``{id, error}`` for objects
        that could not be measured.
    """
    todo: list[dict[str, Any]] = []
    skipped = 0
    for resource in targets:
        if resume and is_good_record(index.get(str(resource.get("id", "")))):
            skipped += 1
            continue
        todo.append(resource)

    failures: list[dict[str, str]] = []
    lock = threading.Lock()
    done = 0

    def work(resource: dict[str, Any]) -> None:
        nonlocal done
        identifier = str(resource["id"])
        url = str(resource["sourceUrl"])
        started_wall = time.time()
        try:
            result = measure_stream(
                url, timeout=timeout, retries=retries, rate_limit_bps=rate_limit_bps
            )
        except MeasurementError as exc:
            with lock:
                failures.append({"id": identifier, "error": str(exc)})
                done += 1
                if progress:
                    print(f"[{done}/{len(todo)}] FAIL {identifier}: {exc}", file=sys.stderr)
            return
        record = {
            "id": identifier,
            "url": url,
            "httpStatus": result["httpStatus"],
            "bytes": result["bytes"],
            "sha256": result["sha256"],
            "etag": result["etag"],
            "elapsedMs": result["elapsedMs"],
            "ts": utc_iso(started_wall),
        }
        writer.append(record)
        with lock:
            index[identifier] = record
            done += 1
            if progress:
                print(
                    f"[{done}/{len(todo)}] {identifier} {result['bytes']} bytes "
                    f"{result['sha256']} ({result['elapsedMs']} ms)",
                    file=sys.stderr,
                )

    started = time.monotonic()
    workers = max(1, min(jobs, len(todo) or 1))
    if todo:
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [pool.submit(work, resource) for resource in todo]
            for future in concurrent.futures.as_completed(futures):
                future.result()  # worker swallows its own errors; this surfaces bugs
    elapsed_ms = int((time.monotonic() - started) * 1000)

    applied = apply_measurements(doc, index)
    return (
        {
            "mode": "fill",
            "requested": len(targets),
            "downloaded": len(todo),
            "resumed": skipped,
            "elapsedMs": elapsed_ms,
            "measured": applied["measured"],
            "total": applied["total"],
        },
        failures,
    )


def run_probe(
    targets: Sequence[dict[str, Any]], *, jobs: int, timeout: float, retries: int, progress: bool
) -> tuple[list[dict[str, Any]], list[dict[str, str]]]:
    """Probe every target's size with a 1-byte range request (no full download)."""
    rows: list[dict[str, Any]] = []
    failures: list[dict[str, str]] = []
    lock = threading.Lock()

    def work(resource: dict[str, Any]) -> None:
        identifier = str(resource["id"])
        try:
            result = probe_object(str(resource["sourceUrl"]), timeout=timeout, retries=retries)
        except MeasurementError as exc:
            with lock:
                failures.append({"id": identifier, "error": str(exc)})
            return
        row = {"id": identifier, "url": resource["sourceUrl"], **result}
        with lock:
            rows.append(row)
            if progress:
                print(f"probe {identifier}: {result['bytes']} bytes", file=sys.stderr)

    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, min(jobs, len(targets) or 1))) as pool:
        for future in concurrent.futures.as_completed([pool.submit(work, t) for t in targets]):
            future.result()
    rows.sort(key=lambda row: row["id"])
    return rows, failures


def existing_evidence(manifest_path: pathlib.Path) -> list[pathlib.Path]:
    """Every ``lake-hashes-*.jsonl`` next to the manifest, oldest first."""
    directory = manifest_path.parent / EVIDENCE_DIRNAME
    try:
        return sorted(directory.glob("lake-hashes-*.jsonl"))
    except OSError:
        return []


def _human_bytes(value: int) -> str:
    """Render a byte count in decimal units (``15.05 GB``), matching how the docs quote the lake."""
    size = float(value)
    for unit in ("B", "kB", "MB", "GB", "TB"):
        if size < 1000 or unit == "TB":
            return f"{int(size)} B" if unit == "B" else f"{size:.2f} {unit}"
        size /= 1000
    return f"{size:.2f} TB"


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #
def build_parser() -> argparse.ArgumentParser:
    """Construct the argument parser (kept separate so tests can introspect it)."""
    parser = argparse.ArgumentParser(
        prog="verify-biomni-lake.py",
        description="Measure (--fill), probe (--probe) or verify (--verify) the biomni data lake manifest.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--fill",
        action="store_true",
        help="stream every object once, hash it in flight and write sha256/sizeBytes into the manifest",
    )
    mode.add_argument(
        "--probe",
        action="store_true",
        help="1-byte range request per object: report sizes only, change nothing",
    )
    mode.add_argument(
        "--verify",
        action="store_true",
        help="offline check of the manifest contract + evidence cross-check (default)",
    )
    parser.add_argument(
        "--manifest",
        default=str(DEFAULT_MANIFEST),
        help="manifest path (default: data/biomni-data-lake/manifest.json)",
    )
    parser.add_argument(
        "--only",
        default=None,
        help="comma separated ids (or substrings) to restrict the run to",
    )
    parser.add_argument(
        "--evidence",
        default=None,
        help="evidence JSONL to append to (default: <manifest dir>/evidence/lake-hashes-<UTC>.jsonl)",
    )
    parser.add_argument(
        "--jobs", type=int, default=4, help="parallel downloads (default: 4)"
    )
    parser.add_argument(
        "--timeout", type=float, default=180.0, help="per-request socket timeout in seconds"
    )
    parser.add_argument(
        "--retries", type=int, default=3, help="retry attempts per object (default: 3)"
    )
    parser.add_argument(
        "--rate-limit",
        type=int,
        default=0,
        dest="rate_limit",
        help="per-connection bandwidth cap in bytes/sec (0 = unlimited)",
    )
    parser.add_argument(
        "--no-resume",
        action="store_true",
        help="re-measure objects that already have a good evidence record",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="with --fill/--probe: do the work but do not write the manifest",
    )
    parser.add_argument(
        "--json", action="store_true", help="emit a machine readable report on stdout"
    )
    parser.add_argument(
        "--quiet", action="store_true", help="suppress per-file progress on stderr"
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """Entry point. Returns the process exit code (0 = everything verified)."""
    args = build_parser().parse_args(argv)
    manifest_path = pathlib.Path(args.manifest).resolve()
    progress = not args.quiet

    try:
        doc = load_manifest(manifest_path)
    except (OSError, ValueError) as exc:
        print(f"error: cannot read manifest: {exc}", file=sys.stderr)
        return 2

    try:
        targets = select_resources(doc["resources"], args.only)
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    evidence_files = existing_evidence(manifest_path)
    index = read_evidence(evidence_files)
    evidence_rel: str | None = None

    if args.fill:
        out_path = (
            pathlib.Path(args.evidence).resolve()
            if args.evidence
            else evidence_path(manifest_path, utc_stamp())
        )
        evidence_rel = _rel_to_root(out_path)
        with EvidenceWriter(out_path) as writer:
            report, failures = run_fill(
                doc,
                targets,
                writer=writer,
                index=index,
                jobs=args.jobs,
                timeout=args.timeout,
                retries=args.retries,
                rate_limit_bps=args.rate_limit,
                resume=not args.no_resume,
                progress=progress,
            )
        coverage = finalise(doc, evidence_rel)
        written = False
        if not args.dry_run:
            written = write_manifest(manifest_path, doc)
        total_bytes = sum(
            int(r["sizeBytes"]) for r in doc["resources"] if isinstance(r.get("sizeBytes"), int)
        )
        report.update(
            {
                "ok": not failures and coverage["measured"] == coverage["total"],
                "coverage": {"measured": coverage["measured"], "total": coverage["total"]},
                "pending": coverage["pending"],
                "failures": failures,
                "totalBytes": total_bytes,
                "totalHuman": _human_bytes(total_bytes),
                "evidence": str(out_path),
                "manifestWritten": written,
                "verified": bool(doc.get("verified")),
            }
        )
        _emit(report, args.json)
        if failures:
            print(
                f"error: {len(failures)} object(s) could not be measured; see {out_path}",
                file=sys.stderr,
            )
        return 0 if report["ok"] else 1

    if args.probe:
        rows, failures = run_probe(
            targets, jobs=args.jobs, timeout=args.timeout, retries=args.retries, progress=progress
        )
        total_bytes = sum(row["bytes"] for row in rows)
        report = {
            "mode": "probe",
            "ok": not failures,
            "requested": len(targets),
            "probed": len(rows),
            "failures": failures,
            "totalBytes": total_bytes,
            "totalHuman": _human_bytes(total_bytes),
            "objects": rows,
        }
        _emit(report, args.json)
        return 0 if report["ok"] else 1

    report = verify_document(doc, index)
    report["evidenceFiles"] = [str(p) for p in evidence_files]
    report["manifest"] = str(manifest_path)
    _emit(report, args.json)
    if not report["ok"]:
        for label in ("contractErrors", "evidenceErrors", "flagErrors"):
            for problem in report[label]:
                print(f"error: {problem}", file=sys.stderr)
    return 0 if report["ok"] else 1


def _rel_to_root(path: pathlib.Path) -> str:
    """POSIX path relative to the repository root, for the manifest note."""
    try:
        return path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return path.as_posix()


def _emit(report: dict[str, Any], as_json: bool) -> None:
    """Print the report as JSON or as a short human summary."""
    if as_json:
        print(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True))
        return
    mode = report.get("mode", "verify")
    coverage = report.get("coverage") or {}
    if mode == "verify":
        state = "OK" if report["ok"] else "FAILED"
        print(
            f"verify: {state} -- {coverage.get('measured', 0)}/{coverage.get('total', 0)} measured, "
            f"{report.get('evidenceRecords', 0)} evidence records, "
            f"license pending on {report.get('licensePending', 0)}"
        )
    elif mode == "fill":
        print(
            f"fill: {report['measured']}/{report['total']} measured, "
            f"{report['downloaded']} downloaded ({report['resumed']} resumed), "
            f"{report['totalHuman']} in {report['elapsedMs'] / 1000:.1f}s -> {report['evidence']}"
        )
    else:
        print(
            f"probe: {report['probed']} objects, {report['totalHuman']} total"
            + (f", {len(report['failures'])} failed" if report["failures"] else "")
        )


if __name__ == "__main__":
    raise SystemExit(main())
