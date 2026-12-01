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


def _make_barcode_kwargs(tmpdir: Path) -> dict:
    fasta = tmpdir / "barcodes.fasta"
    reads = []
    for i in range(8):
        reads.append(f">r_a_{i}\nACGTACGTAAAAAAAAAATGCA\n")
    for i in range(6):
        reads.append(f">r_b_{i}\nACGTACGTCCCCCCCCCCATGC\n")
    fasta.write_text("".join(reads), encoding="utf-8")
    return {
        "input_file": str(fasta),
        "flanking_seq_5prime": "ACGTACGT",
        "flanking_seq_3prime": "TGCA",
        "min_count": 3,
        "output_dir": str(tmpdir / "bc_out"),
    }


def _make_circuit_kwargs(_tmpdir: Path) -> dict:
    import numpy as np

    return {
        "circuit_topology": np.array([[0.0, -1.0], [1.0, 0.0]]),
        "kinetic_params": {
            "basal_rates": [0.1, 0.1],
            "degradation_rates": [0.2, 0.2],
            "hill_coefficients": [2.0, 2.0],
            "threshold_constants": [0.5, 0.5],
        },
        "growth_params": {
            "max_growth_rate": 0.5,
            "growth_inhibition": 0.1,
            "gene_growth_weights": [0.1, 0.1],
        },
        "simulation_time": 10,
        "time_points": 25,
    }


UPSTREAM_CASES = [
    {
        "id": "synthetic-biology-barcode-sequencing",
        "module": "synthetic_biology",
        "function": "analyze_barcode_sequencing_data",
        "parity": "exact",
        "kwargs_factory": _make_barcode_kwargs,
        "assert_fn": lambda val, _d: (
            isinstance(val, str) and "barcode" in val.lower()
        ) or (_ for _ in ()).throw(AssertionError(f"unexpected barcode log: {str(val)[:200]}")),
    },
    {
        "id": "synthetic-biology-gene-circuit-growth-feedback",
        "module": "synthetic_biology",
        "function": "simulate_gene_circuit_with_growth_feedback",
        "parity": "exact",
        "kwargs_factory": _make_circuit_kwargs,
        "freeze_datetime": "2026-11-09 12:00:00",
        "assert_fn": lambda val, _d: (
            isinstance(val, str) and ("circuit" in val.lower() or "growth" in val.lower())
        ) or (_ for _ in ()).throw(AssertionError(f"unexpected circuit log: {str(val)[:200]}")),
    },
    {
        "id": "synthetic-biology-growth-rate-matplotlib-fail-closed",
        "module": "synthetic_biology",
        "function": "analyze_bacterial_growth_rate",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "matplotlib",
        "kwargs": {"time_points": [0, 1, 2], "od_measurements": [0.05, 0.2, 0.5]},
    },
    {
        "id": "synthetic-biology-bifurcation-matplotlib-fail-closed",
        "module": "synthetic_biology",
        "function": "analyze_bifurcation_diagram",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "matplotlib",
        "kwargs": {"time_series_data": [[0.1, 0.2]], "parameter_values": [1.0]},
    },
    {
        "id": "synthetic-biology-therapeutic-genome-reportlab-fail-closed",
        "module": "synthetic_biology",
        "function": "engineer_bacterial_genome_for_therapeutic_delivery",
        "parity": "raises",
        "expected_exception_type": "MissingPythonDependencyError",
        "expected_error_contains": "ReportLab",
        "kwargs": {"bacterial_genome_file": "ecoli.gb", "genetic_parts": []},
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "SyntheticBiologyOracleTests")
