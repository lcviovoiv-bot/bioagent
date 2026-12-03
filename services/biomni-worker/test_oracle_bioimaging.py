"""Domain oracle suite: bioimaging (all 10 tools covered).

Verifies deterministic fail-closed import behavior of `upstream/biomni/biomni/tool/bioimaging.py`
when heavy imaging/DL packages (`matplotlib`, `SimpleITK`, `nibabel`, `torch`, `nnunet`)
are absent in the minimal oracle runtime.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

WORKER_DIR = Path(__file__).resolve().parent
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

import record_oracle_receipts as ror  # noqa: E402

_BIOIMAGING_TOOLS = (
    "batch_register_images",
    "calculate_similarity_metrics",
    "create_segmentation_visualization",
    "prepare_input_for_nnunet",
    "preprocess_image",
    "quick_affine_registration",
    "quick_deformable_registration",
    "quick_rigid_registration",
    "segment_with_nn_unet",
    "split_modalities",
)

UPSTREAM_CASES = [
    {
        "id": f"bioimaging-{fn.replace('_', '-')}-fail-closed",
        "module": "bioimaging",
        "function": fn,
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "matplotlib",
        "kwargs": {},
    }
    for fn in _BIOIMAGING_TOOLS
]


class BioimagingDomainOracleTests(unittest.TestCase):
    def test_all_upstream_cases(self) -> None:
        for case in UPSTREAM_CASES:
            with self.subTest(case=case["id"]):
                outcome = ror.run_upstream_case(case)
                self.assertEqual(outcome["status"], "pass", outcome["detail"])


if __name__ == "__main__":
    unittest.main()
