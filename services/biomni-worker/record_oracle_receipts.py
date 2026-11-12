"""Record A-batch oracle execution receipts for the tool coverage matrix (WP4 / B2).

Runs every case declared by the ``test_oracle_<module>.py`` files in this
directory and writes ``data/biomni-tools/tool-oracle-receipts.json``. The tool
matrix generator (``scripts/biomni-tool-matrix.ts``) turns these receipts into
``runnable`` / ``validated`` flags, but only when the recorded source hashes
still match the working tree - a stale receipt can never validate a tool.

Usage (inside the pinned worker image, from the repo root):

    python -B services/biomni-worker/record_oracle_receipts.py

    # or to write somewhere else
    python -B services/biomni-worker/record_oracle_receipts.py --output data/biomni-tools/tool-oracle-receipts.json

This script is deliberately separate from the unittest files: the tests are the
assertions, the receipts are the portable execution evidence.
"""

from __future__ import annotations

import argparse
import datetime as datetime_module
import importlib.util
import json
import os
import platform
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(HERE))

import oracle_support as oracle  # noqa: E402

UPSTREAM_COMMIT = "400c1f366b96a35ca253e13c9b06c5076af41d65"
DEFAULT_OUTPUT = REPO / "data" / "biomni-tools" / "tool-oracle-receipts.json"


def discover_test_modules() -> list[Path]:
    return sorted(
        path
        for path in HERE.glob("test_oracle_*.py")
        if path.is_file() and path.name != Path(__file__).name
    )


def load_cases(path: Path) -> list[dict]:
    module_name = f"b2_receipt_{path.stem}"
    spec = importlib.util.spec_from_file_location(module_name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    spec.loader.exec_module(module)
    cases = getattr(module, "CASES", None)
    if not cases:
        raise SystemExit(f"{path} defines no CASES; refusing to record an empty receipt set")
    return list(cases)


def build_receipts(test_files: list[Path]) -> dict:
    generated_at = datetime_module.datetime.now(datetime_module.UTC).replace(microsecond=0).isoformat()
    environment = {
        "python": sys.version.split()[0],
        "platform": platform.platform(),
        "image": os.environ.get("B2_WORKER_IMAGE", "unknown-local-interpreter"),
        "upstreamCommit": UPSTREAM_COMMIT,
        "recordedAt": generated_at,
    }
    per_tool: dict[str, dict] = {}
    modules: dict[str, str] = {}
    case_records: list[dict] = []

    for path in test_files:
        cases = load_cases(path)
        for case in cases:
            outcome = oracle.run_case(case)
            tool = outcome["tool"]
            modules[case["module"]] = oracle.upstream_module_sha256(case["module"])
            # `executed` is True only when BOTH paths really ran the tool and returned
            # a value. A same-error fail-closed pair (e.g. "No module named 'cv2'")
            # proves error parity, not that the tool works, so it must never validate.
            executed = bool(outcome["upstream"]["ok"] and outcome["mirror"]["ok"])
            record = {
                "case": outcome["id"],
                "tool": tool,
                "module": outcome["module"],
                "function": outcome["function"],
                "parity": outcome["parity"],
                "status": outcome["status"],
                "executed": executed,
                "detail": outcome["detail"][:5],
                "testFile": f"services/biomni-worker/{path.name}",
                "upstreamModuleSha256": outcome.get("upstreamModuleSha256"),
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
                },
            )
            entry["parity"].append(outcome["parity"])
            entry["statuses"].append(outcome["status"])
            entry["executed"].append(executed)
            entry["caseIds"].append(outcome["id"])
            if record["testFile"] not in entry["testFiles"]:
                entry["testFiles"].append(record["testFile"])

    validated_parities = {"exact", "raises"}
    # Partial offline mirrors (matrix_coverage="partial") must never be validated,
    # even when an exact oracle case happens to match on the subset/heuristic path.
    import offline_tools as offline_tools_mod  # local: HERE is already on sys.path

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
        # A tool is validated only when at least one real (non-raising) exact-parity
        # comparison executed and every executed exact comparison passed. A mixed
        # suite (exact result + documented error-path case) still validates; a
        # raises-only or structural/subset suite never does.
        exact_flags = [
            flag for flag, mode in zip(entry["executed"], entry["parity"]) if mode == "exact"
        ]
        executed_exact = bool(exact_flags) and all(exact_flags)
        validated = (
            status == "pass"
            and executed_exact
            and set(parity_modes) <= validated_parities
            and tool not in partial_tools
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
                "executionEvidence": "executed_result" if executed_exact else "fail_closed_error",
                "validated": validated,
                "upstreamModuleSha256": modules.get(entry["module"]),
            }
        )

    counts = {
        "cases": len(case_records),
        "tools": len(receipts),
        "runnable": sum(1 for item in receipts if item["runnable"]),
        "validated": sum(1 for item in receipts if item["validated"]),
        "skipped": sum(1 for item in receipts if item["status"] == "skipped"),
        "failed": sum(1 for item in receipts if item["status"] == "fail"),
    }
    return {
        "schemaVersion": 2,
        "generatedBy": "services/biomni-worker/record_oracle_receipts.py",
        "method": (
            "A-batch oracle parity: the pinned upstream function (loaded from "
            "upstream/biomni/biomni/tool/<module>.py by file path) and the BioAgent "
            "call path (services/biomni-worker/offline_tools.py) run on the same input "
            "with sockets disabled; floats compare at relative error 1e-9. "
            "validated requires every case to pass in an exact/raises parity mode."
        ),
        "environment": environment,
        "sourceHashes": {
            "offlineToolsSha256": oracle.mirror_sha256(),
            "upstreamModules": modules,
        },
        "summary": counts,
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
    test_files = [Path(item) if Path(item).is_absolute() else HERE / item for item in args.tests] if args.tests else discover_test_modules()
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
