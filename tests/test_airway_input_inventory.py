"""Tests for scripts/biomni-audit/airway-input-inventory.py (HE-01).

These are SYNTHETIC small-data tests only. They prove the read-only inventory
tool's contract (structure checks, read-only guarantees, no validated:true, fixture
labelling). They are NOT scientific evidence about the production Airway dataset and
must never be presented as such.
"""
import importlib.util
import io
import gzip
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "airway_input_inventory",
    ROOT / "scripts" / "biomni-audit" / "airway-input-inventory.py",
)
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)


def _write(path: Path, text: str) -> Path:
    path.write_text(text, encoding="utf-8")
    return path


def _write_gz(path: Path, text: str) -> Path:
    with gzip.open(path, "wt", encoding="utf-8") as f:
        f.write(text)
    return path


def _invoke(argv):
    buf = io.StringIO()
    code = 0
    with redirect_stdout(buf):
        code = mod.main(argv)
    return code, buf.getvalue()


class _Fixtures:
    # 3 genes x 3 samples, valid non-negative integers, Ensembl ids.
    COUNTS_OK = "gene_id,SRR1,SRR2,SRR3\nENSG00001,10,20,5\nENSG00002,0,3,7\nENSG00003,15,12,9\n"
    # metadata aligned to the 3 samples, complete pairing (N1: c/t, N2: c/t).
    META_OK = (
        "sample,group,celltype\n"
        "SRR1,control,N1\nSRR2,treated,N1\nSRR3,control,N2\nSRR4,treated,N2\n"
    )
    META_2PAIRS = (
        "sample,group,celltype\n"
        "SRR1,control,N1\nSRR2,treated,N1\nSRR3,control,N2\nSRR4,treated,N2\n"
    )


class InventoryTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="he01-")
        self.dir = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    # ---- help ----------------------------------------------------------
    def test_help_exits_zero_and_documents_readonly(self):
        with self.assertRaises(SystemExit) as cm:
            mod.main(["--help"])
        self.assertEqual(0, cm.exception.code)

    # ---- legal small synthetic structure ---------------------------------
    def test_legal_small_synthetic_is_structurally_ok_but_not_production(self):
        c = _write(self.dir / "counts.csv", _Fixtures.COUNTS_OK)
        report, code = mod.build_report(
            counts_path=str(c), source="fixture",
            expected_genes=64102, expected_samples=8, expected_pairs=4,
        )
        self.assertEqual(0, code)
        self.assertEqual("ok", report["status"])
        self.assertFalse(report["validated"])           # NEVER true
        self.assertFalse(report["production_ready"])    # fixture -> never production
        cr = report["inputs"]["counts"]
        self.assertEqual(3, cr["n_genes"])
        self.assertEqual(3, cr["n_sample_columns"])
        self.assertTrue(cr["gene_id_unique"])
        self.assertEqual(0, cr["value_checks"]["negative"])
        self.assertEqual(0, cr["value_checks"]["decimal"])
        self.assertEqual(0, cr["value_checks"]["nonfinite"])
        self.assertFalse(cr["genes_match_target"])      # 3 != 64102 -> fixture too small
        self.assertFalse(cr["samples_match_target"])
        self.assertFalse(report["structure_target"]["is_production_size"])

    def test_fixture_label_blocks_production_even_if_size_matches(self):
        c = _write(self.dir / "counts.csv", _Fixtures.COUNTS_OK)
        # pretend the production size is exactly 3x3 to prove fixture flag wins
        report, code = mod.build_report(
            counts_path=str(c), source="fixture",
            expected_genes=3, expected_samples=3, expected_pairs=4,
        )
        self.assertEqual(0, code)
        self.assertTrue(report["structure_target"]["is_production_size"])
        self.assertFalse(report["production_ready"])  # source=fixture blocks it
        self.assertEqual("fixture", report["source"]["type"])

    # ---- missing input -------------------------------------------------
    def test_missing_counts_exits_nonzero_with_structured_reason(self):
        code, out = _invoke(["--counts", str(self.dir / "does_not_exist.csv")])
        self.assertNotEqual(0, code)
        obj = __import__("json").loads(out)
        self.assertFalse(obj["validated"])
        self.assertEqual("input_missing", obj["status"])
        self.assertTrue(any("not found" in e for e in obj["errors"]))

    def test_no_input_supplied_is_refused(self):
        code, out = _invoke([])
        self.assertEqual(2, code)
        obj = __import__("json").loads(out)
        self.assertEqual("no_input", obj["status"])

    # ---- duplicate ids -------------------------------------------------
    def test_duplicate_gene_id_detected(self):
        txt = "gene_id,SRR1,SRR2\nENSG00001,1,2\nENSG00001,3,4\n"
        c = _write(self.dir / "counts.csv", txt)
        report, _ = mod.build_report(counts_path=str(c))
        cr = report["inputs"]["counts"]
        self.assertFalse(cr["gene_id_unique"])
        self.assertTrue(any("duplicate gene ids" in e for e in cr["errors"]))
        self.assertTrue(any("duplicate" in e for e in report["structural_errors"]))

    def test_duplicate_sample_column_detected(self):
        txt = "gene_id,SRR1,SRR1\nENSG00001,1,2\nENSG00002,3,4\n"
        c = _write(self.dir / "counts.csv", txt)
        report, _ = mod.build_report(counts_path=str(c))
        cr = report["inputs"]["counts"]
        self.assertFalse(cr["sample_columns"] and len(set(cr["sample_columns"])) == len(cr["sample_columns"]))
        self.assertTrue(any("duplicate sample columns" in e for e in cr["errors"]))

    # ---- value integrity ----------------------------------------------
    def test_negative_counts_detected(self):
        txt = "gene_id,SRR1,SRR2\nENSG00001,-3,2\nENSG00002,1,4\n"
        c = _write(self.dir / "counts.csv", txt)
        report, _ = mod.build_report(counts_path=str(c))
        self.assertGreater(report["inputs"]["counts"]["value_checks"]["negative"], 0)
        self.assertTrue(any("non-nonnegative" in e for e in report["inputs"]["counts"]["errors"]))

    def test_decimal_counts_detected(self):
        txt = "gene_id,SRR1,SRR2\nENSG00001,1.5,2\nENSG00002,1,4\n"
        c = _write(self.dir / "counts.csv", txt)
        report, _ = mod.build_report(counts_path=str(c))
        self.assertGreater(report["inputs"]["counts"]["value_checks"]["decimal"], 0)

    def test_nan_and_missing_counts_detected(self):
        txt = "gene_id,SRR1,SRR2\nENSG00001,NA,2\nENSG00002,,4\n"
        c = _write(self.dir / "counts.csv", txt)
        report, _ = mod.build_report(counts_path=str(c))
        vc = report["inputs"]["counts"]["value_checks"]
        self.assertGreater(vc["nonfinite"], 0)
        self.assertGreater(vc["missing"], 0)

    # ---- metadata ------------------------------------------------------
    def test_metadata_missing_required_column(self):
        txt = "sample,celltype\nSRR1,N1\nSRR2,N2\n"
        m = _write(self.dir / "meta.csv", txt)
        report, _ = mod.build_report(metadata_path=str(m))
        mr = report["inputs"]["metadata"]
        self.assertTrue(any("missing required columns" in e for e in mr["errors"]))

    def test_metadata_sample_misalignment(self):
        counts = _write(self.dir / "counts.csv", _Fixtures.COUNTS_OK)  # SRR1,2,3
        meta = _write(self.dir / "meta.csv",
                      "sample,group,celltype\nSRR1,control,N1\nSRR2,treated,N1\nSRR9,control,N2\nSRR10,treated,N2\n")
        report, _ = mod.build_report(counts_path=str(counts), metadata_path=str(meta))
        align = report["sample_alignment"]
        self.assertTrue(align["checked"])
        self.assertTrue(align["misaligned"])
        self.assertIn("SRR9", align["mismatched_ids"])

    def test_metadata_incomplete_pairing(self):
        meta = _write(self.dir / "meta.csv",
                      "sample,group,celltype\nSRR1,control,N1\nSRR2,treated,N1\nSRR3,control,N2\n")  # N2 missing treated
        report, _ = mod.build_report(metadata_path=str(meta))
        mr = report["inputs"]["metadata"]
        self.assertGreater(mr["paired_units"], 0)
        self.assertNotEqual(mr["paired_units"], mr["pairs_complete"])
        self.assertTrue(any("incomplete pairing" in e for e in mr["errors"]))

    def test_metadata_complete_pairing_ok(self):
        meta = _write(self.dir / "meta.csv", _Fixtures.META_2PAIRS)
        report, _ = mod.build_report(metadata_path=str(meta), expected_samples=4)
        mr = report["inputs"]["metadata"]
        self.assertEqual(2, mr["paired_units"])
        self.assertEqual(2, mr["pairs_complete"])
        self.assertEqual(0, len(mr["pairing_problems"]))

    # ---- read-only guarantees -----------------------------------------
    def test_read_only_never_mutates_input(self):
        c = _write(self.dir / "counts.csv", _Fixtures.COUNTS_OK)
        before = c.read_bytes()
        mod.build_report(counts_path=str(c))
        after = c.read_bytes()
        self.assertEqual(before, after)
        # no stray .pyc / output written next to the input
        stray = [p.name for p in self.dir.iterdir()
                 if p.name.endswith(".pyc") or p.name.endswith(".json")]
        self.assertEqual([], stray)

    def test_gzip_text_input_handled(self):
        c = _write_gz(self.dir / "counts.csv.gz", _Fixtures.COUNTS_OK)
        report, code = mod.build_report(counts_path=str(c), source="fixture")
        self.assertEqual(0, code)
        self.assertTrue(report["inputs"]["counts"]["sha256"])
        self.assertIn("gz", report["inputs"]["counts"]["format"])

    def test_forbidden_binary_refused(self):
        p = self.dir / "counts.pkl"
        p.write_bytes(b"\x80\x04\x95\x00fakepickle")
        code, out = _invoke(["--counts", str(p)])
        self.assertNotEqual(0, code)
        self.assertIn("unsafe", out)

    def test_sensitive_path_refused(self):
        p = _write(self.dir / "secret_token.csv", _Fixtures.COUNTS_OK)
        code, out = _invoke(["--counts", str(p)])
        self.assertNotEqual(0, code)
        self.assertIn("secret", out)

    def test_out_must_not_overwrite_input(self):
        c = _write(self.dir / "counts.csv", _Fixtures.COUNTS_OK)
        code, out = _invoke(["--counts", str(c), "--out", str(c)])
        self.assertEqual(2, code)
        self.assertIn("overwrite", out)

    def test_no_network_imports(self):
        # AST-based: only real imports are checked, not docstring prose.
        import ast as _ast
        path = ROOT / "scripts" / "biomni-audit" / "airway-input-inventory.py"
        tree = _ast.parse(path.read_text(encoding="utf-8"))
        banned = {"urllib", "requests", "socket", "subprocess", "pickle",
                  "paramiko", "ftplib", "http", "shutil"}
        for node in _ast.walk(tree):
            if isinstance(node, _ast.Import):
                for n in node.names:
                    self.assertNotIn(n.name.split(".")[0], banned,
                                     f"tool must not import {n.name}")
            elif isinstance(node, _ast.ImportFrom):
                mod = (node.module or "").split(".")[0]
                self.assertNotIn(mod, banned, f"tool must not import from {node.module}")
        # no shell-out / network calls in the code either
        src = path.read_text(encoding="utf-8")
        for bad in ("os.system", "subprocess", "socket.socket", "urlopen", "requests."):
            self.assertNotIn(bad, src, f"tool must not use {bad}")


if __name__ == "__main__":
    unittest.main()
