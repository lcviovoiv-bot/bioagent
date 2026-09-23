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
import gateway  # noqa: E402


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


class PlanStepNormalizationTest(unittest.TestCase):
    """Regression: LLM plans without input_filename crashed the vendor agent
    with KeyError('input_filename') — steps must be normalized at the boundary."""

    def test_normalize_fills_missing_and_null_lists(self) -> None:
        step = gateway._normalize_plan_step({"step_number": 12, "input_filename": None})
        self.assertEqual(step["input_filename"], [])
        self.assertEqual(step["output_filename"], [])
        keep = gateway._normalize_plan_step({"input_filename": ["a.tsv"], "output_filename": ["b.tsv"]})
        self.assertEqual(keep["input_filename"], ["a.tsv"])
        self.assertEqual(keep["output_filename"], ["b.tsv"])

    def test_load_plan_step_normalizes_legacy_plans(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            old_root = gateway.ROOT
            gateway.ROOT = Path(tmp)
            try:
                legacy = {
                    "goal": "g",
                    "plan": [
                        {"step_number": 1, "description": "io", "output_filename": ["x.tsv"]},
                        {"step_number": 2, "description": "deconv"},
                    ],
                }
                (Path(tmp) / "output").mkdir()
                (Path(tmp) / "output" / "t9_PLAN.json").write_text(json.dumps(legacy), encoding="utf-8")
                s1 = gateway.load_plan_step("t9", 1)
                self.assertEqual(s1["input_filename"], [])
                self.assertEqual(s1["output_filename"], ["x.tsv"])
                s2 = gateway.load_plan_step("t9", 2)
                self.assertEqual(s2["input_filename"], [])
                self.assertEqual(s2["output_filename"], [])
            finally:
                gateway.ROOT = old_root


class GatewayEventsTest(unittest.TestCase):
    def test_events_are_replayable_from_offset(self) -> None:
        rec = init_task_state("events-1")
        gateway.JOBS["events-1"] = rec
        gateway._event("events-1", "step", {"step": 1, "phase": "check", "passed": True})
        gateway._event("events-1", "step", {"step": 2, "phase": "check", "passed": False})
        self.assertEqual([e["step"] for e in rec["events"][1:]], [2])
        gateway.JOBS.pop("events-1", None)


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


try:
    import numpy  # noqa: F401

    HAS_NUMPY = True
except Exception:  # pragma: no cover
    HAS_NUMPY = False

DEMO_DATA = Path(__file__).resolve().parents[1] / "vendor" / "biogenius" / "data" / "demo-counts.tsv"


@unittest.skipUnless(HAS_NUMPY and DEMO_DATA.exists(), "numpy + demo counts required")
class LocalDemoComputeTest(unittest.TestCase):
    META = {
        "step_number": 1,
        "description": "Filter then plot (demo)",
        "tools": "deseq-demo",
        "output_filename": [
            "./output/001/filtered_counts.tsv: filtered gene-by-sample count matrix",
            "./output/001/volcano_plot.png: volcano plot of differential expression",
        ],
    }

    def test_execute_produces_declared_outputs_then_check_verifies(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            r1 = run_class1_local_step("demo1", 1, self.META, out, phase="execute", data_path=DEMO_DATA)
            self.assertEqual(r1["mode"], "local-demo-compute")
            self.assertTrue((out / "demo1" / "filtered_counts.tsv").exists())
            self.assertTrue((out / "demo1" / "volcano_plot.png").exists())
            self.assertTrue(r1["output_filename"])

            r2 = run_class1_local_step("demo1", 1, self.META, out, phase="debug")
            self.assertTrue(r2["stats"])
            self.assertEqual(r2["output_filename"], r1["output_filename"])

            r3 = run_class1_local_step("demo1", 1, self.META, out, phase="check")
            self.assertTrue(r3["stats"])
            self.assertEqual(r3["checkRecord"]["status"], "pass")

    def test_check_fails_when_declared_output_missing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            r = run_class1_local_step("demo2", 1, self.META, out, phase="check")
            self.assertFalse(r["stats"])
            self.assertEqual(r["checkRecord"]["status"], "fail")


class DeliveryAssembleTest(unittest.TestCase):
    def test_assemble_delivery_builds_four_categories(self) -> None:
        from delivery import assemble_delivery  # noqa: E402

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "root"
            work = Path(tmp) / "work"
            (root / "output" / "del1").mkdir(parents=True)
            (root / "output" / "del1" / "filtered_counts.tsv").write_text("gene\ts1\n", encoding="utf-8")
            (root / "output" / "del1" / "volcano_plot.png").write_text("png", encoding="utf-8")
            (root / "output" / "del1" / "step1.R").write_text("# code", encoding="utf-8")
            plan = {
                "plan": [
                    {
                        "step_number": 1,
                        "description": "filter counts",
                        "tools": "deseq-demo",
                        "output_filename": ["./output/001/filtered_counts.tsv: filtered matrix"],
                    },
                    {
                        "step_number": 2,
                        "description": "volcano",
                        "tools": "plot",
                        "output_filename": ["./output/001/volcano_plot.png: volcano"],
                    },
                ]
            }
            (root / "output" / "del1_PLAN.json").write_text(json.dumps(plan), encoding="utf-8")
            (root / "output" / "del1_DEBUG_Output_1.json").write_text(
                json.dumps(
                    {
                        "sku": "deseq-demo",
                        "description": "filter counts",
                        "output_filename": ["D:\\abs\\path\\filtered_counts.tsv"],
                    }
                ),
                encoding="utf-8",
            )
            rec = {
                "status": "completed",
                "totalSteps": 2,
                "steps": {"1": {"execute": "passed", "debug": "passed", "check": "passed"}},
            }
            # raw flattened copies like _copy_artifacts would leave them
            (work / "out").mkdir(parents=True)
            (work / "out" / "filtered_counts.tsv").write_text("gene\ts1\n", encoding="utf-8")

            assemble_delivery(work, "del1", rec, root, HERE)

            self.assertTrue((work / "out" / "processed_data" / "filtered_counts.tsv").exists())
            self.assertTrue((work / "out" / "figures" / "volcano_plot.png").exists())
            self.assertTrue((work / "out" / "code" / "step1.R").exists())
            self.assertTrue((work / "out" / "code" / "local_analyze.py").exists())
            self.assertTrue((work / "out" / "code" / "REPRODUCE.md").exists())
            self.assertTrue((work / "out" / "code" / "environment.txt").exists())
            self.assertTrue((work / "out" / "results" / "results_summary.tsv").exists())
            summary = (work / "out" / "results" / "results_summary.tsv").read_text(encoding="utf-8")
            self.assertIn("filtered_counts.tsv", summary)
            self.assertTrue((work / "out" / "MANIFEST.tsv").exists())
            report = (work / "out" / "REPORT.md").read_text(encoding="utf-8")
            self.assertIn("处理过的数据", report)
            self.assertIn("出版级图表", report)
            self.assertIn("可复现代码", report)
            self.assertFalse((work / "out" / "filtered_counts.tsv").exists())

    def test_figure_svg_drops_product_text_report_keeps_brand(self) -> None:
        from delivery import assemble_delivery  # noqa: E402

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "root"
            work = Path(tmp) / "work"
            (root / "output" / "del2").mkdir(parents=True)
            (root / "output" / "del2" / "volcano.svg").write_text(
                '<svg><text>智生 · 火山图</text><text>log2FC</text></svg>',
                encoding="utf-8",
            )
            (root / "output" / "del2_PLAN.json").write_text("{}", encoding="utf-8")
            rec = {"status": "completed", "totalSteps": 0, "steps": {}}
            assemble_delivery(work, "del2", rec, root, HERE)
            svg = (work / "out" / "figures" / "volcano.svg").read_text(encoding="utf-8")
            self.assertNotIn("智生", svg)
            self.assertIn("log2FC", svg)
            report = (work / "out" / "REPORT.md").read_text(encoding="utf-8")
            self.assertIn("BioGenius", report)


if __name__ == "__main__":
    unittest.main()
