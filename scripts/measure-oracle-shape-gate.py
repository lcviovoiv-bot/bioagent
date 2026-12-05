#!/usr/bin/env python3
"""Measure how much the shape gate's error-string rule moves `validated`.

Why this exists
---------------
`output_is_valid` rejects returned *text* that looks like a dependency/input error.
The first implementation matched error phrases **anywhere** in the string, including a
bare ``" not found"``; that rejected a real CRISPR research log (``"PAM: Not found"``).
The fix anchors the match at line start. A reviewer cannot tell from the final number
whether the fix merely restored true products or quietly let errors through, so this
script records both numbers from the same image:

* **strict** rule (anchored line prefixes) -> receipts/validated as shipped;
* **loose** rule (substring-anywhere + bare ``" not found"``) -> what `validated`
  would have been before the fix.

Both recordings run inside the pinned image (this script is meant to be executed in
the same container as `record_oracle_receipts.py`). Output is a committed JSON
evidence file, not a PR comment.

Usage (inside the container, from the repo root):

    python3 -B scripts/measure-oracle-shape-gate.py \
      --image-digest sha256:eff6cc57... \
      --image biomni-oracle:baseline-20261205-44cf1793 \
      --out data/biomni-tools/oracle-env-evidence/shape-gate-strictness.json
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
WORKER = REPO / "services" / "biomni-worker"
RECORDER = WORKER / "record_oracle_receipts.py"

#: The pre-fix rule, kept verbatim so the comparison is not a paraphrase.
LEGACY_SIGNATURES = (
    "could not load image",
    "could not open video",
    "error: file",
    " not found",
    "no module named",
    "package not installed",
)

_KEYS = (
    "cases",
    "tools",
    "runnable",
    "validated",
    "validatedVerifiable",
    "validatedMirrorParity",
    "upstreamExecuted",
    "failed",
)


def _legacy_record(argv: list[str]) -> int:
    """Run the recorder with the pre-fix substring rule patched in."""
    sys.path.insert(0, str(WORKER))
    import oracle_support

    def legacy_looks_like_error_text(text: str) -> bool:
        lowered = text.lower()
        if lowered.startswith("error:"):
            return True
        return any(signature in lowered for signature in LEGACY_SIGNATURES)

    oracle_support._looks_like_error_text = legacy_looks_like_error_text
    import record_oracle_receipts

    return record_oracle_receipts.main(argv)


def _record(out: Path, image: str, digest: str, *, legacy: bool) -> dict:
    argv = [
        "--output",
        str(out),
        "--image",
        image,
        "--image-digest",
        digest,
    ]
    if legacy:
        code = _legacy_record(argv)
    else:
        code = subprocess.call([sys.executable, "-B", str(RECORDER), *argv], cwd=str(REPO))
    if not out.is_file() or out.stat().st_size == 0:
        raise SystemExit(f"recorder produced no artifact (exit {code}): {out}")
    return json.loads(out.read_text(encoding="utf-8"))


def _summary(payload: dict) -> dict:
    return {key: payload.get("summary", {}).get(key) for key in _KEYS}


def _validated_tools(payload: dict) -> dict[str, str | None]:
    return {
        str(receipt.get("tool")): receipt.get("validationKind")
        for receipt in payload.get("receipts", [])
        if receipt.get("validated")
    }


def _product_cases(payload: dict) -> dict[str, bool]:
    return {
        str(case.get("case")): bool(case.get("outputValid"))
        for case in payload.get("cases", [])
        if case.get("parity") == "exact"
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", default=os.environ.get("B2_WORKER_IMAGE"))
    parser.add_argument("--image-digest", default=os.environ.get("B2_WORKER_IMAGE_DIGEST"))
    parser.add_argument(
        "--out",
        type=Path,
        default=REPO
        / "data"
        / "biomni-tools"
        / "oracle-env-evidence"
        / "shape-gate-strictness.json",
    )
    parser.add_argument("--legacy-record", nargs=argparse.REMAINDER, help=argparse.SUPPRESS)
    args = parser.parse_args(argv)

    if args.legacy_record:
        return _legacy_record(args.legacy_record)

    if not args.image or not args.image_digest:
        raise SystemExit("--image and --image-digest are required (or set B2_WORKER_IMAGE*)")

    with tempfile.TemporaryDirectory(prefix="shape-gate-") as tmp:
        tmpdir = Path(tmp)
        current = _record(tmpdir / "current.json", args.image, args.image_digest, legacy=False)
        legacy = _record(tmpdir / "legacy.json", args.image, args.image_digest, legacy=True)

    cur_valid = _validated_tools(current)
    leg_valid = _validated_tools(legacy)
    cur_products = _product_cases(current)
    leg_products = _product_cases(legacy)
    flipped_pass = sorted(
        name for name, ok in cur_products.items() if ok and not leg_products.get(name, False)
    )
    flipped_fail = sorted(
        name for name, ok in leg_products.items() if ok and not cur_products.get(name, False)
    )

    strict_only = sorted(set(cur_valid) - set(leg_valid))
    loose_only = sorted(set(leg_valid) - set(cur_valid))
    evidence = {
        "schemaVersion": 2,
        "generatedBy": "scripts/measure-oracle-shape-gate.py",
        "measuredAt": current.get("environment", {}).get("recordedAt"),
        "image": args.image,
        "imageDigest": args.image_digest,
        "platform": current.get("environment", {}).get("platform"),
        # The two columns the review asked for, both from the same digest and cases.
        "strictRule": _summary(current),
        "looseRule": _summary(legacy),
        "delta": {
            "validated": (current.get("summary", {}).get("validated") or 0)
            - (legacy.get("summary", {}).get("validated") or 0),
            "validatedVerifiable": (current.get("summary", {}).get("validatedVerifiable") or 0)
            - (legacy.get("summary", {}).get("validatedVerifiable") or 0),
            "upstreamExecuted": (current.get("summary", {}).get("upstreamExecuted") or 0)
            - (legacy.get("summary", {}).get("upstreamExecuted") or 0),
        },
        "strictOnlyValidated": strict_only,
        "looseOnlyValidated": loose_only,
        "strictRuleValidatedTools": {k: v for k, v in sorted(cur_valid.items())},
        "looseRuleValidatedTools": {k: v for k, v in sorted(leg_valid.items())},
        "exactProductsAcceptedOnlyWithStrictRule": flipped_pass,
        "exactProductsRejectedOnlyWithStrictRule": flipped_fail,
        "looseRuleSignatures": list(LEGACY_SIGNATURES),
        "note": (
            "Both runs used the same image digest and the same cases; only the error-string rule "
            "changed. `looseRule` is the pre-fix substring-anywhere rule (incl. bare ' not found'). "
            "`strictOnlyValidated` lists tools that validate only under the anchored rule (real "
            "research logs the substring rule rejected); `looseOnlyValidated` lists tools that "
            "validate only under the loose rule, i.e. cases where the anchored rule accepted "
            "something the substring rule rejected. `validated` counts mirror parity only; "
            "`upstreamExecuted` is a separate count and is not part of validated."
        ),
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(evidence, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(evidence, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
