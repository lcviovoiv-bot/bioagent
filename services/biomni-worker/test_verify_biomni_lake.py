"""Unit tests for ``scripts/verify-biomni-lake.py`` (the data lake hash tool).

The script is not importable as a package module (its file name has dashes and it
lives under ``scripts/``), so it is loaded by path. Nothing here touches the
network: the streaming downloader is exercised only through its pure helpers, and
manifest/evidence handling is tested against the real manifest file on disk.

What is being pinned
--------------------
* ``--only`` selection: exact ids win, substrings work, unknown tokens raise.
* Fill semantics: **only** successful measurements reach the manifest, ``license``
  is never invented, and ``verified`` flips to true only at 76/76 coverage.
* Contract validation agrees with ``validateDataLakeManifest`` in the TypeScript
  suite (64 lowercase hex, positive sizes, pkl marked untrusted, url = root + id).
* Evidence JSONL is a durable resume index: malformed tails are skipped, the
  newest record wins, and the manifest can be cross-checked against it.
"""

from __future__ import annotations

import importlib.util
import json
import pathlib
import sys
import tempfile
import unittest

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "scripts" / "verify-biomni-lake.py"
MANIFEST_PATH = REPO_ROOT / "data" / "biomni-data-lake" / "manifest.json"


def _load_script():
    """Import ``scripts/verify-biomni-lake.py`` under a stable module name."""
    if "verify_biomni_lake" in sys.modules:
        return sys.modules["verify_biomni_lake"]
    spec = importlib.util.spec_from_file_location("verify_biomni_lake", SCRIPT_PATH)
    if spec is None or spec.loader is None:  # pragma: no cover - broken checkout
        raise RuntimeError(f"cannot load {SCRIPT_PATH}")
    module = importlib.util.module_from_spec(spec)
    sys.modules["verify_biomni_lake"] = module
    spec.loader.exec_module(module)
    return module


lake = _load_script()

#: A syntactically valid digest, used wherever a *shape* is enough.
GOOD_HASH = "a" * 64


def _doc(count: int = 3) -> dict:
    """A small manifest with the same shape as the real one."""
    resources = []
    for index in range(count):
        file_id = f"file_{index}.parquet"
        resources.append(
            {
                "id": file_id,
                "description": f"resource {index}",
                "format": "parquet",
                "untrusted": False,
                "sourceUrl": f"https://biomni-release.s3.amazonaws.com/data_lake/{file_id}",
                "sha256": None,
                "sizeBytes": None,
                "license": None,
            }
        )
    return {
        "schemaVersion": 1,
        "source": "upstream/biomni/biomni/env_desc.py data_lake_dict (T01-locked)",
        "s3Root": "https://biomni-release.s3.amazonaws.com/data_lake",
        "verified": False,
        "note": "placeholder",
        "resources": resources,
    }


def _record(file_id: str, size: int = 1024, digest: str = GOOD_HASH, status: int = 200) -> dict:
    """An evidence record as ``--fill`` writes it."""
    return {
        "id": file_id,
        "url": f"https://biomni-release.s3.amazonaws.com/data_lake/{file_id}",
        "httpStatus": status,
        "bytes": size,
        "sha256": digest,
        "etag": "etag",
        "elapsedMs": 12,
        "ts": "2026-12-05T08:00:00Z",
    }


class SelectionTest(unittest.TestCase):
    """``--only`` must be predictable: exact first, then substring, else error."""

    def test_no_filter_returns_everything(self) -> None:
        doc = _doc(3)
        self.assertEqual(
            [r["id"] for r in lake.select_resources(doc["resources"], None)],
            ["file_0.parquet", "file_1.parquet", "file_2.parquet"],
        )

    def test_exact_id_beats_substring(self) -> None:
        doc = _doc(3)
        chosen = lake.select_resources(doc["resources"], "file_1.parquet")
        self.assertEqual([r["id"] for r in chosen], ["file_1.parquet"])

    def test_substring_and_multiple_tokens(self) -> None:
        doc = _doc(3)
        chosen = lake.select_resources(doc["resources"], "FILE_2,file_0")
        self.assertEqual(sorted(r["id"] for r in chosen), ["file_0.parquet", "file_2.parquet"])

    def test_duplicate_tokens_do_not_duplicate_resources(self) -> None:
        doc = _doc(2)
        chosen = lake.select_resources(doc["resources"], "file_0,file_0.parquet")
        self.assertEqual(len(chosen), 1)

    def test_unknown_token_raises(self) -> None:
        doc = _doc(2)
        with self.assertRaises(ValueError):
            lake.select_resources(doc["resources"], "does-not-exist.xyz")


class EvidenceTest(unittest.TestCase):
    """Evidence JSONL is both the audit trail and the resume index."""

    def test_append_then_read_round_trip(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "lake-hashes-20261205T000000Z.jsonl"
            with lake.EvidenceWriter(path) as writer:
                writer.append(_record("a.parquet", size=11))
                writer.append(_record("b.parquet", size=22))
            index = lake.read_evidence([path])
            self.assertEqual(sorted(index), ["a.parquet", "b.parquet"])
            self.assertEqual(index["a.parquet"]["bytes"], 11)
            self.assertTrue(lake.is_good_record(index["a.parquet"]))

    def test_malformed_tail_is_skipped(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "lake-hashes-20261205T000000Z.jsonl"
            with lake.EvidenceWriter(path) as writer:
                writer.append(_record("a.parquet"))
            with path.open("a", encoding="utf-8") as handle:
                handle.write('{"id": "b.parquet", "bytes": 3\n')  # truncated by a kill
            index = lake.read_evidence([path])
            self.assertEqual(list(index), ["a.parquet"])

    def test_newest_record_wins(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            old = pathlib.Path(tmp) / "lake-hashes-20261204T000000Z.jsonl"
            new = pathlib.Path(tmp) / "lake-hashes-20261205T000000Z.jsonl"
            stale = _record("a.parquet", size=1)
            stale["ts"] = "2026-12-04T00:00:00Z"
            fresh = _record("a.parquet", size=2)
            fresh["ts"] = "2026-12-05T00:00:00Z"
            old.write_text(json.dumps(stale) + "\n", encoding="utf-8")
            new.write_text(json.dumps(fresh) + "\n", encoding="utf-8")
            index = lake.read_evidence([old, new])
            self.assertEqual(index["a.parquet"]["bytes"], 2)

    def test_failed_measurement_is_not_a_good_record(self) -> None:
        self.assertFalse(lake.is_good_record(_record("a", status=403)))
        self.assertFalse(lake.is_good_record(_record("a", size=0)))
        self.assertFalse(lake.is_good_record(_record("a", digest="not-a-hash")))
        self.assertFalse(lake.is_good_record(None))

    def test_evidence_path_is_stamped_jsonl(self) -> None:
        path = lake.evidence_path(MANIFEST_PATH, "20261205T083912Z")
        self.assertEqual(path.name, "lake-hashes-20261205T083912Z.jsonl")
        self.assertEqual(path.parent.name, "evidence")


class FillTest(unittest.TestCase):
    """Filling must copy measurements verbatim and never invent a license."""

    def test_apply_measurements_copies_values_and_skips_failures(self) -> None:
        doc = _doc(3)
        index = {"file_0.parquet": _record("file_0.parquet", size=4096)}
        applied = lake.apply_measurements(doc, index)
        self.assertEqual(applied["measured"], 1)
        self.assertEqual(applied["total"], 3)
        self.assertEqual(sorted(applied["pending"]), ["file_1.parquet", "file_2.parquet"])
        first = doc["resources"][0]
        self.assertEqual(first["sha256"], GOOD_HASH)
        self.assertEqual(first["sizeBytes"], 4096)
        self.assertIsNone(doc["resources"][1]["sha256"])

    def test_license_is_never_filled(self) -> None:
        doc = _doc(2)
        index = {r["id"]: _record(r["id"]) for r in doc["resources"]}
        lake.apply_measurements(doc, index)
        self.assertTrue(all(r["license"] is None for r in doc["resources"]))

    def test_verified_only_at_full_coverage(self) -> None:
        doc = _doc(3)
        lake.apply_measurements(doc, {"file_0.parquet": _record("file_0.parquet")})
        coverage = lake.finalise(doc, "data/biomni-data-lake/evidence/x.jsonl")
        self.assertFalse(doc["verified"])
        self.assertEqual(coverage["measured"], 1)
        self.assertIn("1/3", doc["note"])
        self.assertIn("verified stays false", doc["note"])

        index = {r["id"]: _record(r["id"]) for r in doc["resources"]}
        lake.apply_measurements(doc, index)
        lake.finalise(doc, "data/biomni-data-lake/evidence/x.jsonl")
        self.assertTrue(doc["verified"])
        self.assertIn("3/3", doc["note"])
        self.assertIn("license stays null", doc["note"])

    def test_note_no_longer_claims_the_lake_is_unmounted(self) -> None:
        doc = _doc(2)
        index = {r["id"]: _record(r["id"]) for r in doc["resources"]}
        lake.apply_measurements(doc, index)
        lake.finalise(doc, "data/biomni-data-lake/evidence/x.jsonl")
        self.assertNotIn("not mounted", doc["note"])
        self.assertIn("measured, never invented", doc["note"])


class ContractTest(unittest.TestCase):
    """Contract validation must match the TypeScript validator's rules."""

    def test_clean_document_has_no_errors(self) -> None:
        self.assertEqual(lake.verify_contract(_doc(2)), [])

    def test_schema_version_drift(self) -> None:
        doc = _doc(1)
        doc["schemaVersion"] = 2
        self.assertTrue(any("schemaVersion" in e for e in lake.verify_contract(doc)))

    def test_bad_hash_shape(self) -> None:
        doc = _doc(1)
        doc["resources"][0]["sha256"] = "A" * 64  # uppercase is not allowed
        self.assertTrue(any("sha256" in e for e in lake.verify_contract(doc)))

    def test_size_must_be_positive(self) -> None:
        doc = _doc(1)
        doc["resources"][0]["sizeBytes"] = 0
        self.assertTrue(any("sizeBytes" in e for e in lake.verify_contract(doc)))
        doc["resources"][0]["sizeBytes"] = True  # bool is not a size
        self.assertTrue(any("sizeBytes" in e for e in lake.verify_contract(doc)))

    def test_duplicate_id(self) -> None:
        doc = _doc(2)
        doc["resources"][1] = dict(doc["resources"][0])
        self.assertTrue(any("duplicate id" in e for e in lake.verify_contract(doc)))

    def test_source_url_must_be_root_plus_id(self) -> None:
        doc = _doc(1)
        doc["resources"][0]["sourceUrl"] = "https://elsewhere.example/x.parquet"
        self.assertTrue(any("sourceUrl" in e for e in lake.verify_contract(doc)))
        doc = _doc(1)
        doc["resources"][0]["sourceUrl"] = (
            "https://biomni-release.s3.amazonaws.com/data_lake/../etc/passwd"
        )
        self.assertTrue(any("sourceUrl" in e for e in lake.verify_contract(doc)))

    def test_pickle_must_be_untrusted(self) -> None:
        doc = _doc(1)
        doc["resources"][0]["format"] = "pkl"
        doc["resources"][0]["id"] = "txgnn.pkl"
        doc["resources"][0]["sourceUrl"] = (
            "https://biomni-release.s3.amazonaws.com/data_lake/txgnn.pkl"
        )
        self.assertTrue(any("untrusted" in e for e in lake.verify_contract(doc)))
        doc["resources"][0]["untrusted"] = True
        self.assertEqual(lake.verify_contract(doc), [])


class CrossCheckTest(unittest.TestCase):
    """Locked values must always be traceable to the evidence that produced them."""

    def test_mismatched_hash_and_size_are_reported(self) -> None:
        doc = _doc(1)
        doc["resources"][0]["sha256"] = "b" * 64
        doc["resources"][0]["sizeBytes"] = 999
        problems = lake.cross_check_evidence(doc, {"file_0.parquet": _record("file_0.parquet")})
        self.assertTrue(any("sha256 differs" in p for p in problems))
        self.assertTrue(any("sizeBytes" in p for p in problems))

    def test_locked_hash_without_evidence_is_reported(self) -> None:
        doc = _doc(1)
        doc["resources"][0]["sha256"] = GOOD_HASH
        doc["resources"][0]["sizeBytes"] = 1024
        problems = lake.cross_check_evidence(doc, {})
        self.assertTrue(any("no evidence record" in p for p in problems))

    def test_matching_values_pass(self) -> None:
        doc = _doc(1)
        doc["resources"][0]["sha256"] = GOOD_HASH
        doc["resources"][0]["sizeBytes"] = 1024
        self.assertEqual(lake.cross_check_evidence(doc, {"file_0.parquet": _record("file_0.parquet")}), [])

    def test_verify_document_flags_inconsistent_verified_flag(self) -> None:
        doc = _doc(2)
        doc["verified"] = True  # nothing measured yet: a lie
        report = lake.verify_document(doc, {})
        self.assertFalse(report["ok"])
        self.assertTrue(any("verified=True" in e for e in report["flagErrors"]))
        self.assertEqual(report["coverage"], {"measured": 0, "total": 2})

    def test_verify_document_ok_when_fully_measured_and_consistent(self) -> None:
        doc = _doc(2)
        index = {r["id"]: _record(r["id"]) for r in doc["resources"]}
        lake.apply_measurements(doc, index)
        lake.finalise(doc, "data/biomni-data-lake/evidence/x.jsonl")
        report = lake.verify_document(doc, index)
        self.assertTrue(report["ok"], report)
        self.assertTrue(report["verified"])
        self.assertEqual(report["licensePending"], 2)


class HelperTest(unittest.TestCase):
    """Small pure helpers, including the ones that parse S3 headers."""

    def test_total_from_content_range(self) -> None:
        self.assertEqual(lake._total_from_content_range("bytes 0-0/5587239"), 5587239)
        self.assertIsNone(lake._total_from_content_range("bytes 0-0/*"))
        self.assertIsNone(lake._total_from_content_range(""))

    def test_manifest_round_trip_is_byte_stable(self) -> None:
        doc = lake.load_manifest(MANIFEST_PATH)
        payload = lake.dump_manifest(doc)
        self.assertNotIn("\r\n", payload)
        self.assertTrue(payload.endswith("}\n"))
        self.assertEqual(json.loads(payload), doc)

    def test_real_manifest_passes_contract(self) -> None:
        doc = lake.load_manifest(MANIFEST_PATH)
        self.assertEqual(lake.verify_contract(doc), [])
        self.assertEqual(len(doc["resources"]), 76)

    def test_human_bytes(self) -> None:
        self.assertEqual(lake._human_bytes(0), "0 B")
        self.assertIn("GB", lake._human_bytes(11 * 1024**3))
        # 十进制口径：76 个对象实测合计 15,050,945,988 B 必须读作 15.05 GB，
        # 而不是按 1024 折算出的 14.02（那是 GiB，仓库文档说的是 GB）。
        self.assertEqual(lake._human_bytes(15050945988), "15.05 GB")

    def test_utc_stamps(self) -> None:
        self.assertRegex(lake.utc_stamp(0), r"^\d{8}T\d{6}Z$")
        self.assertRegex(lake.utc_iso(0), r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")


class DiskRedLineTest(unittest.TestCase):
    """``--fill`` must never materialise an object: the lake is 15 GB, disk is 17 GB.

    This is a source-level guard on purpose. A behavioural test cannot prove the
    absence of a scratch copy for a 6.25 GB object, but a scan can prove the
    script has no ``tempfile`` / ``/tmp`` / spooling path to reach for.
    """

    def setUp(self) -> None:
        self.source = SCRIPT_PATH.read_text(encoding="utf-8")

    def test_no_tempfile_or_tmp_scratch(self) -> None:
        # 只查「有没有真的用」，不查文档里提到这些词（docstring 里写了这条红线本身）。
        for forbidden in ("import tempfile", "tempfile.", "NamedTemporaryFile", "mkstemp", "TemporaryDirectory"):
            self.assertNotIn(forbidden, self.source, f"{forbidden} must not appear in the filler")

    def test_no_hardcoded_tmp_path(self) -> None:
        self.assertNotIn("/tmp/", self.source)
        self.assertNotIn("TMPDIR", self.source)

    def test_streaming_reads_in_bounded_chunks(self) -> None:
        # 1 MiB chunks: the whole 6.25 GB object passes through memory 1 MiB at a time.
        self.assertEqual(lake.CHUNK, 1 << 20)
        self.assertIn("response.read(CHUNK)", self.source)

    def test_only_o_n_writes(self) -> None:
        # The script writes exactly three artefacts, all O(number of resources).
        for artefact in ("def write_manifest", "def write_license_pending", "class EvidenceWriter"):
            self.assertIn(artefact, self.source)


class LicensePendingTest(unittest.TestCase):
    """The open license question must be recorded per dataset, not summarised away."""

    def test_render_lists_every_resource_as_pending(self) -> None:
        doc = _doc(3)
        text = lake.render_license_pending(doc)
        self.assertIn("Rows: 3 (all pending)", text)
        for resource in doc["resources"]:
            self.assertIn(f"| {resource['id']} | parquet | pending |", text)

    def test_render_never_invents_a_license(self) -> None:
        doc = _doc(2)
        doc["resources"][0]["license"] = "CC-BY-4.0"
        text = lake.render_license_pending(doc)
        # 表里只允许 pending：即使有人往 manifest 塞了 license，也要先把来源说清楚。
        self.assertEqual(text.count("| pending |"), 2)
        self.assertNotIn("CC-BY-4.0", text)

    def test_write_is_idempotent(self) -> None:
        doc = _doc(2)
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / lake.LICENSE_PENDING_NAME
            self.assertTrue(lake.write_license_pending(path, doc))
            self.assertFalse(lake.write_license_pending(path, doc))
            self.assertTrue(path.read_text(encoding="utf-8").endswith("| pending |\n"))

    def test_repo_file_matches_the_manifest(self) -> None:
        """The committed table must be exactly what the current manifest renders."""
        committed = (MANIFEST_PATH.parent / lake.LICENSE_PENDING_NAME).read_text(encoding="utf-8")
        doc = lake.load_manifest(MANIFEST_PATH)
        self.assertEqual(committed, lake.render_license_pending(doc))


class RealManifestTest(unittest.TestCase):
    """Pin the measured facts about the shipped manifest (the PR's claims)."""

    def setUp(self) -> None:
        self.doc = lake.load_manifest(MANIFEST_PATH)

    def test_total_bytes_matches_the_pr_claim(self) -> None:
        total = sum(int(r["sizeBytes"]) for r in self.doc["resources"])
        self.assertEqual(total, 15050945988)
        self.assertEqual(lake._human_bytes(total), "15.05 GB")

    def test_every_hash_is_lowercase_hex_64(self) -> None:
        for resource in self.doc["resources"]:
            self.assertRegex(resource["sha256"], r"^[0-9a-f]{64}$", resource["id"])
            self.assertGreater(resource["sizeBytes"], 0, resource["id"])

    def test_verified_true_only_because_all_76_are_locked(self) -> None:
        self.assertTrue(self.doc["verified"])
        self.assertEqual(lake.coverage_of(self.doc)["measured"], 76)
        # 拿掉任意一条，同一判据必须给 false（verified 不是手填的开关）。
        doc = json.loads(json.dumps(self.doc))
        doc["resources"][0]["sha256"] = None
        doc["resources"][0]["sizeBytes"] = None
        coverage = lake.finalise(doc, None)
        self.assertEqual(coverage["measured"], 75)
        self.assertFalse(doc["verified"])
        self.assertIn("75/76", doc["note"])

    def test_license_still_null_for_every_resource(self) -> None:
        self.assertTrue(all(r["license"] is None for r in self.doc["resources"]))


if __name__ == "__main__":
    unittest.main()
