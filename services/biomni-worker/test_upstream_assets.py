"""Tests for ``upstream_assets.py`` — the "we skipped nothing from biomni" ledger.

The requirement this suite protects: BioAgent vendors all of upstream biomni, and
the content/metadata half of that claim must be *measured*, not asserted in prose.
So the tests pin real numbers taken from the vendored snapshot rather than round
guesses (a brief that said "expect >800 manifest files" was wrong: the snapshot
has 233 files — the number below is the measured one, and it is allowed to grow).

Where upstream itself is inconsistent the expectation is written down instead of
being papered over:

* :data:`KNOWN_UNDOCUMENTED` — 4 upstream functions that biomni ships **without**
  a tool description. Inventing prose for them would be fabrication; the honest
  move is to publish the gap, which is what :func:`description_coverage` does.
* :data:`KNOWN_ORPHAN_DESCRIPTIONS` — 1 description entry that has no upstream
  function behind it (the implementation lives only inside a class in
  ``bioimaging.py``, so it is not callable as a tool).

Run with either interpreter, both must pass::

    python -m unittest test_upstream_assets
    D:/biomni-parity-venv/Scripts/python.exe -m unittest test_upstream_assets
"""

from __future__ import annotations

import ast
import contextlib
import hashlib
import io
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(HERE))

import upstream_assets as ua  # noqa: E402

MODULE_PATH = HERE / "upstream_assets.py"
TOOL_MATRIX = REPO / "data" / "biomni-tools" / "tool-matrix.json"
INVENTORY = REPO / "data" / "biomni-tools" / "upstream-assets.json"

#: The 22 domain modules of ``biomni/tool`` (measured, not guessed).
DOMAIN_MODULES = frozenset(ua.DOMAIN_MODULES)

#: Upstream functions with no entry in ``tool/tool_description``.
#: Each one is a real gap in biomni 0.x, verified by AST-scanning both sides:
#:   * ``support_tools``  — the matplotlib capture buffer helpers (2 functions),
#:     internal helpers that biomni's agent never exposes to the LLM;
#:   * ``database``       — ``get_hpo_names`` (HPO phenotype label lookup);
#:   * ``bioimaging``     — ``preprocess_image`` (only the *class method* of the
#:     same name is referenced, so no tool schema was ever written for the
#:     module-level function).
#: Do **not** clear this list to make the suite green: an empty set would mean the
#: documentation status changed upstream and the vendored snapshot needs a refresh.
KNOWN_UNDOCUMENTED = (
    "clear_captured_plots",
    "get_captured_plots",
    "get_hpo_names",
    "preprocess_image",
)

#: Description entries with no upstream function of that name.
#: ``create_registration_visualization`` is described in
#: ``tool_description/bioimaging.py`` but exists only as a method inside a class
#: in ``bioimaging.py``, so it cannot be imported or called as a tool.
KNOWN_ORPHAN_DESCRIPTIONS = ("create_registration_visualization",)

#: Measured size of the vendored snapshot (files). Kept as a lower bound so that
#: adding upstream content does not break CI while removing any does.
MEASURED_SNAPSHOT_FILES = 233

#: Measured protocol corpus size: 48 addgene + 34 thermofisher = 82.
MEASURED_PROTOCOLS = 82
MEASURED_ADDGENE = 48
MEASURED_THERMOFISHER = 34

#: Measured number of pickled database schemas.
MEASURED_SCHEMA_DBS = 33


def setUpModule() -> None:  # noqa: N802 - unittest hook
    """Parse the snapshot once for the whole suite (ast.parse of 44 modules ≈ 3 s)."""
    ua.clear_cache()


class PathResolutionTests(unittest.TestCase):
    """``tool_root``/``package_root``/``source_root`` agree with the real layout."""

    def test_tool_root_holds_the_domain_modules(self) -> None:
        tool = ua.tool_root()
        self.assertTrue(tool.is_dir(), tool)
        self.assertEqual(tool.name, "tool")
        self.assertEqual({p.stem for p in tool.glob("*.py")} & DOMAIN_MODULES, set(DOMAIN_MODULES))

    def test_package_and_source_root_are_parents(self) -> None:
        self.assertEqual(ua.package_root(), ua.tool_root().parent)
        self.assertEqual(ua.source_root(), ua.package_root().parent)
        self.assertTrue((ua.package_root() / "tool").is_dir())
        self.assertTrue((ua.source_root() / "biomni_env").is_dir())

    def test_explicit_root_accepts_all_three_levels(self) -> None:
        tool = ua.tool_root()
        for candidate in (tool, ua.package_root(), ua.source_root()):
            with self.subTest(root=candidate.name):
                self.assertEqual(ua.tool_root(candidate), tool)
                self.assertEqual(ua.package_root(candidate), ua.package_root())
                self.assertEqual(ua.source_root(candidate), ua.source_root())

    def test_env_override_wins(self) -> None:
        tool = ua.tool_root()
        probe = (
            "import sys;"
            f"sys.path.insert(0, {str(HERE)!r});"
            "import upstream_assets as ua;"
            "print(ua.tool_root())"
        )
        completed = subprocess.run(
            [sys.executable, "-S", "-c", probe],
            capture_output=True,
            text=True,
            timeout=120,
            env={"BIOMNI_TOOL_ROOT": str(tool), "PATH": ""},
        )
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertEqual(pathlib.Path(completed.stdout.strip()), tool)

    def test_missing_tree_raises_instead_of_returning_empty(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ua.AssetUnavailable):
                ua.descriptions(pathlib.Path(tmp) / "nope")


class ToolFunctionTests(unittest.TestCase):
    """The 227 functions are found by AST, never by importing biomni."""

    def test_twenty_two_domain_modules_and_their_functions(self) -> None:
        functions = ua.tool_functions()
        self.assertEqual({record["stem"] for record in functions.values()}, set(DOMAIN_MODULES))
        self.assertEqual(len(functions), 227)
        self.assertEqual(ua.tool_parse_errors(), [])

    def test_private_helpers_are_not_counted_as_tools(self) -> None:
        functions = ua.tool_functions()
        self.assertTrue(all(not name.startswith("_") for name in functions))
        self.assertNotIn("_validate_pylabrobot_imports", functions)

    def test_module_attribute_is_the_dotted_path(self) -> None:
        functions = ua.tool_functions()
        self.assertEqual(functions["analyze_circular_dichroism_spectra"]["module"],
                         "biomni.tool.biochemistry")

    def test_database_and_support_tools_counts(self) -> None:
        stems = {}
        for record in ua.tool_functions().values():
            stems[record["stem"]] = stems.get(record["stem"], 0) + 1
        self.assertEqual(stems["database"], 41)
        self.assertEqual(stems["support_tools"], 5)


class DescriptionTests(unittest.TestCase):
    """Descriptions are parsed as literals: 22 modules, 224 entries, no execution."""

    def test_twenty_two_description_modules_parsed_without_errors(self) -> None:
        descs = ua.descriptions()
        self.assertEqual(len({d["stem"] for d in descs.values()}), 22)
        self.assertEqual(ua.description_parse_errors(), [])

    def test_entry_shape(self) -> None:
        descs = ua.descriptions()
        self.assertEqual(len(descs), 224)
        for name, record in descs.items():
            with self.subTest(tool=name):
                self.assertEqual(record["name"], name)
                self.assertTrue(record["module"].startswith("biomni.tool.tool_description."))
                self.assertIsInstance(record["description"], str)
                self.assertTrue(record["description"].strip())
                for group in ("required", "optional"):
                    self.assertIsInstance(record[group], list)
                    for param in record[group]:
                        self.assertEqual(set(param), {"name", "type", "default", "description"})

    def test_known_entry_keeps_upstream_parameter_detail(self) -> None:
        record = ua.descriptions()["annotate_celltype_scRNA"]
        self.assertEqual(record["stem"], "genomics")
        names = {param["name"] for param in record["required"]}
        self.assertIn("adata_filename", names)
        optional = {param["name"]: param for param in record["optional"]}
        self.assertEqual(optional["cluster"]["default"], "leiden")
        self.assertEqual(optional["cluster"]["type"], "str")

    def test_parsing_never_imports_biomni_or_langchain(self) -> None:
        probe = (
            "import sys;"
            f"sys.path.insert(0, {str(HERE)!r});"
            "import upstream_assets as ua;"
            "ua.descriptions(); ua.tool_functions();"
            "bad=[m for m in ('biomni','langchain_core','pandas','numpy') if m in sys.modules];"
            "print(','.join(bad))"
        )
        completed = subprocess.run(
            [sys.executable, "-S", "-c", probe],
            capture_output=True,
            text=True,
            timeout=120,
        )
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertEqual(completed.stdout.strip(), "")


class CoverageTests(unittest.TestCase):
    """The function/description gap is published, not hidden."""

    def test_coverage_numbers(self) -> None:
        coverage = ua.description_coverage(ua.tool_functions())
        self.assertGreaterEqual(len(coverage["covered"]), 200)
        self.assertEqual(len(coverage["covered"]), 223)
        self.assertEqual(coverage["missing"], sorted(KNOWN_UNDOCUMENTED))
        self.assertEqual(coverage["orphans"], sorted(KNOWN_ORPHAN_DESCRIPTIONS))

    def test_three_way_partition_is_exact(self) -> None:
        functions = set(ua.tool_functions())
        descs = set(ua.descriptions())
        coverage = ua.description_coverage(functions)
        self.assertEqual(set(coverage["covered"]), functions & descs)
        self.assertEqual(set(coverage["missing"]), functions - descs)
        self.assertEqual(set(coverage["orphans"]), descs - functions)
        self.assertEqual(
            len(coverage["covered"]) + len(coverage["missing"]) + len(coverage["orphans"]),
            len(functions | descs),
        )

    def test_tool_matrix_names_are_all_accounted_for(self) -> None:
        """Every matrix tool either has a description or is a known gap."""
        matrix = json.loads(TOOL_MATRIX.read_text(encoding="utf-8"))
        names = [row["name"] for row in matrix["tools"] if row.get("inInventory")]
        self.assertEqual(len(names), 224)
        self.assertEqual(len(set(names)), 224)
        coverage = ua.description_coverage(names)
        descs = ua.descriptions()
        for name in names:
            with self.subTest(tool=name):
                self.assertTrue(
                    name in descs or name in coverage["missing"],
                    f"{name} 既没有上游描述，也不在 missing 名单里",
                )
        # Against the *matrix* vocabulary nothing is missing: all 224 inventory
        # tools carry an upstream description (223 functions + the description-only
        # ``create_registration_visualization``). The 4 KNOWN_UNDOCUMENTED functions
        # are not part of the 224-tool matrix at all, which the last assertion pins.
        self.assertIn("create_registration_visualization", coverage["covered"])
        self.assertEqual(coverage["missing"], [])
        self.assertEqual(coverage["orphans"], [])
        self.assertEqual(
            sorted(set(ua.tool_functions()) - set(names)), sorted(KNOWN_UNDOCUMENTED)
        )

    def test_undocumented_constants_stay_documented(self) -> None:
        """Guard rail: the KNOWN_* tables must carry an explanation each."""
        for name in KNOWN_UNDOCUMENTED + KNOWN_ORPHAN_DESCRIPTIONS:
            self.assertRegex(name, r"^[a-z][a-z0-9_]+$")
        self.assertTrue(KNOWN_UNDOCUMENTED, "不许为了绿而清空 missing 名单")
        self.assertTrue(KNOWN_ORPHAN_DESCRIPTIONS, "不许为了绿而清空 orphans 名单")


class ProtocolTests(unittest.TestCase):
    """The protocol corpus is complete, hashed and searchable."""

    def test_corpus_size_and_sources(self) -> None:
        records = ua.protocols()
        self.assertEqual(len(records), MEASURED_PROTOCOLS)
        self.assertGreaterEqual(len(records), 80)
        by_source: dict[str, int] = {}
        for record in records:
            by_source[record["source"]] = by_source.get(record["source"], 0) + 1
        self.assertEqual(by_source["addgene"], MEASURED_ADDGENE)
        self.assertEqual(by_source["thermofisher"], MEASURED_THERMOFISHER)
        self.assertEqual(by_source.get("unknown", 0), 0)

    def test_record_shape_and_digest(self) -> None:
        source = ua.source_root()
        for record in ua.protocols():
            with self.subTest(path=record["path"]):
                self.assertEqual(set(record), {"path", "source", "title", "stem", "bytes", "sha256"})
                self.assertIn(record["source"], {"addgene", "thermofisher"})
                self.assertTrue(record["title"])
                self.assertGreater(record["bytes"], 0)
                self.assertRegex(record["sha256"], r"^[0-9a-f]{64}$")
                raw = (source / record["path"]).read_bytes().replace(b"\r\n", b"\n")
                self.assertEqual(hashlib.sha256(raw).hexdigest(), record["sha256"])
                self.assertEqual(len(raw), record["bytes"])

    def test_titles_come_from_the_scraped_header(self) -> None:
        titles = {record["stem"]: record["title"] for record in ua.protocols()}
        self.assertEqual(titles["Addgene_ AAV Production"], "AAV Production")

    def test_search_prefers_title_hits(self) -> None:
        hits = ua.search_protocols("lentivirus production", limit=5)
        self.assertTrue(hits)
        self.assertLessEqual(len(hits), 5)
        self.assertIn("lentivirus", hits[0]["title"].lower())
        self.assertGreaterEqual(hits[0]["score"], hits[-1]["score"])
        self.assertTrue(hits[0]["snippet"])

    def test_search_is_case_insensitive_and_bounded(self) -> None:
        lower = ua.search_protocols("crispr", limit=3)
        upper = ua.search_protocols("CRISPR", limit=3)
        self.assertEqual([h["path"] for h in lower], [h["path"] for h in upper])
        self.assertTrue(lower)
        self.assertLessEqual(len(lower), 3)
        self.assertEqual(len(ua.search_protocols("crispr", limit=1)), 1)
        self.assertEqual(ua.search_protocols("zzzznotarealprotocolterm"), [])

    def test_search_rejects_empty_query(self) -> None:
        with self.assertRaises(ValueError):
            ua.search_protocols("   ...   ")


class SchemaDbTests(unittest.TestCase):
    """The pickled database schema cache is present and non-empty."""

    def test_all_schemas_present_and_non_empty(self) -> None:
        dbs = ua.schema_dbs()
        self.assertGreaterEqual(len(dbs), 5)
        self.assertEqual(len(dbs), MEASURED_SCHEMA_DBS)
        for db in dbs:
            with self.subTest(name=db["name"]):
                self.assertEqual(set(db), {"name", "path", "bytes", "sha256"})
                self.assertGreater(db["bytes"], 0)
                self.assertTrue(db["path"].startswith("biomni/tool/schema_db/"))

    def test_expected_databases_are_covered(self) -> None:
        names = {db["name"] for db in ua.schema_dbs()}
        expected = {
            "cbioportal",
            "chembl",
            "clinicaltrials",
            "clinvar",
            "dailymed",
            "dbsnp",
            "emdb",
            "encode",
            "ensembl",
            "geo",
            "kegg",
            "pdb",
            "pubchem",
            "uniprot",
        }
        self.assertEqual(expected - names, set())


class ManifestTests(unittest.TestCase):
    """Every file of the snapshot is classified; nothing is silently dropped."""

    def test_every_file_has_a_known_kind(self) -> None:
        manifest = ua.content_manifest()
        self.assertGreater(len(manifest), MEASURED_SNAPSHOT_FILES - 5)
        self.assertGreaterEqual(len(manifest), MEASURED_SNAPSHOT_FILES)
        for row in manifest:
            with self.subTest(path=row["path"]):
                self.assertEqual(set(row), {"path", "bytes", "sha256", "kind"})
                self.assertIn(row["kind"], ua.KINDS)
                self.assertNotIn("unclassified", row["kind"])
                self.assertFalse(row["path"].startswith("/"))
                self.assertNotIn("\\", row["path"])
                self.assertRegex(row["sha256"], r"^[0-9a-f]{64}$")

    def test_no_file_falls_back_to_extension_guessing(self) -> None:
        ua.content_manifest()
        self.assertEqual(ua.fallback_classifications(), [])

    def test_kind_totals_cover_the_whole_snapshot(self) -> None:
        manifest = ua.content_manifest()
        report = ua.coverage_report()
        files = sum(bucket["files"] for bucket in report["kinds"].values())
        self.assertEqual(files, len(manifest))
        self.assertEqual(set(report["kinds"]), set(ua.KINDS))
        counts: dict[str, int] = {}
        for row in manifest:
            counts[row["kind"]] = counts.get(row["kind"], 0) + 1
        self.assertEqual(counts["tool_module"], 22)
        self.assertEqual(counts["tool_description"], 22)
        self.assertEqual(counts["protocol_corpus"], MEASURED_PROTOCOLS)
        self.assertEqual(counts["schema_db"], MEASURED_SCHEMA_DBS)
        self.assertGreaterEqual(counts["mcp_example"], 1)
        self.assertGreaterEqual(counts["env_definition"], 10)
        self.assertGreaterEqual(counts["data"], 1)
        self.assertGreaterEqual(counts["runtime"], 1)
        self.assertEqual(sum(counts.values()), len(manifest))

    def test_manifest_paths_are_unique_and_relative_to_the_snapshot(self) -> None:
        manifest = ua.content_manifest()
        paths = [row["path"] for row in manifest]
        self.assertEqual(len(paths), len(set(paths)))
        source = ua.source_root()
        for row in manifest:
            self.assertTrue((source / row["path"]).is_file(), row["path"])

    def test_env_definitions_and_mcp_example_are_inside_the_manifest(self) -> None:
        manifest = {row["path"]: row["kind"] for row in ua.content_manifest()}
        self.assertEqual(manifest["biomni_env/bio_env.yml"], "env_definition")
        self.assertEqual(manifest["biomni_env/fixed_env.yml"], "env_definition")
        self.assertEqual(
            manifest["biomni/tool/example_mcp_tools/pubmed_mcp.py"], "mcp_example"
        )
        self.assertEqual(manifest["biomni/tool/tool_registry.py"], "runtime")
        self.assertEqual(manifest["biomni/tool/__init__.py"], "runtime")

    def test_manifest_is_cached(self) -> None:
        first = ua.content_manifest()
        second = ua.content_manifest()
        self.assertIs(first, second)

    def test_hash_is_stable_across_calls_after_cache_clear(self) -> None:
        first = {row["path"]: row["sha256"] for row in ua.content_manifest()}
        ua.clear_cache()
        second = {row["path"]: row["sha256"] for row in ua.content_manifest()}
        self.assertEqual(first, second)


class ReportTests(unittest.TestCase):
    """``coverage_report`` is the shipped document: shape and internal consistency."""

    def test_schema_and_sections(self) -> None:
        report = ua.coverage_report()
        self.assertEqual(report["schema"], "bioagent.upstream-assets/v1")
        for key in ("counts", "kinds", "descriptions", "protocols", "schemaDb",
                    "runtimeExcluded", "parseErrors"):
            self.assertIn(key, report)

    def test_counts_match_the_detail_sections(self) -> None:
        report = ua.coverage_report()
        counts = report["counts"]
        self.assertEqual(counts["covered"], len(report["descriptions"]["covered"]))
        self.assertEqual(counts["missing"], len(report["descriptions"]["missing"]))
        self.assertEqual(counts["orphans"], len(report["descriptions"]["orphans"]))
        self.assertEqual(counts["protocols"], report["protocols"]["total"])
        self.assertEqual(
            report["protocols"]["total"],
            report["protocols"]["addgene"] + report["protocols"]["thermofisher"],
        )
        self.assertEqual(counts["schemaDbs"], report["schemaDb"]["count"])
        self.assertEqual(counts["schemaDbs"], len(report["schemaDb"]["names"]))
        self.assertEqual(counts["snapshotFiles"], sum(
            bucket["files"] for bucket in report["kinds"].values()
        ))
        self.assertEqual(counts["runtimeFiles"], report["kinds"]["runtime"]["files"])

    def test_runtime_exclusions_explain_every_runtime_file(self) -> None:
        report = ua.coverage_report()
        groups = report["runtimeExcluded"]
        self.assertTrue(groups)
        self.assertEqual(sum(group["files"] for group in groups), report["counts"]["runtimeFiles"])
        for group in groups:
            with self.subTest(path=group["path"]):
                self.assertEqual(set(group), {"path", "why", "files", "bytes"})
                self.assertGreater(group["files"], 0)
                self.assertGreater(len(group["why"]), 30, "排除理由必须写清楚")
        paths = {group["path"] for group in groups}
        for expected in ("biomni/agent", "biomni/eval", "biomni/task", "biomni/model",
                         "biomni/know_how", "biomni/biorxiv_scripts"):
            self.assertIn(expected, paths)

    def test_parse_errors_are_reported_not_swallowed(self) -> None:
        report = ua.coverage_report()
        self.assertEqual(report["parseErrors"], {"toolModules": [], "descriptions": []})

    def test_report_is_json_serialisable_and_deterministic(self) -> None:
        first = json.dumps(ua.coverage_report(), ensure_ascii=False, sort_keys=True)
        ua.clear_cache()
        second = json.dumps(ua.coverage_report(), ensure_ascii=False, sort_keys=True)
        self.assertEqual(first, second)

    def test_committed_inventory_matches_the_tree(self) -> None:
        if not INVENTORY.exists():
            self.skipTest("inventory not generated yet; run scripts/biomni-upstream-assets.py")
        committed = json.loads(INVENTORY.read_text(encoding="utf-8"))
        fresh = ua.coverage_report()
        fresh["files"] = ua.content_manifest()
        self.assertEqual(
            committed,
            json.loads(json.dumps(fresh, ensure_ascii=False)),
            "data/biomni-tools/upstream-assets.json 与上游树不一致，请重跑脚本",
        )


class SyntheticTreeTests(unittest.TestCase):
    """A hand-built tree proves the parser reports gaps instead of hiding them."""

    def _write(self, root: pathlib.Path, relative: str, text: str) -> None:
        path = root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def test_broken_description_module_is_reported(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp) / "snapshot"
            self._write(root, "biomni/tool/__init__.py", "")
            self._write(root, "biomni/tool/genomics.py",
                        "def fn_a(x):\n    return x\n\n\ndef fn_b(y):\n    return y\n")
            self._write(root, "biomni/tool/tool_description/genomics.py",
                        "description = [{'name': 'fn_a', 'description': 'a',"
                        " 'required_parameters': [], 'optional_parameters': []}]\n")
            self._write(root, "biomni/tool/tool_description/broken.py",
                        "description = [{'name': _dynamic()}]\n")
            self._write(root, "biomni/tool/tool_description/nolist.py", "x = 1\n")
            self._write(root, "biomni_env/bio_env.yml", "name: bio\n")
            self._write(root, "docs/guide.md", "# guide\n")
            self._write(root, "README.md", "# readme\n")
            ua.clear_cache()
            try:
                descs = ua.descriptions(root)
                self.assertEqual(sorted(descs), ["fn_a"])
                errors = ua.description_parse_errors(root)
                self.assertEqual(sorted(err["module"] for err in errors), ["broken", "nolist"])
                self.assertEqual(ua.descriptions(root)["fn_a"]["stem"], "genomics")

                coverage = ua.description_coverage(ua.tool_functions(root), root)
                self.assertEqual(coverage["covered"], ["fn_a"])
                self.assertEqual(coverage["missing"], ["fn_b"])
                self.assertEqual(coverage["orphans"], [])

                kinds = {row["path"]: row["kind"] for row in ua.content_manifest(root)}
                self.assertEqual(kinds["biomni/tool/genomics.py"], "tool_module")
                self.assertEqual(kinds["biomni/tool/__init__.py"], "runtime")
                self.assertEqual(kinds["biomni/tool/tool_description/genomics.py"],
                                 "tool_description")
                self.assertEqual(kinds["biomni_env/bio_env.yml"], "env_definition")
                self.assertEqual(kinds["docs/guide.md"], "data")
                self.assertEqual(kinds["README.md"], "data")
                self.assertEqual(ua.fallback_classifications(), [])
            finally:
                ua.clear_cache()


class ImportHygieneTests(unittest.TestCase):
    """``upstream_assets.py`` must stay importable on the bare interpreter."""

    def _tree(self) -> ast.Module:
        return ast.parse(MODULE_PATH.read_text(encoding="utf-8"), filename=str(MODULE_PATH))

    @staticmethod
    def _imported_names(node: ast.AST) -> set[str]:
        names: set[str] = set()
        for child in ast.walk(node):
            if isinstance(child, ast.Import):
                names.update(alias.name.split(".")[0] for alias in child.names)
            elif isinstance(child, ast.ImportFrom) and child.module:
                names.add(child.module.split(".")[0])
        return names

    def test_module_level_imports_are_stdlib_only(self) -> None:
        top_level: set[str] = set()
        for node in self._tree().body:
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                top_level |= self._imported_names(node)
        allowed = set(sys.stdlib_module_names) | {"__future__"}
        self.assertEqual(
            sorted(top_level - allowed),
            [],
            f"upstream_assets.py 在模块级 import 了非标准库模块：{sorted(top_level - allowed)}",
        )

    def test_does_not_import_upstream_bridge(self) -> None:
        imported: set[str] = set()
        for node in self._tree().body:
            imported |= self._imported_names(node)
        self.assertNotIn("upstream_bridge", imported)

    def test_imports_without_site_packages(self) -> None:
        probe = (
            "import sys;"
            f"sys.path.insert(0, {str(HERE)!r});"
            "import upstream_assets as ua;"
            "print(len(ua.content_manifest()))"
        )
        completed = subprocess.run(
            [sys.executable, "-S", "-c", probe],
            capture_output=True,
            text=True,
            timeout=180,
        )
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertGreaterEqual(int(completed.stdout.strip().splitlines()[-1]), MEASURED_SNAPSHOT_FILES - 5)


class ScriptContractTests(unittest.TestCase):
    """``scripts/biomni-upstream-assets.py`` write/check contract (CI depends on it)."""

    @classmethod
    def setUpClass(cls) -> None:
        import importlib.util

        path = REPO / "scripts" / "biomni-upstream-assets.py"
        spec = importlib.util.spec_from_file_location("biomni_upstream_assets_script", path)
        if spec is None or spec.loader is None:  # pragma: no cover - unreadable script
            raise unittest.SkipTest(f"cannot load {path}")
        cls.script = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.script)

    def test_render_is_deterministic_utf8_with_trailing_newline(self) -> None:
        document = self.script.build()
        first = self.script.render(document)
        second = self.script.render(self.script.build())
        self.assertEqual(first, second)
        self.assertTrue(first.endswith("\n"))
        self.assertFalse(first.endswith("\n\n"))
        self.assertIn("实时", self.script.render({"k": "实时"}))  # ensure_ascii=False
        self.assertEqual(json.loads(first)["schema"], "bioagent.upstream-assets/v1")

    def test_write_then_check_round_trips(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            target = pathlib.Path(tmp) / "inventory.json"
            original = self.script.OUTPUT
            self.script.OUTPUT = target
            try:
                with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(
                    io.StringIO()
                ):
                    self.assertEqual(self.script.main([]), 0)
                    self.assertTrue(target.exists())
                    self.assertEqual(self.script.main(["--check"]), 0)

                    target.write_text('{"schema": "stale"}\n', encoding="utf-8")
                    self.assertEqual(self.script.main(["--check"]), 2)

                    target.unlink()
                    self.assertEqual(self.script.main(["--check"]), 2)
            finally:
                self.script.OUTPUT = original


if __name__ == "__main__":
    unittest.main(verbosity=2)
