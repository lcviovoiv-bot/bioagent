"""Domain oracle suite: literature (mocked HTTP contracts for all 4 native + scholar tools).

All tests execute with `network_disabled()` and deterministic mocked HTTP
responses, verifying parsing and error handling without touching the network.
"""

from __future__ import annotations

import sys
import types
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

WORKER_DIR = Path(__file__).resolve().parent
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

import record_oracle_receipts as ror  # noqa: E402


def _make_literature_stubs() -> dict[str, types.ModuleType]:
    pypdf2 = types.ModuleType("PyPDF2")

    class _FakePage:
        def extract_text(self) -> str:
            return "Synthetic PDF body text about TP53 tumor suppression."

    class _FakePdfReader:
        def __init__(self, _stream) -> None:
            self.pages = [_FakePage()]

    pypdf2.PdfReader = _FakePdfReader

    gsearch = types.ModuleType("googlesearch")
    gsearch.search = lambda *a, **k: iter([])

    arxiv_mod = types.ModuleType("arxiv")

    class _FakeArxivPaper:
        title = "Foundation Models for Single-Cell Biology"
        summary = "Transformer architecture trained on 50M cells."

    class _FakeArxivClient:
        def results(self, _search):
            return [_FakeArxivPaper()]

    class _FakeArxivSearch:
        def __init__(self, query="", max_results=10, **_kw) -> None:
            self.query = query
            self.max_results = max_results

    arxiv_mod.Client = _FakeArxivClient
    arxiv_mod.Search = _FakeArxivSearch
    arxiv_mod.SortCriterion = types.SimpleNamespace(Relevance="relevance", SubmittedDate="submittedDate")

    pymed = types.ModuleType("pymed")

    class _FakeArticle:
        title = "CRISPR base editing in vivo"
        abstract = "Efficient correction of pathogenic point mutations."
        journal = "Nature"

    class _FakePubMed:
        def __init__(self, **_kw) -> None:
            pass

        def query(self, _q, max_results=10):
            return [_FakeArticle()]

    pymed.PubMed = _FakePubMed

    scholarly = types.ModuleType("scholarly")
    scholarly.ProxyGenerator = MagicMock
    scholarly.scholarly = types.SimpleNamespace(
        use_proxy=lambda *_a, **_k: None,
        search_pubs=lambda _q: iter(
            [{"bib": {"title": "Biomni Benchmark", "pub_year": "2025", "venue": "bioRxiv", "abstract": "Agent eval."}}]
        ),
    )

    return {
        "PyPDF2": pypdf2,
        "googlesearch": gsearch,
        "arxiv": arxiv_mod,
        "pymed": pymed,
        "scholarly": scholarly,
    }


def _run_pubmed(_tmpdir: Path) -> None:
    stubs = _make_literature_stubs()
    with ror._temporary_module_stubs(stubs):
        mod = ror._load_upstream_for_case("literature", stubs)
        out = mod.query_pubmed("CRISPR base editing", max_papers=3, max_retries=0)
    assert "CRISPR base editing in vivo" in out, out


def _run_arxiv(_tmpdir: Path) -> None:
    stubs = _make_literature_stubs()
    with ror._temporary_module_stubs(stubs):
        mod = ror._load_upstream_for_case("literature", stubs)
        out = mod.query_arxiv("single-cell foundation models", max_papers=3)
    assert "Foundation Models for Single-Cell Biology" in out, out


def _run_scholar(_tmpdir: Path) -> None:
    stubs = _make_literature_stubs()
    with ror._temporary_module_stubs(stubs):
        mod = ror._load_upstream_for_case("literature", stubs)
        out = mod.query_scholar("Biomni Benchmark")
    assert "Biomni Benchmark" in out, out


def _run_extract_url(_tmpdir: Path) -> None:
    stubs = _make_literature_stubs()
    resp = MagicMock()
    resp.status_code = 200
    resp.headers = {"Content-Type": "text/html"}
    resp.text = "<html><body><h1>BRCA1 Study</h1><p>DNA repair mechanism summary.</p></body></html>"
    resp.raise_for_status.return_value = None
    with ror._temporary_module_stubs(stubs):
        mod = ror._load_upstream_for_case("literature", stubs)
        with patch.object(mod.requests, "get", return_value=resp):
            out = mod.extract_url_content("https://example.org/brca1")
    assert "BRCA1 Study" in out and "DNA repair mechanism summary." in out, out


def _run_extract_pdf(_tmpdir: Path) -> None:
    stubs = _make_literature_stubs()
    resp = MagicMock()
    resp.status_code = 200
    resp.content = b"%PDF-1.4 fake bytes"
    resp.raise_for_status.return_value = None
    with ror._temporary_module_stubs(stubs):
        mod = ror._load_upstream_for_case("literature", stubs)
        with patch.object(mod.requests, "get", return_value=resp):
            out = mod.extract_pdf_content("https://example.org/tp53.pdf")
    assert "TP53 tumor suppression" in out, out


MOCKED_CASES = [
    {
        "id": "literature-query-pubmed-mocked",
        "module": "literature",
        "function": "query_pubmed",
        "run_fn": _run_pubmed,
    },
    {
        "id": "literature-query-arxiv-mocked",
        "module": "literature",
        "function": "query_arxiv",
        "run_fn": _run_arxiv,
    },
    {
        "id": "literature-query-scholar-mocked",
        "module": "literature",
        "function": "query_scholar",
        "run_fn": _run_scholar,
    },
    {
        "id": "literature-extract-url-content-mocked",
        "module": "literature",
        "function": "extract_url_content",
        "run_fn": _run_extract_url,
    },
    {
        "id": "literature-extract-pdf-content-mocked",
        "module": "literature",
        "function": "extract_pdf_content",
        "run_fn": _run_extract_pdf,
    },
]


class LiteratureDomainOracleTests(unittest.TestCase):
    def test_all_mocked_cases(self) -> None:
        for case in MOCKED_CASES:
            with self.subTest(case=case["id"]):
                outcome = ror.run_mocked_case(case)
                self.assertEqual(outcome["status"], "pass", outcome["detail"])


if __name__ == "__main__":
    unittest.main()
