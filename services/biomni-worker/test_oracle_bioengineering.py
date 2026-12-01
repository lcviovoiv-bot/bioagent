"""B2-2 A-batch oracle: bioengineering (1 mirrored tool).

``perform_crispr_cas9_genome_editing`` embeds ``datetime.now()`` and draws
``random.randint`` values, so the oracle freezes the clock and seeds the RNG
(and runs in a temporary cwd because the tool writes ``crispr_results/``).

Run inside the pinned worker image (stdlib only):

    python -B services/biomni-worker/test_oracle_bioengineering.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import oracle_support as oracle  # noqa: E402

CASES = [
    {
        "id": "bioengineering-crispr-cas9-hek293",
        "module": "bioengineering",
        "function": "perform_crispr_cas9_genome_editing",
        "kwargs": {
            "guide_rna_sequences": ["GAGTCCGAGCAGAAGAAGAA"],
            "target_genomic_loci": "ACGTGAGTCCGAGCAGAAGAAGAATTTGCTAGCTAGCTAGGCTA",
            "cell_tissue_type": "HEK293",
        },
        "freeze_datetime": "2026-11-09 12:00:00",
        "seed_random": 20261109,
        "note": "frozen clock + seeded RNG; tool writes into a temporary cwd",
    },
    {
        "id": "bioengineering-crispr-cas9-multiple-guides",
        "module": "bioengineering",
        "function": "perform_crispr_cas9_genome_editing",
        "kwargs": {
            "guide_rna_sequences": ["GAGTCCGAGCAGAAGAAGAA", "GGCACTGCGGCTGGAGGTGG"],
            "target_genomic_loci": "ACGTGAGTCCGAGCAGAAGAAGAATTTGCTAGCTAGCTAGGCTA",
            "cell_tissue_type": "HeLa",
        },
        "freeze_datetime": "2026-11-09 12:00:00",
        "seed_random": 20261109,
        "note": "two-guide path, different cell type",
    },
]

UPSTREAM_CASES = [
    {
        "id": "bioengineering-whole-cell-ode-model",
        "module": "bioengineering",
        "function": "simulate_whole_cell_ode_model",
        "parity": "exact",
        "kwargs": {
            "initial_conditions": {"mRNA": 1.0, "protein": 0.5, "metabolite": 2.0},
            "parameters": {
                "k_txn": 0.5,
                "k_deg_m": 0.1,
                "k_tln": 0.4,
                "k_deg_p": 0.05,
                "k_met": 0.2,
                "k_deg_met": 0.1,
            },
            "time_span": (0, 10),
            "time_points": 25,
        },
        "freeze_datetime": "2026-11-09 12:00:00",
        "assert_fn": lambda val, _d: (
            isinstance(val, str) and ("ODE" in val or "Simulation" in val)
        ) or (_ for _ in ()).throw(AssertionError(f"unexpected ODE log: {str(val)[:200]}")),
    },
    {
        "id": "bioengineering-calcium-imaging-skimage-fail-closed",
        "module": "bioengineering",
        "function": "analyze_calcium_imaging_data",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "skimage",
        "kwargs": {"image_stack_path": "stack.tif"},
    },
    {
        "id": "bioengineering-cell-migration-matplotlib-fail-closed",
        "module": "bioengineering",
        "function": "analyze_cell_migration_metrics",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "matplotlib",
        "kwargs": {"image_sequence_path": "frames.tif"},
    },
    {
        "id": "bioengineering-drug-release-matplotlib-fail-closed",
        "module": "bioengineering",
        "function": "analyze_in_vitro_drug_release_kinetics",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "matplotlib",
        "kwargs": {"time_points": [0, 1, 2], "concentration_data": [0.0, 0.5, 0.8]},
    },
    {
        "id": "bioengineering-myofiber-skimage-fail-closed",
        "module": "bioengineering",
        "function": "analyze_myofiber_morphology",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "skimage",
        "kwargs": {"image_path": "muscle.tif"},
    },
    {
        "id": "bioengineering-neural-trajectories-matplotlib-fail-closed",
        "module": "bioengineering",
        "function": "decode_behavior_from_neural_trajectories",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "matplotlib",
        "kwargs": {"neural_data": [[0.1, 0.2]], "behavioral_data": [[1.0]]},
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "BioengineeringOracleTests")
