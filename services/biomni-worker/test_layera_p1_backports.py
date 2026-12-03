"""Layer-A P1 backport regression tests for the vendored Biomni snapshot.

Covers the fourteen upstream PRs ported on top of ``snap-stanford/Biomni@77488682``:
#383 #382 #375 #370 #365 #363 #347 #346 #328 #325 #322 #320 #319 #286.

Why nothing imports ``biomni.*`` by package name
------------------------------------------------
The worker interpreter has no ``pandas`` / ``pydantic`` / ``langchain`` /
``cellpose`` / ``matplotlib``, and the repository never installs the biomni
package (see ``services/biomni-worker/reviewed_tool.py``). Importing the modules
would die on their top-level imports before a single assertion ran.

Two techniques are used instead:

* ``_extract`` compiles named top-level functions (and the module-level
  constants they read) out of the locked source with ``ast`` and executes them
  in a minimal namespace: real stdlib modules plus explicit stubs for the few
  module-level helpers each function calls.
* ``_load_standalone`` loads a dependency-free module straight from its file,
  with stub packages installed for its optional imports.

Where a backport genuinely cannot run here (``api_schema_to_langchain_tool``
needs pydantic, the A1 graph needs langgraph) the test asserts the shape of the
fix in the source/AST and the test name says ``source`` or ``signature``.

Assertions target:
  * #383 -- several top-level action blocks in one response request a
    correction instead of silently ending the turn; one unclosed action tag is
    still normalised.
  * #319 -- the system prompt names ``<observation>``, the tag the execute node
    actually writes.
  * #382 -- ``query_openfda`` documents how ``search_params``/``sort_params``
    are encoded.
  * #375 -- ``query_pubmed`` reports the broadened query that produced hits and
    never re-sends the identical query.
  * #370 -- the ds-fragment overhang length is ``offset_rev - offset_fwd``
    (SapI: 3 nt), not a hardcoded 4.
  * #365 -- ``function_to_api_schema`` survives a first-attempt provider error.
  * #363 -- ``get_llm(config=...)`` reads ``BiomniConfig.llm``.
  * #347 -- only a ``---`` immediately followed by ``## Metadata`` is a metadata
    separator, so body horizontal rules survive.
  * #286 -- know-how markdown is read with ``encoding="utf-8"``.
  * #346 -- negative / out-of-range indices from the model are ignored, and a
    malformed token no longer discards its valid neighbours.
  * #328 -- ClinicalTrials.gov API v2 uses ``query.intr`` and
    ``filter.advanced=AREA[Phase]...``; legacy ``filter.phase`` is converted on
    HTTP 400 and the bundled schema no longer teaches it.
  * #325 -- optional tool parameters are exposed with their real defaults.
  * #322 -- ``{schema}`` substitution no longer breaks templates containing
    literal JSON examples.
  * #320 -- Cellpose 4 segmentation: ``cpsam`` model, inferred channel axis,
    3-tuple ``eval`` results, and a schema that matches the new signature.

Plus a provenance guard: every P1 backport must be declared in
``SOURCE.lock.json`` with the current LF-normalised ``sha256`` of its file, and
``treeSha256`` must still describe the unpatched upstream tree.
"""

from __future__ import annotations

import ast
import contextlib
import hashlib
import importlib.util
import io
import json
import os
import pickle
import re
import sys
import types
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
VENDOR_ROOT = REPO / "upstream" / "biomni"
VENDOR = VENDOR_ROOT / "biomni"
LOCK = REPO / "services" / "biomni-worker" / "SOURCE.lock.json"

A1_SOURCE = VENDOR / "agent" / "a1.py"
DB_SOURCE = VENDOR / "tool" / "database.py"
LIT_SOURCE = VENDOR / "tool" / "literature.py"
LIT_DESC = VENDOR / "tool" / "tool_description" / "literature.py"
DB_DESC = VENDOR / "tool" / "tool_description" / "database.py"
MICRO_SOURCE = VENDOR / "tool" / "microbiology.py"
MICRO_DESC = VENDOR / "tool" / "tool_description" / "microbiology.py"
MOLBIO_SOURCE = VENDOR / "tool" / "molecular_biology.py"
UTILS_SOURCE = VENDOR / "utils.py"
LLM_SOURCE = VENDOR / "llm.py"
LOADER_SOURCE = VENDOR / "know_how" / "loader.py"
RETRIEVER_SOURCE = VENDOR / "model" / "retriever.py"
CT_SCHEMA = VENDOR / "tool" / "schema_db" / "clinicaltrials.pkl"

UPSTREAM_TREE_SHA256 = "77d041f2b936e550b4c515945dd3a18cca2093cd76a4f11fd9165377b6c6d0d8"


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------


def _lf_bytes(path: Path) -> bytes:
    """Bytes with CRLF collapsed to LF, matching SOURCE.lock.json's rule."""
    return path.read_bytes().replace(b"\r\n", b"\n")


def _source(path: Path) -> str:
    return _lf_bytes(path).decode("utf-8")


def _tree(path: Path) -> ast.Module:
    return ast.parse(_source(path), filename=str(path))


def _assigned_names(node: ast.stmt) -> set[str]:
    if isinstance(node, ast.Assign):
        return {target.id for target in node.targets if isinstance(target, ast.Name)}
    if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
        return {node.target.id}
    return set()


def _extract(path: Path, names: tuple[str, ...] = (), assigns: tuple[str, ...] = (), extra: dict | None = None) -> dict:
    """Compile named top-level functions/constants into a namespace."""
    tree = _tree(path)
    body: list[ast.stmt] = []
    found_functions: set[str] = set()
    found_assigns: set[str] = set()

    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name in names:
            body.append(node)
            found_functions.add(node.name)
        elif assigns and _assigned_names(node) & set(assigns):
            body.append(node)
            found_assigns |= _assigned_names(node) & set(assigns)

    missing = [name for name in names if name not in found_functions]
    if missing:
        raise AssertionError(f"{path.name} no longer defines {missing}")
    missing_assigns = [name for name in assigns if name not in found_assigns]
    if missing_assigns:
        raise AssertionError(f"{path.name} no longer defines {missing_assigns}")

    namespace: dict = {
        "__file__": str(path),
        "__name__": "biomni_upstream_under_test",
        "os": os,
        "json": json,
        "pickle": pickle,
    }
    if extra:
        namespace.update(extra)
    module = ast.Module(body=body, type_ignores=[])
    exec(compile(module, str(path), "exec"), namespace)
    return namespace


def _load_standalone(module_name: str, path: Path):
    spec = importlib.util.spec_from_file_location(module_name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    spec.loader.exec_module(module)
    return module


@contextlib.contextmanager
def _patched_modules(mapping: dict):
    """Install stub modules, then restore whatever was there before."""
    saved = {name: sys.modules.get(name) for name in mapping}
    sys.modules.update(mapping)
    try:
        yield
    finally:
        for name, module in saved.items():
            if module is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = module


@contextlib.contextmanager
def _patched_attributes(obj, attributes: dict):
    saved = {name: getattr(obj, name, None) for name in attributes}
    for name, value in attributes.items():
        setattr(obj, name, value)
    try:
        yield
    finally:
        for name, value in saved.items():
            if value is None:
                delattr(obj, name)
            else:
                setattr(obj, name, value)


def _string_constants(node: ast.AST) -> list[str]:
    return [child.value for child in ast.walk(node) if isinstance(child, ast.Constant) and isinstance(child.value, str)]


def _top_level_assign_literal(path: Path, name: str):
    """Return ``ast.literal_eval`` of a module-level assignment."""
    for node in _tree(path).body:
        if name in _assigned_names(node):
            value = node.value if isinstance(node, ast.Assign) else node.value
            return ast.literal_eval(value)
    raise AssertionError(f"{path.name} has no module-level {name}")


# ---------------------------------------------------------------------------
# #383 -- conflicting action tags in the A1 generate node
# ---------------------------------------------------------------------------


class A1ActionTagParsingTests(unittest.TestCase):
    def setUp(self) -> None:
        self.ns = _extract(
            A1_SOURCE,
            names=("_parse_response_tags",),
            assigns=(
                "_TOP_LEVEL_TAG_RE",
                "_UNCLOSED_ACTION_OPEN_RE",
                "_PROTOCOL_CONFLICT_CORRECTION",
                "_MAX_PROTOCOL_CONFLICT_CORRECTIONS",
            ),
            extra={"re": re},
        )
        self.parse = self.ns["_parse_response_tags"]

    def test_single_execute_block_is_the_only_action(self):
        msg, actions, has_think = self.parse("<execute>print(1)</execute>")
        self.assertEqual(actions, ["execute"])
        self.assertFalse(has_think)
        self.assertEqual(msg, "<execute>print(1)</execute>")

    def test_single_solution_block_is_the_only_action(self):
        _, actions, _ = self.parse("<solution>done</solution>")
        self.assertEqual(actions, ["solution"])

    def test_execute_and_solution_in_one_message_are_both_reported(self):
        """The pre-fix parser kept only <solution>, which ended the turn silently."""
        _, actions, _ = self.parse("<execute>print(1)</execute>\n<solution>done</solution>")
        self.assertEqual(actions, ["execute", "solution"])

    def test_two_execute_blocks_are_both_reported_so_none_runs(self):
        _, actions, _ = self.parse("<execute>a</execute>\n<execute>b</execute>")
        self.assertEqual(actions, ["execute", "execute"])

    def test_single_unclosed_execute_is_normalised(self):
        msg, actions, _ = self.parse("<execute>print(1)")
        self.assertEqual(actions, ["execute"])
        self.assertTrue(msg.endswith("</execute>"))

    def test_single_unclosed_solution_is_normalised(self):
        msg, actions, _ = self.parse("<solution>42")
        self.assertEqual(actions, ["solution"])
        self.assertEqual(msg, "<solution>42</solution>")

    def test_solution_mentioning_the_execute_tag_is_not_a_conflict(self):
        cases = [
            "<solution>Wrap Python code in the <execute> tag to run it.</solution>",
            "<solution>Example: <execute>print(1)</execute></solution>",
            "<solution>Use:\n```python\nprint(1)\n```</solution>",
        ]
        for response in cases:
            with self.subTest(response=response):
                _, actions, _ = self.parse(response)
                self.assertEqual(actions, ["solution"])

    def test_execute_containing_a_literal_solution_string_is_not_a_conflict(self):
        cases = ["<execute>write('<solution>ok</solution>')</execute>", "<execute>write('<solution> partial')</execute>"]
        for response in cases:
            with self.subTest(response=response):
                _, actions, _ = self.parse(response)
                self.assertEqual(actions, ["execute"])

    def test_think_block_mentioning_tags_is_not_a_conflict(self):
        """Tags quoted inside a closed think block are prose, not actions."""
        response = "<think>I will not use <execute>; answer in <solution>.</think>\n<solution>42</solution>"
        _, actions, has_think = self.parse(response)
        self.assertEqual(actions, ["solution"])
        self.assertTrue(has_think)

    def test_think_only_response_loops_back_to_generate(self):
        """An open think block is closed so the graph loops back instead of ending."""
        msg, actions, has_think = self.parse("<think>Planning step")
        self.assertEqual(actions, [])
        self.assertTrue(has_think)
        self.assertTrue(msg.endswith("</think>"))

    def test_conflict_correction_budget_and_message(self):
        message = self.ns["_PROTOCOL_CONFLICT_CORRECTION"]
        self.assertEqual(self.ns["_MAX_PROTOCOL_CONFLICT_CORRECTIONS"], 2)
        self.assertIn("Protocol conflict", message)
        self.assertIn("No code from that response was executed", message)
        self.assertIn("not both", message)

    def test_generate_returns_to_generate_on_a_conflict_and_raises_after_two(self):
        """Structural: the guard sits between the AIMessage append and the dispatch."""
        source = _source(A1_SOURCE)
        self.assertIn("if len(actions) > 1:", source)
        self.assertIn("state[\"messages\"].append(HumanMessage(content=_PROTOCOL_CONFLICT_CORRECTION))", source)
        self.assertIn('raise ValueError("Repeated conflicting action blocks after two correction requests")', source)
        guard = source.split("if len(actions) > 1:", 1)[1].split("answer_match =", 1)[0]
        self.assertIn('state["next_step"] = "generate"', guard)
        self.assertIn("return state", guard)

    def test_missing_tags_recovery_is_preserved(self):
        """The pre-existing 'no tags' correction path must survive the rewrite."""
        source = _source(A1_SOURCE)
        self.assertIn("But there are no tags in the current response", source)
        self.assertIn("Execution terminated due to repeated parsing errors", source)


class A1PromptTagTests(unittest.TestCase):
    """#319 -- the prompt names the tag the execute node writes."""

    def test_prompt_tells_the_model_observation_not_observe(self):
        source = _source(A1_SOURCE)
        self.assertIn("within <observation></observation>", source)
        self.assertNotIn("<observe></observe>", source)

    def test_execute_node_writes_the_same_tag(self):
        source = _source(A1_SOURCE)
        self.assertIn('<observation>{result}</observation>', source)


# ---------------------------------------------------------------------------
# #382 -- OpenFDA search/sort documentation
# ---------------------------------------------------------------------------


class OpenFdaDescriptionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.description = _top_level_assign_literal(DB_DESC, "description")
        self.openfda = next(item for item in self.description if item["name"] == "query_openfda")
        self.params = {param["name"]: param for param in self.openfda["optional_parameters"]}

    def test_search_params_documents_quoting_and_boolean_join(self):
        text = self.params["search_params"]["description"]
        self.assertIn('{"field": "term"}', text)
        self.assertIn("double-quoted", text)
        self.assertIn("OR", text)
        self.assertIn("AND", text)

    def test_sort_params_documents_asc_or_desc(self):
        text = self.params["sort_params"]["description"]
        self.assertIn('"asc"|"desc"', text)

    def test_other_database_tools_keep_their_short_descriptions(self):
        for item in self.description:
            if item["name"] in ("query_monarch", "query_gnomad"):
                names = {param["name"] for param in item["optional_parameters"]}
                self.assertNotIn("search_params", names)


# ---------------------------------------------------------------------------
# #375 -- query_pubmed must report the query that actually produced results
# ---------------------------------------------------------------------------


class _FakePaper:
    def __init__(self, title: str) -> None:
        self.title = title
        self.abstract = f"Abstract of {title}"
        self.journal = "Test Journal"


class _FakePublisher:
    """pymed.PubMed stand-in: answers only the queries listed in ``results``."""

    results: dict = {}
    calls: list = []

    def __init__(self, tool=None, email=None):
        pass

    def query(self, query, max_results=10):
        type(self).calls.append(query)
        return iter(type(self).results.get(query, [])[:max_results])


class PubmedBroadeningTests(unittest.TestCase):
    def setUp(self) -> None:
        self.ns = _extract(
            LIT_SOURCE,
            names=("query_pubmed",),
            extra={"time": types.SimpleNamespace(sleep=lambda seconds: None)},
        )
        _FakePublisher.results = {}
        _FakePublisher.calls = []
        self.pymed = types.ModuleType("pymed")
        self.pymed.PubMed = _FakePublisher
        self.patcher = _patched_modules({"pymed": self.pymed})
        self.patcher.__enter__()

    def tearDown(self) -> None:
        self.patcher.__exit__(None, None, None)

    def query(self, *args, **kwargs) -> str:
        return self.ns["query_pubmed"](*args, **kwargs)

    def test_exact_match_has_no_note(self):
        _FakePublisher.results["noonan syndrome case report"] = [_FakePaper("Paper A")]

        out = self.query("noonan syndrome case report")

        self.assertTrue(out.startswith("Title: Paper A"))
        self.assertNotIn("Note:", out)
        self.assertEqual(_FakePublisher.calls, ["noonan syndrome case report"])

    def test_broadened_query_is_named_in_the_output(self):
        _FakePublisher.results["noonan syndrome"] = [_FakePaper("Paper B")]

        out = self.query("noonan syndrome case report")

        self.assertEqual(
            _FakePublisher.calls,
            ["noonan syndrome case report", "noonan syndrome case", "noonan syndrome"],
        )
        first_line = out.splitlines()[0]
        self.assertTrue(first_line.startswith("Note:"))
        self.assertIn("'noonan syndrome case report'", first_line)
        self.assertIn("'noonan syndrome'", first_line)
        self.assertIn("Title: Paper B", out)

    def test_max_retries_zero_searches_the_exact_query_only(self):
        _FakePublisher.results["noonan syndrome"] = [_FakePaper("Paper B")]

        out = self.query("noonan syndrome case report", max_retries=0)

        self.assertEqual(_FakePublisher.calls, ["noonan syndrome case report"])
        self.assertNotIn("Paper B", out)
        self.assertTrue(out.startswith("No papers found"))

    def test_single_word_query_is_not_resent(self):
        out = self.query("zzzunknownterm")

        self.assertEqual(_FakePublisher.calls, ["zzzunknownterm"])
        self.assertTrue(out.startswith("No papers found"))

    def test_no_result_message_lists_every_query_tried(self):
        out = self.query("alpha beta gamma")

        self.assertEqual(_FakePublisher.calls, ["alpha beta gamma", "alpha beta", "alpha"])
        self.assertTrue(out.startswith("No papers found"))
        for query in _FakePublisher.calls:
            self.assertIn(f"'{query}'", out)

    def test_max_papers_is_still_passed_through(self):
        _FakePublisher.results["tp53"] = [_FakePaper(f"Paper {i}") for i in range(5)]

        out = self.query("tp53", max_papers=2)

        self.assertEqual(out.count("Title: "), 2)

    def test_metadata_description_matches_the_new_contract(self):
        description = _top_level_assign_literal(LIT_DESC, "description")
        pubmed = next(item for item in description if item["name"] == "query_pubmed")
        params = {param["name"]: param for param in pubmed["optional_parameters"]}

        self.assertIn("Use 0 to search the exact query only", params["max_retries"]["description"])
        self.assertIn("trailing word", params["max_retries"]["description"])


# ---------------------------------------------------------------------------
# #370 -- Golden Gate ds-fragment overhang boundary
# ---------------------------------------------------------------------------


_ENZYMES = {
    # enzyme: (recognition site, offset_fwd, offset_rev)
    "BsaI": ("GGTCTC", 1, 5),
    "SapI": ("GCTCTTC", 1, 4),
}


class GoldenGateOverhangTests(unittest.TestCase):
    def setUp(self) -> None:
        self.printed: list = []
        self.ns = _extract(
            MOLBIO_SOURCE,
            names=("golden_gate_assembly",),
            extra={"print": lambda *args, **kwargs: self.printed.append(args[0] if args else ""), "Any": object},
        )
        self.assemble = self.ns["golden_gate_assembly"]

    def _fragment(self, enzyme: str) -> tuple[str, int, int]:
        site, offset_fwd, offset_rev = _ENZYMES[enzyme]
        complement = {"A": "T", "T": "A", "G": "C", "C": "G"}
        rev_site = "".join(complement[base] for base in reversed(site))
        insert = "GGGTTTAAACCCGGGTTTAA"
        sequence = "AAAAA" + site + insert + rev_site + "CCCCC"

        fwd_site = sequence.index(site)
        rev_index = sequence.index(rev_site, fwd_site + len(site))
        fwd_cut = fwd_site + len(site) + offset_rev
        rev_cut = rev_index - offset_rev
        self.assertLess(fwd_cut, rev_cut, "test fixture must excise a real insert")
        return sequence, fwd_cut, rev_cut

    def _run(self, enzyme: str) -> tuple[str, list, str, int]:
        sequence, fwd_cut, rev_cut = self._fragment(enzyme)
        self.printed.clear()

        self.assemble(
            backbone_sequence="ACGTACGT",
            enzyme_name=enzyme,
            fragments=[{"name": "insert", "sequence": sequence}],
        )

        insert_seq = next(item for item in self.printed if isinstance(item, str))
        processed = next(item for item in self.printed if isinstance(item, list))
        _, offset_fwd, offset_rev = _ENZYMES[enzyme]
        return sequence, processed, insert_seq, (fwd_cut, rev_cut, offset_rev - offset_fwd)

    def test_bsai_four_base_overhang_is_unchanged(self):
        sequence, processed, insert_seq, (fwd_cut, rev_cut, overhang) = self._run("BsaI")

        self.assertEqual(overhang, 4)
        self.assertEqual(insert_seq, sequence[fwd_cut : rev_cut - overhang])

    def test_sapi_uses_a_three_base_overhang(self):
        """SapI cuts 1/4, so the ds-fragment overhang is 3 nt, not 4."""
        sequence, processed, insert_seq, (fwd_cut, rev_cut, overhang) = self._run("SapI")

        self.assertEqual(overhang, 3)
        self.assertEqual(insert_seq, sequence[fwd_cut : rev_cut - overhang])

        fwd_oligo = processed[0]["fwd_oligo"]
        self.assertEqual(len(fwd_oligo) - len(insert_seq), 3, "fwd oligo must carry a 3 nt overhang")
        self.assertEqual(processed[0]["rev_oligo"][:3], processed[0]["rev_oligo"][:overhang])

    def test_no_hardcoded_four_remains_in_the_ds_fragment_path(self):
        source = _source(MOLBIO_SOURCE)
        start = source.index("def golden_gate_assembly(")
        try:
            end = source.index("\ndef ", start + 10)
        except ValueError:
            end = len(source)
        body = source[start:end]
        self.assertNotIn("ds_sequence[fwd_cut - 4 : fwd_cut]", body)
        self.assertNotIn("ds_sequence[rev_cut : rev_cut + 4]", body)
        self.assertIn("offset_rev - offset_fwd", body)


# ---------------------------------------------------------------------------
# #365 / #325 -- utils: schema retry and optional parameters
# ---------------------------------------------------------------------------


class _StructuredLLM:
    def __init__(self, outcomes: list) -> None:
        self.outcomes = list(outcomes)
        self.calls = 0

    def with_structured_output(self, schema):
        return self

    def invoke(self, prompt):
        self.calls += 1
        outcome = self.outcomes.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return types.SimpleNamespace(dict=lambda: {"api_schema": outcome})


class FunctionToApiSchemaTests(unittest.TestCase):
    """#365 -- the first provider failure must not raise UnboundLocalError."""

    def setUp(self) -> None:
        self.ns = _extract(UTILS_SOURCE, names=("function_to_api_schema",), extra={"ast": ast})
        self.ns["api_schema"] = object()
        self.output: list = []
        self.ns["print"] = lambda *args, **kwargs: self.output.append(args)

    def test_transient_failure_is_retried(self):
        llm = _StructuredLLM([RuntimeError("temporary provider failure"), "{'name': 'demo'}"])

        result = self.ns["function_to_api_schema"]("def demo(): pass", llm)

        self.assertEqual(result, {"name": "demo"})
        self.assertEqual(llm.calls, 2)

    def test_repeated_failures_return_the_existing_error_string(self):
        llm = _StructuredLLM([RuntimeError("provider unavailable")] * 7)

        result = self.ns["function_to_api_schema"]("def demo(): pass", llm)

        self.assertEqual(result, "Error: Could not parse the API schema")
        self.assertEqual(llm.calls, 7)

    def test_error_path_prints_the_api_string_without_raising(self):
        llm = _StructuredLLM([RuntimeError("boom")])
        self.ns["function_to_api_schema"]("def demo(): pass", llm)
        self.assertTrue(any("API string:" in str(entry[0]) for entry in self.output if entry))


class OptionalToolParameterTests(unittest.TestCase):
    """#325 -- optional parameters reach the generated tool schema."""

    def test_source_exposes_optional_parameters_with_function_defaults(self):
        source = _source(UTILS_SOURCE)
        self.assertIn('optional_parameters = api_schema.get("optional_parameters", [])', source)
        self.assertIn("for param in required_parameters + optional_parameters:", source)
        self.assertIn("function_parameters = inspect.signature(api_function).parameters", source)
        self.assertIn("else param.get(\"default\")", source)

    def test_type_mapping_covers_the_optional_parameter_types(self):
        source = _source(UTILS_SOURCE)
        for declared in ("tuple | None", "str | dict", "list[dict[str, str]] | None", '"float": float'):
            self.assertIn(declared, source)

    def test_safe_execute_wrapper_keeps_the_wrapped_signature(self):
        """Without functools.wraps the schema would see (*args, **kwargs)."""
        ns = _extract(UTILS_SOURCE, names=("safe_execute_decorator",), extra={"functools": __import__("functools")})

        def tool(required, optional=None):
            return f"{required}:{optional}"

        wrapped = ns["safe_execute_decorator"](tool)

        self.assertEqual(list(__import__("inspect").signature(wrapped).parameters), ["required", "optional"])
        self.assertEqual(wrapped("a"), "a:None")
        self.assertEqual(wrapped("a", "b"), "a:b")


# ---------------------------------------------------------------------------
# #363 -- get_llm reads BiomniConfig.llm
# ---------------------------------------------------------------------------


class _FakeChatOpenAI:
    def __init__(self, **kwargs):
        self.kwargs = kwargs
        self.model_name = kwargs.get("model")
        self.temperature = kwargs.get("temperature")
        self.openai_api_base = kwargs.get("base_url")


class LlmConfigTests(unittest.TestCase):
    def setUp(self) -> None:
        langchain_openai = types.ModuleType("langchain_openai")
        langchain_openai.ChatOpenAI = _FakeChatOpenAI
        self.patcher = _patched_modules({"langchain_openai": langchain_openai})
        self.patcher.__enter__()
        self.ns = _extract(
            LLM_SOURCE,
            names=("get_llm",),
            extra={
                "os": os,
                "BaseChatModel": object,
                "SourceType": str,
                "ALLOWED_SOURCES": {"OpenAI", "AzureOpenAI", "Anthropic", "Ollama", "Gemini", "Bedrock", "Groq", "Custom"},
                "Optional": __import__("typing").Optional,
                "Literal": __import__("typing").Literal,
                "TYPE_CHECKING": False,
            },
        )

    def tearDown(self) -> None:
        self.patcher.__exit__(None, None, None)

    def _config(self, **overrides):
        values = {
            "llm": "configured-model",
            "temperature": 0.2,
            "source": "Custom",
            "base_url": "http://127.0.0.1:8000/v1",
            "api_key": "test-key",
        }
        values.update(overrides)
        return types.SimpleNamespace(**values)

    def test_config_supplies_the_model_name(self):
        config = self._config()

        llm = self.ns["get_llm"](config=config)

        self.assertIsInstance(llm, _FakeChatOpenAI)
        self.assertEqual(llm.model_name, "configured-model")
        self.assertEqual(llm.temperature, config.temperature)
        self.assertEqual(llm.openai_api_base, config.base_url)

    def test_explicit_model_still_wins(self):
        llm = self.ns["get_llm"](model="explicit-model", config=self._config())

        self.assertEqual(llm.model_name, "explicit-model")

    def test_config_without_llm_model_attribute_does_not_raise(self):
        """The old code read config.llm_model, which BiomniConfig never defines."""
        config = self._config()
        self.assertFalse(hasattr(config, "llm_model"))

        self.ns["get_llm"](config=config)

    def test_biomni_config_field_is_named_llm(self):
        config_module = _load_standalone("biomni_config_under_test", VENDOR / "config.py")
        config = config_module.BiomniConfig()

        self.assertTrue(hasattr(config, "llm"))
        self.assertFalse(hasattr(config, "llm_model"))


# ---------------------------------------------------------------------------
# #347 / #286 -- know-how loader
# ---------------------------------------------------------------------------


class KnowHowLoaderTests(unittest.TestCase):
    def setUp(self) -> None:
        self.module = _load_standalone("know_how_loader_under_test", LOADER_SOURCE)
        self.loader = object.__new__(self.module.KnowHowLoader)

    def strip(self, content: str) -> str:
        return self.loader._strip_metadata(content)

    def test_body_horizontal_rule_is_preserved(self):
        content = "# Protocol\n\nIntro\n\n---\n\n## Overview\n\nKeep this section.\n"

        self.assertEqual(self.strip(content), content.strip())

    def test_metadata_and_its_leading_rule_are_removed(self):
        content = "# Protocol\n\n---\n\n## Metadata\n\n**Authors**: Example\n\n---\n\n## Overview\n\nKeep this section.\n"

        self.assertEqual(self.strip(content), "# Protocol\n\n## Overview\n\nKeep this section.")

    def test_utf8_know_how_document_loads(self):
        """#286 -- Windows defaults to cp1252, which mangles non-ASCII know-how."""
        import tempfile

        body = "# 蛋白质组学流程\n\n中文说明：使用 DIA 定量。\n"
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "proteomics.md"
            path.write_text(body, encoding="utf-8")

            loader = self.module.KnowHowLoader(directory)
            documents = loader.get_all_documents()

        self.assertEqual(len(documents), 1)
        self.assertIn("蛋白质组学流程", documents[0]["content"])

    def test_source_declares_the_encoding(self):
        source = _source(LOADER_SOURCE)
        self.assertIn('with open(filepath, encoding="utf-8") as f:', source)


# ---------------------------------------------------------------------------
# #346 -- retriever index bounds
# ---------------------------------------------------------------------------


class RetrieverIndexTests(unittest.TestCase):
    def setUp(self) -> None:
        messages = types.ModuleType("langchain_core.messages")
        messages.HumanMessage = lambda content: types.SimpleNamespace(content=content)
        langchain_core = types.ModuleType("langchain_core")
        langchain_core.messages = messages
        langchain_openai = types.ModuleType("langchain_openai")
        langchain_openai.ChatOpenAI = object
        self.patcher = _patched_modules(
            {
                "langchain_core": langchain_core,
                "langchain_core.messages": messages,
                "langchain_openai": langchain_openai,
            }
        )
        self.patcher.__enter__()
        module = _load_standalone("biomni_retriever_under_test", RETRIEVER_SOURCE)
        self.retriever = object.__new__(module.ToolRetriever)

    def tearDown(self) -> None:
        self.patcher.__exit__(None, None, None)

    def test_parser_keeps_valid_indices_next_to_a_malformed_token(self):
        response = "TOOLS: [0, not-an-index, 2]\nDATA_LAKE: [1, nope]\nLIBRARIES: [2, bad]\nKNOW_HOW: [3, invalid]"

        self.assertEqual(
            self.retriever._parse_llm_response(response),
            {"tools": [0, 2], "data_lake": [1], "libraries": [2], "know_how": [3]},
        )

    def test_retrieval_ignores_negative_and_out_of_range_indices(self):
        class Response:
            content = "TOOLS: [-1, 1, 9]\nDATA_LAKE: [-1, 0, 9]\nLIBRARIES: [-2, 1, 9]\nKNOW_HOW: [-3, 0, 9]"

        class LLM:
            def invoke(self, messages):
                return Response()

        resources = {
            "tools": ["first", "second"],
            "data_lake": ["lake"],
            "libraries": ["lib0", "lib1"],
            "know_how": ["guide"],
        }

        self.assertEqual(
            self.retriever.prompt_based_retrieval("test", resources, llm=LLM()),
            {"tools": ["second"], "data_lake": ["lake"], "libraries": ["lib1"], "know_how": ["guide"]},
        )

    def test_empty_selection_returns_empty_lists(self):
        class Response:
            content = "TOOLS: []\nDATA_LAKE: []\nLIBRARIES: []\nKNOW_HOW: []"

        class LLM:
            def invoke(self, messages):
                return Response()

        resources = {"tools": ["a"], "data_lake": ["b"], "libraries": ["c"], "know_how": ["d"]}

        self.assertEqual(
            self.retriever.prompt_based_retrieval("test", resources, llm=LLM()),
            {"tools": [], "data_lake": [], "libraries": [], "know_how": []},
        )


# ---------------------------------------------------------------------------
# #322 -- literal-brace safe schema substitution
# ---------------------------------------------------------------------------


class _FakeResponse:
    def __init__(self, content: str) -> None:
        self.content = content


class _ChatLLM:
    def __init__(self, content: str) -> None:
        self.content = content
        self.messages: list = []

    def invoke(self, messages):
        self.messages = messages
        return _FakeResponse(self.content)


class DatabaseSchemaTemplateTests(unittest.TestCase):
    def setUp(self) -> None:
        self.llm = _ChatLLM('{"search_term": "BRCA1[gene]"}')
        self.ns = _extract(
            DB_SOURCE,
            names=("_query_llm_for_api",),
            extra={
                "get_llm": lambda **kwargs: self.llm,
                "SystemMessage": lambda content: types.SimpleNamespace(content=content),
                "HumanMessage": lambda content: types.SimpleNamespace(content=content),
            },
        )

    def query(self, template: str, schema=None) -> str:
        result = self.ns["_query_llm_for_api"](prompt="Find BRCA1 records", schema=schema, system_template=template)
        self.assertTrue(result["success"], result)
        return self.llm.messages[0].content

    def test_literal_json_examples_survive_substitution(self):
        template = (
            "DATABASE SCHEMA:\n{schema}\n\n"
            'Return JSON like {"search_term": "BRCA1[gene]"}.\n'
            'Existing escaped example: {{"full_url": "https://example.test"}}.\n'
            "The response must include {search_term} as a literal reminder."
        )

        system_prompt = self.query(template, schema={"fields": ["gene"]})

        self.assertIn('"fields": [', system_prompt)
        self.assertIn('Return JSON like {"search_term": "BRCA1[gene]"}.', system_prompt)
        self.assertIn('Existing escaped example: {"full_url": "https://example.test"}.', system_prompt)
        self.assertNotIn('{{"full_url"', system_prompt)
        self.assertIn("{search_term} as a literal reminder", system_prompt)
        self.assertNotIn("{schema}", system_prompt)

    def test_template_without_placeholder_is_returned_unchanged(self):
        template = 'Return only {"search_term": "value"}.'

        self.assertEqual(self.query(template, schema={"field": "value"}), template)

    def test_schema_none_leaves_the_template_untouched(self):
        template = 'Return {"a": "{b}"}.'

        self.assertEqual(self.query(template, schema=None), template)


# ---------------------------------------------------------------------------
# #328 -- ClinicalTrials.gov API v2 parameters
# ---------------------------------------------------------------------------


class _RestRecorder:
    def __init__(self, responses: list | None = None) -> None:
        self.responses = list(responses or [])
        self.calls: list = []

    def __call__(self, endpoint=None, method="GET", description="", **kwargs):
        self.calls.append({"endpoint": endpoint, "method": method, "description": description})
        if self.responses:
            return self.responses.pop(0)
        return {"success": True, "result": {}}


OFFICIAL_PHASES = {"NA", "EARLY_PHASE1", "PHASE1", "PHASE2", "PHASE3", "PHASE4"}


class ClinicalTrialsParameterTests(unittest.TestCase):
    def setUp(self) -> None:
        self.rest = _RestRecorder()
        self.ns = _extract(
            DB_SOURCE,
            names=("query_clinicaltrials",),
            extra={
                "_query_rest_api": self.rest,
                "_format_query_results": lambda result: {"formatted": result},
                "_query_llm_for_api": lambda **kwargs: {
                    "success": True,
                    "data": {"full_url": "https://clinicaltrials.gov/api/v2/studies?query.intr=aspirin"},
                },
            },
        )
        self.query = self.ns["query_clinicaltrials"]

    def test_query_intr_endpoint_is_passed_through_with_page_size(self):
        self.rest.responses = [{"success": True, "result": {"studies": []}}]

        result = self.query(endpoint="/studies?query.intr=aspirin", max_results=5)

        self.assertTrue(result["success"])
        url = self.rest.calls[0]["endpoint"]
        self.assertIn("query.intr=aspirin", url)
        self.assertIn("pageSize=5", url)

    def test_filter_advanced_endpoint_is_passed_through_untouched(self):
        self.rest.responses = [{"success": True, "result": {"studies": []}}]

        self.query(endpoint="/studies?query.cond=cancer&filter.advanced=AREA[Phase]PHASE3")

        self.assertIn("filter.advanced=AREA[Phase]PHASE3", self.rest.calls[0]["endpoint"])

    def test_missing_prompt_and_endpoint_is_an_error(self):
        self.assertEqual(self.query()["error"], "Either a prompt or an endpoint must be provided")

    def test_400_on_filter_phase_is_converted_to_filter_advanced(self):
        self.rest.responses = [
            {"success": False, "error": "HTTP 400: `filter.phase` is unknown parameter"},
            {"success": True, "result": {"studies": [{"nctId": "NCT1"}]}},
        ]

        result = self.query(endpoint="/studies?query.cond=cancer&filter.phase=PHASE3")

        self.assertTrue(result["success"])
        retry_url = self.rest.calls[1]["endpoint"]
        self.assertNotIn("filter.phase", retry_url)
        self.assertIn("filter.advanced=AREA%5BPhase%5DPHASE3", retry_url)
        self.assertEqual(result["note"], "Converted unsupported filter.phase to filter.advanced")

    def test_multiple_phases_become_an_or_group(self):
        self.rest.responses = [
            {"success": False, "error": "HTTP 400: `filter.phase` is unknown parameter"},
            {"success": True, "result": {"studies": []}},
        ]

        self.query(endpoint="/studies?query.cond=cancer&filter.phase=PHASE1,PHASE2")

        retry_url = self.rest.calls[1]["endpoint"]
        self.assertIn(
            "filter.advanced=AREA%5BPhase%5DPHASE1%20OR%20AREA%5BPhase%5DPHASE2",
            retry_url,
        )

    def test_unrelated_400_does_not_retry(self):
        self.rest.responses = [{"success": False, "error": "HTTP 400: some other parameter error"}]

        result = self.query(endpoint="/studies?query.cond=cancer")

        self.assertFalse(result["success"])
        self.assertEqual(len(self.rest.calls), 1)

    def test_system_prompt_no_longer_teaches_filter_phase(self):
        source = _source(DB_SOURCE)
        start = source.index("def query_clinicaltrials(")
        end = source.index("def ", start + 10)
        body = source[start:end]

        self.assertNotIn("Use filter.phase", body)
        self.assertIn("filter.advanced=AREA[Phase]", body)
        self.assertIn("NOT filter.intervention", body)
        self.assertIn("query.intr", body)

    def test_docstring_documents_query_intr_and_advanced_phase(self):
        source = _source(DB_SOURCE)
        self.assertIn("query_clinicaltrials(endpoint=\"/studies?query.intr=aspirin\")", source)
        self.assertIn("filter.advanced=AREA[Phase]PHASE3", source)


class ClinicalTrialsSchemaTests(unittest.TestCase):
    def setUp(self) -> None:
        with open(CT_SCHEMA, "rb") as handle:
            self.schema = pickle.load(handle)

    def test_schema_does_not_teach_unsupported_parameters(self):
        serialized = str(self.schema)
        self.assertNotIn("filter.phase", serialized)
        self.assertNotIn("filter.intervention", serialized)

    def test_example_uses_filter_advanced(self):
        parameters = self.schema["examples"]["recruiting_phase3"]["parameters"]
        self.assertIn("filter.advanced", parameters)
        self.assertIn("AREA[Phase]", parameters["filter.advanced"])

    def test_study_phases_match_the_official_api(self):
        self.assertEqual(set(self.schema["study_phases"]), OFFICIAL_PHASES)


# ---------------------------------------------------------------------------
# #320 -- Cellpose 4 segmentation
# ---------------------------------------------------------------------------


class _FakeCellposeModel:
    instances: list = []
    eval_result = None

    def __init__(self, **kwargs):
        self.init_kwargs = kwargs
        self.eval_calls: list = []
        type(self).instances.append(self)

    def eval(self, image, **kwargs):
        self.eval_calls.append((image, kwargs))
        if type(self).eval_result is not None:
            return type(self).eval_result
        import numpy as np

        plane = list(image.shape)
        channel_axis = kwargs.get("channel_axis")
        if channel_axis is not None:
            plane.pop(channel_axis % image.ndim)
        masks = np.zeros(plane, dtype=np.int32)
        masks[1:3, 1:4] = 1
        masks[4:6, 5:8] = 3
        return masks, {"flow": "unused"}, np.array([0.25, 0.75])


class _FakeFigure:
    def savefig(self, path, *args, **kwargs):
        # Real matplotlib writes the file; emulate that so callers can assert the path.
        target = Path(path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(b"\x89PNG\r\n\x1a\n")
        return None


class _FakeAxis:
    def imshow(self, *args, **kwargs):
        return None

    def axis(self, *args, **kwargs):
        return None


class CellposeSegmentationTests(unittest.TestCase):
    """The real function runs; only Cellpose and matplotlib are stubbed."""

    def setUp(self) -> None:
        import numpy as np
        import skimage
        from skimage import io as real_io

        _FakeCellposeModel.instances = []
        _FakeCellposeModel.eval_result = None
        self.recorded_dtypes: list = []

        recorded = self.recorded_dtypes

        def imsave(path, array, **kwargs):
            recorded.append(array.dtype)
            # This environment's tifffile cannot serialise single-band uint32;
            # store a uint16 copy so the label content can still be read back.
            # Multi-band (RGB) images must keep their own dtype.
            array = array.astype(np.uint16) if array.ndim == 2 else array
            real_io.imsave(path, array, check_contrast=False)

        shim = types.SimpleNamespace(imread=real_io.imread, imsave=imsave)

        cellpose = types.ModuleType("cellpose")
        cellpose.models = types.SimpleNamespace(
            CellposeModel=_FakeCellposeModel,
            MODEL_NAMES=["cpsam"],
            get_user_models=lambda: ["custom-model"],
        )
        pyplot = types.ModuleType("matplotlib.pyplot")
        pyplot.subplots = lambda **kwargs: (_FakeFigure(), _FakeAxis())
        pyplot.close = lambda *args, **kwargs: None
        matplotlib = types.ModuleType("matplotlib")
        matplotlib.pyplot = pyplot

        self.patchers = [
            _patched_modules({"cellpose": cellpose, "matplotlib": matplotlib, "matplotlib.pyplot": pyplot}),
            _patched_attributes(skimage, {"io": shim}),
        ]
        for patcher in self.patchers:
            patcher.__enter__()

        self.ns = _extract(MICRO_SOURCE, names=("segment_cells_with_deep_learning",))

    def tearDown(self) -> None:
        for patcher in reversed(self.patchers):
            patcher.__exit__(None, None, None)

    def segment(self, *args, **kwargs) -> str:
        return self.ns["segment_cells_with_deep_learning"](*args, **kwargs)

    def test_rgb_image_segmentation_and_outputs(self):
        import tempfile

        import numpy as np
        from skimage import io as real_io

        with tempfile.TemporaryDirectory() as directory:
            image_path = Path(directory) / "rgb.png"
            save_dir = Path(directory) / "results"
            image = np.zeros((8, 9, 3), dtype=np.uint8)
            image[..., 1] = 100
            real_io.imsave(image_path, image, check_contrast=False)

            log = self.segment(
                str(image_path),
                save_dir=str(save_dir),
                use_gpu=True,
                flow_threshold=0.5,
                cellprob_threshold=-0.25,
                min_size=7,
            )

            self.assertIn("Detected 2 cells", log)
            self.assertIn("native image scale (no rescaling)", log)
            self.assertNotIn("automatically estimated", log)

            model = _FakeCellposeModel.instances[0]
            self.assertEqual(model.init_kwargs, {"pretrained_model": "cpsam", "gpu": True})
            evaluated_image, eval_kwargs = model.eval_calls[0]
            np.testing.assert_array_equal(evaluated_image, image)
            self.assertEqual(
                eval_kwargs,
                {
                    "diameter": None,
                    "channel_axis": -1,
                    "flow_threshold": 0.5,
                    "cellprob_threshold": -0.25,
                    "min_size": 7,
                    "do_3D": False,
                },
            )

            mask = real_io.imread(save_dir / "rgb_masks.tif")
            self.assertEqual(set(np.unique(mask)), {0, 1, 3})
            self.assertEqual(mask.shape, image.shape[:2])
            self.assertTrue((save_dir / "rgb_outlines.png").is_file())
            # recorded[0] is the fixture image itself; the mask is the 2-D write.
            self.assertEqual([str(d) for d in self.recorded_dtypes], ["uint8", "uint32"])

    def test_channel_first_input_infers_axis_zero(self):
        import tempfile

        import numpy as np
        from skimage import io as real_io

        with tempfile.TemporaryDirectory() as directory:
            image_path = Path(directory) / "channel-first.tif"
            real_io.imsave(image_path, np.zeros((2, 8, 9), dtype=np.uint8), check_contrast=False)

            log = self.segment(str(image_path), save_dir=str(Path(directory) / "results"))

        self.assertIn("Channel axis: 0", log)
        _, eval_kwargs = _FakeCellposeModel.instances[0].eval_calls[0]
        self.assertEqual(eval_kwargs["channel_axis"], 0)

    def test_unknown_model_is_rejected_instead_of_silently_falling_back(self):
        import tempfile

        import numpy as np
        from skimage import io as real_io

        with tempfile.TemporaryDirectory() as directory:
            image_path = Path(directory) / "gray.tif"
            real_io.imsave(image_path, np.zeros((8, 9), dtype=np.uint8), check_contrast=False)

            log = self.segment(
                str(image_path),
                model_type="bact_fluor_omni",
                save_dir=str(Path(directory) / "results"),
            )

        self.assertIn("unknown model 'bact_fluor_omni'", log)
        self.assertIn("cpsam", log)
        self.assertEqual(_FakeCellposeModel.instances, [])

    def test_ambiguous_volume_and_stray_channel_axis_are_rejected(self):
        import tempfile

        import numpy as np
        from skimage import io as real_io

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            volume_path = root / "volume.tif"
            gray_path = root / "gray.tif"
            real_io.imsave(volume_path, np.zeros((5, 6, 7), dtype=np.uint8), check_contrast=False)
            real_io.imsave(gray_path, np.zeros((8, 9), dtype=np.uint8), check_contrast=False)

            volume_log = self.segment(str(volume_path), save_dir=str(root / "volume-results"))
            gray_log = self.segment(str(gray_path), channel_axis=0, save_dir=str(root / "gray-results"))

        self.assertIn("cannot infer a channel axis", volume_log)
        self.assertIn("channel_axis must be None", gray_log)
        self.assertEqual(_FakeCellposeModel.instances, [])

    def test_non_cellpose4_eval_result_is_rejected(self):
        import tempfile

        import numpy as np
        from skimage import io as real_io

        with tempfile.TemporaryDirectory() as directory:
            image_path = Path(directory) / "gray.tif"
            real_io.imsave(image_path, np.zeros((8, 9), dtype=np.uint8), check_contrast=False)
            _FakeCellposeModel.eval_result = (np.zeros((8, 9)), {"flow": "unused"})

            log = self.segment(str(image_path), save_dir=str(Path(directory) / "results"))

        self.assertIn("Cellpose 4 model.eval() must return 3 values, got 2", log)

    def test_mask_dtype_is_wide_enough_for_many_labels(self):
        source = _source(MICRO_SOURCE)
        self.assertIn("masks.astype(np.uint32)", source)

    def test_description_defaults_match_the_function_signature(self):
        description = _top_level_assign_literal(MICRO_DESC, "description")
        tool = next(item for item in description if item["name"] == "segment_cells_with_deep_learning")
        schema_defaults = {param["name"]: param["default"] for param in tool["optional_parameters"]}

        tree = _tree(MICRO_SOURCE)
        function = next(
            node
            for node in tree.body
            if isinstance(node, ast.FunctionDef) and node.name == "segment_cells_with_deep_learning"
        )
        arguments = function.args.args[len(function.args.args) - len(function.args.defaults) :]
        function_defaults = {
            argument.arg: ast.literal_eval(default)
            for argument, default in zip(arguments, function.args.defaults, strict=True)
        }

        self.assertEqual(schema_defaults, function_defaults)
        self.assertEqual(schema_defaults["model_type"], "cpsam")


# ---------------------------------------------------------------------------
# provenance
# ---------------------------------------------------------------------------


P1_BACKPORTS = {
    "biomni/agent/a1.py": {"#383", "#319"},
    "biomni/know_how/loader.py": {"#347", "#286"},
    "biomni/llm.py": {"#363"},
    "biomni/model/retriever.py": {"#346"},
    "biomni/tool/database.py": {"#322", "#328"},
    "biomni/tool/literature.py": {"#375"},
    "biomni/tool/microbiology.py": {"#320"},
    "biomni/tool/molecular_biology.py": {"#370"},
    "biomni/tool/schema_db/clinicaltrials.pkl": {"#328"},
    "biomni/tool/tool_description/database.py": {"#382"},
    "biomni/tool/tool_description/literature.py": {"#375"},
    "biomni/tool/tool_description/microbiology.py": {"#320"},
    "biomni/utils.py": {"#365", "#325"},
}


class P1ProvenanceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.lock = json.loads(LOCK.read_text(encoding="utf-8"))

    def test_every_p1_backport_is_declared_with_the_current_hash(self):
        for relative, prs in P1_BACKPORTS.items():
            with self.subTest(file=relative):
                actual = hashlib.sha256(_lf_bytes(VENDOR_ROOT / relative)).hexdigest()
                self.assertEqual(self.lock["files"][relative], actual)

                declared = {
                    "#" + patch["backport"].rsplit("#", 1)[1]
                    for patch in self.lock["localPatches"]
                    if patch["file"] == relative and "backport" in patch
                }
                self.assertTrue(prs.issubset(declared), f"{prs - declared} not declared")
                for patch in self.lock["localPatches"]:
                    if patch["file"] == relative:
                        self.assertEqual(patch["sha256"], actual)

    def test_tree_sha256_still_describes_the_unpatched_upstream_tree(self):
        self.assertEqual(self.lock["treeSha256"], UPSTREAM_TREE_SHA256)

    def test_lock_normalisation_rule_is_unchanged(self):
        self.assertEqual(
            self.lock["normalization"],
            "UTF-8 source text CRLF to LF; binary bytes unchanged",
        )


if __name__ == "__main__":
    unittest.main()
