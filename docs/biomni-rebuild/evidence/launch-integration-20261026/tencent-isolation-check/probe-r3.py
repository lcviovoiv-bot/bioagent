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


class FixedChildStderrWitness:
    """Observe the existing drain; never replace spawn, limits or cleanup.

    This is enabled only by this one-shot, fixed-input diagnostic probe. It
    captures no stdout, provider traffic, user input, environment or argv.
    """

    def __init__(self, backend, key):
        self.backend = backend
        self.key = key
        self.original = backend._drain
        self.process = None
        self.retained = b""
        self.backend_retained_bytes = 0
        self.observed = False
        self.finished = False

    def drain(self, stream, limit, chunks, overflow):
        with self.backend._LOCK:
            lease = self.backend._LEASES.get(self.key)
            process = lease.process if lease is not None else None
        is_stderr = process is not None and stream is process.stderr
        if is_stderr:
            self.process = process
            self.observed = True
        try:
            # Same stream, limit, chunk list and overflow event as production.
            self.original(stream, limit, chunks, overflow)
            if is_stderr:
                self.finished = True
        finally:
            if is_stderr:
                data = b"".join(chunks)
                self.backend_retained_bytes = len(data)
                self.retained = data[:4096]

    def install(self):
        self.backend._drain = self.drain

    def restore(self):
        self.backend._drain = self.original

    def snapshot(self):
        return {
            "scope": "fixed_credential_free_child_startup_stderr_only",
            "stderrObserved": self.observed,
            "stderrDrainFinished": self.finished,
            "processReturnCode": self.process.returncode if self.process is not None else None,
            "backendRetainedStderrBytes": self.backend_retained_bytes,
            "diagnosticBytes": len(self.retained),
            "diagnosticTruncated": self.backend_retained_bytes > len(self.retained),
            "diagnosticSha256": hashlib.sha256(self.retained).hexdigest(),
            "stderrUtf8": self.retained.decode("utf-8", errors="replace"),
            "stdoutCaptured": False,
        }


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
    witness = FixedChildStderrWitness(backend, "provider-free-isolation-check")
    witness.install()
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
        witness.restore()
        report["startupDiagnostics"] = witness.snapshot()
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
