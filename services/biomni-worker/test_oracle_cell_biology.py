"""Domain oracle suite: cell_biology (completes 5/5 coverage with dependency fail-closed).

- `perform_facs_cell_sorting`: real deterministic CSV gating execution (validated!)
- `analyze_flow_cytometry_immunophenotyping`: honest fail-closed `FlowCytometryTools` check.
Complements the 3 cell_biology tools in `test_oracle_dependency_fail_closed.py`.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

WORKER_DIR = Path(__file__).resolve().parent
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

import record_oracle_receipts as ror  # noqa: E402


def _make_facs_kwargs(tmpdir: Path) -> dict:
    csv_path = tmpdir / "suspension.csv"
    csv_path.write_text(
        "FSC-A,SSC-A,GFP\n"
        "1000,500,50.0\n"
        "1200,600,250.0\n"
        "1100,550,420.0\n"
        "1300,620,900.0\n"
        "1150,580,1500.0\n",
        encoding="utf-8",
    )
    return {
        "cell_suspension_data": str(csv_path),
        "fluorescence_parameter": "GFP",
        "threshold_min": 200.0,
        "threshold_max": 1000.0,
        "output_file": str(tmpdir / "sorted_cells.csv"),
    }


def _assert_facs(value, tmpdir: Path) -> None:
    assert isinstance(value, str) and "FACS" in value, f"unexpected FACS log: {value[:200]}"
    assert "3 cells remaining" in value, f"expected 3 gated cells in log: {value}"
    out_csv = tmpdir / "sorted_cells.csv"
    assert out_csv.is_file(), "expected sorted_cells.csv to be written"
    lines = out_csv.read_text(encoding="utf-8").strip().splitlines()
    assert len(lines) == 4, f"expected header + 3 sorted rows, got {len(lines)}"


UPSTREAM_CASES = [
    {
        "id": "cell-biology-facs-sorting-csv-gating",
        "module": "cell_biology",
        "function": "perform_facs_cell_sorting",
        "parity": "exact",
        "kwargs_factory": _make_facs_kwargs,
        "assert_fn": _assert_facs,
    },
    {
        "id": "cell-biology-flow-immunophenotyping-fail-closed",
        "module": "cell_biology",
        "function": "analyze_flow_cytometry_immunophenotyping",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "FlowCytometryTools",
        "kwargs": {
            "fcs_file_path": "sample.fcs",
            "gating_strategy": {"lymphocytes": {}},
        },
    },
]


class CellBiologyDomainOracleTests(unittest.TestCase):
    def test_all_upstream_cases(self) -> None:
        for case in UPSTREAM_CASES:
            with self.subTest(case=case["id"]):
                outcome = ror.run_upstream_case(case)
                self.assertEqual(outcome["status"], "pass", outcome["detail"])


if __name__ == "__main__":
    unittest.main()
