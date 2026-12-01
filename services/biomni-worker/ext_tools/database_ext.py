"""P2 upstream single-cell & database extension tools for BioAgent biomni-worker.

Backported cleanly outside `upstream/biomni/` (preserving `SOURCE.lock.json`)
from upstream Biomni open PRs:
- #342: query_cellxgene_collections (CELLxGENE Discover Curation API)
- #343: query_human_cell_atlas_projects (Human Cell Atlas Azul API)
- #344: query_hubmap_datasets (HuBMAP Search v3 API)
- #348: query_alphafold_bulk_metadata (AlphaFold DB Prediction API bulk)
- #321: query_civic (CIViC GraphQL API)
- #323: query_glygen (GlyGen Protein/Glycan REST API)
"""

from __future__ import annotations

import re
from typing import Any

import requests

_DEFAULT_TIMEOUT = 30


def _query_rest_api(
    endpoint: str,
    method: str = "GET",
    params: dict | None = None,
    headers: dict | None = None,
    json_data: dict | None = None,
    description: str | None = None,
    timeout: int | float = _DEFAULT_TIMEOUT,
) -> dict[str, Any]:
    """Bounded-timeout REST helper mirroring upstream `_query_rest_api` contract."""
    try:
        method_upper = method.upper()
        if method_upper == "POST":
            response = requests.post(
                endpoint,
                params=params,
                headers=headers,
                json=json_data,
                timeout=timeout,
            )
        else:
            response = requests.get(
                endpoint,
                params=params,
                headers=headers,
                timeout=timeout,
            )
        response.raise_for_status()
        try:
            payload = response.json()
        except ValueError:
            payload = response.text
        return {
            "success": True,
            "query_info": {"endpoint": endpoint, "method": method_upper, "description": description or ""},
            "result": payload,
        }
    except requests.RequestException as exc:
        return {
            "success": False,
            "query_info": {"endpoint": endpoint, "method": method.upper(), "description": description or ""},
            "error": f"API error: {exc}",
        }


# --------------------------------------------------------------------------- #
# #342: CELLxGENE Discover collections
# --------------------------------------------------------------------------- #
def _extract_cellxgene_collections(payload: Any) -> list[dict]:
    if isinstance(payload, list):
        return [collection for collection in payload if isinstance(collection, dict)]
    if isinstance(payload, dict):
        collections = payload.get("collections", [])
        if isinstance(collections, list):
            return [collection for collection in collections if isinstance(collection, dict)]
    return []


def _get_cellxgene_labels(values: Any) -> list[str]:
    labels: list[str] = []
    if isinstance(values, list):
        for value in values:
            if isinstance(value, dict):
                label = value.get("label") or value.get("ontology_term_id")
                if label:
                    labels.append(str(label))
            elif isinstance(value, str):
                labels.append(value)
    elif isinstance(values, str):
        labels.append(values)
    return labels


def _get_cellxgene_dataset_labels(collection: dict, field: str) -> list[str]:
    labels: list[str] = []
    for dataset in collection.get("datasets", []):
        if isinstance(dataset, dict):
            labels.extend(_get_cellxgene_labels(dataset.get(field)))
    return sorted(set(labels))


def _cellxgene_collection_matches(collection: dict, terms: list[str]) -> bool:
    if not terms:
        return True

    searchable_parts: list[Any] = [
        collection.get("name", ""),
        collection.get("description", ""),
        collection.get("doi", ""),
        " ".join(collection.get("consortia") or []),
    ]
    for dataset in collection.get("datasets", []):
        if isinstance(dataset, dict):
            for field in ("assay", "disease", "organism", "tissue", "suspension_type"):
                searchable_parts.extend(_get_cellxgene_labels(dataset.get(field)))

    searchable_text = " ".join(str(part) for part in searchable_parts if part).lower()
    return all(term in searchable_text for term in terms)


def _format_cellxgene_collection(collection: dict) -> str:
    name = collection.get("name") or "N/A"
    collection_id = collection.get("collection_id") or collection.get("id") or "N/A"
    collection_url = collection.get("collection_url") or (
        f"https://cellxgene.cziscience.com/collections/{collection_id}" if collection_id != "N/A" else "N/A"
    )
    doi = collection.get("doi") or "N/A"
    published_at = collection.get("published_at") or "N/A"
    consortia = ", ".join(collection.get("consortia") or []) or "N/A"
    datasets = collection.get("datasets", [])
    dataset_count = len(datasets) if isinstance(datasets, list) else 0
    organisms = ", ".join(_get_cellxgene_dataset_labels(collection, "organism")) or "N/A"
    tissues = ", ".join(_get_cellxgene_dataset_labels(collection, "tissue")[:5]) or "N/A"
    assays = ", ".join(_get_cellxgene_dataset_labels(collection, "assay")[:5]) or "N/A"
    diseases = ", ".join(_get_cellxgene_dataset_labels(collection, "disease")[:5]) or "N/A"
    return (
        f"Collection: {name}\n"
        f"Collection ID: {collection_id}\n"
        f"URL: {collection_url}\n"
        f"DOI: {doi}\n"
        f"Published: {published_at}\n"
        f"Consortia: {consortia}\n"
        f"Dataset Count: {dataset_count}\n"
        f"Organisms: {organisms}\n"
        f"Tissues: {tissues}\n"
        f"Assays: {assays}\n"
        f"Diseases: {diseases}"
    )


def _search_cellxgene_collections(query: str, session: requests.Session | None = None) -> list[dict]:
    active_session = session or requests.Session()
    response = active_session.get(
        "https://api.cellxgene.cziscience.com/curation/v1/collections",
        timeout=_DEFAULT_TIMEOUT,
    )
    response.raise_for_status()
    collections = _extract_cellxgene_collections(response.json())
    terms = [term.lower() for term in query.split() if term.strip()]
    return [collection for collection in collections if _cellxgene_collection_matches(collection, terms)]


def query_cellxgene_collections(query: str, max_results: int = 5) -> str:
    """Query public CELLxGENE Discover collections by metadata text."""
    try:
        search_query = query.strip()
        if not search_query:
            return "Error querying CELLxGENE: Query must not be empty."

        result_count = max(1, int(max_results))
        collections = _search_cellxgene_collections(search_query)
        if collections:
            return "\n\n".join(_format_cellxgene_collection(collection) for collection in collections[:result_count])
        return "No CELLxGENE collections found."
    except requests.RequestException as e:
        return f"Error querying CELLxGENE: {e}"
    except ValueError as e:
        return f"Error querying CELLxGENE: {e}"


# --------------------------------------------------------------------------- #
# #343: Human Cell Atlas projects
# --------------------------------------------------------------------------- #
def _extract_hca_projects(payload: dict) -> list[dict]:
    hits = payload.get("hits", [])
    if isinstance(hits, list):
        return [hit for hit in hits if isinstance(hit, dict)]
    return []


def _get_hca_values(records: Any, field: str) -> list[str]:
    values: list[str] = []
    if isinstance(records, list):
        for record in records:
            if isinstance(record, dict):
                value = record.get(field)
                if isinstance(value, list):
                    values.extend(str(item) for item in value if item)
                elif value:
                    values.append(str(value))
    return sorted(set(values))


def _hca_project_matches(hit: dict, terms: list[str]) -> bool:
    if not terms:
        return True

    searchable_parts: list[str] = []
    for project in hit.get("projects", []):
        if isinstance(project, dict):
            for field in ("projectTitle", "projectShortname", "projectDescription", "dataUseRestriction"):
                searchable_parts.append(str(project.get(field) or ""))
            for publication in project.get("publications", []):
                if isinstance(publication, dict):
                    searchable_parts.append(str(publication.get("publicationTitle") or ""))

    for record_group in ("samples", "specimens", "donorOrganisms", "cellSuspensions", "protocols"):
        for record in hit.get(record_group, []):
            if isinstance(record, dict):
                for value in record.values():
                    if isinstance(value, list):
                        searchable_parts.extend(str(item) for item in value if item)
                    elif value:
                        searchable_parts.append(str(value))

    searchable_text = " ".join(searchable_parts).lower()
    return all(term in searchable_text for term in terms)


def _format_hca_project(hit: dict) -> str:
    project: dict[str, Any] = {}
    if hit.get("projects") and isinstance(hit["projects"][0], dict):
        project = hit["projects"][0]

    project_id = project.get("projectId") or hit.get("entryId") or "N/A"
    title = project.get("projectTitle") or "N/A"
    shortname = project.get("projectShortname") or "N/A"
    data_use = project.get("dataUseRestriction") or "N/A"
    organs = ", ".join(_get_hca_values(hit.get("samples", []), "organ")) or "N/A"
    organ_parts = ", ".join(_get_hca_values(hit.get("samples", []), "organPart")) or "N/A"
    species = ", ".join(_get_hca_values(hit.get("donorOrganisms", []), "genusSpecies")) or "N/A"
    diseases = ", ".join(_get_hca_values(hit.get("samples", []), "disease")) or "N/A"
    library_methods = ", ".join(_get_hca_values(hit.get("protocols", []), "libraryConstructionApproach")) or "N/A"
    cell_counts = [record.get("totalCells") for record in hit.get("cellSuspensions", []) if isinstance(record, dict)]
    total_cells = sum(count for count in cell_counts if isinstance(count, int))
    file_summaries = []
    for summary in hit.get("fileTypeSummaries", []):
        if isinstance(summary, dict) and summary.get("format"):
            file_summaries.append(f"{summary.get('format')} ({summary.get('count', 'N/A')})")
    file_summary = ", ".join(file_summaries[:5]) or "N/A"
    portal_url = f"https://data.humancellatlas.org/explore/projects/{project_id}" if project_id != "N/A" else "N/A"
    return (
        f"Project: {title}\n"
        f"Project ID: {project_id}\n"
        f"Short Name: {shortname}\n"
        f"Portal URL: {portal_url}\n"
        f"Data Use Restriction: {data_use}\n"
        f"Organs: {organs}\n"
        f"Organ Parts: {organ_parts}\n"
        f"Species: {species}\n"
        f"Diseases: {diseases}\n"
        f"Library Methods: {library_methods}\n"
        f"Total Cells: {total_cells if total_cells else 'N/A'}\n"
        f"File Types: {file_summary}"
    )


def _search_hca_projects(query: str, max_results: int = 5, session: requests.Session | None = None) -> list[dict]:
    active_session = session or requests.Session()
    response = active_session.get(
        "https://service.azul.data.humancellatlas.org/index/projects",
        params={"size": 10},
        timeout=_DEFAULT_TIMEOUT,
    )
    response.raise_for_status()
    hits = _extract_hca_projects(response.json())
    terms = [term.lower() for term in query.split() if term.strip()]
    return [hit for hit in hits if _hca_project_matches(hit, terms)][:max_results]


def query_human_cell_atlas_projects(query: str, max_results: int = 5) -> str:
    """Query public Human Cell Atlas project metadata."""
    try:
        search_query = query.strip()
        if not search_query:
            return "Error querying Human Cell Atlas: Query must not be empty."

        result_count = max(1, int(max_results))
        projects = _search_hca_projects(search_query, max_results=result_count)
        if projects:
            return "\n\n".join(_format_hca_project(project) for project in projects)
        return "No Human Cell Atlas projects found."
    except requests.RequestException as e:
        return f"Error querying Human Cell Atlas: {e}"
    except ValueError as e:
        return f"Error querying Human Cell Atlas: {e}"


# --------------------------------------------------------------------------- #
# #344: HuBMAP datasets
# --------------------------------------------------------------------------- #
def _extract_hubmap_dataset_hits(payload: dict) -> list[dict]:
    hits = payload.get("hits", {}).get("hits", [])
    if isinstance(hits, list):
        return [hit.get("_source", hit) for hit in hits if isinstance(hit, dict)]
    return []


def _get_hubmap_values(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(item) for item in value if item]
    if value:
        return [str(value)]
    return []


def _hubmap_dataset_matches(dataset: dict, terms: list[str]) -> bool:
    if not terms:
        return True

    searchable_parts: list[str] = [
        str(dataset.get("title") or ""),
        str(dataset.get("hubmap_id") or ""),
        str(dataset.get("uuid") or ""),
        str(dataset.get("dataset_type") or ""),
        str(dataset.get("raw_dataset_type") or ""),
        str(dataset.get("group_name") or ""),
        str(dataset.get("status") or ""),
        str(dataset.get("data_access_level") or ""),
        str(dataset.get("assay_modality") or ""),
        str(dataset.get("pipeline") or ""),
    ]
    searchable_parts.extend(_get_hubmap_values(dataset.get("assay_display_name")))
    searchable_parts.extend(_get_hubmap_values(dataset.get("origin_samples_unique_mapped_organs")))
    for sample in dataset.get("origin_samples", []):
        if isinstance(sample, dict):
            searchable_parts.extend(_get_hubmap_values(sample.get("mapped_organ")))
            searchable_parts.extend(_get_hubmap_values(sample.get("organ")))
            searchable_parts.extend(_get_hubmap_values(sample.get("sample_category")))
    searchable_text = " ".join(searchable_parts).lower()
    return all(term in searchable_text for term in terms)


def _format_hubmap_dataset(dataset: dict) -> str:
    title = dataset.get("title") or "N/A"
    hubmap_id = dataset.get("hubmap_id") or "N/A"
    uuid = dataset.get("uuid") or "N/A"
    dataset_type = dataset.get("dataset_type") or dataset.get("raw_dataset_type") or "N/A"
    assay = ", ".join(_get_hubmap_values(dataset.get("assay_display_name"))) or dataset_type
    organ = ", ".join(_get_hubmap_values(dataset.get("origin_samples_unique_mapped_organs"))) or "N/A"
    group_name = dataset.get("group_name") or "N/A"
    status = dataset.get("status") or dataset.get("mapped_status") or "N/A"
    access_level = dataset.get("data_access_level") or dataset.get("mapped_data_access_level") or "N/A"
    is_spatial = dataset.get("is_spatial")
    spatial_text = "Yes" if is_spatial is True else "No" if is_spatial is False else "N/A"
    files = dataset.get("files", [])
    file_count = len(files) if isinstance(files, list) else "N/A"
    portal_url = f"https://portal.hubmapconsortium.org/browse/dataset/{uuid}" if uuid != "N/A" else "N/A"
    return (
        f"Dataset: {title}\n"
        f"HuBMAP ID: {hubmap_id}\n"
        f"UUID: {uuid}\n"
        f"Portal URL: {portal_url}\n"
        f"Dataset Type: {dataset_type}\n"
        f"Assay: {assay}\n"
        f"Organ: {organ}\n"
        f"Group: {group_name}\n"
        f"Status: {status}\n"
        f"Data Access Level: {access_level}\n"
        f"Spatial: {spatial_text}\n"
        f"File Count: {file_count}"
    )


def _search_hubmap_datasets(query: str, max_results: int = 5, session: requests.Session | None = None) -> list[dict]:
    active_session = session or requests.Session()
    response = active_session.post(
        "https://search.api.hubmapconsortium.org/v3/portal/search",
        json={"query": {"bool": {"filter": [{"term": {"entity_type.keyword": "Dataset"}}]}}, "size": 10},
        timeout=_DEFAULT_TIMEOUT,
    )
    response.raise_for_status()
    datasets = _extract_hubmap_dataset_hits(response.json())
    terms = [term.lower() for term in query.split() if term.strip()]
    return [dataset for dataset in datasets if _hubmap_dataset_matches(dataset, terms)][:max_results]


def query_hubmap_datasets(query: str, max_results: int = 5) -> str:
    """Query public HuBMAP dataset metadata."""
    try:
        search_query = query.strip()
        if not search_query:
            return "Error querying HuBMAP: Query must not be empty."

        result_count = max(1, int(max_results))
        datasets = _search_hubmap_datasets(search_query, max_results=result_count)
        if datasets:
            return "\n\n".join(_format_hubmap_dataset(dataset) for dataset in datasets)
        return "No HuBMAP datasets found."
    except requests.RequestException as e:
        return f"Error querying HuBMAP: {e}"
    except ValueError as e:
        return f"Error querying HuBMAP: {e}"


# --------------------------------------------------------------------------- #
# #348: AlphaFold bulk metadata
# --------------------------------------------------------------------------- #
def _normalize_alphafold_uniprot_ids(uniprot_ids: Any) -> list[str]:
    if isinstance(uniprot_ids, str):
        raw_ids = uniprot_ids.replace("\n", ",").split(",")
    else:
        raw_ids = list(uniprot_ids or [])
    return [str(uniprot_id).strip() for uniprot_id in raw_ids if str(uniprot_id).strip()]


def _extract_alphafold_prediction_record(payload: Any) -> dict:
    if isinstance(payload, list) and payload and isinstance(payload[0], dict):
        return payload[0]
    if isinstance(payload, dict):
        return payload
    return {}


def _format_alphafold_bulk_record(uniprot_id: str, record: dict) -> str:
    if not record:
        return f"UniProt ID: {uniprot_id}\nStatus: No AlphaFold prediction found."

    accession = record.get("uniprotAccession") or uniprot_id
    entry_id = record.get("entryId") or record.get("modelEntityId") or "N/A"
    gene = record.get("gene") or "N/A"
    description = record.get("uniprotDescription") or "N/A"
    organism = record.get("organismScientificName") or "N/A"
    sequence_range = f"{record.get('sequenceStart', 'N/A')}-{record.get('sequenceEnd', 'N/A')}"
    latest_version = record.get("latestVersion") or "N/A"
    model_date = record.get("modelCreatedDate") or "N/A"
    checksum = record.get("sequenceChecksum") or "N/A"
    confidence = record.get("globalMetricValue")
    confidence_text = str(confidence) if confidence is not None else "N/A"
    return (
        f"UniProt ID: {accession}\n"
        f"Entry ID: {entry_id}\n"
        f"Gene: {gene}\n"
        f"Description: {description}\n"
        f"Organism: {organism}\n"
        f"Sequence Range: {sequence_range}\n"
        f"Latest Version: {latest_version}\n"
        f"Model Created: {model_date}\n"
        f"Sequence Checksum: {checksum}\n"
        f"Mean pLDDT: {confidence_text}\n"
        f"PDB URL: {record.get('pdbUrl') or 'N/A'}\n"
        f"CIF URL: {record.get('cifUrl') or 'N/A'}\n"
        f"PAE JSON URL: {record.get('paeDocUrl') or 'N/A'}"
    )


def _search_alphafold_bulk_metadata(
    uniprot_ids: Any, session: requests.Session | None = None
) -> list[tuple[str, dict]]:
    active_session = session or requests.Session()
    records: list[tuple[str, dict]] = []
    for uniprot_id in _normalize_alphafold_uniprot_ids(uniprot_ids):
        response = active_session.get(
            f"https://alphafold.ebi.ac.uk/api/prediction/{uniprot_id}",
            timeout=_DEFAULT_TIMEOUT,
        )
        if response.status_code == 404:
            records.append((uniprot_id, {}))
            continue
        response.raise_for_status()
        records.append((uniprot_id, _extract_alphafold_prediction_record(response.json())))
    return records


def query_alphafold_bulk_metadata(uniprot_ids: Any, max_results: int = 10) -> str:
    """Query AlphaFold DB prediction metadata for multiple UniProt accessions."""
    try:
        normalized_ids = _normalize_alphafold_uniprot_ids(uniprot_ids)
        if not normalized_ids:
            return "Error querying AlphaFold bulk metadata: UniProt IDs must not be empty."

        result_count = max(1, int(max_results))
        records = _search_alphafold_bulk_metadata(normalized_ids[:result_count])
        if records:
            return "\n\n".join(_format_alphafold_bulk_record(uniprot_id, record) for uniprot_id, record in records)
        return "No AlphaFold metadata found."
    except requests.RequestException as e:
        return f"Error querying AlphaFold bulk metadata: {e}"
    except ValueError as e:
        return f"Error querying AlphaFold bulk metadata: {e}"


# --------------------------------------------------------------------------- #
# #321: CIViC cancer variant evidence
# --------------------------------------------------------------------------- #
def query_civic(
    gene: str,
    variant: str,
    disease: str | None = None,
    evidence_type: str | None = None,
    evidence_status: str = "ACCEPTED",
    max_results: int = 25,
    max_variants: int = 5,
) -> dict[str, Any]:
    """Retrieve curated cancer-variant evidence from the public CIViC GraphQL API."""
    api_url = "https://civicdb.org/api/graphql"
    civic_url = "https://civicdb.org"
    allowed_evidence_types = {
        "DIAGNOSTIC",
        "FUNCTIONAL",
        "ONCOGENIC",
        "PREDICTIVE",
        "PREDISPOSING",
        "PROGNOSTIC",
    }
    allowed_statuses = {"ACCEPTED", "ALL", "NON_REJECTED", "REJECTED", "SUBMITTED"}

    if not isinstance(gene, str) or not gene.strip():
        return {"error": "gene must be a non-empty HGNC symbol"}
    if not isinstance(variant, str) or not variant.strip():
        return {"error": "variant must be a non-empty CIViC variant name or alias"}
    if disease is not None and (not isinstance(disease, str) or not disease.strip()):
        return {"error": "disease must be a non-empty string when provided"}
    if isinstance(max_results, bool) or not isinstance(max_results, int) or not 1 <= max_results <= 100:
        return {"error": "max_results must be an integer between 1 and 100"}
    if isinstance(max_variants, bool) or not isinstance(max_variants, int) or not 1 <= max_variants <= 20:
        return {"error": "max_variants must be an integer between 1 and 20"}

    normalized_gene = gene.strip().upper()
    normalized_variant = variant.strip()
    if normalized_variant.upper().startswith(f"{normalized_gene} "):
        normalized_variant = normalized_variant[len(normalized_gene) :].strip()
    if normalized_variant.lower().startswith("p."):
        normalized_variant = normalized_variant[2:].strip()
    if not normalized_variant:
        return {"error": "variant must contain a value after removing the gene symbol or p. prefix"}

    normalized_evidence_type = None
    if evidence_type is not None:
        if not isinstance(evidence_type, str):
            return {"error": "evidence_type must be a string when provided"}
        normalized_evidence_type = evidence_type.strip().upper().replace("-", "_").replace(" ", "_")
        if normalized_evidence_type not in allowed_evidence_types:
            allowed = ", ".join(sorted(allowed_evidence_types))
            return {"error": f"Unsupported evidence_type. Choose one of: {allowed}"}

    if not isinstance(evidence_status, str):
        return {"error": "evidence_status must be a string"}
    normalized_status = evidence_status.strip().upper().replace("-", "_").replace(" ", "_")
    if normalized_status not in allowed_statuses:
        allowed = ", ".join(sorted(allowed_statuses))
        return {"error": f"Unsupported evidence_status. Choose one of: {allowed}"}

    def run_graphql(query: str, variables: dict[str, Any], description: str) -> dict[str, Any]:
        response = _query_rest_api(
            endpoint=api_url,
            method="POST",
            headers={"Accept": "application/json", "Content-Type": "application/json"},
            json_data={"query": query, "variables": variables},
            description=description,
        )
        if not response.get("success", False):
            return response

        payload = response.get("result")
        if not isinstance(payload, dict):
            return {"success": False, "error": "CIViC returned a non-object GraphQL response"}
        if payload.get("errors"):
            messages = [
                str(error.get("message", error) if isinstance(error, dict) else error) for error in payload["errors"]
            ]
            return {"success": False, "error": f"CIViC GraphQL error: {'; '.join(messages)}"}
        if not isinstance(payload.get("data"), dict):
            return {"success": False, "error": "CIViC GraphQL response did not contain data"}
        return {"success": True, "data": payload["data"]}

    variant_query = """
    query CivicVariants($gene: String!, $variant: String!, $first: Int!) {
      gene(entrezSymbol: $gene) {
        id
        name
        entrezId
        link
        variants(name: $variant, first: $first) {
          totalCount
          nodes { id name link variantAliases }
        }
      }
    }
    """
    variant_response = run_graphql(
        variant_query,
        {"gene": normalized_gene, "variant": normalized_variant, "first": max_variants},
        f"Find CIViC variants for {normalized_gene} {normalized_variant}",
    )
    if not variant_response.get("success", False):
        return variant_response

    gene_record = variant_response["data"].get("gene")
    if gene_record is None:
        return {
            "database": "CIViC",
            "query": {"gene": normalized_gene, "variant": normalized_variant},
            "error": f"Gene {normalized_gene!r} was not found in CIViC",
            "matched_variants": [],
            "evidence_items": [],
        }

    variant_connection = gene_record.get("variants") or {}
    matched_variants = variant_connection.get("nodes") or []
    total_matching_variants = variant_connection.get("totalCount", len(matched_variants))
    gene_result = {
        "id": gene_record.get("id"),
        "name": gene_record.get("name"),
        "entrez_id": gene_record.get("entrezId"),
        "url": f"{civic_url}{gene_record.get('link', '')}",
    }
    if not matched_variants:
        return {
            "database": "CIViC",
            "query": {"gene": normalized_gene, "variant": normalized_variant},
            "gene": gene_result,
            "total_matching_variants": 0,
            "matched_variants": [],
            "total_evidence_for_returned_variants": 0,
            "returned_evidence": 0,
            "evidence_items": [],
            "note": "No CIViC variant name or alias matched the normalized query.",
        }

    optional_declarations = ""
    optional_arguments = ""
    if disease is not None:
        optional_declarations += "      $disease: String\n"
        optional_arguments += "        diseaseName: $disease\n"
    if normalized_evidence_type is not None:
        optional_declarations += "      $evidenceType: EvidenceType\n"
        optional_arguments += "        evidenceType: $evidenceType\n"

    evidence_query = (
        """
    query CivicEvidence(
      $variantId: Int!
"""
        + optional_declarations
        + """      $status: EvidenceStatusFilter!
      $first: Int!
    ) {
      evidenceItems(
        variantId: $variantId
"""
        + optional_arguments
        + """        status: $status
        sortBy: {column: EVIDENCE_RATING, direction: DESC}
        first: $first
      ) {
        totalCount
        nodes {
          id name link status description evidenceType evidenceLevel
          evidenceRating evidenceDirection significance variantOrigin
          disease { id doid name displayName }
          therapies { id name ncitId }
          source { sourceType citationId pmcId title }
        }
      }
    }
    """
    )

    evidence_items: list[dict[str, Any]] = []
    total_evidence = 0
    returned_variants: list[dict[str, Any]] = []
    for matched_variant in matched_variants:
        remaining = max_results - len(evidence_items)
        if remaining <= 0:
            break
        evidence_variables: dict[str, Any] = {
            "variantId": matched_variant["id"],
            "status": normalized_status,
            "first": remaining,
        }
        if disease is not None:
            evidence_variables["disease"] = disease.strip()
        if normalized_evidence_type is not None:
            evidence_variables["evidenceType"] = normalized_evidence_type
        evidence_response = run_graphql(
            evidence_query,
            evidence_variables,
            f"Retrieve CIViC evidence for variant {matched_variant['id']}",
        )
        if not evidence_response.get("success", False):
            return evidence_response

        evidence_connection = evidence_response["data"].get("evidenceItems") or {}
        variant_total = evidence_connection.get("totalCount", 0)
        total_evidence += variant_total
        returned_variant = {
            "id": matched_variant.get("id"),
            "name": matched_variant.get("name"),
            "aliases": matched_variant.get("variantAliases") or [],
            "url": f"{civic_url}{matched_variant.get('link', '')}",
            "matching_evidence": variant_total,
        }
        returned_variants.append(returned_variant)

        for item in evidence_connection.get("nodes") or []:
            item_copy = dict(item)
            source = dict(item_copy.get("source") or {})
            citation_id = source.get("citationId")
            pmc_id = source.get("pmcId")
            item_copy["url"] = f"{civic_url}{item_copy.pop('link', '')}"
            item_copy["variant"] = {
                "id": returned_variant["id"],
                "name": returned_variant["name"],
                "url": returned_variant["url"],
            }
            if citation_id:
                source["pubmed_url"] = f"https://pubmed.ncbi.nlm.nih.gov/{citation_id}/"
            if pmc_id:
                source["pmc_url"] = f"https://www.ncbi.nlm.nih.gov/pmc/articles/{pmc_id}/"
            item_copy["source"] = source
            evidence_items.append(item_copy)

    notes = [
        "CIViC evidence is community curated and should be interpreted with its status, level, rating, and source.",
        "Results are educational evidence records, not clinical recommendations.",
    ]
    if normalized_status != "ACCEPTED":
        notes.append(
            f"The query requested {normalized_status} evidence; non-accepted records may be unreviewed or rejected."
        )
    if total_matching_variants > len(returned_variants):
        notes.append(
            f"The alias matched {total_matching_variants} variants; only the first {len(returned_variants)} were queried."
        )
    if total_evidence > len(evidence_items):
        notes.append(
            f"The filters matched {total_evidence} evidence items; max_results returned {len(evidence_items)}."
        )

    return {
        "database": "CIViC",
        "api_url": api_url,
        "query": {
            "gene": normalized_gene,
            "variant": normalized_variant,
            "disease": disease.strip() if disease is not None else None,
            "evidence_type": normalized_evidence_type,
            "evidence_status": normalized_status,
        },
        "gene": gene_result,
        "total_matching_variants": total_matching_variants,
        "matched_variants": returned_variants,
        "total_evidence_for_returned_variants": total_evidence,
        "returned_evidence": len(evidence_items),
        "evidence_items": evidence_items,
        "notes": notes,
    }


# --------------------------------------------------------------------------- #
# #323: GlyGen protein glycosylation & glycan records
# --------------------------------------------------------------------------- #
def _format_glygen_evidence(evidence: Any, limit: int) -> list[dict[str, Any]]:
    if limit == 0:
        return []
    formatted: list[dict[str, Any]] = []
    seen: set[tuple[Any, Any, Any]] = set()
    for item in evidence if isinstance(evidence, list) else []:
        if not isinstance(item, dict):
            continue
        record = {
            "database": item.get("database") or item.get("type"),
            "id": item.get("id"),
            "url": item.get("url"),
        }
        if not any(record.values()):
            continue
        key = (record["database"], record["id"], record["url"])
        if key in seen:
            continue
        seen.add(key)
        formatted.append(record)
        if len(formatted) == limit:
            break
    return formatted


def _query_glygen_api(record_type: str, identifier: str, timeout: int | float) -> tuple[dict | None, dict | None]:
    endpoint = f"https://api.glygen.org/{record_type}/detail/{identifier}/"
    try:
        response = requests.post(
            endpoint,
            json={},
            headers={"Accept": "application/json", "Content-Type": "application/json"},
            timeout=timeout,
        )
        response.raise_for_status()
        result = response.json()
    except requests.RequestException as error:
        return None, {"error": f"GlyGen API request failed: {error}", "endpoint": endpoint}
    except ValueError as error:
        return None, {"error": f"GlyGen returned invalid JSON: {error}", "endpoint": endpoint}

    if not isinstance(result, dict):
        return None, {"error": "GlyGen returned an unexpected response", "endpoint": endpoint}
    if result.get("error"):
        return None, {"error": f"GlyGen API error: {result['error']}", "endpoint": endpoint}
    return result, None


def query_glygen(
    identifier: str,
    record_type: str = "auto",
    glycosylation_type: str | None = None,
    max_results: int = 10,
    max_evidence: int = 3,
    include_sequence: bool = False,
    timeout: int | float = 30,
) -> dict[str, Any]:
    """Retrieve source-linked glycoprotein or glycan records from GlyGen."""
    if not isinstance(identifier, str) or not identifier.strip():
        return {"error": "identifier must be a non-empty string"}
    if not isinstance(record_type, str):
        return {"error": "record_type must be 'auto', 'protein', or 'glycan'"}

    type_aliases = {
        "protein": "protein",
        "uniprot": "protein",
        "glycan": "glycan",
        "glytoucan": "glycan",
    }
    normalized_id = identifier.strip().upper()
    requested_type = record_type.strip().lower()
    if requested_type == "auto":
        normalized_type = "glycan" if re.fullmatch(r"G[A-Z0-9]{7}", normalized_id) else "protein"
    else:
        normalized_type = type_aliases.get(requested_type)
    if normalized_type is None:
        return {"error": "record_type must be 'auto', 'protein'/'uniprot', or 'glycan'/'glytoucan'"}

    if normalized_type == "protein" and not re.fullmatch(r"[A-Z0-9]{6,10}(?:-[0-9]+)?", normalized_id):
        return {"error": "identifier must be a valid-looking UniProt accession"}
    if normalized_type == "glycan" and not re.fullmatch(r"G[A-Z0-9]{7}", normalized_id):
        return {"error": "identifier must be an 8-character GlyTouCan accession beginning with G"}
    if isinstance(max_results, bool) or not isinstance(max_results, int) or not 1 <= max_results <= 50:
        return {"error": "max_results must be an integer from 1 to 50"}
    if isinstance(max_evidence, bool) or not isinstance(max_evidence, int) or not 0 <= max_evidence <= 10:
        return {"error": "max_evidence must be an integer from 0 to 10"}
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or not 1 <= timeout <= 120:
        return {"error": "timeout must be a number from 1 to 120 seconds"}
    if not isinstance(include_sequence, bool):
        return {"error": "include_sequence must be a boolean"}

    normalized_glycosylation_type = None
    if glycosylation_type is not None:
        if normalized_type != "protein":
            return {"error": "glycosylation_type can only be used with protein records"}
        if not isinstance(glycosylation_type, str) or not glycosylation_type.strip():
            return {"error": "glycosylation_type must be a non-empty string when provided"}
        normalized_glycosylation_type = glycosylation_type.strip()

    raw, error = _query_glygen_api(normalized_type, normalized_id, timeout)
    if error or raw is None:
        return error or {"error": "GlyGen API error"}

    source = {
        "name": "GlyGen",
        "api_url": f"https://api.glygen.org/{normalized_type}/detail/{normalized_id}/",
        "record_url": f"https://glygen.org/{normalized_type}/{normalized_id}",
    }
    query_meta = {
        "identifier": normalized_id,
        "record_type": normalized_type,
        "glycosylation_type": normalized_glycosylation_type,
    }

    if normalized_type == "protein":
        protein_names = raw.get("protein_names", [])
        recommended_name = next(
            (
                item.get("name")
                for item in protein_names
                if isinstance(item, dict) and item.get("type") == "recommended"
            ),
            None,
        )
        if recommended_name is None:
            recommended_name = next(
                (item.get("name") for item in protein_names if isinstance(item, dict) and item.get("name")),
                None,
            )

        gene_names: list[str] = []
        for item in raw.get("gene_names", []):
            name = item.get("name") if isinstance(item, dict) else None
            if name and name not in gene_names:
                gene_names.append(name)

        species = raw.get("species", [])
        species_record = species[0] if species and isinstance(species[0], dict) else {}
        sequence_record = raw.get("sequence", {})
        if not isinstance(sequence_record, dict):
            sequence_record = {}
        sequence = sequence_record.get("sequence", "")

        associations = [item for item in raw.get("glycosylation", []) if isinstance(item, dict)]
        if normalized_glycosylation_type:
            requested_glycosylation_type = normalized_glycosylation_type.casefold()
            associations = [
                item for item in associations if str(item.get("type", "")).casefold() == requested_glycosylation_type
            ]

        returned_sites = []
        for item in associations[:max_results]:
            evidence = item.get("evidence", [])
            glytoucan_ac = item.get("glytoucan_ac")
            returned_sites.append(
                {
                    "position": item.get("start_pos"),
                    "end_position": item.get("end_pos"),
                    "residue": item.get("residue") or item.get("start_aa"),
                    "site_label": item.get("site_lbl"),
                    "site_sequence": item.get("site_seq"),
                    "type": item.get("type"),
                    "subtype": item.get("subtype"),
                    "site_category": item.get("site_category"),
                    "glytoucan_ac": glytoucan_ac,
                    "glycan_url": f"https://glygen.org/glycan/{glytoucan_ac}" if glytoucan_ac else None,
                    "comment": item.get("comment"),
                    "evidence_count": len(evidence) if isinstance(evidence, list) else 0,
                    "evidence": _format_glygen_evidence(evidence, max_evidence),
                }
            )

        result: dict[str, Any] = {
            "success": True,
            "source": source,
            "query": query_meta,
            "protein": {
                "requested_uniprot_accession": normalized_id,
                "canonical_uniprot_accession": raw.get("uniprot", {}).get("uniprot_canonical_ac")
                if isinstance(raw.get("uniprot"), dict)
                else None,
                "recommended_name": recommended_name,
                "gene_names": gene_names[:10],
                "species": {"name": species_record.get("name"), "taxid": species_record.get("taxid")},
                "mass": raw.get("mass"),
                "sequence_length": sequence_record.get("length") or len(sequence),
            },
            "matching_glycosylation_associations": len(associations),
            "unique_matching_sites": len(
                {(item.get("type"), item.get("start_pos"), item.get("end_pos")) for item in associations}
            ),
            "returned_associations": len(returned_sites),
            "glycosylation_sites": returned_sites,
            "notes": [
                "GlyGen integrates records from multiple databases; follow each evidence link for provenance.",
                "Reported site associations are evidence records, not predictions or treatment recommendations.",
            ],
        }
        if include_sequence:
            result["protein"]["sequence"] = sequence
        if len(associations) > max_results:
            result["notes"].append(
                f"Returned the first {max_results} of {len(associations)} matching glycosylation associations."
            )
        return result

    def related_records(items: Any, fields: dict[str, str]) -> list[dict[str, Any]]:
        records = []
        for item in items[:max_results] if isinstance(items, list) else []:
            if not isinstance(item, dict):
                continue
            record = {output_name: item.get(source_name) for output_name, source_name in fields.items()}
            evidence = item.get("evidence", [])
            record["evidence_count"] = len(evidence) if isinstance(evidence, list) else 0
            record["evidence"] = _format_glygen_evidence(evidence, max_evidence)
            records.append(record)
        return records

    species = raw.get("species", [])
    glycoproteins = raw.get("glycoprotein", [])
    enzymes = raw.get("enzyme", [])
    publications = raw.get("publication", [])
    glycan_result: dict[str, Any] = {
        "success": True,
        "source": source,
        "query": query_meta,
        "glycan": {
            "glytoucan_ac": raw.get("glytoucan", {}).get("glytoucan_ac")
            if isinstance(raw.get("glytoucan"), dict)
            else normalized_id,
            "glytoucan_url": raw.get("glytoucan", {}).get("glytoucan_url")
            if isinstance(raw.get("glytoucan"), dict)
            else None,
            "mass": raw.get("mass"),
            "number_monosaccharides": raw.get("number_monosaccharides"),
            "glycan_type": raw.get("glycan_type"),
            "iupac": raw.get("iupac"),
            "iupac_condensed": raw.get("iupac_condensed"),
            "wurcs": raw.get("wurcs"),
            "composition": raw.get("composition", []),
            "classification": [
                {
                    "type": item.get("type", {}).get("name") if isinstance(item.get("type"), dict) else None,
                    "subtype": item.get("subtype", {}).get("name") if isinstance(item.get("subtype"), dict) else None,
                }
                for item in raw.get("classification", [])
                if isinstance(item, dict)
            ],
        },
        "counts": {
            "species": len(species) if isinstance(species, list) else 0,
            "glycoproteins": len(glycoproteins) if isinstance(glycoproteins, list) else 0,
            "enzymes": len(enzymes) if isinstance(enzymes, list) else 0,
            "publications": len(publications) if isinstance(publications, list) else 0,
        },
        "species": related_records(
            species,
            {"name": "name", "common_name": "common_name", "taxid": "taxid"},
        ),
        "glycoproteins": related_records(
            glycoproteins,
            {
                "uniprot_accession": "uniprot_canonical_ac",
                "protein_name": "protein_name",
                "gene_name": "gene_name",
                "position": "start_pos",
                "residue": "residue",
                "taxid": "tax_id",
                "species": "tax_name",
            },
        ),
        "enzymes": related_records(
            enzymes,
            {
                "uniprot_accession": "uniprot_canonical_ac",
                "protein_name": "protein_name",
                "gene_name": "gene",
                "taxid": "tax_id",
                "species": "tax_name",
            },
        ),
        "publications": [
            {
                "title": item.get("title"),
                "journal": item.get("journal"),
                "date": item.get("date"),
                "authors": item.get("authors"),
                "references": _format_glygen_evidence(item.get("reference", []), max_evidence),
            }
            for item in publications[:max_results]
            if isinstance(item, dict)
        ],
        "notes": [
            "GlyGen integrates records from multiple databases; follow each evidence link for provenance.",
            "Associations are source records, not predictions or treatment recommendations.",
        ],
    }
    truncated_sections = [
        name
        for name, items in (
            ("species", species),
            ("glycoproteins", glycoproteins),
            ("enzymes", enzymes),
            ("publications", publications),
        )
        if isinstance(items, list) and len(items) > max_results
    ]
    if truncated_sections:
        glycan_result["notes"].append(
            f"Returned at most {max_results} records in truncated sections: {', '.join(truncated_sections)}."
        )
    return glycan_result
