"""Domain oracle suite: genetics (6 A-batch tools covered).

Verifies deterministic fail-closed import behavior of `upstream/biomni/biomni/tool/genetics.py`
when `torch` is absent in the minimal oracle runtime, plus offline mirror parity
for `liftover_coordinates`.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

WORKER_DIR = Path(__file__).resolve().parent
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

import offline_tools as offline  # noqa: E402
import record_oracle_receipts as ror  # noqa: E402

_GENETICS_A_BATCH_TOOLS = (
    "liftover_coordinates",
    "analyze_cas9_mutation_outcomes",
    "analyze_crispr_genome_editing",
    "fit_genomic_prediction_model",
    "perform_pcr_and_gel_electrophoresis",
    "simulate_demographic_history",
)

UPSTREAM_CASES = [
    {
        "id": f"genetics-{fn.replace('_', '-')}-torch-fail-closed",
        "module": "genetics",
        "function": fn,
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "torch",
        "kwargs": {},
    }
    for fn in _GENETICS_A_BATCH_TOOLS
]


class GeneticsDomainOracleTests(unittest.TestCase):
    def test_all_upstream_cases(self) -> None:
        for case in UPSTREAM_CASES:
            with self.subTest(case=case["id"]):
                outcome = ror.run_upstream_case(case)
                self.assertEqual(outcome["status"], "pass", outcome["detail"])

    def test_offline_liftover_fails_closed(self) -> None:
        with self.assertRaises(ModuleNotFoundError):
            offline.liftover_coordinates("chr1", 100000, "hg19", "hg38", "/missing")


if __name__ == "__main__":
    unittest.main()
