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
import contextlib
import datetime
import importlib.util
import io
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent

# 2026-12-04 —— 本文件是 offline_tools 的"fail-closed 契约"逐字节测试：它断言的
# 就是"依赖不在时，抛出的异常类型与文案必须和 2026-11 记录的一模一样"。
# 上游复活（offline_tools 末尾的 install_upstream_first）在装了科学栈的解释器上会
# 把同一个名字接到 biomni 原码上，那时这些文案本来就不该再出现，有的工具还会真的
# 联网或读数据湖。所以这里显式锁定 local 模式：
#   * 两种解释器下这批断言的语义完全一致（裸环境本来就是"全部不可用"）；
#   * 不会因为跑测试而发出真实网络请求；
#   * 上游复活本身由 test_upstream_bridge.py 单独验证，覆盖面不减。
os.environ["BIOMNI_UPSTREAM_BRIDGE"] = "local"

SPEC = importlib.util.spec_from_file_location("offline_tools", HERE / "offline_tools.py")
assert SPEC and SPEC.loader
offline = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = offline
SPEC.loader.exec_module(offline)
# 兜底：若 offline_tools 已在别处被 auto 模式导入过，这里还原成 local。
offline.install_upstream_first("local")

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


FROZEN_NOW = datetime.datetime(2026, 11, 5, 12, 0, 0)


class _FrozenDatetime(datetime.datetime):
    @classmethod
    def now(cls, tz=None):
        return FROZEN_NOW

    @classmethod
    def utcnow(cls):
        return FROZEN_NOW


@contextlib.contextmanager
def frozen_clock():
    """Freeze datetime.now() the way the batch-3 oracle vectors were captured."""
    module = type(sys)("datetime")
    module.datetime = _FrozenDatetime
    module.date = datetime.date
    module.time = datetime.time
    module.timedelta = datetime.timedelta
    module.timezone = datetime.timezone
    module.tzinfo = datetime.tzinfo
    saved = sys.modules.get("datetime")
    sys.modules["datetime"] = module
    try:
        yield
    finally:
        if saved is not None:
            sys.modules["datetime"] = saved
        else:
            sys.modules.pop("datetime", None)


class RegistryTests(unittest.TestCase):
    def test_surface_lists_fifty_three_upstream_functions(self):
        names = {entry["name"] for entry in offline.OFFLINE_TOOLS}
        self.assertEqual(len(names), 53)
        for name in {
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
            "list_glycoengineering_resources",
            "perform_crispr_cas9_genome_editing",
            "run_3d_chondrogenic_aggregate_assay",
            "read_function_source_code",
            "get_captured_plots",
            "clear_captured_plots",
            "_format_query_results",
            "get_hpo_names",
            "get_pylabrobot_documentation_liquid",
            "analyze_circular_dichroism_spectra",
            "analyze_abr_waveform_p1_metrics",
            "perform_cosinor_analysis",
            "quantify_biofilm_biomass_crystal_violet",
            "analyze_fatty_acid_composition_by_gc",
            "analyze_arsenic_speciation_hplc_icpms",
            "run_python_repl",
            "list_local_protocols",
            "read_local_protocol",
            "calculate_physicochemical_properties",
        }:
            self.assertIn(name, names)
        self.assertIn("analyze_accelerated_stability_of_pharmaceutical_formulations", names)
        self.assertIn("analyze_protein_conservation", names)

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
            {"reverse_complement", "gc_content", "melting_temperature", "translate_dna_to_stop", "parse_hpo_obo"},
        )

    def test_fail_closed_entries_name_their_dependency(self):
        names = {entry["name"] for entry in offline.FAIL_CLOSED_TOOLS}
        core = {
            "predict_rna_secondary_structure",
            "design_knockout_sgrna",
            "annotate_plasmid",
            "count_bacterial_colonies",
            "annotate_bacterial_genome",
            "get_pylabrobot_documentation_material",
            "download_synapse_data",
            "split_modalities",
            "prepare_input_for_nnunet",
            "create_segmentation_visualization",
            "calculate_similarity_metrics",
            "liftover_coordinates",
            "map_to_ima_interpret_scRNA",
            "generate_gene_embeddings_with_ESM_models",
            "create_biochemical_network_sbml_model",
        }
        module_import = {
            # bioimaging: nibabel
            "segment_with_nn_unet",
            "preprocess_image",
            "quick_rigid_registration",
            "quick_affine_registration",
            "quick_deformable_registration",
            "batch_register_images",
            # genetics: torch
            "bayesian_finemapping_with_deep_vi",
            "analyze_cas9_mutation_outcomes",
            "analyze_crispr_genome_editing",
            "simulate_demographic_history",
            "identify_transcription_factor_binding_sites",
            "fit_genomic_prediction_model",
            "perform_pcr_and_gel_electrophoresis",
            "analyze_protein_phylogeny",
            # genomics: esm
            "unsupervised_celltype_transfer_between_scRNA_datasets",
            "interspecies_gene_conversion",
            "annotate_celltype_scRNA",
            "annotate_celltype_with_panhumanpy",
            "create_scvi_embeddings_scRNA",
            "create_harmony_embeddings_scRNA",
            "get_uce_embeddings_scRNA",
            "get_rna_seq_archs4",
            "get_gene_set_enrichment_analysis_supported_database_list",
            "gene_set_enrichment_analysis",
            "analyze_chromatin_interactions",
            "analyze_comparative_genomics_and_haplotypes",
            "perform_chipseq_peak_calling_with_macs2",
            "find_enriched_motifs_with_homer",
            "analyze_genomic_region_overlap",
            "generate_embeddings_with_state",
            "generate_transformer_embeddings",
            # literature: PyPDF2
            "fetch_supplementary_info_from_doi",
            "query_arxiv",
            "query_scholar",
            "query_pubmed",
            "search_google",
            "advanced_web_search_claude",
            "extract_url_content",
            "extract_pdf_content",
            # protocols.io token + network
            "search_protocols",
            "get_protocol_details",
        }
        function_import = {
            # pharmacology: DeepPurpose only; rdkit moved to a real mirror
            "predict_admet_properties",
            "predict_binding_affinity_protein_1d_sequence",
        }
        self.assertEqual(len(names), 122)
        self.assertTrue(core <= names)
        self.assertTrue(module_import <= names)
        self.assertTrue(function_import <= names)
        for entry in offline.FAIL_CLOSED_TOOLS:
            with self.subTest(tool=entry["name"]):
                self.assertTrue(entry["upstream_module"].startswith("biomni.tool."))
                self.assertTrue(entry["dependency"])
                self.assertTrue(entry["upstream_behaviour"])
                self.assertEqual(entry["matrix_coverage"], "fail-closed")
                self.assertTrue(callable(getattr(offline, entry["name"])))
                self.assertNotIn(entry["name"], {t["name"] for t in offline.OFFLINE_TOOLS})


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


def _normalise_separators(value):
    """Path separators are platform-specific; the oracle ran on Linux."""
    if isinstance(value, str):
        return value.replace(os.sep, "/").replace(chr(92), "/")
    return value


class UpstreamVectorTests(unittest.TestCase):
    """Replay the oracle vectors captured from the pinned upstream code path.

    Each case was produced by executing the upstream function body from
    upstream/biomni (runtime 0.0.8); the expected value is that function's
    JSON-normalised return value or its exact exception. Batch-3 cases freeze
    datetime.now() and seed the stdlib random module, because the upstream
    bodies read both directly. These tests therefore compare against upstream,
    not against this module's own output.
    """

    @classmethod
    def setUpClass(cls):
        with (HERE / "offline_tools_vectors.json").open(encoding="utf-8") as handle:
            cls.vectors = json.load(handle)

    def test_vectors_are_traceable(self):
        self.assertEqual(self.vectors["schema"], "bioagent.offline-tools.vectors/v1")
        self.assertIn("runtime 0.0.8", self.vectors["provenance"]["upstream"])
        self.assertIn("batch3_clock", self.vectors["provenance"])
        self.assertEqual(len(self.vectors["tools"]), 44)
        self.assertIn("find_restriction_enzymes", self.vectors["not_vectorised"])
        self.assertIn("get_captured_plots", self.vectors["not_vectorised"])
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
                    cwd = os.getcwd()
                    with tempfile.TemporaryDirectory() as temp_dir:
                        try:
                            os.chdir(temp_dir)
                            fixture = case.get("fixture")
                            if fixture:
                                fixture_path = Path(fixture["path"])
                                fixture_path.parent.mkdir(parents=True, exist_ok=True)
                                fixture_path.write_text(fixture["content"], encoding="utf-8")
                            if case.get("seed") is not None:
                                random.seed(case["seed"])
                            with frozen_clock(), contextlib.redirect_stdout(io.StringIO()):
                                if "expected_error" in case:
                                    try:
                                        getattr(offline, name)(*case["args"], **case["kwargs"])
                                        raised = None
                                    except Exception as exc:  # noqa: BLE001 - the failure is the vector
                                        raised = {"type": type(exc).__name__, "message": str(exc)}
                                    self.assertEqual(raised, case["expected_error"])
                                else:
                                    actual = json.loads(
                                        json.dumps(getattr(offline, name)(*case["args"], **case["kwargs"]))
                                    )
                                    self.assertEqual(_normalise_separators(actual), _normalise_separators(case["expected"]))
                        finally:
                            os.chdir(cwd)
        self.assertEqual(total, 81)


class Batch6ReplTests(unittest.TestCase):
    """support_tools.run_python_repl: persistent namespace, stdout and errors."""

    def setUp(self):
        offline._PERSISTENT_NAMESPACE.clear()

    def test_assignment_is_silent_and_persists(self):
        self.assertEqual(offline.run_python_repl("batch6_value = 6 * 7"), "")
        self.assertEqual(offline.run_python_repl("print(batch6_value)"), "42\n")

    def test_stdout_error_and_mutation_persist(self):
        offline.run_python_repl("batch6_items = []")
        self.assertEqual(
            offline.run_python_repl("batch6_items.append(3); print(batch6_items)"),
            "[3]\n",
        )
        self.assertEqual(offline.run_python_repl("1/0"), "Error: division by zero")

    def test_code_fence_is_stripped(self):
        fence = chr(96) * 3
        command = fence + "\nprint('fenced')\n" + fence
        self.assertEqual(offline.run_python_repl(command), "fenced\n")


class Batch6ProtocolTests(unittest.TestCase):
    """protocols.list_local_protocols / read_local_protocol against a temp tree."""

    def setUp(self):
        self._root = tempfile.TemporaryDirectory()
        self.addCleanup(self._root.cleanup)
        root = Path(self._root.name)
        (root / "addgene").mkdir()
        (root / "thermofisher").mkdir()
        (root / "addgene" / "A.txt").write_text("alpha\n", encoding="utf-8")
        (root / "addgene" / "B.txt").write_text("beta\n", encoding="utf-8")
        (root / "thermofisher" / "C.txt").write_text("gamma\n", encoding="utf-8")
        (root / "README.md").write_text("ignored\n", encoding="utf-8")
        self._saved = os.environ.get("BIOMNI_PROTOCOLS_DIR")
        os.environ["BIOMNI_PROTOCOLS_DIR"] = str(root)
        self.addCleanup(self._restore_env)

    def _restore_env(self):
        if self._saved is None:
            os.environ.pop("BIOMNI_PROTOCOLS_DIR", None)
        else:
            os.environ["BIOMNI_PROTOCOLS_DIR"] = self._saved

    def test_lists_sorted_sources_and_text_files(self):
        result = offline.list_local_protocols()
        self.assertEqual(result["total_count"], 3)
        self.assertEqual(result["sources"], ["addgene", "thermofisher"])
        self.assertEqual([entry["name"] for entry in result["protocols"]], ["A.txt", "B.txt", "C.txt"])
        first = result["protocols"][0]
        self.assertEqual(first["source"], "addgene")
        self.assertEqual(first["relative_path"], os.path.join("addgene", "A.txt"))
        self.assertEqual(first["path"], os.path.join(self._root.name, "addgene", "A.txt"))

    def test_source_filter_and_unknown_source_fall_back_to_all(self):
        self.assertEqual(offline.list_local_protocols("addgene")["total_count"], 2)
        self.assertEqual([entry["source"] for entry in offline.list_local_protocols("addgene")["protocols"]], ["addgene", "addgene"])
        # Upstream falls back to every source when the requested one is absent.
        self.assertEqual(offline.list_local_protocols("missing")["total_count"], 3)

    def test_reads_content_and_reports_source(self):
        record = offline.read_local_protocol("A.txt")
        self.assertEqual(record["content"], "alpha\n")
        self.assertEqual(record["source"], "addgene")
        filtered = offline.read_local_protocol("C.txt", source="thermofisher")
        self.assertEqual(filtered["content"], "gamma\n")
        self.assertEqual(filtered["source"], "thermofisher")

    def test_missing_file_and_empty_name_errors(self):
        with self.assertRaises(ValueError):
            offline.read_local_protocol("   ")
        with self.assertRaises(FileNotFoundError) as ctx:
            offline.read_local_protocol("missing.txt")
        self.assertEqual(
            str(ctx.exception),
            "Protocol file not found in any source directory: missing.txt",
        )
        with self.assertRaises(FileNotFoundError) as ctx:
            offline.read_local_protocol("A.txt", source="thermofisher")
        self.assertEqual(str(ctx.exception), "Protocol file not found: thermofisher/A.txt")

    def test_missing_directory_is_reported_without_fabricating_files(self):
        os.environ["BIOMNI_PROTOCOLS_DIR"] = os.path.join(self._root.name, "absent")
        result = offline.list_local_protocols()
        self.assertEqual(result["total_count"], 0)
        self.assertEqual(result["protocols"], [])
        self.assertIn("Protocols directory not found", result["error"])
        with self.assertRaises(FileNotFoundError):
            offline.read_local_protocol("A.txt")


class Batch6FailClosedModuleTests(unittest.TestCase):
    """Every remaining function of the four unimportable modules fails exactly."""

    def test_module_import_entries_match_the_sandbox_probe(self):
        expected = {
            "bioimaging": "nibabel",
            "genetics": "torch",
            "genomics": "esm",
            "literature": "PyPDF2",
        }
        for module, missing, _dependency, _behaviour, names in offline._MODULE_IMPORT_FAIL_CLOSED:
            module_name = module.rsplit(".", 1)[1]
            self.assertEqual(missing, expected[module_name])
            for name in names:
                with self.subTest(tool=name):
                    with self.assertRaises(ModuleNotFoundError) as ctx:
                        getattr(offline, name)()
                    self.assertEqual(str(ctx.exception), f"No module named '{missing}'")

    def test_pharmacology_dependencies_fail_at_the_function_import(self):
        cases = [
            ("predict_admet_properties", (["CCO"],), "DeepPurpose"),
            (
                "predict_binding_affinity_protein_1d_sequence",
                (["CCO"], "MKTAYIAK"),
                "DeepPurpose",
            ),
        ]
        for name, args, missing in cases:
            with self.subTest(tool=name):
                with self.assertRaises(ModuleNotFoundError) as ctx:
                    getattr(offline, name)(*args)
                self.assertEqual(str(ctx.exception), f"No module named '{missing}'")

    def test_rdkit_tool_is_real_when_rdkit_is_present(self):
        """Fail-closed only where rdkit is genuinely absent.

        The deployed A1 runtime is built from fixed_env.yml, which pins
        rdkit==2025.3.5; installing it is what makes this tool real there. The
        mirror therefore must behave like upstream in both environments:
        ModuleNotFoundError without rdkit, a computed log with it.
        """
        if importlib.util.find_spec("rdkit") is None:
            with self.assertRaises(ModuleNotFoundError) as ctx:
                offline.calculate_physicochemical_properties("CCO")
            self.assertEqual(str(ctx.exception), "No module named 'rdkit'")
            return
        with tempfile.TemporaryDirectory() as temp_dir:
            old = os.getcwd()
            os.chdir(temp_dir)
            try:
                log = offline.calculate_physicochemical_properties("CCO")
            finally:
                os.chdir(old)
        self.assertIn("Molecular Weight: 46.07 g/mol", log)
        self.assertIn("Complete results saved to:", log)

    def test_protocols_io_never_calls_the_network(self):
        saved = offline._PROTOCOLS_IO_ACCESS_TOKEN
        try:
            offline._PROTOCOLS_IO_ACCESS_TOKEN = None
            with self.assertRaises(ValueError) as ctx:
                offline.search_protocols("CRISPR")
            self.assertEqual(str(ctx.exception), offline._PROTOCOLS_IO_TOKEN_ERROR)
            with self.assertRaises(ValueError):
                offline.search_protocols("")
            with self.assertRaises(ValueError):
                offline.get_protocol_details(123)

            offline._PROTOCOLS_IO_ACCESS_TOKEN = "test-token"
            with self.assertRaises(ConnectionError):
                offline.search_protocols("CRISPR")
            with self.assertRaises(ConnectionError):
                offline.get_protocol_details(123)
        finally:
            offline._PROTOCOLS_IO_ACCESS_TOKEN = saved


class CircularDichroismErrorTests(unittest.TestCase):
    def test_unknown_sample_type_raises_unbound_local(self):
        with self.assertRaises(UnboundLocalError):
            offline.analyze_circular_dichroism_spectra(
                "X", "unknown_type", [250.0, 252.0], [5.0, 4.0], output_dir=tempfile.mkdtemp()
            )


class SandboxMountTests(unittest.TestCase):
    """The A1 sandbox binds this file at /upstream/offline_tools.py (PYTHONPATH=/upstream)."""

    def test_mount_command_exposes_offline_tools(self):
        source = (HERE / "a1_sandbox_session.py").read_text(encoding="utf-8")
        self.assertIn('"/upstream/offline_tools.py"', source)
        self.assertIn('"PYTHONPATH", "/upstream"', source)

    def test_module_has_no_third_party_imports(self):
        """Only standard-library modules, and only typing at module scope.

        Batch 3 mirrors upstream bodies that import datetime/os/random/
        subprocess/tempfile/importlib/inspect; those imports stay inside the
        function that uses them so the module still imports with nothing but
        the standard library present.
        """
        tree = ast.parse((HERE / "offline_tools.py").read_text(encoding="utf-8"))
        stdlib = set(sys.stdlib_module_names) | {"__future__"}
        # rdkit is the single allowed function-level third-party import: upstream
        # imports it inside calculate_physicochemical_properties, and the A1
        # runtime ships it (fixed_env.yml L608). It must never leak to module
        # scope, otherwise importing offline_tools would need rdkit.
        allowed_function_level = {"rdkit"}
        imported = set()
        top_level = set()
        function_level = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imported.update(alias.name.split(".")[0] for alias in node.names)
            elif isinstance(node, ast.ImportFrom):
                if node.level:
                    self.fail("offline_tools must not use relative imports")
                if node.module:
                    imported.add(node.module.split(".")[0])
        for node in tree.body:
            if isinstance(node, ast.Import):
                top_level.update(alias.name.split(".")[0] for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                top_level.add(node.module.split(".")[0])
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                for child in ast.walk(node):
                    if isinstance(child, ast.Import):
                        function_level.update(alias.name.split(".")[0] for alias in child.names)
                    elif isinstance(child, ast.ImportFrom) and child.module:
                        function_level.add(child.module.split(".")[0])
        self.assertEqual(
            imported - stdlib - allowed_function_level,
            set(),
            "offline_tools imported a non-stdlib module",
        )
        self.assertEqual(
            allowed_function_level - function_level,
            set(),
            "rdkit must be imported inside the function that uses it, never at module scope",
        )
        self.assertEqual(top_level, {"__future__", "typing"})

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
        self.assertEqual(result.stdout.strip(), "53")


class GlycoengineeringResourceTests(unittest.TestCase):
    def test_resource_list_is_the_upstream_text(self):
        text = offline.list_glycoengineering_resources()
        self.assertTrue(text.startswith("# Glycoengineering tools and resources (curated)"))
        self.assertIn("https://gitlab.mpcdf.mpg.de/dioscuri-biophysics/glycoshield-md/", text)
        self.assertIn("NetOGlyc 4.0", text)
        self.assertTrue(text.endswith("MCP wrappers or CLI installers."))


class CrisprCas9SimulationTests(unittest.TestCase):
    guide = "ATGCGTACGTAGCTAGCTAG"
    target = "CCC" + guide + "AGG" + "TTTAAACCCGGG"

    def test_simulation_reports_the_upstream_steps_and_writes_files(self):
        cwd = os.getcwd()
        with tempfile.TemporaryDirectory() as temp_dir:
            try:
                os.chdir(temp_dir)
                random.seed(20261105)
                with frozen_clock():
                    log = offline.perform_crispr_cas9_genome_editing([self.guide], self.target, "HEK293")
                with open(os.path.join("crispr_results", "original_sequence.txt"), encoding="utf-8") as handle:
                    original = handle.read()
                with open(os.path.join("crispr_results", "modified_sequence.txt"), encoding="utf-8") as handle:
                    modified = handle.read()
            finally:
                os.chdir(cwd)
        self.assertEqual(original, ">Original_Sequence" + chr(10) + self.target + chr(10))
        self.assertTrue(modified.startswith(">Modified_Sequence"))
        marker = "Simulated edit: "
        indel = int(log[log.index(marker) + len(marker)])
        self.assertIn("Date: 2026-11-05 12:00:00", log)
        self.assertIn("Guide 1: VALID", log)
        self.assertIn("PAM: Found", log)
        self.assertIn("Estimated delivery efficiency: 85.0%", log)
        self.assertIn("Target position: 3 to 22", log)
        self.assertIn(str(indel) + "bp deletion at cut site", log)
        self.assertIn("Original sequence length: " + str(len(self.target)) + " bp", log)
        self.assertIn("Modified sequence length: " + str(len(self.target) - indel) + " bp", log)

    def test_no_valid_guides_short_circuits(self):
        log = offline.perform_crispr_cas9_genome_editing(["ATG"], "AAATTT", "HeLa")
        self.assertIn("Guide 1: INVALID", log)
        self.assertIn("No valid guide RNAs found", log)

    def test_guides_without_a_target_site_short_circuit(self):
        log = offline.perform_crispr_cas9_genome_editing([self.guide], "AAATTTGGGCCCTTT", "iPSC")
        self.assertIn("No match found in target sequence", log)
        self.assertIn("No matching target sites found", log)


class ChondrogenicProtocolTests(unittest.TestCase):
    cells = {"source": "human articular cartilage", "passage_number": 2, "cell_density": 1000000}
    compounds = [
        {"name": "TGF-beta inhibitor", "concentration": "10 uM", "vehicle": "DMSO"},
        {"name": "BMP-2", "concentration": "100 ng/mL", "vehicle": "PBS"},
    ]

    def test_default_timepoints_and_compound_list(self):
        with frozen_clock():
            protocol = offline.run_3d_chondrogenic_aggregate_assay(self.cells, self.compounds)
        self.assertIn("CHOND3D_20261105_120000", protocol)
        self.assertIn("- Measurement timepoints: 0, 7, 14, 21 days", protocol)
        self.assertIn("- Compound 1: TGF-beta inhibitor at 10 uM in DMSO", protocol)
        self.assertIn("- Compound 2: BMP-2 at 100 ng/mL in PBS", protocol)
        self.assertIn("- Control: Vehicle only", protocol)

    def test_final_day_is_appended_when_not_on_the_interval(self):
        with frozen_clock():
            protocol = offline.run_3d_chondrogenic_aggregate_assay(
                self.cells, self.compounds[:1], culture_duration_days=14, measurement_intervals=5
            )
        self.assertIn("- Measurement timepoints: 0, 5, 10, 14 days", protocol)


class IntrospectionTests(unittest.TestCase):
    def test_reads_source_of_a_temporary_module(self):
        body = "def probe(x):" + chr(10) + "    return x + 1" + chr(10)
        cwd = os.getcwd()
        with tempfile.TemporaryDirectory() as temp_dir:
            (Path(temp_dir) / "offline_probe_module.py").write_text(body, encoding="utf-8")
            try:
                os.chdir(temp_dir)
                sys.path.insert(0, temp_dir)
                try:
                    source = offline.read_function_source_code("offline_probe_module.probe")
                finally:
                    sys.path.remove(temp_dir)
                    sys.modules.pop("offline_probe_module", None)
            finally:
                os.chdir(cwd)
        self.assertEqual(source, body)

    def test_missing_module_returns_the_upstream_error_string(self):
        self.assertEqual(
            offline.read_function_source_code("no_such_module.fn"),
            "Error: Could not find function 'no_such_module.fn'. Details: No module named 'no_such_module'",
        )


class CapturedPlotTests(unittest.TestCase):
    def test_get_returns_a_copy_and_clear_resets(self):
        offline.clear_captured_plots()
        self.assertEqual(offline.get_captured_plots(), [])
        offline._CAPTURED_PLOTS.append("plot-1")
        snapshot = offline.get_captured_plots()
        self.assertEqual(snapshot, ["plot-1"])
        snapshot.append("mutated-copy")
        self.assertEqual(offline.get_captured_plots(), ["plot-1"])
        self.assertIsNone(offline.clear_captured_plots())
        self.assertEqual(offline.get_captured_plots(), [])


class QueryResultFormatterTests(unittest.TestCase):
    def test_summarises_long_lists(self):
        formatted = offline._format_query_results({"items": list(range(7))})
        self.assertEqual(formatted["items"], {"_summary": "List with 7 items (all int)", "_sample": [0, 1, 2]})

    def test_include_keys_and_max_items(self):
        formatted = offline._format_query_results(
            {"keep": [1, 2, 3, 4], "drop": 1}, {"include_keys": ["keep"], "max_items": 2}
        )
        self.assertEqual(formatted, {"keep": {"_summary": "List with 4 items (all int)", "_sample": [1, 2, 3]}})

    def test_excludes_debug_keys_and_truncates_strings(self):
        formatted = offline._format_query_results(
            {"text": "x" * 20, "raw_response": {"a": 1}}, {"truncate_strings": 5}
        )
        self.assertEqual(formatted, {"text": "xxxxx... (truncated)"})


class FailClosedTests(unittest.TestCase):
    def test_predict_rna_secondary_structure_returns_the_upstream_error(self):
        self.assertEqual(
            offline.predict_rna_secondary_structure("AUGCUAGCUAGC"),
            "ERROR: ViennaRNA Python package not installed. Install with 'pip install ViennaRNA'",
        )

    def test_design_knockout_sgrna_raises_the_upstream_file_error(self):
        with self.assertRaises(FileNotFoundError) as ctx:
            offline.design_knockout_sgrna("EGFR", "/nonexistent/datalake")
        expected = (
            "Library file for human not found at path: /nonexistent/datalake/sgRNA_KO_SP_human.txt"
            + chr(10) + chr(10)
            + "This error typically occurs when the datalake files are not available."
        )
        self.assertEqual(str(ctx.exception), expected)

    def test_annotate_plasmid_returns_none_and_reports_the_os_error(self):
        cwd = os.getcwd()
        captured = io.StringIO()
        with tempfile.TemporaryDirectory() as temp_dir:
            try:
                os.chdir(temp_dir)
                with contextlib.redirect_stdout(captured):
                    result = offline.annotate_plasmid("ATGCGTACGTAGCTAGCTAG")
            finally:
                os.chdir(cwd)
        self.assertIsNone(result)
        self.assertIn("Error during annotation:", captured.getvalue())

    def test_count_bacterial_colonies_fails_on_the_missing_cv2(self):
        with self.assertRaises(ModuleNotFoundError) as ctx:
            offline.count_bacterial_colonies("plate.jpg")
        self.assertEqual(str(ctx.exception), "No module named 'cv2'")

    def test_annotate_bacterial_genome_returns_the_upstream_prokka_error(self):
        cwd = os.getcwd()
        with tempfile.TemporaryDirectory() as temp_dir:
            try:
                os.chdir(temp_dir)
                result = offline.annotate_bacterial_genome("genome.fasta")
            finally:
                os.chdir(cwd)
        self.assertEqual(
            result, "ERROR: Prokka is not installed or not in PATH. Please install Prokka first."
        )


class Batch4Tests(unittest.TestCase):
    def test_hpo_name_mapping_and_error_path(self):
        obo = chr(10).join([
            "format-version: 1.2",
            "[Term]",
            "id: HP:0001250",
            "name: Seizure",
            "",
            "[Term]",
            "id: HP:0001252",
            "name: Hypotonia",
            "",
        ])
        cwd = os.getcwd()
        with tempfile.TemporaryDirectory() as temp_dir:
            try:
                os.chdir(temp_dir)
                os.makedirs("datalake")
                with open(os.path.join("datalake", "hp.obo"), "w", encoding="utf-8") as handle:
                    handle.write(obo)
                names = offline.get_hpo_names(["HP:0001250", "HP:9999999"], "datalake")
            finally:
                os.chdir(cwd)
        self.assertEqual(names, ["Seizure", "Unknown term: HP:9999999"])

    def test_hpo_name_mapping_without_data_lake_raises_file_error(self):
        with self.assertRaises(FileNotFoundError):
            offline.get_hpo_names(["HP:0001250"], "missing_datalake")

    def test_parse_hpo_obo_helper(self):
        cwd = os.getcwd()
        with tempfile.TemporaryDirectory() as temp_dir:
            try:
                os.chdir(temp_dir)
                with open("hp.obo", "w", encoding="utf-8") as handle:
                    handle.write("[Term]" + chr(10) + "id: HP:0000001" + chr(10) + "name: All" + chr(10))
                parsed = offline.parse_hpo_obo("hp.obo")
            finally:
                os.chdir(cwd)
        self.assertEqual(parsed, {"HP:0000001": "All"})

    def test_pylabrobot_liquid_notes_are_the_static_upstream_prefix(self):
        notes = offline.get_pylabrobot_documentation_liquid()
        self.assertTrue(notes.startswith("Notes:"))
        self.assertIn("hamilton_96_tiprack_1000uL_filter", notes)
        self.assertTrue(notes.endswith("Do not use a list of lists. "))

    def test_pylabrobot_material_docs_are_empty_when_the_fetch_fails(self):
        self.assertEqual(offline.get_pylabrobot_documentation_material(), "")

    def test_synapse_download_returns_the_upstream_auth_error(self):
        os.environ.pop("SYNAPSE_AUTH_TOKEN", None)
        result = offline.download_synapse_data("syn123456", entity_type="dataset")
        self.assertEqual(
            result,
            {
                "success": False,
                "error": "SYNAPSE_AUTH_TOKEN environment variable is required for downloading",
                "suggestion": "Set SYNAPSE_AUTH_TOKEN with your Synapse personal access token",
            },
        )

    def test_bioimaging_wrappers_fail_on_the_module_import(self):
        cases = [
            ("split_modalities", ("in.mha", "out")),
            ("prepare_input_for_nnunet", ("in.mha", "out")),
            ("create_segmentation_visualization", ("mri.mha", "seg.mha")),
            ("calculate_similarity_metrics", ("a.mha", "b.mha")),
        ]
        for name, args in cases:
            with self.subTest(tool=name):
                with self.assertRaises(ModuleNotFoundError) as ctx:
                    getattr(offline, name)(*args)
                self.assertEqual(str(ctx.exception), "No module named 'nibabel'")



class Batch7FailClosedTests(unittest.TestCase):
    """The remaining tool.matrix rows fail closed with their upstream dependency."""

    MODULE_ERRORS = {
        "analyze_aortic_diameter_and_geometry": "cv2",
        "analyze_ciliary_beat_frequency": "cv2",
        "analyze_intracellular_calcium_with_rhod2": "cv2",
        "analyze_mitochondrial_morphology_and_potential": "cv2",
        "analyze_protein_colocalization": "skimage",
        "analyze_thrombus_histology": "cv2",
        "quantify_and_cluster_cell_motility": "cv2",
        "quantify_cell_cycle_phases_from_microscopy": "skimage",
        "quantify_corneal_nerve_fibers": "skimage",
        "track_immune_cells_under_flow": "cv2",
        "calculate_brain_adc_map": "nibabel",
        "reconstruct_3d_face_from_mri": "SimpleITK",
        "create_registration_visualization": "nibabel",
        "analyze_ddr_network_in_cancer": "networkx",
        "analyze_xenograft_tumor_growth_inhibition": "statsmodels",
        "optimize_anaerobic_digestion_process": "matplotlib",
        "query_chatnt": "transformers",
    }

    NETWORK_NAMES = {
        "analyze_fda_safety_signals", "check_fda_drug_recalls", "blast_sequence",
        "get_genes_near_ccre", "region_to_ccre_screen", "identify_fas_functional_domains",
        "predict_protein_disorder_regions", "query_cbioportal", "query_chembl",
        "query_clinicaltrials", "query_dailymed", "query_emdb", "query_encode", "query_ensembl",
        "query_gnomad", "query_gtopdb", "query_gwas_catalog", "query_iucn", "query_jaspar",
        "query_monarch", "query_mpd", "query_opentarget", "query_paleobiology", "query_pride",
        "query_pubchem", "query_quickgo", "query_reactome", "query_regulomedb", "query_remap",
        "query_synapse", "query_ucsc", "query_unichem", "query_worms",
    }

    DATA_LAKE_NAMES = {
        "analyze_interaction_mechanisms", "check_drug_combination_safety",
        "find_alternative_drugs_ddinter", "retrieve_topk_repurposing_drugs_from_disease_txgnn",
    }

    def test_registry_names_every_batch7_entry(self):
        names = {entry["name"] for entry in offline.FAIL_CLOSED_TOOLS}
        # 123 until 2026-11-25; calculate_physicochemical_properties became a
        # real rdkit mirror when the chem layer landed.
        self.assertEqual(len(names), 122)
        for name in self.MODULE_ERRORS:
            self.assertIn(name, names)
        for name in self.NETWORK_NAMES | self.DATA_LAKE_NAMES:
            if name in {entry["name"] for entry in offline.OFFLINE_TOOLS}:
                continue
            self.assertIn(name, names)

    def test_missing_module_entries_raise_the_exact_import_error(self):
        calls = {
            "analyze_aortic_diameter_and_geometry": ("image.png",),
            "analyze_ciliary_beat_frequency": ("video.mp4",),
            "analyze_intracellular_calcium_with_rhod2": ("b.tif", "c.tif", "s.tif"),
            "analyze_mitochondrial_morphology_and_potential": ("m.tif", "p.tif"),
            "analyze_protein_colocalization": ("a.tif", "b.tif"),
            "analyze_thrombus_histology": ("h.svs",),
            "quantify_and_cluster_cell_motility": ("frames",),
            "quantify_cell_cycle_phases_from_microscopy": (["a.png"],),
            "quantify_corneal_nerve_fibers": ("c.tif", "beta-tubulin"),
            "track_immune_cells_under_flow": ("frames",),
            "calculate_brain_adc_map": ("dwi.nii.gz", [0, 1000]),
            "reconstruct_3d_face_from_mri": ("mri.nii.gz",),
            "create_registration_visualization": ("f.nii.gz", "m.nii.gz", "r.nii.gz"),
            "analyze_ddr_network_in_cancer": ("expr.csv", "mut.csv"),
            "analyze_xenograft_tumor_growth_inhibition": ("data.csv", "time", "volume", "group", "subject"),
            "optimize_anaerobic_digestion_process": ({}, {}),
            "query_chatnt": ("question", "ATGC"),
        }
        for name, args in calls.items():
            with self.subTest(tool=name):
                with self.assertRaises(ModuleNotFoundError) as ctx:
                    getattr(offline, name)(*args)
                self.assertEqual(str(ctx.exception), "No module named '" + self.MODULE_ERRORS[name] + "'")

    def test_network_entries_refuse_before_any_request(self):
        calls = {
            "analyze_fda_safety_signals": (["a", "b"],),
            "check_fda_drug_recalls": ("a",),
            "blast_sequence": ("ATGC", "core_nt", "blastn"),
            "get_genes_near_ccre": ("EH38E1", "GRCh38", "chr1"),
            "region_to_ccre_screen": ("chr1", 1, 10),
            "identify_fas_functional_domains": ("MKV",),
            "predict_protein_disorder_regions": ("MKV",),
        }
        for name in self.NETWORK_NAMES - set(calls):
            calls[name] = (None, None)
        for name, args in calls.items():
            with self.subTest(tool=name):
                with self.assertRaises(ConnectionError) as ctx:
                    getattr(offline, name)(*args)
                self.assertIn("offline runtime", str(ctx.exception))

    def test_data_lake_entries_raise_file_not_found(self):
        cases = [
            ("analyze_interaction_mechanisms", ("aspirin", "warfarin")),
            ("check_drug_combination_safety", (["aspirin", "warfarin"],)),
            ("find_alternative_drugs_ddinter", ("aspirin", ["warfarin"])),
            ("retrieve_topk_repurposing_drugs_from_disease_txgnn", ("alzheimer", "/data-lake")),
        ]
        for name, args in cases:
            with self.subTest(tool=name):
                with self.assertRaises(FileNotFoundError):
                    getattr(offline, name)(*args)


class Batch7MirrorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.old = os.getcwd()
        os.chdir(self.temp.name)

    def tearDown(self):
        os.chdir(self.old)
        self.temp.cleanup()

    def test_stability_mirror(self):
        log = offline.analyze_accelerated_stability_of_pharmaceutical_formulations(
            [{"name": "F1"}], [{"temperature": 25, "description": "RT"}], [0, 90]
        )
        self.assertIn("Most stable formulation: F1", log)
        self.assertEqual(len(list(Path("stability_test_results").glob("*.csv"))), 1)

    def test_dosimetry_mirror(self):
        log = offline.estimate_alpha_particle_radiotherapy_dosimetry(
            {"tumor": [(0, 100), (24, 50)], "liver": [(0, 10), (24, 5)]},
            {"radionuclide": "Ac-225", "half_life_hours": 240, "radiation_weighting_factor": 1,
             "S_factors": {("tumor", "tumor"): 1e-5, ("liver", "liver"): 1e-6}},
        )
        self.assertIn("Gy/MBq", log)
        self.assertTrue(Path("dosimetry_results.csv").exists())

    def test_atp_mirror(self):
        Path("samples.csv").write_text("Sample_ID,Luminescence_Value\nA,10\nB,20\n", encoding="utf-8")
        Path("standard.csv").write_text("ATP_Concentration,Luminescence_Value\n0,0\n100,10\n", encoding="utf-8")
        log = offline.analyze_atp_luminescence_assay("samples.csv", "standard.csv")
        self.assertIn("ATP_Concentration = 10.000000", log)
        self.assertIn("Mean: 150.00", log)
        self.assertTrue(Path("atp_measurement_results.csv").exists())

    def test_hemodynamic_mirror(self):
        values = [120, 119, 80, 81, 120, 119, 80, 81, 120, 119, 80, 81]
        log = offline.analyze_hemodynamic_data(values, 1.0)
        self.assertIn("Systolic Blood Pressure (SBP):", log)
        self.assertTrue(Path("hemodynamic_results.csv").exists())

    def test_calcium_mirror(self):
        log = offline.analyze_endolysosomal_calcium_dynamics(
            list(range(20)), [1.0] * 5 + [2.0] * 5 + [1.0] * 10, treatment_time=5
        )
        self.assertIn("Detected 1 Ca2+ peaks", log)
        self.assertTrue(Path("calcium_analysis_results.txt").exists())

    def test_itc_mirror(self):
        data = [(1, 10, 5), (2, 10, 10), (3, 10, 8), (4, 10, 3)]
        log = offline.analyze_itc_binding_thermodynamics(itc_data=data)
        self.assertIn("Model fitting successful", log)
        self.assertIn("R-squared:", log)

    def test_biodistribution_mirror(self):
        log = offline.analyze_radiolabeled_antibody_biodistribution(
            [0, 1, 2, 4], {"tumor": [10, 8, 6, 4], "blood": [20, 10, 5, 2]}
        )
        self.assertIn("Max ratio", log)
        artifact = json.loads(Path("biodistribution_pk_results.json").read_text(encoding="utf-8"))
        self.assertIn("tumor", artifact["auc_values"])

    def test_cfu_mirror(self):
        log = offline.enumerate_bacterial_cfu_by_serial_dilution(estimated_concentration=1e8, num_dilutions=3)
        self.assertIn("Detailed results saved to: cfu_enumeration_results.csv", log)
        self.assertTrue(Path("cfu_enumeration_results.csv").exists())

    def test_cell_cycle_mirror(self):
        data = {"time_points": [0, 1, 2], "edu_positive": [10, 20, 30],
                "brdu_positive": [10, 15, 20], "double_positive": [5, 8, 10]}
        log = offline.estimate_cell_cycle_phase_durations(
            data, {"g1_duration": 10, "s_duration": 8, "g2m_duration": 4, "death_rate": 0.01}
        )
        self.assertIn("Estimated Cell Cycle Phase Durations", log)

    def test_glv_mirror(self):
        log = offline.simulate_generalized_lotka_volterra_dynamics(
            [1.0, 1.0], [0.5, 0.4], [[-0.1, -0.02], [-0.01, -0.1]], [0, 1, 2]
        )
        self.assertIn("Number of microbial species: 2", log)
        self.assertTrue(Path("glv_simulation_results.csv").exists())

    def test_thyroid_mirror(self):
        log = offline.simulate_thyroid_hormone_pharmacokinetics(
            {"transport_rates": {"blood_to_liver": 0.1}, "binding_constants": {},
             "metabolism_rates": {}, "volumes": {"blood": 1, "liver": 1}},
            {"T4_blood_free": 1.0, "T4_liver_free": 0.0, "T3_liver_free": 0.0}, (0, 2), 3,
        )
        self.assertIn("Thyroid Hormone Pharmacokinetic Simulation Results", log)
        self.assertTrue(Path("thyroid_hormone_pk_simulation_results.csv").exists())

    def test_ssa_mirror(self):
        log = offline.simulate_microbial_population_dynamics(
            [10, 10], [0.5, 0.4], [0.1, 0.1], [100, 100], max_time=2, num_simulations=3, time_points=5
        )
        self.assertIn("Extinction Analysis", log)
        self.assertTrue(Path("population_trajectories.csv").exists())

    def test_vcog_mirror(self):
        Path("clinical.csv").write_text(
            "subject_id,time_point,symptom,severity,measurement\n"
            "S1,0,neutropenia,mild,1200\nS1,1,neutropenia,severe,400\nS2,0,vomiting,moderate,3\n",
            encoding="utf-8",
        )
        log = offline.grade_adverse_events_using_vcog_ctcae("clinical.csv")
        self.assertIn("Grade distribution", log)
        self.assertTrue(Path("vcog_ctcae_graded_events.csv").exists())

    def test_structure_compare_mirror(self):
        pdb = (
            "ATOM      1  CA  ALA A   1      10.000  10.000  10.000  1.00 20.00           C\n"
            "ATOM      2  CA  GLY A   2      12.000  10.000  10.000  1.00 20.00           C\nEND\n"
        )
        Path("a.pdb").write_text(pdb, encoding="utf-8")
        Path("b.pdb").write_text(pdb, encoding="utf-8")
        log = offline.compare_protein_structures("a.pdb", "b.pdb")
        self.assertIn("Overall RMSD: 0.0000", log)
        self.assertTrue(Path("protein_comparison_residue_distances.csv").exists())

    def test_protein_conservation_mirror(self):
        log = offline.analyze_protein_conservation(["MKV", "MKV", "MRV"], output_dir="align")
        self.assertIn("Alignment length: 3 positions", log)
        self.assertTrue(Path("align/tree.newick").exists())


if __name__ == "__main__":
    unittest.main()