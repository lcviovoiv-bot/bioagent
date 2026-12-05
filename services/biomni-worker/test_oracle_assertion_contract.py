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
import json
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import oracle_support as oracle  # noqa: E402
import recompute_legacy_receipts as recompute  # noqa: E402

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
            # Independence is decided from offline_tools.py's source, which cannot know
            # about this synthetic module: stub it so the promotion mechanism is tested
            # in isolation (the code-scan path has its own test).
            oracle,
            "mirror_independence",
            return_value=(True, "test mirror"),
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


class OutputArtefactTests(unittest.TestCase):
    """`output_sha256` / `output_is_valid` are the raw material of the predicate."""

    _VALID_HEX = "a" * 64

    def test_empty_string_does_not_hash_to_the_empty_bytes_hash(self):
        # The typed (JSON) serialisation of "" is b'""', never b"" — so the naive
        # empty-bytes hash e3b0c442… can only appear through a serialisation bug.
        sha, nbytes, kind = oracle.output_sha256("")
        self.assertNotEqual(sha, oracle.EMPTY_SHA256)
        self.assertEqual(kind, "text")
        self.assertGreater(nbytes, 0)

    def test_none_has_no_product(self):
        self.assertEqual(oracle.output_sha256(None), (None, 0, None))

    def test_hash_is_stable_and_64_lower_hex(self):
        sha, _, _ = oracle.output_sha256({"b": 2, "a": 1})
        self.assertTrue(oracle._is_lowercase_hex64(sha))
        self.assertEqual(sha, oracle.output_sha256({"a": 1, "b": 2})[0])  # key order irrelevant

    def test_error_strings_are_hashed_into_the_known_set(self):
        for text in oracle._KNOWN_ERROR_OUTPUTS:
            self.assertIn(oracle.output_sha256(text)[0], oracle.KNOWN_ERROR_OUTPUT_HASHES)

    def test_shape_gate_rejects_non_finite_and_empty_and_error(self):
        self.assertFalse(oracle.output_is_valid(float("nan"))[0])
        self.assertFalse(oracle.output_is_valid([])[0])
        self.assertFalse(oracle.output_is_valid(b"")[0])
        self.assertFalse(oracle.output_is_valid(None)[0])
        self.assertFalse(
            oracle.output_is_valid(
                "Error: Could not load image from plate.png. Please check if the file exists and is a valid image format."
            )[0]
        )
        self.assertFalse(oracle.output_is_valid("Error: File img.png not found")[0])
        self.assertFalse(oracle.output_is_valid("Error: Could not open video file video.avi")[0])

    def test_shape_gate_accepts_real_products(self):
        self.assertTrue(oracle.output_is_valid(3.14)[0])
        self.assertTrue(oracle.output_is_valid([1, 2, 3])[0])
        self.assertTrue(oracle.output_is_valid({"rows": [1, 2]})[0])
        self.assertTrue(oracle.output_is_valid("ACGTACGT")[0])

    def test_mirror_independence_is_the_bridge_attribute(self):
        plain = lambda **kwargs: None  # noqa: E731
        bridged = lambda **kwargs: None  # noqa: E731
        bridged.__bioagent_upstream_name__ = "some_tool"
        self.assertTrue(oracle.mirror_is_independent(plain))
        self.assertFalse(oracle.mirror_is_independent(bridged))

    def test_independence_is_decided_from_the_code_not_from_hasattr(self):
        """QA Round 4: a name with no local def is a pass-through, even though
        ``hasattr(offline_tools, name)`` is True thanks to the module `__getattr__`."""
        # A real mirror def is independent.
        ok, why = oracle.mirror_independence("analyze_circular_dichroism_spectra")
        self.assertTrue(ok, why)
        # No local def -> __getattr__ -> _bridge_first(name, None) -> bridge.call().
        for name in (
            "analyze_enzyme_kinetics_assay",
            "simulate_whole_cell_ode_model",
            "perform_facs_cell_sorting",
            "analyze_ebv_antibody_titers",
            "model_bacterial_growth_dynamics",
            "analyze_barcode_sequencing_data",
            "simulate_gene_circuit_with_growth_feedback",
            "model_protein_dimerization_network",
            "simulate_protein_signaling_network",
            "simulate_renin_angiotensin_system_dynamics",
        ):
            ok, why = oracle.mirror_independence(name)
            self.assertFalse(ok, f"{name} must not be independent: {why}")
            self.assertIn("no local def", why)
        # A FAIL_CLOSED_TOOLS name is rewired to bridge.call() even though it has a
        # local def, and its only return is an error string.
        ok, why = oracle.mirror_independence("predict_rna_secondary_structure")
        self.assertFalse(ok, why)
        self.assertTrue(
            "FAIL_CLOSED_TOOLS" in why or "error string" in why, why
        )
        # The AST literal scan and the loaded tuple must agree on the bridge set.
        self.assertTrue(oracle.mirror_code_facts()["bridged"] <= oracle._runtime_bridged_names())

    def test_error_only_mirror_is_not_a_product(self):
        self.assertFalse(
            oracle.output_is_valid(
                "ERROR: ViennaRNA Python package not installed. Install with 'pip install ViennaRNA'"
            )[0]
        )


class PassthroughParityTests(unittest.TestCase):
    """QA Round 4: an `exact` label on a pass-through must never lift validated."""

    _HEX = "c" * 64

    def test_passthrough_parity_is_not_an_executed_exact_mode(self):
        ok, why = oracle.validated_evidence(
            status="pass",
            executed=False,
            parity_modes=["passthrough"],
            partial=False,
            cases=[
                {
                    "case": "c1",
                    "status": "pass",
                    "parity": "passthrough",
                    "premise": None,
                    "mirrorIndependent": False,
                    "outputSha256": self._HEX,
                    "outputValid": True,
                }
            ],
        )
        self.assertFalse(ok, why)


class ValidatedPredicateTests(unittest.TestCase):
    """The `validated_evidence` predicate: one positive, the negatives QA demands."""

    _HEX = "b" * 64

    def _case(self, **overrides):
        case = {
            "case": "c1",
            "status": "pass",
            "parity": "exact",
            "premise": None,
            "mirrorIndependent": True,
            "outputSha256": self._HEX,
            "outputValid": True,
        }
        case.update(overrides)
        return case

    def _tool(self, cases, **overrides):
        kwargs = dict(
            status="pass",
            executed=True,
            parity_modes=["exact"],
            partial=False,
            cases=cases,
        )
        kwargs.update(overrides)
        return oracle.validated_evidence(**kwargs)

    def test_positive_all_conditions_met(self):
        ok, reason = self._tool([self._case()])
        self.assertTrue(ok, reason)

    def test_empty_bytes_hash_never_validates(self):
        ok, _ = self._tool([self._case(outputSha256=oracle.EMPTY_SHA256)])
        self.assertFalse(ok)

    def test_known_error_string_hash_never_validates(self):
        error_hash = next(iter(oracle.KNOWN_ERROR_OUTPUT_HASHES))
        ok, _ = self._tool([self._case(outputSha256=error_hash)])
        self.assertFalse(ok)

    def test_null_output_sha_never_validates(self):
        ok, _ = self._tool([self._case(outputSha256=None)])
        self.assertFalse(ok)

    def test_non_hex_output_sha_never_validates(self):
        ok, _ = self._tool([self._case(outputSha256="not-a-hash")])
        self.assertFalse(ok)

    def test_bridge_mirror_never_validates(self):
        ok, reason = self._tool([self._case(mirrorIndependent=False)])
        self.assertFalse(ok)
        self.assertIn("bridge", reason)

    def test_revived_tautology_never_validates(self):
        ok, reason = self._tool([self._case(premise="premise_void", parity="exact")])
        self.assertFalse(ok)
        self.assertIn("tautology", reason)

    def test_output_valid_flag_is_required(self):
        ok, _ = self._tool([self._case(outputValid=False)])
        self.assertFalse(ok)

    def test_partial_or_failed_never_validate(self):
        self.assertFalse(self._tool([self._case()], partial=True)[0])
        self.assertFalse(self._tool([self._case()], status="fail")[0])
        self.assertFalse(self._tool([self._case()], executed=False)[0])


class UpstreamDirectSourceTests(unittest.TestCase):
    """An upstream-direct run is `upstreamExecuted`, never `validated`.

    QA Round 6 confirmed the 10 tools retired in 38->27 are real upstream-direct
    executions (no mirror is loaded; each case has its own assert_fn). That makes
    them *evidence*, but not *parity* evidence: there is no local implementation to
    compare with. They therefore must never enter the `validated` number.
    """

    _HEX = "c" * 64

    def _case(self, **overrides):
        case = {
            "case": "u1",
            "status": "pass",
            "parity": None,
            "assertion": "deterministic",
            "assertionMode": "exact",
            "caseSource": "upstream",
            "mirrorIndependent": None,
            "outputSha256": self._HEX,
            "outputValid": True,
        }
        case.update(overrides)
        return case

    def test_upstream_direct_is_executed_evidence(self):
        ok, reason = oracle.upstream_executed_evidence(status="pass", partial=False, cases=[self._case()])
        self.assertTrue(ok, reason)

    def test_upstream_direct_is_never_validated(self):
        ok, reason = oracle.validated_evidence(
            status="pass",
            executed=True,
            parity_modes=["exact"],
            partial=False,
            cases=[self._case()],
        )
        self.assertFalse(ok)
        self.assertIn("upstream-direct is not validated", reason)

    def test_upstream_direct_without_output_sha_is_not_executed_evidence(self):
        ok, _ = oracle.upstream_executed_evidence(
            status="pass", partial=False, cases=[self._case(outputSha256=None, outputValid=False)]
        )
        self.assertFalse(ok)

    def test_structural_assertion_is_not_executed_evidence(self):
        ok, _ = oracle.upstream_executed_evidence(
            status="pass", partial=False, cases=[self._case(assertionMode="structural")]
        )
        self.assertFalse(ok)

    def test_upstream_direct_on_a_partial_mirror_is_not_adopted(self):
        ok, _ = oracle.upstream_executed_evidence(status="pass", partial=True, cases=[self._case()])
        self.assertFalse(ok)

    def test_mirror_case_still_requires_independence(self):
        case = {
            "case": "m1",
            "status": "pass",
            "parity": "exact",
            "caseSource": "mirror",
            "mirrorIndependent": False,
            "outputSha256": self._HEX,
            "outputValid": True,
        }
        ok, reason = oracle.validated_evidence(
            status="pass",
            executed=True,
            parity_modes=["exact"],
            partial=False,
            cases=[case],
        )
        self.assertFalse(ok)
        self.assertIn("pass-through bridge", reason)


class ValidationKindTests(unittest.TestCase):
    """`validationKind` is mirror-parity only; upstream is a separate count."""

    def test_kind_is_mirror_parity_only_for_an_exact_mirror(self):
        cases = [
            {"status": "pass", "parity": "exact", "caseSource": "mirror"},
            {"status": "pass", "parity": "raises", "caseSource": "mirror"},
        ]
        self.assertEqual(oracle.validation_kind(cases), oracle.MIRROR_PARITY)

    def test_kind_is_none_for_a_direct_execution(self):
        cases = [{"status": "pass", "parity": None, "caseSource": "upstream", "assertionMode": "exact"}]
        self.assertIsNone(oracle.validation_kind(cases))

    def test_kind_is_none_when_nothing_was_executed(self):
        cases = [{"status": "pass", "parity": "raises", "caseSource": "mirror"}]
        self.assertIsNone(oracle.validation_kind(cases))


class ErrorSignatureScopeTests(unittest.TestCase):
    """Errors are matched at line start, never anywhere in a product."""

    def test_research_logs_that_mention_not_found_stay_products(self):
        for log in (
            "CRISPR-Cas9 Genome Editing Research Log\nSTEP 2: Target Site Identification\n"
            "  Guide 1: Found at position 4 (PAM: Not found)\n",
            "ACR/EULAR Classification\n  Grade 1: 1 criterion not found in the record\n",
        ):
            with self.subTest(log=log.splitlines()[0]):
                ok, reason = oracle.output_is_valid(log)
                self.assertTrue(ok, reason)

    def test_error_strings_are_rejected_even_without_an_error_prefix(self):
        for text in (
            "Error: File img.png not found",
            "Error: Could not load image from plate.png.",
            "No module named 'trackpy'",
            # QA Round 6: these were accepted after the bare " not found" was dropped.
            "File not found",
            "image not found: img.png",
            "Library file for human not found at path: /opt/lib/human.so",
        ):
            with self.subTest(text=text):
                ok, reason = oracle.output_is_valid(text)
                self.assertFalse(ok, reason)


class BridgeRevivalRefusedTests(unittest.TestCase):
    """A bridge pass-through must never be promoted to validated via revived_parity."""

    def _run(self, *, bridge: bool):
        def mirror_fn(**kwargs):
            return None

        if bridge:
            mirror_fn.__bioagent_upstream_name__ = _CASE["function"]
        module = types.SimpleNamespace(**{_CASE["function"]: mirror_fn})
        values = {"ok": True, "value": ["x", 1.0]}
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
            # The code scan cannot see this synthetic module; the runtime bridge
            # attribute is the signal under test here.
            oracle,
            "mirror_independence",
            return_value=(not bridge, "test mirror"),
        ), mock.patch.object(
            oracle, "_call", side_effect=[dict(values), dict(values)]
        ):
            return oracle.run_case(dict(_CASE, revived_parity="exact"))

    def test_bridge_is_not_promoted(self):
        outcome = self._run(bridge=True)
        self.assertEqual(outcome["status"], "pass", outcome["detail"])
        self.assertEqual(outcome["parity"], "raises")  # NOT upgraded
        self.assertFalse(outcome["mirrorIndependent"])
        self.assertIn("bridge.call pass-through", outcome["note"] or "")

    def test_independent_mirror_is_promoted(self):
        outcome = self._run(bridge=False)
        self.assertEqual(outcome["status"], "pass", outcome["detail"])
        self.assertEqual(outcome["parity"], "exact")
        self.assertTrue(outcome["mirrorIndependent"])


class LegacyReplayExistenceGateTests(unittest.TestCase):
    """Class 4: the replay path may not keep `validated` without an exact mirror case.

    Classes 1-3 in ``recompute_legacy_receipts`` only fire when a bad case is *visible*,
    so deleting a tool's evidence used to replay as "nothing against it" and keep
    ``validated=true``. ``oracle_support.validated_evidence()`` already refuses that
    (``if not mirror: return False, "no executed exact mirror case ..."``); these tests
    pin the same refusal on the replay path, including the two ways to over-reach:
    demoting a genuine mirror case, or dragging an ``upstreamExecuted`` run down with it.
    """

    _HEX = "d" * 64

    def _case(self, **overrides) -> dict:
        case = {
            "case": "c1",
            "tool": "demo.tool",
            "module": "demo",
            "function": "tool",
            "parity": "exact",
            "status": "pass",
            "executed": True,
            "premise": None,
            "detail": [],
            "mirrorIndependent": True,
        }
        case.update(overrides)
        return case

    def _payload(self, *cases, validated: bool = True) -> dict:
        return {
            "schemaVersion": 2,
            "cases": list(cases),
            "receipts": [
                {
                    "tool": "demo.tool",
                    "module": "demo",
                    "status": "pass",
                    "runnable": True,
                    "executed": True,
                    "validated": validated,
                }
            ],
        }

    def test_validated_with_no_exact_case_is_demoted(self):
        # Only a `raises` case survives: there is no executed comparison at all.
        payload = recompute.retire(self._payload(self._case(parity="raises")))
        receipt = payload["receipts"][0]
        self.assertFalse(receipt["validated"])
        self.assertEqual(receipt["validatedReason"], recompute.NO_EXACT_MIRROR_REASON)
        self.assertIsNone(receipt["validationKind"])
        self.assertFalse(receipt["verifiable"])
        self.assertEqual(payload["summary"]["validated"], 0)

    def test_validated_with_zero_cases_at_all_is_demoted(self):
        payload = recompute.retire(self._payload())
        self.assertFalse(payload["receipts"][0]["validated"])
        self.assertEqual(
            payload["receipts"][0]["validatedReason"], recompute.NO_EXACT_MIRROR_REASON
        )

    def test_reason_is_the_recording_predicate_wording(self):
        # One cause must not get two spellings: the replay reason is the same string the
        # recorder returns, so a reader comparing artifacts sees one answer.
        payload = recompute.retire(self._payload(self._case(parity="raises")))
        _, recording_reason = oracle.validated_evidence(
            status="pass", executed=True, parity_modes=[], partial=False, cases=[]
        )
        self.assertEqual(
            payload["receipts"][0]["validatedReason"], recording_reason
        )
        self.assertEqual(
            recording_reason,
            "no executed exact mirror case (upstream-direct is not validated)",
        )

    def test_missing_mirror_independent_is_never_read_as_pass(self):
        # QA Round 5 §2: an omitted field has not proven independence.
        case = self._case()
        case.pop("mirrorIndependent")
        with mock.patch.object(
            oracle, "mirror_independence", return_value=(True, "test mirror")
        ):
            payload = recompute.retire(self._payload(case))
        self.assertFalse(payload["receipts"][0]["validated"])
        self.assertEqual(
            payload["receipts"][0]["validatedReason"], recompute.NO_EXACT_MIRROR_REASON
        )

    def test_upstream_executed_survives_the_gate(self):
        # An upstream-direct run was never `validated` (parity is null, there is no
        # mirror), so "no exact mirror case" must not strip `upstreamExecuted`.
        upstream = self._case(
            parity=None,
            caseSource="upstream",
            assertionMode="exact",
            mirrorIndependent=False,
            outputSha256=self._HEX,
            outputValid=True,
        )
        payload = recompute.retire(self._payload(upstream))
        receipt = payload["receipts"][0]
        self.assertFalse(receipt["validated"])
        self.assertEqual(receipt["validatedReason"], recompute.NO_EXACT_MIRROR_REASON)
        self.assertTrue(receipt["upstreamExecuted"])
        self.assertEqual(payload["summary"]["upstreamExecuted"], 1)
        self.assertEqual(payload["summary"]["validated"], 0)

    def test_a_real_exact_mirror_case_is_not_demoted(self):
        # Anti-false-positive control: the gate is an existence check, not a blanket
        # demotion, and an independent mirror case must pass it untouched.
        with mock.patch.object(
            oracle, "mirror_independence", return_value=(True, "test mirror")
        ):
            payload = recompute.retire(self._payload(self._case()))
        receipt = payload["receipts"][0]
        self.assertTrue(receipt["validated"])
        self.assertNotEqual(receipt.get("validatedReason"), recompute.NO_EXACT_MIRROR_REASON)
        self.assertEqual(payload["summary"]["validated"], 1)

    def test_gate_is_idempotent(self):
        once = recompute.retire(self._payload(self._case(parity="raises")))
        twice = recompute.retire(json.loads(json.dumps(once)))
        # `retiredTools` / `retiredCases` are per-run bookkeeping, so compare the
        # stable parts only.
        self.assertEqual(once["receipts"], twice["receipts"])
        self.assertEqual(once["summary"], twice["summary"])

    # ---- the other claim: `upstreamExecuted` gets its own existence gate ----

    def _upstream_case(self, **overrides) -> dict:
        case = self._case(
            parity=None,
            caseSource="upstream",
            assertionMode="exact",
            mirrorIndependent=False,
            outputSha256=self._HEX,
            outputValid=True,
        )
        case.update(overrides)
        return case

    def _upstream_payload(self, *cases) -> dict:
        payload = self._payload(*cases, validated=False)
        payload["receipts"][0]["upstreamExecuted"] = True
        return payload

    def test_upstream_executed_without_its_case_is_withdrawn(self):
        # The recorded `true` has no evidence left: same defect, other axis.
        payload = recompute.retire(self._upstream_payload())
        receipt = payload["receipts"][0]
        self.assertFalse(receipt["upstreamExecuted"])
        self.assertEqual(receipt["upstreamExecutedReason"], recompute.NO_UPSTREAM_CASE_REASON)
        self.assertEqual(payload["retiredMissingUpstream"], ["demo.tool"])
        self.assertEqual(payload["summary"]["upstreamExecuted"], 0)

    def test_upstream_executed_with_its_case_survives(self):
        # Anti-false-positive control for the upstream half.
        payload = recompute.retire(self._upstream_payload(self._upstream_case()))
        receipt = payload["receipts"][0]
        self.assertTrue(receipt["upstreamExecuted"])
        self.assertNotIn("upstreamExecutedReason", receipt)
        self.assertEqual(payload["retiredMissingUpstream"], [])
        self.assertEqual(payload["summary"]["upstreamExecuted"], 1)

    def test_the_two_gates_are_disjoint(self):
        # A tool can only ever claim `validated` off a mirror case, so give it one
        # upstream case and *no* mirror case: the mirror gate must withdraw `validated`
        # while leaving the upstream run (which that claim never rested on) intact.
        payload = self._payload(self._upstream_case(), validated=True)
        payload["receipts"][0]["upstreamExecuted"] = True
        payload = recompute.retire(payload)
        receipt = payload["receipts"][0]
        self.assertFalse(receipt["validated"])
        self.assertEqual(receipt["validatedReason"], recompute.NO_EXACT_MIRROR_REASON)
        self.assertTrue(receipt["upstreamExecuted"])  # not dragged down
        self.assertEqual(payload["retiredMissingUpstream"], [])
        self.assertEqual(payload["summary"]["validated"], 0)
        self.assertEqual(payload["summary"]["upstreamExecuted"], 1)

    def test_an_absent_validated_claim_gets_no_reason_stamped(self):
        # The gate withdraws a claim; it must not invent one. A tool that never claimed
        # `validated` keeps no validatedReason from this path.
        payload = recompute.retire(self._upstream_payload(self._upstream_case()))
        self.assertNotIn("validatedReason", payload["receipts"][0])


if __name__ == "__main__":
    unittest.main()