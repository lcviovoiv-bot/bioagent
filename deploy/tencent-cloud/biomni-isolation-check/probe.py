"""One harmless fixed-tool invocation using the existing production backend.

No R, model, broker, API key, HTTP server or socket probe is used. Successful
completion proves this fixed backend starts with its resource readbacks and
cleans its cgroup; it does not replace the complete production security matrix.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import sys

BASE = Path("/opt/biogenius-isolation-check-c0465ef9")
STATE = Path("/var/lib/biogenius-isolation-check-c0465ef9")
CGROUP = Path("/sys/fs/cgroup/system.slice/biogenius-isolation-check-c0465ef9.service")


def main() -> int:
    code = BASE / "code"
    sys.path.insert(0, str(code / "services/biomni-worker"))
    from a1_executor import verify_source_lock
    import sandbox_backend as backend

    runtime_value = os.environ.get("BIOMNI_CHECK_RUNTIME_ROOT", "")
    if not runtime_value or not Path(runtime_value).is_absolute():
        raise ValueError("verified_private_python_runtime_required")
    runtime = Path(runtime_value)
    verify_source_lock(code / "upstream/biomni")
    config = backend.SandboxConfig(CGROUP, code / "upstream/biomni", runtime / "bin/python", runtime,
                                   max_pids=16, timeout_seconds=10, output_limit=65536,
                                   bwrap_executable=BASE / "bin/bwrap")
    if list(CGROUP.glob("run-*")):
        raise ValueError("unexpected_existing_run_cgroups")
    report = {"schema": 1, "commit": "c0465ef975e123a86ba91d752c3b85b80940b5e5",
              "scope": "fixed_tool_resource_startup_and_cleanup_only",
              "providerCalled": False, "RCalled": False, "networkCalls": 0,
              "uid": os.geteuid(), "observations": []}
    remove = backend._remove_empty_cgroup

    def observe_remove(path):
        snapshot = {"name": path.name}
        try:
            for name in ("cpu.max", "cpu.stat", "memory.max", "memory.swap.max", "memory.peak", "memory.events", "pids.max", "cgroup.events"):
                if (path / name).exists():
                    snapshot[name] = (path / name).read_text().strip()
        finally:
            remove(path)
        snapshot["removed"] = not path.exists()
        report["observations"].append(snapshot)

    backend._remove_empty_cgroup = observe_remove
    try:
        report["preflight"] = backend.preflight(config)
        result = backend.execute_reviewed("find_restriction_sites",
            {"dna_sequence": "GAATTC", "enzymes": ["EcoRI"], "is_circular": False},
            {"cpuSeconds": 6, "memoryMb": 192, "maxToolCalls": 1}, config, "provider-free-isolation-check")
        text = result["text"]
        observed = json.loads(text)
        if observed["tool"] != "find_restriction_sites" or observed["result"]["restriction_sites"]["EcoRI"]["sites"] != [2]:
            raise ValueError("fixed_tool_result_mismatch")
        report["resultSha256"] = hashlib.sha256(text.encode()).hexdigest()
        report["status"] = "passed"
    except Exception as error:
        code_value = getattr(error, "code", None)
        report.update(status="blocked", errorCode=code_value if isinstance(code_value, str) else "isolation_probe_failed")
    finally:
        backend._remove_empty_cgroup = remove
        report["leftoverRunCgroups"] = [path.name for path in CGROUP.glob("run-*")]
        if report["leftoverRunCgroups"]:
            report["status"] = "blocked"
        if report.get("status") == "passed" and not report["observations"]:
            report.update(status="blocked", errorCode="cleanup_witness_unavailable")
        output = STATE / "result.json"
        with output.open("x", encoding="utf8") as stream:
            json.dump(report, stream, indent=2)
            stream.write("\n")
        os.chmod(output, 0o600)
    print(json.dumps({"status": report["status"], "scope": report["scope"]}), flush=True)
    return 0 if report["status"] == "passed" else 2


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception:
        print("isolation_probe_startup_failed", flush=True)
        raise SystemExit(2)
