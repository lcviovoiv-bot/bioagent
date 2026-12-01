"""B2-2/B2-3 A-batch oracle: biochemistry (2 of 4 mirrors).

`analyze_circular_dichroism_spectra` embeds a timestamp and writes plot/txt files,
so the oracle freezes the clock and runs in a temporary cwd.
`analyze_itc_binding_thermodynamics` and `analyze_protein_conservation` are NOT
included yet: the mirror fits/prints a different document than upstream
(`docs/biomni-tools/WORKER-IMAGE-20261110.md` §8 known divergences lists them as
pending mirror fixes, not validated).

Run inside the pinned worker image (numpy/pandas/scipy):

    python -B services/biomni-worker/test_oracle_biochemistry.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np  # noqa: E402  (pinned in the worker-tools image)

import oracle_support as oracle  # noqa: E402

WAVELENGTHS = list(range(200, 252, 2))
CD_SIGNAL = [-18000 + i * 600 for i in range(26)]

CASES = [
    {
        "id": "biochemistry-cd-spectra-protein",
        "module": "biochemistry",
        "function": "analyze_circular_dichroism_spectra",
        "kwargs": {
            "sample_name": "Znf706",
            "sample_type": "protein",
            "wavelength_data": np.array(WAVELENGTHS),
            "cd_signal_data": np.array(CD_SIGNAL),
        },
        "freeze_datetime": "2026-11-09 12:00:00",
        "note": "protein CD spectrum classification; frozen clock, temporary cwd",
    },
    {
        "id": "biochemistry-rna-secondary-structure-features",
        "module": "biochemistry",
        "function": "analyze_rna_secondary_structure_features",
        "kwargs": {"dot_bracket_structure": "(((...)))", "sequence": "GGGAAACCC"},
        "note": "numeric features of a dot-bracket structure (stdlib path)",
    },
]

UPSTREAM_CASES = [
    {
        "id": "biochemistry-enzyme-kinetics-assay",
        "module": "biochemistry",
        "function": "analyze_enzyme_kinetics_assay",
        "parity": "exact",
        "kwargs": {
            "enzyme_name": "Hexokinase",
            "substrate_concentrations": [1.0, 2.5, 5.0, 10.0, 25.0, 50.0, 100.0],
            "enzyme_concentration": 10.0,
            "time_points": [0, 5, 10, 15, 20],
        },
        "seed_numpy": 20261109,
        "assert_fn": lambda val, _d: (
            isinstance(val, str) and "Hexokinase" in val and "Km" in val
        ) or (_ for _ in ()).throw(AssertionError(f"unexpected enzyme kinetics output: {str(val)[:200]}")),
    },
    {
        "id": "biochemistry-itc-binding-thermodynamics",
        "module": "biochemistry",
        "function": "analyze_itc_binding_thermodynamics",
        "parity": "exact",
        "kwargs": {
            "itc_data": np.array(
                [
                    [1, 2.0, -12.0],
                    [2, 2.0, -11.5],
                    [3, 2.0, -10.2],
                    [4, 2.0, -8.4],
                    [5, 2.0, -6.1],
                    [6, 2.0, -3.8],
                    [7, 2.0, -2.0],
                    [8, 2.0, -0.9],
                    [9, 2.0, -0.4],
                    [10, 2.0, -0.2],
                ],
                dtype=float,
            ),
            "temperature": 298.15,
            "protein_concentration": 5e-5,
            "ligand_concentration": 5e-4,
        },
        "freeze_datetime": "2026-11-09 12:00:00",
        "assert_fn": lambda val, _d: (
            isinstance(val, str) and "ITC" in val
        ) or (_ for _ in ()).throw(AssertionError(f"unexpected ITC output: {str(val)[:200]}")),
    },
    {
        "id": "biochemistry-protease-kinetics-matplotlib-fail-closed",
        "module": "biochemistry",
        "function": "analyze_protease_kinetics",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "matplotlib",
        "kwargs": {
            "time_points": [0, 5, 10],
            "fluorescence_data": [[0, 10, 20]],
            "substrate_concentrations": [10.0],
            "enzyme_concentration": 1.0,
        },
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "BiochemistryOracleTests")
