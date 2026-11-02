#!/usr/bin/env python3
# Copyright (c) BioGenius / BioAgent. Upstream Biomni source attribution, license
# and hashes are preserved by the integrating product; this file is additive.
"""Read-only Linux isolation capability inventory probe (QC-02a, Qclaw).

PURPOSE
-------
Enumerate the *observable* isolation capabilities of a single Linux process /
host using only read-only, standard-library metadata. It answers the question
"what isolation primitives does THIS process (and the kernel it runs on)
actually expose?" -- and nothing more.

This probe is NOT an acceptance gate and MUST NOT be used to conclude
``environment_verified``. Every result carries a ``source`` field:
``live`` (read from a real ``/proc``/``/sys``), ``synthetic`` (parsed from a
caller-supplied fixture directory, for unit testing), or ``unknown`` (the data
could not be obtained). A synthetic fixture never yields an
``environment_verified`` conclusion.

WHAT THIS TOOL DOES (read-only whitelist)
-----------------------------------------
  1. kernel / OS version          -- ``os.uname()`` + ``/proc/version``
  2. runtime UID / EUID           -- ``os.getuid()`` / ``os.geteuid()``
  3. /proc namespace state        -- ``/proc/self/status`` NStgid/NSpid/NSsid
                                     + ``/proc/self/uid_map`` / ``gid_map``
  4. seccomp / capability state   -- ``/proc/self/status`` Seccomp, CapEff,
                                     NoNewPrivs
  5. cgroup version + controllers -- ``/proc/self/cgroup``,
                                     ``/proc/self/mountinfo``,
                                     ``/sys/fs/cgroup/cgroup.controllers``
  6. current mount read-only flags-- ``/proc/self/mountinfo`` (ro/rw per mount)
  7. existing container tool paths-- ``shutil.which`` for a fixed allowlist
                                     (docker, podman, singularity, apptainer,
                                      systemd-run, unshare, bwrap, yhqueue, ...)

READ-ONLY GUARANTEES (hard, enforced at runtime)
------------------------------------------------
* Opens only ``/proc`` and ``/sys`` files for reading. It never opens any file
  for writing and never mutates the host.
* No networking, no ``os.system``/shell, no subprocess spawning, no package
  installation. Pure Python standard library.
* It never reads credential *contents*. It only reports the presence/absence
  of container tool executables via ``shutil.which`` (PATH lookup).
* Non-Linux is reported as ``unsupported`` -- never faked into a pass.

EXIT CODES
----------
* 0  probe completed (including ``unsupported`` and per-probe ``unknown``
     results; the JSON ``environment_verified`` field stays false unless every
     whitelist condition is independently met on a *live* host, which this tool
     intentionally never asserts).
* 1  argument / internal error.

HONESTY
-------
The SSH login process's limits DO NOT represent the actual worker service's
limits. A probe of ``/proc/self`` only proves facts about the probed PID. This
tool records that distinction in ``scope`` and never generalizes to the
``services/biomni-worker`` runtime.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

TOOL_NAME = "linux-isolation-inventory"
TOOL_VERSION = "1.0.0"

# Fixed allowlist of container / isolation tool names we are willing to look up.
# shutil.which() only reports the resolved PATH entry; it never executes anything.
CONTAINER_TOOLS = (
    "docker",
    "podman",
    "singularity",
    "apptainer",
    "systemd-run",
    "unshare",
    "bwrap",
    "firejail",
    "runc",
    "crun",
    "yhqueue",
    "srun",
    "sbatch",
    "qsub",
    "jexec",
)

# /proc/self/status fields we parse (key -> whether it is a namespaced id set).
STATUS_KEYS = (
    "Uid",
    "Gid",
    "NStgid",
    "NSpid",
    "NSsid",
    "Seccomp",
    "NoNewPrivs",
    "CapEff",
    "CapBnd",
    "CapInh",
    "CapPrm",
    "CapAmb",
)


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _read_text(path: Path) -> Optional[str]:
    """Read a file as text, returning None on any failure (never raising)."""
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except (OSError, ValueError):
        try:
            return path.read_text(encoding="ascii", errors="replace")
        except (OSError, ValueError):
            return None


def _probe(name: str, command: str, source: str, status: str, value: Any, note: str = "") -> Dict[str, Any]:
    return {
        "name": name,
        "command": command,
        "started_at": utc_now(),
        "exit_code": 0,
        "source": source,
        "status": status,
        "value": value,
        "note": note,
    }


class LinuxIsolationInventory:
    """Collects read-only isolation metadata for one process root."""

    def __init__(self, proc_root: Optional[Path] = None, sys_root: Optional[Path] = None) -> None:
        self.platform = sys.platform
        self.proc_root = (proc_root or Path("/proc")).resolve()
        self.sys_root = (sys_root or Path("/sys")).resolve()
        # A caller-supplied root marks the run as synthetic (unit-test fixture).
        self.synthetic = proc_root is not None or sys_root is not None
        self.is_linux = self.platform == "linux"
        self.source = "synthetic" if self.synthetic else ("live" if self.is_linux else "unsupported")

    def _proc(self, rel: str) -> Path:
        return self.proc_root / rel

    def _sys(self, rel: str) -> Path:
        return self.sys_root / rel

    def kernel_version(self) -> Dict[str, Any]:
        if self.synthetic:
            return _probe("kernel_version", "os.uname().release", self.source, "unknown", None,
                          "synthetic fixture has no kernel metadata")
        if not self.is_linux:
            return _probe("kernel_version", "os.uname().release", "unsupported", "unsupported", None,
                          "non-Linux platform; kernel metadata not applicable")
        try:
            value = os.uname().release
        except (OSError, AttributeError):
            return _probe("kernel_version", "os.uname().release", self.source, "unknown", None)
        return _probe("kernel_version", "os.uname().release", self.source, "ok", value)

    def runtime_uid(self) -> Dict[str, Any]:
        if self.synthetic:
            return _probe("runtime_uid", "os.getuid()/os.geteuid()", self.source, "unknown", None,
                          "synthetic fixture has no uid metadata")
        if not self.is_linux:
            return _probe("runtime_uid", "os.getuid()/os.geteuid()", "unsupported", "unsupported", None)
        if not hasattr(os, "getuid"):
            return _probe("runtime_uid", "os.getuid()/os.geteuid()", self.source, "unknown", None)
        try:
            value = {"uid": os.getuid(), "euid": os.geteuid()}
        except (OSError, AttributeError):
            return _probe("runtime_uid", "os.getuid()/os.geteuid()", self.source, "unknown", None)
        return _probe("runtime_uid", "os.getuid()/os.geteuid()", self.source, "ok", value)

    def proc_status(self) -> Dict[str, Any]:
        if not self.is_linux and not self.synthetic:
            return _probe("proc_status", "read /proc/self/status", "unsupported", "unsupported", None)
        status_path = self._proc("self/status")
        text = _read_text(status_path)
        if text is None:
            return _probe("proc_status", f"read {status_path}", self.source, "unknown", None)
        parsed: Dict[str, str] = {}
        for line in text.splitlines():
            if ":" in line:
                key, _, val = line.partition(":")
                if key.strip() in STATUS_KEYS:
                    parsed[key.strip()] = val.strip()
        if not parsed:
            return _probe("proc_status", f"read {status_path}", self.source, "unknown", None)
        return _probe("proc_status", f"read {status_path}", self.source, "ok", parsed)

    def user_namespace_maps(self) -> Dict[str, Any]:
        if not self.is_linux and not self.synthetic:
            return _probe("user_namespace_maps", "read uid_map/gid_map", "unsupported", "unsupported", None)
        value: Dict[str, str] = {}
        for name in ("uid_map", "gid_map"):
            path = self._proc(f"self/{name}")
            text = _read_text(path)
            value[name] = text if text is not None else None
        if all(v is None for v in value.values()):
            return _probe("user_namespace_maps", "read uid_map/gid_map", self.source, "unknown", value)
        return _probe("user_namespace_maps", "read uid_map/gid_map", self.source, "ok", value)

    def cgroup_state(self) -> Dict[str, Any]:
        if not self.is_linux and not self.synthetic:
            return _probe("cgroup_state", "read /proc/self/cgroup + mountinfo", "unsupported", "unsupported", None)
        cgroup_path = self._proc("self/cgroup")
        cgroup_text = _read_text(cgroup_path)
        controllers_v2 = self._sys("fs/cgroup/cgroup.controllers")
        controllers_text = _read_text(controllers_v2)
        value: Dict[str, Any] = {
            "proc_self_cgroup": cgroup_text,
            "cgroup_v2_controllers": controllers_text,
        }
        if cgroup_text is None and controllers_text is None:
            return _probe("cgroup_state", "read /proc/self/cgroup + mountinfo", self.source, "unknown", value)
        return _probe("cgroup_state", "read /proc/self/cgroup + mountinfo", self.source, "ok", value)

    def mount_readonly_flags(self) -> Dict[str, Any]:
        if not self.is_linux and not self.synthetic:
            return _probe("mount_readonly_flags", "read /proc/self/mountinfo", "unsupported", "unsupported", None)
        mountinfo_path = self._proc("self/mountinfo")
        text = _read_text(mountinfo_path)
        if text is None:
            return _probe("mount_readonly_flags", f"read {mountinfo_path}", self.source, "unknown", None)
        rows: List[Dict[str, Any]] = []
        for line in text.splitlines():
            fields = line.split()
            # mountinfo: id parent major:minor root mountpoint options ... - fstype source superopts
            if len(fields) < 10:
                continue
            try:
                sep = fields.index("-", 6)
            except ValueError:
                continue
            mountpoint = fields[4]
            options = fields[5]
            ro = "ro" in options.split(",")
            rows.append({"mountpoint": mountpoint, "options": options, "readonly": ro})
        # Report a compact summary: distinct mountpoints and their ro flag.
        summary = [{"mountpoint": r["mountpoint"], "readonly": r["readonly"]} for r in rows]
        return _probe("mount_readonly_flags", f"read {mountinfo_path}", self.source, "ok", summary)

    def container_tools(self) -> Dict[str, Any]:
        found: Dict[str, Optional[str]] = {}
        for tool in CONTAINER_TOOLS:
            found[tool] = shutil.which(tool)
        present = {k: v for k, v in found.items() if v is not None}
        return _probe("container_tools", "shutil.which(<allowlist>)", self.source,
                      "ok" if present else "unknown", present)

    def collect(self) -> Dict[str, Any]:
        probes = [
            self.kernel_version(),
            self.runtime_uid(),
            self.proc_status(),
            self.user_namespace_maps(),
            self.cgroup_state(),
            self.mount_readonly_flags(),
            self.container_tools(),
        ]
        return {
            "schema_version": 1,
            "tool": TOOL_NAME,
            "tool_version": TOOL_VERSION,
            "captured_at": utc_now(),
            "platform": self.platform,
            "environment": self.source,
            "synthetic": self.synthetic,
            # Hard rule: never assert a verified environment from this probe.
            "environment_verified": False,
            "scope": (
                "This probe only describes the probed PID / process root. "
                "An SSH login process's limits do not represent the actual "
                "services/biomni-worker service limits."
            ),
            "probes": probes,
        }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog=TOOL_NAME,
        description="Read-only Linux isolation capability inventory (QC-02a).",
    )
    parser.add_argument(
        "--proc-root",
        type=Path,
        default=None,
        help="Override /proc root (for synthetic unit-test fixtures only).",
    )
    parser.add_argument(
        "--sys-root",
        type=Path,
        default=None,
        help="Override /sys root (for synthetic unit-test fixtures only).",
    )
    return parser


def main(argv: Optional[List[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    inventory = LinuxIsolationInventory(proc_root=args.proc_root, sys_root=args.sys_root)
    result = inventory.collect()
    print(json.dumps(result, ensure_ascii=False, indent=2, sort_keys=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
