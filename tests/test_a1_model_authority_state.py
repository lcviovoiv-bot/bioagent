"""Pure state tests: no network, database, provider or external dependencies."""

from dataclasses import FrozenInstanceError, replace
from pathlib import Path
import sys
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "biomni-worker"))
from a1_model_authority_state import (
    AuthorityIdentity, AuthorityState, ChildDenialKind,
    ChildWriteDeniedObservation, ClockSample, DurableReservationsSealedObservation,
    ModelAuthorityState, ValidatedLeaseObservation,
)


IDENTITY = AuthorityIdentity(b"run/revision/holder/generations", b'{"policy":1}',
                             b"registration", b"exact deployment pins")


def lease(holder=110, model=112, identity=IDENTITY):
    return ValidatedLeaseObservation(identity, holder, model)


def active(**overrides):
    arguments = dict(children=("docker-child-1", "model-child-1"),
                     policy_expires_at=125, fixed_wall_deadline=130,
                     fixed_monotonic_deadline=50, now=ClockSample(100, 20))
    arguments.update(overrides)
    return ModelAuthorityState.from_trusted_initial_observation(lease(), **arguments)


def child_ack(state, child="model-child-1", **overrides):
    values = dict(identity=IDENTITY, epoch=state.inspect().epoch, child_id=child,
                  kind=ChildDenialKind.RAW_GATE_DENIED, evidence_reference=b"gate observation")
    values.update(overrides)
    return ChildWriteDeniedObservation(**values)


def seal_ack(state, **overrides):
    values = dict(identity=IDENTITY, epoch=state.inspect().epoch,
                  allocation_barrier_reference=b"effect-fence committed barrier",
                  ledger_seal_reference=b"closed_runs commit",
                  readback_reference=b"genuine transaction readback")
    values.update(overrides)
    return DurableReservationsSealedObservation(**values)


class ModelAuthorityTests(unittest.TestCase):
    def test_default_denied_has_no_reactivation(self):
        state = ModelAuthorityState()
        self.assertEqual(state.check(ClockSample(0, 0)).state, AuthorityState.DENIED)
        self.assertIsNone(state.begin_refresh(ClockSample(0, 0)))
        self.assertIsNone(state.complete_refresh(None, lease(), ClockSample(0, 0)))
        self.assertEqual(state.stop().epoch, 0)

    def test_conservative_deadlines_and_valid_refresh(self):
        state = active()
        self.assertEqual((state.inspect().deadline_wall, state.inspect().deadline_monotonic), (110, 30))
        token = state.begin_refresh(ClockSample(102, 22))
        decision = state.complete_refresh(token, lease(150, 120), ClockSample(104, 24))
        self.assertEqual((decision.deadline_wall, decision.deadline_monotonic), (120, 40))
        next_token = state.begin_refresh(ClockSample(105, 25))
        decision = state.complete_refresh(next_token, lease(200, 200), ClockSample(106, 26))
        self.assertEqual((decision.deadline_wall, decision.deadline_monotonic), (125, 45))
        self.assertGreater(next_token.sequence, token.sequence)
        self.assertEqual(decision.epoch, 0)

    def test_fixed_policy_monotonic_limit_cannot_drift_on_renew(self):
        state = active()
        token = state.begin_refresh(ClockSample(101, 21))
        decision = state.complete_refresh(token, lease(200, 200), ClockSample(102, 29))
        self.assertEqual(decision.deadline_monotonic, 45)
        self.assertEqual(state.check(ClockSample(103, 45)).state, AuthorityState.CLOSING)

    def test_shorter_refresh_deadline_is_installed(self):
        state = active()
        token = state.begin_refresh(ClockSample(101, 21))
        decision = state.complete_refresh(token, lease(105, 109), ClockSample(102, 22))
        self.assertEqual(decision.deadline_wall, 105)
        self.assertEqual(decision.deadline_monotonic, 25)

    def test_unchanged_lease_never_gains_clock_drift(self):
        state = active()
        token = state.begin_refresh(ClockSample(101, 25))
        decision = state.complete_refresh(token, lease(), ClockSample(101, 25))
        self.assertEqual(decision.deadline_monotonic, 30)
        token = state.begin_refresh(ClockSample(102, 29))
        decision = state.complete_refresh(token, lease(), ClockSample(102, 29))
        self.assertEqual(decision.deadline_monotonic, 30)
        token = state.begin_refresh(ClockSample(102, 29))
        self.assertIsNone(state.complete_refresh(token, lease(120, 120), ClockSample(103, 30)))
        self.assertEqual(state.inspect().reason, "expired")
        self.assertEqual(state.inspect().epoch, 1)

    def test_mixed_lease_renewals_keep_independent_monotonic_anchors(self):
        for initial, renewed, expected in (
            (lease(110, 110), lease(120, 110), 30),
            (lease(110, 110), lease(110, 120), 30),
            (lease(110, 112), lease(120, 112), 32),
            (lease(112, 110), lease(112, 120), 32),
        ):
            with self.subTest(initial=initial, renewed=renewed):
                state = ModelAuthorityState.from_trusted_initial_observation(
                    initial, children=("model-child-1",), policy_expires_at=200,
                    fixed_wall_deadline=200, fixed_monotonic_deadline=200,
                    now=ClockSample(100, 20))
                token = state.begin_refresh(ClockSample(101, 25))
                decision = state.complete_refresh(token, renewed, ClockSample(101, 25))
                self.assertEqual(decision.deadline_monotonic, expected)

    def test_replayed_older_expiry_does_not_acquire_new_clock_anchor(self):
        state = active()
        token = state.begin_refresh(ClockSample(101, 25))
        decision = state.complete_refresh(token, lease(120, 120), ClockSample(101, 25))
        self.assertEqual(decision.deadline_monotonic, 40)
        token = state.begin_refresh(ClockSample(102, 29))
        decision = state.complete_refresh(token, lease(), ClockSample(102, 29))
        self.assertEqual(decision.deadline_monotonic, 30)
        self.assertEqual(state.check(ClockSample(103, 30)).state, AuthorityState.CLOSING)

    def test_replayed_expiry_already_elapsed_monotonically_denies(self):
        state = active()
        token = state.begin_refresh(ClockSample(101, 25))
        self.assertIsNotNone(state.complete_refresh(token, lease(120, 120), ClockSample(101, 25)))
        token = state.begin_refresh(ClockSample(102, 31))
        self.assertIsNone(state.complete_refresh(token, lease(), ClockSample(102, 31)))
        self.assertEqual(state.inspect().state, AuthorityState.CLOSING)
        self.assertEqual(state.inspect().reason, "expired")

    def test_forward_then_stalled_wall_tightens_fixed_deadlines(self):
        for policy, wall in ((125, 200), (200, 125)):
            with self.subTest(policy=policy, wall=wall):
                state = ModelAuthorityState.from_trusted_initial_observation(
                    lease(200, 200), children=("model-child-1",),
                    policy_expires_at=policy, fixed_wall_deadline=wall,
                    fixed_monotonic_deadline=200, now=ClockSample(100, 20))
                self.assertEqual(state.inspect().deadline_monotonic, 45)
                token = state.begin_refresh(ClockSample(124, 21))
                decision = state.complete_refresh(token, lease(200, 200), ClockSample(124, 21))
                self.assertEqual(decision.deadline_wall, 125)
                self.assertEqual(decision.deadline_monotonic, 22)
                # A second refresh while wall time is stalled cannot relax
                # the tightened policy or fixed wall interpretation.
                token = state.begin_refresh(ClockSample(124, 21.5))
                decision = state.complete_refresh(token, lease(250, 250), ClockSample(124, 21.5))
                self.assertEqual(decision.deadline_monotonic, 22)
                self.assertEqual(state.check(ClockSample(124, 22)).state, AuthorityState.CLOSING)

    def test_expiry_is_absorbing_at_either_exact_boundary(self):
        for now in (ClockSample(110, 29), ClockSample(109, 30)):
            with self.subTest(now=now):
                state = active()
                token = state.begin_refresh(ClockSample(101, 21))
                self.assertIsNone(state.complete_refresh(token, lease(500, 500), now))
                self.assertEqual(state.inspect().state, AuthorityState.CLOSING)
                self.assertEqual(state.inspect().epoch, 1)
                self.assertEqual(state.inspect().deadline_wall, 110)
                self.assertIsNone(state.begin_refresh(ClockSample(111, 31)))

    def test_invalid_clock_and_rollback_fail_closed(self):
        samples = [ClockSample(99, 21), ClockSample(101, 19), ClockSample(float("nan"), 21),
                   ClockSample(101, float("inf")), ClockSample(True, 21),
                   ClockSample(101, -1), ClockSample(10 ** 1000, 21), None]
        for sample in samples:
            with self.subTest(sample=sample):
                state = active()
                self.assertEqual(state.check(sample).state, AuthorityState.CLOSING)
                self.assertEqual(state.inspect().epoch, 1)

    def test_invalid_or_expired_initial_times_never_active(self):
        for overrides in (dict(policy_expires_at=True), dict(fixed_wall_deadline=float("nan")),
                          dict(fixed_monotonic_deadline=float("inf")),
                          dict(policy_expires_at=100), dict(fixed_monotonic_deadline=20),
                          dict(now=ClockSample(float("nan"), 20))):
            with self.subTest(overrides=overrides):
                self.assertEqual(active(**overrides).inspect().state, AuthorityState.CLOSING)

    def test_invalid_refresh_expiry_consumes_authority(self):
        for bad in (True, float("nan"), float("inf"), -1, 102, 10 ** 1000):
            with self.subTest(bad=bad):
                state = active()
                token = state.begin_refresh(ClockSample(101, 21))
                self.assertIsNone(state.complete_refresh(token, lease(bad), ClockSample(102, 22)))
                self.assertEqual(state.inspect().state, AuthorityState.CLOSING)

    def test_identity_is_immutable_and_all_parts_are_pinned(self):
        with self.assertRaises(FrozenInstanceError):
            IDENTITY.binding = b"different"
        with self.assertRaises(ValueError):
            AuthorityIdentity(bytearray(b"mutable"), b"p", b"r", b"pin")
        for name in ("binding", "policy_json", "registration", "deployment_pins"):
            state = active()
            token = state.begin_refresh(ClockSample(101, 21))
            changed = replace(IDENTITY, **{name: b"different"})
            self.assertIsNone(state.complete_refresh(token, lease(identity=changed), ClockSample(102, 22)))
            self.assertEqual(state.inspect().identity, IDENTITY)
            self.assertEqual(state.inspect().state, AuthorityState.CLOSING)

    def test_refresh_snapshot_is_one_use_instance_bound(self):
        state, other = active(), active()
        token = state.begin_refresh(ClockSample(101, 21))
        foreign = other.begin_refresh(ClockSample(101, 21))
        for invalid in (foreign, replace(token), None):
            self.assertIsNone(state.complete_refresh(invalid, lease(120, 120), ClockSample(102, 22)))
        with self.assertRaises(RuntimeError):
            state.begin_refresh(ClockSample(102, 22))
        self.assertIsNotNone(state.complete_refresh(token, lease(120, 120), ClockSample(103, 23)))
        self.assertIsNone(state.complete_refresh(token, lease(500, 500), ClockSample(104, 24)))
        self.assertEqual(state.inspect().deadline_wall, 120)
        state.fail_refresh(token)  # an old callback cannot affect a later refresh
        self.assertEqual(state.inspect().state, AuthorityState.ACTIVE)

    def test_refresh_failure_latches_denial_once(self):
        state = active()
        token = state.begin_refresh(ClockSample(101, 21))
        self.assertEqual(state.fail_refresh(token).epoch, 1)
        self.assertEqual(state.stop().epoch, 1)
        self.assertIsNone(state.complete_refresh(token, lease(500, 500), ClockSample(102, 22)))

    def test_late_refresh_after_stop_with_barriers(self):
        state = active()
        begun, resume = threading.Barrier(2), threading.Barrier(2)
        results = []

        def refresh_controller():
            token = state.begin_refresh(ClockSample(101, 21))
            begun.wait(timeout=3)
            resume.wait(timeout=3)  # remote reply has not returned until stop
            results.append(state.complete_refresh(token, lease(500, 500), ClockSample(102, 22)))

        thread = threading.Thread(target=refresh_controller)
        thread.start()
        begun.wait(timeout=3)
        try:
            stopped = state.stop()
            self.assertEqual(stopped.epoch, 1)
            self.assertTrue(stopped.stop_pending)
        finally:
            resume.wait(timeout=3)
            thread.join(timeout=3)
        self.assertFalse(thread.is_alive())
        self.assertEqual(results, [None])
        self.assertEqual(state.inspect().deadline_wall, 110)

    def test_external_persistence_wait_cannot_block_deny(self):
        state = active()
        waiting, release = threading.Barrier(2), threading.Barrier(2)
        outcomes = []

        def controller_persistence():
            waiting.wait(timeout=3)
            release.wait(timeout=3)  # models external DB/IPC wait, outside lock
            outcomes.append(state.observe_reservations_sealed(seal_ack(state)))

        thread = threading.Thread(target=controller_persistence)
        thread.start()
        waiting.wait(timeout=3)
        try:
            stopped = state.stop()
            self.assertEqual(stopped.epoch, 1)
            self.assertTrue(stopped.stop_pending)
            self.assertIsNone(state.begin_refresh(ClockSample(102, 22)))
        finally:
            release.wait(timeout=3)
            thread.join(timeout=3)
        self.assertFalse(thread.is_alive())
        self.assertEqual(outcomes, [True])
        self.assertTrue(state.inspect().stop_pending)

    def test_both_scoped_acks_required_in_either_order(self):
        for seal_first in (False, True):
            state = active()
            state.stop()
            if seal_first:
                self.assertTrue(state.observe_reservations_sealed(seal_ack(state)))
            else:
                for child in ("docker-child-1", "model-child-1"):
                    self.assertTrue(state.observe_child_write_denied(child_ack(state, child)))
            self.assertTrue(state.inspect().stop_pending)
            if seal_first:
                self.assertTrue(state.observe_child_write_denied(child_ack(state)))
                self.assertTrue(state.inspect().stop_pending)
                self.assertTrue(state.observe_child_write_denied(child_ack(state, "docker-child-1",
                                                       kind=ChildDenialKind.OBSERVED_EXITED)))
            else:
                self.assertTrue(state.observe_reservations_sealed(seal_ack(state)))
            snapshot = state.inspect()
            self.assertEqual(snapshot.state, AuthorityState.DENIED)
            self.assertEqual(len(snapshot.child_acknowledgements), 2)
            self.assertIsNotNone(snapshot.reservations_sealed)
            self.assertEqual(snapshot.epoch, 1)
            self.assertEqual(state.stop(), snapshot)
            self.assertIsNone(state.begin_refresh(ClockSample(102, 22)))

    def test_wrong_or_unscoped_acknowledgements_do_not_complete_stop(self):
        state = active()
        self.assertFalse(state.observe_child_write_denied(child_ack(state)))
        self.assertFalse(state.observe_reservations_sealed(seal_ack(state)))
        state.stop()
        for kwargs in (dict(epoch=0), dict(epoch=True), dict(child_id="replacement-child"),
                       dict(identity=True), dict(child_id=True),
                       dict(kind=True), dict(evidence_reference=b""),
                       dict(identity=replace(IDENTITY, binding=b"other-run"))):
            self.assertFalse(state.observe_child_write_denied(child_ack(state, **kwargs)))
        for kwargs in (dict(epoch=0), dict(epoch=True), dict(readback_reference=b""),
                       dict(identity=True),
                       dict(allocation_barrier_reference=b""), dict(ledger_seal_reference=b""),
                       dict(identity=replace(IDENTITY, registration=b"other"))):
            self.assertFalse(state.observe_reservations_sealed(seal_ack(state, **kwargs)))
        self.assertFalse(state.observe_child_write_denied(True))
        self.assertFalse(state.observe_reservations_sealed(True))
        self.assertTrue(state.inspect().stop_pending)
        self.assertEqual(len(state.inspect().pending_children), 2)

    def test_simultaneous_stops_increment_epoch_only_once(self):
        state = active()
        barrier = threading.Barrier(9)
        outcomes = []

        def stop():
            barrier.wait(timeout=3)
            outcomes.append(state.stop().epoch)

        threads = [threading.Thread(target=stop) for _ in range(8)]
        for thread in threads:
            thread.start()
        barrier.wait(timeout=3)
        for thread in threads:
            thread.join(timeout=3)
            self.assertFalse(thread.is_alive())
        self.assertEqual(outcomes, [1] * 8)


if __name__ == "__main__":
    unittest.main()
