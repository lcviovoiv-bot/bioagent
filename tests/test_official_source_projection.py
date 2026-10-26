import ast
import __future__
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("official_source_projection", ROOT / "scripts/sync-official-biomni-source.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
SOURCE = ROOT / "upstream/biomni"


class SourceProjectionTests(unittest.TestCase):
    def test_changed_function_body_changes_implementation_digest(self):
        original = ast.parse("def protocol():\n    return {'ok': True}\n").body[0]
        changed = ast.parse("def protocol():\n    return {'ok': False}\n").body[0]
        self.assertNotEqual(module.implementation_ast_dump(original), module.implementation_ast_dump(changed))

    def test_empty_type_parameters_do_not_change_pinned_implementation_digest(self):
        function = ast.parse("def protocol():\n    value = {'ok': True}\n    return value\n").body[0]
        function._fields = tuple(field for field in function._fields if field != "type_params")
        legacy_dump = module.implementation_ast_dump(function)
        function._fields += ("type_params",)
        function.type_params = []
        self.assertEqual(module.implementation_ast_dump(function), legacy_dump)
        # Normalization must not alter the source AST or erase real parameters.
        self.assertIn("type_params", function._fields)
        function.type_params = [ast.Name(id="T", ctx=ast.Load())]
        self.assertNotEqual(module.implementation_ast_dump(function), legacy_dump)

    def test_committed_projection_is_exact_and_deterministic(self):
        actual = module.projection(SOURCE)
        self.assertEqual(actual, json.loads(module.OUTPUT.read_text(encoding="utf-8")))
        self.assertEqual(actual, module.projection(SOURCE))
        self.assertGreaterEqual(len(actual["tools"]), 200)
        self.assertEqual(len(actual["tools"]), len({t["name"] for t in actual["tools"]}))

    def test_protocol_matches_actual_original_function_result(self):
        source = (SOURCE / "biomni/tool/molecular_biology.py").read_text(encoding="utf-8")
        fn = next(n for n in ast.parse(source).body if isinstance(n, ast.FunctionDef) and n.name == "get_oligo_annealing_protocol")
        # Execute the exact upstream constant-return function, not a local port.
        namespace = {"__builtins__": {}}
        tree = ast.Module(body=[fn], type_ignores=[])
        exec(compile(tree, "locked-official-function", "exec", flags=__future__.annotations.compiler_flag), namespace)
        expected = namespace[fn.name]()
        actual = module.projection(SOURCE)["oligoAnnealingProtocol"]["value"]
        self.assertEqual(actual, expected)
        self.assertEqual(actual["steps"][0]["total_volume"], "10 μl")
        self.assertEqual(actual["steps"][1]["program"][1]["rate"], "5°C/minute")

    def test_changed_source_is_rejected_before_projection(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "biomni/tool").mkdir(parents=True)
            (root / "LICENSE").write_bytes((SOURCE / "LICENSE").read_bytes())
            (root / "biomni/tool/molecular_biology.py").write_bytes((SOURCE / "biomni/tool/molecular_biology.py").read_bytes() + b"\n# changed\n")
            with self.assertRaisesRegex(ValueError, "official_source_lock_mismatch"):
                module.projection(root)

    def test_nonliteral_protocol_is_never_executed(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "biomni/tool").mkdir(parents=True)
            (root / "LICENSE").write_bytes((SOURCE / "LICENSE").read_bytes())
            raw = b"def get_oligo_annealing_protocol():\n    protocol = dangerous_call()\n    return protocol\n"
            (root / "biomni/tool/molecular_biology.py").write_bytes(raw)
            lock = json.loads(module.LOCK.read_text(encoding="utf-8"))
            lock["files"]["biomni/tool/molecular_biology.py"] = hashlib.sha256(raw).hexdigest()
            local_lock = root / "test.lock.json"
            local_lock.write_text(json.dumps(lock), encoding="utf-8")
            with self.assertRaises(ValueError):
                module.projection(root, local_lock)


if __name__ == "__main__":
    unittest.main()
