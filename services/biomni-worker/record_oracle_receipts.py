"""Record oracle execution receipts for the BioAgent tool coverage matrix (WP4 / B2 + A11).

Runs every suite declared by the ``test_oracle_*.py`` files in this directory
and writes ``data/biomni-tools/tool-oracle-receipts.json``. The tool matrix
generator (``scripts/biomni-tool-matrix.ts``) turns these receipts into
``runnable`` / ``validated`` flags, but only when the recorded source hashes
still match the working tree — a stale receipt can never validate a tool.

Supported suite exports in ``test_oracle_*.py``:
- ``CASES``: A-batch mirror parity cases (pinned upstream vs ``offline_tools.py``)
  executed via ``oracle_support.run_case``.
- ``UPSTREAM_CASES``: Pinned upstream direct execution cases (real offline
  execution with deterministic assertions -> ``exact``/``validated``, or honest
  fail-closed dependency verification -> ``raises``/``runnable`` only).
- ``MOCKED_CASES``: Deterministic mocked-HTTP contract cases with sockets
  disabled (``mocked`` -> ``runnable`` only, never ``validated``).
- ``ORACLE_SUITE_KIND``: Non-matrix verification suites (e.g. ``ext_tools``,
  ``param_alignment``) whose ``unittest`` suite is executed and summarized under
  ``extensionSuites``.

Usage (from the repo root):

    python -B services/biomni-worker/record_oracle_receipts.py
"""

from __future__ import annotations

import argparse
import contextlib
import datetime as datetime_module
import importlib.util
import json
import os
import platform
import sys
import types
import unittest
from pathlib import Path
from typing import Any

# Pre-import pandas before any test activates frozen_datetime() so Python 3.12
# on Windows never enters zoneinfo import recursion while datetime is patched.
try:
    import pandas as _preloaded_pandas  # noqa: F401
except ModuleNotFoundError:
    pass

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
UPSTREAM_ROOT = REPO / "upstream" / "biomni"
if UPSTREAM_ROOT.is_dir() and str(UPSTREAM_ROOT) not in sys.path:
    sys.path.insert(0, str(UPSTREAM_ROOT))

import oracle_support as oracle  # noqa: E402

UPSTREAM_COMMIT = "400c1f366b96a35ca253e13c9b06c5076af41d65"
DEFAULT_OUTPUT = REPO / "data" / "biomni-tools" / "tool-oracle-receipts.json"


def discover_test_modules() -> list[Path]:
    return sorted(
        path
        for path in HERE.glob("test_oracle_*.py")
        if path.is_file() and path.name != Path(__file__).name
    )


def load_test_module(path: Path) -> types.ModuleType:
    module_name = f"b2_receipt_{path.stem}"
    spec = importlib.util.spec_from_file_location(module_name, path)
    if spec is None or spec.loader is None:
        raise SystemExit(f"cannot load {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    spec.loader.exec_module(module)
    return module


def load_cases(path: Path) -> list[dict]:
    module = load_test_module(path)
    cases = getattr(module, "CASES", None)
    if not cases:
        return []
    return list(cases)


@contextlib.contextmanager
def _temporary_module_stubs(stubs: dict[str, Any] | None):
    if not stubs:
        yield
        return
    saved: dict[str, Any] = {}
    for mod_name, stub_obj in stubs.items():
        saved[mod_name] = sys.modules.get(mod_name)
        sys.modules[mod_name] = stub_obj
    try:
        yield
    finally:
        for mod_name, orig in saved.items():
            if orig is None:
                sys.modules.pop(mod_name, None)
            else:
                sys.modules[mod_name] = orig


def _load_upstream_for_case(module_name: str, stubs: dict[str, Any] | None = None):
    if not stubs:
        return oracle.load_upstream_module(module_name)
    path = oracle.UPSTREAM_TOOL_DIR / f"{module_name}.py"
    if not path.is_file():
        raise oracle.UpstreamImportUnavailable(f"no upstream module file at {path}")
    key = f"b2_oracle_stubbed_{module_name}"
    with _temporary_module_stubs(stubs):
        sys.modules.pop(key, None)
        return oracle._load_file(key, path)


def run_upstream_case(case: dict[str, Any]) -> dict[str, Any]:
    """Run a pinned upstream-direct case (exact execution or fail-closed raises)."""
    module_name = case["module"]
    func_name = case["function"]
    mode = case.get("parity", "exact")
    result: dict[str, Any] = {
        "id": case["id"],
        "module": module_name,
        "function": func_name,
        "tool": case.get("tool") or f"{module_name}.{func_name}",
        # An upstream-direct execution has NO parity: there is no mirror to compare
        # against, only a deterministic assertion on the produced value. Labelling it
        # "exact" is the lie QA rejected (a bridge compared with itself). `mode` below
        # still drives the raise/execute branch; only the recorded label is null.
        "parity": "raises" if mode == "raises" else None,
        "assertion": "fail-closed" if mode == "raises" else "deterministic",
        # Strength of the deterministic assertion: `exact` compares the value, while
        # `structural` masks numbers and `subset` only checks a subset — neither is
        # full product validation.
        "assertionMode": mode,
        "status": "fail",
        "caseSource": "upstream",
        "premise": None,
        "detail": [],
        "upstream": {"ok": False, "errorType": None},
        "mirror": {"ok": False, "errorType": None},
        # Output artefacts filled in only on the executed path. `mirrorIndependent`
        # is null, NOT true: this field means "the mirror is independent of upstream",
        # and an upstream-direct case has no mirror at all. Writing true here made the
        # field lie; the validation predicate branches on `caseSource` instead.
        "mirrorIndependent": None,
        "executionMode": "upstream-direct",
        "outputSha256": None,
        "outputBytes": 0,
        "outputKind": None,
        "outputValid": False,
        "outputValidityReason": "not executed",
        "revivedParity": None,
    }
    sha = oracle.upstream_module_sha256(module_name)
    result["upstreamModuleSha256"] = sha
    stubs = case.get("stub_modules")

    try:
        upstream_module = _load_upstream_for_case(module_name, stubs)
    except oracle.UpstreamImportUnavailable as exc:
        if mode == "raises":
            # The module itself could not be imported, which is a missing-dependency
            # failure too: judge it with the same measured verdict so a stale
            # package name (matplotlib vs trackpy) is not read as a regression.
            verdict = oracle.check_fail_closed(
                case, ok=False, error_type="ModuleNotFoundError", error=str(exc)
            )
            result["upstream"] = {"ok": False, "errorType": "ModuleNotFoundError"}
            result["premise"] = verdict["premise"]
            result["detail"].extend(verdict["detail"])
            if verdict["note"]:
                result["detail"].append(verdict["note"])
            if verdict["ok"]:
                result["status"] = "pass"
                return result
            result["status"] = "skip"
            result["detail"].append(f"upstream module not importable: {exc}")
            return result
        result["status"] = "skip"
        result["detail"] = [f"upstream module not importable: {exc}"]
        return result

    fn = getattr(upstream_module, func_name, None)
    if fn is None:
        result["detail"] = [f"{module_name}.py has no function {func_name}"]
        return result

    with oracle.case_environment(case):
        tmpdir = Path.cwd()
        kwargs = dict(case.get("kwargs", {}))
        if callable(case.get("kwargs_factory")):
            kwargs.update(case["kwargs_factory"](tmpdir))
        try:
            value = fn(**kwargs)
            call_ok = True
            call_error_type = None
            call_error = ""
        except Exception as exc:  # noqa: BLE001
            value = None
            call_ok = False
            call_error_type = type(exc).__name__
            call_error = str(exc)

        result["upstream"] = {"ok": call_ok, "errorType": call_error_type}

        if mode == "raises":
            # Judge the claim ("a dependency is absent here"), not the literal name
            # written in 2026-11: the v2 oracle image has matplotlib / cv2 installed
            # and trackpy / pykalman / skimage / statsmodels missing, so a passing
            # claim can name a different package than the case text does.
            verdict = oracle.check_fail_closed(
                case, ok=call_ok, error_type=call_error_type, error=call_error
            )
            result["premise"] = verdict["premise"]
            result["detail"].extend(verdict["detail"])
            if verdict["note"]:
                result["detail"].append(verdict["note"])
            if verdict["ok"]:
                result["status"] = "pass"
            return result

        if not call_ok:
            result["detail"].append(f"upstream raised {call_error_type}: {call_error}")
            return result

        assert_fn = case.get("assert_fn")
        if callable(assert_fn):
            try:
                assert_fn(value, tmpdir)
            except AssertionError as exc:
                result["detail"].append(f"assertion failed: {exc}")
                return result

        result["mirror"] = {"ok": True, "errorType": None}
        # Record the executed upstream product so `validated` is recomputable.
        sha, nbytes, kind = oracle.output_sha256(value)
        ok_shape, shape_reason = oracle.output_is_valid(value)
        result["outputSha256"] = sha
        result["outputBytes"] = nbytes
        result["outputKind"] = kind
        result["outputValid"] = bool(ok_shape)
        result["outputValidityReason"] = shape_reason
        result["status"] = "pass"
        return result


def run_mocked_case(case: dict[str, Any]) -> dict[str, Any]:
    """Run a deterministic mocked-HTTP contract case with sockets disabled."""
    module_name = case["module"]
    func_name = case["function"]
    result: dict[str, Any] = {
        "id": case["id"],
        "module": module_name,
        "function": func_name,
        "tool": case.get("tool") or f"{module_name}.{func_name}",
        "parity": "mocked",
        "status": "fail",
        "caseSource": "mocked",
        "assertion": "mocked-http",
        "detail": [],
        "upstream": {"ok": False, "errorType": None},
        "mirror": {"ok": False, "errorType": None},
        "upstreamModuleSha256": oracle.upstream_module_sha256(module_name),
        "mirrorIndependent": None,
        "executionMode": "mocked-http",
        "outputSha256": None,
        "outputBytes": 0,
        "outputKind": None,
        "outputValid": False,
        "outputValidityReason": "mocked contract (never validated)",
        "revivedParity": None,
    }
    runner = case.get("run_fn")
    if not callable(runner):
        result["detail"].append("mocked case missing callable run_fn")
        return result
    with oracle.case_environment(case):
        try:
            runner(Path.cwd())
        except Exception as exc:  # noqa: BLE001
            result["detail"].append(f"mocked case failed: {type(exc).__name__}: {exc}")
            return result
    result["status"] = "pass"
    return result


def _run_unittest_module(module: types.ModuleType, path: Path) -> dict[str, Any]:
    suite = unittest.defaultTestLoader.loadTestsFromModule(module)
    runner = unittest.TextTestRunner(stream=open(os.devnull, "w", encoding="utf-8"), verbosity=0)
    try:
        res = runner.run(suite)
    finally:
        runner.stream.close()
    return {
        "testFile": f"services/biomni-worker/{path.name}",
        "suiteKind": getattr(module, "ORACLE_SUITE_KIND", "unittest"),
        "testsRun": res.testsRun,
        "failures": len(res.failures),
        "errors": len(res.errors),
        "skipped": len(res.skipped),
        "status": "pass" if res.wasSuccessful() and res.testsRun > 0 else "fail",
    }


def _case_validation_kind(outcome: dict[str, Any]) -> str | None:
    """Only a passing mirror-parity case contributes to `validated`."""
    if outcome.get("status") != "pass":
        return None
    if outcome.get("caseSource") == "upstream" or outcome.get("caseSource") == "mocked":
        return None
    if outcome.get("parity") == "exact":
        return oracle.MIRROR_PARITY
    return None


def _record_outcome(
    outcome: dict[str, Any],
    *,
    test_file: str,
    executed: bool,
    modules: dict[str, str],
    per_tool: dict[str, dict[str, Any]],
    case_records: list[dict[str, Any]],
    image_digest: str | None = None,
) -> None:
    tool = outcome["tool"]
    modules[outcome["module"]] = oracle.upstream_module_sha256(outcome["module"])
    record = {
        "case": outcome["id"],
        "tool": tool,
        "module": outcome["module"],
        "function": outcome["function"],
        "parity": outcome["parity"],
        "assertion": outcome.get("assertion"),
        "assertionMode": outcome.get("assertionMode"),
        "status": outcome["status"],
        "caseSource": outcome.get("caseSource"),
        "executed": executed,
        "premise": outcome.get("premise"),
        "detail": (
            list(outcome["detail"]) + ([outcome["note"]] if outcome.get("note") else [])
        )[:5],
        "testFile": test_file,
        "upstreamModuleSha256": outcome.get("upstreamModuleSha256"),
        # The recomputable evidence behind `validated` (null when no product was
        # captured — a null outputSha256 can never validate).
        "outputSha256": outcome.get("outputSha256"),
        "outputBytes": outcome.get("outputBytes", 0),
        "outputKind": outcome.get("outputKind"),
        "outputValid": bool(outcome.get("outputValid")),
        "mirrorIndependent": outcome.get("mirrorIndependent"),
        "executionMode": outcome.get("executionMode") or "mirror-parity",
        "revivedParity": outcome.get("revivedParity"),
        "caseSource": outcome.get("caseSource"),
        # Which kind of validation this single case contributes (null for raises /
        # mocked / failed cases: they validate nothing).
        "validationKind": _case_validation_kind(outcome),
        # Which exact image produced the bytes above. A digest (not a tag) so the
        # outputSha256 can be reproduced without guessing which build the tag pointed
        # at on recording day.
        "imageDigest": image_digest,
    }
    case_records.append(record)
    entry = per_tool.setdefault(
        tool,
        {
            "tool": tool,
            "module": outcome["module"],
            "function": outcome["function"],
            "parity": [],
            "statuses": [],
            "executed": [],
            "caseIds": [],
            "testFiles": [],
            "records": [],
        },
    )
    entry["parity"].append(outcome["parity"])
    entry["statuses"].append(outcome["status"])
    entry["executed"].append(executed)
    entry["caseIds"].append(outcome["id"])
    entry["records"].append(record)
    if test_file not in entry["testFiles"]:
        entry["testFiles"].append(test_file)


def _count(records: list[dict], field: str) -> dict[str, int]:
    counts: dict[str, int] = {}
    for record in records:
        key = record.get(field)
        if key is None:
            continue
        counts[str(key)] = counts.get(str(key), 0) + 1
    return dict(sorted(counts.items()))


def build_receipts(
    test_files: list[Path],
    *,
    image: str | None = None,
    image_digest: str | None = None,
) -> dict:
    # Force local mirrors during mirror-parity checks so we genuinely compare
    # pinned upstream code vs offline_tools.py rather than upstream vs itself.
    os.environ.setdefault("BIOMNI_OFFLINE_TOOLS", "local")

    generated_at = datetime_module.datetime.now(datetime_module.UTC).replace(microsecond=0).isoformat()
    image = image or os.environ.get("B2_WORKER_IMAGE", "local-oracle-venv-py312")
    image_digest = image_digest or os.environ.get("B2_WORKER_IMAGE_DIGEST")
    environment = {
        "python": sys.version.split()[0],
        "platform": platform.platform(),
        "image": image,
        # sha256:<64 hex> of the image the recorder actually ran inside. A tag is a
        # moving pointer; only the digest makes outputSha256 reproducible later.
        "imageDigest": image_digest,
        # True when the caller could only resolve a local image id (no RepoDigest):
        # the id is content-addressed on that daemon but not portable, so a replayer
        # must not treat it as a registry-verifiable identity.
        "imageIdFallback": os.environ.get("B2_IMAGE_ID_FALLBACK") == "1",
        "upstreamCommit": UPSTREAM_COMMIT,
        "recordedAt": generated_at,
    }
    per_tool: dict[str, dict] = {}
    modules: dict[str, str] = {}
    case_records: list[dict] = []
    extension_suites: list[dict] = []

    for path in test_files:
        module = load_test_module(path)
        test_file = f"services/biomni-worker/{path.name}"
        mirror_cases = getattr(module, "CASES", None) or []
        upstream_cases = getattr(module, "UPSTREAM_CASES", None) or []
        mocked_cases = getattr(module, "MOCKED_CASES", None) or []
        suite_kind = getattr(module, "ORACLE_SUITE_KIND", None)

        if not mirror_cases and not upstream_cases and not mocked_cases:
            if suite_kind or path.name == "test_oracle_ext_tools.py":
                extension_suites.append(_run_unittest_module(module, path))
                continue
            raise SystemExit(
                f"{path} defines no CASES/UPSTREAM_CASES/MOCKED_CASES; refusing to record an empty receipt set"
            )

        for case in mirror_cases:
            outcome = oracle.run_case(case)
            executed = bool(outcome["upstream"]["ok"] and outcome["mirror"]["ok"])
            _record_outcome(
                outcome,
                test_file=test_file,
                executed=executed,
                modules=modules,
                per_tool=per_tool,
                case_records=case_records,
                image_digest=image_digest,
            )

        for case in upstream_cases:
            outcome = run_upstream_case(case)
            # No parity to compare: executed means the upstream function really ran
            # and produced a value that passed its deterministic assertion.
            executed = bool(
                outcome["status"] == "pass"
                and outcome.get("caseSource") == "upstream"
                and outcome["upstream"]["ok"]
                and outcome.get("parity") is None
            )
            _record_outcome(
                outcome,
                test_file=test_file,
                executed=executed,
                modules=modules,
                per_tool=per_tool,
                case_records=case_records,
                image_digest=image_digest,
            )

        for case in mocked_cases:
            outcome = run_mocked_case(case)
            # Mocked HTTP tests prove offline contract behavior, never live upstream validation.
            _record_outcome(
                outcome,
                test_file=test_file,
                executed=False,
                modules=modules,
                per_tool=per_tool,
                case_records=case_records,
                image_digest=image_digest,
            )

    import offline_tools as offline_tools_mod

    partial_tools = {
        f"{entry['upstream_module'].removeprefix('biomni.tool.')}.{entry['name']}"
        for entry in offline_tools_mod.OFFLINE_TOOLS
        if entry.get("matrix_coverage") == "partial"
    }
    receipts = []
    for tool in sorted(per_tool):
        entry = per_tool[tool]
        statuses = entry["statuses"]
        if all(status == "pass" for status in statuses):
            status = "pass"
        elif "fail" in statuses:
            status = "fail"
        else:
            status = "skipped"
        parity_modes = sorted({mode for mode in entry["parity"] if mode})
        assertions = sorted({str(rec.get("assertion")) for rec in entry["records"] if rec.get("assertion")})
        executed_evidence = any(
            flag and rec.get("status") == "pass" and rec.get("parity") == "exact"
            for flag, rec in zip(entry["executed"], entry["records"])
        )
        validated, validated_reason = oracle.validated_evidence(
            status=status,
            executed=executed_evidence,
            parity_modes=parity_modes,
            partial=tool in partial_tools,
            cases=entry["records"],
        )
        upstream_executed, upstream_reason = oracle.upstream_executed_evidence(
            status=status,
            partial=tool in partial_tools,
            cases=entry["records"],
        )
        kind = oracle.validation_kind(entry["records"]) if validated else None
        if kind == oracle.MIRROR_PARITY:
            evidence_kind = "executed_result"
        elif upstream_executed:
            evidence_kind = "upstream_direct_result"
        elif parity_modes == ["mocked"]:
            evidence_kind = "mocked_http_contract"
        else:
            evidence_kind = "fail_closed_error"
        # Aggregate the producing case's output artefacts onto the tool receipt so
        # a reviewer can recompute `validated` from the tool row alone.
        producer = next(
            (
                r for r in entry["records"]
                if r["status"] == "pass" and r["parity"] == "exact"
            ),
            None,
        ) or next(
            (
                r for r in entry["records"]
                if r["status"] == "pass" and r.get("caseSource") == "upstream"
            ),
            None,
        )
        receipts.append(
            {
                "tool": tool,
                "module": entry["module"],
                "function": entry["function"],
                "testFiles": entry["testFiles"],
                "caseIds": entry["caseIds"],
                "cases": len(statuses),
                "parityModes": parity_modes,
                "assertions": assertions,
                "assertionModes": sorted(
                    {str(r.get("assertionMode")) for r in entry["records"] if r.get("assertionMode")}
                ),
                "caseSources": sorted({str(r.get("caseSource")) for r in entry["records"]}),
                "executionModes": sorted({str(r.get("executionMode")) for r in entry["records"]}),
                "validationKind": kind,
                "upstreamExecuted": upstream_executed,
                "upstreamExecutedReason": upstream_reason,
                "status": status,
                "runnable": status == "pass",
                "executed": executed_evidence,
                "executionEvidence": evidence_kind,
                "validated": validated,
                "validatedReason": validated_reason,
                "outputSha256": (producer or {}).get("outputSha256"),
                "outputBytes": (producer or {}).get("outputBytes", 0),
                "outputKind": (producer or {}).get("outputKind"),
                "mirrorIndependent": (producer or {}).get("mirrorIndependent"),
                "verifiable": bool(validated and (producer or {}).get("outputSha256")),
                "imageDigest": image_digest,
                "upstreamModuleSha256": modules.get(entry["module"]),
            }
        )

    ext_failures = sum(s["failures"] + s["errors"] for s in extension_suites)
    counts = {
        "cases": len(case_records),
        "tools": len(receipts),
        "runnable": sum(1 for item in receipts if item["runnable"]),
        "validated": sum(1 for item in receipts if item["validated"]),
        "validatedVerifiable": sum(1 for item in receipts if item.get("verifiable")),
        # Never collapse these two: mirror parity is two-implementation agreement;
        # upstream-direct only proves the pinned upstream can produce the artefact.
        "validatedMirrorParity": sum(
            1 for item in receipts if item["validated"] and item.get("validationKind") == oracle.MIRROR_PARITY
        ),
        # NOT part of `validated`: upstream ran, but there is no local implementation
        # to compare against. Reported on its own key so 37 can never be quoted as
        # "37 independent checks".
        "upstreamExecuted": sum(1 for item in receipts if item.get("upstreamExecuted")),
        # A deliberate sum with a name that cannot be quoted as "N independent checks".
        # Nothing downstream should read it as evidence strength; it is only a total.
        "validatedPlusUpstreamExecuted": sum(1 for item in receipts if item["validated"])
        + sum(1 for item in receipts if item.get("upstreamExecuted")),
        "skipped": sum(1 for item in receipts if item["status"] == "skipped"),
        "failed": sum(1 for item in receipts if item["status"] == "fail") + ext_failures,
        "modulesCovered": len(modules),
        "extensionSuites": len(extension_suites),
        "extensionTestsRun": sum(s["testsRun"] for s in extension_suites),
        "parityExactBySource": {
            oracle.MIRROR_PARITY: sum(
                1 for item in case_records if item.get("parity") == "exact" and item.get("caseSource") == "mirror"
            ),
            oracle.UPSTREAM_DIRECT: sum(
                1 for item in case_records if item.get("caseSource") == "upstream" and item.get("parity") is None
            ),
        },
        "assertionCounts": _count(case_records, "assertion"),
        "caseSourceCounts": _count(case_records, "caseSource"),
        "validatedNote": (
            "validated counts mirror parity only (an independent offline mirror reproduced the pinned "
            "upstream result). upstreamExecuted counts pinned-upstream direct runs with a deterministic "
            "exact assertion and a hashed product; it is NOT parity evidence and is never added to validated."
        ),
    }
    return {
        "schemaVersion": 3,
        "generatedBy": "services/biomni-worker/record_oracle_receipts.py",
        "method": (
            "Oracle execution receipts: (1) A-batch mirror parity (pinned upstream "
            "function vs services/biomni-worker/offline_tools.py with sockets disabled), "
            "(2) pinned upstream direct deterministic execution (exact -> validated; "
            "missing-dep raises -> runnable only), and (3) mocked-HTTP offline contract "
            "verification (mocked -> runnable only, never validated). "
            "validated is the machine-checkable predicate in `validatedPredicate`."
        ),
        "validatedPredicate": {
            "runnable": "the call returned without raising (a fail-closed return or a real product both count)",
            "validated": (
                "every condition must hold: (1) status=pass and at least one executed mirror `exact` case "
                "(an upstream-direct case has parity=null and NEVER counts here); (2) that mirror case's "
                "mirrorIndependent=true (an independent implementation, NOT a `bridge.call` pass-through); "
                "(3) every contributing case carries outputSha256 that is 64 lowercase hex, != the empty-bytes "
                "hash e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855, not in the known "
                "error-string hash set, and whose outputValid shape gate passed; (4) the offline mirror is not "
                "matrix_coverage=partial. A legacy receipt without outputSha256 is unverifiable, never validated."
            ),
            "upstreamExecuted": (
                "pinned upstream ran with assertionMode=exact and produced a hashed product; there is no local "
                "implementation, so this is NOT parity evidence and never lifts validated."
            ),
            "parity": (
                "two-sided equality only proves independent evidence when the mirror is a real implementation. "
                "A `raises` case promoted to `exact` via revived_parity on a FAIL_CLOSED_TOOLS name compares a "
                "bridge.call pass-through against the very upstream function it wraps - a tautology that can "
                "never validate. Machine check: mirrorIndependent must be true; run_case refuses to promote a "
                "bridge and records the reason instead."
            ),
            "emptySha256": oracle.EMPTY_SHA256,
            "knownErrorOutputSha256": sorted(oracle.KNOWN_ERROR_OUTPUT_HASHES),
        },
        "environment": environment,
        "sourceHashes": {
            "offlineToolsSha256": oracle.mirror_sha256(),
            "upstreamModules": modules,
        },
        "summary": counts,
        "extensionSuites": extension_suites,
        "receipts": receipts,
        "cases": case_records,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument(
        "--image",
        default=None,
        help="image reference the recorder ran inside (default: $B2_WORKER_IMAGE)",
    )
    parser.add_argument(
        "--image-digest",
        default=None,
        help="sha256:<64 hex> of that image; stamped into environment and every case/receipt",
    )
    parser.add_argument(
        "--tests",
        nargs="+",
        default=None,
        help="explicit test_oracle_*.py files (default: every file in this directory)",
    )
    args = parser.parse_args(argv)
    test_files = (
        [Path(item) if Path(item).is_absolute() else HERE / item for item in args.tests]
        if args.tests
        else discover_test_modules()
    )
    if not test_files:
        raise SystemExit("no test_oracle_*.py files found")
    payload = build_receipts(
        test_files, image=args.image, image_digest=args.image_digest
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    summary = payload["summary"]
    print(f"wrote {args.output}")
    print(json.dumps(summary, indent=2))
    print(f"image: {payload['environment']['image']}; upstream commit: {UPSTREAM_COMMIT[:7]}")
    return 0 if summary["failed"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
