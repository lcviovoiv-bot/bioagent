"""P2 upstream literature extension tools for BioAgent biomni-worker.

Backported cleanly outside `upstream/biomni/` (preserving `SOURCE.lock.json`)
from upstream Biomni open PRs:
- #335: query_europe_pmc (Europe PMC REST API)
- #336: query_openalex (OpenAlex Works API)
- #337: query_crossref (Crossref Works API)
- #338: query_unpaywall (Unpaywall v2 API)
- #339: query_semantic_scholar (Semantic Scholar Graph API)
- #340: query_biorxiv_medrxiv (bioRxiv / medRxiv Details API)
- #341: query_pubtator (NCBI PubTator 3 BioC JSON API)
- #356: firecrawl_search, firecrawl_scrape (Firecrawl v2 API, keyless or keyed)
"""

from __future__ import annotations

import os
import re
import time
from datetime import date, timedelta
from html.parser import HTMLParser
from typing import Any

import requests

_DEFAULT_TIMEOUT = 30
_FIRECRAWL_API_URL = "https://api.firecrawl.dev/v2"


class _TagStripper(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._parts: list[str] = []

    def handle_data(self, data: str) -> None:
        self._parts.append(data)

    def get_text(self) -> str:
        return re.sub(r"\s+", " ", " ".join(self._parts)).strip()


def _strip_markup(text: str) -> str:
    try:
        from bs4 import BeautifulSoup  # type: ignore[import-not-found]

        return BeautifulSoup(text, "html.parser").get_text(" ", strip=True)
    except ModuleNotFoundError:
        parser = _TagStripper()
        parser.feed(text)
        parser.close()
        return parser.get_text()


# --------------------------------------------------------------------------- #
# #335: Europe PMC
# --------------------------------------------------------------------------- #
def _extract_europe_pmc_records(payload: dict) -> list[dict]:
    result_list = payload.get("resultList", {}).get("result", [])
    if isinstance(result_list, list):
        return [record for record in result_list if isinstance(record, dict)]
    return []


def _simplify_europe_pmc_query(query: str, retry_index: int) -> str:
    parts = query.split()
    if len(parts) > retry_index:
        return " ".join(parts[:-retry_index])
    return query


def _format_europe_pmc_record(record: dict) -> str:
    title = record.get("title") or "N/A"
    abstract = record.get("abstractText") or "No abstract available."
    journal_info = record.get("journalInfo") or {}
    journal_obj = journal_info.get("journal") if isinstance(journal_info, dict) else {}
    journal = (
        record.get("journalTitle")
        or record.get("journalAbbreviation")
        or (journal_obj.get("title") if isinstance(journal_obj, dict) else None)
        or (journal_obj.get("isoabbreviation") if isinstance(journal_obj, dict) else None)
        or "N/A"
    )
    return f"Title: {title}\nAbstract: {abstract}\nJournal: {journal}"


def _search_europe_pmc(query: str, page_size: int = 25, session: requests.Session | None = None) -> list[dict]:
    active_session = session or requests.Session()
    response = active_session.get(
        "https://www.ebi.ac.uk/europepmc/webservices/rest/search",
        params={
            "query": query,
            "format": "json",
            "resultType": "core",
            "pageSize": page_size,
        },
        timeout=_DEFAULT_TIMEOUT,
    )
    response.raise_for_status()
    return _extract_europe_pmc_records(response.json())


def query_europe_pmc(query: str, max_papers: int = 10, max_retries: int = 3) -> str:
    """Query Europe PMC for papers based on the provided search query."""
    try:
        search_query = query.strip()
        if not search_query:
            return "Error querying Europe PMC: Query must not be empty."

        page_size = max(1, int(max_papers))
        retries = max(0, int(max_retries))
        records = _search_europe_pmc(search_query, page_size=page_size)

        retry_count = 0
        while not records and retry_count < retries:
            retry_count += 1
            search_query = _simplify_europe_pmc_query(search_query, retry_count)
            time.sleep(1)
            records = _search_europe_pmc(search_query, page_size=page_size)

        if records:
            return "\n\n".join(_format_europe_pmc_record(record) for record in records[:page_size])
        return "No papers found on Europe PMC after multiple query attempts."
    except requests.RequestException as e:
        return f"Error querying Europe PMC: {e}"
    except ValueError as e:
        return f"Error querying Europe PMC: {e}"


# --------------------------------------------------------------------------- #
# #336: OpenAlex
# --------------------------------------------------------------------------- #
def _extract_openalex_records(payload: dict) -> list[dict]:
    results = payload.get("results", [])
    if isinstance(results, list):
        return [record for record in results if isinstance(record, dict)]
    return []


def _simplify_openalex_query(query: str, retry_index: int) -> str:
    parts = query.split()
    if len(parts) > retry_index:
        return " ".join(parts[:-retry_index])
    return query


def _extract_openalex_abstract(record: dict) -> str:
    abstract_index = record.get("abstract_inverted_index")
    if not isinstance(abstract_index, dict) or not abstract_index:
        return "No abstract available."

    indexed_terms: list[tuple[int, str]] = []
    for term, positions in abstract_index.items():
        if not isinstance(term, str) or not isinstance(positions, list):
            continue
        for position in positions:
            if isinstance(position, int):
                indexed_terms.append((position, term))

    if not indexed_terms:
        return "No abstract available."

    indexed_terms.sort(key=lambda item: item[0])
    return " ".join(term for _, term in indexed_terms)


def _format_openalex_record(record: dict) -> str:
    title = record.get("title") or "N/A"
    abstract = _extract_openalex_abstract(record)
    primary_location = record.get("primary_location") or {}
    source = primary_location.get("source") or {}
    journal = source.get("display_name") or primary_location.get("raw_source_name") or "N/A"
    return f"Title: {title}\nAbstract: {abstract}\nJournal: {journal}"


def _search_openalex(query: str, page_size: int = 25, session: requests.Session | None = None) -> list[dict]:
    active_session = session or requests.Session()
    response = active_session.get(
        "https://api.openalex.org/works",
        params={
            "search": query,
            "per_page": page_size,
            "select": "id,title,abstract_inverted_index,primary_location",
        },
        timeout=_DEFAULT_TIMEOUT,
    )
    response.raise_for_status()
    return _extract_openalex_records(response.json())


def query_openalex(query: str, max_papers: int = 10, max_retries: int = 3) -> str:
    """Query OpenAlex for papers based on the provided search query."""
    try:
        search_query = query.strip()
        if not search_query:
            return "Error querying OpenAlex: Query must not be empty."

        page_size = max(1, min(int(max_papers), 100))
        retries = max(0, int(max_retries))
        records = _search_openalex(search_query, page_size=page_size)

        retry_count = 0
        while not records and retry_count < retries:
            retry_count += 1
            search_query = _simplify_openalex_query(search_query, retry_count)
            time.sleep(1)
            records = _search_openalex(search_query, page_size=page_size)

        if records:
            return "\n\n".join(_format_openalex_record(record) for record in records[:page_size])
        return "No papers found on OpenAlex after multiple query attempts."
    except requests.RequestException as e:
        return f"Error querying OpenAlex: {e}"
    except ValueError as e:
        return f"Error querying OpenAlex: {e}"


# --------------------------------------------------------------------------- #
# #337: Crossref
# --------------------------------------------------------------------------- #
def _extract_crossref_records(payload: dict) -> list[dict]:
    items = payload.get("message", {}).get("items", [])
    if isinstance(items, list):
        return [record for record in items if isinstance(record, dict)]
    return []


def _simplify_crossref_query(query: str, retry_index: int) -> str:
    parts = query.split()
    if len(parts) > retry_index:
        return " ".join(parts[:-retry_index])
    return query


def _get_first_crossref_value(value: Any) -> str:
    if isinstance(value, list) and value:
        return str(value[0])
    if isinstance(value, str):
        return value
    return "N/A"


def _format_crossref_record(record: dict) -> str:
    title = _get_first_crossref_value(record.get("title"))
    abstract = record.get("abstract") or "No abstract available."
    if abstract != "No abstract available.":
        abstract = _strip_markup(abstract)
    journal = _get_first_crossref_value(record.get("container-title"))
    return f"Title: {title}\nAbstract: {abstract}\nJournal: {journal}"


def _search_crossref(query: str, page_size: int = 25, session: requests.Session | None = None) -> list[dict]:
    active_session = session or requests.Session()
    params: dict[str, Any] = {
        "query": query,
        "rows": page_size,
        "select": "DOI,title,abstract,container-title",
    }
    mailto = os.getenv("CROSSREF_MAILTO")
    if mailto:
        params["mailto"] = mailto

    response = active_session.get(
        "https://api.crossref.org/works",
        params=params,
        timeout=_DEFAULT_TIMEOUT,
    )
    response.raise_for_status()
    return _extract_crossref_records(response.json())


def query_crossref(query: str, max_papers: int = 10, max_retries: int = 3) -> str:
    """Query Crossref for papers based on the provided search query."""
    try:
        search_query = query.strip()
        if not search_query:
            return "Error querying Crossref: Query must not be empty."

        page_size = max(1, int(max_papers))
        retries = max(0, int(max_retries))
        records = _search_crossref(search_query, page_size=page_size)

        retry_count = 0
        while not records and retry_count < retries:
            retry_count += 1
            search_query = _simplify_crossref_query(search_query, retry_count)
            time.sleep(1)
            records = _search_crossref(search_query, page_size=page_size)

        if records:
            return "\n\n".join(_format_crossref_record(record) for record in records[:page_size])
        return "No papers found on Crossref after multiple query attempts."
    except requests.RequestException as e:
        return f"Error querying Crossref: {e}"
    except ValueError as e:
        return f"Error querying Crossref: {e}"


# --------------------------------------------------------------------------- #
# #338: Unpaywall
# --------------------------------------------------------------------------- #
def _format_unpaywall_record(record: dict) -> str:
    title = record.get("title") or "N/A"
    doi = record.get("doi") or "N/A"
    journal = record.get("journal_name") or "N/A"
    is_oa = record.get("is_oa")
    open_access = "Yes" if is_oa is True else "No" if is_oa is False else "N/A"
    oa_status = record.get("oa_status") or "N/A"
    best_location = record.get("best_oa_location") or {}
    best_oa_url = best_location.get("url_for_pdf") or best_location.get("url_for_landing_page") or "N/A"
    license_name = best_location.get("license") or "N/A"
    return (
        f"Title: {title}\n"
        f"DOI: {doi}\n"
        f"Journal: {journal}\n"
        f"Open Access: {open_access}\n"
        f"OA Status: {oa_status}\n"
        f"Best OA URL: {best_oa_url}\n"
        f"License: {license_name}"
    )


def _search_unpaywall(doi: str, email: str, session: requests.Session | None = None) -> dict:
    active_session = session or requests.Session()
    response = active_session.get(
        f"https://api.unpaywall.org/v2/{doi}",
        params={"email": email},
        timeout=_DEFAULT_TIMEOUT,
    )
    response.raise_for_status()
    payload = response.json()
    if isinstance(payload, dict):
        return payload
    return {}


def query_unpaywall(doi: str, email: str | None = None) -> str:
    """Query Unpaywall for open-access status and full-text locations for a DOI."""
    try:
        search_doi = doi.strip()
        if not search_doi:
            return "Error querying Unpaywall: DOI must not be empty."

        contact_email = email or os.getenv("UNPAYWALL_EMAIL")
        if not contact_email:
            return "Error querying Unpaywall: Set UNPAYWALL_EMAIL or pass email."

        record = _search_unpaywall(search_doi, contact_email)
        if record:
            return _format_unpaywall_record(record)
        return "No record found on Unpaywall."
    except requests.RequestException as e:
        return f"Error querying Unpaywall: {e}"
    except ValueError as e:
        return f"Error querying Unpaywall: {e}"


# --------------------------------------------------------------------------- #
# #339: Semantic Scholar
# --------------------------------------------------------------------------- #
def _extract_semantic_scholar_records(payload: dict) -> list[dict]:
    data = payload.get("data", [])
    if isinstance(data, list):
        return [record for record in data if isinstance(record, dict)]
    return []


def _simplify_semantic_scholar_query(query: str, retry_index: int) -> str:
    parts = query.split()
    if len(parts) > retry_index:
        return " ".join(parts[:-retry_index])
    return query


def _format_semantic_scholar_record(record: dict) -> str:
    title = record.get("title") or "N/A"
    abstract = record.get("abstract") or "No abstract available."
    journal = record.get("venue") or "N/A"
    return f"Title: {title}\nAbstract: {abstract}\nJournal: {journal}"


def _search_semantic_scholar(query: str, page_size: int = 25, session: requests.Session | None = None) -> list[dict]:
    active_session = session or requests.Session()
    headers: dict[str, str] = {}
    api_key = os.getenv("SEMANTIC_SCHOLAR_API_KEY")
    if api_key:
        headers["x-api-key"] = api_key

    response = active_session.get(
        "https://api.semanticscholar.org/graph/v1/paper/search",
        params={
            "query": query,
            "limit": page_size,
            "fields": "title,abstract,venue",
        },
        headers=headers,
        timeout=_DEFAULT_TIMEOUT,
    )
    response.raise_for_status()
    return _extract_semantic_scholar_records(response.json())


def query_semantic_scholar(query: str, max_papers: int = 10, max_retries: int = 3) -> str:
    """Query Semantic Scholar for papers based on the provided search query."""
    try:
        search_query = query.strip()
        if not search_query:
            return "Error querying Semantic Scholar: Query must not be empty."

        page_size = max(1, int(max_papers))
        retries = max(0, int(max_retries))
        records = _search_semantic_scholar(search_query, page_size=page_size)

        retry_count = 0
        while not records and retry_count < retries:
            retry_count += 1
            search_query = _simplify_semantic_scholar_query(search_query, retry_count)
            time.sleep(1)
            records = _search_semantic_scholar(search_query, page_size=page_size)

        if records:
            return "\n\n".join(_format_semantic_scholar_record(record) for record in records[:page_size])
        return "No papers found on Semantic Scholar after multiple query attempts."
    except requests.RequestException as e:
        return f"Error querying Semantic Scholar: {e}"
    except ValueError as e:
        return f"Error querying Semantic Scholar: {e}"


# --------------------------------------------------------------------------- #
# #340: bioRxiv / medRxiv
# --------------------------------------------------------------------------- #
def _extract_biorxiv_medrxiv_records(payload: dict) -> list[dict]:
    collection = payload.get("collection", [])
    if isinstance(collection, list):
        return [record for record in collection if isinstance(record, dict)]
    return []


def _get_biorxiv_medrxiv_total(payload: dict) -> int | None:
    messages = payload.get("messages", [])
    if isinstance(messages, list) and messages:
        try:
            return int(messages[0].get("total"))
        except (TypeError, ValueError):
            return None
    return None


def _format_biorxiv_medrxiv_record(record: dict) -> str:
    title = record.get("title") or "N/A"
    abstract = record.get("abstract") or "No abstract available."
    journal = record.get("server") or record.get("journal") or "N/A"
    doi = record.get("doi") or "N/A"
    posted = record.get("date") or "N/A"
    category = record.get("category") or "N/A"
    url = record.get("jatsxml") or record.get("link") or (f"https://doi.org/{doi}" if doi != "N/A" else "N/A")
    return (
        f"Title: {title}\n"
        f"Abstract: {abstract}\n"
        f"Journal: {journal}\n"
        f"DOI: {doi}\n"
        f"Posted: {posted}\n"
        f"Category: {category}\n"
        f"URL: {url}"
    )


def _biorxiv_medrxiv_record_matches(record: dict, terms: list[str], category: str) -> bool:
    if category != "all" and (record.get("category") or "").lower() != category:
        return False
    if not terms:
        return True
    text = " ".join(
        str(record.get(field) or "") for field in ("title", "abstract", "authors", "category", "doi")
    ).lower()
    return all(term in text for term in terms)


def _search_biorxiv_medrxiv(
    query: str,
    server: str = "biorxiv",
    max_papers: int = 10,
    days_back: int = 30,
    category: str = "all",
    session: requests.Session | None = None,
) -> list[dict]:
    active_session = session or requests.Session()
    today = date.today()
    start_date = today - timedelta(days=max(1, int(days_back)))
    interval = f"{start_date.isoformat()}/{today.isoformat()}"
    cursor = 0
    results: list[dict] = []
    terms = [term.lower() for term in query.split() if term.strip()]
    normalized_category = category.strip().lower() or "all"

    while len(results) < max_papers:
        response = active_session.get(
            f"https://api.biorxiv.org/details/{server}/{interval}/{cursor}/json",
            timeout=_DEFAULT_TIMEOUT,
        )
        response.raise_for_status()
        payload = response.json()
        records = _extract_biorxiv_medrxiv_records(payload)
        if not records:
            break
        total = _get_biorxiv_medrxiv_total(payload)

        for record in records:
            if _biorxiv_medrxiv_record_matches(record, terms, normalized_category):
                results.append(record)
                if len(results) >= max_papers:
                    break

        cursor += len(records)
        if total is not None and cursor >= total:
            break

    return results


def query_biorxiv_medrxiv(
    query: str,
    max_papers: int = 10,
    server: str = "biorxiv",
    days_back: int = 30,
    category: str = "all",
) -> str:
    """Query bioRxiv or medRxiv for recent preprints based on the provided search query."""
    try:
        search_query = query.strip()
        if not search_query:
            return "Error querying bioRxiv/medRxiv: Query must not be empty."

        normalized_server = server.strip().lower()
        if normalized_server not in {"biorxiv", "medrxiv"}:
            return 'Error querying bioRxiv/medRxiv: Server must be "biorxiv" or "medrxiv".'

        page_size = max(1, int(max_papers))
        records = _search_biorxiv_medrxiv(
            search_query,
            server=normalized_server,
            max_papers=page_size,
            days_back=days_back,
            category=category,
        )

        if records:
            return "\n\n".join(_format_biorxiv_medrxiv_record(record) for record in records[:page_size])
        return "No preprints found on bioRxiv/medRxiv."
    except requests.RequestException as e:
        return f"Error querying bioRxiv/medRxiv: {e}"
    except ValueError as e:
        return f"Error querying bioRxiv/medRxiv: {e}"


# --------------------------------------------------------------------------- #
# #341: PubTator 3
# --------------------------------------------------------------------------- #
def _extract_pubtator_documents(payload: dict) -> list[dict]:
    documents = payload.get("PubTator3", [])
    if isinstance(documents, list):
        return [document for document in documents if isinstance(document, dict)]
    return []


def _get_pubtator_passage_text(document: dict, passage_type: str) -> str:
    for passage in document.get("passages", []):
        if passage.get("infons", {}).get("type") == passage_type:
            return passage.get("text") or ""
    return ""


def _extract_pubtator_annotations(document: dict) -> list[dict]:
    annotations: list[dict] = []
    for passage in document.get("passages", []):
        passage_type = passage.get("infons", {}).get("type") or "passage"
        for annotation in passage.get("annotations", []):
            if isinstance(annotation, dict):
                annotations.append({**annotation, "passage_type": passage_type})
    return annotations


def _format_pubtator_annotation(annotation: dict) -> str:
    infons = annotation.get("infons", {})
    text = annotation.get("text") or "N/A"
    annotation_type = infons.get("type") or infons.get("biotype") or "N/A"
    normalized_name = infons.get("name") or text
    normalized_id = infons.get("identifier") or infons.get("normalized_id") or "N/A"
    database = infons.get("database") or "N/A"
    passage_type = annotation.get("passage_type") or "N/A"
    return (
        f"- {text} ({annotation_type})"
        f" | Normalized: {normalized_name}"
        f" | ID: {normalized_id}"
        f" | Database: {database}"
        f" | Passage: {passage_type}"
    )


def _format_pubtator_document(document: dict, max_annotations: int = 20) -> str:
    pmid = document.get("pmid") or document.get("id") or "N/A"
    pmcid = document.get("pmcid") or "N/A"
    title = _get_pubtator_passage_text(document, "title") or "N/A"
    journal = document.get("journal") or document.get("meta", {}).get("journal") or "N/A"
    year = document.get("meta", {}).get("year") or document.get("date", "")[:4] or "N/A"
    annotations = _extract_pubtator_annotations(document)
    formatted_annotations = [_format_pubtator_annotation(annotation) for annotation in annotations[:max_annotations]]
    annotation_text = "\n".join(formatted_annotations) if formatted_annotations else "No annotations found."
    return (
        f"PMID: {pmid}\n"
        f"PMCID: {pmcid}\n"
        f"Title: {title}\n"
        f"Journal: {journal}\n"
        f"Year: {year}\n"
        f"Annotations Returned: {len(formatted_annotations)} of {len(annotations)}\n"
        f"Annotations:\n{annotation_text}"
    )


def _search_pubtator(pmid: str, session: requests.Session | None = None) -> list[dict]:
    active_session = session or requests.Session()
    response = active_session.get(
        "https://www.ncbi.nlm.nih.gov/research/pubtator3-api/publications/export/biocjson",
        params={"pmids": pmid},
        timeout=_DEFAULT_TIMEOUT,
    )
    response.raise_for_status()
    return _extract_pubtator_documents(response.json())


def query_pubtator(pmid: str, max_annotations: int = 20) -> str:
    """Query PubTator 3 for biomedical entity annotations for a PubMed identifier."""
    try:
        search_pmid = pmid.strip()
        if not search_pmid:
            return "Error querying PubTator: PMID must not be empty."
        if not search_pmid.isdigit():
            return "Error querying PubTator: PMID must contain only digits."

        annotation_count = max(1, int(max_annotations))
        documents = _search_pubtator(search_pmid)
        if documents:
            return "\n\n".join(_format_pubtator_document(document, annotation_count) for document in documents)
        return "No PubTator annotations found."
    except requests.RequestException as e:
        return f"Error querying PubTator: {e}"
    except ValueError as e:
        return f"Error querying PubTator: {e}"


# --------------------------------------------------------------------------- #
# #356: Firecrawl search & scrape
# --------------------------------------------------------------------------- #
def _firecrawl_request(endpoint: str, payload: dict, timeout: int = 120) -> dict | str:
    headers = {"Content-Type": "application/json"}
    api_key = os.getenv("FIRECRAWL_API_KEY")
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    try:
        response = requests.post(f"{_FIRECRAWL_API_URL}/{endpoint}", headers=headers, json=payload, timeout=timeout)
    except requests.exceptions.RequestException as e:
        return f"Error reaching the Firecrawl API: {str(e)}"

    try:
        body = response.json()
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}

    if response.status_code == 429 and not api_key:
        reason = body.get("reason") or "rate limit"
        retry = body.get("retry_after_seconds")
        wait = f"Retry in about {retry} seconds" if isinstance(retry, int) else "Retry later"
        return (
            f"Firecrawl keyless limit reached for this IP address ({reason}). {wait}, "
            "or set FIRECRAWL_API_KEY for higher limits."
        )
    if response.status_code == 401:
        return "Firecrawl rejected FIRECRAWL_API_KEY (401 Unauthorized). Check the key or unset it to use the keyless tier."
    if not body.get("success", False):
        error = str(body.get("error") or response.text[:300] or "no error message")
        if api_key:
            error = error.replace(api_key, "[REDACTED]")
        status = "" if response.status_code == 200 else f" (HTTP {response.status_code})"
        return f"Firecrawl API error{status}: {error}"
    return body


def firecrawl_search(query: str, num_results: int = 5, scrape_content: bool = False) -> str:
    """Search the web with the Firecrawl Search API and return formatted results."""
    if not isinstance(query, str) or not query.strip():
        return "Error: query must be a non-empty string."
    try:
        limit = max(1, min(int(num_results), 20))
    except (TypeError, ValueError):
        return f"Error: num_results must be an integer, got {num_results!r}."

    per_result_chars = 4000
    total_content_chars = 20000

    payload: dict[str, Any] = {
        "query": query,
        "limit": limit,
        "sources": ["web"],
        "highlights": False,
    }
    if scrape_content:
        payload["scrapeOptions"] = {"formats": ["markdown"], "onlyMainContent": True}

    body = _firecrawl_request("search", payload)
    if isinstance(body, str):
        return body

    data = body.get("data")
    results = data.get("web") if isinstance(data, dict) else None
    if not isinstance(results, list) or not results:
        return "No results found on Firecrawl search."

    results_string = ""
    for res in results:
        if not isinstance(res, dict):
            continue
        metadata = res.get("metadata")
        metadata = metadata if isinstance(metadata, dict) else {}
        title = res.get("title") or metadata.get("title") or ""
        url = res.get("url") or metadata.get("sourceURL") or ""
        description = res.get("description") or metadata.get("description") or ""

        results_string += f"Title: {title}\nURL: {url}\nDescription: {description}\n"

        markdown = res.get("markdown")
        markdown = markdown.strip() if isinstance(markdown, str) else ""
        if scrape_content and markdown and total_content_chars > 0:
            cap = min(per_result_chars, total_content_chars)
            if len(markdown) > cap:
                markdown = markdown[:cap] + "\n[... truncated ...]"
            total_content_chars -= min(len(markdown), cap)
            results_string += f"Content:\n{markdown}\n"

        results_string += "\n"

    return results_string or "No results found on Firecrawl search."


def firecrawl_scrape(url: str, only_main_content: bool = True, max_chars: int = 20000) -> str:
    """Extract the content of a webpage or PDF as markdown using the Firecrawl Scrape API."""
    if not isinstance(url, str) or not url.strip():
        return "Error: url must be a non-empty string."
    try:
        max_chars = max(0, int(max_chars))
    except (TypeError, ValueError):
        return f"Error: max_chars must be an integer, got {max_chars!r}."

    payload = {"url": url, "formats": ["markdown"], "onlyMainContent": bool(only_main_content)}

    body = _firecrawl_request("scrape", payload)
    if isinstance(body, str):
        return f"Error scraping {url}: {body}"

    data = body.get("data")
    data = data if isinstance(data, dict) else {}
    metadata = data.get("metadata")
    metadata = metadata if isinstance(metadata, dict) else {}
    status = metadata.get("statusCode")
    if isinstance(status, int) and status >= 400:
        return f"Error scraping {url}: the page returned HTTP {status}."

    markdown = data.get("markdown")
    markdown = markdown.strip() if isinstance(markdown, str) else ""
    if not markdown:
        return f"Firecrawl returned no text content for {url}."

    if max_chars and len(markdown) > max_chars:
        markdown = markdown[:max_chars] + "\n[... truncated ...]"

    return markdown
