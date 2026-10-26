"""Provider-free, approval-required systemd check; never install or run remotely by default."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import sys

COMMIT = "c0465ef975e123a86ba91d752c3b85b80940b5e5"
NAME = "biogenius-isolation-check-c0465ef9"
BASE = Path("/opt") / NAME
STATE = Path("/var/lib") / NAME
CGROUP = Path("/sys/fs/cgroup/system.slice") / (NAME + ".service")


def verify_manifest(base: Path, expected: str) -> None:
    if not re.fullmatch(r"[a-f0-9]{64}", expected):
        raise ValueError("approved_manifest_hash_required")
    raw = (base / "source-manifest.json").read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError("source_manifest_changed")
    manifest = json.loads(raw)
    if manifest.get("commit") != COMMIT or not isinstance(manifest.get("files"), dict):
        raise ValueError("source_commit_mismatch")
    actual = {"bootstrap.py", "probe.py"} | {
        path.relative_to(base).as_posix() for path in (base / "code").rglob("*") if path.is_file()
    }
    if set(manifest["files"]) != actual:
        raise ValueError("source_file_set_changed")
    for relative, digest in manifest["files"].items():
        path = base / relative
        if (not isinstance(relative, str) or Path(relative).is_absolute()
                or any(part in {".", ".."} for part in Path(relative).parts)
                or path.is_symlink() or path.resolve() != path.absolute()
                or not path.is_file() or not re.fullmatch(r"[a-f0-9]{64}", digest)):
            raise ValueError("source_manifest_path_invalid")
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError("source_file_changed")


def refuse_prior_result(state: Path) -> None:
    result = state / "result.json"
    if result.exists() or result.is_symlink():
        raise ValueError("prior_check_evidence_requires_review")


def main() -> None:
    if os.name != "posix" or os.uname().machine != "x86_64" or os.geteuid() == 0:
        raise ValueError("dedicated_nonroot_x86_service_required")
    expected_host = os.environ.get("BIOMNI_CHECK_MACHINE_ID", "")
    if not re.fullmatch(r"[a-f0-9]{32}", expected_host):
        raise ValueError("approved_host_identity_required")
    if Path("/etc/machine-id").read_text().strip() != expected_host:
        raise ValueError("target_host_mismatch")
    verify_manifest(BASE, os.environ.get("BIOMNI_CHECK_MANIFEST_SHA256", ""))
    for path in [BASE, *BASE.rglob("*")]:
        info = path.lstat()
        if path.is_symlink() or info.st_uid != 0 or info.st_mode & 0o022:
            raise ValueError("check_bundle_must_be_root_owned_readonly")
    expected_helper = os.environ.get("BIOMNI_CHECK_BWRAP_SHA256", "")
    helper = BASE / "bin/bwrap"
    if (not re.fullmatch(r"[a-f0-9]{64}", expected_helper)
            or helper.stat().st_mode & 0o7777 != 0o750
            or helper.stat().st_gid != os.getegid()
            or hashlib.sha256(helper.read_bytes()).hexdigest() != expected_helper):
        raise ValueError("approved_private_helper_required")
    membership = next(line.split(":", 2)[2] for line in Path("/proc/self/cgroup").read_text().splitlines() if line.startswith("0::"))
    if membership != "/system.slice/" + NAME + ".service/supervisor":
        raise ValueError("dedicated_supervisor_leaf_required")
    for path in (STATE, CGROUP):
        info = path.lstat()
        if path.is_symlink() or not path.is_dir() or info.st_uid != os.geteuid() or info.st_mode & 0o022:
            raise ValueError("private_state_or_delegation_unavailable")
    refuse_prior_result(STATE)
    if (CGROUP / "cgroup.procs").read_text().strip():
        raise ValueError("delegated_root_has_internal_processes")
    if not {"cpu", "memory", "pids"} <= set((CGROUP / "cgroup.controllers").read_text().split()):
        raise ValueError("delegated_controllers_unavailable")
    (CGROUP / "cgroup.subtree_control").write_text("+cpu +memory +pids")
    if not (CGROUP / "cgroup.kill").exists():
        raise ValueError("cgroup_kill_unavailable")
    os.execv(sys.executable, [sys.executable, "-I", "-B", str(BASE / "probe.py")])


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Never log environment values, paths from errors, or host identity.
        allowed = {"approved_manifest_hash_required", "source_manifest_changed", "source_commit_mismatch",
                   "source_manifest_path_invalid", "source_file_changed", "source_file_set_changed",
                   "dedicated_nonroot_x86_service_required", "approved_host_identity_required", "target_host_mismatch",
                   "dedicated_supervisor_leaf_required", "private_state_or_delegation_unavailable",
                   "delegated_root_has_internal_processes", "delegated_controllers_unavailable", "cgroup_kill_unavailable"}
        allowed |= {"check_bundle_must_be_root_owned_readonly", "approved_private_helper_required", "prior_check_evidence_requires_review"}
        print(str(error) if isinstance(error, ValueError) and str(error) in allowed else "isolation_bootstrap_failed", flush=True)
        raise SystemExit(2)
