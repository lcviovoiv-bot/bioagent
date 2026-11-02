"""Experimental, fail-closed policy primitives for an A1 Docker backend.

Not registered with RPC and not an execution backend.  These helpers do not
create containers, authorize a run, collect trusted usage, or close a ledger.
Actual enforcement, signed authority and durable recovery must be provided and
verified by the trusted controller before this can be connected to production.
"""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import re
from typing import Literal


class ContainerPolicyError(ValueError):
    pass


def _integer(value: object, low: int, high: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise ContainerPolicyError("invalid_container_budget")
    return value


@dataclass(frozen=True)
class ResourceEnvelope:
    """Operator-enforced capacities, not proof that the OS enforces them."""
    total_memory_mib: int
    controller_memory_mib: int
    payload_memory_mib: int
    total_cpu_millis: int
    controller_cpu_millis: int
    payload_cpu_millis: int
    cumulative_cpu_millis: int
    pids: int
    scratch_mib: int
    wall_seconds: int

    def validate(self) -> None:
        total_memory = _integer(self.total_memory_mib, 64, 131072)
        controller_memory = _integer(self.controller_memory_mib, 16, 131072)
        payload_memory = _integer(self.payload_memory_mib, 32, 131072)
        total_cpu = _integer(self.total_cpu_millis, 1, 256000)
        controller_cpu = _integer(self.controller_cpu_millis, 1, 256000)
        payload_cpu = _integer(self.payload_cpu_millis, 1, 256000)
        _integer(self.cumulative_cpu_millis, 1, 604800000)
        _integer(self.pids, 1, 4096)
        scratch = _integer(self.scratch_mib, 1, 131072)
        _integer(self.wall_seconds, 1, 604800)
        if controller_memory + payload_memory > total_memory or controller_cpu + payload_cpu > total_cpu:
            raise ContainerPolicyError("aggregate_budget_exceeded")
        # tmpfs pages count against the payload memory limit; do not double
        # count in the aggregate, but do not accept an impossible tmpfs size.
        if scratch > payload_memory:
            raise ContainerPolicyError("scratch_exceeds_payload_memory")


_IMAGE = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,240}@sha256:[0-9a-f]{64}\Z")
_RUN_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z")


def payload_create_argv(run_id: str, image: str, budget: ResourceEnvelope) -> list[str]:
    """Return a fixed argv for the trusted controller; never invoke a shell.

    The image and its executable must be independently allowlisted and verified
    by digest and metadata.  No input, host mount, broker credential or model
    capability is provided. This argv is NOT an authorization or readiness gate.
    """
    if not isinstance(run_id, str) or not _RUN_ID.fullmatch(run_id):
        raise ContainerPolicyError("invalid_run_id")
    if not isinstance(image, str) or not _IMAGE.fullmatch(image):
        raise ContainerPolicyError("invalid_image_digest")
    budget.validate()
    # Hash the run identifier rather than putting user-controlled content into
    # labels or names; the durable controller must still bind run+revision.
    name = "biogenius-a1-" + hashlib.sha256(run_id.encode("utf-8")).hexdigest()[:32]
    memory_bytes = budget.payload_memory_mib * 1024 * 1024
    cpu = f"{budget.payload_cpu_millis // 1000}.{budget.payload_cpu_millis % 1000:03d}"
    return [
        "docker", "create", "--pull=never", "--name", name, "--interactive",
        "--network=none", "--read-only", "--user=65534:65534",
        "--cap-drop=ALL", "--security-opt=no-new-privileges", "--pids-limit", str(budget.pids),
        "--memory", str(memory_bytes), "--memory-swap", str(memory_bytes),
        "--cpus", cpu, "--log-driver=none", "--no-healthcheck",
        "--tmpfs", f"/tmp:rw,nosuid,nodev,noexec,size={budget.scratch_mib}m,mode=1777",
        "--entrypoint", "/opt/biogenius/bin/a1-payload", image,
    ]


Authority = Literal["active", "revoked", "unknown"]
Decision = Literal["continue", "terminate_revoked", "terminate_budget", "unknown"]


def assess_running(*, authority: Authority, controller_cpu_millis: int | None,
                   payload_cpu_millis: int | None, previous_controller_cpu_millis: int,
                   previous_payload_cpu_millis: int,
                   controller_epoch: str | None, payload_epoch: str | None,
                   expected_controller_epoch: str, expected_payload_epoch: str,
                   budget: ResourceEnvelope) -> tuple[Decision, tuple[int, int]]:
    """Assess trusted monotonic per-source counters; never settle usage here.

    The caller must bind each counter to an immutable controller/container
    identity and epoch, continuously enforce revocation, terminate on refusal,
    reconcile unknown outcomes, and settle the real ledger. This function does
    not perform those operations.
    """
    budget.validate()
    previous = (_integer(previous_controller_cpu_millis, 0, 10**18),
                _integer(previous_payload_cpu_millis, 0, 10**18))
    if authority == "revoked":
        return "terminate_revoked", previous
    if authority != "active":
        return "unknown", previous
    if (not expected_controller_epoch or not expected_payload_epoch
            or controller_epoch != expected_controller_epoch or payload_epoch != expected_payload_epoch):
        return "unknown", previous
    try:
        controller = _integer(controller_cpu_millis, 0, 10**18)
        payload = _integer(payload_cpu_millis, 0, 10**18)
    except ContainerPolicyError:
        return "unknown", previous
    if controller < previous[0] or payload < previous[1]:
        return "unknown", previous
    current = (controller, payload)
    if controller + payload >= budget.cumulative_cpu_millis:
        return "terminate_budget", current
    return "continue", current
