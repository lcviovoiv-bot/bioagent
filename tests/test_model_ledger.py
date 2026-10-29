"""Durable model-ledger tests use real temporary SQLite databases only."""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services/biomni-worker"))
import model_ledger as ledger


class ModelLedgerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        try:
            self.root.chmod(0o700)
        except OSError:
            pass
        self.path = self.root / "ledger.sqlite3"
        self.approval = ledger.Approval(
            run_id="run-001", revision="rev-7", approved_input_hash="a" * 64,
            model="synthetic-model", rate_version="rates-2026-10",
            max_cost_microfen=100, max_requests=4, max_prompt_tokens=20,
            max_completion_tokens=10, prompt_validator_id="trusted-test-validator-v1",
        )
        self.rate = ledger.RateCard("synthetic-model", "rates-2026-10", 500_001, 1_500_001)
        self.db = ledger.ModelLedger(self.path)
        self.capability = self.db.register_approval(self.approval, self.rate)

    def tearDown(self):
        self.temp.cleanup()

    def ceiling(self, digest, count=2):
        return ledger.PromptTokenCeiling(count, "trusted-test-validator-v1", digest)

    def test_control_issuance_survives_restart_and_rejects_mutation(self):
        from dataclasses import replace
        approval = replace(self.approval, run_id="control-run")
        token = self.db.issue_control_approval(approval, self.rate)
        reopened = ledger.ModelLedger(self.path)
        self.assertEqual(token, reopened.issue_control_approval(approval, self.rate))
        reopened.authorize(approval.run_id, approval.revision, token)
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_approval_immutable"):
            reopened.issue_control_approval(replace(approval, max_requests=5), self.rate)
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_approval_immutable"):
            reopened.issue_control_approval(approval, replace(self.rate, output_microfen_per_million=5))
        reopened.close_run(approval.run_id, approval.revision, token)
        self.assertEqual(token, reopened.issue_control_approval(approval, self.rate))
        with self.assertRaises(ledger.LedgerError):
            reopened.reserve(approval.run_id, approval.revision, "r", token, "a" * 64,
                             self.ceiling("a" * 64), 1)
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_approval_immutable"):
            reopened.issue_control_approval(self.approval, self.rate)

    def test_concurrent_control_issuance_and_missing_secret_fail_closed(self):
        from dataclasses import replace
        import sqlite3
        approval = replace(self.approval, run_id="concurrent-run")
        barrier = threading.Barrier(2)
        results = []
        instances = [ledger.ModelLedger(self.path) for _ in range(2)]
        def issue(db):
            barrier.wait(timeout=5)
            results.append(db.issue_control_approval(approval, self.rate))
        threads = [threading.Thread(target=issue, args=(db,)) for db in instances]
        for thread in threads: thread.start()
        for thread in threads: thread.join()
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0], results[1])
        from contextlib import closing
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("DELETE FROM control_issuance WHERE run_id=?", (approval.run_id,))
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_approval_immutable"):
            self.db.issue_control_approval(approval, self.rate)

    def test_failed_secret_write_rolls_back_approval(self):
        from dataclasses import replace
        from contextlib import closing
        import sqlite3
        approval = replace(self.approval, run_id="rollback-run")
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("CREATE TRIGGER reject_secret BEFORE INSERT ON control_issuance BEGIN SELECT RAISE(ABORT, 'fail'); END")
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_storage_unavailable"):
            self.db.issue_control_approval(approval, self.rate)
        with closing(sqlite3.connect(self.path)) as db:
            self.assertIsNone(db.execute("SELECT 1 FROM approvals WHERE run_id=?", (approval.run_id,)).fetchone())

    def reserve(self, request_id="req-1", digest=None, completion=2, prompt=2):
        digest = digest or hashlib.sha256(request_id.encode()).hexdigest()
        return self.db.reserve("run-001", "rev-7", request_id, self.capability,
                               digest, self.ceiling(digest, prompt), completion)

    def test_ceil_integer_pricing_and_cached_duplicate(self):
        reservation = self.reserve()
        self.assertTrue(reservation.is_new)
        # ceil(2 * 500001 / 1e6) + ceil(2 * 1500001 / 1e6) = 2 + 4.
        self.assertEqual(reservation.reserved_cost_microfen, 6)
        digest = hashlib.sha256(b"req-1").hexdigest()
        response = b'{"synthetic":"response"}'
        settled = self.db.finalize("run-001", "rev-7", "req-1", self.capability,
                                   digest, ledger.Usage(2, 1), response)
        self.assertEqual(settled.status, "settled")
        replay = self.reserve()
        self.assertFalse(replay.is_new)
        self.assertEqual(replay.cached_response, response)
        self.assertEqual(replay.response_sha256, hashlib.sha256(response).hexdigest())
        self.assertEqual(replay.reserved_cost_microfen, 6)

    def test_restart_preserves_approval_caps_reservation_and_replay_barrier(self):
        first = self.reserve()
        reopened = ledger.ModelLedger(self.path)
        self.assertEqual(reopened.recover_interrupted_calls(), 1)
        digest = hashlib.sha256(b"req-1").hexdigest()
        again = reopened.reserve("run-001", "rev-7", "req-1", self.capability,
                                 digest, self.ceiling(digest), 2)
        self.assertEqual(again.status, "unknown")
        self.assertFalse(again.is_new)
        self.assertEqual(again.reserved_cost_microfen, first.reserved_cost_microfen)
        # Duplicate reservation is a status lookup, never a second send permit.
        self.assertEqual(reopened.reserve("run-001", "rev-7", "req-1", self.capability,
                                          digest, self.ceiling(digest), 2).status, "unknown")

    def test_capability_scope_approval_immutability_and_digest_conflict(self):
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_capability_invalid"):
            self.db.reserve("run-001", "other-revision", "req-x", self.capability,
                            "b" * 64, self.ceiling("b" * 64), 1)
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_approval_immutable"):
            self.db.register_approval(self.approval, self.rate)
        changed_revision = ledger.Approval("run-001", "rev-8", "a" * 64, "synthetic-model",
                                           "rates-2026-10", 999, 99, 99, 99,
                                           "trusted-test-validator-v1")
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_approval_immutable"):
            self.db.register_approval(changed_revision, self.rate)
        self.reserve()
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_request_conflict"):
            self.db.reserve("run-001", "rev-7", "req-1", self.capability,
                            "c" * 64, self.ceiling("c" * 64), 2)
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_prompt_ceiling_unverified"):
            self.db.reserve("run-001", "rev-7", "req-2", self.capability,
                            "d" * 64, self.ceiling("e" * 64), 2)

    def test_capability_is_stored_only_as_hash_and_errors_do_not_echo_it(self):
        raw = self.path.read_bytes()
        self.assertNotIn(self.capability.encode(), raw)
        with self.assertRaises(ledger.LedgerError) as caught:
            self.db.reserve("run-001", "rev-7", "req-x", "bad-secret", "f" * 64,
                            self.ceiling("f" * 64), 1)
        self.assertNotIn("bad-secret", str(caught.exception))

    def test_missing_usage_becomes_unknown_and_keeps_budget_reserved(self):
        reserved = self.reserve()
        digest = hashlib.sha256(b"req-1").hexdigest()
        outcome = self.db.finalize("run-001", "rev-7", "req-1", self.capability,
                                   digest, None, b"not-settled")
        self.assertEqual(outcome.status, "unknown")
        self.assertEqual(outcome.reserved_cost_microfen, reserved.reserved_cost_microfen)
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_run_blocked"):
            self.reserve("req-2")

    def test_mark_unknown_survives_restart_and_duplicate_cannot_resend(self):
        self.reserve()
        digest = hashlib.sha256(b"req-1").hexdigest()
        self.db.mark_unknown("run-001", "rev-7", "req-1", self.capability, digest)
        reopened = ledger.ModelLedger(self.path)
        replay = reopened.reserve("run-001", "rev-7", "req-1", self.capability,
                                  digest, self.ceiling(digest), 2)
        self.assertEqual(replay.status, "unknown")
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_run_blocked"):
            reopened.reserve("run-001", "rev-7", "req-2", self.capability,
                             "9" * 64, self.ceiling("9" * 64), 2)

    def test_provider_usage_over_ceiling_blocks_run_without_refund(self):
        reserved = self.reserve()
        digest = hashlib.sha256(b"req-1").hexdigest()
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_usage_overrun"):
            self.db.finalize("run-001", "rev-7", "req-1", self.capability,
                             digest, ledger.Usage(3, 1), b"response")
        replay = self.reserve()
        self.assertEqual(replay.status, "overrun")
        self.assertEqual(replay.reserved_cost_microfen, reserved.reserved_cost_microfen)
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_run_blocked"):
            self.reserve("req-2")

    def test_cost_cap_refuses_before_reservation(self):
        small = ledger.Approval("run-small", "rev-1", "b" * 64, "synthetic-model",
                                "rates-2026-10", 3, 3, 20, 10, "trusted-test-validator-v1")
        cap = self.db.register_approval(small, self.rate)
        digest = "c" * 64
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_budget_exceeded"):
            self.db.reserve("run-small", "rev-1", "req-1", cap, digest,
                            self.ceiling(digest), 2)
        self.assertEqual(self.db.reserve("run-small", "rev-1", "req-2", cap,
                                         "d" * 64, self.ceiling("d" * 64, 1), 1).reserved_cost_microfen, 3)

    def test_concurrent_reservations_atomically_obey_run_cost_cap(self):
        bounded = ledger.Approval("run-race", "rev-1", "e" * 64, "synthetic-model",
                                  "rates-2026-10", 7, 10, 20, 10, "trusted-test-validator-v1")
        cap = self.db.register_approval(bounded, self.rate)
        outcomes = []
        barrier = threading.Barrier(3)

        def attempt(index):
            digest = hashlib.sha256(f"body-{index}".encode()).hexdigest()
            local = ledger.ModelLedger(self.path)
            barrier.wait()
            try:
                result = local.reserve("run-race", "rev-1", f"req-{index}", cap,
                                       digest, self.ceiling(digest), 2)
                outcomes.append((result.status, result.is_new))
            except ledger.LedgerError as exc:
                outcomes.append((exc.code, False))

        workers = [threading.Thread(target=attempt, args=(n,)) for n in range(2)]
        for worker in workers: worker.start()
        barrier.wait()
        for worker in workers: worker.join(timeout=10)
        self.assertTrue(all(not worker.is_alive() for worker in workers))
        self.assertCountEqual(outcomes, [("reserved", True), ("ledger_budget_exceeded", False)])

    def test_same_request_concurrency_grants_exactly_one_provider_send_right(self):
        digest = hashlib.sha256(b"same-body").hexdigest()
        outcomes = []
        barrier = threading.Barrier(3)

        def attempt():
            local = ledger.ModelLedger(self.path)
            barrier.wait()
            result = local.reserve("run-001", "rev-7", "same-request", self.capability,
                                   digest, self.ceiling(digest), 2)
            outcomes.append(result.is_new)

        workers = [threading.Thread(target=attempt) for _ in range(2)]
        for worker in workers: worker.start()
        barrier.wait()
        for worker in workers: worker.join(timeout=10)
        self.assertTrue(all(not worker.is_alive() for worker in workers))
        self.assertCountEqual(outcomes, [True, False])

    @unittest.skipUnless(os.name == "posix", "owner and mode checks require POSIX")
    def test_private_database_requires_owner_only_parent_and_file(self):
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        self.root.chmod(0o750)
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_private_storage_unavailable"):
            ledger.ModelLedger(self.path)


if __name__ == "__main__":
    unittest.main()
