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

if __name__ == "__main__":
    oracle.main(CASES, "BioengineeringOracleTests")
