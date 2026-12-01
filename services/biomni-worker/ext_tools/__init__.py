"""Registry for BioAgent P2 extension tools (upstream Biomni open PRs).

All P2 tools live under `services/biomni-worker/ext_tools/` so `upstream/biomni/`
and `services/biomni-worker/SOURCE.lock.json` remain byte-clean.
"""

from __future__ import annotations

from typing import Any, Callable

from .database_ext import (
    query_alphafold_bulk_metadata,
    query_cellxgene_collections,
    query_civic,
    query_glygen,
    query_hubmap_datasets,
    query_human_cell_atlas_projects,
)
from .genomics_ext import convert_gene_symbols_to_ensembl_ids
from .literature_ext import (
    firecrawl_scrape,
    firecrawl_search,
    query_biorxiv_medrxiv,
    query_crossref,
    query_europe_pmc,
    query_openalex,
    query_pubtator,
    query_semantic_scholar,
    query_unpaywall,
)

EXT_TOOLS_SCHEMA = "bioagent.ext-tools/v1"

EXT_TOOL_DESCRIPTIONS: tuple[dict[str, Any], ...] = (
    # Literature 8-pack (#335-#341, #356)
    {
        "name": "query_europe_pmc",
        "module": "literature",
        "upstream_pr": 335,
        "needs": ["network"],
        "description": "Query Europe PMC for papers based on the provided search query.",
        "required_parameters": [
            {"name": "query", "type": "str", "default": None, "description": "Europe PMC search query string."}
        ],
        "optional_parameters": [
            {"name": "max_papers", "type": "int", "default": 10, "description": "Maximum papers to retrieve."},
            {"name": "max_retries", "type": "int", "default": 3, "description": "Maximum retry attempts."},
        ],
    },
    {
        "name": "query_openalex",
        "module": "literature",
        "upstream_pr": 336,
        "needs": ["network"],
        "description": "Query OpenAlex for papers based on the provided search query.",
        "required_parameters": [
            {"name": "query", "type": "str", "default": None, "description": "OpenAlex search query string."}
        ],
        "optional_parameters": [
            {"name": "max_papers", "type": "int", "default": 10, "description": "Maximum papers to retrieve."},
            {"name": "max_retries", "type": "int", "default": 3, "description": "Maximum retry attempts."},
        ],
    },
    {
        "name": "query_crossref",
        "module": "literature",
        "upstream_pr": 337,
        "needs": ["network"],
        "description": "Query Crossref for papers based on the provided search query.",
        "required_parameters": [
            {"name": "query", "type": "str", "default": None, "description": "Crossref search query string."}
        ],
        "optional_parameters": [
            {"name": "max_papers", "type": "int", "default": 10, "description": "Maximum papers to retrieve."},
            {"name": "max_retries", "type": "int", "default": 3, "description": "Maximum retry attempts."},
        ],
    },
    {
        "name": "query_unpaywall",
        "module": "literature",
        "upstream_pr": 338,
        "needs": ["network"],
        "description": "Query Unpaywall for open-access status and full-text locations for a DOI.",
        "required_parameters": [
            {"name": "doi", "type": "str", "default": None, "description": "Paper DOI."}
        ],
        "optional_parameters": [
            {"name": "email", "type": "str", "default": None, "description": "Contact email (or UNPAYWALL_EMAIL)."},
        ],
    },
    {
        "name": "query_semantic_scholar",
        "module": "literature",
        "upstream_pr": 339,
        "needs": ["network"],
        "description": "Query Semantic Scholar for papers based on the provided search query.",
        "required_parameters": [
            {"name": "query", "type": "str", "default": None, "description": "Semantic Scholar query string."}
        ],
        "optional_parameters": [
            {"name": "max_papers", "type": "int", "default": 10, "description": "Maximum papers to retrieve."},
            {"name": "max_retries", "type": "int", "default": 3, "description": "Maximum retry attempts."},
        ],
    },
    {
        "name": "query_biorxiv_medrxiv",
        "module": "literature",
        "upstream_pr": 340,
        "needs": ["network"],
        "description": "Query bioRxiv or medRxiv for recent preprints based on the provided search query.",
        "required_parameters": [
            {"name": "query", "type": "str", "default": None, "description": "Preprint search query string."}
        ],
        "optional_parameters": [
            {"name": "max_papers", "type": "int", "default": 10, "description": "Maximum preprints to retrieve."},
            {"name": "server", "type": "str", "default": "biorxiv", "description": "'biorxiv' or 'medrxiv'."},
            {"name": "days_back", "type": "int", "default": 30, "description": "Number of recent days to search."},
            {"name": "category", "type": "str", "default": "all", "description": "Optional category filter."},
        ],
    },
    {
        "name": "query_pubtator",
        "module": "literature",
        "upstream_pr": 341,
        "needs": ["network"],
        "description": "Query PubTator 3 for biomedical entity annotations for a PubMed identifier.",
        "required_parameters": [
            {"name": "pmid", "type": "str", "default": None, "description": "Numeric PubMed identifier."}
        ],
        "optional_parameters": [
            {"name": "max_annotations", "type": "int", "default": 20, "description": "Maximum annotations to return."},
        ],
    },
    {
        "name": "firecrawl_search",
        "module": "literature",
        "upstream_pr": 356,
        "needs": ["network"],
        "description": "Search the web with the Firecrawl Search API and return formatted results.",
        "required_parameters": [
            {"name": "query", "type": "str", "default": None, "description": "Web search query."}
        ],
        "optional_parameters": [
            {"name": "num_results", "type": "int", "default": 5, "description": "Number of results (max 20)."},
            {"name": "scrape_content", "type": "bool", "default": False, "description": "Fetch result pages as markdown."},
        ],
    },
    {
        "name": "firecrawl_scrape",
        "module": "literature",
        "upstream_pr": 356,
        "needs": ["network"],
        "description": "Extract the content of a webpage or PDF as markdown using the Firecrawl Scrape API.",
        "required_parameters": [
            {"name": "url", "type": "str", "default": None, "description": "Webpage or PDF URL."}
        ],
        "optional_parameters": [
            {"name": "only_main_content", "type": "bool", "default": True, "description": "Drop navigation/sidebars."},
            {"name": "max_chars", "type": "int", "default": 20000, "description": "Truncate returned markdown (0=off)."},
        ],
    },
    # Single-cell / Database / Genomics 7-pack (#342-#344, #348, #321, #323, #316)
    {
        "name": "query_cellxgene_collections",
        "module": "database",
        "upstream_pr": 342,
        "needs": ["network"],
        "description": "Query public CELLxGENE Discover collections by metadata text.",
        "required_parameters": [
            {"name": "query", "type": "str", "default": None, "description": "Metadata query text."}
        ],
        "optional_parameters": [
            {"name": "max_results", "type": "int", "default": 5, "description": "Maximum collections to return."},
        ],
    },
    {
        "name": "query_human_cell_atlas_projects",
        "module": "database",
        "upstream_pr": 343,
        "needs": ["network"],
        "description": "Query public Human Cell Atlas project metadata.",
        "required_parameters": [
            {"name": "query", "type": "str", "default": None, "description": "Metadata query text."}
        ],
        "optional_parameters": [
            {"name": "max_results", "type": "int", "default": 5, "description": "Maximum projects to return."},
        ],
    },
    {
        "name": "query_hubmap_datasets",
        "module": "database",
        "upstream_pr": 344,
        "needs": ["network"],
        "description": "Query public HuBMAP dataset metadata.",
        "required_parameters": [
            {"name": "query", "type": "str", "default": None, "description": "Metadata query text."}
        ],
        "optional_parameters": [
            {"name": "max_results", "type": "int", "default": 5, "description": "Maximum datasets to return."},
        ],
    },
    {
        "name": "query_alphafold_bulk_metadata",
        "module": "database",
        "upstream_pr": 348,
        "needs": ["network"],
        "description": "Query AlphaFold DB prediction metadata for multiple UniProt accessions.",
        "required_parameters": [
            {"name": "uniprot_ids", "type": "str", "default": None, "description": "Comma-separated string or list of UniProt IDs."}
        ],
        "optional_parameters": [
            {"name": "max_results", "type": "int", "default": 10, "description": "Maximum accessions to query."},
        ],
    },
    {
        "name": "query_civic",
        "module": "database",
        "upstream_pr": 321,
        "needs": ["network"],
        "description": "Retrieve curated cancer-variant evidence from CIViC by gene symbol and variant name or alias.",
        "required_parameters": [
            {"name": "gene", "type": "str", "default": None, "description": "HGNC gene symbol."},
            {"name": "variant", "type": "str", "default": None, "description": "CIViC variant name or alias."},
        ],
        "optional_parameters": [
            {"name": "disease", "type": "str", "default": None, "description": "Optional disease filter."},
            {"name": "evidence_type", "type": "str", "default": None, "description": "CIViC evidence type."},
            {"name": "evidence_status", "type": "str", "default": "ACCEPTED", "description": "CIViC curation status."},
            {"name": "max_results", "type": "int", "default": 25, "description": "Maximum evidence items (1-100)."},
            {"name": "max_variants", "type": "int", "default": 5, "description": "Maximum variants to follow (1-20)."},
        ],
    },
    {
        "name": "query_glygen",
        "module": "database",
        "upstream_pr": 323,
        "needs": ["network"],
        "description": "Retrieve source-linked protein glycosylation sites or glycan structures and associations from GlyGen.",
        "required_parameters": [
            {"name": "identifier", "type": "str", "default": None, "description": "UniProt or GlyTouCan accession."}
        ],
        "optional_parameters": [
            {"name": "record_type", "type": "str", "default": "auto", "description": "'auto', 'protein', or 'glycan'."},
            {"name": "glycosylation_type", "type": "str", "default": None, "description": "Optional protein-site filter."},
            {"name": "max_results", "type": "int", "default": 10, "description": "Max records per section (1-50)."},
            {"name": "max_evidence", "type": "int", "default": 3, "description": "Max source links per record (0-10)."},
            {"name": "include_sequence", "type": "bool", "default": False, "description": "Include full protein sequence."},
            {"name": "timeout", "type": "int|float", "default": 30, "description": "Timeout in seconds (1-120)."},
        ],
    },
    {
        "name": "convert_gene_symbols_to_ensembl_ids",
        "module": "genomics",
        "upstream_pr": 316,
        "needs": ["network"],
        "description": "Convert gene symbols or short names to Ensembl gene IDs using MyGene.info batch queries.",
        "required_parameters": [
            {"name": "gene_symbols", "type": "list[str]", "default": None, "description": "Gene symbols to convert."},
            {"name": "species", "type": "str", "default": None, "description": "Species name or NCBI taxid."},
        ],
        "optional_parameters": [],
    },
)

EXT_TOOL_FUNCTIONS: dict[str, Callable[..., Any]] = {
    "query_europe_pmc": query_europe_pmc,
    "query_openalex": query_openalex,
    "query_crossref": query_crossref,
    "query_unpaywall": query_unpaywall,
    "query_semantic_scholar": query_semantic_scholar,
    "query_biorxiv_medrxiv": query_biorxiv_medrxiv,
    "query_pubtator": query_pubtator,
    "firecrawl_search": firecrawl_search,
    "firecrawl_scrape": firecrawl_scrape,
    "query_cellxgene_collections": query_cellxgene_collections,
    "query_human_cell_atlas_projects": query_human_cell_atlas_projects,
    "query_hubmap_datasets": query_hubmap_datasets,
    "query_alphafold_bulk_metadata": query_alphafold_bulk_metadata,
    "query_civic": query_civic,
    "query_glygen": query_glygen,
    "convert_gene_symbols_to_ensembl_ids": convert_gene_symbols_to_ensembl_ids,
}


def list_ext_tools() -> list[dict[str, Any]]:
    return [dict(item) for item in EXT_TOOL_DESCRIPTIONS]


def get_ext_tool(name: str) -> Callable[..., Any] | None:
    return EXT_TOOL_FUNCTIONS.get(name)


__all__ = [
    "EXT_TOOLS_SCHEMA",
    "EXT_TOOL_DESCRIPTIONS",
    "EXT_TOOL_FUNCTIONS",
    "list_ext_tools",
    "get_ext_tool",
    *EXT_TOOL_FUNCTIONS.keys(),
]
