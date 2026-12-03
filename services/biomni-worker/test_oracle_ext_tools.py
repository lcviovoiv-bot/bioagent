"""Offline/mocked oracle unit tests for BioAgent P2 extension tools (`ext_tools/`).

Covers all 16 functions from 15 upstream Biomni PRs (#335-#341, #356, #342-#344,
#348, #321, #323, #316) with sockets disabled and deterministic HTTP mocks.
"""

from __future__ import annotations

import inspect
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import requests

WORKER_DIR = Path(__file__).resolve().parent
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

import ext_tools  # noqa: E402
from ext_tools import database_ext, genomics_ext, literature_ext  # noqa: E402
import oracle_support  # noqa: E402


def _mock_response(payload=None, *, status_code: int = 200, text: str = "", json_error: bool = False):
    resp = MagicMock()
    resp.status_code = status_code
    resp.text = text
    if json_error:
        resp.json.side_effect = ValueError("invalid json")
    else:
        resp.json.return_value = payload
    if status_code >= 400:
        resp.raise_for_status.side_effect = requests.HTTPError(f"HTTP {status_code}")
    else:
        resp.raise_for_status.return_value = None
    return resp


class TestExtToolsRegistry(unittest.TestCase):
    def test_registry_has_all_16_p2_tools(self) -> None:
        self.assertEqual(ext_tools.EXT_TOOLS_SCHEMA, "bioagent.ext-tools/v1")
        listed = ext_tools.list_ext_tools()
        self.assertEqual(len(listed), 16)
        self.assertEqual(len(ext_tools.EXT_TOOL_FUNCTIONS), 16)
        expected_prs = {316, 321, 323, 335, 336, 337, 338, 339, 340, 341, 342, 343, 344, 348, 356}
        self.assertEqual({item["upstream_pr"] for item in listed}, expected_prs)
        for item in listed:
            fn = ext_tools.get_ext_tool(item["name"])
            self.assertIsNotNone(fn, f"Missing callable for {item['name']}")
            sig = inspect.signature(fn)
            declared = [p["name"] for p in item["required_parameters"]] + [
                p["name"] for p in item["optional_parameters"]
            ]
            self.assertEqual(declared, list(sig.parameters.keys()), f"Param mismatch for {item['name']}")


class TestLiteratureExtTools(unittest.TestCase):
    def test_query_europe_pmc_formats_and_retries(self) -> None:
        with oracle_support.network_disabled():
            session = MagicMock()
            session.get.side_effect = [
                _mock_response({"resultList": {"result": []}}),
                _mock_response(
                    {
                        "resultList": {
                            "result": [
                                {
                                    "title": "CRISPR base editing",
                                    "abstractText": "Precision editing in vivo.",
                                    "journalTitle": "Nature",
                                }
                            ]
                        }
                    }
                ),
            ]
            with patch.object(literature_ext.requests, "Session", return_value=session), patch.object(
                literature_ext.time, "sleep"
            ):
                out = literature_ext.query_europe_pmc("CRISPR base editing obscureterm", max_papers=5, max_retries=2)
            self.assertIn("Title: CRISPR base editing", out)
            self.assertIn("Journal: Nature", out)
            self.assertEqual(session.get.call_count, 2)
            self.assertIn("Query must not be empty", literature_ext.query_europe_pmc("   "))

    def test_query_openalex_reconstructs_inverted_abstract(self) -> None:
        with oracle_support.network_disabled():
            session = MagicMock()
            session.get.return_value = _mock_response(
                {
                    "results": [
                        {
                            "title": "Single-cell atlas",
                            "abstract_inverted_index": {"Human": [0], "lung": [1], "cells": [2]},
                            "primary_location": {"source": {"display_name": "Cell"}},
                        }
                    ]
                }
            )
            with patch.object(literature_ext.requests, "Session", return_value=session):
                out = literature_ext.query_openalex("single cell lung", max_papers=5)
            self.assertIn("Title: Single-cell atlas", out)
            self.assertIn("Abstract: Human lung cells", out)
            self.assertIn("Journal: Cell", out)
            self.assertIn("Query must not be empty", literature_ext.query_openalex(""))

    def test_query_crossref_strips_jats_markup(self) -> None:
        with oracle_support.network_disabled():
            session = MagicMock()
            session.get.return_value = _mock_response(
                {
                    "message": {
                        "items": [
                            {
                                "title": ["AlphaFold2 benchmarks"],
                                "abstract": "<jats:p>Accurate <jats:italic>protein</jats:italic> folding.</jats:p>",
                                "container-title": ["Science"],
                            }
                        ]
                    }
                }
            )
            with patch.object(literature_ext.requests, "Session", return_value=session):
                out = literature_ext.query_crossref("AlphaFold2")
            self.assertIn("Title: AlphaFold2 benchmarks", out)
            self.assertIn("Accurate protein folding.", out)
            self.assertNotIn("<jats:p>", out)
            self.assertIn("Journal: Science", out)

    def test_query_unpaywall_validates_email_and_formats(self) -> None:
        with oracle_support.network_disabled():
            with patch.dict(os.environ, {}, clear=False):
                os.environ.pop("UNPAYWALL_EMAIL", None)
                err = literature_ext.query_unpaywall("10.1038/s41586-021-03819-2")
                self.assertIn("Set UNPAYWALL_EMAIL or pass email", err)

            session = MagicMock()
            session.get.return_value = _mock_response(
                {
                    "title": "Highly accurate protein structure prediction",
                    "doi": "10.1038/s41586-021-03819-2",
                    "journal_name": "Nature",
                    "is_oa": True,
                    "oa_status": "gold",
                    "best_oa_location": {
                        "url_for_pdf": "https://example.org/af2.pdf",
                        "license": "cc-by",
                    },
                }
            )
            with patch.object(literature_ext.requests, "Session", return_value=session):
                out = literature_ext.query_unpaywall("10.1038/s41586-021-03819-2", email="bio@example.org")
            self.assertIn("Open Access: Yes", out)
            self.assertIn("Best OA URL: https://example.org/af2.pdf", out)
            self.assertIn("License: cc-by", out)

    def test_query_semantic_scholar_formats_records(self) -> None:
        with oracle_support.network_disabled():
            session = MagicMock()
            session.get.return_value = _mock_response(
                {
                    "data": [
                        {
                            "title": "Biomni agent benchmark",
                            "abstract": "General-purpose biomedical agent.",
                            "venue": "Nature Biotechnology",
                        }
                    ]
                }
            )
            with patch.object(literature_ext.requests, "Session", return_value=session):
                out = literature_ext.query_semantic_scholar("Biomni")
            self.assertIn("Title: Biomni agent benchmark", out)
            self.assertIn("Journal: Nature Biotechnology", out)

    def test_query_biorxiv_medrxiv_filters_terms_and_category(self) -> None:
        with oracle_support.network_disabled():
            self.assertIn('Server must be "biorxiv" or "medrxiv"', literature_ext.query_biorxiv_medrxiv("rna", server="arxiv"))
            session = MagicMock()
            session.get.return_value = _mock_response(
                {
                    "messages": [{"total": 2}],
                    "collection": [
                        {
                            "title": "Spatial transcriptomics atlas",
                            "abstract": "Single cell mapping.",
                            "server": "bioRxiv",
                            "doi": "10.1101/2026.01.01.000001",
                            "date": "2026-11-20",
                            "category": "bioinformatics",
                        },
                        {
                            "title": "Unrelated plant study",
                            "abstract": "Photosynthesis.",
                            "server": "bioRxiv",
                            "doi": "10.1101/2026.01.01.000002",
                            "date": "2026-11-20",
                            "category": "plant biology",
                        },
                    ],
                }
            )
            with patch.object(literature_ext.requests, "Session", return_value=session):
                out = literature_ext.query_biorxiv_medrxiv(
                    "spatial atlas", max_papers=5, server="biorxiv", category="bioinformatics"
                )
            self.assertIn("Spatial transcriptomics atlas", out)
            self.assertNotIn("Unrelated plant study", out)

    def test_query_pubtator_parses_bioc_annotations(self) -> None:
        with oracle_support.network_disabled():
            self.assertIn("PMID must contain only digits", literature_ext.query_pubtator("PMC12345"))
            session = MagicMock()
            session.get.return_value = _mock_response(
                {
                    "PubTator3": [
                        {
                            "pmid": 34265844,
                            "pmcid": "PMC8371605",
                            "journal": "Nature",
                            "date": "2021-07-15",
                            "passages": [
                                {
                                    "infons": {"type": "title"},
                                    "text": "TP53 mutations in melanoma",
                                    "annotations": [
                                        {
                                            "text": "TP53",
                                            "infons": {
                                                "type": "Gene",
                                                "name": "TP53",
                                                "identifier": "7157",
                                                "database": "ncbi_gene",
                                            },
                                        }
                                    ],
                                }
                            ],
                        }
                    ]
                }
            )
            with patch.object(literature_ext.requests, "Session", return_value=session):
                out = literature_ext.query_pubtator("34265844", max_annotations=10)
            self.assertIn("PMID: 34265844", out)
            self.assertIn("- TP53 (Gene) | Normalized: TP53 | ID: 7157", out)

    def test_firecrawl_search_and_scrape_redacts_key_and_truncates(self) -> None:
        with oracle_support.network_disabled():
            with patch.object(
                literature_ext.requests,
                "post",
                return_value=_mock_response(
                    {
                        "success": True,
                        "data": {
                            "web": [
                                {
                                    "title": "NCBI Gene",
                                    "url": "https://www.ncbi.nlm.nih.gov/gene/7157",
                                    "description": "TP53 gene summary",
                                    "markdown": "TP53 encodes tumor protein p53.",
                                }
                            ]
                        },
                    }
                ),
            ):
                out = literature_ext.firecrawl_search("TP53", num_results=3, scrape_content=True)
            self.assertIn("Title: NCBI Gene", out)
            self.assertIn("TP53 encodes tumor protein p53.", out)

            with patch.object(
                literature_ext.requests,
                "post",
                return_value=_mock_response(
                    {
                        "success": True,
                        "data": {"markdown": "A" * 50, "metadata": {"statusCode": 200}},
                    }
                ),
            ):
                scraped = literature_ext.firecrawl_scrape("https://example.org/paper", max_chars=20)
            self.assertTrue(scraped.startswith("A" * 20))
            self.assertIn("[... truncated ...]", scraped)

            with patch.dict(os.environ, {"FIRECRAWL_API_KEY": "fc-secret-123"}), patch.object(
                literature_ext.requests,
                "post",
                return_value=_mock_response(
                    {"success": False, "error": "invalid token fc-secret-123"},
                    status_code=500,
                ),
            ):
                err = literature_ext.firecrawl_search("TP53")
            self.assertNotIn("fc-secret-123", err)
            self.assertIn("[REDACTED]", err)


class TestDatabaseAndGenomicsExtTools(unittest.TestCase):
    def test_query_cellxgene_collections(self) -> None:
        with oracle_support.network_disabled():
            session = MagicMock()
            session.get.return_value = _mock_response(
                [
                    {
                        "name": "Human Lung Cell Atlas",
                        "collection_id": "col-1",
                        "doi": "10.1038/hlca",
                        "consortia": ["HCA"],
                        "datasets": [
                            {
                                "organism": [{"label": "Homo sapiens"}],
                                "tissue": [{"label": "lung"}],
                                "assay": [{"label": "10x 3' v3"}],
                                "disease": [{"label": "normal"}],
                            }
                        ],
                    }
                ]
            )
            with patch.object(database_ext.requests, "Session", return_value=session):
                out = database_ext.query_cellxgene_collections("human lung", max_results=3)
            self.assertIn("Collection: Human Lung Cell Atlas", out)
            self.assertIn("Tissues: lung", out)

    def test_query_human_cell_atlas_projects(self) -> None:
        with oracle_support.network_disabled():
            session = MagicMock()
            session.get.return_value = _mock_response(
                {
                    "hits": [
                        {
                            "entryId": "proj-1",
                            "projects": [
                                {
                                    "projectId": "proj-1",
                                    "projectTitle": "Pancreas Single-Cell Atlas",
                                    "projectShortname": "pancreas_sc",
                                }
                            ],
                            "samples": [{"organ": ["pancreas"], "disease": ["normal"]}],
                            "donorOrganisms": [{"genusSpecies": ["Homo sapiens"]}],
                            "cellSuspensions": [{"totalCells": 12500}],
                            "protocols": [{"libraryConstructionApproach": ["10x 3' v3"]}],
                            "fileTypeSummaries": [{"format": "h5ad", "count": 2}],
                        }
                    ]
                }
            )
            with patch.object(database_ext.requests, "Session", return_value=session):
                out = database_ext.query_human_cell_atlas_projects("pancreas")
            self.assertIn("Project: Pancreas Single-Cell Atlas", out)
            self.assertIn("Total Cells: 12500", out)

    def test_query_hubmap_datasets(self) -> None:
        with oracle_support.network_disabled():
            session = MagicMock()
            session.post.return_value = _mock_response(
                {
                    "hits": {
                        "hits": [
                            {
                                "_source": {
                                    "title": "Kidney CODEX spatial dataset",
                                    "hubmap_id": "HBM000.TEST.001",
                                    "uuid": "uuid-kidney-1",
                                    "dataset_type": "CODEX",
                                    "origin_samples_unique_mapped_organs": ["Kidney"],
                                    "group_name": "Stanford TMC",
                                    "status": "Published",
                                    "data_access_level": "public",
                                    "is_spatial": True,
                                    "files": [{"rel_path": "a.ome.tiff"}],
                                }
                            }
                        ]
                    }
                }
            )
            with patch.object(database_ext.requests, "Session", return_value=session):
                out = database_ext.query_hubmap_datasets("kidney codex")
            self.assertIn("HuBMAP ID: HBM000.TEST.001", out)
            self.assertIn("Spatial: Yes", out)

    def test_query_alphafold_bulk_metadata_handles_404_and_hits(self) -> None:
        with oracle_support.network_disabled():
            session = MagicMock()
            session.get.side_effect = [
                _mock_response(
                    [
                        {
                            "uniprotAccession": "P04637",
                            "entryId": "AF-P04637-F1",
                            "gene": "TP53",
                            "organismScientificName": "Homo sapiens",
                            "sequenceStart": 1,
                            "sequenceEnd": 393,
                            "globalMetricValue": 74.2,
                            "pdbUrl": "https://alphafold.ebi.ac.uk/files/AF-P04637-F1-model_v4.pdb",
                        }
                    ]
                ),
                _mock_response({}, status_code=404),
            ]
            with patch.object(database_ext.requests, "Session", return_value=session):
                out = database_ext.query_alphafold_bulk_metadata("P04637,MISSING99")
            self.assertIn("Entry ID: AF-P04637-F1", out)
            self.assertIn("Mean pLDDT: 74.2", out)
            self.assertIn("Status: No AlphaFold prediction found.", out)

    def test_query_civic_normalizes_and_returns_evidence(self) -> None:
        with oracle_support.network_disabled():
            self.assertIn("error", database_ext.query_civic("", "V600E"))
            self.assertIn("error", database_ext.query_civic("BRAF", "V600E", evidence_type="UNKNOWN"))

            with patch.object(
                database_ext,
                "_query_rest_api",
                side_effect=[
                    {
                        "success": True,
                        "result": {
                            "data": {
                                "gene": {
                                    "id": 5,
                                    "name": "BRAF",
                                    "entrezId": 673,
                                    "link": "/genes/5",
                                    "variants": {
                                        "totalCount": 1,
                                        "nodes": [
                                            {
                                                "id": 12,
                                                "name": "V600E",
                                                "link": "/variants/12",
                                                "variantAliases": ["VAL600GLU"],
                                            }
                                        ],
                                    },
                                }
                            }
                        },
                    },
                    {
                        "success": True,
                        "result": {
                            "data": {
                                "evidenceItems": {
                                    "totalCount": 1,
                                    "nodes": [
                                        {
                                            "id": 100,
                                            "name": "EID100",
                                            "link": "/evidence/100",
                                            "status": "ACCEPTED",
                                            "evidenceType": "PREDICTIVE",
                                            "evidenceLevel": "A",
                                            "evidenceRating": 5,
                                            "source": {"citationId": "21639808", "pmcId": "PMC3100000"},
                                        }
                                    ],
                                }
                            }
                        },
                    },
                ],
            ):
                res = database_ext.query_civic("braf", "BRAF p.V600E", disease="Melanoma", evidence_type="predictive")
            self.assertEqual(res["database"], "CIViC")
            self.assertEqual(res["query"]["gene"], "BRAF")
            self.assertEqual(res["query"]["variant"], "V600E")
            self.assertEqual(res["returned_evidence"], 1)
            self.assertEqual(
                res["evidence_items"][0]["source"]["pubmed_url"],
                "https://pubmed.ncbi.nlm.nih.gov/21639808/",
            )

    def test_query_glygen_protein_and_glycan(self) -> None:
        with oracle_support.network_disabled():
            self.assertIn("error", database_ext.query_glygen("BAD!ID"))
            with patch.object(
                database_ext.requests,
                "post",
                return_value=_mock_response(
                    {
                        "uniprot": {"uniprot_canonical_ac": "P01588-1"},
                        "protein_names": [{"name": "Erythropoietin", "type": "recommended"}],
                        "gene_names": [{"name": "EPO"}],
                        "species": [{"name": "Homo sapiens", "taxid": 9606}],
                        "sequence": {"sequence": "MGVHECPAWL", "length": 193},
                        "glycosylation": [
                            {
                                "start_pos": 51,
                                "end_pos": 51,
                                "residue": "Asn",
                                "type": "N-linked",
                                "glytoucan_ac": "G17689DH",
                                "evidence": [{"database": "UniProtKB", "id": "P01588", "url": "https://uniprot.org"}],
                            }
                        ],
                    }
                ),
            ):
                protein = database_ext.query_glygen("P01588", glycosylation_type="N-linked")
            self.assertTrue(protein["success"])
            self.assertEqual(protein["protein"]["recommended_name"], "Erythropoietin")
            self.assertEqual(protein["returned_associations"], 1)
            self.assertEqual(protein["glycosylation_sites"][0]["glytoucan_ac"], "G17689DH")

            with patch.object(
                database_ext.requests,
                "post",
                return_value=_mock_response(
                    {
                        "glytoucan": {"glytoucan_ac": "G17689DH"},
                        "mass": 2369.85,
                        "number_monosaccharides": 11,
                        "species": [{"name": "Homo sapiens", "taxid": 9606}],
                        "glycoprotein": [],
                        "enzyme": [],
                        "publication": [],
                    }
                ),
            ):
                glycan = database_ext.query_glygen("G17689DH")
            self.assertTrue(glycan["success"])
            self.assertEqual(glycan["query"]["record_type"], "glycan")
            self.assertEqual(glycan["glycan"]["number_monosaccharides"], 11)

    def test_convert_gene_symbols_to_ensembl_ids(self) -> None:
        with oracle_support.network_disabled():
            with self.assertRaises(ValueError):
                genomics_ext.convert_gene_symbols_to_ensembl_ids([], "human")
            with self.assertRaises(ValueError):
                genomics_ext.convert_gene_symbols_to_ensembl_ids(["TP53,BRCA1"], "human")

            with patch.object(
                genomics_ext.requests,
                "post",
                return_value=_mock_response(
                    [
                        {"query": "TP53", "symbol": "TP53", "taxid": 9606, "ensembl": {"gene": "ENSG00000141510"}},
                        {
                            "query": "HLA-A",
                            "symbol": "HLA-A",
                            "taxid": 9606,
                            "ensembl": [{"gene": "ENSG00000206503"}, {"gene": "ENSG00000235657"}],
                        },
                        {"query": "FAKEGENE", "notfound": True},
                    ]
                ),
            ):
                out = genomics_ext.convert_gene_symbols_to_ensembl_ids(["TP53", "HLA-A", "TP53", "FAKEGENE"], "human")
            self.assertEqual(out["species"], "human")
            self.assertEqual(out["resolved_count"], 3)
            self.assertEqual(out["unresolved_count"], 1)
            self.assertEqual(out["results"][0]["ensembl_ids"], ["ENSG00000141510"])
            self.assertEqual(out["results"][1]["ensembl_ids"], ["ENSG00000206503", "ENSG00000235657"])
            self.assertFalse(out["results"][3]["resolved"])


if __name__ == "__main__":
    unittest.main()
