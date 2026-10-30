import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("model_ledger", ROOT / "services/biomni-worker/model_ledger.py")
ledger = importlib.util.module_from_spec(SPEC)
sys.modules["model_ledger"] = ledger
SPEC.loader.exec_module(ledger)


class ControllerCloseTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = ledger.ModelLedger(Path(self.temp.name) / "ledger.db")

    def tearDown(self):
        self.temp.cleanup()

    def test_close_and_usage_refuse_unknown_runs(self):
        with self.assertRaises(ledger.LedgerError) as closed:
            self.db.close_run_controller("run-unknown", "1")
        self.assertEqual(closed.exception.code, "ledger_approval_missing")
        with self.assertRaises(ledger.LedgerError) as usage:
            self.db.usage_summary_controller("run-unknown", "1")
        self.assertEqual(usage.exception.code, "ledger_approval_missing")


if __name__ == "__main__":
    unittest.main()