"""Regression tests for the 2026-11-29 upstream sync (Biomni ``400c1f36`` -> ``77488682``).

Upstream ``main`` advanced by four commits between the previous vendored snapshot
and the current pin. Two of them change behaviour, and both are vendored verbatim
here (no local rewrite):

* ``54db2751`` (merge ``a8b5f348``, PR #372) -- ``_generate_fda_statistics`` in
  ``biomni/tool/pharmacology.py`` counted deaths / life-threatening events /
  hospitalisations from ``patient.patientdeath`` & friends. The OpenFDA
  ``/drug/event.json`` payload does not carry those keys: the documented flags are
  report-level ``seriousnessdeath`` / ``seriousnesslifethreatening`` /
  ``seriousnesshospitalization``, each a ``"1"``/``"2"`` string. The old code
  therefore reported zero for every outcome while still printing the summary.
* ``768a136b`` (merge ``77488682``, PR #373) -- ``query_openfda`` accepted
  ``search_params`` / ``sort_params`` / ``count_params`` / ``skip_results`` and then
  dropped them: it called ``_query_rest_api`` without ``params``, so only ``limit``
  ever reached the API. The fix encodes the documented arguments into request
  params, which also gives consistent URL encoding.

Neither fix can be asserted by importing the modules: this interpreter has no
``requests`` / ``Bio`` / ``langchain_core`` / ``numpy`` / ``pandas``, and the
repository never installs the biomni package. The tests therefore reuse the
approach of ``test_database_backports.py``: extract the tested top-level functions
by name with ``ast``, compile them, and execute them against a minimal namespace
whose only egress is a recorder stub. Because ``requests`` is absent, a function
that tried to reach the network itself would raise ``NameError``.

The last class is a provenance guard: every local deviation must be declared in
``SOURCE.lock.json`` -- the four Layer A pharmacology backports (#376/#377/#384/#386),
the database backports (#378/#379/#381/#385 plus the Layer-A P1 #322/#328) and the
credential-masking patch in ``a1.py`` -- and each registered ``sha256`` must match the
vendored file.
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
DB_SOURCE = REPO / "upstream" / "biomni" / "biomni" / "tool" / "database.py"
PHARM_SOURCE = REPO / "upstream" / "biomni" / "biomni" / "tool" / "pharmacology.py"
UPSTREAM_TESTS = REPO / "upstream" / "biomni" / "tests"
LOCK = REPO / "services" / "biomni-worker" / "SOURCE.lock.json"

DEFAULT_LIMIT = 100


def _lf_bytes(path: Path) -> bytes:
    """Bytes with CRLF collapsed to LF, matching SOURCE.lock.json's rule."""
    return path.read_bytes().replace(b"\r\n", b"\n")


def _extract(path: Path, *names: str) -> dict:
    """Compile named top-level functions from a vendored module into a namespace."""
    tree = ast.parse(_lf_bytes(path).decode("utf-8"), filename=str(path))
    by_name = {node.name: node for node in tree.body if isinstance(node, ast.FunctionDef)}

    missing = [name for name in names if name not in by_name]
    if missing:
        raise AssertionError(f"{path.name} no longer defines {missing}")
    decorated = [name for name in names if by_name[name].decorator_list]
    if decorated:
        raise AssertionError(f"{path.name}: {decorated} are no longer plain functions")

    namespace: dict = {
        "__file__": str(path),
        "__name__": "biomni_upstream_under_test",
        "os": os,
        "json": json,
        "pickle": pickle,
    }
    module = ast.Module(body=[by_name[name] for name in names], type_ignores=[])
    exec(compile(module, str(path), "exec"), namespace)
    return namespace


class _RestRecorder:
    """Stand-in for ``_query_rest_api``; records the kwargs the tool passed."""

    def __init__(self, result: dict | None = None) -> None:
        self.calls: list[dict] = []
        self.result = result if result is not None else {"success": True, "result": {"ok": True}}

    def __call__(self, **kwargs):
        self.calls.append(kwargs)
        return self.result

    @property
    def last(self) -> dict:
        assert self.calls, "_query_rest_api was never called"
        return self.calls[-1]


def _format_stub(result):
    return {"formatted": result}


class _OpenFdaTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.ns = _extract(DB_SOURCE, "query_openfda")
        self.rest = _RestRecorder()
        self.ns["_query_rest_api"] = self.rest
        self.ns["_format_query_results"] = _format_stub

    def query(self, **kwargs) -> dict:
        self.ns["query_openfda"](endpoint="/drug/event.json", **kwargs)
        self.assertEqual(len(self.rest.calls), 1, "one request per query")
        call = self.rest.last
        self.assertEqual(call["method"], "GET")
        self.assertEqual(call["endpoint"], f"https://api.fda.gov/drug/event.json?limit={DEFAULT_LIMIT}")
        self.assertIn("params", call, "documented arguments must reach _query_rest_api as params")
        return call["params"]


class OpenFdaDirectParameterTests(_OpenFdaTestCase):
    """Upstream 768a136b: documented direct arguments now reach the HTTP client."""

    def test_documented_drug_search_becomes_a_quoted_search_term(self):
        params = self.query(search_params={"patient.drug.medicinalproduct": "lipitor"})

        self.assertEqual(params.get("search"), 'patient.drug.medicinalproduct:"lipitor"')

    def test_list_terms_become_an_or_group_and_multiple_fields_are_anded(self):
        params = self.query(
            search_params={
                "patient.drug.medicinalproduct": ["lipitor", "aspirin"],
                "serious": "1",
            }
        )

        self.assertEqual(
            params.get("search"),
            'patient.drug.medicinalproduct:("lipitor" OR "aspirin") AND serious:"1"',
        )

    def test_count_sort_and_skip_are_forwarded(self):
        params = self.query(
            count_params="patient.reaction.reactionmeddrapt.exact",
            sort_params={"receivedate": "desc"},
            skip_results=1,
        )

        self.assertEqual(params.get("count"), "patient.reaction.reactionmeddrapt.exact")
        self.assertEqual(params.get("sort"), "receivedate:desc")
        self.assertEqual(params.get("skip"), 1)

    def test_no_documented_arguments_preserves_the_default_query(self):
        self.assertEqual(self.query(), {})

    def test_full_url_with_an_existing_search_is_left_alone(self):
        endpoint = "https://api.fda.gov/drug/event.json?search=serious:1&limit=5"

        self.ns["query_openfda"](endpoint=endpoint)

        call = self.rest.last
        self.assertEqual(call["endpoint"], endpoint)
        self.assertFalse(call["params"])

    def test_missing_params_kwarg_would_have_dropped_every_argument(self):
        """The pre-fix call shape is what this test file exists to keep out."""
        self.query(search_params={"serious": "1"}, count_params="receivedate")

        call = self.rest.last
        self.assertNotEqual(call.get("params"), None)
        self.assertTrue(call["params"], "an empty dict here is the silent-drop regression")


class FdaOutcomeFlagTests(unittest.TestCase):
    """Upstream 54db2751: outcomes come from report-level seriousness flags."""

    def setUp(self) -> None:
        self.ns = _extract(PHARM_SOURCE, "_generate_fda_statistics")

    def stats(self, results: list) -> dict:
        return self.ns["_generate_fda_statistics"]({"results": results})

    def test_report_level_flags_are_counted(self):
        results = [
            {"seriousnessdeath": "1"},
            {"seriousnesslifethreatening": "1"},
            {"seriousnesshospitalization": "1"},
        ]

        stats = self.stats(results)

        self.assertEqual(stats["total_reports"], 3)
        self.assertEqual(stats["death_reports"], 1)
        self.assertEqual(stats["life_threatening_reports"], 1)
        self.assertEqual(stats["hospitalization_reports"], 1)

    def test_absent_flags_count_zero(self):
        stats = self.stats([{}, {"serious": "2", "patient": {"reaction": []}}])

        self.assertEqual(stats["death_reports"], 0)
        self.assertEqual(stats["life_threatening_reports"], 0)
        self.assertEqual(stats["hospitalization_reports"], 0)

    def test_nested_patient_flags_the_api_never_sends_are_ignored(self):
        """The old code read ``patient.patientdeath``; that key is not in the payload."""
        stats = self.stats(
            [
                {
                    "patient": {
                        "patientdeath": "1",
                        "patientlifethreatening": "1",
                        "patienthospitalization": "1",
                        "reaction": [],
                    }
                }
            ]
        )

        self.assertEqual(stats["death_reports"], 0)
        self.assertEqual(stats["life_threatening_reports"], 0)
        self.assertEqual(stats["hospitalization_reports"], 0)

    def test_only_the_documented_flag_value_counts(self):
        stats = self.stats([{"seriousnessdeath": "2"}, {"seriousnessdeath": True}])

        self.assertEqual(stats["death_reports"], 0)

    def test_outcomes_count_reports_not_reactions(self):
        stats = self.stats(
            [
                {
                    "seriousnessdeath": "1",
                    "seriousnesslifethreatening": "1",
                    "seriousnesshospitalization": "1",
                    "patient": {
                        "reaction": [
                            {"reactionmeddrapt": "NAUSEA"},
                            {"reactionmeddrapt": "HEADACHE"},
                        ]
                    },
                }
            ]
        )

        self.assertEqual(stats["death_reports"], 1)
        self.assertEqual(stats["life_threatening_reports"], 1)
        self.assertEqual(stats["hospitalization_reports"], 1)


class UpstreamSyncProvenanceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.lock = json.loads(LOCK.read_text(encoding="utf-8"))

    def test_pharmacology_patches_are_declared(self):
        """pharmacology.py carries the four Layer A backports and nothing undeclared."""
        actual = hashlib.sha256(_lf_bytes(PHARM_SOURCE)).hexdigest()

        self.assertEqual(self.lock["files"]["biomni/tool/pharmacology.py"], actual)
        patches = [p for p in self.lock["localPatches"] if p["file"] == "biomni/tool/pharmacology.py"]
        self.assertEqual(
            {p["backport"] for p in patches},
            {
                "snap-stanford/Biomni#376",
                "snap-stanford/Biomni#377",
                "snap-stanford/Biomni#384",
                "snap-stanford/Biomni#386",
            },
            "every local deviation must name the PR that introduced it",
        )
        for patch in patches:
            self.assertEqual(patch["sha256"], actual)

    def test_database_keeps_only_the_open_backports(self):
        actual = hashlib.sha256(_lf_bytes(DB_SOURCE)).hexdigest()

        self.assertEqual(self.lock["files"]["biomni/tool/database.py"], actual)
        patches = [p for p in self.lock["localPatches"] if p["file"] == "biomni/tool/database.py"]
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

    def test_upstream_tests_are_vendored_with_the_snapshot(self):
        expected = {
            "test_fda_outcome_statistics.py",
            "test_openfda_direct_parameters.py",
        }

        self.assertTrue(UPSTREAM_TESTS.is_dir(), "upstream tests/ directory is missing")
        present = {path.name for path in UPSTREAM_TESTS.glob("test_*.py")}
        self.assertTrue(expected.issubset(present), sorted(expected - present))


if __name__ == "__main__":
    unittest.main()
