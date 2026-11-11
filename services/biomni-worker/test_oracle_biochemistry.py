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

if __name__ == "__main__":
    oracle.main(CASES, "BiochemistryOracleTests")
