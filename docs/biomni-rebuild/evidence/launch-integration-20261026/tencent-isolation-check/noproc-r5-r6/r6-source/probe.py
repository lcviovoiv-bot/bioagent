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



class NoProcMountCommandPatch:
    """Change only the single fixed backend --proc /proc argument pair."""
    def __init__(self, backend):
        self.backend=backend
        self.original=backend._mount_command
        self.call_count=0
        self.argv_contract=False
        self.second_return_identity=False
        self.restored=False

    def _call(self,*args,**kwargs):
        self.call_count+=1
        if self.call_count!=1: raise ValueError("mount_command_call_count_not_one")
        result=self.original(*args,**kwargs)
        if not isinstance(result,tuple) or len(result)!=2: raise ValueError("mount_command_return_contract_changed")
        argv,second=result
        if not isinstance(argv,list) or not all(isinstance(token,str) for token in argv):
            raise ValueError("mount_command_argv_contract_changed")
        matches=[i for i in range(len(argv)-1) if argv[i]=="--proc" and argv[i+1]=="/proc"]
        if len(matches)!=1 or argv.count("--proc")!=1:
            raise ValueError("unique_proc_mount_pair_required")
        i=matches[0]
        changed=list(argv); changed[i]="--dir"
        if changed[:i]!=argv[:i] or changed[i+1:]!=argv[i+1:] or sum(a!=b for a,b in zip(argv,changed))!=1:
            raise ValueError("mount_command_unexpected_argv_delta")
        self.argv_contract=changed[i]=="--dir" and changed[i+1]=="/proc"
        returned=(changed,second)
        self.second_return_identity=returned[1] is second
        return returned

    def __enter__(self):
        self.backend._mount_command=self._call
        return self

    def __exit__(self,exc_type,exc,tb):
        self.restore()
        return False

    def restore(self):
        self.backend._mount_command=self.original
        self.restored=self.backend._mount_command is self.original

    def verify(self):
        if self.call_count!=1 or not self.argv_contract or not self.second_return_identity or not self.restored:
            raise ValueError("mount_command_delta_contract_failed")

    def snapshot(self):
        return {"scope":"single_fixed_backend_mount_argv_token_only","callCount":self.call_count,
                "uniqueProcPair":self.argv_contract,"changedToken":"--proc to --dir" if self.argv_contract else None,
                "procTargetUnchanged":self.argv_contract,"allOtherArgvUnchanged":self.argv_contract,
                "secondReturnIdentityPreserved":self.second_return_identity,"backendFunctionRestored":self.restored}


def bounded_proc_mountinfo(raw:bytes,max_entries:int=32,max_bytes:int=8192):
    selected=[]; encoded=0; truncated=False
    for line in raw.splitlines():
        fields=line.split()
        if len(fields)<=4 or not (fields[4]==b"/proc" or fields[4].startswith(b"/proc/")): continue
        item=line+b"\\n"
        if len(selected)>=max_entries or encoded+len(item)>max_bytes:
            truncated=True; break
        selected.append(item.decode("utf-8",errors="replace").rstrip("\\n"))
        encoded+=len(item)
    return {"scope":"read_only_current_namespace_proc_mount_points","mounts":selected,
            "entryLimit":max_entries,"byteLimit":max_bytes,"truncated":truncated}


def read_proc_mountinfo():
    try:
        with Path("/proc/self/mountinfo").open("rb") as stream: raw=stream.read(65537)
    except OSError:
        return {"scope":"read_only_current_namespace_proc_mount_points","mounts":[],
                "entryLimit":32,"byteLimit":8192,"truncated":False,"readError":True}
    report=bounded_proc_mountinfo(raw[:65536])
    report["sourceReadLimitBytes"]=65536
    report["sourceTruncated"]=len(raw)>65536
    return report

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
              "scope": "fixed_tool_no_proc_mount_argv_diagnostic",
              "providerCalled": False, "RCalled": False, "networkCalls": 0,
              "uid": os.geteuid(), "observations": [],
              "procMountInfo": read_proc_mountinfo()}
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
    mount_patch = NoProcMountCommandPatch(backend)
    try:
        report["preflight"] = backend.preflight(config)
        with mount_patch:
            result = backend.execute_reviewed("find_restriction_sites",
                {"dna_sequence": "GAATTC", "enzymes": ["EcoRI"], "is_circular": False},
                {"cpuSeconds": 6, "memoryMb": 192, "maxToolCalls": 1}, config, "provider-free-isolation-check")
        mount_patch.verify()
        if result.get("status") != "completed" or result.get("completed") is not True:
            raise ValueError("fixed_tool_backend_completion_mismatch")
        text = result["text"]
        observed = json.loads(text)
        if observed["tool"] != "find_restriction_sites" or observed["result"]["restriction_sites"]["EcoRI"]["sites"] != [2]:
            raise ValueError("fixed_tool_result_mismatch")
        provenance = observed.get("provenance")
        expected_source = json.loads((code / "services/biomni-worker/SOURCE.lock.json").read_bytes())["files"]["biomni/tool/molecular_biology.py"]
        if (not isinstance(provenance, dict)
                or provenance.get("execution") != "reviewed-upstream-function-child"
                or provenance.get("biopythonVersion") != "1.88"
                or provenance.get("sourceSha256") != expected_source):
            raise ValueError("fixed_tool_provenance_mismatch")
        report["backendStatus"] = result["status"]
        report["toolResult"] = observed
        report["resultSha256"] = hashlib.sha256(text.encode()).hexdigest()
        report["status"] = "passed"
    except Exception as error:
        code_value = getattr(error, "code", None)
        report.update(status="blocked", errorCode=code_value if isinstance(code_value, str) else "isolation_probe_failed")
    finally:
        mount_patch.restore()
        report["mountCommandDelta"] = mount_patch.snapshot()
        witness.restore()
        report["startupDiagnostics"] = witness.snapshot()
        backend._remove_empty_cgroup = remove
        report["leftoverRunCgroups"] = [path.name for path in CGROUP.glob("run-*")]
        if report["leftoverRunCgroups"]:
            report["status"] = "blocked"
        if report.get("status") == "passed":
            readback_ok = (len(report["observations"]) == 1
                           and report["observations"][0].get("removed") is True
                           and "populated 0" in report["observations"][0].get("cgroup.events", "")
                           and "frozen 0" in report["observations"][0].get("cgroup.events", ""))
            child_ok = report["startupDiagnostics"].get("processReturnCode") == 0
            if not readback_ok or not child_ok or report["leftoverRunCgroups"]:
                report.update(status="blocked", errorCode="cleanup_or_child_readback_unverified")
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
