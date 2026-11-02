"""Pure, process-local model authority decisions for a trusted controller.

This module does not validate Node replies, attest a child gate, commit a seal,
or authorize a socket write. The trusted controller must validate those facts
before supplying observations. Returned renew/stop decisions are descriptions,
not runtime attestations or transferable send permits. In particular, a later
stop can invalidate a returned renewal: real children must enforce epoch and
strict control sequence under their own deny/write gate.

No callbacks, IO, DB operations, waits, or clock reads execute under the lock.
Supply fresh wall/monotonic samples; backwards samples fail closed. There is no
reset/retry/restore API. Restart defaults to DENIED, never restored ACTIVE.
"""

from dataclasses import dataclass
from enum import Enum
import math
import threading


class AuthorityState(str, Enum):
    ACTIVE = "ACTIVE"
    CLOSING = "CLOSING"
    DENIED = "DENIED"


class ChildDenialKind(str, Enum):
    RAW_GATE_DENIED = "raw_gate_denied"
    OBSERVED_EXITED = "observed_exited"


def _bytes(value: bytes) -> None:
    if type(value) is not bytes or not value:
        raise ValueError("identity and evidence must be nonempty immutable bytes")


def _time(value: float) -> bool:
    try:
        return type(value) in (int, float) and math.isfinite(value) and value >= 0
    except OverflowError:
        return False


@dataclass(frozen=True)
class AuthorityIdentity:
    """Exact validated bytes, including all run/holder/generation bindings.

    Controller owns canonicalization/validation; no digest alone substitutes
    for the full policy JSON, registration or deployment pin bytes here.
    """

    binding: bytes
    policy_json: bytes
    registration: bytes
    deployment_pins: bytes

    def __post_init__(self) -> None:
        for value in (self.binding, self.policy_json, self.registration,
                      self.deployment_pins):
            _bytes(value)


@dataclass(frozen=True)
class ClockSample:
    wall: float
    monotonic: float


@dataclass(frozen=True)
class ValidatedLeaseObservation:
    """Trusted controller's validated holder and model-bootstrap reply pair.

    Construction itself performs no remote validation. Both expiry values are
    absolute wall times from the current replies, never duration extensions.
    """

    identity: AuthorityIdentity
    holder_expires_at: float
    model_expires_at: float


@dataclass(frozen=True)
class RefreshSnapshot:
    epoch: int
    sequence: int
    identity: AuthorityIdentity


@dataclass(frozen=True)
class RenewalDecision:
    epoch: int
    sequence: int
    identity: AuthorityIdentity
    deadline_wall: float
    deadline_monotonic: float


@dataclass(frozen=True)
class ChildWriteDeniedObservation:
    """Trusted observation of ONE exact owned child, not usage/cleanup proof."""

    identity: AuthorityIdentity
    epoch: int
    child_id: str
    kind: ChildDenialKind
    evidence_reference: bytes


@dataclass(frozen=True)
class DurableReservationsSealedObservation:
    """Controller attests the allocation barrier, seal AND genuine readback.

    References identify external evidence; this class cannot establish its
    truth. No refund, absence, drained-provider or task-terminal implication.
    """

    identity: AuthorityIdentity
    epoch: int
    allocation_barrier_reference: bytes
    ledger_seal_reference: bytes
    readback_reference: bytes


@dataclass(frozen=True)
class AuthoritySnapshot:
    state: AuthorityState
    epoch: int
    identity: AuthorityIdentity | None
    deadline_wall: float
    deadline_monotonic: float
    reason: str
    pending_children: tuple[str, ...]
    child_acknowledgements: tuple[ChildWriteDeniedObservation, ...]
    reservations_sealed: DurableReservationsSealedObservation | None

    @property
    def stop_pending(self) -> bool:
        return self.state is AuthorityState.CLOSING


class ModelAuthorityState:
    """Fail-closed by default; active construction is trusted-controller only.

    ACTIVE means only that this *local decision model* has not latched denial.
    It never means an admission, reservation, sender arm or send is authorized.
    A controller must call check/begin_refresh/complete_refresh with fresh time
    at each use; this passive model has no background expiry thread.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._state = AuthorityState.DENIED
        self._epoch = 0
        self._identity = None
        self._children = ()
        self._child_acks = {}
        self._seal_ack = None
        self._reason = "no_trusted_initial_authority"
        self._deadline_wall = 0.0
        self._deadline_monotonic = 0.0
        self._policy_expiry = 0.0
        self._wall_limit = 0.0
        self._monotonic_limit = 0.0
        self._last_clock = None
        self._sequence = 0
        self._pending_refresh = None
        self._holder_anchor = None
        self._model_anchor = None

    @classmethod
    def from_trusted_initial_observation(
        cls, observation: ValidatedLeaseObservation, *,
        children: tuple[str, ...], policy_expires_at: float,
        fixed_wall_deadline: float, fixed_monotonic_deadline: float,
        now: ClockSample,
    ) -> "ModelAuthorityState":
        """Create a fresh model only; never use to resurrect a consumed run.

        Durable run identity consumption/restart enforcement belongs to the
        controller. This isolated state machine cannot enforce it cross-process.
        """
        result = cls()
        if (type(observation) is not ValidatedLeaseObservation
                or type(observation.identity) is not AuthorityIdentity):
            raise ValueError("validated initial observation required")
        if (type(children) is not tuple or not children
                or any(type(c) is not str or not c for c in children)
                or len(set(children)) != len(children)):
            raise ValueError("exact nonempty owned child identities required")
        result._identity = observation.identity
        result._children = children
        result._policy_expiry = policy_expires_at
        result._wall_limit = fixed_wall_deadline
        result._monotonic_limit = fixed_monotonic_deadline
        result._state = AuthorityState.ACTIVE
        result._reason = "trusted_initial_observation"
        if not result._observe_clock(now):
            return result
        if all(_time(v) for v in (policy_expires_at, fixed_wall_deadline,
                                  fixed_monotonic_deadline)):
            # Freeze the monotonic interpretation of fixed limits at creation;
            # a slowly advancing wall clock must not move those limits later.
            result._monotonic_limit = min(
                fixed_monotonic_deadline,
                now.monotonic + (min(policy_expires_at, fixed_wall_deadline) - now.wall),
            )
        result._install_deadline(observation, now)
        return result

    def _close(self, reason: str) -> None:
        if self._state is AuthorityState.ACTIVE:
            # This latch is the FIRST step; callers perform child wake/deny and
            # persistence outside this class, after this short lock is released.
            self._epoch += 1
            self._state = AuthorityState.CLOSING
            self._reason = reason
            self._pending_refresh = None

    def _observe_clock(self, now: ClockSample) -> bool:
        if (type(now) is not ClockSample or not _time(now.wall)
                or not _time(now.monotonic)):
            self._close("invalid_clock")
            return False
        last = self._last_clock
        if last is not None and (now.wall < last.wall or now.monotonic < last.monotonic):
            self._close("clock_rollback")
            return False
        self._last_clock = now
        return True

    def _live(self, now: ClockSample) -> bool:
        if self._state is not AuthorityState.ACTIVE:
            return False
        if not self._observe_clock(now):
            return False
        if now.wall >= self._deadline_wall or now.monotonic >= self._deadline_monotonic:
            self._close("expired")
            return False
        return True

    def _install_deadline(self, observation: ValidatedLeaseObservation,
                          now: ClockSample) -> bool:
        values = (observation.holder_expires_at, observation.model_expires_at,
                  self._policy_expiry, self._wall_limit, self._monotonic_limit)
        if not all(_time(value) for value in values):
            self._close("invalid_deadline")
            return False
        wall = min(values[:4])
        holder_anchor = self._lease_anchor(observation.holder_expires_at,
                                           self._holder_anchor, now)
        model_anchor = self._lease_anchor(observation.model_expires_at,
                                          self._model_anchor, now)
        # Re-observe fixed wall limits too: a forward wall jump can shorten
        # the remaining policy/wall interval. Retain this tighter fixed bound
        # for later samples even if the wall clock subsequently stalls.
        fixed_limit = min(self._monotonic_limit,
                          now.monotonic + (min(self._policy_expiry, self._wall_limit) - now.wall))
        monotonic = min(fixed_limit, holder_anchor[1], model_anchor[1],
                        now.monotonic + (wall - now.wall))
        if not _time(monotonic) or wall <= now.wall or monotonic <= now.monotonic:
            self._close("expired")
            return False
        self._deadline_wall = wall
        self._deadline_monotonic = monotonic
        self._holder_anchor = holder_anchor
        self._model_anchor = model_anchor
        self._monotonic_limit = fixed_limit
        return True

    @staticmethod
    def _lease_anchor(expiry: float, previous: tuple[float, float] | None,
                      now: ClockSample) -> tuple[float, float]:
        """Never rebase elapsed clock drift into additional lease lifetime.

        Carry each lease's prior wall/monotonic mapping forward by only the
        change in its absolute expiry. An unchanged/replayed expiry gains no
        time; a shorter expiry loses time. A newer sample may tighten the
        mapping but cannot relax it. Separate anchors ensure renewing one
        lease does not extend the other. This intentionally favors early denial
        if the clocks diverge, without storing an unbounded history of replies.
        """
        deadline = now.monotonic + (expiry - now.wall)
        if previous is not None:
            deadline = min(deadline, previous[1] + (expiry - previous[0]))
        return expiry, deadline

    def _snapshot(self) -> AuthoritySnapshot:
        return AuthoritySnapshot(
            self._state, self._epoch, self._identity, self._deadline_wall,
            self._deadline_monotonic, self._reason,
            tuple(c for c in self._children if c not in self._child_acks),
            tuple(self._child_acks[c] for c in self._children if c in self._child_acks),
            self._seal_ack,
        )

    def inspect(self) -> AuthoritySnapshot:
        """Diagnostic snapshot only: does not check time or grant authority."""
        with self._lock:
            return self._snapshot()

    def check(self, now: ClockSample) -> AuthoritySnapshot:
        with self._lock:
            self._live(now)
            return self._snapshot()

    def begin_refresh(self, now: ClockSample) -> RefreshSnapshot | None:
        with self._lock:
            if not self._live(now):
                return None
            if self._pending_refresh is not None:
                raise RuntimeError("only one refresh may be in flight")
            self._sequence += 1
            token = RefreshSnapshot(self._epoch, self._sequence, self._identity)
            self._pending_refresh = token
            return token

    def complete_refresh(self, token: RefreshSnapshot,
                         observation: ValidatedLeaseObservation,
                         now: ClockSample) -> RenewalDecision | None:
        with self._lock:
            # Check OLD deadline before considering a newer lease.
            if not self._live(now):
                return None
            if (type(token) is not RefreshSnapshot
                    or token is not self._pending_refresh or token.epoch != self._epoch):
                return None
            self._pending_refresh = None
            if (type(observation) is not ValidatedLeaseObservation
                    or type(observation.identity) is not AuthorityIdentity
                    or observation.identity != self._identity):
                self._close("identity_changed_or_invalid_reply")
                return None
            if not self._install_deadline(observation, now):
                return None
            return RenewalDecision(self._epoch, token.sequence, self._identity,
                                   self._deadline_wall, self._deadline_monotonic)

    def fail_refresh(self, token: RefreshSnapshot) -> AuthoritySnapshot:
        with self._lock:
            if token is self._pending_refresh and token is not None:
                self._close("refresh_failed")
            return self._snapshot()

    def stop(self) -> AuthoritySnapshot:
        """Latch denial immediately; do not wait for external child/DB work."""
        with self._lock:
            self._close("stopped")
            return self._snapshot()

    def _finish_if_acknowledged(self) -> None:
        if (self._state is AuthorityState.CLOSING and self._seal_ack is not None
                and len(self._child_acks) == len(self._children)):
            self._state = AuthorityState.DENIED

    def observe_child_write_denied(self, observation: ChildWriteDeniedObservation) -> bool:
        """Record trusted evidence; a bool here means accepted, not attested."""
        with self._lock:
            if (type(observation) is not ChildWriteDeniedObservation
                    or type(observation.epoch) is not int
                    or type(observation.identity) is not AuthorityIdentity
                    or type(observation.child_id) is not str
                    or observation.identity != self._identity
                    or observation.epoch != self._epoch
                    or self._state is not AuthorityState.CLOSING
                    or observation.child_id not in self._children
                    or type(observation.kind) is not ChildDenialKind
                    or type(observation.evidence_reference) is not bytes
                    or not observation.evidence_reference):
                return False
            self._child_acks.setdefault(observation.child_id, observation)
            self._finish_if_acknowledged()
            return True

    def observe_reservations_sealed(self, observation: DurableReservationsSealedObservation) -> bool:
        with self._lock:
            if (type(observation) is not DurableReservationsSealedObservation
                    or type(observation.epoch) is not int
                    or type(observation.identity) is not AuthorityIdentity
                    or observation.identity != self._identity
                    or observation.epoch != self._epoch
                    or self._state is not AuthorityState.CLOSING
                    or any(type(ref) is not bytes or not ref for ref in (
                        observation.allocation_barrier_reference,
                        observation.ledger_seal_reference, observation.readback_reference))):
                return False
            if self._seal_ack is None:
                self._seal_ack = observation
            self._finish_if_acknowledged()
            return True
