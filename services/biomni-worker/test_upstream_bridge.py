"""Tests for the upstream-biomni bridge (``upstream_bridge.py``).

What is under test
------------------
``upstream_bridge`` is what turns "125 fail-closed entries with invented
ModuleNotFoundError strings" into "run biomni's own code when it can actually be
imported". It does that with a synthetic package shim (empty ``biomni`` /
``biomni.tool`` modules whose ``__path__`` points at the real directories), which
is why the interesting assertions are about *measurement*:

* the AST discovery really finds the vendored functions (~227) without importing
  anything,
* ``signature()`` works on an interpreter where the module cannot be imported,
* ``status()`` reports the **real** import error instead of a guess,
* the shim is idempotent and can be switched off by environment variable,
* ``call()`` preserves the original exception object (``.original_error``),
* ``offline_tools.install_upstream_first("local")`` restores the pre-revival
  behaviour byte for byte, and ``"auto"`` really rebinds every fail-closed name,
* ``upstream_bridge.py`` itself imports only the standard library at module scope
  (same rule ``test_layera_p0_lazy_imports.py`` enforces for the worker layer).

Everything here is standard library only and works on a bare interpreter with no
third-party packages at all: the bridge only measures, it never requires numpy or
pandas to be present.

Run (either interpreter):

    python -m unittest test_upstream_bridge -v
    D:/biomni-parity-venv/Scripts/python.exe -m unittest test_upstream_bridge -v
"""

from __future__ import annotations

import ast
import importlib.util
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
BRIDGE_PATH = HERE / "upstream_bridge.py"
OFFLINE_TOOLS_PATH = HERE / "offline_tools.py"

if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import upstream_bridge as bridge  # noqa: E402

#: 这 7 个上游函数确实没有参数，``signature()`` 返回空列表是正确结果，不是解析失败。
ZERO_ARG_FUNCTIONS = frozenset(
    {
        "get_gene_set_enrichment_analysis_supported_database_list",
        "list_glycoengineering_resources",
        "get_pylabrobot_documentation_liquid",
        "get_pylabrobot_documentation_material",
        "get_oligo_annealing_protocol",
        "get_captured_plots",
        "clear_captured_plots",
    }
)

ALLOWED_KINDS = {"pos", "pos_or_kw", "kw", "var_pos", "var_kw"}

_MIRROR = {"module": None, "mode": "local"}


def setUpModule() -> None:
    """记住进入本模块时的复活模式，退出时还原，避免污染同进程的其它测试模块。"""
    load_mirror()
    _MIRROR["mode"] = _MIRROR["module"].upstream_bridge_mode()


def tearDownModule() -> None:
    """还原模式：其它测试模块（C 批、oracle）按各自需要重新设置。"""
    if _MIRROR["module"] is not None:
        _MIRROR["module"].install_upstream_first(_MIRROR["mode"])


def load_mirror():
    """Load ``offline_tools.py`` by path (its directory is not a package)."""
    if _MIRROR["module"] is not None:
        return _MIRROR["module"]
    spec = importlib.util.spec_from_file_location("upstream_bridge_test_mirror", OFFLINE_TOOLS_PATH)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    _MIRROR["module"] = module
    return module


def blocked_tool_names() -> list[str]:
    """Tools whose upstream module cannot be imported on this interpreter."""
    return sorted(name for name, info in bridge.discover().items() if not bridge.status(name)["importable"])


def bound_tool_names() -> list[str]:
    """Tools whose upstream module *can* be imported on this interpreter."""
    return sorted(name for name, info in bridge.discover().items() if bridge.status(name)["importable"])


# --------------------------------------------------------------------------- #
# discovery
# --------------------------------------------------------------------------- #
class DiscoveryTests(unittest.TestCase):
    def test_finds_at_least_200_functions(self):
        found = bridge.discover()
        self.assertGreaterEqual(
            len(found), 200, f"只发现 {len(found)} 个上游函数，AST 扫描可能失效了"
        )

    def test_known_functions_are_found_in_their_domains(self):
        found = bridge.discover()
        self.assertIn("design_primer", found)
        self.assertEqual(found["design_primer"]["module"], "biomni.tool.molecular_biology")

        systems_biology = [name for name, info in found.items() if info["stem"] == "systems_biology"]
        self.assertTrue(systems_biology, "systems_biology 里一个函数都没扫到")
        for name in systems_biology:
            self.assertEqual(found[name]["module"], "biomni.tool.systems_biology")

    def test_every_entry_points_at_a_real_source_line(self):
        for name, info in bridge.discover().items():
            with self.subTest(tool=name):
                path = Path(info["path"])
                self.assertTrue(path.is_file(), f"{name}: {path} 不存在")
                self.assertGreaterEqual(info["lineno"], 1, f"{name}: 行号不合法")

    def test_duplicates_are_reported_not_raised(self):
        duplicates = bridge.discover_duplicates()
        self.assertIsInstance(duplicates, dict)
        for name, modules in duplicates.items():
            with self.subTest(tool=name):
                self.assertGreaterEqual(len(modules), 2)
                self.assertEqual(modules[0], bridge.discover()[name]["module"])

    def test_private_and_bootstrap_files_are_skipped(self):
        found = bridge.discover()
        self.assertFalse([name for name in found if name.startswith("_")])
        stems = {info["stem"] for info in found.values()}
        self.assertNotIn("__init__", stems)
        self.assertNotIn("tool_registry", stems)


# --------------------------------------------------------------------------- #
# signatures
# --------------------------------------------------------------------------- #
class SignatureTests(unittest.TestCase):
    def test_every_function_yields_a_parameter_table(self):
        found = bridge.discover()
        empty: list[str] = []
        for name in found:
            with self.subTest(tool=name):
                params = bridge.signature(name)
                self.assertIsInstance(params, list, f"{name}: signature() 必须返回列表")
                if not params:
                    empty.append(name)
                    continue
                self.assertIsInstance(params[0], dict)
                self.assertIsInstance(params[0]["name"], str)
                self.assertTrue(params[0]["name"], f"{name}: 首个参数名为空")
        # 只有真正零参数的函数才允许返回空表；数量一变就说明 AST 解析退化了。
        self.assertEqual(sorted(empty), sorted(ZERO_ARG_FUNCTIONS))

    def test_parameter_entries_have_known_kinds_and_defaults(self):
        for name in bridge.discover():
            for entry in bridge.signature(name):
                with self.subTest(tool=name, param=entry.get("name")):
                    self.assertEqual(set(entry), {"name", "kind", "has_default"})
                    self.assertIn(entry["kind"], ALLOWED_KINDS)
                    self.assertIsInstance(entry["has_default"], bool)

    def test_required_and_optional_parameters_are_marked_correctly(self):
        params = bridge.signature("design_primer")
        self.assertEqual(params[0]["name"], "sequence")
        self.assertFalse(params[0]["has_default"], "sequence 是必填参数")
        by_name = {entry["name"]: entry for entry in params}
        self.assertTrue(by_name["primer_length"]["has_default"], "primer_length 有默认值")
        self.assertFalse(by_name["start_pos"]["has_default"], "start_pos 是必填参数")

    def test_unknown_name_returns_empty_without_raising(self):
        self.assertEqual(bridge.signature("this_tool_does_not_exist"), [])
        self.assertEqual(bridge.signature(""), [])


# --------------------------------------------------------------------------- #
# status / resolve / available
# --------------------------------------------------------------------------- #
class StatusTests(unittest.TestCase):
    def test_status_is_truthful_for_every_function(self):
        for name in sorted(bridge.discover()):
            with self.subTest(tool=name):
                report = bridge.status(name)
                self.assertEqual(report["name"], name)
                self.assertEqual(
                    set(report),
                    {
                        "name",
                        "module",
                        "importable",
                        "error",
                        "strategy",
                        "missing",
                        "signature",
                    },
                )
                if report["importable"]:
                    self.assertIsNone(report["error"], f"{name}: 可导入却带着 error")
                    self.assertIsNone(
                        report["missing"], f"{name}: 可导入却有 missing 包名"
                    )
                    # real = 真正执行了 biomni 自己的 __init__ / utils bootstrap；
                    # shim = 2026-12-04 的合成包路径；package = 两者都不可用时裸 import。
                    self.assertIn(report["strategy"], {"real", "shim", "package"})
                    self.assertIsNotNone(bridge.resolve(name))
                    self.assertTrue(bridge.available(name))
                else:
                    self.assertIsNotNone(report["error"], f"{name}: 不可导入却没有 error")
                    self.assertIsNone(bridge.resolve(name))
                    self.assertFalse(bridge.available(name))

    def test_status_reports_the_measured_missing_package(self):
        """`missing` is the real `exc.name` of the failed import, not a literal.

        2026-12-06: the oracle收据 assertions used to hard-code the absent package
        ("matplotlib"), which is wrong as soon as the interpreter changes. The
        verdict now prefers this measured value, so it must exist and must agree
        with the error text instead of being a second static guess.
        """
        blocked = blocked_tool_names()
        if not blocked:
            self.skipTest("这台解释器上 22 个上游模块全都能 import，没有阻塞样本")
        measured = 0
        for name in blocked:
            with self.subTest(tool=name):
                report = bridge.status(name)
                self.assertFalse(report["importable"])
                if report["missing"] is None:
                    # A non-ImportError import-time crash has no `exc.name`; that is
                    # an honest "no measurement", never an empty name list.
                    continue
                measured += 1
                self.assertIsInstance(report["missing"], str)
                self.assertIn(f"No module named {report['missing']!r}", report["error"])
        self.assertGreater(measured, 0, "阻塞样本里应当至少有一个真实缺包名")

    def test_blocked_tool_carries_the_real_import_error(self):
        blocked = blocked_tool_names()
        if not blocked:
            self.skipTest("这台解释器上 22 个上游模块全都能 import，没有阻塞样本")
        for name in blocked[:5]:
            with self.subTest(tool=name):
                report = bridge.status(name)
                self.assertFalse(report["importable"])
                self.assertRegex(
                    report["error"],
                    r"^[A-Za-z_][A-Za-z0-9_.]*(Error|Exception|Interrupt): ",
                    f"{name}: error 应是真实的异常类型 + 文案",
                )

    def test_unmapped_name_is_reported_instead_of_guessed(self):
        report = bridge.status("create_registration_visualization")
        self.assertIsNone(report["module"])
        self.assertFalse(report["importable"])
        self.assertTrue(str(report["error"]).startswith("unmapped:"))
        self.assertEqual(report["signature"], [])

    def test_unknown_name_status_does_not_raise(self):
        report = bridge.status("no_such_biomni_tool")
        self.assertFalse(report["importable"])
        self.assertIsNone(report["module"])


# --------------------------------------------------------------------------- #
# shim
# --------------------------------------------------------------------------- #
def run_bridge_subprocess(body: str, **env_extra: str) -> dict:
    """在子进程里跑一段以 ``print(json.dumps(...))`` 收尾的脚本，返回它打印的字典。

    合成包与真包都住在 ``sys.modules`` 里，装/拆会污染同进程的其它用例，所以凡是
    需要精确控制"装了什么"的断言都放到新进程里跑。
    """
    script = "\n".join(
        [
            "import json, sys",
            f"sys.path.insert(0, {str(HERE)!r})",
            "import upstream_bridge as b",
            body.strip(),
        ]
    )
    env = dict(os.environ)
    env.pop("BIOMNI_TOOL_ROOT", None)
    env.update(env_extra)
    completed = subprocess.run(
        [sys.executable, "-c", script],
        capture_output=True,
        text=True,
        env=env,
        timeout=300,
    )
    if completed.returncode != 0:
        raise AssertionError(completed.stderr)
    return json.loads(completed.stdout.strip().splitlines()[-1])


class ShimTests(unittest.TestCase):
    """合成包策略：``BIOMNI_BRIDGE_BOOTSTRAP=shim`` 下必须与 2026-12-04 完全一致。"""

    def test_install_shim_is_idempotent(self):
        payload = run_bridge_subprocess(
            """
first = b.install_shim()
biomni = sys.modules.get("biomni")
tool = sys.modules.get("biomni.tool")
second = b.install_shim()
print(json.dumps({
    "first": first["shim"],
    "second": second["shim"],
    "same_biomni": sys.modules.get("biomni") is biomni,
    "same_tool": sys.modules.get("biomni.tool") is tool,
}))
""",
            BIOMNI_BRIDGE_BOOTSTRAP="shim",
        )
        self.assertEqual(payload["first"], "installed", payload)
        self.assertEqual(payload["second"], "present", f"第二次安装应当报告 present，实际 {payload}")
        self.assertTrue(payload["same_biomni"], "重复安装不得替换已注入的包")
        self.assertTrue(payload["same_tool"])

    def test_shim_modules_hold_the_real_directories(self):
        payload = run_bridge_subprocess(
            """
b.install_shim()
biomni = sys.modules["biomni"]
tool = sys.modules["biomni.tool"]
print(json.dumps({
    "biomni_shim": bool(getattr(biomni, "__bridge_shim__", False)),
    "tool_shim": bool(getattr(tool, "__bridge_shim__", False)),
    "biomni_file": getattr(biomni, "__file__", None),
    "biomni_path": list(biomni.__path__),
    "tool_path": list(tool.__path__),
    "package_root": str(b.package_root()),
    "tool_root": str(b.tool_root()),
}))
""",
            BIOMNI_BRIDGE_BOOTSTRAP="shim",
        )
        self.assertTrue(payload["biomni_shim"], "biomni 必须是合成包")
        self.assertTrue(payload["tool_shim"], "biomni.tool 必须是合成包")
        self.assertIsNone(payload["biomni_file"], "合成包不能带 __file__，否则会被当成真包")
        self.assertEqual([Path(p).name for p in payload["biomni_path"]], ["biomni"])
        self.assertEqual([Path(p).name for p in payload["tool_path"]], ["tool"])
        self.assertEqual(
            Path(payload["biomni_path"][0]).resolve(), Path(payload["package_root"]).resolve()
        )
        self.assertEqual(
            Path(payload["tool_path"][0]).resolve(), Path(payload["tool_root"]).resolve()
        )

    def test_no_shim_env_var_disables_injection(self):
        """``BIOMNI_BRIDGE_NO_SHIM=1`` 时不注入合成包，改用普通 import。

        固定 ``BIOMNI_BRIDGE_BOOTSTRAP=shim``，这样测的是"合成包被禁用"本身，而不是
        real 策略顺手把真包导进来造成的假阳性。
        """
        payload = run_bridge_subprocess(
            """
report = b.install_shim()
status = b.status("design_primer")
biomni = sys.modules.get("biomni")
print(json.dumps({
    "shim": report["shim"],
    "reason": report["reason"],
    "biomni_in_modules": "biomni" in sys.modules,
    "shim_injected": bool(getattr(biomni, "__bridge_shim__", False)),
    "importable": status["importable"],
    "error": status["error"],
}))
""",
            BIOMNI_BRIDGE_NO_SHIM="1",
            BIOMNI_BRIDGE_BOOTSTRAP="shim",
        )
        self.assertEqual(payload["shim"], "disabled")
        self.assertIn("BIOMNI_BRIDGE_NO_SHIM", payload["reason"])
        self.assertFalse(payload["biomni_in_modules"], "关掉 shim 后不应注入 biomni")
        self.assertFalse(payload["shim_injected"], "关掉 shim 后不应有合成包")
        # 真包没装（vendored 源码不在 sys.path 上），所以这个工具必然不可导入。
        self.assertFalse(payload["importable"])
        self.assertTrue(payload["error"], "不可导入时必须给出真实原因")


# --------------------------------------------------------------------------- #
# bootstrap strategy (real first, shim as fallback)
# --------------------------------------------------------------------------- #
class BootstrapStrategyTests(unittest.TestCase):
    """``real`` 先跑 biomni 自己的 bootstrap，只有它失败才回落到合成包。"""

    def test_bootstrap_mode_reads_the_env_var(self):
        from unittest import mock

        for value, expected in (
            ("real", "real"),
            ("shim", "shim"),
            ("auto", "auto"),
            ("AUTO", "auto"),
            (" Real ", "real"),
            ("nonsense", "auto"),
            ("", "auto"),
        ):
            with self.subTest(value=value):
                with mock.patch.dict(os.environ, {"BIOMNI_BRIDGE_BOOTSTRAP": value}):
                    self.assertEqual(bridge.bootstrap_mode(), expected)
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("BIOMNI_BRIDGE_BOOTSTRAP", None)
            self.assertEqual(bridge.bootstrap_mode(), "auto")

    def test_probe_reports_the_bootstrap_for_every_module(self):
        report = bridge.probe()
        self.assertIn(report["bootstrapMode"], {"auto", "real", "shim"})
        # 已有 key 一个都不能少：探针脚本与 A1 能力面都在消费它们。
        self.assertTrue(
            {
                "schema",
                "toolRoot",
                "packageRoot",
                "python",
                "shim",
                "modules",
                "tools",
                "summary",
            }
            <= set(report)
        )
        self.assertTrue(
            {
                "tools",
                "bindable",
                "blocked",
                "unmapped",
                "modules",
                "modulesImportable",
                "modulesBlocked",
                "blockers",
                "missingPackages",
                "bootstrap",
            }
            <= set(report["summary"])
        )
        bootstrap_summary = report["summary"]["bootstrap"]
        self.assertEqual(set(bootstrap_summary), {"real", "shim"})
        for label in bootstrap_summary.values():
            self.assertIsInstance(label, int)

        counted = 0
        for stem, module in report["modules"].items():
            with self.subTest(module=stem):
                self.assertIn(module["bootstrap"], {"real", "shim", "none"})
                if module["strategy"] == "real":
                    self.assertEqual(module["bootstrap"], "real")
                elif module["strategy"] == "shim":
                    self.assertEqual(module["bootstrap"], "shim")
                elif module["importable"]:
                    self.assertEqual(module["strategy"], "package")
                if module["bootstrap"] in bootstrap_summary:
                    counted += 1
                if module["importable"]:
                    self.assertIn(
                        module["bootstrap"],
                        {"real", "shim"},
                        f"{stem}: 能导入的模块必须跑在 real 或 shim 的 bootstrap 上",
                    )
        self.assertEqual(counted, sum(bootstrap_summary.values()))
        self.assertGreater(counted, 0, "至少应有模块跑在 real 或 shim 的 bootstrap 上")
        self.assertLessEqual(counted, report["summary"]["modules"])

    def test_real_mode_executes_biomni_bootstrap_and_never_shims(self):
        payload = run_bridge_subprocess(
            """
status = b.status("design_primer")
probe = b.probe(["design_primer"])
biomni = sys.modules.get("biomni")
print(json.dumps({
    "importable": status["importable"],
    "strategy": status["strategy"],
    "error": status["error"],
    "shim_injected": bool(getattr(biomni, "__bridge_shim__", False)),
    "biomni_present": biomni is not None,
    "real_biomni": bool(getattr(biomni, "__file__", None)),
    "utils_loaded": "biomni.utils" in sys.modules,
    "tool_file": getattr(sys.modules.get("biomni.tool"), "__file__", None),
    "bootstrap": probe["modules"]["molecular_biology"]["bootstrap"],
    "bootstrap_summary": probe["summary"]["bootstrap"],
}))
""",
            BIOMNI_BRIDGE_BOOTSTRAP="real",
        )
        self.assertFalse(payload["shim_injected"], "real 模式绝不允许注入合成包")
        self.assertEqual(
            payload["bootstrap_summary"]["shim"], 0, "real 模式下不应有模块跑在 shim 上"
        )
        if payload["importable"]:
            self.assertEqual(payload["strategy"], "real")
            self.assertEqual(payload["bootstrap"], "real")
            self.assertTrue(payload["real_biomni"], "real 策略必须执行 biomni 自己的 __init__.py")
            self.assertTrue(payload["utils_loaded"], "real 策略必须执行 biomni.utils 的 bootstrap")
            self.assertTrue(
                str(payload["tool_file"]).replace("\\", "/").endswith("tool/__init__.py"),
                f"biomni.tool 应是真包，实际 {payload['tool_file']}",
            )
        else:
            # 这台解释器装不起 bootstrap：必须如实报告，且不能留下半成品包。
            self.assertIsNone(payload["strategy"])
            self.assertTrue(payload["error"])
            self.assertFalse(payload["biomni_present"], "失败的 real import 必须清理干净")
            self.assertEqual(payload["bootstrap"], "none")

    def test_auto_mode_cleans_up_a_failed_real_bootstrap_before_shimming(self):
        """real bootstrap 失败时必须先删半成品 biomni*，否则 shim 装不上。"""
        payload = run_bridge_subprocess(
            """
sys.modules["tqdm"] = None  # 让 biomni/utils.py 的 bootstrap 必然失败
status = b.status("get_captured_plots")
biomni = sys.modules.get("biomni")
utils = sys.modules.get("biomni.utils")
print(json.dumps({
    "importable": status["importable"],
    "strategy": status["strategy"],
    "error": status["error"],
    "shim_injected": bool(getattr(biomni, "__bridge_shim__", False)),
    "utils_real": bool(getattr(utils, "__file__", None)),
    "probe_bootstrap": b.probe(["get_captured_plots"])["modules"]["support_tools"]["bootstrap"],
}))
""",
        )
        self.assertTrue(payload["importable"], payload)
        self.assertEqual(payload["strategy"], "shim")
        self.assertEqual(payload["probe_bootstrap"], "shim")
        self.assertTrue(
            payload["shim_injected"],
            "real 失败后必须清掉半成品 biomni，否则 install_shim() 会拒绝安装",
        )
        self.assertFalse(payload["utils_real"], "失败的 biomni.utils 不得留在 sys.modules")

    def test_auto_mode_uses_the_real_bootstrap_when_it_works(self):
        """auto 模式下，只要 bootstrap 装得起来就必须走 real（不跳 biomni 任何内容）。"""
        payload = run_bridge_subprocess(
            """
status = b.status("get_captured_plots")
biomni = sys.modules.get("biomni")
print(json.dumps({
    "importable": status["importable"],
    "strategy": status["strategy"],
    "shim_injected": bool(getattr(biomni, "__bridge_shim__", False)),
    "utils_loaded": "biomni.utils" in sys.modules,
    "error": status["error"],
}))
""",
        )
        self.assertTrue(payload["importable"], payload)
        if payload["shim_injected"] or not payload["utils_loaded"]:
            self.assertEqual(payload["strategy"], "shim", f"bootstrap 装不起来时应回落到 shim：{payload}")
        else:
            self.assertEqual(payload["strategy"], "real", f"bootstrap 可用时必须走 real：{payload}")


# --------------------------------------------------------------------------- #
# probe / call
# --------------------------------------------------------------------------- #
class ProbeTests(unittest.TestCase):
    def test_probe_measures_every_discovered_tool(self):
        report = bridge.probe()
        self.assertEqual(report["schema"], bridge.SCHEMA)
        self.assertEqual(set(report) >= {"schema", "toolRoot", "python", "modules", "tools", "summary"}, True)
        self.assertEqual(len(report["tools"]), len(bridge.discover()))
        self.assertEqual(report["summary"]["tools"], len(bridge.discover()))
        self.assertEqual(
            report["summary"]["bindable"] + report["summary"]["blocked"],
            len(report["tools"]),
        )
        for stem, module in report["modules"].items():
            with self.subTest(module=stem):
                self.assertEqual(module["module"], f"biomni.tool.{stem}")
                if module["importable"]:
                    self.assertIsNone(module["error"])
                else:
                    self.assertTrue(module["error"])

    def test_probe_accepts_an_explicit_subset(self):
        report = bridge.probe(["design_primer", "no_such_tool"])
        self.assertEqual(sorted(report["tools"]), ["design_primer", "no_such_tool"])
        self.assertIsNone(report["tools"]["no_such_tool"]["module"])
        self.assertFalse(report["tools"]["no_such_tool"]["importable"])

    def test_probe_output_is_json_serialisable(self):
        # 探针脚本要把 probe() 直接写进 data/biomni-tools/*.json。
        json.dumps(bridge.probe(["design_primer"]))


class CallTests(unittest.TestCase):
    def test_bridge_unavailable_has_name_reason_and_original_error(self):
        blocked = blocked_tool_names()
        if not blocked:
            self.skipTest("这台解释器上所有上游模块都能 import，没有可触发 BridgeUnavailable 的样本")
        name = blocked[0]
        with self.assertRaises(bridge.BridgeUnavailable) as caught:
            bridge.call(name)
        error = caught.exception
        self.assertEqual(error.name, name)
        self.assertTrue(error.reason.startswith("module_import_failed:"), error.reason)
        self.assertIsInstance(error.original_error, BaseException)
        self.assertIsInstance(error.original_error, ImportError)
        # 原始异常的文案必须保留，否则调用方拿不到真实原因。
        self.assertIn(str(error.original_error), str(error))

    def test_manual_bridge_unavailable_keeps_its_attributes(self):
        original = ModuleNotFoundError("No module named 'torch'")
        error = bridge.BridgeUnavailable("liftover_coordinates", "module_import_failed:genetics", original)
        self.assertEqual(error.name, "liftover_coordinates")
        self.assertEqual(error.reason, "module_import_failed:genetics")
        self.assertIs(error.original_error, original)
        self.assertIn("No module named 'torch'", str(error))

    def test_unmapped_call_raises_bridge_unavailable(self):
        with self.assertRaises(bridge.BridgeUnavailable) as caught:
            bridge.call("this_tool_does_not_exist")
        self.assertEqual(caught.exception.reason, "unmapped")
        self.assertIsNone(caught.exception.original_error)

    def test_call_runs_the_upstream_function_verbatim(self):
        """上游可导入时，`call()` 就是原样调用，返回值来自 biomni 自己的代码。"""
        if not bridge.available("get_captured_plots"):
            self.skipTest("support_tools 在这台解释器上不可导入")
        first = bridge.call("get_captured_plots")
        second = bridge.call("get_captured_plots")
        self.assertIsInstance(first, list)
        self.assertIsInstance(second, list)
        self.assertIsNot(first, second, "上游返回的是 list 副本，不该是同一个对象")
        self.assertEqual(first, second)


# --------------------------------------------------------------------------- #
# offline_tools wiring
# --------------------------------------------------------------------------- #
class OfflineToolsWiringTests(unittest.TestCase):
    def setUp(self):
        self.mirror = load_mirror()

    def test_local_mode_restores_the_pre_revival_failures(self):
        """local 模式下三条代表性失败与 2026-12-04 之前逐字节相同。"""
        report = self.mirror.install_upstream_first("local")
        self.assertEqual(report["_mode"], "local")
        self.assertEqual(self.mirror.upstream_bridge_mode(), "local")

        with self.assertRaises(ModuleNotFoundError) as caught:
            self.mirror.predict_admet_properties(["CCO"])
        self.assertEqual(str(caught.exception), "No module named 'DeepPurpose'")

        with self.assertRaises(ModuleNotFoundError) as caught:
            self.mirror.map_to_ima_interpret_scRNA("a.h5ad", "b.h5ad")
        self.assertEqual(str(caught.exception), "No module named 'esm'")

        with self.assertRaises(FileNotFoundError) as caught:
            self.mirror.run_autosite()
        self.assertIn("prepare_receptor", str(caught.exception))

    def test_local_mode_keeps_the_original_signature(self):
        """包装不会丢签名：``inspect.signature`` 顺着 ``__wrapped__`` 拿到桩的签名。"""
        import inspect

        self.mirror.install_upstream_first("local")
        self.assertEqual(
            list(inspect.signature(self.mirror.predict_admet_properties).parameters),
            ["smiles_list", "ADMET_model_type"],
        )

    def test_auto_mode_wraps_every_fail_closed_name(self):
        report = self.mirror.install_upstream_first("auto")
        self.assertEqual(report["_mode"], "auto")
        self.assertEqual(report["_bridge"], "available", "本目录下应能加载 upstream_bridge")

        # 只有一类条目被允许留在本地：上游实现会发起真实网络 I/O（A1 沙箱禁止）。
        # 期望集合来自 offline_tools 自己的 UPSTREAM_NEEDS_NETWORK，不是在这里放宽。
        needs_network = set(getattr(self.mirror, "UPSTREAM_NEEDS_NETWORK", frozenset()))

        wrapped = 0
        kept_local: list[str] = []
        for entry in self.mirror.FAIL_CLOSED_TOOLS:
            name = entry["name"]
            with self.subTest(tool=name):
                function = getattr(self.mirror, name)
                self.assertTrue(callable(function), f"{name}: 必须是可调用对象")
                if name in needs_network:
                    self.assertEqual(
                        report.get(name),
                        "local:upstream_needs_network",
                        f"{name}: 需要联网的上游实现必须保持本地失败语义",
                    )
                    self.assertIsNone(
                        getattr(function, "__bioagent_upstream_name__", None),
                        f"{name}: 需要联网的条目不得被上游优先包装",
                    )
                    kept_local.append(name)
                    continue
                self.assertEqual(
                    getattr(function, "__bioagent_upstream_name__", None),
                    name,
                    f"{name}: auto 模式下必须被上游优先包装替换",
                )
                self.assertIsNotNone(
                    getattr(function, "__wrapped__", None),
                    f"{name}: 包装必须保留 __wrapped__ 指向原桩",
                )
                wrapped += 1
        self.assertEqual(
            wrapped + len(kept_local),
            len(self.mirror.FAIL_CLOSED_TOOLS),
            f"所有 fail-closed 条目都应被覆盖：{wrapped} 条包装 + {len(kept_local)} 条保留本地",
        )
        self.assertEqual(sorted(kept_local), sorted(needs_network & {e["name"] for e in self.mirror.FAIL_CLOSED_TOOLS}))
        self.assertGreater(wrapped, 0, "auto 模式必须真的包装了上游优先条目")

    def test_auto_mode_still_fails_exactly_where_upstream_is_unimportable(self):
        """上游 import 不了的名字，auto 模式的行为必须和 local 完全一致。

        不能只拿"无参调用 + 异常类型白名单"来验：多个 oracle 桩本身就要求位置参数
        （``split_modalities(input_file, output_dir)``、``annotate_plasmid(sequence)``
        ……），无参调用在 local 和 auto 下都会抛 ``TypeError``，那是测试假设错，不是
        接线错。正确的不变量是：同一批名字在两种模式下失败得**逐字节相同**
        （异常类型 + ``str(exc)``），且永远不是 bridge 自己的 ``BridgeUnavailable``。
        """
        self.mirror.install_upstream_first("auto")
        revived = {
            entry["name"] for entry in self.mirror.FAIL_CLOSED_TOOLS if bridge.available(entry["name"])
        }
        targets = [
            entry["name"] for entry in self.mirror.FAIL_CLOSED_TOOLS if entry["name"] not in revived
        ]
        self.assertGreater(
            len(targets), 0, "至少应有一条名字在上游不可导入时仍然精确失败"
        )

        self.mirror.install_upstream_first("local")
        self.assertEqual(self.mirror.upstream_bridge_mode(), "local")
        local_outcomes = {name: self._call_outcome(name) for name in targets}

        self.mirror.install_upstream_first("auto")
        self.assertEqual(self.mirror.upstream_bridge_mode(), "auto")
        for name in targets:
            with self.subTest(tool=name):
                auto_type, auto_text = self._call_outcome(name)
                local_type, local_text = local_outcomes[name]
                self.assertEqual(
                    auto_type,
                    local_type,
                    f"{name}: auto 的异常类型与 local 不一致（{auto_type} != {local_type}）",
                )
                self.assertEqual(
                    auto_text,
                    local_text,
                    f"{name}: auto 的异常文案与 local 不一致",
                )
                self.assertNotEqual(
                    auto_type,
                    bridge.BridgeUnavailable.__name__,
                    f"{name}: 上游不可用时不得把 bridge 自己的异常抛给调用方",
                )

    def _call_outcome(self, name: str) -> tuple[str | None, str | None]:
        """无参调用一次，返回 ``(异常类型名, str(exc))``；正常返回则是 ``(None, None)``。"""
        try:
            getattr(self.mirror, name)()
        except BaseException as exc:  # noqa: BLE001 - 失败语义本身就是被测对象
            return type(exc).__name__, str(exc)
        return None, None

    def test_namespace_reaches_every_discovered_upstream_name(self):
        """`offline_tools` 的命名空间对上游 224 个名字必须全部可达。

        三种情形都算"可达"，但都必须有确定的答案：
        * 名字本来就在 `globals()` 里（镜像或桩）→ 必须是可调用对象；
        * 名字只在 globals 里、且上游可导入 → `__getattr__` 给出上游优先包装；
        * 名字只在 globals 里、且上游 import 不了 → `__getattr__` 抛 AttributeError
          并带上真实原因（让 `hasattr` 保持诚实，而不是返回一个必然失败的假函数）。
        """
        self.mirror.install_upstream_first("auto")
        declared = set(vars(self.mirror))
        for name in sorted(bridge.discover()):
            with self.subTest(tool=name):
                if name in declared:
                    self.assertTrue(
                        callable(vars(self.mirror)[name]),
                        f"{name}: globals 里的同名对象必须可调用",
                    )
                    continue
                if bridge.available(name):
                    self.assertTrue(
                        callable(getattr(self.mirror, name)),
                        f"{name}: 上游可导入时必须能从 offline_tools 取到",
                    )
                else:
                    with self.assertRaises(AttributeError) as caught:
                        getattr(self.mirror, name)
                    self.assertIn(name, str(caught.exception))
                    self.assertIn("unavailable", str(caught.exception))

    def test_unknown_attribute_still_raises_attribute_error(self):
        with self.assertRaises(AttributeError):
            self.mirror.__totally_made_up_attribute__

    def test_upstream_status_passes_the_probe_through(self):
        report = self.mirror.upstream_status(["design_primer"])
        self.assertEqual(report["schema"], bridge.SCHEMA)
        self.assertEqual(sorted(report["tools"]), ["design_primer"])
        self.assertIn("summary", report)


# --------------------------------------------------------------------------- #
# import hygiene
# --------------------------------------------------------------------------- #
class ImportHygieneTests(unittest.TestCase):
    """`upstream_bridge.py` 模块级只允许标准库 import（worker 层的硬规则）。"""

    def _tree(self) -> ast.Module:
        return ast.parse(BRIDGE_PATH.read_text(encoding="utf-8"), filename=str(BRIDGE_PATH))

    @staticmethod
    def _imported_names(node: ast.AST) -> set[str]:
        names: set[str] = set()
        for child in ast.walk(node):
            if isinstance(child, ast.Import):
                names.update(alias.name.split(".")[0] for alias in child.names)
            elif isinstance(child, ast.ImportFrom) and child.module:
                names.add(child.module.split(".")[0])
        return names

    def test_module_level_imports_are_stdlib_only(self):
        top_level: set[str] = set()
        for node in self._tree().body:
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                top_level |= self._imported_names(node)
        allowed = set(sys.stdlib_module_names) | {"__future__"}
        self.assertEqual(
            sorted(top_level - allowed),
            [],
            f"upstream_bridge.py 在模块级 import 了非标准库模块：{sorted(top_level - allowed)}",
        )
        self.assertIn("typing", top_level)

    def test_module_imports_without_any_third_party_package(self):
        """在 `-S`（无 site-packages）下也必须能 import 本模块。"""
        probe = (
            "import sys;"
            f"sys.path.insert(0, {str(HERE)!r});"
            "import upstream_bridge as b;"
            "print(len(b.discover()))"
        )
        completed = subprocess.run(
            [sys.executable, "-S", "-c", probe],
            capture_output=True,
            text=True,
            timeout=120,
        )
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertGreaterEqual(int(completed.stdout.strip().splitlines()[-1]), 200)


if __name__ == "__main__":
    unittest.main(verbosity=2)
