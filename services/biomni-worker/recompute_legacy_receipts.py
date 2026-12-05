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
* **class 4 — no exact mirror case at all (replay-side existence gate):** classes 1-3
  all fire only because they can *see* a bad case, so deleting the evidence reads as
  "nothing against it" and silently keeps ``validated=true``. The recording predicate
  ``oracle_support.validated_evidence()`` already refuses this (``if not mirror: return
  False, "no executed exact mirror case (upstream-direct is not validated)"``), but this
  replay path did not — so a hand-reduced legacy receipt could still replay as
  validated. A tool keeps ``validated`` only while at least one of its cases is
  ``status=pass`` **and** ``parity=exact`` **and** ``mirrorIndependent is True`` (and is
  not an ``upstream``/``mocked`` case); otherwise it is demoted with that same reason
  string, never a second wording.
* **class 4b — no upstream-direct case at all:** the same reasoning applied to the
  artifact's *other* claim. ``upstreamExecuted`` says a pinned-upstream run produced a
  hashed product; if that case was deleted, replaying the recorded ``true`` is the
  identical defect on the other axis, so it is withdrawn with the authority's own
  wording (``oracle_support.upstream_executed_evidence`` ->
  ``"no upstream-direct case with assertionMode=exact"``). The two halves are
  **disjoint** existence checks: a missing mirror case never withdraws an upstream run,
  and a missing upstream case never withdraws ``validated``.
* every remaining tool keeps its recorded verdict but is marked ``verifiable=false``
  because a v2 artifact carries no ``outputSha256`` (re-record makes it verifiable) —
  the documented grandfather, never a silent trust.

It also stamps the machine-checkable predicate (and the known-error-hash set) into
the artifact header so the file is self-describing. Idempotent; run it once.

Usage (from the repo root):

    python -B services/biomni-worker/recompute_legacy_receipts.py \
        --receipts data/biomni-tools/tool-oracle-receipts.json

    # CI gate: exits 1 when the committed artifact does not replay to itself
    python -B services/biomni-worker/recompute_legacy_receipts.py --dry-run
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
#: Class 4 (replay-side existence gate). Deliberately the **same string** the recording
#: predicate returns, so the two paths cannot drift into two spellings of one cause:
#: ``oracle_support.validated_evidence`` -> ``if not mirror: return False, NO_EXACT_...``
NO_EXACT_MIRROR_REASON = "no executed exact mirror case (upstream-direct is not validated)"
#: Same class for the other claim, but a **deliberately different** string, and the
#: asymmetry is not sloppiness — it is forced by the recorded data:
#:
#: * the mirror wording is safe to reuse because it appears nowhere in the artifact
#:   (measured: 0 of 146 receipts), so a hit unambiguously means "this replay withdrew
#:   a claim", which is what lets ``summary.retiredMissingCase`` be a simple
#:   reason-based count like the three ``retired*`` counters beside it;
#: * the authority's *upstream* wording
#:   (``"no upstream-direct case with assertionMode=exact"``) is NOT safe to reuse: the
#:   recorder already stamps exactly that sentence into ``upstreamExecutedReason`` on
#:   **108** receipts — the ones that simply never had an upstream case. Reusing it
#:   made a first-draft counter read 108 instead of the real demotion count, so this
#:   path uses its own sentence and records demotions as a run-local list instead of a
#:   reason-based summary count.
#:
#: Anyone redoing this gate will hit the same trap; that is why it is written down here
#: rather than only in review notes.
NO_UPSTREAM_CASE_REASON = "no executed upstream case (case removed or not reproducible)"

VALIDATED_PREDICATE = {
    "runnable": "the oracle call returned without raising (a fail-closed return or a real product both count)",
    "validated": (
        "every condition must hold: (1) status=pass and at least one contributing case: a mirror `exact` "
        "case or an `upstream`-direct case (its parity is null — no mirror to compare against); "
        "(2) every contributing MIRROR case's mirrorIndependent=true, "
        "decided from the code (a local def in offline_tools.py that install_upstream_first does not "
        "rewire) — never from a `bridge.call` pass-through and never from hasattr, which the module "
        "__getattr__ makes true for upstream-only names; `caseSource=upstream` cases have no mirror at all, "
        "so independence does not apply to them (they must still pass (3)); (3) every executed case carries outputSha256 "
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


def _demote(tool_cases: list[dict], tool: str) -> tuple[str | None, list[str]]:
    """Apply classes 1-3 to one tool's cases. Returns (reason, demoted case ids)."""
    demoted: list[str] = []
    reason: str | None = None
    for case in tool_cases:
        if case.get("parity") != "exact":
            continue
        # Mirror independence is only meaningful for a mirror-parity case. An
        # `upstream`-source case executes the pinned upstream function directly (no
        # `bridge.call` wrapper anywhere), so judging it by "does offline_tools have a
        # local def" is a category error -- it retired 10 real upstream-direct
        # executions (QA Round 6). Legacy records carry no caseSource and stay
        # mirror-judged, exactly as before.
        if case.get("caseSource") in ("upstream", "mocked"):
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


def _has_exact_mirror_case(tool_cases: list[dict]) -> bool:
    """True when the tool still holds one executed, independent, mirror ``exact`` case.

    This is the replay-side twin of the existence check inside
    ``oracle_support.validated_evidence()`` (``_mirror_cases`` + the independence
    loop): a tool whose cases were deleted or whose only exact case is a bridge
    pass-through has no executed comparison left, so ``validated`` cannot stand.
    ``mirrorIndependent is True`` is compared by identity, never by truthiness — the
    repository rule is that a *missing* field has not proven independence.
    ``upstream``/``mocked`` cases are excluded because their parity is null by
    construction: they prove the pinned upstream ran, never that a local
    implementation matched it.
    """
    return any(
        case.get("status") == "pass"
        and case.get("parity") == "exact"
        and case.get("mirrorIndependent") is True
        and case.get("caseSource") not in ("upstream", "mocked")
        for case in tool_cases
    )


def _has_executed_upstream(tool_cases: list[dict]) -> bool:
    """True when the tool still holds a passing upstream-direct case.

    The twin of :func:`_has_executed_mirror_case` for the *other* claim this artifact
    makes. ``upstreamExecuted`` means "the pinned upstream ran here and left a hashed
    product", so it needs its own evidence to still be present. The two gates are
    deliberately disjoint: a missing mirror case says nothing about the upstream run
    (and vice versa), and neither may be used to withdraw the other.
    """
    return any(
        case.get("parity") is None
        and case.get("status") == "pass"
        and case.get("caseSource") == "upstream"
        and case.get("assertionMode", "exact") == "exact"
        for case in tool_cases
    )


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
    missing_upstream: list[str] = []
    for receipt in receipts:
        tool = receipt["tool"]
        if tool in reasons:
            receipt["validated"] = False
            receipt["validationKind"] = None
            receipt["upstreamExecuted"] = False
            receipt["validatedReason"] = reasons[tool]
            # No executed exact case remains: it is runnable (the call returned) but
            # it produced no independently verified product.
            receipt["executed"] = False
            receipt["outputSha256"] = None
            receipt["outputBytes"] = 0
            receipt["mirrorIndependent"] = False
            receipt["verifiable"] = False
            modes = sorted({c["parity"] for c in by_tool.get(tool, [])})
            receipt["parityModes"] = modes
            receipt["executionEvidence"] = (
                "passthrough_no_product" if PASSTHROUGH in modes else "fail_closed_error"
            )
        elif receipt.get("validated") and not _has_exact_mirror_case(
            by_tool.get(tool, [])
        ):
            # Class 4 — existence gate. Reached only when classes 1-3 found nothing to
            # retract, i.e. the evidence is *absent* rather than visibly bad. Without
            # this, deleting a tool's cases replays as "nothing against it" and keeps
            # `validated=true`; the recording predicate already refuses that.
            receipt["validated"] = False
            receipt["validationKind"] = None
            receipt["validatedReason"] = NO_EXACT_MIRROR_REASON
            receipt["verifiable"] = False
            # `upstreamExecuted` is deliberately NOT touched. An upstream-direct case
            # was never `validated` (its parity is null, no mirror exists), so "no exact
            # mirror case" says nothing about whether upstream ran.
            receipt.setdefault(
                "upstreamExecuted",
                oracle.upstream_executed_evidence(
                    status=str(receipt.get("status") or ""),
                    partial=False,
                    cases=by_tool.get(tool, []),
                )[0],
            )
        else:
            # Keep the recorded verdict, but never claim it is verifiable on a v2 file.
            receipt.setdefault("verifiable", False)
            if receipt.get("validated"):
                # Derive from the cases, never from a hand-written field. Only a
                # mirror-parity case can keep `validated`; an upstream-direct case is
                # reported separately as `upstreamExecuted` and never as validation.
                receipt["validationKind"] = oracle.validation_kind(by_tool.get(tool, []))
                if not receipt.get("validatedReason"):
                    receipt["validatedReason"] = GRANDFATHER_REASON
            else:
                receipt["validationKind"] = None
            # Never overwrite a recorded boolean (the recorder knows the partial set);
            # derive only on legacy artifacts, where a direct case carried no field.
            receipt.setdefault(
                "upstreamExecuted",
                oracle.upstream_executed_evidence(
                    status=str(receipt.get("status") or ""),
                    partial=False,
                    cases=by_tool.get(tool, []),
                )[0],
            )

        # Same existence class, other claim. `upstreamExecuted` asserts a pinned-upstream
        # run left a hashed product; if that case was removed, replaying the recorded
        # `true` would be the identical defect the mirror gate fixes — just on the other
        # axis. Disjoint by design: this fires on a missing *upstream* case only, so a
        # missing mirror case can never withdraw an upstream run (or the reverse).
        if receipt.get("upstreamExecuted") and not _has_executed_upstream(
            by_tool.get(tool, [])
        ):
            receipt["upstreamExecuted"] = False
            receipt["upstreamExecutedReason"] = NO_UPSTREAM_CASE_REASON
            missing_upstream.append(tool)

    summary = payload.setdefault("summary", {})
    summary["validated"] = sum(1 for r in receipts if r.get("validated"))
    summary["validatedVerifiable"] = sum(
        1 for r in receipts if r.get("validated") and r.get("verifiable")
    )
    # `validated` is mirror parity only. Upstream-direct runs are counted on their
    # own key so the headline number can never be read as "independent checks".
    summary["validatedMirrorParity"] = sum(
        1 for r in receipts if r.get("validated") and r.get("validationKind") == oracle.MIRROR_PARITY
    )
    summary["upstreamExecuted"] = sum(1 for r in receipts if r.get("upstreamExecuted"))
    summary["validatedPlusUpstreamExecuted"] = (
        summary["validated"] + summary["upstreamExecuted"]
    )
    summary.pop("validatedUpstreamDirect", None)
    summary["validatedNote"] = (
        "validated counts mirror parity only (an independent offline mirror reproduced the pinned upstream "
        "result). upstreamExecuted counts pinned-upstream direct runs with a deterministic exact assertion "
        "and a hashed product; it is NOT parity evidence and is never added to validated."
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
    summary["retiredMissingCase"] = sum(
        1 for r in receipts if r.get("validatedReason") == NO_EXACT_MIRROR_REASON
    )

    payload["validatedPredicate"] = VALIDATED_PREDICATE
    payload["retiredTools"] = {tool: reasons[tool] for tool in sorted(reasons)}
    payload["retiredCases"] = {tool: demoted_cases[tool] for tool in sorted(demoted_cases)}
    # Run-local, like `retiredTools`/`retiredCases` above, and it must stay run-local:
    # the recorder already writes the authority's upstream sentence onto the 108
    # receipts that never had an upstream case, so any reason-based *summary* count on
    # this axis would report those instead of this run's demotions (see the long note on
    # NO_UPSTREAM_CASE_REASON). The mirror axis has no such collision, which is why
    # only that one gets a `retired*` counter.
    payload["retiredMissingUpstream"] = sorted(missing_upstream)

    # A schema-v3 recording produced *inside* the image carries outputSha256 on every
    # executed case, so it is no longer a grandfathered legacy file: the
    # `legacyBaseline` / `outputSha256Pending` stamps would then be false. Detect the
    # re-record by the artefact, not by a flag someone can forget to flip.
    fresh = payload.get("schemaVersion", 0) >= 3 and any(
        r.get("imageDigest") and r.get("outputSha256") for r in receipts
    )
    if fresh:
        payload["legacyBaseline"] = False
        payload.pop("outputSha256Pending", None)
        payload["replay"] = {
            "imageDigest": next(
                (r["imageDigest"] for r in receipts if r.get("imageDigest")), None
            ),
            "note": (
                "re-recorded inside the pinned oracle image; every validated claim rests on a "
                "recorded outputSha256 that can be recomputed from the same digest"
            ),
        }
    else:
        payload["legacyBaseline"] = True
        payload["outputSha256Pending"] = (
            "schema-v2 GCP recording predates outputSha256; a GCP oracle re-record is required to make the "
            "grandfathered validated tools verifiable (oracle image cleaned up per QA Round 3 §3.1)"
        )
    return payload


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--receipts", type=Path, default=DEFAULT_RECEIPTS)
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help=(
            "compute and report, but do not write the file (use twice to prove idempotency). "
            "Exits 1 when the committed file would CHANGE, so this is usable as a CI gate; "
            "exits 0 only when the artifact already replays to itself byte for byte."
        ),
    )
    args = parser.parse_args(argv)
    original = args.receipts.read_text(encoding="utf-8")
    payload = json.loads(original)
    before = payload.get("summary", {}).get("validated")
    payload = retire(payload)
    rendered = json.dumps(payload, indent=2) + "\n"
    summary = payload["summary"]
    changed = rendered != original
    if args.dry_run:
        # Report whether a real run would change any byte, so idempotency is observable
        # without touching the tracked artifact.
        print(f"dry-run: {args.receipts} would be {'CHANGED' if changed else 'UNCHANGED'}")
    else:
        args.receipts.write_text(rendered, encoding="utf-8")
        print(f"wrote {args.receipts}")
    print(json.dumps(summary, indent=2))
    print(f"validated: {before} -> {summary['validated']}")
    for tool, reason in payload["retiredTools"].items():
        print(f"  retired: {tool} :: {reason.split(':')[0]}")
    for tool in payload.get("retiredMissingUpstream") or []:
        print(f"  upstream evidence gone: {tool}")
    # A dry run is a *gate*, not a report: CHANGED means the committed artifact does not
    # replay to itself (a hand-edited receipt, or a gate that no longer matches the data).
    # Exit 0 in that case would let CI go green on the exact defect class 4 exists to
    # catch, so the CI step asserts both this exit code and the "UNCHANGED" line.
    return 1 if (args.dry_run and changed) else 0


if __name__ == "__main__":
    raise SystemExit(main())
