"""Layer A P1 backport: #276 lazy heavy imports in ``biomni/tool/genomics.py``.

The module used to import ``esm``, ``gseapy``, ``pybiomart`` and ``tqdm`` at load
time, so any caller paid for the ESM/scanpy stack (and import failed outright when
those packages were absent). After the backport they are imported inside the three
functions that use them.

Verification here is behavioural, not just textual: the module is executed with the
*remaining* third-party imports stubbed but with ``esm``/``gseapy``/``pybiomart``/
``tqdm`` deliberately **absent** from ``sys.modules``. If any of them were still a
module-level import, the load would raise ``ModuleNotFoundError``. A static check
then pins which functions own the lazy imports.
"""

from __future__ import annotations

import ast
import importlib.util
import sys
import types
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
GENOMICS = REPO / "upstream" / "biomni" / "biomni" / "tool" / "genomics.py"

LAZY_ONLY = {"esm", "gseapy", "pybiomart", "tqdm"}
STUBBED = ("gget", "numpy", "pandas", "requests", "scanpy", "torch")

OWNERS = {
    "interspecies_gene_conversion": {"pybiomart"},
    "generate_gene_embeddings_with_ESM_models": {"esm", "tqdm"},
    "get_gene_set_enrichment_analysis_supported_database_list": {"gseapy"},
}


class _StubModule(types.ModuleType):
    """Module stub whose attributes resolve to throwaway classes (fine for annotations)."""

    def __getattr__(self, name):  # noqa: D105 - attribute-style import stub
        if name.startswith("__"):
            raise AttributeError(name)
        return type(name, (), {})


def _lf_bytes(path: Path) -> bytes:
    return path.read_bytes().replace(b"\r\n", b"\n")


def _tree() -> ast.Module:
    return ast.parse(_lf_bytes(GENOMICS).decode("utf-8"), filename=str(GENOMICS))


def _imported_names(node: ast.AST) -> set:
    names = set()
    for child in ast.walk(node):
        if isinstance(child, ast.Import):
            names.update(alias.name.split(".")[0] for alias in child.names)
        elif isinstance(child, ast.ImportFrom) and child.module:
            names.add(child.module.split(".")[0])
    return names


class LazyImportStaticTests(unittest.TestCase):
    def test_module_level_no_longer_imports_the_heavy_stack(self):
        top_level = set()
        for node in _tree().body:
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                top_level |= _imported_names(node)

        self.assertFalse(
            top_level & LAZY_ONLY,
            f"genomics.py still imports {sorted(top_level & LAZY_ONLY)} at module level",
        )
        # The lightweight imports stay where they were.
        for expected in ("gget", "numpy", "pandas", "requests", "scanpy", "torch"):
            self.assertIn(expected, top_level)

    def test_each_heavy_import_lives_in_the_function_that_needs_it(self):
        tree = _tree()
        functions = {node.name: node for node in tree.body if isinstance(node, ast.FunctionDef)}

        for name, expected in OWNERS.items():
            with self.subTest(function=name):
                self.assertIn(name, functions, "the function was renamed; update this test")
                local = _imported_names(functions[name])
                self.assertTrue(
                    expected <= local,
                    f"{name} must import {sorted(expected)} itself, got {sorted(local)}",
                )

    def test_no_lazy_import_leaks_into_another_function(self):
        tree = _tree()
        for node in tree.body:
            if not isinstance(node, ast.FunctionDef) or node.name in OWNERS:
                continue
            leaked = _imported_names(node) & LAZY_ONLY
            self.assertFalse(leaked, f"{node.name} unexpectedly imports {sorted(leaked)}")


class LazyImportRuntimeTests(unittest.TestCase):
    def test_module_loads_with_the_heavy_stack_absent(self):
        saved = {name: sys.modules.get(name) for name in STUBBED + tuple(LAZY_ONLY)}
        saved_biomni_llm = sys.modules.get("biomni.llm")
        try:
            for name in LAZY_ONLY:
                sys.modules.pop(name, None)
            for name in STUBBED:
                sys.modules[name] = _StubModule(name)
            llm = _StubModule("biomni.llm")
            llm.get_llm = lambda *args, **kwargs: None
            sys.modules["biomni.llm"] = llm

            spec = importlib.util.spec_from_file_location("biomni_genomics_under_test", GENOMICS)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)

            self.assertTrue(callable(module.interspecies_gene_conversion))
            # The lazy names must not exist at module scope.
            self.assertFalse(hasattr(module, "esm"))
            self.assertFalse(hasattr(module, "gseapy"))
        finally:
            for name, original in saved.items():
                if original is None:
                    sys.modules.pop(name, None)
                else:
                    sys.modules[name] = original
            if saved_biomni_llm is None:
                sys.modules.pop("biomni.llm", None)
            else:
                sys.modules["biomni.llm"] = saved_biomni_llm


if __name__ == "__main__":
    unittest.main()
