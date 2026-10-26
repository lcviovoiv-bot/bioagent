"""Tests for the Airway combined acceptance comparison (WB7S step 2).

Exercises ``airway-combined-acceptance.compare`` against synthetic baselines and
candidate outputs. Standard library only; no R, no network, no Biomni deps.
"""
from __future__ import annotations

import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "biomni-audit" / "airway-combined-acceptance.py"


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


accept = _load_module("biomni_airway_combined_acceptance", SCRIPT)


def _genes(pairs):
    """Build {gene_id: {log2fc, padj}} from (gene_id, log2fc, padj) tuples."""
    return {g: {"log2fc": l, "padj": p} for g, l, p in pairs}


# A tiny synthetic significant set: padj < 0.05 and |log2fc| > 1.
BASE = _genes([
    ("ENSG1", 2.5, 1e-6),
    ("ENSG2", -1.8, 1e-5),
    ("ENSG3", 1.2, 0.01),
    ("ENSG4", -3.1, 1e-8),
])


class CompareUnitTests(unittest.TestCase):
    def test_identical_output_passes(self):
        result = accept.compare(BASE, dict(BASE))
        self.assertEqual(result["verdict"], "pass")
        self.assertEqual(result["recall"], 1.0)
        self.assertEqual(result["precision"], 1.0)
        self.assertEqual(result["direction_consistency"], 1.0)
        self.assertTrue(result["tolerance_ok"])

    def test_perturbed_log2fc_fails_tolerance(self):
        a1 = dict(BASE)
        a1["ENSG1"] = {"log2fc": 2.5 + 1e-3, "padj": 1e-6}  # exceeds 1e-6 tolerance
        result = accept.compare(BASE, a1)
        self.assertGreater(result["tolerance_log2fc_violations"], 0)
        self.assertFalse(result["tolerance_ok"])
        self.assertEqual(result["verdict"], "fail")

    def test_direction_flip_detected(self):
        a1 = dict(BASE)
        a1["ENSG2"] = {"log2fc": 1.8, "padj": 1e-5}  # flipped from -1.8
        result = accept.compare(BASE, a1)
        self.assertLess(result["direction_consistency"], 1.0)
        self.assertIn("ENSG2", result["direction_mismatches"])

    def test_missing_gene_reduces_recall(self):
        a1 = {g: dict(v) for g, v in BASE.items() if g != "ENSG4"}
        result = accept.compare(BASE, a1)
        self.assertEqual(result["a1_significant"], 3)
        self.assertLess(result["recall"], 1.0)
        self.assertEqual(result["verdict"], "fail")

    def test_na_padj_excluded_from_significant(self):
        # A gene with padj=None is not significant on either side.
        a1 = dict(BASE)
        a1["ENSG1"] = {"log2fc": 2.5, "padj": None}
        result = accept.compare(BASE, a1)
        self.assertEqual(result["a1_significant"], 3)
        self.assertLess(result["recall"], 1.0)

    def test_subthreshold_not_significant(self):
        # |log2fc| <= 1 is not significant regardless of padj.
        a1 = dict(BASE)
        a1["ENSG3"] = {"log2fc": 0.9, "padj": 0.001}
        result = accept.compare(BASE, a1)
        self.assertEqual(result["a1_significant"], 3)


class ReportTests(unittest.TestCase):
    def test_fixture_flag_never_passes(self):
        with tempfile.TemporaryDirectory() as d:
            base_path = Path(d) / "base.tsv"
            a1_path = Path(d) / "a1.tsv"
            base_path.write_text("gene_id\tlog2FoldChange\tpadj\nENSG1\t2.5\t1e-6\nENSG2\t-1.8\t1e-5\n", encoding="utf-8")
            a1_path.write_text("gene_id\tlog2FoldChange\tpadj\nENSG1\t2.5\t1e-6\nENSG2\t-1.8\t1e-5\n", encoding="utf-8")
            report = accept.build_report(str(base_path), str(a1_path), is_fixture=True)
            self.assertEqual(report["input_is_fixture"], True)
            self.assertEqual(report["combined_acceptance"]["verdict"], "fixture_only")
            self.assertNotEqual(report["combined_acceptance"]["verdict"], "pass")


if __name__ == "__main__":
    unittest.main()
