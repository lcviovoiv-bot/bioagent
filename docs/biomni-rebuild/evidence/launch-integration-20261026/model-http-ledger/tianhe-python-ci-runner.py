#!/usr/bin/env python3
"""Run the bounded, no-install Python subset of project CI on Tianhe."""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import platform
import re
import subprocess
import sys
import time
from pathlib import Path

BASE_PATTERNS = [
    "test_sandbox*.py", "test_a1_control*.py", "test_a1_sandbox_session.py",
    "test_a1_execution_limits.py", "test_a1_artifact_export.py",
    "test_a1_r_runtime_config.py", "test_v49_model_credential.py",
    "test_model_broker.py", "test_ledgered_model_broker.py", "test_model_ledger.py",
    "test_input_vault.py", "test_scientific*.py", "test_airway*.py",
    "test_*migration*.py",
]
EXTRA_UNITTESTS = ["test_official_source_projection.py", "test_official_compute_source.py",
                   "test_ci_owned_postgres.py", "test_model_broker_http_ledger.py",
                   "test_model_request_journal.py", "test_biomni_isolation_check.py"]
MAX_LOG_BYTES = 512 * 1024


def counts(output: str) -> dict[str, int]:
    n = int(re.search(r"Ran (\d+) tests?", output).group(1)) if re.search(r"Ran (\d+) tests?", output) else 0
    skipped = int(re.search(r"skipped=(\d+)", output).group(1)) if re.search(r"skipped=(\d+)", output) else 0
    failed = int(re.search(r"failures=(\d+)", output).group(1)) if re.search(r"failures=(\d+)", output) else 0
    errors = int(re.search(r"errors=(\d+)", output).group(1)) if re.search(r"errors=(\d+)", output) else 0
    return {"tests": n, "passed": max(0, n - skipped - failed - errors),
            "failed": failed, "errors": errors, "skipped": skipped}


def bounded(text: str) -> tuple[str, bool]:
    raw = text.encode("utf-8", errors="replace")
    if len(raw) <= MAX_LOG_BYTES:
        return text, False
    keep = MAX_LOG_BYTES // 2
    return (raw[:keep].decode("utf-8", errors="replace") +
            "\n... OUTPUT TRUNCATED TO 512 KiB (head and tail retained) ...\n" +
            raw[-keep:].decode("utf-8", errors="replace")), True


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-commit", required=True,
                        help="Git commit only when source archive is clean; otherwise use an explicit dirty snapshot label")
    parser.add_argument("--archive-sha256", required=True, help="SHA-256 of the exact source archive")
    parser.add_argument("--sdk-harness", required=True, type=Path,
                        help="Separate-SHA real ChatOpenAI localhost/fake-provider integration harness")
    parser.add_argument("--results", required=True, type=Path)
    parser.add_argument("--suite-timeout", type=int, default=150)
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-fA-F]{64}", args.archive_sha256):
        parser.error("--archive-sha256 must be 64 hex digits")
    # Slurm creates this job's stdout/stderr files before running the script.
    args.results.mkdir(parents=True, exist_ok=True)
    unexpected = [p.name for p in args.results.iterdir()
                  if not (p.name.startswith("slurm-") and p.suffix in {".out", ".err"})]
    if unexpected:
        parser.error(f"results directory contains prior/non-Slurm evidence: {unexpected}")
    root = Path.cwd().resolve()
    tests_dir = root / "tests"
    env = os.environ.copy()
    env.update(PYTHONDONTWRITEBYTECODE="1", OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1")
    suites: list[dict[str, object]] = []

    def run(name: str, command: list[str], timeout: int | None = None) -> None:
        started = time.monotonic()
        timed_out = False
        try:
            proc = subprocess.run(command, cwd=root, env=env, stdout=subprocess.PIPE,
                                  stderr=subprocess.STDOUT, text=True, errors="replace",
                                  timeout=timeout or args.suite_timeout)
            output, rc = proc.stdout, proc.returncode
        except subprocess.TimeoutExpired as exc:
            timed_out = True
            partial = exc.stdout or ""
            output = partial.decode("utf-8", errors="replace") if isinstance(partial, bytes) else partial
            output += f"\nTIMEOUT after {timeout or args.suite_timeout}s\n"
            rc = 124
        output, truncated = bounded(output)
        log = args.results / (name.replace("/", "__").replace("\\", "__") + ".log")
        log.write_text(f"COMMAND: {' '.join(command)}\nEXIT_CODE: {rc}\n\n{output}", encoding="utf-8")
        entry = {"name": name, "command": command, "exit_code": rc,
                 "duration_seconds": round(time.monotonic() - started, 3),
                 "timed_out": timed_out, "log_truncated": truncated, "log": str(log)}
        entry.update(counts(output))
        suites.append(entry)
        print(f"{name}: rc={rc} tests={entry['tests']} pass={entry['passed']} fail={entry['failed']} errors={entry['errors']} skip={entry['skipped']}", flush=True)

    print(f"source_commit_label={args.source_commit}", flush=True)
    print(f"source_archive_sha256={args.archive_sha256.lower()}", flush=True)
    print(f"python={sys.version.split()[0]} executable={sys.executable}", flush=True)
    print(f"platform={platform.platform()}", flush=True)
    cgfs = None
    try:
        cgfs = subprocess.run(["stat", "-fc", "%T", "/sys/fs/cgroup"],
                              capture_output=True, text=True, timeout=5).stdout.strip()
        cgroup = {"filesystem_type": cgfs or None, "cgroup_v2": cgfs == "cgroup2fs",
                  "subtree_control_present": Path("/sys/fs/cgroup/cgroup.subtree_control").is_file(),
                  "cgroup_root_writable": os.access("/sys/fs/cgroup", os.W_OK),
                  "self_cgroup": Path("/proc/self/cgroup").read_text().strip()}
        cgroup["status"] = "candidate_only" if cgroup["cgroup_v2"] and cgroup["cgroup_root_writable"] else "blocked"
    except (OSError, subprocess.SubprocessError) as exc:
        cgroup = {"status": "blocked", "error": f"{type(exc).__name__}: {exc}"}
    print("cgroup_read_only_report=" + json.dumps(cgroup, sort_keys=True), flush=True)

    selected: list[Path] = []
    for pattern in BASE_PATTERNS:
        selected.extend(p for p in sorted(tests_dir.glob(pattern)) if p not in selected)
    for path in selected:
        run(f"tests/{path.name}", [sys.executable, "-B", "-m", "unittest", "discover",
                                    "-s", "tests", "-p", path.name, "-v"])
    for filename in EXTRA_UNITTESTS:
        if (tests_dir / filename).is_file():
            run(f"tests/{filename}", [sys.executable, "-B", "-m", "unittest", "discover",
                                       "-s", "tests", "-p", filename, "-v"])
    for filename in ("figure-publication.test.py", "hpc-agent.test.py"):
        path = tests_dir / filename
        if path.is_file():
            run(f"tests/{filename}", [sys.executable, "-B", str(path)])

    if not args.sdk_harness.is_file():
        suites.append({"name": "real-sdk-ledgered-localhost-e2e", "status": "failed_missing_harness",
                       "exit_code": 2, "tests": 0, "passed": 0, "failed": 1, "errors": 0, "skipped": 0})
        print("real-sdk-ledgered-localhost-e2e: harness file missing", flush=True)
    else:
        run("real-sdk-ledgered-localhost-e2e", [sys.executable, "-B", str(args.sdk_harness),
                                                 "--source-archive-sha256", args.archive_sha256,
                                                 "--results", str(args.results)], timeout=180)

    rpc = root / "services" / "biomni-worker" / "test_rpc.py"
    if rpc.is_file():
        run("services/biomni-worker/test_rpc.py", [sys.executable, "-B", "-S", str(rpc)])

    # CI wrapper requires preinstalled Node dependencies. Never install them here.
    admin = root / "scripts" / "check-admin-console-isolation.py"
    if admin.is_file() and (root / "node_modules" / "tsx" / "dist" / "cli.mjs").is_file():
        run("scripts/check-admin-console-isolation.py", [sys.executable, "-B", str(admin)], timeout=210)
    elif admin.is_file():
        suites.append({"name": "scripts/check-admin-console-isolation.py", "status": "not_run_missing_node_modules",
                       "exit_code": None, "tests": 0, "passed": 0, "failed": 0, "errors": 0, "skipped": 0})
        print("check-admin-console-isolation.py: not run (node_modules/tsx unavailable; no install performed)", flush=True)

    totals = {key: sum(int(s.get(key, 0) or 0) for s in suites)
              for key in ("tests", "passed", "failed", "errors", "skipped")}
    summary = {"source_commit_label": args.source_commit,
               "source_archive_sha256": args.archive_sha256.lower(),
               "sdk_harness_sha256": __import__("hashlib").sha256(args.sdk_harness.read_bytes()).hexdigest()
                   if args.sdk_harness.is_file() else None,
               "started_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
               "python": sys.version, "platform": platform.platform(),
               "cgroup_read_only_report": cgroup,
               "package_install_performed": False, "provider_calls_performed": False,
               "timeouts_seconds": args.suite_timeout, "per_log_limit_bytes": MAX_LOG_BYTES,
               "totals": totals, "suites": suites}
    out = args.results / "python-ci-summary.json"
    out.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(f"summary={out}", flush=True)
    print("totals=" + json.dumps(totals, sort_keys=True), flush=True)
    return 0 if all(s.get("exit_code") in (0, None) and s.get("status") != "failed" for s in suites) else 1


if __name__ == "__main__":
    raise SystemExit(main())
