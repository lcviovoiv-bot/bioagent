"""B2-2 A-batch oracle: molecular_biology (14 mirrored tools).

Same input is sent to the pinned upstream function
(`upstream/biomni/biomni/tool/molecular_biology.py`, loaded by file path) and to
the BioAgent call path (`services/biomni-worker/offline_tools.py`). Outputs must
match; floats are compared with relative error 1e-9.

Run inside the pinned worker image (needs biopython, i.e. Biopython 1.85):

    python -B services/biomni-worker/test_oracle_molecular_biology.py

Documented normalisations (see oracle_support.py):
* ORF records: upstream returns a namedtuple, the mirror returns a plain dict -
  that is the mirror's only declared shape change; values must be identical.
* ``find_restriction_enzymes``: the mirror uses a curated subset (34 enzymes) of
  the Biopython catalogue, so the case asserts subset parity (every site the
  mirror reports must exist upstream with the same coordinates).
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import oracle_support as oracle  # noqa: E402

CASES = [
    {
        "id": "molecular-biology-align-one-mismatch",
        "module": "molecular_biology",
        "function": "align_sequences",
        "kwargs": {
            "long_seq": "GCGCACGTACGTACGTACGTGCGC",
            "short_seqs": ["ACGTACGT", "TTTTTTTT"],
        },
        "note": "forward + reverse-complement primer alignment tolerating one mismatch",
    },
    {
        "id": "molecular-biology-orf-forward",
        "module": "molecular_biology",
        "function": "annotate_open_reading_frames",
        "kwargs": {"sequence": "ATGAAACCCGGGTTTAAATAGATGCCCTAA", "min_length": 9},
        "note": "two forward ORFs; upstream namedtuple is normalised to the mirror dict",
    },
    {
        "id": "molecular-biology-orf-reverse",
        "module": "molecular_biology",
        "function": "annotate_open_reading_frames",
        "kwargs": {
            "sequence": "ATGAAACCCGGGTTTAAATAGATGCCCTAAGCATCGATCGATCGTAGCTAGCTAGCTAGCTA",
            "min_length": 12,
            "search_reverse": True,
        },
        "note": "reverse-strand ORF search path",
    },
    {
        "id": "molecular-biology-golden-gate-oligos",
        "module": "molecular_biology",
        "function": "design_golden_gate_oligos",
        "kwargs": {
            "backbone_sequence": "A" * 40 + "GGTCTC" + "A" * 40,
            "insert_sequence": "C" * 30,
            "enzyme_name": "BsaI",
        },
        "note": "BsaI overhang design on a circular backbone",
    },
    {
        "id": "molecular-biology-design-primer",
        "module": "molecular_biology",
        "function": "design_primer",
        "kwargs": {
            "sequence": "ATGCGTACGTTAGCTAGCTAGGCTAACGTTAGCTAGCTAGCATCGATCGTAGCTAGCTAGCTAGCTAGCTA",
            "start_pos": 0,
        },
        "note": "default 20 nt primer window with GC/Tm filters",
    },
    {
        "id": "molecular-biology-verification-primers",
        "module": "molecular_biology",
        "function": "design_verification_primers",
        "kwargs": {"plasmid_sequence": "ATGC" * 200, "target_region": (100, 500)},
        "note": "Sanger verification primer walk across an 800 nt target region",
    },
    {
        "id": "molecular-biology-digest-ecori-linear",
        "module": "molecular_biology",
        "function": "digest_sequence",
        "kwargs": {
            "dna_sequence": "AAGAATTCGGAATTCAAG",
            "enzyme_names": ["EcoRI"],
            "is_circular": False,
        },
        "note": "two EcoRI sites on a linear template (Biopython 1.85 cut coordinates)",
    },
    {
        "id": "molecular-biology-digest-double-enzyme-circular",
        "module": "molecular_biology",
        "function": "digest_sequence",
        "kwargs": {
            "dna_sequence": "AAGAATTCGGAATTCAAGAAGCTTGGAAGCTT",
            "enzyme_names": ["EcoRI", "HindIII"],
            "is_circular": True,
        },
        "note": "two enzymes on a circular template; wraps the final fragment",
    },
    {
        "id": "molecular-biology-find-restriction-sites",
        "module": "molecular_biology",
        "function": "find_restriction_sites",
        "kwargs": {
            "dna_sequence": "AAGAATTCGGAATTCAAG",
            "enzymes": ["EcoRI"],
            "is_circular": True,
        },
        "note": "explicit enzyme list, circular topology",
    },
    {
        "id": "molecular-biology-find-restriction-enzymes-subset",
        "module": "molecular_biology",
        "function": "find_restriction_enzymes",
        "kwargs": {"sequence": "AAGAATTCGGAATTCAAG"},
        "parity": "subset",
        "subset_paths": ["root.enzyme_sites"],
        "note": "mirror catalogue is a documented curated subset; shared sites must match",
    },
    {
        "id": "molecular-biology-find-sequence-mutations",
        "module": "molecular_biology",
        "function": "find_sequence_mutations",
        "kwargs": {"query_sequence": "ATGCGTACGT", "reference_sequence": "ATGCGTTCGT"},
        "note": "single substitution at position 7, 1-based query coordinates",
    },
    {
        "id": "molecular-biology-transformation-protocol",
        "module": "molecular_biology",
        "function": "get_bacterial_transformation_protocol",
        "kwargs": {"antibiotic": "kanamycin"},
        "note": "static protocol text with the selected antibiotic substituted",
    },
    {
        "id": "molecular-biology-oligo-annealing-protocol",
        "module": "molecular_biology",
        "function": "get_oligo_annealing_protocol",
        "kwargs": {},
        "note": "static oligo annealing protocol text",
    },
    {
        "id": "molecular-biology-golden-gate-protocol",
        "module": "molecular_biology",
        "function": "get_golden_gate_assembly_protocol",
        "kwargs": {
            "num_inserts": 1,
            "enzyme_name": "BsaI",
            "vector_length": 5000,
            "vector_amount_ng": 75.0,
            "insert_lengths": [500],
        },
        "note": "customised protocol for one 500 nt insert into a 5 kb vector",
    },
    {
        "id": "molecular-biology-golden-gate-protocol-invalid-enzyme",
        "module": "molecular_biology",
        "function": "get_golden_gate_assembly_protocol",
        "kwargs": {"num_inserts": 1, "enzyme_name": "NotAnEnzyme", "vector_length": 5000, "insert_lengths": [500]},
        "parity": "raises",
        "expected_exception_type": "ValueError",
        "note": "unsupported enzyme must fail closed with the upstream ValueError text",
    },
    {
        "id": "molecular-biology-golden-gate-assembly",
        "module": "molecular_biology",
        "function": "golden_gate_assembly",
        "kwargs": {
            "backbone_sequence": "A" * 40 + "GGTCTC" + "A" * 40,
            "enzyme_name": "BsaI",
            "fragments": [{"sequence": "C" * 30}],
        },
        "note": "one-fragment BsaI assembly prediction",
    },
    {
        "id": "molecular-biology-pcr-simple",
        "module": "molecular_biology",
        "function": "pcr_simple",
        "kwargs": {
            "sequence": "TTACGTACGTACGTACGTACGTACGTGGG",
            "forward_primer": "ACGTACGT",
            "reverse_primer": "ACGTACGT",
        },
        "note": "linear template with several primer hits (Biopython pairwise align path)",
    },
    {
        "id": "molecular-biology-pcr-circular",
        "module": "molecular_biology",
        "function": "pcr_simple",
        "kwargs": {
            "sequence": "TTACGTACGTACGTACGTACGTACGTGGG",
            "forward_primer": "ACGTACGT",
            "reverse_primer": "ACGTACGT",
            "circular": True,
        },
        "note": "circular plasmid path",
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "MolecularBiologyOracleTests")
