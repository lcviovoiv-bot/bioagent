"""Retire every ``validated`` claim a recorded v2 oracle receipt cannot support.

Why this exists
---------------
QA Round 3 (`../qa-reports/QA-ROUND3-20261205.md` §1①) proved that four
``revived_parity=exact`` cases were *not* validated evidence: their
``offline_tools.py`` mirror is a ``bridge.call`` pass-through
(``install_upstream_first``), so "mirror == upstream" compares the **same function
with itself**, and three of them only returned a *missing-input error string*.

QA Round 4 then showed the same defect on 11 more tools that never went through
``revived_parity`` at all: 10 names have **no local def** in ``offline_tools.py``
and resolve through the module-level ``__getattr__`` (offline_tools.py:7183) to
``_bridge_first(name, None)`` -> ``bridge.call(name)``; the 11th
(``microbiology.predict_rna_secondary_structure``) is in ``FAIL_CLOSED_TOOLS`` and
its mirror only ever returns ``"ERROR: ViennaRNA …"``.

So the fix in the *source of truth* is the code-decidable independence predicate
(``oracle_support.mirror_independence``: AST for local defs, ``FAIL_CLOSED_TOOLS``
for bridge rewiring — never ``hasattr``, which ``__getattr__`` makes useless) plus
the known-error-string table. Re-recording on the GCP oracle image would judge all
of them runnable-not-validated. The oracle image was cleaned up (QA Round 3 §3.1)
and this box's interpreter is dependency-bare, so the committed receipt file cannot
be re-recorded here. This script reproduces **exactly** what that re-record would
compute for ``validated`` — from the recorded data plus the mirror source,
deterministically, with no tool execution and no hand-edited number:

* **class 1 — revived tautology:** ``premise == "premise_void"`` **and**
  ``parity == "exact"`` (that pair only arises through ``revived_parity``). The case
  goes back to ``raises``.
* **class 2 — pass-through mirror:** an ``exact`` case whose function is not an
  independent mirror (no local def, or a ``FAIL_CLOSED_TOOLS`` name rewired to
  ``bridge.call``). The case is relabelled ``parity = "passthrough"`` so the
  tautology is visible in the artifact; the tool stays ``runnable`` (the call really
  did return without raising) but loses ``validated``.
* **class 3 — error-string-only mirror:** the mirror's only return is a dependency
  error string, so an exact match is two identical error strings, not a product.
* **class 4 — no exact case at all (QA Round 5 §D):** classes 1-3 only fire when a
  *bad* case is visible, so losing the evidence would otherwise read as "nothing
  against it" and lift ``validated``. A tool with no surviving ``exact`` case has no
  executed comparison, so it is never validated — the receipt-side twin of
  ``hasExactCase`` in ``scripts/biomni-tool-matrix.ts``, so the matrix and the receipt
  file can no longer split when evidence disappears.
* every remaining tool keeps its recorded verdict but is marked ``verifiable=false``
  and ``grandfathered=true`` because a v2 artifact carries no ``outputSha256``
  (re-record makes it verifiable) — the documented grandfather, never a silent trust,
  and machine-distinguishable from real verification with one grep.

It also stamps the machine-checkable predicate (and the known-error-hash set) into
the artifact header so the file is self-describing. Idempotent; run it once.

Usage (from the repo root):

    python -B services/biomni-worker/recompute_legacy_receipts.py \
        --receipts data/biomni-tools/tool-oracle-receipts.json
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

SERVICE_DIR = Path(__file__).resolve().parent
REPO = SERVICE_DIR.parents[1]
DEFAULT_RECEIPTS = REPO / "data" / "biomni-tools" / "tool-oracle-receipts.json"

if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))

import oracle_support as oracle  # noqa: E402  (needs the sys.path line above)

REVIVED_REASON = "revived_parity tautology retracted (QA Round 3): bridge pass-through + missing-input error string; runnable only"
PASSTHROUGH_REASON = (
    "retracted (QA Round 4): the mirror is not an independent implementation "
    "(no local def in offline_tools.py -> module __getattr__ -> _bridge_first -> bridge.call), "
    "so the exact match compares the upstream function against itself; runnable only"
)
ERROR_ONLY_REASON = (
    "retracted (QA Round 4): the mirror only returns a dependency error string, so an exact "
    "match is two identical error strings, never a product; runnable only"
)
GRANDFATHER_REASON = "legacy-v2 grandfathered from GCP recording (no outputSha256; re-record pending)"
#: Existence guard (QA Round 5 §D). Classes 1-3 all work by *seeing* a bad case, so
#: deleting the evidence would read as "nothing against it" and lift `validated`. The
#: matrix side already refuses a tool with no `exact` case
#: (``scripts/biomni-tool-matrix.ts``: ``hasExactCase``); this is the same gate on the
#: receipt side, worded identically so the two artifacts agree line for line.
NO_EXACT_CASE_REASON = (
    "no exact case recorded (evidence missing, not evidence of success)"
)

VALIDATED_PREDICATE = {
    "runnable": "the oracle call returned without raising (a fail-closed return or a real product both count)",
    "validated": (
        "every condition must hold: (0) at least one `exact` case survives on the tool — a tool with no "
        "exact case has no executed comparison at all, so missing evidence is never evidence of success "
        "(same gate as scripts/biomni-tool-matrix.ts hasExactCase); "
        "(1) status=pass with at least one executed exact case, "
        "parityModes subset of {exact,raises}; (2) every contributing case's mirrorIndependent=true, "
        "decided from the code (a local def in offline_tools.py that install_upstream_first does not "
        "rewire) — never from a `bridge.call` pass-through and never from hasattr, which the module "
        "__getattr__ makes true for upstream-only names; (3) every executed case carries outputSha256 "
        "that is 64 lowercase hex, != the empty-bytes hash "
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855, not in the known error-string "
        "hash set, and passed the per-category shape gate; (4) the offline mirror is not matrix_coverage=partial. "
        "A legacy receipt without outputSha256 is unverifiable, never validated."
    ),
    "parity": (
        "two-sided equality only proves independent evidence when the mirror is a real implementation. "
        "A pass-through mirror is labelled parity=passthrough (never exact): it runs the upstream function "
        "itself, so a byte-identical result is a tautology that can never validate."
    ),
    "emptySha256": oracle.EMPTY_SHA256,
    "knownErrorOutputSha256": sorted(oracle.KNOWN_ERROR_OUTPUT_HASHES),
}

#: parity value that marks "this compared the upstream function with itself".
PASSTHROUGH = "passthrough"

#: Reasons that name a *specific* visible defect (classes 1-3). A receipt carrying one
#: of these was already retracted for that reason; the class-4 existence guard must not
#: overwrite it (the demotion is what removed the exact case in the first place).
SPECIFIC_REASONS = frozenset({REVIVED_REASON, PASSTHROUGH_REASON, ERROR_ONLY_REASON})


def _demote(tool_cases: list[dict], tool: str) -> tuple[str | None, list[str]]:
    """Apply classes 1-3 to one tool's cases. Returns (reason, demoted case ids)."""
    demoted: list[str] = []
    reason: str | None = None
    for case in tool_cases:
        if case.get("parity") != "exact":
            continue
        if case.get("premise") == "premise_void":
            case["parity"] = "raises"
            kind = REVIVED_REASON
        else:
            independent, why = oracle.mirror_independence(case.get("function") or tool)
            if independent:
                continue
            case["parity"] = PASSTHROUGH
            kind = ERROR_ONLY_REASON if "error string" in why else PASSTHROUGH_REASON
        case["mirrorIndependent"] = False
        case["outputSha256"] = None
        case["outputBytes"] = 0
        case["outputValid"] = False
        detail = [str(d) for d in case.get("detail", [])]
        if kind not in detail:
            case.setdefault("detail", []).append(kind)
        demoted.append(str(case.get("case") or case.get("id") or "?"))
        reason = kind
    return reason, demoted


def _has_exact_case(tool_cases: list[dict]) -> bool:
    """True when at least one case still carries ``parity == "exact"``.

    Must be evaluated **after** :func:`_demote`: a case demoted to ``raises`` /
    ``passthrough`` is no longer an executed comparison, so a tool whose only exact
    case was retracted also has no exact case left. This is the receipt-side twin of
    ``hasExactCase`` in ``scripts/biomni-tool-matrix.ts`` (QA Round 5 §D).
    """
    return any(case.get("parity") == "exact" for case in tool_cases)


def retire(payload: dict) -> dict:
    """Apply the v2 retirement in place and recompute the summary. Idempotent."""
    cases = payload.get("cases") or []
    by_tool: dict[str, list[dict]] = {}
    for case in cases:
        by_tool.setdefault(case["tool"], []).append(case)

    reasons: dict[str, str] = {}
    demoted_cases: dict[str, list[str]] = {}
    for tool, tool_cases in by_tool.items():
        reason, demoted = _demote(tool_cases, tool)
        if reason:
            reasons[tool] = reason
            demoted_cases[tool] = demoted

    receipts = payload.get("receipts") or []
    no_exact: list[str] = []
    for receipt in receipts:
        tool = receipt["tool"]
        tool_cases = by_tool.get(tool, [])
        if tool in reasons:
            receipt["validated"] = False
            receipt["validatedReason"] = reasons[tool]
            # No executed exact case remains: it is runnable (the call returned) but
            # it produced no independently verified product.
            receipt["executed"] = False
            receipt["outputSha256"] = None
            receipt["outputBytes"] = 0
            receipt["mirrorIndependent"] = False
            receipt["verifiable"] = False
            receipt.pop("grandfathered", None)
            modes = sorted({c["parity"] for c in tool_cases})
            receipt["parityModes"] = modes
            receipt["executionEvidence"] = (
                "passthrough_no_product" if PASSTHROUGH in modes else "fail_closed_error"
            )
        elif not _has_exact_case(tool_cases):
            if not receipt.get("validated") and receipt.get("validatedReason") in SPECIFIC_REASONS:
                # Already retracted by an earlier run for a *more specific* defect
                # (classes 1-3). Their demotion is what removed the exact case, so
                # re-stamping NO_EXACT_CASE here would both lose that reason and zero
                # the cumulative retired* counters. Keep it: idempotency.
                receipt.setdefault("verifiable", False)
                receipt.pop("grandfathered", None)
            else:
                # Existence guard (QA Round 5 §D). Reached when nothing above fired,
                # i.e. there was no *visible* defect to retract — which is exactly the
                # dangerous case: the evidence is simply absent. Never lift `validated`.
                receipt["validated"] = False
                receipt["validatedReason"] = NO_EXACT_CASE_REASON
                receipt["executed"] = False
                receipt["outputSha256"] = None
                receipt["outputBytes"] = 0
                receipt["mirrorIndependent"] = False
                receipt["verifiable"] = False
                receipt["executionEvidence"] = "no_exact_case"
                receipt.pop("grandfathered", None)
                no_exact.append(tool)
        else:
            # Keep the recorded verdict, but never claim it is verifiable on a v2 file.
            receipt.setdefault("verifiable", False)
            if receipt.get("validated"):
                if not receipt.get("validatedReason"):
                    receipt["validatedReason"] = GRANDFATHER_REASON
                # Machine-readable grandfather mark: `validated` here is the old GCP
                # ledger carried forward, NOT a verification performed by this run.
                # One grep separates the two: `"grandfathered": true`.
                receipt["grandfathered"] = True
            else:
                receipt.pop("grandfathered", None)

    summary = payload.setdefault("summary", {})
    summary["validated"] = sum(1 for r in receipts if r.get("validated"))
    summary["validatedVerifiable"] = sum(
        1 for r in receipts if r.get("validated") and r.get("verifiable")
    )
    summary["validatedGrandfathered"] = sum(
        1 for r in receipts if r.get("validated") and r.get("grandfathered")
    )
    summary["runnable"] = sum(1 for r in receipts if r.get("runnable"))
    # Counters are cumulative over the artifact (a tool retired in an earlier run keeps
    # its validatedReason), not just this run's demotions.
    summary["retiredTautologies"] = sum(
        1 for r in receipts if r.get("validatedReason") == REVIVED_REASON
    )
    summary["retiredPassthrough"] = sum(
        1 for r in receipts if r.get("validatedReason") == PASSTHROUGH_REASON
    )
    summary["retiredErrorOnly"] = sum(
        1 for r in receipts if r.get("validatedReason") == ERROR_ONLY_REASON
    )
    summary["retiredNoExactCase"] = sum(
        1 for r in receipts if r.get("validatedReason") == NO_EXACT_CASE_REASON
    )

    payload["validatedPredicate"] = VALIDATED_PREDICATE
    payload["legacyBaseline"] = True
    payload["retiredTools"] = {tool: reasons[tool] for tool in sorted(reasons)}
    payload["retiredCases"] = {tool: demoted_cases[tool] for tool in sorted(demoted_cases)}
    payload["retiredNoExactCase"] = sorted(no_exact)
    payload["grandfatherMarker"] = {
        "//": (
            "A `validated: true` receipt in this artifact is the OLD GCP ledger carried forward, not a "
            "verification performed by the current run: `verifiable` is false and `grandfathered` is true. "
            "Real verification (schema v3 with outputSha256) would set `verifiable: true` and omit "
            "`grandfathered`. One grep separates the two: `grep -c '\"grandfathered\": true' <this file>`."
        ),
        "predicate": "receipt.validated === true && receipt.grandfathered === true && receipt.verifiable === false",
        "grep": "grep -c '\"grandfathered\": true' data/biomni-tools/tool-oracle-receipts.json",
        "expectedCount": summary["validatedGrandfathered"],
    }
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
    for tool, reason in payload["retiredTools"].items():
        print(f"  retired: {tool} :: {reason.split(':')[0]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
