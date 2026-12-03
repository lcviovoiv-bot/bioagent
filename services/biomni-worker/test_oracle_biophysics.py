"""Domain oracle suite: biophysics.

Verifies deterministic fail-closed dependency behavior (`cv2`) for biophysics
A-batch tools with sockets disabled.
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
        "id": "biophysics-cell-morphology-cv2-fail-closed",
        "module": "biophysics",
        "function": "analyze_cell_morphology_and_cytoskeleton",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "cv2",
        "kwargs": {"image_path": "cells.tif"},
    },
    {
        "id": "biophysics-tissue-deformation-cv2-fail-closed",
        "module": "biophysics",
        "function": "analyze_tissue_deformation_flow",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "cv2",
        "kwargs": {"image_sequence": ["frame0.tif", "frame1.tif"]},
    },
]


class BiophysicsDomainOracleTests(unittest.TestCase):
    def test_all_upstream_cases(self) -> None:
        for case in UPSTREAM_CASES:
            with self.subTest(case=case["id"]):
                outcome = ror.run_upstream_case(case)
                self.assertEqual(outcome["status"], "pass", outcome["detail"])


if __name__ == "__main__":
    unittest.main()
