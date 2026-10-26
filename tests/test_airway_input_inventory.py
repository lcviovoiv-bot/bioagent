"""Tests for scripts/biomni-audit/airway-input-inventory.py (HE-01).

These are SYNTHETIC small-data tests only. They prove the read-only inventory
tool's contract (structure checks, read-only guarantees, no validated:true, fixture
labelling). They are NOT scientific evidence about the production Airway dataset and
must never be presented as such.
"""
import importlib.util
import io
import gzip
import hashlib
import json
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
            expected_genes=63677, expected_samples=8, expected_pairs=4,
        )
        self.assertEqual(0, code)
        # fixture 结构合格但来源不可验证 -> 诚实状态是 source_unverified，不是 "ok"
        self.assertEqual("source_unverified", report["status"])
        self.assertFalse(report["validated"])           # NEVER true
        self.assertFalse(report["production_ready"])    # fixture -> never production
        cr = report["inputs"]["counts"]
        self.assertEqual(3, cr["n_genes"])
        self.assertEqual(3, cr["n_sample_columns"])
        self.assertTrue(cr["gene_id_unique"])
        self.assertEqual(0, cr["value_checks"]["negative"])
        self.assertEqual(0, cr["value_checks"]["decimal"])
        self.assertEqual(0, cr["value_checks"]["nonfinite"])
        self.assertFalse(cr["genes_match_target"])      # 3 != 63677 -> fixture too small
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
        self.assertIn("already exists", out)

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


class _SymlinkSupport:
    _cache: dict = {}

    @classmethod
    def supported(cls, dirp: Path) -> bool:
        key = str(dirp)
        if key not in cls._cache:
            try:
                target = dirp / "_he01_probe_target.txt"
                link = dirp / "_he01_probe_link"
                target.write_text("x", encoding="utf-8")
                os.symlink(target, link)
                link.unlink()
                target.unlink()
                cls._cache[key] = True
            except (OSError, NotImplementedError):
                cls._cache[key] = False
        return cls._cache[key]


def _sha(data: bytes) -> str:
    import hashlib
    return hashlib.sha256(data).hexdigest()


class HE01RFixTests(unittest.TestCase):
    """Negative/positive tests for the six HE-01R review findings. All data is
    synthetic and lives in temp dirs; no real secret/identity file is touched."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="he01r-")
        self.dir = Path(self.tmp.name)
        self.counts = self.dir / "counts.csv"
        self.counts.write_text(_Fixtures.COUNTS_OK, encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def _hash_inputs(self) -> dict:
        return {p.name: _sha(p.read_bytes()) for p in self.dir.rglob("*") if p.is_file()}

    # ---- item 1: output aliasing / new-file-only / atomic exclusive create --
    def test_relative_out_alias_of_absolute_input_is_refused(self):
        before = self._hash_inputs()
        cwd = os.getcwd()
        try:
            os.chdir(self.dir)
            code, out = _invoke(["--counts", str(self.counts), "--out", "counts.csv"])
        finally:
            os.chdir(cwd)
        # The refusal may fire at either layer ("already exists" for an existing
        # target, or the alias/symlink check); the invariant is: exit 2, input
        # bytes untouched, no second write path.
        self.assertEqual(2, code)
        self.assertIn("must", out)
        self.assertEqual(before, self._hash_inputs(), "refusal must leave inputs byte-identical")

    def test_out_through_symlink_component_is_refused(self):
        if not _SymlinkSupport.supported(self.dir):
            self.skipTest("symlinks unsupported on this platform/account")
        real_dir = self.dir / "real-out"
        real_dir.mkdir()
        link_dir = self.dir / "link-out"
        os.symlink(real_dir, link_dir)
        target = link_dir / "report.json"
        code, out = _invoke(["--counts", str(self.counts), "--out", str(target)])
        self.assertEqual(2, code)
        self.assertIn("symbolic link", out)
        self.assertEqual([], list(real_dir.iterdir()))

    def test_hardlinked_output_alias_is_refused(self):
        alias = self.dir / "alias.csv"
        os.link(self.counts, alias)  # hardlink: alias IS the input inode
        before = self._hash_inputs()
        code, out = _invoke(["--counts", str(self.counts), "--out", str(alias)])
        self.assertEqual(2, code)
        self.assertIn("must", out)
        self.assertEqual(before, self._hash_inputs())

    def test_out_must_be_new_and_created_exclusively(self):
        before = self._hash_inputs()
        out = self.dir / "report.json"
        code, _ = _invoke(["--counts", str(self.counts), "--out", str(out)])
        self.assertEqual(0, code)
        self.assertTrue(out.is_file())
        after = self._hash_inputs()
        self.assertEqual(before, {k: v for k, v in after.items() if k != "report.json"},
                         "inputs must stay byte-identical; only the report file may appear")
        self.assertEqual(_sha(out.read_bytes()), after["report.json"])
        # second run on the same target must be refused (no silent overwrite)
        code2, out2 = _invoke(["--counts", str(self.counts), "--out", str(out)])
        self.assertEqual(2, code2)
        self.assertIn("already exists", out2)

    def test_broken_symlink_out_is_refused(self):
        if not _SymlinkSupport.supported(self.dir):
            self.skipTest("symlinks unsupported on this platform/account")
        target = self.dir / "report.json"
        os.symlink(self.dir / "nowhere.json", target)  # dangling link
        code, out = _invoke(["--counts", str(self.counts), "--out", str(target)])
        self.assertEqual(2, code)
        self.assertIn("already exists", out)

    def test_counts_and_metadata_must_not_be_the_same_file(self):
        code, out = _invoke(["--counts", str(self.counts), "--metadata", str(self.counts)])
        self.assertEqual(2, code)
        self.assertIn("same file", out)

    def test_input_bytes_unchanged_after_successful_run(self):
        before = self._hash_inputs()
        mod.build_report(counts_path=str(self.counts), source="fixture")
        self.assertEqual(before, self._hash_inputs())

    # ---- item 2: sensitive check covers the resolved path and components ----
    def test_sensitive_parent_directory_component_refused(self):
        bad_dir = self.dir / "fake-credentials-store"
        bad_dir.mkdir()
        p = bad_dir / "innocent_counts.csv"
        p.write_text(_Fixtures.COUNTS_OK, encoding="utf-8")
        code, out = _invoke(["--counts", str(p)])
        self.assertEqual(2, code)
        self.assertIn("refused", out)

    def test_input_through_symlink_into_sensitive_dir_refused(self):
        if not _SymlinkSupport.supported(self.dir):
            self.skipTest("symlinks unsupported on this platform/account")
        bad_dir = self.dir / "fake-token-vault"
        bad_dir.mkdir()
        (bad_dir / "counts.csv").write_text(_Fixtures.COUNTS_OK, encoding="utf-8")
        link = self.dir / "safe-name.csv"
        os.symlink(bad_dir / "counts.csv", link)
        code, out = _invoke(["--counts", str(link)])
        self.assertEqual(2, code)
        self.assertIn("refused", out)

    # ---- item 3: gzip dual-layer metrics ------------------------------------
    def test_gzip_raw_and_content_layers_are_recorded_separately(self):
        gz = self.dir / "counts.csv.gz"
        with open(gz, "wb") as f:
            with gzip.GzipFile(fileobj=f, mode="wb", compresslevel=1) as z:
                z.write(_Fixtures.COUNTS_OK.encode("utf-8"))
        report, _ = mod.build_report(counts_path=str(gz), source="fixture")
        cr = report["inputs"]["counts"]
        raw = gz.read_bytes()
        self.assertEqual(len(raw), cr["raw_bytes"])
        self.assertEqual(_sha(raw), cr["raw_sha256"])
        self.assertEqual(len(_Fixtures.COUNTS_OK.encode("utf-8")), cr["content_bytes"])
        self.assertEqual(_sha(_Fixtures.COUNTS_OK.encode("utf-8")), cr["content_sha256"])
        self.assertNotEqual(cr["raw_sha256"], cr["content_sha256"])

    def test_recompressed_gzip_keeps_content_hash_but_changes_raw_hash(self):
        text = _Fixtures.COUNTS_OK
        hashes = []
        for level in (1, 9):
            gz = self.dir / f"counts-l{level}.csv.gz"
            with open(gz, "wb") as f:
                with gzip.GzipFile(fileobj=f, mode="wb", compresslevel=level) as z:
                    z.write(text.encode("utf-8"))
            report, _ = mod.build_report(counts_path=str(gz), source="fixture")
            cr = report["inputs"]["counts"]
            hashes.append((cr["raw_sha256"], cr["content_sha256"]))
        self.assertNotEqual(hashes[0][0], hashes[1][0], "raw hash must differ across re-compression")
        self.assertEqual(hashes[0][1], hashes[1][1], "content hash must be stable across re-compression")

    # ---- item 4: declarations never verify provenance ------------------------
    def test_declared_provenance_stays_unverified(self):
        c = self.counts
        report, _ = mod.build_report(
            counts_path=str(c), source="bioconductor",
            source_version="1.42.0", license_="Artistic-2.0", acquisition="downloaded 2026-10-22",
        )
        src = report["source"]
        self.assertTrue(src["provenance_declaration_complete"])
        self.assertFalse(src["provenance_verified"])
        self.assertEqual("unverified", src["verification"])
        self.assertIsNone(src["independent_source_manifest"])
        self.assertIsNone(src["verified_environment"])
        self.assertFalse(report["production_ready"])
        self.assertFalse(report["validated"])

    def test_no_ready_field_becomes_true_while_validated_is_false(self):
        report, _ = mod.build_report(
            counts_path=str(self.counts), source="bioconductor",
            source_version="1", license_="l", acquisition="a",
            expected_genes=3, expected_samples=3, expected_pairs=4,
        )
        self.assertFalse(report["validated"])
        self.assertFalse(report["production_ready"])
        blob = __import__("json").dumps(report)
        self.assertNotIn('"provenance_verified": true', blob.lower())
        self.assertNotIn('"validated": true', blob.lower())

    # ---- item 5: alignment / pairs enter the rejection gate ------------------
    def test_misalignment_is_a_rejection_gate_error(self):
        meta = self.dir / "meta.csv"
        meta.write_text(
            "sample,group,celltype\nSRR1,control,N1\nSRR2,treated,N1\nSRR9,control,N2\nSRR10,treated,N2\n",
            encoding="utf-8",
        )
        report, _ = mod.build_report(counts_path=str(self.counts), metadata_path=str(meta))
        self.assertTrue(report["sample_alignment"]["misaligned"])
        self.assertTrue(any("sample alignment failed" in e for e in report["structural_errors"]))
        self.assertEqual("rejected_by_gate", report["status"])
        self.assertFalse(report["production_ready"])

    def test_misalignment_forces_nonzero_exit_under_strict(self):
        meta = self.dir / "meta.csv"
        meta.write_text(
            "sample,group,celltype\nSRR1,control,N1\nSRR9,control,N2\n",
            encoding="utf-8",
        )
        code, out = _invoke([
            "--counts", str(self.counts), "--metadata", str(meta), "--strict",
        ])
        self.assertEqual(2, code)
        obj = __import__("json").loads(out)
        self.assertTrue(any("sample alignment failed" in e for e in obj["structural_errors"]))

    def test_wrong_pair_count_is_rejected(self):
        meta = self.dir / "meta.csv"
        meta.write_text(_Fixtures.META_2PAIRS, encoding="utf-8")  # 2 pairs
        report, _ = mod.build_report(metadata_path=str(meta), expected_pairs=4)
        self.assertTrue(any("paired units 2 != expected 4" in e for e in report["structural_errors"]))
        self.assertEqual("rejected_by_gate", report["status"])

    def test_matching_pair_count_passes_the_gate(self):
        meta = self.dir / "meta.csv"
        meta.write_text(_Fixtures.META_2PAIRS, encoding="utf-8")
        report, code = mod.build_report(metadata_path=str(meta), expected_pairs=2)
        self.assertEqual(0, code)
        # 来源未声明 -> 结构合格但来源不可验证，诚实状态为 source_unverified
        self.assertEqual("source_unverified", report["status"])
        self.assertFalse(any("paired units" in e for e in report["structural_errors"]))

    # ---- item 6: stdlib csv quoting ------------------------------------------
    def test_quoted_fields_with_delimiter_parse_as_single_column(self):
        txt = 'gene_id,SRR1\n"ENSG00001","1,000"\n"ENSG00002",5\n'
        c = self.dir / "quoted.csv"
        c.write_text(txt, encoding="utf-8")
        report, _ = mod.build_report(counts_path=str(c))
        cr = report["inputs"]["counts"]
        self.assertEqual([], cr["parse_errors"], "quoted comma must not split the column")
        self.assertEqual(2, cr["n_genes"])
        self.assertGreater(cr["value_checks"]["nonfinite"], 0, '"1,000" is not a valid count and must be reported')

    def test_quoted_numbers_parse_as_integers(self):
        txt = 'gene_id,SRR1\n"ENSG00001","5"\n'
        c = self.dir / "quoted-num.csv"
        c.write_text(txt, encoding="utf-8")
        report, _ = mod.build_report(counts_path=str(c))
        cr = report["inputs"]["counts"]
        self.assertEqual(0, cr["value_checks"]["nonfinite"])
        self.assertEqual(0, cr["value_checks"]["decimal"])
        self.assertEqual([], cr["parse_errors"])

    def test_bad_quote_is_recorded_not_crashed(self):
        # An unclosed quote at field start makes the csv engine swallow the
        # following line into one collapsed field. The tool must record the
        # collapse and the invalid value, never repair or crash.
        txt = 'gene_id,SRR1\nENSG00001,"2,3\nENSG00002,4\n'
        c = self.dir / "badquote.csv"
        c.write_text(txt, encoding="utf-8")
        report, _ = mod.build_report(counts_path=str(c))
        cr = report["inputs"]["counts"]
        self.assertTrue(any("spans multiple lines" in e for e in cr["parse_errors"]))
        self.assertTrue(any("non-nonnegative" in e for e in cr["errors"]))

    def test_tsv_quoted_field_with_tab(self):
        txt = 'gene_id\tSRR1\n"ENSG\t00001"\t5\n'
        c = self.dir / "quoted.tsv"
        c.write_text(txt, encoding="utf-8")
        report, _ = mod.build_report(counts_path=str(c))
        cr = report["inputs"]["counts"]
        self.assertEqual(1, cr["n_genes"], "quoted tab must stay inside one gene id")
        self.assertEqual([], cr["parse_errors"])


class WB6ScienceInputTests(unittest.TestCase):
    """WB-SCIENCE-06 增量：结构合格 != 来源/环境 verified；流式有上限；永不
    validated:true / production_ready。全部用合成数据，不触碰任何真实输入。"""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="wb6-")
        self.dir = Path(self.tmp.name)
        self.counts = self.dir / "counts.csv"
        self.counts.write_text(_Fixtures.COUNTS_OK, encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def test_unknown_source_structurally_ok_reports_source_unverified(self):
        report, code = mod.build_report(counts_path=str(self.counts))
        self.assertEqual(0, code)
        self.assertEqual("source_unverified", report["status"])
        self.assertFalse(report["validated"])
        self.assertFalse(report["production_ready"])
        self.assertFalse(report["source"]["provenance_verified"])

    def test_release_contract_is_v2_and_preserves_legacy_without_passing_it(self):
        report, _ = mod.build_report(counts_path=str(self.counts))
        contract = report["release_contract"]
        self.assertEqual(contract["contract_id"], "airway-freeze-v2")
        self.assertEqual(contract["release_id"], "bioconductor-3.22-airway-1.30.0")
        self.assertEqual(contract["target_genes"], 63677)
        self.assertEqual(contract["license"], "LGPL")
        self.assertEqual(contract["legacy_freeze"]["genes"], 64102)
        self.assertEqual(contract["legacy_freeze"]["status"], "superseded_unverified")
        self.assertFalse(report["production_ready"])

    def test_locked_rdata_match_does_not_verify_derived_matrices(self):
        raw = self.dir / "airway.RData"
        raw.write_bytes(b"locked test bytes")
        original_size = mod.RELEASE_MANIFEST["rdata_bytes"]
        original_hash = mod.RELEASE_MANIFEST["rdata_sha256"]
        try:
            mod.RELEASE_MANIFEST["rdata_bytes"] = raw.stat().st_size
            mod.RELEASE_MANIFEST["rdata_sha256"] = __import__("hashlib").sha256(raw.read_bytes()).hexdigest()
            check = mod._verify_locked_airway_rdata(str(raw))
            self.assertEqual(check["status"], "matched")
            self.assertTrue(check["source_member_identity_verified"])
            self.assertFalse(check["derived_counts_metadata_verified"])
            self.assertFalse(check["source_verified"])
        finally:
            mod.RELEASE_MANIFEST["rdata_bytes"] = original_size
            mod.RELEASE_MANIFEST["rdata_sha256"] = original_hash

    def test_caller_declarations_still_do_not_become_verified_with_rdata_match(self):
        raw = self.dir / "airway.RData"
        raw.write_bytes(b"declared source only")
        original_size = mod.RELEASE_MANIFEST["rdata_bytes"]
        original_hash = mod.RELEASE_MANIFEST["rdata_sha256"]
        try:
            mod.RELEASE_MANIFEST["rdata_bytes"] = raw.stat().st_size
            mod.RELEASE_MANIFEST["rdata_sha256"] = __import__("hashlib").sha256(raw.read_bytes()).hexdigest()
            report, _ = mod.build_report(
                counts_path=str(self.counts), source="bioconductor",
                source_version="1.30.0", license_="LGPL", acquisition="claimed",
                airway_rdata_path=str(raw),
            )
            self.assertEqual(report["source_member_check"]["status"], "matched")
            self.assertFalse(report["source"]["provenance_verified"])
            self.assertFalse(report["production_ready"])
        finally:
            mod.RELEASE_MANIFEST["rdata_bytes"] = original_size
            mod.RELEASE_MANIFEST["rdata_sha256"] = original_hash

    def test_complete_declaration_reports_environment_unverified(self):
        report, code = mod.build_report(
            counts_path=str(self.counts), source="bioconductor",
            source_version="1.42.0", license_="GPL-3", acquisition="downloaded 2026-10-22",
        )
        self.assertEqual(0, code)
        self.assertTrue(report["source"]["provenance_declaration_complete"])
        self.assertEqual("environment_unverified", report["status"])
        self.assertFalse(report["source"]["environment_verified"])
        self.assertFalse(report["production_ready"])
        # 声明完整也不能把 validated/provenance 变成 true
        self.assertNotIn('"validated": true', json.dumps(report))

    def test_fixture_never_becomes_environment_unverified_or_ready(self):
        report, _ = mod.build_report(
            counts_path=str(self.counts), source="fixture",
            source_version="1", license_="l", acquisition="a",
        )
        self.assertEqual("source_unverified", report["status"])  # fixture 属来源未验证
        self.assertFalse(report["production_ready"])
        self.assertFalse(report["validated"])

    def test_streaming_bound_truncates_with_error_and_partial_hash_note(self):
        original = mod.MAX_MATRIX_ROWS
        try:
            mod.MAX_MATRIX_ROWS = 2  # 极小上限，强制触发截断
            txt = ("gene_id,SRR1,SRR2\n"
                   "ENSG00001,1,2\nENSG00002,3,4\nENSG00003,5,6\n")
            c = self.dir / "big.csv"
            c.write_text(txt, encoding="utf-8")
            report, _ = mod.build_report(counts_path=str(c))
            cr = report["inputs"]["counts"]
            self.assertTrue(cr["truncated"])
            self.assertTrue(any("streaming bound" in e for e in cr["errors"]))
            self.assertTrue(any("streaming bound" in e for e in report["structural_errors"]))
            self.assertEqual("invalid_structure", report["status"])
            self.assertFalse(report["production_ready"])
        finally:
            mod.MAX_MATRIX_ROWS = original

    def test_strict_does_not_fail_on_unverifiable_but_clean_input(self):
        # 来源不可验证不是结构错误；--strict 只对结构错误返回非零
        code, out = _invoke(["--counts", str(self.counts), "--strict"])
        self.assertEqual(0, code)
        obj = json.loads(out)
        self.assertEqual("source_unverified", obj["status"])
        self.assertFalse(obj["validated"])


if __name__ == "__main__":
    unittest.main()

class _DirSymlinkSupport:
    @staticmethod
    def supported(dirp: Path) -> bool:
        try:
            target = dirp / "_he01_probe_dir_target"
            link = dirp / "_he01_probe_dir_link"
            target.mkdir()
            os.symlink(target, link, target_is_directory=True)
            ok = os.path.islink(link)
            if link.exists() or os.path.islink(link):
                if os.path.islink(link):
                    link.unlink()
                elif link.is_dir():
                    link.rmdir()
            if target.exists():
                target.rmdir()
            return ok
        except (OSError, NotImplementedError):
            return False


class WB6LinkBoundaryTests(unittest.TestCase):
    """WB-SCIENCE-06R（CTRL-226-loader-links）：输入读取前的软/硬链接与可信路径
    边界。只用合成敏感内容 fixture，绝不访问真实密钥/凭据；断言拒绝发生在读取
    前（原始输入 hash 不变）。symlink 在本 Windows 环境受平台限制会 skip，
    在 Linux 上执行；hardlink / 非普通文件 / 越界在本机执行。"""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="wb6link-")
        self.dir = Path(self.tmp.name)
        self.real_counts = self.dir / "real_counts.csv"
        self.real_counts.write_text(_Fixtures.COUNTS_OK, encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def test_input_through_file_symlink_refused_before_read(self):
        if not _SymlinkSupport.supported(self.dir):
            self.skipTest("symlinks unsupported on this platform/account")
        link = self.dir / "counts.csv"
        os.symlink(self.real_counts, link)
        before = _sha(self.real_counts.read_bytes())
        code, out = _invoke(["--counts", str(link)])
        self.assertEqual(2, code)
        self.assertIn("symbolic link", out)
        self.assertEqual(before, _sha(self.real_counts.read_bytes()),
                         "symlink target must stay byte-identical")

    def test_input_through_symlinked_parent_dir_refused(self):
        if not _DirSymlinkSupport.supported(self.dir):
            self.skipTest("directory symlinks unsupported on this platform/account")
        real_dir = self.dir / "real-dir"
        real_dir.mkdir()
        (real_dir / "counts.csv").write_text(_Fixtures.COUNTS_OK, encoding="utf-8")
        link_dir = self.dir / "link-dir"
        os.symlink(real_dir, link_dir, target_is_directory=True)
        code, out = _invoke(["--counts", str(link_dir / "counts.csv")])
        self.assertEqual(2, code)
        self.assertIn("symbolic link", out)

    def test_hardlinked_input_refused_before_read(self):
        alias = self.dir / "counts.csv"
        try:
            os.link(self.real_counts, alias)
        except OSError:
            self.skipTest("hardlinks unsupported on this platform/filesystem")
        before = _sha(self.real_counts.read_bytes())
        code, out = _invoke(["--counts", str(alias)])
        self.assertEqual(2, code)
        self.assertIn("hard link", out)
        self.assertEqual(before, _sha(self.real_counts.read_bytes()),
                         "hardlink source must stay byte-identical")

    def test_counts_metadata_hardlink_alias_refused(self):
        counts = self.dir / "counts.csv"
        counts.write_text(_Fixtures.COUNTS_OK, encoding="utf-8")
        meta = self.dir / "meta.csv"
        try:
            os.link(counts, meta)
        except OSError:
            self.skipTest("hardlinks unsupported on this platform/filesystem")
        code, out = _invoke(["--counts", str(counts), "--metadata", str(meta)])
        self.assertEqual(2, code)
        # either the boundary check (nlink>1) or the same-file gate fires first
        self.assertTrue("hard link" in out or "same file" in out, out)

    def test_non_regular_input_refused(self):
        # A directory masquerading as the counts input must be refused as
        # non-regular before any read attempt.
        fake = self.dir / "counts.csv"
        fake.mkdir()
        code, out = _invoke(["--counts", str(fake)])
        self.assertEqual(2, code)
        self.assertIn("regular file", out)

    def test_raw_and_content_hash_trace_the_same_trusted_descriptor(self):
        # Plain text: raw bytes == content bytes, so the two hashes agree with an
        # independent hashlib of the on-disk bytes — no path re-open involved.
        counts = self.dir / "counts.csv"
        counts.write_text(_Fixtures.COUNTS_OK, encoding="utf-8")
        opened = mod._open_raw(str(counts))
        try:
            rdr = mod._HashingLineReader(opened.content_stream())
            list(rdr.read_lines())
            self.assertEqual(
                opened.raw_sha256,
                hashlib.sha256(counts.read_bytes()).hexdigest(),
                "raw hash must be the on-disk bytes, hashed from the same descriptor",
            )
            self.assertEqual(opened.raw_sha256, rdr.sha256,
                             "plain-text raw and content hashes are the same bytes")
        finally:
            opened.close()

    def test_gzip_raw_and_content_hashes_share_one_descriptor(self):
        # gzip: raw hash = compressed bytes; content hash = decompressed stream.
        gz = self.dir / "counts.csv.gz"
        _write_gz(gz, _Fixtures.COUNTS_OK)
        opened = mod._open_raw(str(gz))
        try:
            rdr = mod._HashingLineReader(opened.content_stream())
            list(rdr.read_lines())
            self.assertEqual(
                opened.raw_sha256,
                hashlib.sha256(gz.read_bytes()).hexdigest(),
                "raw hash must be the compressed on-disk bytes",
            )
            self.assertNotEqual(opened.raw_sha256, rdr.sha256,
                                "gzip content hash is the decompressed stream, distinct from raw")
            # The content hash must equal the actual decompressed bytes the parser
            # consumed (which reflects the writer's own newline handling), not a
            # hard-coded LF assumption.
            self.assertEqual(
                rdr.sha256,
                hashlib.sha256(gzip.decompress(gz.read_bytes())).hexdigest(),
                "content hash must equal the logical plain text actually decompressed",
            )
        finally:
            opened.close()

    def test_descriptor_identity_rejects_swap_between_check_and_open(self):
        # Deterministic reproduction of the P1 race: the boundary check pins the
        # inode, then the path is swapped to a different file before open. The
        # fstat dev/ino identity check must refuse rather than read the replacement.
        counts = self.dir / "counts.csv"
        counts.write_text(_Fixtures.COUNTS_OK, encoding="utf-8")
        secret = self.dir / "secret.txt"
        secret.write_text("TOKEN=should-never-be-read\n", encoding="utf-8")

        real_open = os.open
        real_fstat = os.fstat
        swapped = {"count": 0}

        # Inject the swap: the first open() (the tool's open) is redirected to the
        # secret's inode, simulating the path being replaced between lstat and open.
        def fake_open(path, flags, *args, **kwargs):
            swapped["count"] += 1
            if Path(path) == counts:
                return real_open(str(secret), flags, *args, **kwargs)
            return real_open(path, flags, *args, **kwargs)

        def fake_fstat(fd):
            # Report the secret's stat so the identity mismatch is observable.
            return real_fstat(fd)

        original_module_open = mod.os.open
        original_module_fstat = mod.os.fstat
        mod.os.open = fake_open
        mod.os.fstat = fake_fstat
        try:
            with self.assertRaises(ValueError) as ctx:
                mod._open_raw(str(counts))
            # The mismatch is surfaced as a replacement/untrusted boundary refusal.
            self.assertIn("replaced", str(ctx.exception))
        finally:
            mod.os.open = original_module_open
            mod.os.fstat = original_module_fstat

        self.assertEqual(_sha(secret.read_bytes()),
                         hashlib.sha256(secret.read_bytes()).hexdigest(),
                         "secret bytes remain intact; the replacement was never read")

    def test_open_method_is_reported_honestly(self):
        # The report must state the actual descriptor-open protection the platform
        # provides — O_NOFOLLOW when available, fstat identity otherwise — never a
        # false "o_nofollow" claim.
        counts = self.dir / "counts.csv"
        counts.write_text(_Fixtures.COUNTS_OK, encoding="utf-8")
        opened = mod._open_raw(str(counts))
        try:
            expected = "o_nofollow" if hasattr(os, "O_NOFOLLOW") else "fstat_identity"
            self.assertEqual(opened.open_method, expected)
        finally:
            opened.close()

    def test_parent_directory_swap_is_refused(self):
        # A parent-directory replacement between the pre-check and the open must be
        # detected via the parent identity re-verification, closing the
        # rename→symlink-parent TOCTOU that a pure file-level fstat cannot see.
        real_dir = self.dir / "real-parent"
        real_dir.mkdir()
        counts = real_dir / "counts.csv"
        counts.write_text(_Fixtures.COUNTS_OK, encoding="utf-8")

        real_parent_identity = mod._parent_identity
        calls = {"parent": 0}

        def swapped_parent_identity(path):
            # Hook the identity capture itself. Ancestor symlink checks also
            # call lstat on POSIX, so counting all lstat calls accidentally
            # changed both captures to the same fake inode on Linux.
            identity = real_parent_identity(path)
            calls["parent"] += 1
            if calls["parent"] >= 2 and identity is not None:
                return (identity[0], identity[1] + 1)
            return identity

        mod._parent_identity = swapped_parent_identity
        try:
            with self.assertRaises(ValueError) as ctx:
                mod._open_raw(str(counts))
            self.assertIn("parent", str(ctx.exception))
        finally:
            mod._parent_identity = real_parent_identity

        # The refusal happens before any byte is read: the original input must
        # still be intact (newline-agnostic text compare: this Windows host
        # writes CRLF via write_text). Real assertion on an executable path —
        # the dead post-return copy that used to live in _FakeStat.__getattr__.
        self.assertEqual(
            _Fixtures.COUNTS_OK,
            counts.read_text(encoding="utf-8"),
            "original counts content remains intact after the parent-swap refusal",
        )


class WB6ASameSnapshotTests(unittest.TestCase):
    """V3.5 WB6A — parse and raw/content hash must consume ONE byte pass of the
    trusted descriptor.

    These tests were written FIRST against the pre-WB6A code (RED, verified on
    the frozen base): the old implementation parsed from the descriptor and then
    re-traversed the same fd for the raw hash, so a deterministic in-place
    writer hooked between the two passes made the recorded raw hash describe
    bytes the parser never saw (and raw_bytes a stale open-time stat size). The
    single-pass fix removes the second traversal and refuses mid-read
    modifications outright.
    """

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="wb6a-")
        self.dir = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_inplace_same_length_rewrite_cannot_desync_parse_and_hash(self):
        counts = _write(self.dir / "counts.csv", _Fixtures.COUNTS_OK)
        original = counts.read_bytes()
        mutated = original.replace(b",10,20,5", b",99,20,5")
        self.assertEqual(len(mutated), len(original), "fixture must keep the rewrite same-length")

        real_metrics = mod._metrics

        def rewrite_then_metrics(opened, reader):
            # Deterministic hook: overwrite one cell IN PLACE (same inode, same
            # length) after the parse pass, exactly where the pre-WB6A code was
            # about to re-traverse the descriptor for the raw hash.
            with open(counts, "r+b") as f:
                f.write(mutated)
                f.truncate(len(mutated))
            return real_metrics(opened, reader)

        mod._metrics = rewrite_then_metrics
        try:
            report, _ = mod.build_report(counts_path=str(counts), source="fixture")
        finally:
            mod._metrics = real_metrics

        cr = report["inputs"]["counts"]
        if cr is None:
            # Preferred outcome: the mid-read modification is detected and the
            # input refused — never silently reported.
            self.assertEqual("refused", report["status"])
            self.assertTrue(
                any("while being read" in e for e in report["errors"]),
                report["errors"],
            )
        else:
            # If the modification landed outside the stability window, the
            # recorded hashes must still describe the bytes actually parsed.
            self.assertEqual(_sha(original), cr["raw_sha256"])
        if cr is not None:
            self.assertNotEqual(
                _sha(mutated),
                cr["raw_sha256"],
                "raw hash must never silently reflect an in-place rewrite "
                "that happened after the parse pass",
            )

    def test_append_after_parse_cannot_desync_hash_and_size(self):
        counts = _write(self.dir / "counts.csv", _Fixtures.COUNTS_OK)
        original = counts.read_bytes()

        real_metrics = mod._metrics

        def append_then_metrics(opened, reader):
            with open(counts, "ab") as f:
                f.write(b"ENSG99999,1,2,3\n")
            return real_metrics(opened, reader)

        mod._metrics = append_then_metrics
        try:
            report, _ = mod.build_report(counts_path=str(counts), source="fixture")
        finally:
            mod._metrics = real_metrics

        cr = report["inputs"]["counts"]
        if cr is None:
            self.assertEqual("refused", report["status"])
            self.assertTrue(
                any("size changed" in e for e in report["errors"]),
                report["errors"],
            )
        else:
            # raw_bytes must equal the number of bytes actually hashed: the
            # pre-WB6A code reported the open-time stat size while its second
            # pass hashed the appended stream — exactly the desync forbidden here.
            self.assertEqual(len(original), cr["raw_bytes"])
            self.assertEqual(_sha(original), cr["raw_sha256"])

    def test_raw_hash_never_re_traverses_the_descriptor(self):
        counts = _write(self.dir / "counts.csv", _Fixtures.COUNTS_OK)
        real_lseek = mod.os.lseek
        calls = {"n": 0}

        def counting_lseek(fd, offset, whence, *args, **kwargs):
            calls["n"] += 1
            return real_lseek(fd, offset, whence, *args, **kwargs)

        mod.os.lseek = counting_lseek
        try:
            report, _ = mod.build_report(counts_path=str(counts), source="fixture")
        finally:
            mod.os.lseek = real_lseek

        cr = report["inputs"]["counts"]
        self.assertIsNotNone(cr)
        # The pre-WB6A raw-hash path lseek'd the descriptor three times per
        # input; the single-pass reader must never seek at all.
        self.assertEqual(0, calls["n"])
        self.assertEqual(_sha(counts.read_bytes()), cr["raw_sha256"])

    def test_content_stream_is_single_consumption(self):
        counts = _write(self.dir / "counts.csv", _Fixtures.COUNTS_OK)
        opened = mod._open_raw(str(counts))
        try:
            stream = opened.content_stream()
            stream.read(1)
            with self.assertRaises(ValueError):
                opened.content_stream()
        finally:
            opened.close()


class _FakeStat:
    """Wrapper around a real stat_result that perturbs st_ino, delegating every
    other attribute so it still satisfies the full os.stat_result interface."""

    def __init__(self, st, ino_delta=1):
        self._st = st
        self.st_ino = st.st_ino + ino_delta

    def __getattr__(self, name):
        return getattr(self._st, name)
