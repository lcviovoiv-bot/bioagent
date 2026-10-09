"""Pure local tests for the outbound HPC agent."""

from __future__ import annotations

import base64
import hashlib
import importlib.util
import os
import shutil
import tempfile
import unittest
from unittest import mock
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

MODULE = Path(__file__).resolve().parents[1] / "deploy" / "hpc-agent" / "biogenius_hpc_agent.py"
SPEC = importlib.util.spec_from_file_location("biogenius_hpc_agent", MODULE)
assert SPEC and SPEC.loader
AGENT = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(AGENT)


def fresh_agent(**overrides: Any) -> AGENT.Agent:
    """Construct an Agent with a clean, minimal environment (plus overrides)."""
    os.environ.pop("BIOGENIUS_SHARED_ARTIFACT_ROOT", None)
    os.environ.pop("BIOGENIUS_AGENT_STATE_DIR", None)
    os.environ.pop("BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES", None)
    env = {
        "BIOGENIUS_CLOUD_URL": "http://localhost:9999",
        "BIOGENIUS_AGENT_ID": "test-agent",
        "BIOGENIUS_AGENT_TOKEN": "test-token",
        "BIOGENIUS_AGENT_PIPELINES": "bulk-rnaseq-fastq-v1",
        "BIOGENIUS_SCRATCH_ROOT": tempfile.mkdtemp(prefix="bg-scratch-"),
        "BIOGENIUS_AGENT_DRY_RUN": "0",
    }
    env.update({key: str(value) for key, value in overrides.items()})
    os.environ.update(env)
    return AGENT.Agent()


class HpcAgentTest(unittest.TestCase):
    def test_parse_job_id(self) -> None:
        self.assertEqual(AGENT.parse_yhbatch_job_id("Submitted batch job 123"), "123")
        self.assertEqual(AGENT.parse_yhbatch_job_id("", "JOBID: 456"), "456")
        self.assertIsNone(AGENT.parse_yhbatch_job_id("no id"))

    def test_map_scheduler_status(self) -> None:
        self.assertEqual(AGENT.map_yh_status("PD"), "queued")
        self.assertEqual(AGENT.map_yh_status("R"), "running")
        self.assertEqual(AGENT.map_yh_status("CD"), "completed")
        self.assertEqual(AGENT.map_yh_status("CA"), "cancelled")

    def test_hpc_uri_and_allowlist(self) -> None:
        self.assertEqual(AGENT.parse_hpc_path("hpc:///data/a/sample_R1.fastq.gz: input"), "/data/a/sample_R1.fastq.gz")
        self.assertIsNone(AGENT.parse_hpc_path("https://example.invalid/file"))
        with self.assertRaises(ValueError):
            AGENT.parse_hpc_path("hpc://other-host/data/file")

    def test_parse_iso_time(self) -> None:
        self.assertEqual(
            AGENT.parse_iso_time("2026-01-02T03:04:05Z"),
            datetime(2026, 1, 2, 3, 4, 5, tzinfo=timezone.utc).timestamp(),
        )
        self.assertEqual(AGENT.parse_iso_time("1700000000"), 1700000000.0)
        self.assertIsNone(AGENT.parse_iso_time(""))
        self.assertIsNone(AGENT.parse_iso_time(None))
        self.assertIsNone(AGENT.parse_iso_time("not-a-date"))

    def test_artifacts_have_hashes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "result.txt").write_text("ok\n", encoding="utf-8")
            manifest = AGENT.artifact_manifest(root)
            self.assertEqual(manifest[0]["path"], "result.txt")
            self.assertEqual(len(manifest[0]["sha256"]), 64)

    def test_upload_artifacts_payload(self) -> None:
        """upload_artifacts should send a manifest + verified base64 direct files."""
        os.environ["BIOGENIUS_CLOUD_URL"] = "http://localhost:9999"
        os.environ["BIOGENIUS_AGENT_ID"] = "test-agent"
        os.environ["BIOGENIUS_AGENT_TOKEN"] = "test-token"
        os.environ["BIOGENIUS_AGENT_PIPELINES"] = "bulk-rnaseq-fastq-v1"
        os.environ["BIOGENIUS_SCRATCH_ROOT"] = tempfile.mkdtemp()
        a = AGENT.Agent()
        captured: dict[str, Any] = {}
        a.request = (
            lambda method, path, payload: captured.update({"method": method, "path": path, "payload": payload})
            or {"jobId": "job_test", "written": ["result.tsv"], "referenced": [], "failed": []}
        )
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            (out / "result.tsv").write_bytes(b"gene\tvalue\nA\t1\n")
            a.upload_artifacts("job_test", "lease_123", out)
        self.assertEqual(captured["method"], "POST")
        self.assertEqual(captured["path"], "/api/agents/jobs/job_test/upload")
        payload = captured["payload"]
        self.assertEqual(payload["agentId"], "test-agent")
        self.assertEqual(payload["leaseToken"], "lease_123")
        self.assertEqual(len(payload["files"]), 1)
        self.assertEqual(payload["manifest"][0]["path"], "result.tsv")
        file = payload["files"][0]
        self.assertEqual(file["path"], "result.tsv")
        raw = "gene\tvalue\nA\t1\n".encode("utf-8")
        self.assertEqual(file["contentBase64"], base64.b64encode(raw).decode("ascii"))
        self.assertEqual(file["sha256"], hashlib.sha256(raw).hexdigest())

    def test_callback_carries_dry_run_markers(self) -> None:
        for dry, mode in (("0", "live"), ("1", "dry_run")):
            a = fresh_agent(BIOGENIUS_AGENT_DRY_RUN=dry)
            captured: dict[str, Any] = {}
            a.request = lambda method, path, payload: captured.update({"payload": payload}) or {}
            a.callback("job_test", "lease_1", "running", external_id="yh-1", elapsed_sec=2)
            self.assertEqual(captured["payload"]["dryRun"], dry == "1")
            self.assertEqual(captured["payload"]["executionMode"], mode)

    def test_heavy_stage1_scripts_use_run_task(self) -> None:
        a = fresh_agent(BIOGENIUS_AGENT_PIPELINES="scrna-seq-v1,proteomics-v1")
        script = a.script_map["scrna-seq-v1"]
        self.assertTrue(str(script).endswith("pipelines/tianhe/run_task.sh"), str(script))
        for pipeline in (
            "proteomics-v1",
            "multiomics-grn-v1",
            "cell-comm-v1",
            "flow-cyto-v1",
            "trajectory-v1",
            "bulk-bridge-v1",
            "chipseq-v1",
            "atac-bulk-v1",
            "mirna-seq-v1",
            "methylation-v1",
            "sc-annotation-v1",
            "perturb-seq-v1",
            "spatial-deconv-v1",
            "cancer-cnv-v1",
            "enhancer-gene-v1",
            "chromatin-state-v1",
            "wgs-v1",
            "wes-v1",
        ):
            self.assertEqual(a.script_map[pipeline], script)
        self.assertTrue(str(a.script_map["bulk-rnaseq-fastq-v1"]).endswith("submit_rna_seq.yhbatch.sh"))
        self.assertIn("scrna-seq-v1", a.pipelines)

    def test_resume_decision(self) -> None:
        a = fresh_agent()
        external, _ = a._decide_external({"externalId": "yh-5", "resume": True}, "yh-5")
        self.assertEqual(external, "yh-5")
        external, _ = a._decide_external({"externalId": "agent-job_1", "resume": False}, "yh-9")
        self.assertEqual(external, "yh-9")
        external, _ = a._decide_external({"externalId": "agent-job_1", "resume": False}, "")
        self.assertEqual(external, "")

    def test_effective_started_at_uses_claim_payload(self) -> None:
        a = fresh_agent()
        baseline = a._effective_started_at(
            "job_test",
            {"startedAt": "2026-01-02T03:04:05Z"},
            {"startedAt": 1700000000.0},
        )
        self.assertEqual(
            baseline,
            datetime(2026, 1, 2, 3, 4, 5, tzinfo=timezone.utc).timestamp(),
        )
        self.assertIsNone(a._effective_started_at("job_test", {"startedAt": ""}, {}))

    def test_large_artifact_requires_shared_storage(self) -> None:
        a = fresh_agent(BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES=65536)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            big = out / "big.bam"
            big.write_bytes(b"x" * 70000)
            with self.assertRaisesRegex(RuntimeError, "BIOGENIUS_SHARED_ARTIFACT_ROOT"):
                a._publish_reference("job_test", "big.bam", big)

    def test_upload_artifacts_publishes_large_as_reference(self) -> None:
        shared = tempfile.mkdtemp(prefix="bg-shared-")
        a = fresh_agent(
            BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES=65536,
            BIOGENIUS_SHARED_ARTIFACT_ROOT=shared,
        )
        captured: dict[str, Any] = {}
        fake = {"jobId": "job_test", "written": [], "referenced": ["big.bam"], "failed": []}
        a.request = lambda method, path, payload: captured.update({"payload": payload}) or fake
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            (out / "big.bam").write_bytes(b"x" * 70000)
            result = a.upload_artifacts("job_test", "lease_1", out)
        payload = captured["payload"]
        self.assertEqual(payload["manifest"][0]["path"], "big.bam")
        self.assertEqual(payload["files"], [])
        self.assertEqual(payload["references"][0]["path"], "big.bam")
        self.assertEqual(payload["references"][0]["ref"], "share://test-agent/job_test/big.bam")
        # Regression: the manifest itself must carry the ref — the control
        # plane's completeness gate resolves referenced paths via entry.ref.
        self.assertEqual(payload["manifest"][0]["ref"], "share://test-agent/job_test/big.bam")
        self.assertTrue((Path(shared) / "test-agent" / "job_test" / "big.bam").is_file())
        self.assertEqual(result["manifest"][0]["ref"], "share://test-agent/job_test/big.bam")
        self.assertEqual(result["referenced"], ["big.bam"])

    def test_upload_accepts_object_shaped_referenced_echo(self) -> None:
        """The control plane echoes referenced as rich objects; paths must still match."""
        a = fresh_agent(
            BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES=65536,
            BIOGENIUS_SHARED_ARTIFACT_ROOT=tempfile.mkdtemp(prefix="bg-shared-"),
        )
        # Rich-object echo, as produced by the control plane upload route.
        fake = {
            "jobId": "job_test",
            "written": ["result.tsv"],
            "referenced": [
                {
                    "path": "big.bam",
                    "sizeBytes": 70000,
                    "sha256": "0" * 64,
                    "ref": "share://test-agent/job_test/big.bam",
                }
            ],
            "failed": [],
        }
        a.request = lambda method, path, payload: fake
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            (out / "result.tsv").write_text("gene\tvalue\n", encoding="utf-8")
            (out / "big.bam").write_bytes(b"x" * 70000)
            result = a.upload_artifacts("job_test", "lease_1", out)
        self.assertEqual(result["referenced"], ["big.bam"])

    def test_upload_artifacts_raises_on_partial_delivery(self) -> None:
        a = fresh_agent()
        # Cloud rejects one extra file it never accepted; any failed entry means
        # the job may not be reported completed.
        fake = {
            "jobId": "job_test",
            "written": ["result.tsv"],
            "referenced": [],
            "failed": [{"path": "extra.txt", "reason": "sha256 mismatch"}],
        }
        a.request = lambda method, path, payload: fake
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            (out / "result.tsv").write_text("gene\tvalue\n", encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError, "artifact upload failed"):
                a.upload_artifacts("job_test", "lease_1", out)

    def test_upload_artifacts_raises_on_missing_manifest_entry(self) -> None:
        a = fresh_agent()
        fake = {"jobId": "job_test", "written": ["kept.tsv"], "referenced": [], "failed": []}
        a.request = lambda method, path, payload: fake
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            (out / "kept.tsv").write_text("kept\n", encoding="utf-8")
            (out / "lost.tsv").write_text("lost\n", encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError, "artifact delivery incomplete"):
                a.upload_artifacts("job_test", "lease_1", out)

    def test_upload_artifacts_raises_when_cloud_ignores_references(self) -> None:
        """An old control plane that ignores `references` must never look delivered."""
        shared = tempfile.mkdtemp(prefix="bg-shared-")
        a = fresh_agent(
            BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES=65536,
            BIOGENIUS_SHARED_ARTIFACT_ROOT=shared,
        )
        # Old server response: no "referenced" key at all.
        a.request = lambda method, path, payload: {"jobId": "job_test", "written": [], "failed": []}
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            (out / "big.bam").write_bytes(b"x" * 70000)
            with self.assertRaisesRegex(RuntimeError, "too old for the manifest/reference protocol"):
                a.upload_artifacts("job_test", "lease_1", out)

    def test_prepare_inputs_dereferences_copies(self) -> None:
        """Staged inputs must be real byte copies, never symlinks.

        The Tianhe Lustre compute nodes resolve job-dir symlinks as the link
        itself (reads return the ~55-byte target string), so a symlink stage-in
        hands the pipeline empty inputs even though the source is intact.
        """
        a = fresh_agent(BIOGENIUS_ALLOWED_INPUT_ROOTS=tempfile.gettempdir())
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "sample_R1.fastq.gz"
            src.write_bytes(b"real-bytes-not-a-link")
            work = Path(tempfile.mkdtemp(prefix="bg-work-"))
            try:
                # Drive-letter paths cannot round-trip through hpc:// URIs; the
                # copy behavior (not URI parsing, covered separately) is what
                # this test pins, so resolve the URI directly.
                with mock.patch.object(AGENT, "parse_hpc_path", return_value=str(src)):
                    a.prepare_inputs({"files": ["hpc:///data/sample_R1.fastq.gz"]}, work)
                staged = work / "in" / "sample_R1.fastq.gz"
                self.assertFalse(staged.is_symlink())
                self.assertEqual(staged.read_bytes(), b"real-bytes-not-a-link")
            finally:
                shutil.rmtree(work, ignore_errors=True)

    def test_scheduler_status_counts_live_yhacct_rows(self) -> None:
        """A yhacct RUNNING row must read as running, never as a missing poll.

        On the Tianhe login node yhqueue -u <account> can come back empty for a
        pending job, so yhacct is the only source that still shows the job; the
        old regex only knew terminal states and ran out the missing-poll clock
        against a healthy cluster run.
        """
        a = fresh_agent(BIOGENIUS_HPC_ACCOUNT="hnyy_lc")

        class FakeRun:
            def __init__(self, stdout: str) -> None:
                self.stdout = stdout
                self.stderr = ""
                self.returncode = 0

        def fake_run(cmd, **kwargs):
            if cmd[0].endswith("yhqueue"):
                return FakeRun("")
            return FakeRun(
                "  JobID       JobName  Partition    Account  AllocCPUS      State ExitCode\n"
                "  6048334     zs-64a6+     ft_test      trial         64    RUNNING      0:0\n"
                "  6048334.bat+      batch              trial         64    RUNNING      0:0"
            )

        with mock.patch.object(AGENT.subprocess, "run", side_effect=fake_run):
            status, raw = a.scheduler_status("yh-6048334")
        self.assertEqual(status, "running")
        self.assertIn("RUNNING", raw)
        self.assertEqual(a.missing_polls, 0)

    def test_state_resume_bridges_crash_window(self) -> None:
        """Local state lets a restart resume the submitted job, not re-submit."""
        a = fresh_agent()
        saved = a.save_state("job_crashy", externalId="yh-42")
        self.assertEqual(saved["externalId"], "yh-42")
        rel = a.load_state("job_crashy")
        external, _ = a._decide_external({"externalId": "agent-job_crashy", "resume": False}, rel["externalId"])
        self.assertEqual(external, "yh-42")
        a.drop_state("job_crashy")
        self.assertEqual(a.load_state("job_crashy"), {})

    def test_cancellation_dedupe_is_persisted(self) -> None:
        a = fresh_agent()
        a.record_cancelled("yh-77")
        a.record_cancelled("yh-77")
        self.assertEqual(a.load_cancelled(), {"yh-77"})


if __name__ == "__main__":
    unittest.main()
