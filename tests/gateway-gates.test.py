"""Unit tests for BioGenius gateway L4 gate module (no LLM, stdlib only)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parents[1] / "integrations" / "biogenius"
sys.path.insert(0, str(HERE))

from gates import (  # noqa: E402
    GateError,
    assert_at_least,
    assert_confirmed,
    assert_step_phase,
    forbid_report,
    init_task_state,
    mark_confirmed,
    mark_plan_complete,
    record_step_phase,
)


class GatewayGatesTest(unittest.TestCase):
    def test_plan_before_confirm_blocks_execute(self) -> None:
        rec = init_task_state("t1")
        mark_plan_complete(rec, 2)
        self.assertEqual(rec["stage"], "confirm")
        with self.assertRaises(GateError):
            assert_confirmed(rec)

    def test_confirm_then_execute_allowed(self) -> None:
        rec = init_task_state("t2")
        mark_plan_complete(rec, 1)
        mark_confirmed(rec, "tok-abc")
        assert_confirmed(rec)
        self.assertEqual(rec["stage"], "execute")

    def test_debug_requires_execute_passed(self) -> None:
        rec = init_task_state("t3")
        mark_plan_complete(rec, 1)
        mark_confirmed(rec, "tok")
        with self.assertRaises(GateError):
            assert_step_phase(rec, 1, "debug")

    def test_check_fail_blocks_report_and_next_step(self) -> None:
        rec = init_task_state("t4")
        mark_plan_complete(rec, 2)
        mark_confirmed(rec, "tok")
        record_step_phase(rec, 1, "execute", passed=True)
        record_step_phase(rec, 1, "debug", passed=True)
        record_step_phase(rec, 1, "check", passed=False, analysis="empty file")
        self.assertEqual(rec["stage"], "revise_draft")
        self.assertTrue(rec["reportBlocked"])
        with self.assertRaises(GateError):
            forbid_report(rec)
        with self.assertRaises(GateError):
            assert_step_phase(rec, 2, "execute")

    def test_stage_ordering(self) -> None:
        with self.assertRaises(GateError):
            assert_at_least("plan", "execute")


if __name__ == "__main__":
    unittest.main()
