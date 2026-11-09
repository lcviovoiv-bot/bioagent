"""B2-2/B2-3 A-batch oracle: synthetic_biology (2 mirrors).

* ``optimize_codons_for_heterologous_expression`` - real codon-usage comparison
* ``create_biochemical_network_sbml_model`` - libsbml is absent from the oracle
  image, so both sides must fail closed with the same ModuleNotFoundError text.

Run inside the pinned worker image (biopython/pandas):

    python -B services/biomni-worker/test_oracle_synthetic_biology.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import oracle_support as oracle  # noqa: E402

CASES = [
    {
        "id": "synthetic-biology-codon-optimization",
        "module": "synthetic_biology",
        "function": "optimize_codons_for_heterologous_expression",
        "kwargs": {
            "target_sequence": "ATGGCTGCTGCTGCTGCTTAA",
            "host_codon_usage": {
                "ATG": 1.0,
                "GCT": 0.3,
                "GCC": 0.4,
                "GCG": 0.2,
                "GCA": 0.1,
                "TAA": 1.0,
            },
        },
        "note": "codon-usage table analysis of a short ORF",
    },
    {
        "id": "synthetic-biology-sbml-fail-closed",
        "module": "synthetic_biology",
        "function": "create_biochemical_network_sbml_model",
        "kwargs": {
            "reaction_network": [{"id": "R1", "reactants": {"A": 1}, "products": {"B": 1}}],
            "kinetic_parameters": {"k1": 0.1},
        },
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "libsbml absent: both call paths must raise the same ModuleNotFoundError text",
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "SyntheticBiologyOracleTests")
