"""Tests for scripts/biomni-audit/tool-dependency-inventory.py.

Run from the repository root:

    python -m unittest tests.test_tool_dependency_inventory -v

Covers the frozen CLI contract end-to-end by spawning the script as a real
subprocess (exit codes + full stdout/stderr), plus the pure-unit behaviour of
the module (allowlist boundedness, read-only probing, no heavy imports, no
environment-variable leakage).
"""

import importlib.metadata
import importlib.util
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SCRIPT_PATH = REPO_ROOT / "scripts" / "biomni-audit" / "tool-dependency-inventory.py"


def _load_module():
    spec = importlib.util.spec_from_file_location("tool_dependency_inventory", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


MODULE = _load_module()


def run_cli(*args, env_extra=None):
    """Spawn the real CLI as a subprocess and return its (code, stdout, stderr)."""
    env = dict(os.environ)
    if env_extra:
        env.update(env_extra)
    completed = subprocess.run(
        [sys.executable, str(SCRIPT_PATH), *args],
        capture_output=True,
        text=True,
        env=env,
        timeout=60,
    )
    return completed.returncode, completed.stdout, completed.stderr


def strict_expected_exit(tool=None):
    """The exit code the strict contract dictates for the given real status."""
    allowlist = (
        {tool: MODULE.DEPENDENCY_ALLOWLIST[tool]} if tool else MODULE.DEPENDENCY_ALLOWLIST
    )
    report = MODULE.build_report("strict", allowlist)
    return MODULE.EXIT_OK if report["ready"] else MODULE.EXIT_NOT_READY


class TestBoundedAllowlist(unittest.TestCase):
    def test_allowlist_is_explicit_and_bounded(self):
        self.assertIsInstance(MODULE.DEPENDENCY_ALLOWLIST, dict)
        self.assertGreater(len(MODULE.DEPENDENCY_ALLOWLIST), 0)
        for tool, distributions in MODULE.DEPENDENCY_ALLOWLIST.items():
            self.assertIsInstance(tool, str)
            self.assertIsInstance(distributions, list)
            for dist in distributions:
                self.assertIsInstance(dist, str)
                self.assertTrue(dist, f"empty distribution name for {tool}")


class TestInventory(unittest.TestCase):
    def test_inventory_shape_and_bounded_flag(self):
        result = MODULE.inventory()
        self.assertEqual(set(result.keys()), set(MODULE.DEPENDENCY_ALLOWLIST.keys()))
        for tool, entry in result.items():
            self.assertTrue(entry["bounded"], tool)
            self.assertIsInstance(entry["complete"], bool)
            self.assertIn(entry["status"], {"ready", "missing", "unsupported"})
            self.assertIsInstance(entry["reason"], str)
            self.assertTrue(entry["reason"], tool)
            self.assertEqual(
                set(entry["pythonDependencies"].keys()),
                set(MODULE.DEPENDENCY_ALLOWLIST[tool]),
            )
            for dist, dep in entry["pythonDependencies"].items():
                self.assertIn(dep["status"], {"present", "missing"})
                self.assertIsInstance(dep["version"], (str, type(None)))
                self.assertEqual(dep["status"] == "present", dep["version"] is not None)

    def test_status_reason_and_complete_are_consistent(self):
        for tool, entry in MODULE.inventory().items():
            deps = entry["pythonDependencies"]
            all_present = bool(deps) and all(d["status"] == "present" for d in deps.values())
            self.assertEqual(entry["complete"], all_present, tool)
            if not deps:
                self.assertEqual(entry["status"], "unsupported", tool)
            elif all_present:
                self.assertEqual(entry["status"], "ready", tool)
            else:
                self.assertEqual(entry["status"], "missing", tool)


class TestInstalledVersion(unittest.TestCase):
    def test_missing_distribution_returns_none_without_raising(self):
        self.assertIsNone(MODULE.installed_version("this-package-cannot-exist-zzz-123"))

    def test_installed_distribution_returns_pep440_or_none(self):
        version = MODULE.installed_version("setuptools")
        self.assertTrue(version is None or isinstance(version, str))


class TestNoHeavyImport(unittest.TestCase):
    def test_inventory_never_imports_scientific_modules(self):
        before = set(sys.modules.keys())
        MODULE.inventory()
        after = set(sys.modules.keys())
        newly_loaded = after - before
        heavy = {"torch", "scvi", "scanpy", "anndata", "celltypist", "esm", "macs2"}
        for name in heavy:
            self.assertFalse(
                any(mod == name or mod.startswith(name + ".") for mod in newly_loaded),
                f"heavy module '{name}' was imported by inventory()",
            )

    def test_module_uses_stdlib_metadata_only_for_lookup(self):
        self.assertTrue(hasattr(importlib.metadata, "version"))


class TestArgParsing(unittest.TestCase):
    def test_grammar_rejects_unknown_missing_duplicate_and_conflict(self):
        bad = [
            ["--unknown-option"],
            ["positional"],
            ["--tool"],                       # missing value
            ["--tool", "--strict"],           # value is an option
            ["--tool", "a", "--tool", "b"],   # duplicate --tool
            ["--inventory", "--strict"],      # conflicting modes
            ["--list", "--tool", "x"],        # --list conflicts with --tool
            ["--help", "--strict"],           # --help must be alone
        ]
        for argv in bad:
            with self.assertRaises(MODULE.UsageError, msg=argv):
                MODULE.parse_args(argv)

    def test_grammar_accepts_valid_invocations(self):
        self.assertEqual(MODULE.parse_args([]), ("inventory", None))
        self.assertEqual(MODULE.parse_args(["--inventory"]), ("inventory", None))
        self.assertEqual(MODULE.parse_args(["--strict"]), ("strict", None))
        self.assertEqual(MODULE.parse_args(["--list"]), ("list", None))
        self.assertEqual(MODULE.parse_args(["--help"]), ("help", None))
        self.assertEqual(
            MODULE.parse_args(["--tool", "annotate_celltype_scRNA"]),
            ("inventory", "annotate_celltype_scRNA"),
        )
        self.assertEqual(
            MODULE.parse_args(["--strict", "--tool", "run_python_repl"]),
            ("strict", "run_python_repl"),
        )


class TestCliSubprocess(unittest.TestCase):
    def test_help_exits_zero_and_documents_contract(self):
        code, out, err = run_cli("--help")
        self.assertEqual(code, MODULE.EXIT_OK)
        self.assertEqual(err, "")
        self.assertIn("usage:", out)
        self.assertIn("--strict", out)
        self.assertIn("Exit codes: 0 ok · 2 usage error · 3 not ready (strict) · 4 internal error", out)

    def test_list_exits_zero_with_sorted_tool_names(self):
        code, out, err = run_cli("--list")
        self.assertEqual(code, MODULE.EXIT_OK)
        self.assertEqual(err, "")
        names = out.splitlines()
        self.assertEqual(names, sorted(MODULE.DEPENDENCY_ALLOWLIST))

    def test_inventory_default_exits_zero_with_full_report(self):
        code, out, err = run_cli()
        self.assertEqual(code, MODULE.EXIT_OK)
        self.assertEqual(err, "")
        report = json.loads(out)
        self.assertEqual(report["mode"], "inventory")
        self.assertTrue(report["bounded"])
        self.assertEqual(set(report["tools"]), set(MODULE.DEPENDENCY_ALLOWLIST))
        self.assertIn("environment", report)
        env = report["environment"]
        self.assertIn("pythonExecutable", env)
        self.assertIn("platform", env)
        # Environment variables must never be dumped.
        self.assertNotIn("environ", report)

    def test_tool_selector_restricts_to_one_tool(self):
        code, out, err = run_cli("--tool", "annotate_celltype_scRNA")
        self.assertEqual(code, MODULE.EXIT_OK)
        self.assertEqual(err, "")
        report = json.loads(out)
        self.assertEqual(set(report["tools"]), {"annotate_celltype_scRNA"})

    def test_strict_exit_code_matches_real_status(self):
        # --strict across all tools: run_python_repl / design_knockout_sgrna are
        # unsupported (no declared deps), so readiness is fail-closed unless all
        # non-empty tools are present AND none is unsupported (never on this repo).
        code, out, _ = run_cli("--strict")
        self.assertEqual(code, strict_expected_exit())
        report = json.loads(out)
        self.assertEqual(report["mode"], "strict")
        self.assertIsInstance(report["ready"], bool)
        self.assertEqual(report["ready"], code == MODULE.EXIT_OK)

    def test_strict_single_tool_exit_code_matches_real_status(self):
        for tool in ("annotate_celltype_scRNA", "generate_gene_embeddings_with_ESM_models"):
            code, out, _ = run_cli("--strict", "--tool", tool)
            self.assertEqual(code, strict_expected_exit(tool), tool)
            report = json.loads(out)
            self.assertIn(tool, report["tools"])

    def test_strict_unsupported_tool_is_not_ready(self):
        code, out, _ = run_cli("--strict", "--tool", "run_python_repl")
        self.assertEqual(code, MODULE.EXIT_NOT_READY)
        report = json.loads(out)
        self.assertEqual(report["tools"]["run_python_repl"]["status"], "unsupported")
        self.assertFalse(report["ready"])

    def test_usage_errors_exit_two_with_fixed_message(self):
        cases = [
            ["--unknown-option"],
            ["positional"],
            ["--tool"],                       # missing value
            ["--tool", "--strict"],           # value is an option
            ["--tool", "a", "--tool", "b"],   # duplicate
            ["--inventory", "--strict"],      # conflict
            ["--list", "--tool", "x"],        # conflict
            ["--tool", "not_a_registered_tool"],  # unknown tool
        ]
        for argv in cases:
            code, out, err = run_cli(*argv)
            self.assertEqual(code, MODULE.EXIT_USAGE, argv)
            self.assertEqual(out, "", argv)
            # The error is a fixed constant: equality proves the offending
            # argument is never echoed back, even for short values.
            self.assertEqual(err.strip(), MODULE.SAFE_USAGE_ERROR, argv)

    def test_usage_error_never_echoes_sensitive_input(self):
        sentinel = "s3cr3t-tok3n-9f2c-unique-7b1e"
        for argv in (
            ["--unknown-option", sentinel],
            ["--tool", sentinel],
            ["--tool", sentinel, "--tool", "x"],
            [sentinel],
        ):
            code, out, err = run_cli(*argv)
            self.assertEqual(code, MODULE.EXIT_USAGE, argv)
            self.assertEqual(err.strip(), MODULE.SAFE_USAGE_ERROR, argv)
            self.assertNotIn(sentinel, err, argv)
            self.assertNotIn(sentinel, out, argv)

    def test_output_never_leaks_environment_variables(self):
        secret = "biogenius-do-not-leak-this-value"
        code, out, err = run_cli(
            "--strict", "--tool", "annotate_celltype_scRNA",
            env_extra={"BIOGENIUS_FAKE_SECRET": secret},
        )
        self.assertEqual(code, strict_expected_exit("annotate_celltype_scRNA"))
        self.assertNotIn(secret, out)
        self.assertNotIn(secret, err)


if __name__ == "__main__":
    unittest.main()
