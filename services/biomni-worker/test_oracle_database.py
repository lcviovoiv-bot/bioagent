"""Domain oracle suite: database (offline `get_hpo_names` + mocked HTTP contracts for all 9 native DB tools).

All tests run with `network_disabled()` so zero real network traffic can occur.
Mocked HTTP cases record `parity="mocked"` (lifts `runnable`, never `validated`).
`get_hpo_names` executes real local OBO parsing against both the pinned upstream
implementation and `offline_tools.get_hpo_names`.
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

import offline_tools as offline  # noqa: E402
import record_oracle_receipts as ror  # noqa: E402


def _make_database_stubs() -> dict[str, types.ModuleType]:
    lc = types.ModuleType("langchain_core")
    lc.__path__ = []
    lc_msg = types.ModuleType("langchain_core.messages")
    lc_msg.HumanMessage = lambda content="": types.SimpleNamespace(content=content)
    lc_msg.SystemMessage = lambda content="": types.SimpleNamespace(content=content)
    lc_cb = types.ModuleType("langchain_core.callbacks")
    lc_cb.BaseCallbackHandler = object
    lc.messages = lc_msg
    lc.callbacks = lc_cb

    biomni_llm = types.ModuleType("biomni.llm")
    biomni_llm.get_llm = lambda *a, **k: None

    biomni_utils = types.ModuleType("biomni.utils")
    biomni_utils.parse_hpo_obo = offline.parse_hpo_obo

    tqdm_mod = types.ModuleType("tqdm")
    tqdm_mod.tqdm = lambda iterable=None, **_kw: iterable
    return {
        "langchain_core": lc,
        "langchain_core.messages": lc_msg,
        "langchain_core.callbacks": lc_cb,
        "biomni.llm": biomni_llm,
        "biomni.utils": biomni_utils,
        "tqdm": tqdm_mod,
    }


def _mock_resp(payload=None, *, text: str = "", status_code: int = 200):
    resp = MagicMock()
    resp.status_code = status_code
    resp.text = text
    if payload is None and text:
        resp.json.side_effect = ValueError("plain text")
    else:
        resp.json.return_value = payload
    resp.raise_for_status.return_value = None
    return resp


def _run_hpo_mirror_and_upstream(tmpdir: Path) -> None:
    obo_path = tmpdir / "hp.obo"
    obo_path.write_text(
        "[Term]\n"
        "id: HP:0000001\n"
        "name: All\n\n"
        "[Term]\n"
        "id: HP:0001250\n"
        "name: Seizure\n",
        encoding="utf-8",
    )
    mirror_res = offline.get_hpo_names(["HP:0001250", "HP:9999999"], data_lake_path=str(tmpdir))
    assert mirror_res == ["Seizure", "Unknown term: HP:9999999"], mirror_res
    mod = ror._load_upstream_for_case("database", _make_database_stubs())
    upstream_res = mod.get_hpo_names(["HP:0001250", "HP:9999999"], data_lake_path=str(tmpdir))
    assert upstream_res == mirror_res, f"mismatch: {upstream_res} != {mirror_res}"


def _make_db_mock_runner(func_name: str, kwargs: dict, payload, *, text: str = "", method: str = "get"):
    def _runner(_tmpdir: Path) -> None:
        mod = ror._load_upstream_for_case("database", _make_database_stubs())
        fn = getattr(mod, func_name)
        resp = _mock_resp(payload, text=text)
        with patch.object(mod.requests, method, return_value=resp):
            out = fn(**kwargs)
        assert out is not None, f"{func_name} returned None"
        if isinstance(out, dict):
            assert out.get("success") is True or "result" in out or "error" not in out, f"unexpected {func_name}: {out}"
    return _runner


MOCKED_CASES = [
    {
        "id": "database-get-hpo-names-local-obo",
        "module": "database",
        "function": "get_hpo_names",
        "run_fn": _run_hpo_mirror_and_upstream,
    },
    {
        "id": "database-query-uniprot-mocked",
        "module": "database",
        "function": "query_uniprot",
        "run_fn": _make_db_mock_runner(
            "query_uniprot",
            {"endpoint": "https://rest.uniprot.org/uniprotkb/P04637"},
            {"primaryAccession": "P04637", "uniProtkbId": "P53_HUMAN"},
        ),
    },
    {
        "id": "database-query-alphafold-mocked",
        "module": "database",
        "function": "query_alphafold",
        "run_fn": _make_db_mock_runner(
            "query_alphafold",
            {"uniprot_id": "P04637", "endpoint": "prediction"},
            [{"entryId": "AF-P04637-F1", "uniprotAccession": "P04637"}],
        ),
    },
    {
        "id": "database-query-interpro-mocked",
        "module": "database",
        "function": "query_interpro",
        "run_fn": _make_db_mock_runner(
            "query_interpro",
            {"endpoint": "/protein/uniprot/P04637"},
            {"metadata": {"accession": "P04637", "name": "Cellular tumor antigen p53"}},
        ),
    },
    {
        "id": "database-query-pdb-mocked",
        "module": "database",
        "function": "query_pdb",
        "run_fn": _make_db_mock_runner(
            "query_pdb",
            {
                "query": {
                    "query": {"type": "terminal", "service": "full_text", "parameters": {"value": "1TUP"}},
                    "return_type": "entry",
                },
                "max_results": 2,
            },
            {"result_set": [{"identifier": "1TUP", "score": 1.0}], "total_count": 1},
            method="post",
        ),
    },
    {
        "id": "database-query-kegg-mocked",
        "module": "database",
        "function": "query_kegg",
        "run_fn": _make_db_mock_runner(
            "query_kegg",
            {"prompt": "", "endpoint": "/find/pathway/glycolysis"},
            None,
            text="path:map00010\tGlycolysis / Gluconeogenesis\n",
        ),
    },
    {
        "id": "database-query-stringdb-mocked",
        "module": "database",
        "function": "query_stringdb",
        "run_fn": _make_db_mock_runner(
            "query_stringdb",
            {"endpoint": "https://string-db.org/api/json/network?identifiers=TP53&species=9606"},
            [{"preferredName_A": "TP53", "preferredName_B": "MDM2", "score": 0.999}],
        ),
    },
    {
        "id": "database-query-clinvar-mocked",
        "module": "database",
        "function": "query_clinvar",
        "run_fn": _make_db_mock_runner(
            "query_clinvar",
            {"search_term": "BRCA1", "max_results": 2},
            {"esearchresult": {"count": "1", "idlist": ["17661"]}},
        ),
    },
    {
        "id": "database-query-dbsnp-mocked",
        "module": "database",
        "function": "query_dbsnp",
        "run_fn": _make_db_mock_runner(
            "query_dbsnp",
            {"search_term": "rs121913529", "max_results": 2},
            {"esearchresult": {"count": "1", "idlist": ["121913529"]}},
        ),
    },
    {
        "id": "database-query-geo-mocked",
        "module": "database",
        "function": "query_geo",
        "run_fn": _make_db_mock_runner(
            "query_geo",
            {"search_term": "GSE12345", "max_results": 2},
            {"esearchresult": {"count": "1", "idlist": ["200012345"]}},
        ),
    },
]


class DatabaseDomainOracleTests(unittest.TestCase):
    def test_all_mocked_and_hpo_cases(self) -> None:
        for case in MOCKED_CASES:
            with self.subTest(case=case["id"]):
                outcome = ror.run_mocked_case(case)
                self.assertEqual(outcome["status"], "pass", outcome["detail"])


if __name__ == "__main__":
    unittest.main()
