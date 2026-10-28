"""Offline safety properties required by the trusted model lifecycle."""
from __future__ import annotations

import hashlib
from contextlib import closing
import sqlite3
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services/biomni-worker"))
import model_ledger as ledger


class TrustedStartupGuardTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        root.chmod(0o700)
        self.path = root / "ledger.sqlite3"
        self.db = ledger.ModelLedger(self.path)
        self.profile = b"synthetic operator profile"

    def tearDown(self):
        self.temp.cleanup()

    def test_empty_ledger_and_operator_verified_profile_do_not_change_rows(self):
        before = self.path.read_bytes()
        result = ledger.check_trusted_startup(self.path, self.profile, profile_verifier=lambda p: p == self.profile)
        self.assertEqual(result, hashlib.sha256(self.profile).hexdigest())
        self.assertEqual(self.path.read_bytes(), before)

    def test_unverified_profile_fails_closed(self):
        for verifier in (None, lambda _: False, lambda _: 1):
            with self.subTest(verifier=verifier), self.assertRaisesRegex(ledger.LedgerError, "ledger_profile_unverified"):
                ledger.check_trusted_startup(self.path, self.profile, profile_verifier=verifier)
        def fails(_):
            raise RuntimeError("untrusted verifier failure")
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_profile_unverified"):
            ledger.check_trusted_startup(self.path, self.profile, profile_verifier=fails)

    def test_legacy_approval_is_rejected_even_without_calls(self):
        approval = ledger.Approval("run", "rev", "a" * 64, "synthetic", "rate", 10, 1, 2, 2, "validator")
        self.db.register_approval(approval, ledger.RateCard("synthetic", "rate", 1, 1))
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_legacy_data_present"):
            ledger.check_trusted_startup(self.path, self.profile, profile_verifier=lambda _: True)

    def test_preexisting_legacy_instance_can_write_after_guard_so_recheck_rejects(self):
        other = ledger.ModelLedger(self.path)
        ledger.check_trusted_startup(self.path, self.profile, profile_verifier=lambda _: True)
        approval = ledger.Approval("run", "rev", "a" * 64, "synthetic", "rate", 10, 1, 2, 2, "validator")
        other.register_approval(approval, ledger.RateCard("synthetic", "rate", 1, 1))
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_legacy_data_present"):
            ledger.check_trusted_startup(self.path, self.profile, profile_verifier=lambda _: True)

    def test_unknown_schema_and_missing_database_fail_without_creation(self):
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("CREATE TABLE unexpected (value TEXT)")
            db.commit()
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_trusted_startup_unavailable"):
            ledger.check_trusted_startup(self.path, self.profile, profile_verifier=lambda _: True)
        missing = self.path.with_name("missing.sqlite3")
        with self.assertRaises(ledger.LedgerError):
            ledger.check_trusted_startup(missing, self.profile, profile_verifier=lambda _: True)
        self.assertFalse(missing.exists())

    def test_same_table_names_with_wrong_columns_fail_closed(self):
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("DROP TABLE approvals")
            db.execute("CREATE TABLE approvals (run_id TEXT)")
            db.commit()
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_trusted_startup_unavailable"):
            ledger.check_trusted_startup(self.path, self.profile, profile_verifier=lambda _: True)

    def test_sqlitex_prefix_does_not_hide_extra_table(self):
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("CREATE TABLE sqliteXextra (value TEXT)")
            db.commit()
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_trusted_startup_unavailable"):
            ledger.check_trusted_startup(self.path, self.profile, profile_verifier=lambda _: True)


class ExistingLedgerLifecycleProperties(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        root.chmod(0o700)
        self.db = ledger.ModelLedger(root / "ledger.sqlite3")
        self.approval = ledger.Approval(
            "run-1", "revision-1", "a" * 64, "synthetic-model", "synthetic-rate",
            100, 2, 20, 10, "synthetic-validator",
        )
        self.cap = self.db.register_approval(
            self.approval, ledger.RateCard("synthetic-model", "synthetic-rate", 500001, 1500001)
        )
        self.digest = hashlib.sha256(b"synthetic request").hexdigest()
        self.reservation = self.db.reserve(
            "run-1", "revision-1", "request-1", self.cap, self.digest,
            ledger.PromptTokenCeiling(2, "synthetic-validator", self.digest), 2,
        )

    def tearDown(self):
        self.temp.cleanup()

    def test_inflight_call_prevents_closure(self):
        with self.assertRaisesRegex(ledger.LedgerError, "ledger_run_unresolved"):
            self.db.close_run("run-1", "revision-1", self.cap)
        receipt = self.db.usage_receipt("run-1", "revision-1", self.cap)
        self.assertFalse(receipt["runClosed"])
        self.assertFalse(receipt["reconciliationReady"])

    def test_unknown_keeps_hold_and_prevents_terminal_reconciliation_after_close(self):
        self.db.mark_unknown("run-1", "revision-1", "request-1", self.cap, self.digest)
        self.db.close_run("run-1", "revision-1", self.cap)
        receipt = self.db.usage_receipt("run-1", "revision-1", self.cap)
        self.assertTrue(receipt["runClosed"])
        self.assertTrue(receipt["blocked"])
        self.assertFalse(receipt["reconciliationReady"])
        self.assertEqual(receipt["reservedCostMicrofen"], self.reservation.reserved_cost_microfen)
        self.assertEqual(receipt["calls"][0]["status"], "unknown")


if __name__ == "__main__":
    unittest.main()
