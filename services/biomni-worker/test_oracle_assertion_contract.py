"""Contract tests for the measured fail-closed verdict (`oracle_support.check_fail_closed`).

Why this file exists
--------------------
v2 oracle 收据（`docs/biomni-parity/ORACLE-V2-20261205.md` §5）里 23 条 fail 的共同
根因不是工具坏了，而是断言把「哪个包缺失」写死成了 2026-11 那台 Windows venv 的实测值
（`matplotlib` / `cv2` / `nibabel`）。v2 是在 Linux 镜像上录的，装的是另一批包
（缺 `trackpy` / `pykalman` / `skimage` / `statsmodels`），于是同一条契约被读成失败。

判决函数因此只认三个可实测的事实：

* 上游确实抛了 `ModuleNotFoundError`，且消息里的包**在这台解释器上真的 import 不到**
  （`is_importable` 实测，`upstream_bridge.status()["missing"]` 交叉核对）→ pass；
* 声明的依赖全都 import 得到、上游真的跑出了结果 → 前提失效（`premise_void`），
  算 runnable 证据，**不算** validated 证据；
* 其余（异常类型不对、消息里的包其实装得上、依赖闸门之后才失败）→ fail。

`None` 必须被当成「没测到」，而不是「缺失集合为空」：unmapped 的名字
（`create_registration_visualization` 这种上游 AST 里不存在的行）拿不到任何测量值，
把它当空列表会让任何错误都静默通过。

Run:

    python -B services/biomni-worker/test_oracle_assertion_contract.py
"""

from __future__ import annotations

import contextlib
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import oracle_support as oracle  # noqa: E402

#: Recorded as a non-matrix verification suite by `record_oracle_receipts.py`.
ORACLE_SUITE_KIND = "assertion_contract"

_CASE = {
    "id": "contract-sample",
    "module": "bioengineering",
    "function": "analyze_cell_migration_metrics",
    "parity": "raises",
    "expected_exception_type": "ModuleNotFoundError",
    "expected_error_contains": "matplotlib",
}


class DependencyNameTests(unittest.TestCase):
    """Case text -> the packages the assertion claims are absent."""

    def test_substring_and_note_are_both_read(self):
        case = dict(_CASE, note="cv2/trackpy absent")
        self.assertEqual(
            oracle.dependency_names(case), ["matplotlib", "cv2", "trackpy"]
        )

    def test_scipy_function_is_mapped_to_its_package(self):
        case = {"note": "matplotlib/differential_evolution absent"}
        self.assertEqual(oracle.dependency_names(case), ["matplotlib", "scipy"])

    def test_missing_keys_yield_no_names_and_do_not_raise(self):
        self.assertEqual(oracle.dependency_names({}), [])


class MissingNameParsingTests(unittest.TestCase):
    def test_parses_the_package_python_names(self):
        self.assertEqual(
            oracle.missing_module_from_error("No module named 'trackpy'"), "trackpy"
        )

    def test_unrelated_message_yields_none(self):
        self.assertIsNone(oracle.missing_module_from_error("Image not found at blot.png"))

    def test_empty_message_yields_none(self):
        self.assertIsNone(oracle.missing_module_from_error(""))


class MeasuredMissingPackageTests(unittest.TestCase):
    def test_unmapped_function_has_no_measurement(self):
        """Unmapped stem -> None, never an empty string and never a KeyError."""
        self.assertIsNone(
            oracle.measured_missing_package("bioimaging", "no_such_biomni_tool")
        )

    def test_importable_module_has_no_measurement(self):
        """`biochemistry` imports on every supported interpreter (stdlib + numpy)."""
        self.assertIsNone(
            oracle.measured_missing_package(
                "biochemistry", "analyze_circular_dichroism_spectra"
            )
        )


class StaleNameTests(unittest.TestCase):
    """The v2 Linux image case: assertion says matplotlib, host lacks trackpy."""

    def _run(self, *, error, measured="trackpy"):
        with mock.patch.object(oracle, "is_importable", return_value=False), mock.patch.object(
            oracle, "measured_missing_package", return_value=measured
        ):
            return oracle.check_fail_closed(
                _CASE,
                ok=False,
                error_type="ModuleNotFoundError",
                error=error,
            )

    def test_truly_absent_package_passes_even_when_the_name_differs(self):
        verdict = self._run(error="No module named 'trackpy'")
        self.assertTrue(verdict["ok"], verdict["detail"])
        self.assertEqual(verdict["premise"], "dependency_absent")
        self.assertIn("stale assertion name", verdict["note"] or "")

    def test_matches_the_bridge_measurement_when_no_local_probe_is_possible(self):
        with mock.patch.object(
            oracle, "is_importable", return_value=True
        ), mock.patch.object(oracle, "measured_missing_package", return_value="skimage"):
            verdict = oracle.check_fail_closed(
                _CASE,
                ok=False,
                error_type="ModuleNotFoundError",
                error="No module named 'skimage'",
            )
        self.assertTrue(verdict["ok"], verdict["detail"])
        self.assertEqual(verdict["premise"], "dependency_absent")
        self.assertIn("bridge measured 'skimage'", verdict["note"] or "")

    def test_other_package_that_imports_here_is_a_failure(self):
        """A different name is only accepted when that name is really missing."""
        with mock.patch.object(
            oracle, "is_importable", return_value=True
        ), mock.patch.object(oracle, "measured_missing_package", return_value=None):
            verdict = oracle.check_fail_closed(
                _CASE,
                ok=False,
                error_type="ModuleNotFoundError",
                error="No module named 'pandas'",
            )
        self.assertFalse(verdict["ok"])
        self.assertIn("imports fine here", verdict["detail"][0])

    def test_wrong_exception_type_after_the_dependency_gate_fails(self):
        with mock.patch.object(
            oracle, "is_importable", return_value=True
        ), mock.patch.object(oracle, "measured_missing_package", return_value=None):
            verdict = oracle.check_fail_closed(
                _CASE,
                ok=False,
                error_type="FileNotFoundError",
                error="Image not found at blot.png",
            )
        self.assertFalse(verdict["ok"])
        self.assertIn("expected ModuleNotFoundError", verdict["detail"][0])

    def test_unverifiable_message_falls_back_to_the_strict_rule(self):
        """No `No module named` text and no measurement -> strict, never a free pass."""
        with mock.patch.object(
            oracle, "is_importable", return_value=True
        ), mock.patch.object(oracle, "measured_missing_package", return_value=None):
            verdict = oracle.check_fail_closed(
                _CASE,
                ok=False,
                error_type="ModuleNotFoundError",
                error="could not load the plugin",
            )
        self.assertFalse(verdict["ok"])
        self.assertEqual(verdict["premise"], "unknown")


class PremiseVoidTests(unittest.TestCase):
    """The dependency is installed here and the tool executed: premise is gone."""

    def test_executed_with_every_declared_dependency_present(self):
        with mock.patch.object(
            oracle, "is_importable", return_value=True
        ), mock.patch.object(oracle, "measured_missing_package", return_value=None):
            verdict = oracle.check_fail_closed(
                _CASE, ok=True, error_type=None, error=""
            )
        self.assertTrue(verdict["ok"])
        self.assertEqual(verdict["premise"], "premise_void")
        self.assertIn("runnable evidence", verdict["note"] or "")

    def test_executed_while_a_declared_dependency_is_absent_still_fails(self):
        """A success with the package really missing is an anomaly, not a pass."""
        with mock.patch.object(
            oracle, "is_importable", return_value=False
        ), mock.patch.object(oracle, "measured_missing_package", return_value=None):
            verdict = oracle.check_fail_closed(
                _CASE, ok=True, error_type=None, error=""
            )
        self.assertFalse(verdict["ok"])
        self.assertIn("upstream succeeded even though", verdict["detail"][0])


class RevivedParityTests(unittest.TestCase):
    """`revived_parity` upgrades a premise-void `raises` case to validated evidence."""

    _CASE_WITH_REVIVED = dict(_CASE, revived_parity="exact")

    def _run(self, *, upstream_value, mirror_value, case=None):
        module = types.SimpleNamespace(**{_CASE["function"]: lambda **kwargs: None})
        with mock.patch.object(oracle, "load_upstream_module", return_value=module), mock.patch.object(
            oracle, "load_mirror", return_value=module
        ), mock.patch.object(
            oracle, "upstream_module_sha256", return_value="deadbeef"
        ), mock.patch.object(
            oracle, "case_environment", lambda case: contextlib.nullcontext()
        ), mock.patch.object(
            oracle, "is_importable", return_value=True
        ), mock.patch.object(
            oracle, "measured_missing_package", return_value=None
        ), mock.patch.object(
            oracle,
            "_call",
            side_effect=[{"ok": True, "value": upstream_value}, {"ok": True, "value": mirror_value}],
        ):
            return oracle.run_case(case or self._CASE_WITH_REVIVED)

    def test_matching_values_become_exact_parity(self):
        outcome = self._run(upstream_value=["a", 1.0], mirror_value=["a", 1.0])
        self.assertEqual(outcome["status"], "pass", outcome["detail"])
        self.assertEqual(outcome["parity"], "exact")
        self.assertEqual(outcome["premise"], "premise_void")
        self.assertIn("validated evidence", outcome["note"] or "")

    def test_mismatch_is_recorded_but_does_not_fail_the_contract(self):
        outcome = self._run(upstream_value=["a", 1.0], mirror_value=["a", 2.0])
        self.assertEqual(outcome["status"], "pass", outcome["detail"])
        self.assertEqual(outcome["parity"], "raises")  # not upgraded
        self.assertIn("difference", outcome["note"] or "")

    def test_without_the_key_a_premise_void_case_stays_runnable_only(self):
        case = dict(_CASE)  # no revived_parity
        outcome = self._run(upstream_value="x", mirror_value="x", case=case)
        self.assertEqual(outcome["status"], "pass")
        self.assertEqual(outcome["parity"], "raises")


if __name__ == "__main__":
    unittest.main()
