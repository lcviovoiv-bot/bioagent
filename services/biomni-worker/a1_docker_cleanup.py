"""Experimental Docker-only cleanup; not an A1 cleanup proof or settlement.

The caller must obtain the full container ID and owner token from a trusted,
controller-owned record, and must trust the executable, config and daemon.
This module is not wired to RPC and does not discover or create containers.
"""
from __future__ import annotations

from dataclasses import dataclass
import json
import os
import re
import subprocess
from typing import Literal


OWNER_LABEL = "org.bioagent.a1.owner"
_HEX_ID = re.compile(r"[0-9a-f]{64}\Z")


@dataclass(frozen=True)
class CleanupResult:
    # A successful Docker rm is evidence only of daemon-confirmed removal.
    docker_removal: Literal["confirmed", "unknown"]
    a1_cleanup_proof: Literal["unknown"] = "unknown"


def remove_owned_container(*, container_id: str, owner: str, docker_executable: str,
                           docker_config: str, daemon_host: str,
                           timeout_seconds: float = 10) -> CleanupResult:
    """Inspect exact identity, owner and state; kill if running, then remove.

    All arguments are trusted controller configuration, not workload input.
    A timeout or any ambiguous response remains unknown, even if removal may
    have happened. A trusted Docker daemon's successful rm response confirms
    container removal only; other A1 resources and accounting are untouched.
    """
    unknown = CleanupResult("unknown")
    if (not isinstance(container_id, str) or not _HEX_ID.fullmatch(container_id)
            or not isinstance(owner, str) or not _HEX_ID.fullmatch(owner)
            or not isinstance(docker_executable, str) or not os.path.isabs(docker_executable)
            or not isinstance(docker_config, str) or not os.path.isabs(docker_config)
            or not isinstance(daemon_host, str) or not daemon_host
            or daemon_host.startswith("-") or "\x00" in daemon_host
            or isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, (int, float))
            or not 0 < timeout_seconds <= 60):
        return unknown
    base = [docker_executable, "--config", docker_config, "--host", daemon_host]
    try:
        inspected = subprocess.run(base + ["inspect", "--type", "container", container_id],
                                   shell=False, capture_output=True, text=True,
                                   timeout=timeout_seconds, check=False, env={})
        if inspected.returncode != 0:
            return unknown
        data = json.loads(inspected.stdout)
        if (not isinstance(data, list) or len(data) != 1 or not isinstance(data[0], dict)
                or data[0].get("Id") != container_id):
            return unknown
        config = data[0].get("Config")
        labels = config.get("Labels") if isinstance(config, dict) else None
        if not isinstance(labels, dict) or labels.get(OWNER_LABEL) != owner:
            return unknown
        state = data[0].get("State")
        running = state.get("Running") if isinstance(state, dict) else None
        if not isinstance(running, bool):
            return unknown
        if running:
            killed = subprocess.run(base + ["kill", "--signal", "KILL", container_id],
                                    shell=False, capture_output=True, text=True,
                                    timeout=timeout_seconds, check=False, env={})
            if killed.returncode != 0 or killed.stdout.strip() != container_id:
                return unknown
        removed = subprocess.run(base + ["rm", "--force", container_id], shell=False,
                                 capture_output=True, text=True, timeout=timeout_seconds,
                                 check=False, env={})
        if removed.returncode == 0 and removed.stdout.strip() == container_id:
            return CleanupResult("confirmed")
    except (OSError, ValueError, TypeError, subprocess.SubprocessError):
        pass
    return unknown

