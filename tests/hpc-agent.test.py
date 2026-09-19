"""Pure local tests for the outbound HPC agent."""

from __future__ import annotations

import importlib.util
import tempfile
import unittest
from pathlib import Path

MODULE = Path(__file__).resolve().parents[1] / "deploy" / "hpc-agent" / "biogenius_hpc_agent.py"
SPEC = importlib.util.spec_from_file_location("biogenius_hpc_agent", MODULE)
assert SPEC and SPEC.loader
AGENT = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(AGENT)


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

    def test_artifacts_have_hashes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "result.txt").write_text("ok\n", encoding="utf-8")
            manifest = AGENT.artifact_manifest(root)
            self.assertEqual(manifest[0]["path"], "result.txt")
            self.assertEqual(len(manifest[0]["sha256"]), 64)


if __name__ == "__main__":
    unittest.main()
