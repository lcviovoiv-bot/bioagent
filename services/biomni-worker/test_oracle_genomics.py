"""Domain oracle suite: genomics (native `get_rna_seq_archs4` + 8 A/routed genomics tools).

- `get_rna_seq_archs4`: deterministic mocked contract test with `network_disabled()`.
- 8 genomics tools: honest fail-closed dependency checks (`gget` absent at module import after A01 moved `esm` to lazy import).
"""

from __future__ import annotations

import sys
import types
import unittest
from pathlib import Path

WORKER_DIR = Path(__file__).resolve().parent
if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

import record_oracle_receipts as ror  # noqa: E402


def _make_genomics_stubs() -> dict[str, types.ModuleType]:
    names = ("esm", "gget", "gseapy", "pybiomart", "scanpy", "torch", "tqdm", "biomni.llm")
    stubs: dict[str, types.ModuleType] = {}
    for name in names:
        mod = types.ModuleType(name)
        if name == "tqdm":
            mod.tqdm = lambda iterable=None, **_kw: iterable
        if name == "gget":
            import pandas as pd

            mod.archs4 = lambda gene, which="tissue", **_kw: pd.DataFrame(
                {
                    "id": ["LUNG", "LIVER"],
                    "min": [1.0, 0.5],
                    "q1": [2.0, 1.0],
                    "median": [5.5, 3.2],
                    "q3": [8.0, 5.0],
                    "max": [12.0, 9.0],
                    "gene_symbol": ["MDM2", "CDKN1A"],
                    "pearson_correlation": [0.91, 0.87],
                }
            )
        if name == "biomni.llm":
            mod.get_llm = lambda *a, **k: None
        if name == "pybiomart":
            mod.Dataset = lambda *_a, **_k: None
        stubs[name] = mod
    return stubs


def _run_archs4_mocked(_tmpdir: Path) -> None:
    stubs = _make_genomics_stubs()
    with ror._temporary_module_stubs(stubs):
        mod = ror._load_upstream_for_case("genomics", stubs)
        out = mod.get_rna_seq_archs4("TP53", K=2)
    assert out is not None and "TP53" in str(out), out


_GENOMICS_FAIL_CLOSED_TOOLS = (
    "analyze_chromatin_interactions",
    "analyze_genomic_region_overlap",
    "annotate_celltype_scRNA",
    "create_scvi_embeddings_scRNA",
    "generate_gene_embeddings_with_ESM_models",
    "get_gene_set_enrichment_analysis_supported_database_list",
    "map_to_ima_interpret_scRNA",
    "perform_chipseq_peak_calling_with_macs2",
)

UPSTREAM_CASES = [
    {
        "id": f"genomics-{fn.replace('_', '-')}-esm-fail-closed",
        "module": "genomics",
        "function": fn,
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "gget",
        "kwargs": {},
    }
    for fn in _GENOMICS_FAIL_CLOSED_TOOLS
]

MOCKED_CASES = [
    {
        "id": "genomics-get-rna-seq-archs4-mocked",
        "module": "genomics",
        "function": "get_rna_seq_archs4",
        "run_fn": _run_archs4_mocked,
    },
]


class GenomicsDomainOracleTests(unittest.TestCase):
    def test_all_upstream_cases(self) -> None:
        for case in UPSTREAM_CASES:
            with self.subTest(case=case["id"]):
                outcome = ror.run_upstream_case(case)
                self.assertEqual(outcome["status"], "pass", outcome["detail"])

    def test_all_mocked_cases(self) -> None:
        for case in MOCKED_CASES:
            with self.subTest(case=case["id"]):
                outcome = ror.run_mocked_case(case)
                self.assertEqual(outcome["status"], "pass", outcome["detail"])


if __name__ == "__main__":
    unittest.main()
