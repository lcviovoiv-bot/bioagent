"""A-batch oracle case list (single source of truth for record + test).

Every case names the upstream module/function (matching `tool-batches-20261109.json`),
the exact input arguments, and how to make the call deterministic. Only A-batch tools
(no network / no data-lake / no GPU / no external binary) may be added here.

`determinism` keys consumed by record_a_batch_oracles.py and test_a_batch_oracle.py:
  frozen_datetime : str  -> datetime.now() is frozen to this ISO-ish value
  random_seed     : int  -> stdlib random is seeded
  chdir_tmp       : bool -> run with cwd set to a fresh temp directory
"""

from __future__ import annotations

CASES = [
    {
        "id": "glyco-n-sequence-default",
        "tool": "glycoengineering.find_n_glycosylation_motifs",
        "module": "glycoengineering",
        "function": "find_n_glycosylation_motifs",
        "kwargs": {"sequence": "MANLTSNSTTNPSTV"},
        "determinism": {},
        "mirror": True,
        "note": "non-overlapping sequon scan with an N-P-S blocked site",
    },
    {
        "id": "glyco-n-sequence-overlap",
        "tool": "glycoengineering.find_n_glycosylation_motifs",
        "module": "glycoengineering",
        "function": "find_n_glycosylation_motifs",
        "kwargs": {"sequence": "NNSNNSNNST", "allow_overlap": True},
        "determinism": {},
        "mirror": True,
        "note": "allow_overlap=True path",
    },
    {
        "id": "glyco-o-hotspots-default",
        "tool": "glycoengineering.predict_o_glycosylation_hotspots",
        "module": "glycoengineering",
        "function": "predict_o_glycosylation_hotspots",
        "kwargs": {"sequence": "MSTPSTSTASPPSTT"},
        "determinism": {},
        "mirror": True,
        "note": "default window=7 / threshold=0.4; proline-next sites skipped",
    },
    {
        "id": "glyco-o-hotspots-custom-window",
        "tool": "glycoengineering.predict_o_glycosylation_hotspots",
        "module": "glycoengineering",
        "function": "predict_o_glycosylation_hotspots",
        "kwargs": {"sequence": "MSTPSTSTASPPSTT", "window": 5, "min_st_fraction": 0.5},
        "determinism": {},
        "mirror": True,
        "note": "explicit window/threshold path (window<3 or even resets to 7 upstream)",
    },
    {
        "id": "glyco-resource-list",
        "tool": "glycoengineering.list_glycoengineering_resources",
        "module": "glycoengineering",
        "function": "list_glycoengineering_resources",
        "kwargs": {},
        "determinism": {},
        "mirror": True,
        "note": "static curated text, including upstream curly quotes",
    },
    {
        "id": "molecular-biology-pcr-success",
        "tool": "molecular_biology.pcr_simple",
        "module": "molecular_biology",
        "function": "pcr_simple",
        "kwargs": {
            "sequence": "TTACGTACGTACGTACGTACGTACGTGGG",
            "forward_primer": "ACGTACGT",
            "reverse_primer": "ACGTACGT",
        },
        "determinism": {},
        "mirror": True,
        "note": "linear template with several primer hits (upstream Biopython pairwise align path)",
    },
    {
        "id": "molecular-biology-align-one-mismatch",
        "tool": "molecular_biology.align_sequences",
        "module": "molecular_biology",
        "function": "align_sequences",
        "kwargs": {
            "long_seq": "GCGCACGTACGTACGTACGTGCGC",
            "short_seqs": ["ACGTACGT", "TTTTTTTT"],
        },
        "determinism": {},
        "mirror": True,
        "note": "forward + reverse-complement alignment with one tolerated mismatch",
    },
    {
        "id": "molecular-biology-digest-ecori-linear",
        "tool": "molecular_biology.digest_sequence",
        "module": "molecular_biology",
        "function": "digest_sequence",
        "kwargs": {"dna_sequence": "AAGAATTCGGAATTCAAG", "enzyme_names": ["EcoRI"]},
        "determinism": {},
        "mirror": True,
        "note": "two EcoRI sites on a linear template; cut coordinates are Biopython 1.88 behaviour",
    },
    {
        "id": "bioengineering-crispr-cas9",
        "tool": "bioengineering.perform_crispr_cas9_genome_editing",
        "module": "bioengineering",
        "function": "perform_crispr_cas9_genome_editing",
        "kwargs": {
            "guide_rna_sequences": ["GAGTCCGAGCAGAAGAAGAA"],
            "target_genomic_loci": "ACGTGAGTCCGAGCAGAAGAAGAATTTGCTAGCTAGCTAGGCTA",
            "cell_tissue_type": "HEK293",
        },
        "determinism": {"frozen_datetime": "2026-11-09 12:00:00", "random_seed": 20261109, "chdir_tmp": True},
        "mirror": True,
        "note": "datetime + random.randint frozen/seeded; writes crispr_results/ into a temp cwd",
    },
]
