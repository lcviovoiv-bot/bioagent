"""Domain oracle suite: systems_biology (6/7 tools covered).

Executes real deterministic ODE / equilibrium / structural biology computations
against `upstream/biomni/biomni/tool/systems_biology.py` with sockets disabled,
plus honest fail-closed dependency checks for COBRApy metabolic tools.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

WORKER_DIR = Path(__file__).resolve().parent
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

import record_oracle_receipts as ror  # noqa: E402

_MINIMAL_PDB_A = """\
ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00 20.00           C
ATOM      2  CA  GLY A   2       3.800   0.000   0.000  1.00 20.00           C
ATOM      3  CA  VAL A   3       7.600   0.500   0.000  1.00 20.00           C
ATOM      4  CA  LEU A   4      11.400   0.000   0.200  1.00 20.00           C
END
"""

_MINIMAL_PDB_B = """\
ATOM      1  CA  ALA A   1       0.100   0.050   0.000  1.00 20.00           C
ATOM      2  CA  GLY A   2       3.850   0.100   0.050  1.00 20.00           C
ATOM      3  CA  VAL A   3       7.550   0.600   0.100  1.00 20.00           C
ATOM      4  CA  LEU A   4      11.450   0.050   0.250  1.00 20.00           C
END
"""


def _make_pdb_kwargs(tmpdir: Path) -> dict:
    p1 = tmpdir / "struct_a.pdb"
    p2 = tmpdir / "struct_b.pdb"
    p1.write_text(_MINIMAL_PDB_A, encoding="utf-8")
    p2.write_text(_MINIMAL_PDB_B, encoding="utf-8")
    return {
        "pdb_file1": str(p1),
        "pdb_file2": str(p2),
        "chain_id1": "A",
        "chain_id2": "A",
        "output_prefix": str(tmpdir / "cmp"),
    }


def _assert_dimerization(value, _tmpdir: Path) -> None:
    assert isinstance(value, str) and len(value) > 50, "expected research log string"
    assert "A-B" in value or "dimer" in value.lower(), f"unexpected dimerization log: {value[:200]}"


def _assert_signaling(value, _tmpdir: Path) -> None:
    assert isinstance(value, str) and len(value) > 50, "expected research log string"
    assert "ERK" in value or "simulation" in value.lower(), f"unexpected signaling log: {value[:200]}"


def _assert_ras(value, _tmpdir: Path) -> None:
    assert isinstance(value, str) and len(value) > 50, "expected research log string"
    assert "angiotensin" in value.lower() or "renin" in value.lower(), f"unexpected RAS log: {value[:200]}"


def _assert_structure_cmp(value, _tmpdir: Path) -> None:
    assert isinstance(value, str) and "RMSD" in value, f"expected RMSD in comparison log: {value[:200]}"


UPSTREAM_CASES = [
    {
        "id": "systems-biology-protein-dimerization",
        "module": "systems_biology",
        "function": "model_protein_dimerization_network",
        "parity": "exact",
        "kwargs": {
            "monomer_concentrations": {"A": 10.0, "B": 10.0},
            "dimerization_affinities": {"A-B": 0.5},
            "network_topology": [("A", "B")],
        },
        "freeze_time": "2026-11-09 12:00:00",
        "assert_fn": _assert_dimerization,
    },
    {
        "id": "systems-biology-protein-signaling-network",
        "module": "systems_biology",
        "function": "simulate_protein_signaling_network",
        "parity": "exact",
        "kwargs": {
            "network_structure": {
                "MEK": [("RAF", 1)],
                "ERK": [("MEK", 1)],
            },
            "reaction_params": {
                ("RAF", "MEK"): {"W": 0.8, "n": 2.0, "EC50": 0.5},
                ("MEK", "ERK"): {"W": 0.9, "n": 2.0, "EC50": 0.5},
            },
            "species_params": {
                "RAF": {"tau": 1.0, "y0": 0.8, "ymax": 1.0},
                "MEK": {"tau": 2.0, "y0": 0.1, "ymax": 1.0},
                "ERK": {"tau": 3.0, "y0": 0.05, "ymax": 1.0},
            },
            "simulation_time": 10,
            "time_points": 25,
        },
        "assert_fn": _assert_signaling,
    },
    {
        "id": "systems-biology-ras-dynamics",
        "module": "systems_biology",
        "function": "simulate_renin_angiotensin_system_dynamics",
        "parity": "exact",
        "kwargs": {
            "initial_concentrations": {
                "renin": 1.0,
                "angiotensinogen": 10.0,
                "angiotensin_I": 0.5,
                "angiotensin_II": 0.2,
                "ACE2_angiotensin_II": 0.1,
                "angiotensin_1_7": 0.05,
            },
            "rate_constants": {
                "k_ren": 0.1,
                "k_agt": 0.2,
                "k_ace": 0.3,
                "k_ace2": 0.15,
                "k_at1r": 0.05,
                "k_mas": 0.05,
            },
            "feedback_params": {
                "fb_ang_II": 0.1,
                "fb_ace2": 0.05,
            },
            "simulation_time": 12,
            "time_points": 25,
        },
        "assert_fn": _assert_ras,
    },
    {
        "id": "systems-biology-compare-protein-structures",
        "module": "systems_biology",
        "function": "compare_protein_structures",
        "parity": "exact",
        "kwargs_factory": _make_pdb_kwargs,
        "assert_fn": _assert_structure_cmp,
    },
    {
        "id": "systems-biology-fba-cobra-fail-closed",
        "module": "systems_biology",
        "function": "perform_flux_balance_analysis",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "cobra",
        "kwargs": {"model_file": "missing.xml"},
    },
    {
        "id": "systems-biology-metabolic-perturbation-cobra-fail-closed",
        "module": "systems_biology",
        "function": "simulate_metabolic_network_perturbation",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "cobra",
        "kwargs": {
            "model_file": "missing.xml",
            "initial_concentrations": {"glc": 1.0},
            "perturbation_params": {"knockout": []},
        },
    },
]


class SystemsBiologyDomainOracleTests(unittest.TestCase):
    def test_all_upstream_cases(self) -> None:
        for case in UPSTREAM_CASES:
            with self.subTest(case=case["id"]):
                outcome = ror.run_upstream_case(case)
                self.assertEqual(outcome["status"], "pass", outcome["detail"])


if __name__ == "__main__":
    unittest.main()
