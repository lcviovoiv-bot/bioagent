"""Domain oracle suite: lab_automation (offline PyLabRobot liquid-handling documentation).

Verifies `get_pylabrobot_documentation_liquid` offline mirror and upstream
fallback behavior with sockets disabled.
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


def _run_pylabrobot_liquid(_tmpdir: Path) -> None:
    mirror_text = offline.get_pylabrobot_documentation_liquid()
    assert isinstance(mirror_text, str) and "hamilton_96_tiprack_1000uL_filter" in mirror_text, mirror_text[:200]


MOCKED_CASES = [
    {
        "id": "lab-automation-pylabrobot-liquid-docs-offline",
        "module": "lab_automation",
        "function": "get_pylabrobot_documentation_liquid",
        "run_fn": _run_pylabrobot_liquid,
    },
]


class LabAutomationDomainOracleTests(unittest.TestCase):
    def test_all_cases(self) -> None:
        for case in MOCKED_CASES:
            with self.subTest(case=case["id"]):
                outcome = ror.run_mocked_case(case)
                self.assertEqual(outcome["status"], "pass", outcome["detail"])


if __name__ == "__main__":
    unittest.main()
