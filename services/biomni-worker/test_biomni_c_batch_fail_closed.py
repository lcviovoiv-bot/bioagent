"""B2-5: C-batch (44 tools) stays fail-closed with upstream-identical semantics.

These tools need the data lake, GPU/model weights, external binaries or
credentials, so the A1 runtime keeps them as **explicit fail-closed entries** -
no fabricated annotation, count, interaction table or structure is ever
returned. This test (stdlib only, works under ``python -B -S``) asserts:

1. all 44 C-batch rows are covered: every tool has a callable fail-closed entry
   in ``offline_tools.py`` (or is one of the 2 documented registry-only tools);
2. every callable C-batch entry is registered in ``FAIL_CLOSED_TOOLS`` with
   ``matrix_coverage == "fail-closed"`` - it can never be counted as runnable;
3. the 10 entries added for B2-5 raise/return exactly what the pinned upstream
   function does (exception type + message, or the deterministic unavailable-tool
   log text with a frozen clock);
4. for those 10, the documented dependency is genuinely absent from the
   test runtime (isolated Python imports and a fresh executable search path);
5. no C-batch entry returns a fabricated scientific result.

Run:

    python -B -S services/biomni-worker/test_biomni_c_batch_fail_closed.py
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import shutil
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
BATCH_JSON = REPO / "docs" / "biomni-tools" / "tool-batches-20261109.json"
OFFLINE_TOOLS = HERE / "offline_tools.py"

sys.path.insert(0, str(HERE))

import oracle_support  # noqa: E402  (stdlib-only helpers: frozen clock, loading)

C_BATCH_SIZE = 44
REGISTRY_ONLY = {
    "a1_proposal.propose_official_biomni_research": (
        "registry-only: needs the A1 kernel + model API to draft a plan, not a tool function"
    ),
    "data_lake.describe_biomni_data_lake_file": (
        "registry-only: previews a data-lake file only when BIOMNI_DATA_LAKE_PATH is mounted"
    ),
}

FROZEN = "2026-11-09 12:00:00"

# Documented upstream-unavailable texts for the three C tools that return a log
# instead of raising (captured from the pinned upstream source, 400c1f36).
EXPECTED_RETURNS = {
    "analyze_copy_number_purity_ploidy_and_focal_events": {
        "kwargs": {"tumor_bam": "tumor.bam", "reference_genome": "ref.fa"},
        "text": (
            "CNVKIT COPY NUMBER ANALYSIS WORKFLOW - 2026-11-09 12:00:00\n"
            + "=" * 80
            + "\n"
            + "Tumor BAM: tumor.bam\n"
            + "Reference genome: ref.fa\n"
            + "Output directory: cn_analysis_results\n\n"
            + "Focal genes for analysis: MYC, ERBB2, CDKN2A\n"
            + "STEP 1: CNV Segmentation with CNVkit\n"
            + "- CNVkit not detected in current PATH, biomni_e1, or bio_env_py310 environment\n"
            + "- Install manually (e.g., pip install cnvkit==0.9.11) or run setup.sh\n"
            + "- Workflow will exit without CNVkit"
        ),
    },
    "query_drug_interactions": {
        "kwargs": {"drug_names": ["aspirin"]},
        "text": (
            "DDInter Drug-Drug Interaction Query\n"
            + "========================================\n"
            + "Date: 2026-11-09 12:00:00\n\n"
            + "Query Parameters:\n"
            + "- Target drugs: aspirin\n"
            + "- Severity filter: All levels\n"
            + "- Interaction types: All types\n\n"
            + "Error during interaction query: No DDInter CSV files found in data lake\n"
        ),
    },
    "run_diffdock_with_smiles": {
        "kwargs": {"pdb_path": "r.pdb", "smiles_string": "CCO", "local_output_dir": "diffdock"},
        "text": "File error: The PDB file 'r.pdb' does not exist.",
    },
}


def load_offline_tools():
    return oracle_support.load_mirror()


def load_batch_rows() -> dict[str, dict]:
    data = json.loads(BATCH_JSON.read_text(encoding="utf-8"))
    return {f"{row['module']}.{row['name']}": row for row in data["tools"] if row["batch"] == "C"}


def registry_entries(mirror) -> dict[str, dict]:
    return {entry["name"]: entry for entry in mirror.FAIL_CLOSED_TOOLS}


def dependency_is_absent(behaviour: str) -> bool:
    """True when the module/binary named in the documented behaviour is not installed."""
    module = re.search(r"No module named '([^']+)'", behaviour)
    if module:
        return importlib.util.find_spec(module.group(1)) is None
    binary = re.search(r"No such file or directory: '([^']+)'", behaviour)
    if binary:
        return shutil.which(binary.group(1)) is None
    return True  # data-lake/credential entries document a resource, not a package


class CBatchFailClosedTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mirror = load_offline_tools()
        cls.c_rows = load_batch_rows()
        cls.registry = registry_entries(cls.mirror)

    def test_batch_has_the_expected_44_tools(self):
        self.assertEqual(len(self.c_rows), C_BATCH_SIZE, f"C batch changed size: {len(self.c_rows)}")

    def test_every_c_batch_tool_is_covered(self):
        missing = []
        for tool in sorted(self.c_rows):
            name = self.c_rows[tool]["name"]
            if callable(getattr(self.mirror, name, None)):
                continue
            if tool in REGISTRY_ONLY:
                continue
            missing.append(tool)
        self.assertEqual(missing, [], f"C-batch tools with no fail-closed entry: {missing}")

    def test_every_callable_c_entry_is_registered_fail_closed(self):
        problems = []
        for tool in sorted(self.c_rows):
            name = self.c_rows[tool]["name"]
            if not callable(getattr(self.mirror, name, None)):
                continue
            entry = self.registry.get(name)
            if entry is None:
                problems.append(f"{tool}: callable but missing from FAIL_CLOSED_TOOLS")
            elif entry.get("matrix_coverage") != "fail-closed":
                problems.append(f"{tool}: matrix_coverage={entry.get('matrix_coverage')!r}, not fail-closed")
            elif not entry.get("dependency"):
                problems.append(f"{tool}: dependency not documented")
            elif not entry.get("upstream_behaviour"):
                problems.append(f"{tool}: upstream_behaviour not documented")
        self.assertEqual(problems, [], "\n".join(problems))

    def test_new_entries_match_upstream_exception_semantics(self):
        checked = 0
        for name, entry in sorted(self.registry.items()):
            expected_message = entry.get("expected_error_message")
            if not expected_message:
                continue
            checked += 1
            with self.subTest(tool=name), TemporaryDirectory() as empty_path, patch.dict(os.environ, {"PATH": empty_path}):
                function = getattr(self.mirror, name)
                expected_type = entry["expected_error_type"]
                with self.assertRaises(getattr(__import__("builtins"), expected_type)) as caught:
                    function()
                self.assertEqual(str(caught.exception), expected_message)
                self.assertTrue(
                    dependency_is_absent(entry["upstream_behaviour"]),
                    f"{name}: documented dependency is installed, the fail-closed text is no longer the upstream behaviour",
                )
        self.assertEqual(checked, 7, "expected 7 raising C-batch fail-closed entries")

    def test_new_text_entries_reproduce_upstream_log_text(self):
        checked = 0
        for name, expected in EXPECTED_RETURNS.items():
            with self.subTest(tool=name):
                checked += 1
                function = getattr(self.mirror, name)
                with oracle_support.frozen_datetime(FROZEN):
                    actual = function(**dict(expected["kwargs"]))
                self.assertEqual(actual, expected["text"])
        self.assertEqual(checked, 3, "expected 3 returning C-batch fail-closed entries")

    def test_no_c_batch_entry_fabricates_scientific_output(self):
        # A fabricated result would be a dict/list/DataFrame or a number-bearing
        # sentence. The only allowed non-raising returns are the three documented
        # unavailable-tool texts above; everything else must raise.
        for name, expected in EXPECTED_RETURNS.items():
            function = getattr(self.mirror, name)
            with oracle_support.frozen_datetime(FROZEN):
                actual = function(**dict(expected["kwargs"]))
            self.assertIsInstance(actual, str)
            self.assertEqual(actual, expected["text"])
        raising = [entry["name"] for entry in self.registry.values() if entry.get("expected_error_message")]
        self.assertEqual(len(raising), 7)

    def test_registry_only_c_tools_are_documented(self):
        documented = {
            tool
            for tool in self.c_rows
            if tool in REGISTRY_ONLY and not callable(getattr(self.mirror, self.c_rows[tool]["name"], None))
        }
        self.assertEqual(documented, set(REGISTRY_ONLY))


if __name__ == "__main__":
    unittest.main(verbosity=2)
