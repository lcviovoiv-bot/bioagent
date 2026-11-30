"""Regression tests for the two locally backported upstream fixes in
``upstream/biomni/biomni/tool/database.py``.

Why this does not ``import biomni.tool.database``
-------------------------------------------------
The worker interpreter has no ``requests`` / ``Bio`` / ``langchain_core`` and the
repository never installs the biomni package (see
``tests/biomni-tools/upstream_loader.py`` and
``services/biomni-worker/reviewed_tool.py``). Importing the module would die on
its top-level imports before a single assertion ran.

Instead the two reviewed top-level functions are extracted by name out of the
locked upstream source with ``ast``, compiled, and executed against a minimal
namespace: the real ``os``/``pickle``, plus stubs for the three module-level
helpers the functions call (``_query_rest_api``, ``_query_llm_for_api``,
``_format_query_results``). ``__file__`` points at the real source file so the
``schema_db/*.pkl`` lookups resolve to the vendored pickles.

Because ``requests`` is absent from the namespace, a function that tried to go
online itself would raise ``NameError``; a green direct-path test therefore also
proves the graph/REST helper is the only egress.

Assertions target the three backports:
  * snap-stanford/Biomni#379 -- ``query_gnomad`` loads ``gnomad.pkl`` before
    both branches and sets ``description`` on the prompt path.
  * snap-stanford/Biomni#385 -- ``query_monarch`` forwards the model's
    ``params`` to ``_query_rest_api`` and does not append ``limit`` when the
    model already supplied one.
  * snap-stanford/Biomni#381 -- ``query_paleobiology`` opens the bundled
    ``paleobiology.pkl`` (``pbdb.pkl`` never existed) and the documented
    direct endpoint no longer doubles the ``data1.2`` prefix.

Plus a provenance guard: the ``SOURCE.lock.json`` sha256 must match the
LF-normalised upstream file, so a future hand edit cannot drift silently.
"""

from __future__ import annotations

import ast
import hashlib
import json
import os
import pickle
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SOURCE = REPO / "upstream" / "biomni" / "biomni" / "tool" / "database.py"
LOCK = REPO / "services" / "biomni-worker" / "SOURCE.lock.json"
LOCK_KEY = "biomni/tool/database.py"
GNOMAD_BASE = "https://gnomad.broadinstitute.org/api"
MONARCH_BASE = "https://api.monarchinitiative.org/v3/api"
PBDB_BASE = "https://paleobiodb.org/data1.2"

EXTRACTED = ("query_gnomad", "query_monarch", "query_paleobiology")


def _lf_bytes(path: Path) -> bytes:
    """Bytes with CRLF collapsed to LF, matching SOURCE.lock.json's rule."""
    return path.read_bytes().replace(b"\r\n", b"\n")


def _extract_functions(*names: str) -> dict:
    """Compile named top-level functions from the upstream file into a namespace."""
    raw = _lf_bytes(SOURCE)
    tree = ast.parse(raw.decode("utf-8"), filename=str(SOURCE))
    by_name = {
        node.name: node for node in tree.body if isinstance(node, ast.FunctionDef)
    }

    missing = [name for name in names if name not in by_name]
    if missing:
        raise AssertionError(f"upstream source no longer defines {missing}")
    decorated = [name for name in names if by_name[name].decorator_list]
    if decorated:
        raise AssertionError(f"upstream {decorated} are no longer plain functions")

    namespace: dict = {
        "__file__": str(SOURCE),
        "__name__": "biomni_upstream_database_under_test",
        "os": os,
        "pickle": pickle,
    }
    module = ast.Module(body=[by_name[name] for name in names], type_ignores=[])
    exec(compile(module, str(SOURCE), "exec"), namespace)
    return namespace


class _RestRecorder:
    """Stand-in for ``_query_rest_api``; records the kwargs the tool passed."""

    def __init__(self) -> None:
        self.calls = []

    def __call__(self, **kwargs):
        self.calls.append(kwargs)
        return {"success": True, "result": {"echo": kwargs.get("endpoint")}}

    @property
    def last(self) -> dict:
        assert self.calls, "_query_rest_api was never called"
        return self.calls[-1]


def _scripted_llm(payload: dict):
    """Stand-in for ``_query_llm_for_api`` that returns one canned payload."""

    def fake(**kwargs):
        return payload

    return fake


def _format_stub(result):
    return {"formatted": result}


class _ToolTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.ns = _extract_functions(*EXTRACTED)
        self.rest = _RestRecorder()
        self.ns["_query_rest_api"] = self.rest
        self.ns["_format_query_results"] = _format_stub


class GnomadBackportTests(_ToolTestCase):
    def test_direct_gene_symbol_posts_graphql_without_touching_the_network(self):
        result = self.ns["query_gnomad"](gene_symbol="TP53")

        self.assertTrue(result["success"], result)
        call = self.rest.last
        self.assertEqual(call["endpoint"], GNOMAD_BASE)
        self.assertEqual(call["method"], "POST")
        self.assertEqual(call["headers"], {"Content-Type": "application/json"})
        self.assertEqual(call["description"], "Query gnomAD for variants in TP53")

        query = call["json_data"]["query"]
        self.assertIn('gene_symbol: "TP53"', query)
        self.assertNotIn("BRCA1", query)

    def test_prompt_path_sets_description(self):
        self.ns["_query_llm_for_api"] = _scripted_llm(
            {
                "success": True,
                "data": {
                    "query": 'query { gene(gene_symbol: "TP53") { variants { variant_id } } }'
                },
                "raw_response": "{}",
            }
        )

        result = self.ns["query_gnomad"](prompt="Find variants in the TP53 gene")

        self.assertTrue(result["success"], result)
        call = self.rest.last
        self.assertEqual(
            call["description"], "Query gnomAD: Find variants in the TP53 gene"
        )
        self.assertEqual(call["method"], "POST")
        self.assertIn('gene_symbol: "TP53"', call["json_data"]["query"])


class MonarchBackportTests(_ToolTestCase):
    def test_prompt_model_params_are_forwarded_and_limit_appended(self):
        self.ns["_query_llm_for_api"] = _scripted_llm(
            {
                "success": True,
                "data": {
                    "endpoint": "search",
                    "url": f"{MONARCH_BASE}/search",
                    "params": {"q": "marfan", "category": "biolink:Disease"},
                },
                "raw_response": "{}",
            }
        )

        self.ns["query_monarch"](prompt="Find diseases matching marfan")

        call = self.rest.last
        self.assertIn("params", call, "the model's params must be forwarded")
        self.assertEqual(
            call["params"], {"q": "marfan", "category": "biolink:Disease"}
        )
        self.assertEqual(call["endpoint"], f"{MONARCH_BASE}/search?limit=2")
        self.assertEqual(call["description"], "Monarch API query: search")

    def test_prompt_limit_from_the_model_is_not_duplicated(self):
        self.ns["_query_llm_for_api"] = _scripted_llm(
            {
                "success": True,
                "data": {
                    "endpoint": "search",
                    "url": f"{MONARCH_BASE}/search",
                    "params": {"q": "marfan", "limit": 5},
                },
                "raw_response": "{}",
            }
        )

        self.ns["query_monarch"](prompt="Find diseases matching marfan")

        call = self.rest.last
        self.assertIn("params", call, "the model's params must be forwarded")
        self.assertEqual(call["params"], {"q": "marfan", "limit": 5})
        self.assertEqual(call["endpoint"], f"{MONARCH_BASE}/search")

    def test_direct_endpoint_gets_the_default_limit(self):
        self.ns["query_monarch"](endpoint=f"{MONARCH_BASE}/entity/MONDO:0007947")

        call = self.rest.last
        self.assertIn("params", call, "even the direct path must forward params")
        self.assertEqual(call["params"], {})
        self.assertEqual(
            call["endpoint"], f"{MONARCH_BASE}/entity/MONDO:0007947?limit=2"
        )
        self.assertEqual(call["description"], "Direct query to Monarch API")


class PaleobiologyBackportTests(_ToolTestCase):
    def test_prompt_path_loads_the_bundled_schema(self):
        seen = {}

        def fake(**kwargs):
            seen.update(kwargs)
            return {
                "success": True,
                "data": {
                    "full_url": f"{PBDB_BASE}/taxa/list.json?name=Tyrannosaurus",
                    "description": "Tyrannosaurus taxa",
                },
                "raw_response": "{}",
            }

        self.ns["_query_llm_for_api"] = fake

        result = self.ns["query_paleobiology"](
            prompt="Find fossil records of Tyrannosaurus rex"
        )

        self.assertTrue(result["success"], result)
        self.assertEqual(
            seen["schema"]["base_url"],
            PBDB_BASE,
            "the prompt path must load the bundled paleobiology schema",
        )
        call = self.rest.last
        self.assertEqual(call["endpoint"], f"{PBDB_BASE}/taxa/list.json?name=Tyrannosaurus")
        self.assertEqual(call["method"], "GET")
        self.assertEqual(call["description"], "Tyrannosaurus taxa")

    def test_documented_direct_endpoint_is_not_doubled(self):
        result = self.ns["query_paleobiology"](
            endpoint="taxa/list.json?name=Tyrannosaurus"
        )

        self.assertTrue(result["success"], result)
        call = self.rest.last
        self.assertEqual(call["endpoint"], f"{PBDB_BASE}/taxa/list.json?name=Tyrannosaurus")
        self.assertNotIn("data1.2/data1.2", call["endpoint"])
        self.assertEqual(call["description"], "Direct query to PBDB API")

    def test_only_the_real_schema_file_exists(self):
        schema_dir = SOURCE.parent / "schema_db"

        self.assertTrue((schema_dir / "paleobiology.pkl").is_file())
        self.assertFalse(
            (schema_dir / "pbdb.pkl").exists(),
            "pbdb.pkl never shipped; a schema_path pointing at it fails at runtime",
        )


class SourceLockProvenanceTests(unittest.TestCase):
    def test_locked_sha256_matches_the_lf_normalised_source(self):
        lock = json.loads(LOCK.read_text(encoding="utf-8"))
        actual = hashlib.sha256(_lf_bytes(SOURCE)).hexdigest()

        self.assertEqual(lock["files"][LOCK_KEY], actual)

        patches = [p for p in lock["localPatches"] if p["file"] == LOCK_KEY]
        self.assertEqual(
            {p["backport"] for p in patches},
            {
                "snap-stanford/Biomni#322",
                "snap-stanford/Biomni#328",
                "snap-stanford/Biomni#378",
                "snap-stanford/Biomni#379",
                "snap-stanford/Biomni#381",
                "snap-stanford/Biomni#385",
            },
        )
        for patch in patches:
            self.assertEqual(patch["sha256"], actual)


if __name__ == "__main__":
    unittest.main()
