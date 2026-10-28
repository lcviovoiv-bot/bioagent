"""Offline safety properties required by the trusted model lifecycle."""
from __future__ import annotations

import hashlib
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services/biomni-worker"))
import model_ledger as ledger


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
