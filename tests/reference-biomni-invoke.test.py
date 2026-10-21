from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


REPO = Path(__file__).resolve().parents[1]
MODULE_PATH = REPO / "pipelines" / "tianhe" / "biomni_invoke.py"
SPEC = importlib.util.spec_from_file_location("biomni_invoke_under_test", MODULE_PATH)
assert SPEC and SPEC.loader
invoke_module = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = invoke_module
SPEC.loader.exec_module(invoke_module)


def tool_row(name: str, required: list[str], optional: list[str] | None = None) -> dict:
    def params(names: list[str]) -> list[dict]:
        return [{"name": parameter, "type": "str", "hasDefault": parameter not in required} for parameter in names]

    return {
        "name": name,
        "module": "test_tools",
        "required": params(required),
        "optional": params(optional or []),
        "descriptionPresent": True,
        "functionDefinedInMatchingModule": True,
        "implementationAstHash": "a" * 64,
        "executionStatus": "static_function_present_not_executed",
    }


class BiomniInvokeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory(prefix="biomni-invoke-test-")
        self.root = Path(self.temp.name)
        self.manifest = self.root / "inventory.json"
        self.lake = self.root / "lake"
        self.lake.mkdir()
        self.subdir = self.lake / "subdir"
        self.subdir.mkdir()
        data = {
            "schemaVersion": 1,
            "sources": [{
                "source": {"label": "upstream/biomni", "versionHash": "b" * 64},
                "tools": [
                    tool_row("optional_lake", ["query"], ["data_lake_path"]),
                    tool_row("required_lake", ["gene", "data_lake_path"]),
                    tool_row("plain_tool", ["sample"]),
                    tool_row("kwargs_tool", ["known"]),
                ],
            }],
        }
        self.manifest.write_text(json.dumps(data), encoding="utf-8")
        self.calls: list[tuple[str, dict]] = []

        def optional_lake(query, data_lake_path=None):
            self.calls.append(("optional_lake", {"query": query, "data_lake_path": data_lake_path}))
            return {"ok": True, "data_lake_path": data_lake_path}

        def required_lake(gene, data_lake_path):
            self.calls.append(("required_lake", {"gene": gene, "data_lake_path": data_lake_path}))
            return {"ok": True, "data_lake_path": data_lake_path}

        def plain_tool(sample):
            self.calls.append(("plain_tool", {"sample": sample}))
            return {"ok": True}

        def kwargs_tool(known, **kwargs):
            self.calls.append(("kwargs_tool", {"known": known, **kwargs}))
            return {"ok": True}

        self.stub_module = type("StubModule", (), {
            "optional_lake": staticmethod(optional_lake),
            "required_lake": staticmethod(required_lake),
            "plain_tool": staticmethod(plain_tool),
            "kwargs_tool": staticmethod(kwargs_tool),
        })()

        def importer(module_name: str):
            if module_name != "biomni.tool.test_tools":
                raise ModuleNotFoundError(module_name)
            return self.stub_module

        self.importer = importer
        self.env = patch.dict(os.environ, {}, clear=True)
        self.env.start()
        self.addCleanup(self.env.stop)

    def tearDown(self) -> None:
        self.temp.cleanup()

    def invoke(self, name: str, args: dict, **kwargs):
        return invoke_module.invoke_tool(name, "test_tools", args, manifest_path=self.manifest, importer=self.importer, **kwargs)

    def test_optional_lake_tool_runs_without_lake_and_does_not_receive_injected_path(self) -> None:
        result = self.invoke("optional_lake", {"query": "x"})
        self.assertEqual(result["ok"], True)
        self.assertIsNone(self.calls[-1][1]["data_lake_path"])

    def test_required_lake_is_injected_only_from_server_config(self) -> None:
        with self.assertRaises(invoke_module.InvocationError) as error:
            self.invoke("required_lake", {"gene": "TP53"})
        self.assertEqual(error.exception.exit_code, 6)
        self.assertEqual(self.calls, [])
        os.environ[invoke_module.DATA_LAKE_ROOT_ENV] = str(self.lake)
        result = self.invoke("required_lake", {"gene": "TP53"})
        self.assertEqual(result["data_lake_path"], str(self.lake.resolve()))

    def test_explicit_data_lake_path_must_stay_under_configured_root(self) -> None:
        os.environ[invoke_module.DATA_LAKE_ROOT_ENV] = str(self.lake)
        accepted = self.invoke("optional_lake", {"query": "x", "data_lake_path": str(self.subdir)})
        self.assertEqual(accepted["data_lake_path"], str(self.subdir.resolve()))
        outside = self.root / "outside"
        outside.mkdir()
        with self.assertRaises(invoke_module.InvocationError) as error:
            self.invoke("optional_lake", {"query": "x", "data_lake_path": str(outside)})
        self.assertEqual(error.exception.exit_code, 6)

    def test_unknown_tool_and_unknown_parameters_fail_before_tool_execution(self) -> None:
        with self.assertRaises(invoke_module.InvocationError) as error:
            self.invoke("not_allowlisted", {})
        self.assertEqual(error.exception.exit_code, 3)
        with self.assertRaises(invoke_module.InvocationError) as error:
            self.invoke("kwargs_tool", {"known": "ok", "not_in_schema": "rejected"})
        self.assertEqual(error.exception.exit_code, 4)
        self.assertEqual(self.calls, [])

    def test_inspect_signature_binding_rejects_missing_required_arguments(self) -> None:
        with self.assertRaises(invoke_module.InvocationError) as error:
            self.invoke("plain_tool", {})
        self.assertEqual(error.exception.exit_code, 4)
        self.assertIn("sample", str(error.exception))
        self.assertEqual(self.calls, [])

    def test_missing_inventory_fails_closed_before_import(self) -> None:
        with self.assertRaises(invoke_module.InvocationError) as error:
            invoke_module.invoke_tool("plain_tool", "test_tools", {"sample": "s"}, manifest_path=self.root / "missing.json", importer=self.importer)
        self.assertEqual(error.exception.exit_code, 5)
        self.assertEqual(self.calls, [])


if __name__ == "__main__":
    unittest.main()
