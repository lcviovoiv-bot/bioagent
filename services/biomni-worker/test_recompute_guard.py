"""Class-4 existence gate of `recompute_legacy_receipts.retire`.

A hand-edited artifact can delete a tool's cases while leaving ``validated: true``
on its receipt. Replay must not inherit that claim. These tests pin the gate in
both directions, and pin the legacy default (`caseSource` absent -> mirror).

Not named ``test_oracle_*`` on purpose: the container recorder runs every
``test_oracle_*.py`` suite and stamps ``extensionTestsRun``, so adding tests there
would require a full re-record for a pure bookkeeping change.
"""

from __future__ import annotations

import copy
import sys
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import recompute_legacy_receipts as recompute  # noqa: E402


def _payload(*, cases: list[dict], validated: bool = True, upstream: bool = False) -> dict:
    return {
        "schemaVersion": 3,
        "cases": cases,
        "receipts": [
            {
                "tool": "genetics.some_tool",
                "status": "pass",
                "runnable": True,
                "validated": validated,
                "validationKind": "mirror-parity" if validated else None,
                "verifiable": validated,
                "upstreamExecuted": upstream,
            }
        ],
    }


def _mirror_case(**overrides) -> dict:
    case = {
        "case": "genetics-some-tool",
        "tool": "genetics.some_tool",
        "function": "some_tool",
        "parity": "exact",
        "status": "pass",
        "caseSource": "mirror",
    }
    case.update(overrides)
    return case


def _upstream_case() -> dict:
    return {
        "case": "genetics-some-tool-upstream",
        "tool": "genetics.some_tool",
        "function": "some_tool",
        "parity": None,
        "status": "pass",
        "caseSource": "upstream",
        "assertion": "deterministic",
        "assertionMode": "exact",
    }


class MissingCaseGuardTests(unittest.TestCase):
    def test_validated_survives_while_its_exact_mirror_case_exists(self):
        with mock.patch.object(
            recompute.oracle, "mirror_independence", return_value=(True, "local def")
        ):
            out = recompute.retire(_payload(cases=[_mirror_case()]))
        self.assertTrue(out["receipts"][0]["validated"])

    def test_validated_is_retracted_when_the_case_is_deleted(self):
        out = recompute.retire(_payload(cases=[]))
        receipt = out["receipts"][0]
        self.assertFalse(receipt["validated"])
        self.assertIsNone(receipt["validationKind"])
        self.assertFalse(receipt["verifiable"])
        self.assertEqual(receipt["validatedReason"], recompute.MISSING_CASE_REASON)
        self.assertEqual(out["summary"]["retiredMissingCase"], 1)

    def test_a_failed_exact_case_does_not_count_as_evidence(self):
        out = recompute.retire(_payload(cases=[_mirror_case(status="fail")]))
        self.assertFalse(out["receipts"][0]["validated"])

    def test_upstream_execution_is_retracted_when_its_case_is_deleted(self):
        out = recompute.retire(_payload(cases=[], validated=False, upstream=True))
        self.assertFalse(out["receipts"][0]["upstreamExecuted"])
        self.assertEqual(
            out["receipts"][0]["upstreamExecutedReason"], recompute.MISSING_UPSTREAM_REASON
        )

    def test_legacy_case_without_case_source_still_counts_as_mirror(self):
        case = _mirror_case()
        del case["caseSource"]
        with mock.patch.object(
            recompute.oracle, "mirror_independence", return_value=(True, "local def")
        ):
            out = recompute.retire(_payload(cases=[case]))
        self.assertTrue(out["receipts"][0]["validated"])

    def test_upstream_case_cannot_keep_a_validated_claim(self):
        out = recompute.retire(
            _payload(cases=[_upstream_case()], validated=True, upstream=True)
        )
        self.assertFalse(out["receipts"][0]["validated"])
        self.assertTrue(out["receipts"][0]["upstreamExecuted"])

    def test_guard_is_idempotent(self):
        once = recompute.retire(_payload(cases=[]))
        twice = recompute.retire(copy.deepcopy(once))
        self.assertEqual(once["summary"]["retiredMissingCase"], 1)
        self.assertEqual(twice["summary"]["retiredMissingCase"], 1)


if __name__ == "__main__":
    unittest.main()
