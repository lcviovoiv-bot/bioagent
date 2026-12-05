#!/usr/bin/env python3
"""Validate `deploy/biomni-oracle/oracle.lock.json` (and the receipt environment it underwrites).

This script is the executable form of one ruling: **an oracle environment must be
addressable by content, not by name**. It fails (non-zero exit) when the lock file
drifts back into "tag-only" territory.

Checks, grouped by what they protect:

1. JSON is parseable and every required key exists.
2. `baseImage` carries an `@sha256:` digest and `baseImageDigest` is the same 64-hex value.
3. `image.digest` is either a real `sha256:<64 hex>` or an explicit `null` **plus**
   `builderMode: "transitional"` and a non-empty `blockers[]` — a null digest with no
   stated reason is a lie by omission.
4. `pipFreezeSha256` / `pipFreezeCount` are present and consistent (the count must be
   positive, the hash must be 64 hex chars); a digest without a package freeze does not
   pin the interpreter's contents.
5. `sizeBytes` is the *on-disk* measurement (`docker system df -v`), and `sizeBytesInspect`
   is recorded separately so the ~4x under-report of `inspect .Size` stays visible.
6. `environment.python` agrees with the pinned base image's python.
7. `deploy/biomni-oracle/oracle-requirements.txt` pins are a **subset** of
   `services/biomni-worker/requirements-parity-science.txt` — the oracle image is not
   allowed to invent its own version numbers.
8. `data/biomni-tools/tool-oracle-receipts.json` never claims a digest that is not a
   digest; a `null` there is acceptable only while
   `data/biomni-tools/ORACLE-ENV-UNREPRODUCIBLE.md` exists and registers it.

Usage:
    python3 scripts/check-oracle-lock.py            # human readable
    python3 scripts/check-oracle-lock.py --json     # machine readable (for CI)

Exit codes: 0 all checks pass; 1 at least one check failed.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any, Callable

REPO_ROOT = Path(__file__).resolve().parents[1]
LOCK_PATH = REPO_ROOT / "deploy" / "biomni-oracle" / "oracle.lock.json"
RECEIPTS_PATH = REPO_ROOT / "data" / "biomni-tools" / "tool-oracle-receipts.json"
UNREPRODUCIBLE_DOC = REPO_ROOT / "data" / "biomni-tools" / "ORACLE-ENV-UNREPRODUCIBLE.md"
ORACLE_PINS = REPO_ROOT / "deploy" / "biomni-oracle" / "oracle-requirements.txt"
BASELINE_PINS = REPO_ROOT / "services" / "biomni-worker" / "requirements-parity-science.txt"

DIGEST_RE = re.compile(r"^sha256:[0-9a-f]{64}$")
HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
UTC_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
BUILDER_MODES = ("transitional", "reproducible")

Check = tuple[str, Callable[[], str]]


def load_json(path: Path) -> Any:
    """Load JSON, raising a readable error instead of a traceback."""
    if not path.is_file():
        raise AssertionError(f"missing file: {path.relative_to(REPO_ROOT)}")
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise AssertionError(f"{path.relative_to(REPO_ROOT)} is not valid JSON: {exc}") from exc


def parse_pins(path: Path) -> dict[str, str]:
    """Return ``{package: version}`` for the ``pkg==ver`` lines of a requirements file."""
    pins: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if "==" not in stripped:
            continue
        name, _, version = stripped.partition("==")
        pins[name.strip().lower().replace("_", "-")] = version.strip()
    return pins


def build_checks() -> list[Check]:
    """Assemble every check as ``(name, thunk)``; a thunk raises ``AssertionError`` on failure."""
    lock = load_json(LOCK_PATH)
    checks: list[Check] = []

    def check(description: str) -> Callable[[Callable[[], str]], Callable[[], str]]:
        def register(fn: Callable[[], str]) -> Callable[[], str]:
            checks.append((description, fn))
            return fn

        return register

    @check("lock has the required top-level keys")
    def _keys() -> str:
        required = (
            "canonicalName",
            "tag",
            "image",
            "baseImage",
            "environment",
            "sizeBytes",
            "sizeBytesInspect",
            "layerSizes",
            "builtAt",
            "builderMode",
            "recordedBy",
        )
        missing = [key for key in required if key not in lock]
        assert not missing, f"missing keys: {missing}"
        return f"{len(required)} keys present"

    @check("baseImage is digest-addressed and baseImageDigest is that same digest")
    def _base() -> str:
        base = lock["baseImage"]
        ref = str(base.get("ref", ""))
        digest = str(base.get("digest", ""))
        assert "@sha256:" in ref, f"baseImage.ref has no @sha256: digest: {ref!r}"
        assert DIGEST_RE.match(digest), f"baseImage.digest is not a sha256 digest: {digest!r}"
        assert ref.rsplit("@", 1)[-1] == digest, "baseImage.ref digest and baseImage.digest disagree"
        return digest[:19] + "…"

    @check("image.digest is a real digest, or null with a stated blocker")
    def _image_digest() -> str:
        image = lock["image"]
        digest = image.get("digest")
        mode = lock["builderMode"]
        assert mode in BUILDER_MODES, f"builderMode must be one of {BUILDER_MODES}, got {mode!r}"
        if digest is None:
            blockers = lock.get("blockers") or []
            assert mode == "transitional", "image.digest is null but builderMode is not transitional"
            assert blockers, "image.digest is null but blockers[] is empty (null needs a reason)"
            return f"null (transitional, {len(blockers)} blocker(s) recorded)"
        assert DIGEST_RE.match(str(digest)), f"image.digest is not a sha256 digest: {digest!r}"
        return str(digest)[:19] + "…"

    @check("digest kind and resolvability are recorded honestly")
    def _digest_kind() -> str:
        image = lock["image"]
        kind = image.get("digestKind")
        assert kind in (None, "manifest", "config"), f"image.digestKind must be manifest/config, got {kind!r}"
        if image.get("digest") is None:
            return "no digest to classify"
        assert kind == "manifest", (
            "image.digest must be a registry manifest digest (config digests cannot be used in "
            "`docker pull <ref>@sha256:…`)"
        )
        return f"manifest digest, resolvable via {image.get('registryRef') or '<no registryRef>'}"

    @check("pip freeze fingerprint is recorded and sane")
    def _freeze() -> str:
        install = lock["environment"]["install"]
        sha = install.get("pipFreezeSha256")
        count = install.get("pipFreezeCount")
        assert sha is not None, "environment.install.pipFreezeSha256 is null"
        assert HEX64_RE.match(str(sha)), f"pipFreezeSha256 is not 64 hex chars: {sha!r}"
        assert isinstance(count, int) and count > 0, f"pipFreezeCount must be a positive int, got {count!r}"
        assert count >= 13, f"pipFreezeCount={count} is below the 13 pinned baseline packages"
        return f"{count} packages, sha256 {str(sha)[:12]}…"

    @check("size is measured on disk, not only via inspect .Size")
    def _size() -> str:
        on_disk = lock.get("sizeBytes")
        inspect_size = lock.get("sizeBytesInspect")
        assert isinstance(on_disk, int) and on_disk > 0, f"sizeBytes must be a positive int, got {on_disk!r}"
        assert isinstance(inspect_size, int) and inspect_size > 0, (
            f"sizeBytesInspect must be recorded (docker image inspect .Size), got {inspect_size!r}"
        )
        assert on_disk >= inspect_size, (
            "sizeBytes (docker system df -v) must not be smaller than inspect .Size; "
            "if it is, the on-disk figure was probably taken from inspect by mistake"
        )
        ratio = on_disk / inspect_size
        return f"{on_disk / 1e9:.2f} GB on disk (inspect under-reports ×{ratio:.2f})"

    @check("layerSizes are recorded as measured bytes")
    def _layers() -> str:
        layers = lock["layerSizes"]
        assert isinstance(layers, dict) and layers, "layerSizes must be a non-empty object"
        total = layers.get("totalBytes")
        per_layer = layers.get("layers") or []
        assert isinstance(per_layer, list), "layerSizes.layers must be a list"
        assert per_layer, "layerSizes.layers is empty"
        measured = sum(int(row.get("sizeBytes") or 0) for row in per_layer)
        assert measured > 0, "layerSizes.layers carries no byte sizes"
        if total is not None:
            assert int(total) == measured, f"layerSizes.totalBytes={total} != sum(layers)={measured}"
        return f"{len(per_layer)} layers, {measured / 1e9:.2f} GB by `docker history`"

    @check("builtAt is a UTC timestamp")
    def _built_at() -> str:
        built_at = str(lock["builtAt"])
        assert UTC_RE.match(built_at), f"builtAt must look like 2026-12-06T01:02:03Z, got {built_at!r}"
        return built_at

    @check("recordedBy names the host, the docker version, and the workflow run (or null)")
    def _recorded_by() -> str:
        recorded = lock["recordedBy"]
        assert recorded.get("host"), "recordedBy.host is empty"
        assert recorded.get("docker"), "recordedBy.docker is empty"
        assert "workflow_run_id" in recorded, "recordedBy.workflow_run_id must be present (may be null)"
        run_id = recorded["workflow_run_id"]
        assert run_id is None or str(run_id).isdigit(), f"workflow_run_id must be null or digits, got {run_id!r}"
        return f"host={recorded['host']} docker={recorded['docker']} run={run_id}"

    @check("environment.python agrees with the pinned base image")
    def _python() -> str:
        python = str(lock["environment"].get("python", ""))
        base_python = str(lock["baseImage"].get("python", ""))
        assert re.match(r"^3\.12\.\d+$", python), f"environment.python must be a 3.12.x version, got {python!r}"
        assert python == base_python, f"environment.python={python} but baseImage.python={base_python}"
        return python

    @check("oracle pin list is a subset of the repo's pinned baseline")
    def _pins() -> str:
        oracle = parse_pins(ORACLE_PINS)
        baseline = parse_pins(BASELINE_PINS)
        assert oracle, f"no pinned lines in {ORACLE_PINS.relative_to(REPO_ROOT)}"
        drifted = {
            name: version
            for name, version in oracle.items()
            if name not in baseline or baseline[name] != version
        }
        assert not drifted, (
            "these pins are not in services/biomni-worker/requirements-parity-science.txt "
            f"(or disagree with it): {drifted}"
        )
        return f"{len(oracle)} pin(s) all match the baseline"

    @check("build context hashes match the files in the repo")
    def _context() -> str:
        context = lock["buildContext"]
        root = REPO_ROOT / str(context["root"])
        files = context["files"]
        assert files, "buildContext.files is empty"
        drift = []
        for name, recorded in files.items():
            path = root / name
            if not path.is_file():
                drift.append(f"{name}: missing")
                continue
            actual = hashlib.sha256(path.read_bytes()).hexdigest()
            if actual != recorded:
                drift.append(f"{name}: {actual[:12]}… != {recorded[:12]}…")
        assert not drift, (
            "the lock no longer describes the image built from this context — rebuild, or revert these "
            f"files: {drift}"
        )
        return f"{len(files)} files match (Dockerfile {files['Dockerfile'][:12]}…)"

    @check("receipts never claim a non-digest image identity")
    def _receipts() -> str:
        receipts = load_json(RECEIPTS_PATH)
        environment = receipts.get("environment") or {}
        assert "imageDigest" in environment, (
            "data/biomni-tools/tool-oracle-receipts.json#environment has no imageDigest field; "
            "a receipt that cannot say what its environment was is not evidence"
        )
        digest = environment["imageDigest"]
        if digest is not None:
            assert DIGEST_RE.match(str(digest)), f"receipts environment.imageDigest is malformed: {digest!r}"
            return f"{len(receipts.get('receipts') or [])} receipts pinned to {str(digest)[:19]}…"
        assert UNREPRODUCIBLE_DOC.is_file(), (
            "receipts have imageDigest=null but "
            "data/biomni-tools/ORACLE-ENV-UNREPRODUCIBLE.md does not exist to register it"
        )
        doc = UNREPRODUCIBLE_DOC.read_text(encoding="utf-8")
        total = len(receipts.get("receipts") or [])
        assert str(total) in doc, (
            f"null imageDigest affects {total} receipts but that number is not stated in "
            "ORACLE-ENV-UNREPRODUCIBLE.md"
        )
        return f"{total} receipts with imageDigest=null, registered in ORACLE-ENV-UNREPRODUCIBLE.md"

    @check("recorded requirements hash matches the pinned baseline file")
    def _requirements_hash() -> str:
        requirements = lock["environment"].get("requirements") or {}
        recorded = requirements.get("sha256")
        path = REPO_ROOT / str(requirements.get("path", ""))
        assert recorded, "environment.requirements.sha256 is missing"
        assert path.is_file(), f"environment.requirements.path does not exist: {requirements.get('path')!r}"
        actual = hashlib.sha256(path.read_bytes()).hexdigest()
        assert actual == recorded, (
            f"{requirements['path']} sha256 is {actual} but the lock records {recorded}: "
            "the pinned baseline changed, so the lock no longer describes the image"
        )
        return f"{requirements['path']} {actual[:12]}…"

    return checks


def main(argv: list[str] | None = None) -> int:
    """Run every check, print results, return a shell exit code."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--json", action="store_true", help="emit a JSON report instead of plain lines")
    args = parser.parse_args(argv)

    results: list[dict[str, Any]] = []
    try:
        checks = build_checks()
    except AssertionError as exc:
        results.append({"check": "load lock", "ok": False, "detail": str(exc)})
        checks = []

    for description, thunk in checks:
        try:
            detail = thunk()
        except AssertionError as exc:
            results.append({"check": description, "ok": False, "detail": str(exc)})
        except Exception as exc:  # noqa: BLE001 - an unexpected error is still a failure
            results.append({"check": description, "ok": False, "detail": f"{type(exc).__name__}: {exc}"})
        else:
            results.append({"check": description, "ok": True, "detail": detail})

    failed = [row for row in results if not row["ok"]]
    if args.json:
        print(json.dumps({"ok": not failed, "checks": results}, ensure_ascii=False, indent=2))
    else:
        for row in results:
            mark = "PASS" if row["ok"] else "FAIL"
            print(f"[{mark}] {row['check']} — {row['detail']}")
        print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
        if failed:
            print("oracle.lock.json 不合格：环境身份必须可解析到 digest（见 data/biomni-tools/ORACLE-ENV-UNREPRODUCIBLE.md）")
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
