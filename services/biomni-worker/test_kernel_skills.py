"""Tests for per-turn skill-package staging (kernel_skills).

Run like the other worker python tests (stdlib only, no upstream runtime needed):

    py -B -S services/biomni-worker/test_kernel_skills.py

``materialize`` writes ``<workDir>/skills/<skillId>/<relative path>``. These
tests pin the four properties the chat flow depends on:

* files land byte-for-byte as the package JSON carries them;
* a second turn does not rewrite what the first one staged (idempotent);
* a hostile package key (``../../evil.txt``, ``/etc/passwd``) never escapes
  ``<workDir>/skills/<skillId>/`` and is reported as an error instead;
* a missing package and a missing skill id degrade to ``missing``/``error``
  entries instead of raising;
* nothing is written under ``<workDir>/biomni_data/data_lake``, because
  ``prepare_conversation_workdir`` prunes that directory every turn.
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

WORKER_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(WORKER_DIR))

import kernel_skills

SKILL_ID = "test-skill"

BASIC_WORKFLOW = (
    'suppressPackageStartupMessages(library(DESeq2))\n'
    'counts <- read.csv("biomni_data/data_lake/counts.csv")\n'
    'cat("ready\\n")\n'
)
USAGE_GUIDE = "# Usage\n\nSource scripts/basic_workflow.R first.\n"
# Multi-byte characters prove byte length and character length differ.
UNICODE_NOTE = "# 差异表达分析\n# naïve — 直接运行\n"


def write_package(root: Path, files: dict, skill_id: str = SKILL_ID) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    package = root / f"{skill_id}.json"
    package.write_text(
        json.dumps({"_meta": {"skill": skill_id, "files": len(files)}, "files": files}, ensure_ascii=False),
        encoding="utf-8",
    )
    return package


def dict_entries(files: dict) -> dict:
    """The shipped package shape: ``{path: {"chars": n, "text": ...}}``."""
    return {path: {"chars": len(text), "text": text} for path, text in files.items()}


class StagingTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.packages = self.root / "skill-files"
        self.work = self.root / "conversations" / "conv-1"

    def tearDown(self):
        self._tmp.cleanup()

    def test_stages_package_files_byte_for_byte(self):
        files = {
            "scripts/basic_workflow.R": BASIC_WORKFLOW,
            "references/usage-guide.md": USAGE_GUIDE,
            "references/unicode.md": UNICODE_NOTE,
        }
        write_package(self.packages, dict_entries(files))

        state = kernel_skills.materialize(self.work, [SKILL_ID], self.packages)

        self.assertEqual(state["schema"], "bioagent.kernel-skills/v1")
        self.assertEqual(state["root"], str(self.packages))
        entry = state["skills"][SKILL_ID]
        self.assertEqual(entry["error"], None)
        self.assertEqual(entry["missing"], [])
        self.assertEqual(sorted(entry["staged"]), sorted(files))
        self.assertEqual(entry["skipped"], [])
        for relative, text in files.items():
            written = (self.work / "skills" / SKILL_ID / relative).read_bytes()
            self.assertEqual(written, text.encode("utf-8"), relative)
        self.assertTrue((self.work / "skills" / SKILL_ID / "scripts" / "basic_workflow.R").is_file())

    def test_materialize_stages_default_skill_from_the_repo_packages(self):
        # No root/skills argument: the module resolves public/skill-files and
        # the default DESeq2 package, which is what a stock deploy runs.
        state = kernel_skills.materialize(self.work)
        entry = state["skills"]["bulk-rnaseq-counts-to-de-deseq2"]
        self.assertEqual(entry["error"], None)
        self.assertEqual(entry["missing"], [])
        self.assertIn("scripts/basic_workflow.R", entry["staged"])
        self.assertTrue(
            (self.work / "skills" / "bulk-rnaseq-counts-to-de-deseq2" / "scripts" / "basic_workflow.R").is_file()
        )

    def test_second_run_skips_what_the_first_staged(self):
        files = {"scripts/basic_workflow.R": BASIC_WORKFLOW, "references/usage-guide.md": USAGE_GUIDE}
        write_package(self.packages, dict_entries(files))

        first = kernel_skills.materialize(self.work, [SKILL_ID], self.packages)["skills"][SKILL_ID]
        second = kernel_skills.materialize(self.work, [SKILL_ID], self.packages)["skills"][SKILL_ID]

        self.assertEqual(sorted(first["staged"]), sorted(files))
        self.assertEqual(second["staged"], [])
        self.assertEqual(second["error"], None)
        self.assertEqual(sorted(second["skipped"]), sorted(first["staged"]))

    def test_rewrites_a_file_whose_size_changed(self):
        write_package(self.packages, dict_entries({"scripts/basic_workflow.R": BASIC_WORKFLOW}))
        target = self.work / "skills" / SKILL_ID / "scripts" / "basic_workflow.R"
        target.parent.mkdir(parents=True)
        target.write_bytes(b"stale")

        entry = kernel_skills.materialize(self.work, [SKILL_ID], self.packages)["skills"][SKILL_ID]

        self.assertEqual(entry["staged"], ["scripts/basic_workflow.R"])
        self.assertEqual(target.read_bytes(), BASIC_WORKFLOW.encode("utf-8"))

    def test_accepts_plain_string_values(self):
        write_package(self.packages, {"scripts/plain.R": BASIC_WORKFLOW})

        entry = kernel_skills.materialize(self.work, [SKILL_ID], self.packages)["skills"][SKILL_ID]

        self.assertEqual(entry["staged"], ["scripts/plain.R"])
        self.assertEqual(
            (self.work / "skills" / SKILL_ID / "scripts" / "plain.R").read_bytes(),
            BASIC_WORKFLOW.encode("utf-8"),
        )

    def test_rejects_traversal_and_absolute_keys(self):
        files = {
            "../../evil.txt": "escaped\n",
            "/etc/passwd": "root:x:0:0\n",
            "scripts/../../evil2.txt": "escaped\n",
            "scripts/basic_workflow.R": BASIC_WORKFLOW,
        }
        write_package(self.packages, dict_entries(files))

        entry = kernel_skills.materialize(self.work, [SKILL_ID], self.packages)["skills"][SKILL_ID]

        self.assertIsNotNone(entry["error"])
        self.assertIn("scripts/basic_workflow.R", entry["staged"])
        self.assertEqual(
            [name for name in entry["staged"] if "evil" in name or "passwd" in name], []
        )
        self.assertFalse((self.work / "evil.txt").exists())
        self.assertFalse((self.root / "evil.txt").exists())
        self.assertFalse((self.work / "skills" / "evil.txt").exists())
        self.assertFalse((self.work / "skills" / SKILL_ID / "scripts" / "evil2.txt").exists())
        self.assertFalse((self.root / "conversations" / "evil.txt").exists())
        # /etc/passwd itself is untouched: the run only writes under self.root.
        self.assertFalse((self.work / "etc" / "passwd").exists())

    def test_does_not_follow_a_symlink_out_of_the_skill_dir(self):
        outside = self.root / "outside"
        outside.mkdir()
        write_package(self.packages, dict_entries({"link/evil.txt": "escaped\n"}))
        dest = self.work / "skills" / SKILL_ID
        dest.mkdir(parents=True)
        try:
            (dest / "link").symlink_to(outside, target_is_directory=True)
        except (OSError, NotImplementedError):
            self.skipTest("symlinks are not available on this platform")

        entry = kernel_skills.materialize(self.work, [SKILL_ID], self.packages)["skills"][SKILL_ID]

        self.assertIsNotNone(entry["error"])
        self.assertFalse((outside / "evil.txt").exists())

    def test_missing_package_is_reported_not_raised(self):
        entry = kernel_skills.materialize(self.work, [SKILL_ID], self.packages)["skills"][SKILL_ID]

        self.assertEqual(entry["error"], None)
        self.assertEqual(entry["staged"], [])
        self.assertEqual(entry["missing"], [str(self.packages / f"{SKILL_ID}.json")])

    def test_missing_skill_does_not_stop_the_other_skills(self):
        write_package(self.packages, dict_entries({"scripts/basic_workflow.R": BASIC_WORKFLOW}))

        state = kernel_skills.materialize(self.work, ["absent-skill", SKILL_ID], self.packages)

        self.assertTrue(state["skills"]["absent-skill"]["missing"])
        self.assertEqual(state["skills"][SKILL_ID]["staged"], ["scripts/basic_workflow.R"])

    def test_invalid_package_json_is_reported_not_raised(self):
        self.packages.mkdir(parents=True)
        (self.packages / f"{SKILL_ID}.json").write_text("{not json", encoding="utf-8")

        entry = kernel_skills.materialize(self.work, [SKILL_ID], self.packages)["skills"][SKILL_ID]

        self.assertEqual(entry["error"], "skill_package_json_invalid")
        self.assertFalse((self.work / "skills" / SKILL_ID).exists())

    def test_invalid_skill_id_never_reaches_the_filesystem(self):
        state = kernel_skills.materialize(self.work, ["../escape", "/abs"], self.packages)

        for entry in state["skills"].values():
            self.assertEqual(entry["error"], "skill_id_invalid")
        self.assertFalse((self.root / "conversations" / "escape").exists())

    def test_leaves_the_data_lake_alone(self):
        write_package(self.packages, dict_entries({"scripts/basic_workflow.R": BASIC_WORKFLOW}))

        kernel_skills.materialize(self.work, [SKILL_ID], self.packages)

        self.assertTrue((self.work / "skills" / SKILL_ID).is_dir())
        self.assertFalse((self.work / "biomni_data").exists())
        self.assertFalse((self.work / "biomni_data" / "data_lake").exists())


class ConfigurationTest(unittest.TestCase):
    def test_enabled_skills_defaults_to_the_deseq2_package(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop(kernel_skills.SKILLS_ENV, None)
            self.assertEqual(kernel_skills.enabled_skills(), ["bulk-rnaseq-counts-to-de-deseq2"])

    def test_enabled_skills_parses_csv_from_the_environment(self):
        with mock.patch.dict(os.environ, {kernel_skills.SKILLS_ENV: " a , ,b,a "}, clear=False):
            self.assertEqual(kernel_skills.enabled_skills(), ["a", "b"])
            self.assertEqual(kernel_skills.enabled_skills(" c , d "), ["c", "d"])

    def test_empty_spec_falls_back_to_the_default(self):
        self.assertEqual(kernel_skills.enabled_skills(""), ["bulk-rnaseq-counts-to-de-deseq2"])

    def test_root_env_overrides_the_repo_default(self):
        with mock.patch.dict(
            os.environ, {kernel_skills.ROOT_ENV: "/srv/skill-files"}, clear=False
        ):
            self.assertEqual(kernel_skills.skill_files_root(), Path("/srv/skill-files"))
        self.assertEqual(kernel_skills.skill_files_root("/tmp/other"), Path("/tmp/other"))
        self.assertEqual(
            kernel_skills.skill_files_root(),
            WORKER_DIR.parents[1] / "public" / "skill-files",
        )


if __name__ == "__main__":
    unittest.main()
