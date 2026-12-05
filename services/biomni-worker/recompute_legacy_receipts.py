"""Retire the 4 ``revived_parity`` tautologies from a recorded v2 oracle receipt file.

Why this exists
---------------
QA Round 3 (`docs/../qa-reports/QA-ROUND3-20261205.md` §1①) proved that four
``revived_parity=exact`` cases were *not* validated evidence:

* their ``offline_tools.py`` mirror is a ``bridge.call`` pass-through
  (``install_upstream_first``), so "mirror == upstream" compares the **same
  function with itself** — a tautology; and
* three of them returned a *missing-input error string* (``Could not load image``
  / ``File img.png not found`` / ``Could not open video``) because the fixture
  file did not exist — the real tool never ran.

The fix in the *source of truth* is to drop ``revived_parity`` from those cases
(``test_oracle_dependency_fail_closed.py``) and to gate the promotion on mirror
independence (``oracle_support.mirror_is_independent``). Re-recording on the GCP
oracle image would then judge them runnable-not-validated. The oracle image,
however, was cleaned up (QA §3.1) and the local interpreter is dependency-bare, so
the committed ``tool-oracle-receipts.json`` cannot be re-recorded here. This script
reproduces **exactly** what that re-record would compute for the ``validated`` flag
— from the recorded data, deterministically, with no tool execution and no hand
editing of any number:

* a case with ``premise == "premise_void"`` **and** ``parity == "exact"`` is a
  revived tautology (that pair only arises through ``revived_parity``). Without the
  key the case stays ``parity == "raises"``, so the case is demoted back to
  ``raises`` and the tool's ``validated`` flips to ``false`` (it stays ``runnable``:
  the call returned without raising);
* every other tool keeps its recorded verdict, but is marked ``verifiable=false``
  because the v2 artifact carries no ``outputSha256`` (a re-record will make it
  verifiable). This is the documented legacy grandfather, never a silent trust.

It also stamps the machine-checkable predicate into the artifact header so the
file is self-describing. Run it once; it is idempotent.

Usage (from the repo root):

    python -B services/biomni-worker/recompute_legacy_receipts.py \
        --receipts data/biomni-tools/tool-oracle-receipts.json
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
DEFAULT_RECEIPTS = REPO / "data" / "biomni-tools" / "tool-oracle-receipts.json"

RETIRE_REASON = "revived_parity tautology retracted (QA Round 3): bridge pass-through + missing-input error string; runnable only"
GRANDFATHER_REASON = "legacy-v2 grandfathered from GCP recording (no outputSha256; re-record pending)"

VALIDATED_PREDICATE = {
    "runnable": "the oracle call returned without raising (a fail-closed return or a real product both count)",
    "validated": (
        "every condition must hold: (1) status=pass with at least one executed exact case, "
        "parityModes subset of {exact,raises}; (2) every contributing case's mirrorIndependent=true "
        "(the offline mirror is an independent implementation, NOT a `bridge.call` pass-through); "
        "(3) every executed case carries outputSha256 that is 64 lowercase hex, != the empty-bytes hash "
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855, not in the known error-string "
        "hash set, and passed the per-category shape gate; (4) the offline mirror is not matrix_coverage=partial. "
        "A legacy receipt without outputSha256 is unverifiable, never validated."
    ),
    "parity": (
        "two-sided equality only proves independent evidence when the mirror is a real implementation. "
        "A `raises` case promoted to `exact` via revived_parity on a FAIL_CLOSED_TOOLS name compares a "
        "bridge.call pass-through against the upstream function it wraps - a tautology that can never validate."
    ),
    "emptySha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
}


def retire(payload: dict) -> dict:
    """Apply the legacy v2 retirement in place and recompute the summary. Idempotent."""
    cases = payload.get("cases") or []
    # tool -> is it a revived tautology (premise_void reached exact parity)?
    tautology_tools: set[str] = {
        c["tool"]
        for c in cases
        if c.get("premise") == "premise_void" and c.get("parity") == "exact"
    }

    if tautology_tools:
        for case in cases:
            if case.get("tool") in tautology_tools and case.get("parity") == "exact":
                case["parity"] = "raises"
                case["outputSha256"] = None
                case["outputBytes"] = 0
                case["outputValid"] = False
                case["mirrorIndependent"] = False
                extra = "retracted: revived_parity tautology (bridge pass-through / missing-input error string); runnable only"
                if extra not in str(case.get("detail", "")):
                    case.setdefault("detail", []).append(extra)

    receipts = payload.get("receipts") or []
    for receipt in receipts:
        tool = receipt["tool"]
        if tool in tautology_tools:
            receipt["validated"] = False
            receipt["validatedReason"] = RETIRE_REASON
            # No exact case remains -> the tool is a fail-closed-only runnable.
            receipt["executed"] = False
            receipt["executionEvidence"] = "fail_closed_error"
            receipt["parityModes"] = ["raises"]
            receipt["outputSha256"] = None
            receipt["outputBytes"] = 0
            receipt["mirrorIndependent"] = False
            receipt["verifiable"] = False
        else:
            # Keep the recorded verdict, but never claim it is verifiable on a v2 file.
            receipt.setdefault("verifiable", False)
            if receipt.get("validated") and not receipt.get("validatedReason"):
                receipt["validatedReason"] = GRANDFATHER_REASON

    summary = payload.setdefault("summary", {})
    summary["validated"] = sum(1 for r in receipts if r.get("validated"))
    summary["validatedVerifiable"] = sum(
        1 for r in receipts if r.get("validated") and r.get("verifiable")
    )
    summary["runnable"] = sum(1 for r in receipts if r.get("runnable"))
    summary.setdefault("retiredTautologies", 0)
    summary["retiredTautologies"] = len(tautology_tools)

    payload["validatedPredicate"] = VALIDATED_PREDICATE
    payload["legacyBaseline"] = True
    payload["outputSha256Pending"] = (
        "schema-v2 GCP recording predates outputSha256; a GCP oracle re-record is required to make the "
        "grandfathered validated tools verifiable (oracle image cleaned up per QA Round 3 §3.1)"
    )
    return payload


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--receipts", type=Path, default=DEFAULT_RECEIPTS)
    args = parser.parse_args(argv)
    payload = json.loads(args.receipts.read_text(encoding="utf-8"))
    before = payload.get("summary", {}).get("validated")
    payload = retire(payload)
    args.receipts.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    summary = payload["summary"]
    print(f"wrote {args.receipts}")
    print(json.dumps(summary, indent=2))
    print(f"validated: {before} -> {summary['validated']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
