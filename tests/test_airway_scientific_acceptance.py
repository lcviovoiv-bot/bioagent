"""Tests for scripts/biomni-audit/airway-scientific-acceptance.py (WB7S).

These tests cover the HARNESS contract only (environment probe, input-availability
probe, honesty statuses). They are NOT scientific evidence about the production
Airway dataset, and they must never be presented as such. The actual DE
computation is delegated to the independent R baseline; the combined
A1-chain-vs-baseline acceptance stays `pending` and is not exercised here.
"""
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "airway_scientific_acceptance",
    ROOT / "scripts" / "biomni-audit" / "airway-scientific-acceptance.py",
)
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


def _invoke(argv):
    buf = io.StringIO()
    code = 0
    with redirect_stdout(buf):
        code = mod.main(argv)
    return code, buf.getvalue()


class TestProbeREnvironment(unittest.TestCase):
    def test_no_rscript_on_path_reports_not_installed(self):
        # A PATH with no Rscript -> r_installed False, packages False.
        env = {"PATH": ""}
        result = mod.probe_r_environment(env=env)
        self.assertFalse(result["r_installed"])
        self.assertIsNone(result["rscript_path"])
        self.assertFalse(result["packages"]["DESeq2"])
        self.assertFalse(result["packages"]["apeglm"])

    def test_real_probe_is_a_dict_with_expected_keys(self):
        # The real environment may or may not have R; just assert the shape.
        result = mod.probe_r_environment()
        self.assertIn("r_installed", result)
        self.assertIn("rscript_path", result)
        self.assertIn("packages", result)
        self.assertIn("DESeq2", result["packages"])
        self.assertIn("apeglm", result["packages"])


class TestProbeInputAvailability(unittest.TestCase):
    def test_no_inputs_is_input_missing(self):
        result = mod.probe_input_availability(None, None)
        self.assertEqual(result["status"], "input_missing")
        self.assertFalse(result["source_verified"])
        self.assertFalse(result["environment_verified"])

    def test_missing_files_is_input_missing(self):
        result = mod.probe_input_availability("E:/nonexistent/c.csv", "E:/nonexistent/m.csv")
        self.assertEqual(result["status"], "input_missing")
        self.assertFalse(result["counts"]["found"])

    def test_readable_files_are_available_with_hash(self):
        with tempfile.TemporaryDirectory() as tmp:
            counts = Path(tmp) / "counts.csv"
            meta = Path(tmp) / "meta.csv"
            counts.write_text("gene_id,SRR1039508\nENSG1,10\n", encoding="utf-8")
            meta.write_text("sample,group,celltype\nSRR1039508,control,N61311\n", encoding="utf-8")
            result = mod.probe_input_availability(str(counts), str(meta))
            self.assertEqual(result["status"], "available")
            self.assertEqual(result["counts"]["sha256"], mod._sha256(str(counts)))
            self.assertFalse(result["source_verified"])
            self.assertFalse(result["environment_verified"])

    def test_empty_file_is_present_unverified(self):
        with tempfile.TemporaryDirectory() as tmp:
            empty = Path(tmp) / "empty.csv"
            empty.write_text("", encoding="utf-8")
            meta = Path(tmp) / "meta.csv"
            meta.write_text("sample,group,celltype\n", encoding="utf-8")
            result = mod.probe_input_availability(str(empty), str(meta))
            self.assertEqual(result["status"], "present_unverified")


class TestRunBaselineBlocked(unittest.TestCase):
    def test_no_rscript_blocks_baseline(self):
        # Fake an R-less environment by temporarily hiding PATH is hard to do
        # portably; instead assert the missing-script and missing-R branches
        # directly via monkeypatching shutil.which is overkill. We assert the
        # no-baseline-script branch which needs no R.
        result = mod.run_baseline(None, None, None, None)
        self.assertEqual(result["status"], "blocked")

    def test_missing_baseline_script_blocks(self):
        result = mod.run_baseline("E:/nonexistent/baseline.R", "a", "b", ".")
        self.assertEqual(result["status"], "blocked")


class TestBuildReportHonesty(unittest.TestCase):
    def _env(self, r_installed):
        return {"r_installed": r_installed, "rscript_path": None,
                "r_version": None, "packages": {"DESeq2": False, "apeglm": False},
                "probe": "test"}

    def test_environment_blocked_when_no_r(self):
        report = mod.build_report(
            self._env(False),
            {"status": "input_missing"},
            None,
        )
        self.assertEqual(report["status"], "environment_blocked")
        self.assertFalse(report["validated"])
        self.assertFalse(report["production_ready"])
        self.assertEqual(report["baseline"]["status"], "blocked")
        self.assertEqual(report["combined_acceptance"]["status"], "pending")

    def test_input_missing_passthrough_when_r_present(self):
        report = mod.build_report(
            self._env(True),
            {"status": "input_missing"},
            None,
        )
        self.assertEqual(report["status"], "input_missing")
        self.assertEqual(report["combined_acceptance"]["status"], "pending")

    def test_source_unverified_when_r_and_inputs_present(self):
        report = mod.build_report(
            self._env(True),
            {"status": "available", "source_verified": False, "environment_verified": False},
            {"status": "ok"},
        )
        self.assertEqual(report["status"], "source_unverified")
        self.assertFalse(report["production_ready"])
        # combined acceptance must stay pending regardless of baseline success.
        self.assertEqual(report["combined_acceptance"]["status"], "pending")

    def test_freeze_contract_thresholds_are_frozen(self):
        report = mod.build_report(self._env(False), {"status": "input_missing"}, None)
        fc = report["freeze_contract"]
        self.assertEqual(fc["threshold_padj"], 0.05)
        self.assertEqual(fc["threshold_log2fc"], 1.0)
        self.assertEqual(fc["tolerance_log2fc"], 1e-6)
        self.assertEqual(fc["tolerance_padj"], 1e-12)
        self.assertEqual(fc["target_genes"], 63677)
        self.assertEqual(fc["target_samples"], 8)
        self.assertEqual(fc["target_pairs"], 4)
        self.assertEqual(fc["contract_id"], "airway-freeze-v2")
        self.assertEqual(fc["release_id"], "bioconductor-3.22-airway-1.30.0")
        self.assertEqual(fc["license"], "LGPL")
        self.assertEqual(fc["legacy_freeze"]["genes"], 64102)
        self.assertEqual(fc["legacy_freeze"]["status"], "superseded_unverified")

    def test_locked_rdata_member_check_does_not_verify_derived_inputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp) / "airway.RData"
            raw.write_bytes(b"locked test bytes")
            original_size = mod.RELEASE_MANIFEST["rdata_bytes"]
            original_hash = mod.RELEASE_MANIFEST["rdata_sha256"]
            try:
                mod.RELEASE_MANIFEST["rdata_bytes"] = raw.stat().st_size
                mod.RELEASE_MANIFEST["rdata_sha256"] = __import__("hashlib").sha256(raw.read_bytes()).hexdigest()
                check = mod.verify_locked_airway_rdata(str(raw))
                self.assertEqual(check["status"], "matched")
                self.assertTrue(check["source_member_identity_verified"])
                self.assertFalse(check["derived_counts_metadata_verified"])
                self.assertFalse(check["source_verified"])
                probe = mod.probe_input_availability(None, None, str(raw))
                self.assertEqual(probe["release_source_check"]["status"], "matched")
                self.assertFalse(probe["source_verified"])
            finally:
                mod.RELEASE_MANIFEST["rdata_bytes"] = original_size
                mod.RELEASE_MANIFEST["rdata_sha256"] = original_hash


class TestMain(unittest.TestCase):
    def test_main_without_args_exits_zero_and_emits_json(self):
        code, out = _invoke([])
        self.assertEqual(code, 0)
        report = json.loads(out)
        self.assertEqual(report["tool"], "airway-scientific-acceptance")
        self.assertFalse(report["validated"])
        self.assertFalse(report["production_ready"])
        self.assertEqual(report["combined_acceptance"]["status"], "pending")


if __name__ == "__main__":
    unittest.main()
