"""Oracle tests for backward-compatible 17-tool parameter alignment adapters (A11).

Verifies that every one of the 17 `intentional-simplification` parameter diffs
recorded in `data/biomni-tools/tool-matrix.json` has a worker-side adapter in
`offline_tools.PARAM_ALIGNMENT_ADAPTERS` that accepts BOTH BioAgent's simplified
TypeScript/routed parameters AND upstream Python parameters (with optional
upstream knobs passing through verbatim).
"""

from __future__ import annotations

import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

WORKER_DIR = Path(__file__).resolve().parent
REPO = WORKER_DIR.parents[1]
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

import offline_tools as offline  # noqa: E402

ORACLE_SUITE_KIND = "param_alignment"


class TestParamAlignmentAdapters(unittest.TestCase):
    def test_covers_all_17_matrix_intentional_simplifications(self) -> None:
        matrix = json.loads((REPO / "data" / "biomni-tools" / "tool-matrix.json").read_text(encoding="utf-8"))
        matrix_diffs = {
            f"{row['module']}.{row['name']}" for row in matrix["tools"] if row.get("paramParity") is not None
        }
        self.assertEqual(len(matrix_diffs), 17)
        self.assertEqual(set(offline.PARAM_ALIGNMENT_ADAPTERS.keys()), matrix_diffs)
        self.assertEqual(offline.PARAM_ALIGNMENT_SCHEMA, "bioagent.param-alignment/v1")
        self.assertEqual(len(offline.list_param_alignment_adapters()), 17)

    def test_database_alphafold_maps_protein_id_and_preserves_upstream_knobs(self) -> None:
        out = offline.normalize_tool_params(
            "database.query_alphafold",
            {"protein_id": "P04637", "file_format": "cif", "model_version": "v4", "download": True},
        )
        self.assertEqual(out["uniprot_id"], "P04637")
        self.assertEqual(out["endpoint"], "prediction")
        self.assertEqual(out["file_format"], "cif")
        self.assertEqual(out["model_version"], "v4")
        self.assertTrue(out["download"])

        # Direct upstream uniprot_id takes precedence over protein_id
        direct = offline.normalize_tool_params(
            "database.query_alphafold",
            {"protein_id": "IGNORED", "uniprot_id": "P01588", "endpoint": "annotations"},
        )
        self.assertEqual(direct["uniprot_id"], "P01588")
        self.assertEqual(direct["endpoint"], "annotations")

    def test_database_clinvar_dbsnp_geo_pdb_uniprot_interpro_kegg_stringdb(self) -> None:
        clinvar = offline.normalize_tool_params("database.query_clinvar", {"gene_symbol": "BRCA1", "limit": 5})
        self.assertEqual(clinvar["search_term"], "BRCA1")
        self.assertEqual(clinvar["max_results"], 5)

        dbsnp = offline.normalize_tool_params("database.query_dbsnp", {"rsid": "rs121913529", "max_results": 3})
        self.assertEqual(dbsnp["search_term"], "rs121913529")
        self.assertEqual(dbsnp["max_results"], 3)

        geo = offline.normalize_tool_params("database.query_geo", {"gse_id": "GSE12345"})
        self.assertEqual(geo["search_term"], "GSE12345")

        pdb = offline.normalize_tool_params("database.query_pdb", {"pdb_id": "1TUP", "max_results": 2})
        self.assertEqual(pdb["query"], "1TUP")
        self.assertEqual(pdb["max_results"], 2)

        uniprot = offline.normalize_tool_params("database.query_uniprot", {"protein_id": "P04637"})
        self.assertEqual(uniprot["endpoint"], "https://rest.uniprot.org/uniprotkb/P04637")

        interpro = offline.normalize_tool_params("database.query_interpro", {"protein_id": "P04637"})
        self.assertEqual(interpro["endpoint"], "/protein/uniprot/P04637")

        kegg = offline.normalize_tool_params("database.query_kegg", {"query": "glycolysis", "database": "pathway"})
        self.assertEqual(kegg["prompt"], "glycolysis")
        self.assertEqual(kegg["endpoint"], "/find/pathway/glycolysis")

        stringdb = offline.normalize_tool_params(
            "database.query_stringdb",
            {"protein_id": "TP53", "species": 9606, "limit": 10, "download_image": True},
        )
        self.assertEqual(stringdb["prompt"], "TP53")
        self.assertTrue(stringdb["download_image"])
        self.assertEqual(stringdb["_bioagent_species"], 9606)

    def test_genomics_literature_and_molecular_biology_adapters(self) -> None:
        chrom = offline.normalize_tool_params(
            "genomics.analyze_chromatin_interactions",
            {"hic_file_path": "a.hic", "regulatory_elements_bed": "reg.bed"},
        )
        self.assertEqual(chrom["output_dir"], "./output")

        anno = offline.normalize_tool_params(
            "genomics.annotate_celltype_scRNA",
            {"adata_filename": "pbmc.h5ad", "cluster_key": "leiden", "llm": "claude"},
        )
        self.assertEqual(anno["cluster"], "leiden")
        self.assertEqual(anno["llm"], "claude")

        scvi = offline.normalize_tool_params(
            "genomics.create_scvi_embeddings_scRNA",
            {"adata_filename": "pbmc.h5ad", "batch_key": "donor", "label_key": "celltype"},
        )
        self.assertEqual(scvi["data_dir"], "./data")

        esm = offline.normalize_tool_params(
            "genomics.generate_gene_embeddings_with_ESM_models",
            {"sequence": ["ENSG00000141510"], "layer": 33},
        )
        self.assertEqual(esm["ensembl_gene_ids"], ["ENSG00000141510"])
        self.assertEqual(esm["layer"], 33)

        macs = offline.normalize_tool_params(
            "genomics.perform_chipseq_peak_calling_with_macs2",
            {"sample_files": "chip.bam", "control_files": "ctrl.bam", "output_dir": "peaks", "q_value": 0.01},
        )
        self.assertEqual(macs["chip_seq_file"], "chip.bam")
        self.assertEqual(macs["control_file"], "ctrl.bam")
        self.assertEqual(macs["output_name"], "peaks")
        self.assertEqual(macs["q_value"], 0.01)

        pdf = offline.normalize_tool_params(
            "literature.extract_pdf_content",
            {"url": "https://example.org/paper.pdf", "max_chars": 8000},
        )
        self.assertEqual(pdf["url"], "https://example.org/paper.pdf")
        self.assertEqual(pdf["_bioagent_max_chars"], 8000)

        pubmed = offline.normalize_tool_params(
            "literature.query_pubmed",
            {"query": "CRISPR", "max_papers": 5, "max_retries": 2},
        )
        self.assertEqual(pubmed["max_retries"], 2)

        with patch.dict(os.environ, {"BIOMNI_DATA_LAKE_PATH": "/lake"}):
            sgrna = offline.normalize_tool_params(
                "molecular_biology.design_knockout_sgrna",
                {"gene_name": "TP53", "num_guides": 3},
            )
        self.assertEqual(sgrna["data_lake_path"], "/lake")
        self.assertEqual(sgrna["num_guides"], 3)

    def test_registered_upstream_function_only_tools_have_mirrors(self) -> None:
        self.assertEqual(len(offline.REGISTERED_UPSTREAM_FUNCTION_ONLY), 3)
        expected = {
            "database.get_hpo_names",
            "support_tools.get_captured_plots",
            "support_tools.clear_captured_plots",
        }
        self.assertEqual({row["tool"] for row in offline.REGISTERED_UPSTREAM_FUNCTION_ONLY}, expected)
        for row in offline.REGISTERED_UPSTREAM_FUNCTION_ONLY:
            fn = getattr(offline, row["name"], None)
            self.assertTrue(callable(fn), f"Missing offline mirror for {row['tool']}")


if __name__ == "__main__":
    unittest.main()
