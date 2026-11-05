"""Known-input / known-output tests for the offline Biomni tool mirror.

These tests are standard-library only: no Biopython, no numpy, no network and
no data lake. Expected values were produced by running the pinned upstream
functions in upstream/biomni (runtime 0.0.8) under Biopython 1.88, then checked
against this module's output; see the module docstring for the parity scope.

Run from the repository root:
    py -3 -m unittest discover -s services/biomni-worker -p "test_offline_tools.py"
"""

from __future__ import annotations

import ast
import importlib.util
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("offline_tools", HERE / "offline_tools.py")
assert SPEC and SPEC.loader
offline = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = offline
SPEC.loader.exec_module(offline)

ORF_EXPLANATION = (
    "Output fields:\n"
    "- summary_stats: Statistical overview of found ORFs\n"
    "  * total_orfs: Total number of ORFs found\n"
    "  * forward_orfs: Number of ORFs on forward strand\n"
    "  * reverse_orfs: Number of ORFs on reverse strand\n"
    "  * avg_length: Average length of all ORFs in base pairs\n"
    "- orfs: List of all found ORFs, where each ORF contains:\n"
    "  * sequence: Nucleotide sequence of the ORF\n"
    "  * aa_sequence: Translated amino acid sequence\n"
    "  * start: Start position in original sequence (0-based)\n"
    "  * end: End position in original sequence\n"
    "  * strand: '+' for forward strand, '-' for reverse complement\n"
    "  * frame: Reading frame (1,2,3 for forward; -1,-2,-3 for reverse)"
)


class RegistryTests(unittest.TestCase):
    def test_surface_lists_thirteen_upstream_functions(self):
        names = {entry["name"] for entry in offline.OFFLINE_TOOLS}
        self.assertEqual(
            names,
            {
                "annotate_open_reading_frames",
                "align_sequences",
                "pcr_simple",
                "digest_sequence",
                "find_restriction_sites",
                "find_restriction_enzymes",
                "find_sequence_mutations",
                "design_primer",
                "find_n_glycosylation_motifs",
                "predict_o_glycosylation_hotspots",
                "get_oligo_annealing_protocol",
                "get_golden_gate_assembly_protocol",
                "get_bacterial_transformation_protocol",
                "design_verification_primers",
                "design_golden_gate_oligos",
                "golden_gate_assembly",
                "analyze_rna_secondary_structure_features",
                "optimize_codons_for_heterologous_expression",
            },
        )

    def test_every_listed_function_exists_and_is_callable(self):
        for entry in offline.OFFLINE_TOOLS:
            with self.subTest(tool=entry["name"]):
                self.assertTrue(callable(getattr(offline, entry["name"])))
                self.assertTrue(entry["upstream_module"].startswith("biomni.tool."))

    def test_parity_is_scoped_not_claimed(self):
        allowed = {"mirrored", "subset"}
        for entry in offline.OFFLINE_TOOLS:
            self.assertIn(entry["parity"], allowed)
        coverage = [entry["matrix_coverage"] for entry in offline.OFFLINE_TOOLS]
        self.assertGreaterEqual(coverage.count("partial"), 8)
        self.assertEqual(offline.OFFLINE_TOOLS_SCHEMA, "bioagent.offline-tools/v1")

    def test_helpers_are_declared_separately(self):
        helper_names = {entry["name"] for entry in offline.LOCAL_HELPERS}
        self.assertEqual(
            helper_names,
            {"reverse_complement", "gc_content", "melting_temperature", "translate_dna_to_stop"},
        )


class SequenceHelperTests(unittest.TestCase):
    def test_reverse_complement(self):
        self.assertEqual(offline.reverse_complement("ATGC"), "GCAT")
        self.assertEqual(offline.reverse_complement("atgc"), "GCAT")
        self.assertEqual(offline.reverse_complement("ANGT"), "ACNT")
        self.assertEqual(offline.reverse_complement(""), "")

    def test_gc_content(self):
        self.assertEqual(offline.gc_content("ATGC"), 0.5)
        self.assertEqual(offline.gc_content("GGCC"), 1.0)
        self.assertEqual(offline.gc_content("ATAT"), 0.0)
        self.assertEqual(offline.gc_content(""), 0.0)

    def test_wallace_melting_temperature(self):
        self.assertEqual(offline.melting_temperature("ACGTACGTACGTACGTACGT"), 60.0)
        self.assertEqual(offline.melting_temperature("GCGCGCGCGC"), 40.0)

    def test_translate_to_stop(self):
        self.assertEqual(offline.translate_dna_to_stop("ATGAAACCCGGGTTTAAACATATGGCCTAG"), "MKPGFKHMA")
        self.assertEqual(offline.translate_dna_to_stop("TAA"), "")
        self.assertEqual(offline.translate_dna_to_stop("NNNATG"), "XM")


class OpenReadingFrameTests(unittest.TestCase):
    def test_forward_orf_matches_upstream(self):
        result = offline.annotate_open_reading_frames("ATGAAACCCGGGTTTAAACATATGGCCTAG", 12)
        self.assertEqual(result["explanation"], ORF_EXPLANATION)
        self.assertEqual(
            result["summary_stats"],
            {"total_orfs": 1, "forward_orfs": 1, "reverse_orfs": 0, "avg_length": 30.0},
        )
        self.assertEqual(
            result["orfs"],
            [
                {
                    "sequence": "ATGAAACCCGGGTTTAAACATATGGCCTAG",
                    "aa_sequence": "MKPGFKHMA",
                    "start": 0,
                    "end": 30,
                    "strand": "+",
                    "frame": 1,
                }
            ],
        )

    def test_reverse_strand_orf_matches_upstream(self):
        result = offline.annotate_open_reading_frames("GGGGCTATTTCATGGGG", 9, search_reverse=True)
        self.assertEqual(result["summary_stats"]["total_orfs"], 1)
        self.assertEqual(result["summary_stats"]["reverse_orfs"], 1)
        self.assertEqual(
            result["orfs"],
            [
                {
                    "sequence": "ATGAAATAG",
                    "aa_sequence": "MK",
                    "start": 4,
                    "end": 13,
                    "strand": "-",
                    "frame": -2,
                }
            ],
        )

    def test_min_length_and_empty_input(self):
        self.assertEqual(offline.annotate_open_reading_frames("ATGAAATAG", 12)["summary_stats"]["total_orfs"], 0)
        empty = offline.annotate_open_reading_frames("", 12)
        self.assertEqual(empty["summary_stats"]["total_orfs"], 0)
        self.assertEqual(empty["orfs"], [])


class AlignmentTests(unittest.TestCase):
    template = "TTTTAAAAGGGGCCCCAAAATTTT"

    def test_exact_primer_hits_both_strands(self):
        result = offline.align_sequences(self.template, "GGGGCCCC")
        self.assertEqual(
            result["sequences"],
            [
                {
                    "sequence": "GGGGCCCC",
                    "alignments": [
                        {"position": 8, "strand": "+", "mismatches": []},
                        {"position": 8, "strand": "-", "mismatches": []},
                    ],
                }
            ],
        )

    def test_one_mismatch_is_reported_two_are_not(self):
        one = offline.align_sequences(self.template, "GGGGCCCA")["sequences"][0]["alignments"]
        self.assertEqual(
            one,
            [
                {"position": 8, "strand": "+", "mismatches": [(7, "A", "C")]},
                {"position": 9, "strand": "+", "mismatches": [(3, "G", "C")]},
                {"position": 8, "strand": "-", "mismatches": [(0, "T", "G")]},
            ],
        )
        two = offline.align_sequences(self.template, "GGGGAAAA")["sequences"][0]["alignments"]
        self.assertTrue(all(len(hit["mismatches"]) <= 1 for hit in two))


class PcrTests(unittest.TestCase):
    def test_linear_product_enumeration_matches_upstream(self):
        template = "TTTTAAAAGGGGCCCCAAAATTTTGAATTCGGGGCCCCAAAATTTT"
        result = offline.pcr_simple(template, "GGGGCCCC", "GAATTC")
        self.assertTrue(result["success"])
        self.assertEqual(result["forward_binding_sites"], 4)
        self.assertEqual(result["reverse_binding_sites"], 2)
        self.assertEqual(len(result["products"]), 4)
        for product in result["products"]:
            self.assertEqual(product["size"], 22)
            self.assertEqual(product["sequence"], "GGGGCCCCAAAATTTTGAATTC")
            self.assertEqual(product["forward_position"], 8)
            self.assertEqual(product["reverse_position"], 24)
            self.assertEqual(product["forward_mismatches"], [])
            self.assertEqual(product["reverse_mismatches"], [])

    def test_missing_primer_is_reported(self):
        result = offline.pcr_simple("AAAAAA", "GGGG", "TTTT")
        self.assertFalse(result["success"])
        self.assertEqual(result["message"], "One or both primers do not align to the sequence.")
        self.assertEqual(result["products"], [])


class DigestionTests(unittest.TestCase):
    template = "AAAAGAATTCAAAAGGATCCAAAA"

    def test_linear_digest_fragments(self):
        result = offline.digest_sequence(self.template, ["EcoRI", "BamHI"], is_circular=False)
        self.assertEqual(result["digestion_info"]["cut_positions"], [6, 16])
        self.assertEqual(result["digestion_info"]["number_of_fragments"], 3)
        self.assertEqual(
            [(fragment["start"], fragment["end"], fragment["length"]) for fragment in result["fragments"]],
            [(6, 16, 10), (16, 24, 8), (0, 6, 6)],
        )

    def test_circular_digest_wraps_last_fragment(self):
        result = offline.digest_sequence(self.template, ["EcoRI", "BamHI"], is_circular=True)
        self.assertEqual(result["digestion_info"]["cut_positions"], [6, 16])
        self.assertEqual(
            [
                (fragment["start"], fragment["end"], fragment["length"], fragment["is_wrapped"])
                for fragment in result["fragments"]
            ],
            [(16, 6, 14, True), (6, 16, 10, False)],
        )

    def test_no_site_returns_full_sequence(self):
        result = offline.digest_sequence("AAAAAAAAAA", ["EcoRI"], is_circular=False)
        self.assertEqual(result["digestion_info"]["cut_positions"], [])
        self.assertEqual(result["fragments"], [{"fragment": "AAAAAAAAAA", "length": 10, "start": 0, "end": 10}])

    def test_matching_is_case_insensitive_like_biopython(self):
        lower = offline.digest_sequence("gaattcaaaa", ["EcoRI"], is_circular=False)
        upper = offline.digest_sequence("GAATTCAAAA", ["EcoRI"], is_circular=False)
        self.assertEqual(lower["digestion_info"], upper["digestion_info"])

    def test_type_iis_linear_flank_quirk_is_preserved(self):
        # Biopython 1.88 does not report BsaI on a linear template that lacks
        # the base after the 3' cut; the circular template reports cut 8.
        short_linear = offline.digest_sequence("GGTCTCAAAAA", ["BsaI"], is_circular=False)
        self.assertEqual(short_linear["digestion_info"]["cut_positions"], [])
        circular = offline.digest_sequence("GGTCTCAAAAA", ["BsaI"], is_circular=True)
        self.assertEqual(circular["digestion_info"]["cut_positions"], [8])

    def test_unknown_enzyme_is_a_clear_error(self):
        with self.assertRaises(ValueError) as caught:
            offline.digest_sequence(self.template, ["NotAnEnzyme"], is_circular=False)
        self.assertIn("not in the offline enzyme table", str(caught.exception))


class RestrictionSiteTests(unittest.TestCase):
    def test_site_metadata_matches_upstream(self):
        result = offline.find_restriction_sites(
            "AAAAGAATTCAAAAGGATCCAAAA", ["EcoRI", "BamHI", "HindIII"], is_circular=True
        )
        sites = result["restriction_sites"]
        self.assertEqual(sites["EcoRI"]["recognition_sequence"], "G^AATT_C")
        self.assertEqual(sites["EcoRI"]["cut_positions"], {
            "5_prime": 1, "3_prime": -1, "overhang": -4, "overhang_type": "sticky",
        })
        self.assertEqual(sites["EcoRI"]["sites"], [6])
        self.assertEqual(sites["BamHI"]["sites"], [16])
        self.assertEqual(sites["HindIII"], {"recognition_sequence": "A^AGCT_T", "sites": []})

    def test_blunt_enzyme_is_marked_blunt(self):
        result = offline.find_restriction_sites("CCCCCCGGGCCC", ["SmaI"], is_circular=False)
        smai = result["restriction_sites"]["SmaI"]
        self.assertEqual(smai["cut_positions"]["overhang"], 0)
        self.assertEqual(smai["cut_positions"]["overhang_type"], "blunt")


class RestrictionEnzymeScanTests(unittest.TestCase):
    def test_common_batch_reports_only_enzymes_with_sites(self):
        result = offline.find_restriction_enzymes("AAAAGAATTCAAAAGGATCCAAAA")
        self.assertEqual(result["enzyme_sites"], {"EcoRI": [6], "BamHI": [16]})
        self.assertTrue(set(result["enzyme_sites"]) <= set(offline.COMMON_ENZYMES))


class MutationTests(unittest.TestCase):
    def test_single_substitution(self):
        result = offline.find_sequence_mutations("ACGT", "AGGT")
        self.assertEqual(result["mutations"], ["G2C"])
        self.assertTrue(result["success"])

    def test_query_start_and_gaps(self):
        self.assertEqual(
            offline.find_sequence_mutations("ACGTACGT", "AGGTTCGT", 5)["mutations"],
            ["G6C", "T9A"],
        )
        self.assertEqual(offline.find_sequence_mutations("A-CG", "ATCG")["mutations"], [])

    def test_missing_input_is_not_success(self):
        result = offline.find_sequence_mutations("", "AGGT")
        self.assertFalse(result["success"])
        self.assertEqual(result["mutations"], [])


class PrimerDesignTests(unittest.TestCase):
    template = "ATGCGTACGTAGCTAGCTAGCATCGATCGTAGCTAGCTAGCATCGATCGTAGCTAGC"

    def test_best_candidate_matches_upstream(self):
        self.assertEqual(
            offline.design_primer(self.template, 0),
            {"sequence": "ATGCGTACGTAGCTAGCTAG", "position": 0, "gc": 0.5, "tm": 60.0, "score": 0.0},
        )

    def test_impossible_window_returns_none(self):
        self.assertIsNone(
            offline.design_primer(self.template, 0, primer_length=30, min_tm=10, max_tm=20)
        )

    def test_short_region_returns_none(self):
        self.assertIsNone(offline.design_primer("ACGT", 0))


class GlycosylationTests(unittest.TestCase):
    def test_n_linked_sequons(self):
        expected = (
            "# N-linked glycosylation sequon scan (N-X-[S/T], X\u2260P)\n"
            "Sequence length: 19\n"
            "Total sequons found: 2\n"
            "\n"
            "Positions (1-based):\n"
            "- 4: NST\n"
            "- 14: NQT"
        )
        self.assertEqual(offline.find_n_glycosylation_motifs("MKVNSTPEPTIDENQTSAP"), expected)

    def test_no_sequons(self):
        self.assertIn(
            "No canonical N-linked sequons detected.",
            offline.find_n_glycosylation_motifs("ANPST"),
        )

    def test_o_linked_hotspots(self):
        expected = (
            "# Heuristic O-glycosylation hotspot prediction (S/T density based)\n"
            "Sequence length: 15 | window=7 | threshold=0.4\n"
            "Total candidate sites: 9\n"
            "\n"
            "Top candidates:\n"
            "- pos 2 (S): S/T fraction=0.6 in window 1-5\n"
            "- pos 5 (S): S/T fraction=0.857 in window 2-8\n"
            "- pos 6 (T): S/T fraction=0.857 in window 3-9\n"
            "- pos 7 (S): S/T fraction=0.714 in window 4-10\n"
            "- pos 8 (S): S/T fraction=0.714 in window 5-11\n"
            "- pos 9 (S): S/T fraction=0.714 in window 6-12\n"
            "- pos 12 (T): S/T fraction=0.571 in window 9-15\n"
            "- pos 13 (T): S/T fraction=0.5 in window 10-15\n"
            "- pos 14 (T): S/T fraction=0.6 in window 11-15\n"
            "\n"
            "Note: For state-of-the-art O-glycosite prediction, use NetOGlyc 4.0 (web service)."
        )
        self.assertEqual(offline.predict_o_glycosylation_hotspots("MSTPSTSSSAPTTTQ"), expected)


class ProtocolTests(unittest.TestCase):
    def test_oligo_annealing_protocol(self):
        protocol = offline.get_oligo_annealing_protocol()
        self.assertEqual(protocol["title"], "Oligo Annealing Protocol")
        self.assertEqual(protocol["steps"][0]["total_volume"], "10 \u03bcl")
        self.assertEqual(protocol["steps"][2]["details"], "Add 1 \u03bcl of annealed oligos to 199 \u03bcl of nuclease-free water")

    def test_golden_gate_molar_arithmetic(self):
        protocol = offline.get_golden_gate_assembly_protocol(num_inserts=1, enzyme_name="BsaI", vector_length=3000)
        components = protocol["steps"][0]["components"]
        self.assertEqual(components[0]["amount"], "75.0 ng (38.462 pmol)")
        self.assertEqual(protocol["steps"][0]["total_volume"], "20 \u03bcl")

    def test_golden_gate_insert_amounts(self):
        protocol = offline.get_golden_gate_assembly_protocol(
            num_inserts=2, enzyme_name="BsmBI", vector_length=3000, insert_lengths=[500]
        )
        insert = protocol["steps"][0]["components"][1]
        self.assertEqual(insert["name"], "Insert 1 (500 bp)")
        self.assertEqual(insert["amount"], "25.0 ng (76.923 pmol)")

    def test_golden_gate_rejects_unknown_enzyme_and_missing_vector(self):
        with self.assertRaises(ValueError):
            offline.get_golden_gate_assembly_protocol(enzyme_name="EcoRI", vector_length=3000)
        with self.assertRaises(ValueError):
            offline.get_golden_gate_assembly_protocol(enzyme_name="BsaI", vector_length=None)

    def test_bacterial_transformation_temperature(self):
        standard = offline.get_bacterial_transformation_protocol()
        repetitive = offline.get_bacterial_transformation_protocol("kanamycin", is_repetitive=True)
        self.assertIn("37\u00b0C", standard["steps"][5]["description"])
        self.assertIn("30\u00b0C", repetitive["steps"][5]["description"])
        self.assertIn("kanamycin", repetitive["steps"][6]["description"])


class VerificationPrimerTests(unittest.TestCase):
    plasmid = (
        "ACGT" * 150
        + "TAATACGACTCACTATAGGG"
        + "TTGC" * 60
        + "GCTAGTTATTGCTCAGCGG"
        + "ACGT" * 80
    )

    def test_greedy_design_matches_upstream(self):
        result = offline.design_verification_primers(self.plasmid, (100, 500), coverage_length=300)
        self.assertEqual(
            result["target_region"], {"start": 100, "end": 500, "length": 401}
        )
        self.assertTrue(result["is_fully_covered"])
        self.assertEqual(
            result["recommended_primers"],
            [
                {
                    "name": "New_primer_1",
                    "sequence": "ACGTACGTACGTACGTACGT",
                    "position": 0,
                    "strand": "+",
                    "source": "newly_designed",
                    "gc": 0.5,
                    "tm": 60.0,
                    "covers": [100, 300],
                },
                {
                    "name": "New_primer_2",
                    "sequence": "ACGTACGTACGTACGTACGT",
                    "position": 160,
                    "strand": "+",
                    "source": "newly_designed",
                    "gc": 0.5,
                    "tm": 60.0,
                    "covers": [160, 460],
                },
                {
                    "name": "New_primer_3",
                    "sequence": "ACGTACGTACGTACGTACGT",
                    "position": 320,
                    "strand": "+",
                    "source": "newly_designed",
                    "gc": 0.5,
                    "tm": 60.0,
                    "covers": [320, 500],
                },
            ],
        )
        self.assertEqual(
            result["coverage_map"],
            [
                {"primer": "New_primer_1", "start": 100, "end": 300, "length": 201},
                {"primer": "New_primer_2", "start": 160, "end": 460, "length": 301},
                {"primer": "New_primer_3", "start": 320, "end": 500, "length": 181},
            ],
        )

    def test_empty_primer_pool_forces_design(self):
        result = offline.design_verification_primers(self.plasmid, (100, 200), existing_primers=[])
        self.assertEqual([p["name"] for p in result["recommended_primers"]], ["New_primer_1"])

    def test_invalid_region_raises(self):
        with self.assertRaises(ValueError):
            offline.design_verification_primers(self.plasmid, (10, 9))


class GoldenGateOligoTests(unittest.TestCase):
    backbone = "TTTT" + "GGTCTC" + "ACGT" + "GGGG" + "GAGACC" + "CCCC"

    def test_overhangs_and_oligos_match_upstream(self):
        self.assertEqual(
            offline.design_golden_gate_oligos(self.backbone, "AACCGGTT", "BsaI"),
            {
                "success": True,
                "overhangs": {"upstream": "CGTG", "downstream": "TGGG"},
                "oligos": {
                    "forward": "CGTGAACCGGTT",
                    "reverse": "TGGGAACCGGTT",
                    "notes": [
                        "Forward oligo: Add CGTG to 5' end of your insert",
                        "Reverse oligo: Add CCCA to 5' end of reverse complement of your insert",
                    ],
                },
                "cut_sites": [
                    {"position": 4, "overhang": "CGTG"},
                    {"position": 18, "overhang": "TGGG"},
                ],
                "assembly_notes": "Found 2 BsaI sites. Using overhangs CGTG and TGGG for assembly.",
            },
        )

    def test_missing_sites_and_unsupported_enzyme(self):
        short = offline.design_golden_gate_oligos("AAAAGGTCTCAAAA", "ACGT", "BsaI", is_circular=False)
        self.assertFalse(short["success"])
        self.assertIn("Need at least 2 BsaI recognition sites", short["message"])
        bad = offline.design_golden_gate_oligos(self.backbone, "ACGT", "EcoRI")
        self.assertFalse(bad["success"])
        self.assertIn("Unsupported enzyme: EcoRI", bad["message"])


class GoldenGateAssemblyTests(unittest.TestCase):
    backbone = "TTTT" + "GGTCTC" + "ACGT" + "GGGG" + "GAGACC" + "CCCC"
    fragments = [{"name": "frag1", "fwd_oligo": "CGTGAACCGGTT", "rev_oligo": "CCCAAACCGGTT"}]

    def test_single_fragment_assembly_matches_upstream(self):
        self.assertEqual(
            offline.golden_gate_assembly(self.backbone, "BsaI", self.fragments, is_circular=True),
            {
                "success": True,
                "assembled_sequence": "GGAGACCCCCCTTTTGGTCTCACGTGAACCGGTTTGGG",
                "message": "Successfully assembled 1 fragments in correct order",
                "fragments_used": 1,
                "cuts_used": 2,
                "backbone_fragment_size": 22,
                "assembly_order": ["frag1"],
            },
        )

    def test_linear_and_failure_paths(self):
        linear = offline.golden_gate_assembly(self.backbone, "BsaI", self.fragments, is_circular=False)
        self.assertTrue(linear["success"])
        empty = offline.golden_gate_assembly(self.backbone, "BsaI", [], is_circular=True)
        self.assertFalse(empty["success"])
        self.assertIn("No backbone cuts match fragment overhangs", empty["message"])
        unsupported = offline.golden_gate_assembly(self.backbone, "EcoRI", self.fragments)
        self.assertIn("Unsupported enzyme", unsupported["message"])


class RnaStructureFeatureTests(unittest.TestCase):
    def test_three_base_pair_stem(self):
        expected = (
            "# RNA Secondary Structure Feature Analysis\n"
            "\n"
            "Input structure (length: 9): (((...)))\n"
            "Input sequence (length: 9): GGGAAACCC\n"
            "\n"
            "## Structural Features\n"
            "\n"
            "Total base pairs: 3\n"
            "Number of stems: 1\n"
            "Longest stem length: 3\n"
            "Average stem length: 3.00\n"
            "Paired bases: 6 (66.7%)\n"
            "Unpaired bases: 3 (33.3%)\n"
            "Number of loops: 1\n"
            "Average loop size: 2.00\n"
            "Largest loop size: 2\n"
            "\n"
            "## Energy Calculations\n"
            "\n"
            "Total estimated free energy: -6.30 kcal/mol\n"
            "Zipper stem free energy: -6.30 kcal/mol\n"
            "\n"
            "## Stem Details\n"
            "\n"
            "Stem 1: 3 base pairs\n"
            "  Positions: 0-8 to 2-6\n"
            "  Estimated stability: -6.30 kcal/mol\n"
        )
        self.assertEqual(offline.analyze_rna_secondary_structure_features("(((...)))", "GGGAAACCC"), expected)

    def test_errors(self):
        self.assertEqual(
            offline.analyze_rna_secondary_structure_features("([)]"),
            "Error: Mismatched bracket types. Opening and closing brackets must match.",
        )
        self.assertIn("Invalid dot-bracket notation", offline.analyze_rna_secondary_structure_features("abc"))
        self.assertIn("lengths do not match", offline.analyze_rna_secondary_structure_features("(.)", "AA"))


class CodonOptimizationTests(unittest.TestCase):
    expected_log = (
        "# Codon Optimization Analysis Research Log\n"
        "\n"
        "## Input Sequence Analysis\n"
        "- Sequence type: DNA\n"
        "- Sequence length: 21 nucleotides\n"
        "- Number of codons: 7\n"
        "\n"
        "## Optimization Results\n"
        "- Codons modified: 2 out of 7 (28.57%)\n"
        "- Original sequence saved to: original_sequence.txt\n"
        "- Optimized sequence saved to: optimized_sequence.txt\n"
        "\n"
        "## Summary\n"
        "The target gene sequence has been optimized for expression in the provided host organism. "
        "The optimization process replaced 2 codons (28.57%) with synonymous codons that have higher "
        "usage frequency in the host.\n"
    )

    def test_optimization_and_files(self):
        import os
        import tempfile

        usage = {"ATG": 0.9, "GCC": 0.7, "GCT": 0.3, "TTC": 0.8, "TTT": 0.2, "TAA": 0.5}
        cwd = os.getcwd()
        with tempfile.TemporaryDirectory() as temp_dir:
            try:
                os.chdir(temp_dir)
                log = offline.optimize_codons_for_heterologous_expression("ATGGCCGCTTTCATGTTTTAA", usage)
                with open("original_sequence.txt", encoding="utf-8") as handle:
                    self.assertEqual(handle.read(), "ATGGCCGCTTTCATGTTTTAA")
                with open("optimized_sequence.txt", encoding="utf-8") as handle:
                    self.assertEqual(handle.read(), "ATGGCCGCCTTCATGTTCTAA")
            finally:
                os.chdir(cwd)
        self.assertEqual(log, self.expected_log)

    def test_rna_input_and_unknown_codon(self):
        import os
        import tempfile

        cwd = os.getcwd()
        with tempfile.TemporaryDirectory() as temp_dir:
            try:
                os.chdir(temp_dir)
                log = offline.optimize_codons_for_heterologous_expression("AUGNNNGCC", {})
            finally:
                os.chdir(cwd)
        self.assertIn("Sequence type: RNA", log)
        self.assertIn("Non-standard codon detected: NNN", log)


class UpstreamVectorTests(unittest.TestCase):
    """Replay the oracle vectors captured from the pinned upstream code path.

    Each case was produced by executing the upstream function body from
    upstream/biomni (runtime 0.0.8) under Biopython 1.88; the expected value is
    that function's JSON-normalised return value. These tests therefore compare
    against upstream, not against this module's own output.
    """

    @classmethod
    def setUpClass(cls):
        with (HERE / "offline_tools_vectors.json").open(encoding="utf-8") as handle:
            cls.vectors = json.load(handle)

    def test_vectors_are_traceable(self):
        self.assertEqual(self.vectors["schema"], "bioagent.offline-tools.vectors/v1")
        self.assertIn("runtime 0.0.8", self.vectors["provenance"]["upstream"])
        self.assertEqual(len(self.vectors["tools"]), 16)
        self.assertIn("find_restriction_enzymes", self.vectors["not_vectorised"])
        for name, entry in self.vectors["tools"].items():
            with self.subTest(tool=name):
                self.assertTrue(entry["upstream"].startswith("biomni.tool."))
                self.assertTrue(entry["upstream"].endswith("." + name))
                self.assertTrue(entry["docstring"])
                self.assertTrue(entry["cases"])

    def test_every_upstream_vector_matches(self):
        total = 0
        for name, entry in self.vectors["tools"].items():
            for case in entry["cases"]:
                total += 1
                with self.subTest(tool=name, args=case["args"], kwargs=case["kwargs"]):
                    actual = json.loads(json.dumps(getattr(offline, name)(*case["args"], **case["kwargs"])))
                    self.assertEqual(actual, case["expected"])
        self.assertEqual(total, 36)


class SandboxMountTests(unittest.TestCase):
    """The A1 sandbox binds this file at /upstream/offline_tools.py (PYTHONPATH=/upstream)."""

    def test_mount_command_exposes_offline_tools(self):
        source = (HERE / "a1_sandbox_session.py").read_text(encoding="utf-8")
        self.assertIn('"/upstream/offline_tools.py"', source)
        self.assertIn('"PYTHONPATH", "/upstream"', source)

    def test_module_has_no_third_party_imports(self):
        tree = ast.parse((HERE / "offline_tools.py").read_text(encoding="utf-8"))
        imported = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imported.update(alias.name.split(".")[0] for alias in node.names)
            elif isinstance(node, ast.ImportFrom):
                if node.level:
                    self.fail("offline_tools must not use relative imports")
                if node.module:
                    imported.add(node.module.split(".")[0])
        self.assertEqual(imported, {"__future__", "typing"})

    def test_isolated_import_matches_sandbox_layout(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            shutil.copyfile(HERE / "offline_tools.py", Path(temp_dir) / "offline_tools.py")
            code = (
                "import sys; sys.path.insert(0, '.'); import offline_tools; "
                "print(len(offline_tools.OFFLINE_TOOLS))"
            )
            result = subprocess.run(
                [sys.executable, "-I", "-c", code],
                cwd=temp_dir,
                capture_output=True,
                text=True,
                timeout=60,
            )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), "18")


if __name__ == "__main__":
    unittest.main()