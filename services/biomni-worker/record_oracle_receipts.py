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
import re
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

# 收据里的 `environment.imageDigest` 只接受这一种形态。宽松匹配等于没有校验：
# `sha256:abc` / `sha256:00` / 大小写混写都解析不出同一个镜像。
_DIGEST_RE = re.compile(r"^sha256:[0-9a-f]{64}$")


def resolve_image_digest() -> str | None:
    """Return the oracle image digest for the receipt environment, or ``None``.

    Read from ``B2_WORKER_IMAGE_DIGEST``. Empty means "this run did not record a
    digest"; the field is then written as ``null`` so a reader can tell the
    environment is not reproducible, rather than inheriting a plausible-looking
    value from somewhere else. A *malformed* digest is an error: silently
    downgrading it to ``null`` would hide a broken workflow input.

    Returns:
        The digest string (``sha256:`` + 64 lowercase hex chars) or ``None``.

    Raises:
        SystemExit: When the variable is set but is not a valid image digest.
    """
    raw = os.environ.get("B2_WORKER_IMAGE_DIGEST", "").strip()
    if not raw:
        return None
    if not _DIGEST_RE.match(raw):
        raise SystemExit(
            "B2_WORKER_IMAGE_DIGEST 必须是 `sha256:<64 位小写 hex>`（可解析的镜像 digest），"
            f"实测 {raw!r}。tag 不是身份：`deploy/biomni-oracle/oracle.lock.json#imageDigest` "
            "里有合法值。"
        )
    return raw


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
        "parity": mode,
        "status": "fail",
        "premise": None,
        "detail": [],
        "upstream": {"ok": False, "errorType": None},
        "mirror": {"ok": False, "errorType": None},
        # Output artefacts + independence, filled in only on the executed path so
        # `validated` is recomputable. Upstream-direct cases have no bridge, so the
        # mirror is trivially "independent" (there is nothing to tautologically wrap).
        "mirrorIndependent": True,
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
        "detail": [],
        "upstream": {"ok": False, "errorType": None},
        "mirror": {"ok": False, "errorType": None},
        "upstreamModuleSha256": oracle.upstream_module_sha256(module_name),
        "mirrorIndependent": True,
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


def _record_outcome(
    outcome: dict[str, Any],
    *,
    test_file: str,
    executed: bool,
    modules: dict[str, str],
    per_tool: dict[str, dict[str, Any]],
    case_records: list[dict[str, Any]],
) -> None:
    tool = outcome["tool"]
    modules[outcome["module"]] = oracle.upstream_module_sha256(outcome["module"])
    record = {
        "case": outcome["id"],
        "tool": tool,
        "module": outcome["module"],
        "function": outcome["function"],
        "parity": outcome["parity"],
        "status": outcome["status"],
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
        "revivedParity": outcome.get("revivedParity"),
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


def build_receipts(test_files: list[Path]) -> dict:
    # Force local mirrors during mirror-parity checks so we genuinely compare
    # pinned upstream code vs offline_tools.py rather than upstream vs itself.
    os.environ.setdefault("BIOMNI_OFFLINE_TOOLS", "local")

    generated_at = datetime_module.datetime.now(datetime_module.UTC).replace(microsecond=0).isoformat()
    environment = {
        "python": sys.version.split()[0],
        "platform": platform.platform(),
        "image": os.environ.get("B2_WORKER_IMAGE", "local-oracle-venv-py312"),
        # 环境身份三元组里的第三个分量。**允许为 null，但不允许编造**：没给 digest 就
        # 如实记 null，读收据的人立刻看得出"这条收据的环境不可复现"。
        # 为什么必须有这个字段：v2 基线（146 条）只记了 tag `gcp-build/py3.12-oracle-v2`，
        # 那个 tag 被删之后环境永久不可复现（见 data/biomni-tools/ORACLE-ENV-UNREPRODUCIBLE.md）。
        "imageDigest": resolve_image_digest(),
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
            )

        for case in upstream_cases:
            outcome = run_upstream_case(case)
            executed = bool(outcome["status"] == "pass" and outcome["parity"] == "exact" and outcome["upstream"]["ok"])
            _record_outcome(
                outcome,
                test_file=test_file,
                executed=executed,
                modules=modules,
                per_tool=per_tool,
                case_records=case_records,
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
            )

    validated_parities = {"exact", "raises"}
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
        parity_modes = sorted(set(entry["parity"]))
        exact_flags = [
            flag for flag, mode in zip(entry["executed"], entry["parity"]) if mode == "exact"
        ]
        executed_exact = bool(exact_flags) and all(exact_flags)
        validated, validated_reason = oracle.validated_evidence(
            status=status,
            executed=executed_exact,
            parity_modes=parity_modes,
            partial=tool in partial_tools,
            cases=entry["records"],
        )
        if executed_exact:
            evidence_kind = "executed_result"
        elif parity_modes == ["mocked"]:
            evidence_kind = "mocked_http_contract"
        else:
            evidence_kind = "fail_closed_error"
        # Aggregate the producing case's output artefacts onto the tool receipt so
        # a reviewer can recompute `validated` from the tool row alone.
        producer = next(
            (r for r in entry["records"] if r["parity"] == "exact" and r["status"] == "pass"),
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
                "status": status,
                "runnable": status == "pass",
                "executed": executed_exact,
                "executionEvidence": evidence_kind,
                "validated": validated,
                "validatedReason": validated_reason,
                "outputSha256": (producer or {}).get("outputSha256"),
                "outputBytes": (producer or {}).get("outputBytes", 0),
                "outputKind": (producer or {}).get("outputKind"),
                "mirrorIndependent": (producer or {}).get("mirrorIndependent"),
                "verifiable": bool(validated and (producer or {}).get("outputSha256")),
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
        "skipped": sum(1 for item in receipts if item["status"] == "skipped"),
        "failed": sum(1 for item in receipts if item["status"] == "fail") + ext_failures,
        "modulesCovered": len(modules),
        "extensionSuites": len(extension_suites),
        "extensionTestsRun": sum(s["testsRun"] for s in extension_suites),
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
                "every condition must hold: (1) status=pass and at least one executed exact case, "
                "parityModes subset of {exact,raises}; (2) every contributing case's mirrorIndependent=true "
                "(the offline mirror is an independent implementation, NOT a `bridge.call` pass-through); "
                "(3) every executed case carries outputSha256 that is 64 lowercase hex, != the empty-bytes "
                "hash e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855, not in the known "
                "error-string hash set, and whose outputValid shape gate passed; (4) the offline mirror is not "
                "matrix_coverage=partial. A legacy receipt without outputSha256 is unverifiable, never validated."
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
    payload = build_receipts(test_files)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    summary = payload["summary"]
    print(f"wrote {args.output}")
    print(json.dumps(summary, indent=2))
    print(f"image: {payload['environment']['image']}; upstream commit: {UPSTREAM_COMMIT[:7]}")
    return 0 if summary["failed"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
