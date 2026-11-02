"""Disposable offline fixture, not an A1 backend or RPC integration.

Only three hard-coded scripts run inside one locally cached Alpine image. The
operator provides a fresh private SQLite file and trusted Docker context. No
user request, provider key, broker capability, host mount or network is used.
"""
from __future__ import annotations
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import subprocess
import threading
import time
from typing import Any

import a1_docker_policy as policy
import a1_docker_cleanup as cleanup

IMAGE = "alpine@sha256:28bd5fe8b56d1bd048e5babf5b10710ebe0bae67db86916198a6eec434943f8b"
IMAGE_ID = "sha256:28bd5fe8b56d1bd048e5babf5b10710ebe0bae67db86916198a6eec434943f8b"
SCRIPTS = {
    "success": "printf 'bioagent-probe-success\\n'",
    "wait": "sleep 30",
    "scratch_exhaustion": "dd if=/dev/zero of=/tmp/fill bs=1048576 count=4 2>/dev/null",
}
_ID = re.compile(r"[a-f0-9]{64}\Z")

class ProbeError(Exception):
    pass

class ProbeJournal:
    """Private local journal: a claim is persisted before any Docker call.

    An interrupted/ambiguous record is never automatically dispatched again.
    It is not the existing RPC/idempotency/ledger state machine.
    """
    def __init__(self, path: Path):
        self.path = path
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("CREATE TABLE IF NOT EXISTS runs (run_key TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL UNIQUE, container_id TEXT, state TEXT NOT NULL)")

    def claim(self, run_key: str, owner: str, name: str) -> None:
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("INSERT INTO runs VALUES (?, ?, ?, NULL, 'create_pending')", (run_key, owner, name))

    def record(self, run_key: str, state: str, container_id: str | None = None) -> None:
        with closing(sqlite3.connect(self.path)) as db, db:
            changed = db.execute("UPDATE runs SET state=?, container_id=COALESCE(?, container_id) WHERE run_key=?", (state, container_id, run_key)).rowcount
            if changed != 1: raise ProbeError("journal_missing_run")

    def get(self, run_key: str) -> tuple[Any, ...]:
        with closing(sqlite3.connect(self.path)) as db, db:
            row = db.execute("SELECT owner,name,container_id,state FROM runs WHERE run_key=?", (run_key,)).fetchone()
        if not row: raise ProbeError("journal_missing_run")
        return row

class OfflineProbe:
    def __init__(self, *, journal: ProbeJournal, docker_executable: str, docker_config: str, daemon_host: str):
        if not os.path.isabs(docker_executable) or not os.path.isabs(docker_config): raise ProbeError("invalid_operator_config")
        self.journal = journal
        self.exe = docker_executable
        self.config = docker_config
        self.host = daemon_host
        self.base = [self.exe, "--config", self.config, "--host", self.host]

    def _call(self, args: list[str], timeout: float = 10) -> str:
        try:
            p = subprocess.run(self.base + args, shell=False, capture_output=True, text=True, timeout=timeout, check=False, env={})
        except (OSError, subprocess.SubprocessError):
            raise ProbeError("docker_unavailable") from None
        if p.returncode != 0: raise ProbeError("docker_command_failed")
        return p.stdout.strip()

    def _inspect(self, kind: str, identity: str, timeout: float = 10) -> dict:
        try:
            parsed = json.loads(self._call(["inspect", "--type", kind, identity], timeout=timeout))
            if not isinstance(parsed, list) or len(parsed) != 1 or not isinstance(parsed[0], dict): raise ValueError()
            return parsed[0]
        except (ValueError, TypeError):
            raise ProbeError("docker_inspect_invalid") from None

    def _verify_image(self) -> None:
        image = self._inspect("image", IMAGE)
        config = image.get("Config") or {}
        # This specific locally cached test image is trusted by exact ID and
        # has no declared volumes or environment other than PATH.
        if image.get("Id") != IMAGE_ID or config.get("Volumes") or any(not e.startswith("PATH=") for e in config.get("Env") or []):
            raise ProbeError("probe_image_not_approved")

    def _verify_container(self, info: dict, *, cid: str, owner: str, memory: int, pids: int, script: str) -> None:
        cfg, host = info.get("Config") or {}, info.get("HostConfig") or {}
        labels = cfg.get("Labels") or {}
        if (info.get("Id") != cid or info.get("Image") != IMAGE_ID or labels.get(cleanup.OWNER_LABEL) != owner
                or cfg.get("User") != "65534:65534" or cfg.get("Entrypoint") != ["/bin/sh"] or cfg.get("Cmd") != ["-c", script]
                or any(not e.startswith("PATH=") for e in cfg.get("Env") or [])
                or host.get("NetworkMode") != "none" or host.get("ReadonlyRootfs") is not True
                or host.get("Privileged") is not False or host.get("Binds") or host.get("Devices")
                or "ALL" not in (host.get("CapDrop") or []) or "no-new-privileges" not in (host.get("SecurityOpt") or [])
                or host.get("Memory") != memory or host.get("MemorySwap") != memory
                or host.get("NanoCpus") != 250_000_000 or host.get("PidsLimit") != pids
                or set((host.get("Tmpfs") or {}).keys()) != {"/tmp"}
                or any(m.get("Destination") != "/tmp" for m in info.get("Mounts") or [])):
            raise ProbeError("probe_container_config_mismatch")

    def reconcile_remove(self, run_key: str) -> dict[str, str]:
        """Conservatively reconcile one durable identity; never retry work.

        A successful removal is not evidence of A1 completion or cleanup.
        Daemon errors, absent containers and ambiguous/mismatched identity all
        retain unknown. Only an exact name plus exact stored owner may be removed.
        """
        owner, name, stored_id, _state = self.journal.get(run_key)
        self.journal.record(run_key, "unknown")
        if (not isinstance(owner, str) or not _ID.fullmatch(owner)
                or not isinstance(name, str) or not re.fullmatch(r"bioagent-a1-[a-f0-9]{32}", name)
                or (stored_id is not None and (not isinstance(stored_id, str) or not _ID.fullmatch(stored_id)))):
            return {"outcome": "unknown", "docker_container_removed": "unknown"}
        try:
            info = self._inspect("container", name)
            cid = info.get("Id")
            labels = (info.get("Config") or {}).get("Labels") or {}
            if (not isinstance(cid, str) or not _ID.fullmatch(cid) or (stored_id and stored_id != cid)
                    or info.get("Name") != "/" + name or labels.get(cleanup.OWNER_LABEL) != owner):
                return {"outcome": "unknown", "docker_container_removed": "unknown"}
            self.journal.record(run_key, "unknown", cid)
            result = cleanup.remove_owned_container(container_id=cid, owner=owner, docker_executable=self.exe,
                docker_config=self.config, daemon_host=self.host)
            return {"outcome": "unknown", "docker_container_removed": result.docker_removal}
        except (ProbeError, OSError, ValueError, TypeError):
            return {"outcome": "unknown", "docker_container_removed": "unknown"}

    def run(self, *, run_key: str, case: str, timeout_seconds: float,
            cancel: threading.Event | None = None) -> dict[str, Any]:
        if not re.fullmatch(r"[a-z0-9-]{1,80}", run_key) or case not in SCRIPTS or not 0.1 <= timeout_seconds <= 10:
            raise ProbeError("invalid_probe_request")
        envelope = policy.ResourceEnvelope(total_memory_mib=160, controller_memory_mib=32, payload_memory_mib=128,
            total_cpu_millis=500, controller_cpu_millis=250, payload_cpu_millis=250,
            cumulative_cpu_millis=1000, pids=32, scratch_mib=1, wall_seconds=10)
        argv = policy.payload_create_argv(run_key, IMAGE, envelope)
        argv[argv.index("--entrypoint") + 1] = "/bin/sh"
        argv.extend(["-c", SCRIPTS[case]])
        name = argv[argv.index("--name") + 1]
        owner = secrets.token_hex(32)
        argv[2:2] = ["--label", f"{cleanup.OWNER_LABEL}={owner}"]
        # The policy returns docker/create as the first two tokens.
        self.journal.claim(run_key, owner, name)
        cid: str | None = None
        outcome = "unknown"
        removed_confirmed = False
        deadline: float | None = None
        try:
            self._verify_image()
            cid = self._call(argv[1:])
            if not _ID.fullmatch(cid): raise ProbeError("docker_create_invalid_id")
            self.journal.record(run_key, "created", cid)
            self._verify_container(self._inspect("container", cid), cid=cid, owner=owner,
                                   memory=envelope.payload_memory_mib * 1024 * 1024, pids=envelope.pids, script=SCRIPTS[case])
            self.journal.record(run_key, "start_pending")
            if self._call(["start", cid]) != cid: raise ProbeError("docker_start_invalid_id")
            self.journal.record(run_key, "running")
            deadline = time.monotonic() + timeout_seconds
            while True:
                if cancel is not None and cancel.is_set(): outcome = "cancel_requested"; break
                remaining = deadline - time.monotonic()
                if remaining <= 0: outcome = "deadline_reached"; break
                state = self._inspect("container", cid, timeout=min(10, remaining)).get("State") or {}
                # A late response cannot prove the container completed before
                # the deadline; never label it a timely successful execution.
                if time.monotonic() >= deadline: outcome = "deadline_reached"; break
                if state.get("Running") is False:
                    code = state.get("ExitCode")
                    if not isinstance(code, int): raise ProbeError("invalid_exit_code")
                    outcome = "completed" if code == 0 else "failed"
                    break
                time.sleep(min(0.1, max(0, deadline - time.monotonic())))
        except ProbeError:
            # Deadline reached means the controller initiated termination at or
            # after the limit; it does not prove exactly when payload exited.
            outcome = "deadline_reached" if deadline is not None and time.monotonic() >= deadline else "unknown"
        finally:
            # A create timeout may have created a container without returning its
            # ID. Preserve the journal; never guess or target containers by prefix.
            if cid and _ID.fullmatch(cid):
                removed = cleanup.remove_owned_container(container_id=cid, owner=owner, docker_executable=self.exe,
                    docker_config=self.config, daemon_host=self.host)
                removed_confirmed = removed.docker_removal == "confirmed"
            if not removed_confirmed: outcome = "unknown"
            self.journal.record(run_key, outcome, cid)
        return {"outcome": outcome, "docker_container_removed": removed_confirmed, "a1_cleanup_proof": "unknown"}
