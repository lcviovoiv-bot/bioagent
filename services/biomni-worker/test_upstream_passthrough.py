"""Upstream passthrough contract for the Biomni integration layer.

产品决策（2026-12-14）：Biomni 全量整合，工具一律走上游原码。本文件替代旧的
``test_offline_tools.py`` 与 22 个 ``test_oracle_*.py``——那批测试断言的是
「本地重写实现」和「fail-closed 桩」的行为，整合后已不存在这些实现。

这里断言的是整合契约本身：

1. 名字映射完整：``TOOL_MAP`` 覆盖全部要接入的工具，值都指向 ``biomni.tool.*``。
2. 上游真的存在：每个名字在对应上游模块源码里都有一个 ``def``（静态 AST 检查，
   不需要装科学栈，也不需要 import biomni）。
3. 没有中间层：``offline_tools.<name>`` 与上游函数是同一个对象（``is`` 成立），
   不存在包装、适配或重写。
4. 失败不伪造：缺模块时抛上游真实的 ``ModuleNotFoundError``，异常文本来自上游。
5. 没有拒绝项：``FAIL_CLOSED_TOOLS`` 为空，不存在「请求即失败」的产品契约。
6. 本层不含算法：文件里没有本地实现的大函数体。

Run from the repository root:
    python -m unittest discover -s services/biomni-worker -p "test_upstream_passthrough.py"
"""

from __future__ import annotations

import ast
import importlib.util
import sys
import types
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODULE_PATH = HERE / "offline_tools.py"
UPSTREAM_ROOT = HERE.parent.parent / "upstream" / "biomni"


def _load_module():
    spec = importlib.util.spec_from_file_location("offline_tools_under_test", MODULE_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ot = _load_module()


class ToolMapShapeTests(unittest.TestCase):
    """名字映射的形状。"""

    def test_tool_map_is_not_empty(self):
        self.assertGreater(len(ot.TOOL_MAP), 0)

    def test_every_value_is_a_biomni_tool_module(self):
        for name, module_path in ot.TOOL_MAP.items():
            with self.subTest(tool=name):
                self.assertTrue(
                    module_path.startswith("biomni.tool."),
                    f"{name} -> {module_path} 不在 biomni.tool 命名空间下",
                )

    def test_every_key_is_an_identifier(self):
        for name in ot.TOOL_MAP:
            with self.subTest(tool=name):
                self.assertTrue(name.isidentifier(), f"{name} 不是合法标识符")

    def test_domains_cover_the_expected_modules(self):
        domains = {m.rsplit(".", 1)[-1] for m in ot.TOOL_MAP.values()}
        # 整合口径下至少覆盖这些域；新增域只会让它变多。
        expected = {
            "biochemistry",
            "bioengineering",
            "bioimaging",
            "cancer_biology",
            "database",
            "genetics",
            "genomics",
            "glycoengineering",
            "immunology",
            "lab_automation",
            "literature",
            "microbiology",
            "molecular_biology",
            "pathology",
            "pharmacology",
            "physiology",
            "protocols",
            "support_tools",
            "synthetic_biology",
            "systems_biology",
        }
        self.assertTrue(expected.issubset(domains), f"缺少域: {expected - domains}")


class UpstreamExistsTests(unittest.TestCase):
    """每个映射名在上游源码里真的有 def。"""

    def test_every_tool_is_defined_upstream(self):
        if not UPSTREAM_ROOT.is_dir():
            self.skipTest(f"vendored upstream 不在 {UPSTREAM_ROOT}")

        missing = []
        for name, module_path in ot.TOOL_MAP.items():
            rel = module_path.replace("biomni.tool.", "") + ".py"
            source_file = UPSTREAM_ROOT / "biomni" / "tool" / rel
            if not source_file.is_file():
                missing.append((name, module_path, "模块文件不存在"))
                continue
            tree = ast.parse(source_file.read_text(encoding="utf-8"))
            defined = {
                node.name
                for node in ast.walk(tree)
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
            }
            if name not in defined:
                missing.append((name, module_path, "上游没有该函数"))

        self.assertEqual(missing, [], f"映射与上游不一致: {missing}")

    def test_no_stale_upstream_names(self):
        """上游改名后，旧名字不能留在映射里（历史教训：generate_transformer_embeddings）。"""
        self.assertNotIn("generate_transformer_embeddings", ot.TOOL_MAP)


class PassthroughIdentityTests(unittest.TestCase):
    """没有中间层：解析结果就是上游对象本身。"""

    def test_getattr_returns_the_upstream_object(self):
        fake = types.ModuleType("fake_upstream_for_test")

        def target_fn(a, b=1):
            """upstream docstring"""
            return a + b

        target_fn.__marker__ = "upstream"
        fake.target_fn = target_fn
        sys.modules["fake_upstream_for_test"] = fake
        self.addCleanup(sys.modules.pop, "fake_upstream_for_test", None)
        self.addCleanup(ot.TOOL_MAP.pop, "target_fn", None)

        ot.TOOL_MAP["target_fn"] = "fake_upstream_for_test"
        resolved = ot.target_fn

        self.assertIs(resolved, target_fn, "解析结果被包装过，不是上游对象本身")
        self.assertEqual(getattr(resolved, "__marker__", None), "upstream")
        self.assertEqual(resolved.__doc__, "upstream docstring")
        self.assertEqual(resolved(41), 42)

    def test_resolution_is_cached_not_rewrapped(self):
        fake = types.ModuleType("fake_upstream_cache")

        def cached_fn():
            return "v"

        fake.cached_fn = cached_fn
        sys.modules["fake_upstream_cache"] = fake
        self.addCleanup(sys.modules.pop, "fake_upstream_cache", None)
        self.addCleanup(ot.TOOL_MAP.pop, "cached_fn", None)
        self.addCleanup(ot.__dict__.pop, "cached_fn", None)

        ot.TOOL_MAP["cached_fn"] = "fake_upstream_cache"
        first = ot.cached_fn
        second = ot.cached_fn
        self.assertIs(first, cached_fn)
        self.assertIs(first, second)
        self.assertIn("cached_fn", ot.__dict__, "解析后应缓存进模块 globals")


class FailureIsRealTests(unittest.TestCase):
    """缺依赖时抛上游真实异常，不伪造、不提前拒绝。"""

    def test_missing_module_raises_real_module_not_found(self):
        self.addCleanup(ot.TOOL_MAP.pop, "ghost_tool", None)
        ot.TOOL_MAP["ghost_tool"] = "module_that_does_not_exist_20261214"
        with self.assertRaises(ModuleNotFoundError) as ctx:
            ot.ghost_tool
        self.assertIn("module_that_does_not_exist_20261214", str(ctx.exception))

    def test_unknown_name_raises_attribute_error(self):
        with self.assertRaises(AttributeError):
            ot.this_tool_was_never_registered

    def test_no_fail_closed_entries(self):
        self.assertEqual(
            ot.FAIL_CLOSED_TOOLS,
            (),
            "整合口径下不存在「请求即失败」的条目",
        )


class CompatibilityTests(unittest.TestCase):
    """旧调用点不会因为整合而中断。"""

    def test_install_upstream_first_is_a_noop(self):
        report = ot.install_upstream_first("auto")
        self.assertEqual(report.get("_mode"), "upstream")
        values = {k: v for k, v in report.items() if not k.startswith("_")}
        self.assertTrue(values)
        self.assertTrue(all(v == "upstream" for v in values.values()))

    def test_upstream_bridge_mode(self):
        self.assertEqual(ot.upstream_bridge_mode(), "upstream")

    def test_list_offline_tools_returns_copies(self):
        first = ot.list_offline_tools()
        self.assertEqual(len(first), len(ot.TOOL_MAP))
        first[0]["name"] = "__mutated__"
        second = ot.list_offline_tools()
        self.assertNotEqual(second[0]["name"], "__mutated__", "应返回副本")

    def test_offline_tools_metadata_has_no_implementation(self):
        for entry in ot.OFFLINE_TOOLS:
            self.assertEqual(entry["parity"], "upstream")
            self.assertNotIn("implementation", entry)


class NoLocalAlgorithmTests(unittest.TestCase):
    """本层不含算法实现。"""

    def test_file_stays_small(self):
        lines = MODULE_PATH.read_text(encoding="utf-8").splitlines()
        self.assertLess(
            len(lines),
            400,
            f"直通层不该长到 {len(lines)} 行；算法实现应在上游，不在本文件",
        )

    def test_no_large_function_bodies(self):
        tree = ast.parse(MODULE_PATH.read_text(encoding="utf-8"))
        offenders = []
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                span = (node.end_lineno or node.lineno) - node.lineno
                if span > 60:
                    offenders.append((node.name, span))
        self.assertEqual(offenders, [], f"疑似本地算法实现: {offenders}")

    def test_no_fail_closed_stub_factory(self):
        """旧的 fail-closed 机制不能以可调用对象的形式残留（docstring 里的说明不算）。"""
        tree = ast.parse(MODULE_PATH.read_text(encoding="utf-8"))
        defined = {
            node.name
            for node in ast.walk(tree)
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
        }
        for banned in (
            "_make_module_import_fail_closed",
            "_bridge_first",
            "_stub_claim_is_stale",
            "_measured_missing_package",
            "_apply_matplotlib_patches",
        ):
            with self.subTest(banned=banned):
                self.assertNotIn(banned, defined, f"旧的 fail-closed 机制未清除: {banned}")
                self.assertFalse(
                    hasattr(ot, banned), f"旧的 fail-closed 机制仍可访问: {banned}"
                )


if __name__ == "__main__":
    unittest.main(verbosity=2)
