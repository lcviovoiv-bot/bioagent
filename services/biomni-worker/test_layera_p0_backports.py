"""Layer A P0 backports in the vendored Biomni tools (#376/#377/#378/#384/#386).

Same constraint as ``test_database_backports.py``: the worker interpreter never
installs ``biomni`` (and CI runs this suite without ``requests``/``pandas``), so the
functions under test are extracted from the locked upstream source with ``ast`` and
executed against a minimal namespace. Every request is served by a scripted stub,
so nothing here touches the network.

Covered:
  * #376 ``query_drug_recalls`` applies the ``classification`` filter it advertises.
  * #377 ``query_fda_adverse_events`` reports a request error instead of an empty
    successful search.
  * #384 OpenFDA drug-name searches quote the name, so ``valproic acid`` is a phrase.
  * #386 outcome/severity lists are OR-matched instead of only the first entry.
  * #378 ``_query_rest_api`` has a (connect, read) timeout; GETs retry transient
    failures up to three attempts and honour ``Retry-After`` <= 10 s.

Deliberately not exercised: ``OpenFDAClient.__init__`` (imports the real
``requests``/``time``) and any real HTTP/JSON from api.fda.gov. The client methods
are called on a dummy instance instead.
"""

from __future__ import annotations

import ast
import copy
import json
import unittest
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from pathlib import Path
from types import SimpleNamespace

REPO = Path(__file__).resolve().parents[2]
PHARM = REPO / "upstream" / "biomni" / "biomni" / "tool" / "pharmacology.py"
DATABASE = REPO / "upstream" / "biomni" / "biomni" / "tool" / "database.py"


def _lf_bytes(path: Path) -> bytes:
    return path.read_bytes().replace(b"\r\n", b"\n")


def _extract(path: Path, *names: str) -> dict:
    """Compile named top-level definitions (functions, classes, constants) into a namespace."""
    tree = ast.parse(_lf_bytes(path).decode("utf-8"), filename=str(path))
    nodes: dict = {}
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.ClassDef)):
            nodes[node.name] = node
        elif isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            nodes[node.targets[0].id] = node

    missing = [name for name in names if name not in nodes]
    if missing:
        raise AssertionError(f"{path.name} no longer defines {missing}")
    decorated = [n for n in names if getattr(nodes[n], "decorator_list", None)]
    if decorated:
        raise AssertionError(f"{path.name}: {decorated} are no longer plain definitions")

    namespace: dict = {"__file__": str(path), "__name__": "biomni_upstream_under_test"}
    module = ast.Module(body=[nodes[name] for name in names], type_ignores=[])
    exec(compile(module, str(path), "exec"), namespace)
    return namespace


def _extract_methods(path: Path, class_name: str, *names: str) -> dict:
    """Compile plain methods of one class into a namespace (call them with a dummy self)."""
    tree = ast.parse(_lf_bytes(path).decode("utf-8"), filename=str(path))
    classes = {node.name: node for node in tree.body if isinstance(node, ast.ClassDef)}
    if class_name not in classes:
        raise AssertionError(f"{path.name} no longer defines class {class_name}")

    methods = {node.name: node for node in classes[class_name].body if isinstance(node, ast.FunctionDef)}
    missing = [name for name in names if name not in methods]
    if missing:
        raise AssertionError(f"{class_name} no longer defines {missing}")
    decorated = [name for name in names if methods[name].decorator_list]
    if decorated:
        raise AssertionError(f"{class_name}.{decorated} are no longer plain methods")

    namespace: dict = {"__file__": str(path), "__name__": "biomni_upstream_under_test"}
    module = ast.Module(body=[methods[name] for name in names], type_ignores=[])
    exec(compile(module, str(path), "exec"), namespace)
    return namespace


# --------------------------------------------------------------------------------------
# #386 / #384: pure helpers
# --------------------------------------------------------------------------------------

RECORDS = [
    {"safetyreportid": "death", "serious": "1", "seriousnessdeath": "1"},
    {"safetyreportid": "hospitalization", "serious": "1", "seriousnesshospitalization": "1"},
    {"safetyreportid": "life_threatening", "serious": "1", "seriousnesslifethreatening": "1"},
    {"safetyreportid": "non_serious", "serious": "2"},
]


def _payload(results):
    return {"meta": {"results": {"total": len(results)}}, "results": copy.deepcopy(results)}


class FdaOutcomeAndSeverityTests(unittest.TestCase):
    """#386: every listed outcome/severity is honoured, not just the first."""

    def setUp(self) -> None:
        self.ns = _extract(PHARM, "_FDA_OUTCOME_FIELDS", "_apply_fda_filters")

    def kept(self, filters) -> list:
        filtered = self.ns["_apply_fda_filters"](_payload(RECORDS), filters)
        ids = [row["safetyreportid"] for row in filtered["results"]]
        self.assertEqual(filtered["meta"]["results"]["total"], len(ids), "meta total must follow the filter")
        return ids

    def test_two_outcomes_keep_either(self):
        self.assertEqual(self.kept({"outcome_filter": ["death", "hospitalization"]}), ["death", "hospitalization"])

    def test_all_documented_outcomes(self):
        self.assertEqual(
            self.kept({"outcome_filter": ["life_threatening", "hospitalization", "death"]}),
            ["death", "hospitalization", "life_threatening"],
        )

    def test_single_outcome_still_filters(self):
        self.assertEqual(self.kept({"outcome_filter": ["death"]}), ["death"])

    def test_unknown_outcome_keeps_everything(self):
        self.assertEqual(self.kept({"outcome_filter": ["made_up"]}), [r["safetyreportid"] for r in RECORDS])

    def test_both_severity_levels_keep_all(self):
        self.assertEqual(
            self.kept({"severity_filter": ["serious", "non_serious"]}), [r["safetyreportid"] for r in RECORDS]
        )

    def test_single_severity_level(self):
        self.assertEqual(self.kept({"severity_filter": ["serious"]}), ["death", "hospitalization", "life_threatening"])
        self.assertEqual(self.kept({"severity_filter": ["non_serious"]}), ["non_serious"])

    def test_outcome_and_severity_combine_with_and(self):
        self.assertEqual(
            self.kept({"severity_filter": ["serious"], "outcome_filter": ["death", "hospitalization"]}),
            ["death", "hospitalization"],
        )

    def test_classification_filter_still_works(self):
        records = [
            {"recall_number": "1", "classification": "Class I"},
            {"recall_number": "2", "classification": "Class II"},
        ]
        filtered = self.ns["_apply_fda_filters"](_payload(records), {"classification": ["Class I"]})
        self.assertEqual([row["recall_number"] for row in filtered["results"]], ["1"])


class FdaSearchPhraseTests(unittest.TestCase):
    """#384: the drug name goes to OpenFDA quoted, so multi-word names match as a phrase."""

    def setUp(self) -> None:
        self.ns = _extract_methods(PHARM, "OpenFDAClient", "_build_fda_search_params")
        self.build = self.ns["_build_fda_search_params"]
        self.dummy = SimpleNamespace()

    def search(self, endpoint: str, drug_name: str) -> str:
        return self.build(self.dummy, endpoint, {"drug_name": drug_name})["search"]

    def test_adverse_events_quote_multi_word_name(self):
        self.assertEqual(
            self.search("drug/event", "valproic acid"), 'patient.drug.medicinalproduct:"valproic acid"'
        )

    def test_labels_quote_multi_word_name(self):
        self.assertEqual(self.search("drug/label", "insulin glargine"), 'openfda.brand_name:"insulin glargine"')

    def test_recalls_quote_multi_word_name(self):
        self.assertEqual(self.search("drug/enforcement", "valproic acid"), 'openfda.brand_name:"valproic acid"')

    def test_single_word_name_is_still_quoted(self):
        self.assertEqual(self.search("drug/event", "aspirin"), 'patient.drug.medicinalproduct:"aspirin"')

    def test_limit_is_forwarded_unchanged(self):
        params = self.build(self.dummy, "drug/event", {"drug_name": "aspirin", "limit": 5})
        self.assertEqual(params, {"search": 'patient.drug.medicinalproduct:"aspirin"', "limit": 5})


# --------------------------------------------------------------------------------------
# #376 / #377: client methods and the public wrappers
# --------------------------------------------------------------------------------------


class FdaRecallClassificationTests(unittest.TestCase):
    """#376: classification must actually filter, and the summary must say so."""

    def setUp(self) -> None:
        self.methods = _extract_methods(PHARM, "OpenFDAClient", "query_drug_recalls")
        self.methods["_apply_fda_filters"] = _extract(PHARM, "_FDA_OUTCOME_FIELDS", "_apply_fda_filters")[
            "_apply_fda_filters"
        ]
        self.records = [
            {"recall_number": str(i), "classification": c}
            for i, c in enumerate(["Class I", "Class II", "Class III"], 1)
        ]
        self.calls = []

    def _dummy(self, records):
        def make_request(endpoint, params):
            self.calls.append((endpoint, params))
            return _payload(records)

        dummy = SimpleNamespace(_make_request=make_request)
        dummy.query_drug_recalls = lambda drug, classification=None: self.methods["query_drug_recalls"](
            dummy, drug, classification
        )
        return dummy

    def test_client_filters_one_class(self):
        result = self._dummy(self.records).query_drug_recalls("aspirin", classification=["Class I"])
        self.assertEqual([row["classification"] for row in result["results"]], ["Class I"])
        self.assertEqual(result["meta"]["results"]["total"], 1)
        self.assertEqual(self.calls, [("drug/enforcement", {"drug_name": "aspirin", "limit": 100})])

    def test_client_keeps_every_listed_class(self):
        result = self._dummy(self.records).query_drug_recalls("aspirin", classification=["Class I", "Class III"])
        self.assertEqual([row["classification"] for row in result["results"]], ["Class I", "Class III"])

    def test_no_filter_preserves_the_response(self):
        for classification in (None, []):
            with self.subTest(classification=classification):
                result = self._dummy(self.records).query_drug_recalls("aspirin", classification=classification)
                self.assertEqual(result["results"], self.records)

    def test_public_tool_states_the_filter_and_drops_other_classes(self):
        import_pharm = _extract(PHARM, "_format_recall_summary", "check_fda_drug_recalls")
        dummy = self._dummy(self.records)
        import_pharm["OpenFDAClient"] = lambda: dummy
        import_pharm["_standardize_drug_name_fda"] = lambda name: name.strip().lower()

        summary = import_pharm["check_fda_drug_recalls"]("aspirin", classification=["Class I"])

        self.assertIn("Classification filter: Class I", summary)
        self.assertIn("Total recalls found: 1", summary)
        self.assertIn("Classification: Class I\n", summary)
        self.assertNotIn("Classification: Class II", summary)


class FdaRequestErrorTests(unittest.TestCase):
    """#377: a failed request is an error, not 'no adverse events found'."""

    def setUp(self) -> None:
        self.ns = _extract(PHARM, "query_fda_adverse_events")
        self.ns["_standardize_drug_name_fda"] = lambda name: name.strip().lower()
        self.ns["_apply_fda_filters"] = lambda response, filters: response

    def client(self, response):
        self.ns["OpenFDAClient"] = lambda: SimpleNamespace(query_adverse_events=lambda name, limit=100: response)

    def test_error_is_reported(self):
        self.client({"results": [], "meta": {"results": {"total": 0}}, "error": "FDA API HTTP Error: 500"})
        summary = self.ns["query_fda_adverse_events"]("aspirin")
        self.assertIn("Error querying FDA adverse events for aspirin:", summary)
        self.assertIn("500", summary)
        self.assertNotIn("No adverse events found", summary)

    def test_timeout_error_is_reported(self):
        self.client({"results": [], "meta": {"results": {"total": 0}}, "error": "FDA API request timed out"})
        summary = self.ns["query_fda_adverse_events"]("aspirin")
        self.assertIn("Error querying FDA adverse events for aspirin:", summary)
        self.assertIn("timed out", summary)
        self.assertNotIn("No adverse events found", summary)

    def test_empty_success_still_says_no_events(self):
        self.client({"results": [], "meta": {"results": {"total": 0}}})
        self.ns["_format_adverse_event_summary"] = lambda response, name, include_details=True: (
            f"No adverse events found for {name} in the FDA database."
        )
        self.assertEqual(
            self.ns["query_fda_adverse_events"]("aspirin"),
            "No adverse events found for aspirin in the FDA database.",
        )

    def test_the_client_maps_runner_failures_to_an_error_key(self):
        """Contract the fix relies on: OpenFDAClient.query_adverse_events returns {'error': ...}."""
        client_ns = _extract_methods(PHARM, "OpenFDAClient", "query_adverse_events")
        dummy = SimpleNamespace(
            retry_attempts=1,
            time=SimpleNamespace(sleep=lambda seconds: None),
            requests=SimpleNamespace(exceptions=SimpleNamespace(Timeout=type("Timeout", (Exception,), {}))),
        )

        def boom(endpoint, params):
            raise RuntimeError("connection reset")

        dummy._make_request = boom
        result = client_ns["query_adverse_events"](dummy, "aspirin")
        self.assertIn("error", result)
        self.assertEqual(result["results"], [])


# --------------------------------------------------------------------------------------
# #378: timeouts + bounded GET retries
# --------------------------------------------------------------------------------------


class _HTTPError(Exception):
    def __init__(self, response):
        super().__init__(f"{response.status_code} error")
        self.response = response


class _Response:
    def __init__(self, status=200, headers=None, payload=None):
        self.status_code = status
        self.headers = headers or {}
        self._payload = payload if payload is not None else {"ok": True}
        self.closed = False
        self.text = json.dumps(self._payload)

    def close(self):
        self.closed = True

    def json(self):
        return self._payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise _HTTPError(self)


class _RequestsStub:
    class exceptions:
        class SSLError(Exception):
            pass

        class ProxyError(Exception):
            pass

        class ConnectionError(Exception):
            pass

        class Timeout(Exception):
            pass

    def __init__(self):
        self.get_calls = []
        self.post_calls = []
        self.get = self._get
        self.post = self._post

    def _get(self, endpoint, **kwargs):
        self.get_calls.append((endpoint, kwargs))
        action = self.script.pop(0)
        if isinstance(action, BaseException):
            raise action
        return action

    def _post(self, endpoint, **kwargs):
        self.post_calls.append((endpoint, kwargs))
        action = self.script.pop(0)
        if isinstance(action, BaseException):
            raise action
        return action


class RestApiTimeoutAndRetryTests(unittest.TestCase):
    """#378: every request has a timeout, GET retries are bounded, POST is not retried."""

    URL = "https://example.org/records"

    def setUp(self) -> None:
        self.ns = _extract(
            DATABASE, "_HTTP_TIMEOUT", "_GET_ATTEMPTS", "_RETRY_STATUS", "_MAX_RETRY_DELAY", "_retry_after_seconds",
            "_get_with_retry", "_query_rest_api",
        )
        self.requests = _RequestsStub()
        self.sleeps = []
        self.ns["requests"] = self.requests
        self.ns["time"] = SimpleNamespace(sleep=self.sleeps.append)
        self.ns["random"] = SimpleNamespace(uniform=lambda low, high: (low + high) / 2)
        # Module-level stdlib imports that the extracted functions use.
        self.ns["UTC"] = UTC
        self.ns["datetime"] = datetime
        self.ns["parsedate_to_datetime"] = parsedate_to_datetime

    def script(self, *actions):
        self.requests.script = list(actions)

    def test_success_uses_the_timeout_once(self):
        self.script(_Response())
        result = self.ns["_query_rest_api"](self.URL)
        self.assertTrue(result["success"])
        self.assertEqual(result["result"], {"ok": True})
        self.assertEqual(len(self.requests.get_calls), 1)
        self.assertEqual(self.requests.get_calls[0][1]["timeout"], (5, 30))
        self.assertEqual(self.sleeps, [])

    def test_transient_statuses_are_retried(self):
        for status in (429, 500, 502, 503, 504):
            with self.subTest(status=status):
                self.setUp()
                self.script(_Response(status), _Response())
                self.assertTrue(self.ns["_query_rest_api"](self.URL, params={"gene": "INS"})["success"])
                self.assertEqual(len(self.requests.get_calls), 2)

    def test_connection_error_and_timeout_are_retried(self):
        for error in (self.requests.exceptions.ConnectionError("reset"), self.requests.exceptions.Timeout("read")):
            with self.subTest(error=error):
                self.setUp()
                self.script(error, _Response())
                self.assertTrue(self.ns["_query_rest_api"](self.URL)["success"])
                self.assertEqual(len(self.requests.get_calls), 2)

    def test_ssl_and_proxy_errors_are_not_retried(self):
        for error in (self.requests.exceptions.SSLError("bad cert"), self.requests.exceptions.ProxyError("proxy")):
            with self.subTest(error=error):
                self.setUp()
                self.script(error)
                self.assertFalse(self.ns["_query_rest_api"](self.URL)["success"])
                self.assertEqual(len(self.requests.get_calls), 1)

    def test_persistent_failure_stops_after_three_attempts(self):
        self.script(*[_Response(503) for _ in range(3)])
        result = self.ns["_query_rest_api"](self.URL)
        self.assertFalse(result["success"])
        self.assertIn("503", result["error"])
        self.assertEqual(len(self.requests.get_calls), 3)
        self.assertEqual(len(self.sleeps), 2)

    def test_client_errors_are_not_retried(self):
        self.script(_Response(404))
        self.assertFalse(self.ns["_query_rest_api"](self.URL)["success"])
        self.assertEqual(len(self.requests.get_calls), 1)
        self.assertEqual(self.sleeps, [])

    def test_post_is_not_retried_but_has_a_timeout(self):
        self.script(_Response(503))
        self.assertFalse(self.ns["_query_rest_api"](self.URL, method="POST", json_data={"q": 1})["success"])
        self.assertEqual(len(self.requests.post_calls), 1)
        self.assertEqual(self.requests.post_calls[0][1]["timeout"], (5, 30))

    def test_retry_after_seconds_is_honoured(self):
        self.script(_Response(429, {"Retry-After": "2"}), _Response())
        self.assertTrue(self.ns["_query_rest_api"](self.URL)["success"])
        self.assertEqual(self.sleeps, [2.0])

    def test_retry_after_beyond_the_cap_returns_the_failure(self):
        self.script(_Response(429, {"Retry-After": "120"}))
        self.assertFalse(self.ns["_query_rest_api"](self.URL)["success"])
        self.assertEqual(len(self.requests.get_calls), 1)
        self.assertEqual(self.sleeps, [])

    def test_invalid_retry_after_falls_back_to_backoff(self):
        self.script(_Response(503, {"Retry-After": "soon"}), _Response())
        self.assertTrue(self.ns["_query_rest_api"](self.URL)["success"])
        self.assertEqual(len(self.sleeps), 1)
        self.assertTrue(0.5 <= self.sleeps[0] <= 1.0, self.sleeps)


if __name__ == "__main__":
    unittest.main()
