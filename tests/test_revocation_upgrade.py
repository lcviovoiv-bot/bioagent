from contextlib import closing
import hashlib
import os
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
from model_ledger import Approval, LedgerError, ModelLedger, PromptTokenCeiling, RateCard, Usage


class RevocationUpgradeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent)
        self.addCleanup(self.tmp.cleanup)
        if os.name == 'posix':
            os.chmod(self.tmp.name, 0o700)
        self.path = Path(self.tmp.name) / 'ledger.db'
        self.approval = Approval('run', 'rev', 'a' * 64, 'model', 'rate', 1000, 10, 100, 100, 'validator')
        self.rate = RateCard('model', 'rate', 1000000, 1000000)
        self.digest = hashlib.sha256(b'synthetic body').hexdigest()
        self.ceiling = PromptTokenCeiling(10, 'validator', self.digest)
        # The prior schema has the same pre-existing tables, without the new table.
        ledger = ModelLedger(self.path)
        self.token = ledger.issue_control_approval(self.approval, self.rate)
        for name in ('finalize', 'unknown'):
            ledger.reserve('run', 'rev', name, self.token, self.digest, self.ceiling, 10)
        with closing(sqlite3.connect(self.path)) as db:
            db.execute('DROP TABLE revoked_capabilities')
            db.commit()
        self.before = self.rows(self.path)

    @staticmethod
    def rows(path):
        with closing(sqlite3.connect(path)) as db:
            return {table: db.execute('SELECT * FROM ' + table + ' ORDER BY rowid').fetchall()
                    for table in ('approvals', 'calls', 'closed_runs', 'control_issuance')}

    @staticmethod
    def backup(source, target):
        # Match the ledger's private-file requirement even under umask 0022.
        fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(fd)
        if os.name == 'posix':
            import stat
            if stat.S_IMODE(os.stat(target).st_mode) != 0o600:
                raise AssertionError('backup is not private')
        with closing(sqlite3.connect(source)) as src, closing(sqlite3.connect(target)) as dst:
            src.backup(dst)

    def assert_denied(self, action):
        with self.assertRaises(LedgerError) as cm:
            action()
        self.assertEqual(cm.exception.code, 'ledger_capability_invalid')

    def test_upgrade_preserves_old_rows_and_finishes_inflight(self):
        ledger = ModelLedger(self.path)
        self.assertEqual(self.before, self.rows(self.path))
        with closing(sqlite3.connect(self.path)) as db:
            self.assertEqual(db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='revoked_capabilities'").fetchone(), ('revoked_capabilities',))
        ledger.revoke_capability_controller('run', 'rev')
        self.assert_denied(lambda: ledger.reserve('run', 'rev', 'new', self.token, self.digest, self.ceiling, 10))
        self.assertEqual(ledger.finalize('run', 'rev', 'finalize', self.token, self.digest, Usage(2, 3), b'answer').status, 'settled')
        self.assertEqual(ledger.mark_unknown('run', 'rev', 'unknown', self.token, self.digest).status, 'unknown')
        summary = ledger.usage_summary_controller('run', 'rev')
        self.assertEqual(summary['committedCostMicrofen'], 5)
        self.assertGreater(summary['reservedCostMicrofen'], 0)
        self.assert_denied(lambda: ModelLedger(self.path).authorize('run', 'rev', self.token))

    def test_backup_restore_and_legacy_authorization_risk(self):
        pre = Path(self.tmp.name) / 'before.db'
        post = Path(self.tmp.name) / 'after.db'
        self.backup(self.path, pre)
        ledger = ModelLedger(self.path)
        ledger.revoke_capability_controller('run', 'rev')
        self.backup(self.path, post)
        restored = ModelLedger(post)
        self.assert_denied(lambda: restored.authorize('run', 'rev', self.token))
        self.assertEqual(restored.mark_unknown('run', 'rev', 'unknown', self.token, self.digest).status, 'unknown')
        # This is a model of a legacy hash-only check, not execution of old code.
        # Old binaries unaware of the new table can accept the revoked token.
        with closing(sqlite3.connect(post)) as db:
            stored = db.execute('SELECT capability_hash FROM approvals WHERE run_id=? AND revision=?', ('run', 'rev')).fetchone()[0]
            self.assertEqual(stored, hashlib.sha256(self.token.encode('ascii')).hexdigest())
            self.assertEqual(db.execute('SELECT count(*) FROM revoked_capabilities').fetchone()[0], 1)
        # Restoring a snapshot taken before revocation loses that revocation.
        rolled_back = ModelLedger(pre)
        rolled_back.authorize('run', 'rev', self.token)
        self.assertEqual(self.before, self.rows(pre))


if __name__ == '__main__':
    unittest.main()

