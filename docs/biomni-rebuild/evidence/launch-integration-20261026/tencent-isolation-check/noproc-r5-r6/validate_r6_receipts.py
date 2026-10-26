#!/usr/bin/env python3
"""Independently validate the saved r6 run and post-run inspection receipts."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from typing import Any

DEFAULT_RUN = Path(r"E:\ResDomain\outputs\biomni-isolation-review-20261026\approved-run-noproc-r6-result.json")
DEFAULT_INSPECT = Path(r"E:\ResDomain\outputs\biomni-isolation-review-20261026\approved-inspect-noproc-r6-result.json")
DEFAULT_R4_INSPECT = Path(r"E:\ResDomain\outputs\biomni-isolation-review-20261026\approved-inspect-userns-r4-result.json")
DEFAULT_LOCK = Path(r"E:\ResDomain\outputs\biomni-isolation-check-c0465ef9-r3\code\services\biomni-worker\SOURCE.lock.json")
EXPECTED_SOURCE = "de47e1dc0013cd6e8d2941d8945835d585f938e486a69bb2ba3333403a3efba4"
EXPECTED_OLD_R4_RESULT = "998877118d274bb7421dd98300acdc0ba0e03212a79c0a894783d324c43cd84f"


def file_sha(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def parse_outer(path: Path) -> tuple[dict[str, Any], str]:
    raw = path.read_text(encoding="utf-8-sig")
    obj = json.loads(raw)
    if not isinstance(obj, dict) or not isinstance(obj.get("output"), str):
        raise ValueError(f"unexpected outer receipt schema in {path}")
    return obj, raw


def json_objects_from_text(text: str) -> list[dict[str, Any]]:
    """Extract complete JSON object records embedded in mixed runner output."""
    decoder = json.JSONDecoder()
    records: list[dict[str, Any]] = []
    i = 0
    while i < len(text):
        start = text.find("{", i)
        if start < 0:
            break
        try:
            value, end = decoder.raw_decode(text, start)
        except json.JSONDecodeError:
            i = start + 1
            continue
        if isinstance(value, dict):
            records.append(value)
        i = max(end, start + 1)
    return records


def require(checks: dict[str, bool], name: str, condition: bool) -> None:
    checks[name] = bool(condition)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", type=Path, default=DEFAULT_RUN)
    parser.add_argument("--inspect", type=Path, default=DEFAULT_INSPECT)
    parser.add_argument("--r4-inspect", type=Path, default=DEFAULT_R4_INSPECT)
    parser.add_argument("--source-lock", type=Path, default=DEFAULT_LOCK)
    parser.add_argument(
        "--output",
        type=Path,
        default=Path(r"E:\ResDomain\outputs\noproc-independent-validation\validation.json"),
    )
    args = parser.parse_args()

    checks: dict[str, bool] = {}
    details: dict[str, Any] = {}
    run_outer, run_raw = parse_outer(args.run)
    inspect_outer, inspect_raw = parse_outer(args.inspect)
    r4_outer, _ = parse_outer(args.r4_inspect)
    run_records = json_objects_from_text(run_outer["output"])
    inspect_payload = json.loads(inspect_outer["output"])
    r4_records = json_objects_from_text(r4_outer["output"])

    run_result = next(
        (x for x in run_records if x.get("schema") == 1 and x.get("scope") == "fixed_tool_no_proc_mount_argv_diagnostic"),
        None,
    )
    if run_result is None:
        raise ValueError("run receipt is missing the schema-1 fixed no-proc result object")
    restore_record = next((x for x in run_records if x.get("phase") == "restore"), None)
    start_record = next((x for x in run_records if "startExitCode" in x), None)
    final_guard = next((x for x in run_records if x.get("status") == "noproc_one_shot_passed"), None)
    inspect_result = inspect_payload.get("result")
    restoration = inspect_payload.get("restoration")
    prior_r4_result = next(
        (x for x in r4_records if x.get("resultSha256") == EXPECTED_OLD_R4_RESULT),
        None,
    )

    lock = json.loads(args.source_lock.read_text(encoding="utf-8-sig"))
    lock_key = "biomni/tool/molecular_biology.py"
    locked_source = lock.get("files", {}).get(lock_key)
    tool_result = (run_result.get("toolResult") or {}).get("result") or {}
    provenance = (run_result.get("toolResult") or {}).get("provenance") or {}
    eco_ri = (tool_result.get("restriction_sites") or {}).get("EcoRI") or {}
    observations = run_result.get("observations") or []
    observation = observations[0] if len(observations) == 1 else {}
    delta = run_result.get("mountCommandDelta") or {}
    startup = run_result.get("startupDiagnostics") or {}
    unit = inspect_payload.get("unit") or {}

    require(checks, "run_outer_status_success", run_outer.get("status") == "SUCCESS")
    require(checks, "run_outer_exit_code_zero", run_outer.get("exitCode") == 0)
    require(checks, "inspect_outer_status_success", inspect_outer.get("status") == "SUCCESS")
    require(checks, "inspect_outer_exit_code_zero", inspect_outer.get("exitCode") == 0)
    require(checks, "result_status_passed", run_result.get("status") == "passed")
    require(checks, "backend_completed", run_result.get("backendStatus") == "completed")
    require(checks, "inspection_result_status_passed", isinstance(inspect_result, dict) and inspect_result.get("status") == "passed")
    require(checks, "inspection_backend_completed", isinstance(inspect_result, dict) and inspect_result.get("backendStatus") == "completed")
    require(checks, "ecoRI_sites_exactly_2", eco_ri.get("sites") == [2])
    require(checks, "ecoRI_result_sequence_length_6", (tool_result.get("sequence_info") or {}).get("length") == 6)
    require(checks, "biopython_version_1_88", provenance.get("biopythonVersion") == "1.88")
    require(checks, "provenance_source_path", provenance.get("source") == f"upstream/biomni/{lock_key}")
    require(checks, "provenance_source_hash_matches_frozen_lock", provenance.get("sourceSha256") == locked_source == EXPECTED_SOURCE)
    require(checks, "locked_source_hash_is_frozen_expected", locked_source == EXPECTED_SOURCE)
    require(checks, "mount_delta_call_count_one", delta.get("callCount") == 1)
    require(checks, "mount_delta_only_proc_to_dir", delta.get("changedToken") == "--proc to --dir" and delta.get("allOtherArgvUnchanged") is True)
    require(checks, "mount_delta_unique_proc_target_preserved", delta.get("uniqueProcPair") is True and delta.get("procTargetUnchanged") is True)
    require(checks, "mount_delta_return_identity_preserved", delta.get("secondReturnIdentityPreserved") is True)
    require(checks, "mount_delta_backend_restored", delta.get("backendFunctionRestored") is True)
    require(checks, "child_start_return_code_zero", startup.get("processReturnCode") == 0)
    require(checks, "systemd_start_exit_code_zero", start_record is not None and start_record.get("startExitCode") == 0)
    require(checks, "systemd_exec_status_zero", "ExecMainStatus=0" in run_outer["output"])
    require(checks, "run_guard_passed", final_guard is not None and final_guard.get("errors") == [])

    require(checks, "resource_observation_single_run", len(observations) == 1)
    require(checks, "cpu_quota_100000_100000", observation.get("cpu.max") == "100000 100000")
    require(checks, "memory_limit_192_mib", observation.get("memory.max") == "201326592")
    require(checks, "swap_limit_zero", observation.get("memory.swap.max") == "0")
    require(checks, "pid_limit_16", observation.get("pids.max") == "16")
    require(checks, "run_cgroup_removed", observation.get("removed") is True)
    require(checks, "run_cgroup_empty", "populated 0" in observation.get("cgroup.events", ""))
    require(checks, "no_leftover_run_cgroups", run_result.get("leftoverRunCgroups") == [])
    require(checks, "backend_sandbox_preflight_ready", (run_result.get("preflight") or {}).get("ready") is True)
    require(checks, "sandbox_network_deny_all", (run_result.get("preflight") or {}).get("network") == "deny-all")
    require(checks, "no_provider_or_network_calls", run_result.get("providerCalled") is False and run_result.get("networkCalls") == 0)
    require(checks, "no_R_call", run_result.get("RCalled") is False)

    required_restore_true = [
        "environmentRestored", "manifestRestored", "newResultArchived", "probeRestored",
        "r4ResultPreserved", "resultGuardPresent", "unitUnchanged",
    ]
    require(checks, "inspection_restoration_object_present", isinstance(restoration, dict))
    for key in required_restore_true:
        require(checks, f"restoration_{key}_true", isinstance(restoration, dict) and restoration.get(key) is True)
    require(checks, "r4_result_archived_during_apply", any(x.get("phase") == "apply" and x.get("r4ResultArchived") is True for x in run_records))
    require(checks, "r5_result_archived_during_restore", restore_record is not None and restore_record.get("r5ResultArchived") is True)
    require(checks, "old_r4_hash_verifies_against_prior_receipt", prior_r4_result is not None)
    require(checks, "old_r4_result_preserved", restore_record is not None and restore_record.get("r4ResultPreserved") is True and restoration.get("r4ResultPreserved") is True)
    require(checks, "restore_manifest_hash_is_r3", restore_record is not None and restore_record.get("sourceManifestSha256") == "f0ca4a5e78e1f34490dcce0ad58ad4ccd145a7f3e16591804cfb240139dc27e6")

    require(checks, "canonical_profile_absent", inspect_payload.get("canonicalProfileExists") is False)
    require(checks, "misnamed_profile_absent", inspect_payload.get("misnamedProfileExists") is False)
    require(checks, "no_profile_labels", inspect_payload.get("profileLabels") == [])
    require(checks, "cgroup_root_absent", inspect_payload.get("cgroupExists") is False)
    require(checks, "unit_inactive", unit.get("ActiveState") == "inactive")
    require(checks, "unit_pid_zero", unit.get("MainPID") == "0")
    require(checks, "unit_control_group_empty", unit.get("ControlGroup") == "")
    services = inspect_payload.get("productionServices")
    require(checks, "production_services_active", services == ["active", "active"])
    require(checks, "production_status_exit_zero", inspect_payload.get("productionStatusExit") == 0)
    require(checks, "inspection_no_leftovers", inspect_result is not None and inspect_result.get("leftoverRunCgroups") == [])
    inspect_observations = (inspect_result or {}).get("observations") or []
    require(checks, "inspection_cgroup_removed", len(inspect_observations) == 1 and inspect_observations[0].get("removed") is True)

    details = {
        "receipt_paths": {"run": str(args.run), "inspect": str(args.inspect), "prior_r4_inspect": str(args.r4_inspect), "source_lock": str(args.source_lock)},
        "receipt_sha256": {"run": file_sha(args.run), "inspect": file_sha(args.inspect), "prior_r4_inspect": file_sha(args.r4_inspect), "source_lock": file_sha(args.source_lock)},
        "outer_invocations": {"run": run_outer.get("InvocationId"), "inspect": inspect_outer.get("InvocationId")},
        "r6_result_sha256": run_result.get("resultSha256"),
        "prior_r4_result_sha256": EXPECTED_OLD_R4_RESULT,
        "r6_scope": run_result.get("scope"),
        "resource_readback": {
            "cpu.max": observation.get("cpu.max"),
            "memory.max": observation.get("memory.max"),
            "memory.peak": observation.get("memory.peak"),
            "memory.swap.max": observation.get("memory.swap.max"),
            "pids.max": observation.get("pids.max"),
            "removed": observation.get("removed"),
            "cgroup.events": observation.get("cgroup.events"),
        },
        "source_provenance": {"source": provenance.get("source"), "sourceSha256": provenance.get("sourceSha256"), "lockedSha256": locked_source, "biopythonVersion": provenance.get("biopythonVersion")},
        "inspection_state": {"restoration": restoration, "unit": unit, "productionServices": services, "profileLabels": inspect_payload.get("profileLabels"), "canonicalProfileExists": inspect_payload.get("canonicalProfileExists"), "misnamedProfileExists": inspect_payload.get("misnamedProfileExists"), "cgroupExists": inspect_payload.get("cgroupExists")},
    }
    result = {"status": "PASS" if all(checks.values()) else "FAIL", "check_count": len(checks), "passed": sum(checks.values()), "failed": sum(not v for v in checks.values()), "checks": checks, "details": details}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2, sort_keys=True))
    return 0 if result["status"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
