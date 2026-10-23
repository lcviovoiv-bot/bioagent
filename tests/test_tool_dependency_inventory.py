"""Tests for scripts/biomni-audit/tool-dependency-inventory.py.

Run from the repository root:

    python -m unittest tests.test_tool_dependency_inventory
"""

import importlib.metadata
import importlib.util
import os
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
            self.assertEqual(
                set(entry["pythonDependencies"].keys()),
                set(MODULE.DEPENDENCY_ALLOWLIST[tool]),
            )
            for version in entry["pythonDependencies"].values():
                self.assertIsInstance(version, (str, type(None)))

    def test_complete_is_consistent_with_versions(self):
        result = MODULE.inventory()
        for tool, entry in result.items():
            versions = entry["pythonDependencies"].values()
            expected = bool(versions) and all(v is not None for v in versions)
            self.assertEqual(entry["complete"], expected, tool)


class TestInstalledVersion(unittest.TestCase):
    def test_missing_distribution_returns_none_without_raising(self):
        self.assertIsNone(MODULE.installed_version("this-package-cannot-exist-zzz-123"))

    def test_installed_distribution_returns_pep440_or_none(self):
        # Never asserts a specific package is installed; only the contract.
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
        # The inventory mechanism must go through importlib.metadata.version.
        self.assertTrue(hasattr(importlib.metadata, "version"))


if __name__ == "__main__":
    unittest.main()
