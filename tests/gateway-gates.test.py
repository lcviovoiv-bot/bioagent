"""Unit tests for BioGenius gateway L4 gate module (no LLM, stdlib only)."""

from __future__ import annotations

import json
import sys
import tempfile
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
from step_runner import run_class1_local_step  # noqa: E402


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

    def test_class1_local_step_writes_debug_without_llm(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            meta = {
                "step_number": 1,
                "description": "QC",
                "tools": "scrna-seq-v1 (single-cell-rna-qc)",
                "fi_dir": "single-cell-rna-qc",
                "layer": "single_cell",
            }
            result = run_class1_local_step("cls1", 1, meta, out, phase="execute")
            self.assertTrue(result["stats"])
            self.assertTrue(result["shell"])
            self.assertEqual(result["mode"], "local-stub-no-llm")
            dbg = out / "cls1_DEBUG_Output_1.json"
            self.assertTrue(dbg.exists())
            loaded = json.loads(dbg.read_text(encoding="utf-8"))
            self.assertEqual(loaded["sku"], "scrna-seq-v1")


class StepRequiresLlmTest(unittest.TestCase):
    def test_class1_sku_does_not_require_llm(self) -> None:
        LLM_REQUIRED_SKUS = {
            "biogenius-v1",
            "spatial-agent-v1",
            "st-agent-v1",
            "tme-immune-v1",
            "tooluniverse-bus-v1",
            "sc-cellagent-v1",
            "sc-foundation-v1",
        }

        def requires(sku: str, tools: str = "") -> bool:
            if sku in LLM_REQUIRED_SKUS:
                return True
            low = tools.lower()
            for needle in (
                "biogenius-v1",
                "biomni",
                "spatial-agent",
                "spatialagent",
                "st-agent",
                "stagent",
                "tme-immune",
                "tooluniverse",
                "sc-cellagent",
                "sc-foundation",
            ):
                if needle in low:
                    return True
            return False

        self.assertFalse(requires("scrna-seq-v1", "scrna-seq-v1 (single-cell-rna-qc)"))
        self.assertFalse(requires("spatial-neighbors-v1"))
        self.assertFalse(requires("plot-pro-v1"))
        self.assertTrue(requires("biogenius-v1"))
        self.assertTrue(requires("tme-immune-v1"))
        self.assertTrue(requires("", "biomni agent step"))


if __name__ == "__main__":
    unittest.main()
