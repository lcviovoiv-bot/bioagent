"""Domain oracle suite: cancer_biology.

Verifies deterministic fail-closed dependency behavior for cancer biology
A-batch tools (`FlowCytometryTools`, `scikit-learn`) with sockets disabled.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

WORKER_DIR = Path(__file__).resolve().parent
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

import record_oracle_receipts as ror  # noqa: E402

UPSTREAM_CASES = [
    {
        "id": "cancer-biology-senescence-apoptosis-fail-closed",
        "module": "cancer_biology",
        "function": "analyze_cell_senescence_and_apoptosis",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "FlowCytometryTools",
        "kwargs": {"fcs_file_path": "sample.fcs"},
    },
    {
        "id": "cancer-biology-nmf-sklearn-fail-closed",
        "module": "cancer_biology",
        "function": "perform_gene_expression_nmf_analysis",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "sklearn",
        "kwargs": {"expression_data_path": "expr.csv"},
    },
]


class CancerBiologyDomainOracleTests(unittest.TestCase):
    def test_all_upstream_cases(self) -> None:
        for case in UPSTREAM_CASES:
            with self.subTest(case=case["id"]):
                outcome = ror.run_upstream_case(case)
                self.assertEqual(outcome["status"], "pass", outcome["detail"])


if __name__ == "__main__":
    unittest.main()
