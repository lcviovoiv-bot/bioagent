import dataclasses
import os
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
from model_ledger import Approval, LedgerError, ModelLedger, PromptTokenCeiling, RateCard, Usage


class DDLRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'ledger.db'
        self.ledger = ModelLedger(self.path)
        self.old = Approval('run', 'rev', 'a'*64, 'deepseek-chat', 'v1', 100000, 5, 100, 100, 'synthetic')
        self.rate = RateCard('deepseek-chat', 'v1', 100, 100)
        self.cap = self.ledger.issue_control_approval(self.old, self.rate)
        self.digest = 'd'*64
        self.ceiling = PromptTokenCeiling(10, 'synthetic', self.digest)
        self.ledger.reserve('run', 'rev', 'settled', self.cap, self.digest, self.ceiling, 4)
        self.ledger.finalize('run', 'rev', 'settled', self.cap, self.digest, Usage(2, 1), b'{"synthetic":true}')
        self.ledger.reserve('run', 'rev', 'uncertain', self.cap, self.digest, self.ceiling, 4)
        self.ledger.mark_unknown('run', 'rev', 'uncertain', self.cap, self.digest)
        self.ledger.close_run('run', 'rev', self.cap)
        self.revoked = dataclasses.replace(self.old, run_id='revoked')
        self.revoked_cap = self.ledger.issue_control_approval(self.revoked, self.rate)
        self.ledger.revoke_capability_controller('revoked', 'rev')
        self.receipt = self.ledger.usage_receipt('run', 'rev', self.cap)
        # Represent a pre-binding ledger, with all historical tables intact.
        with closing(sqlite3.connect(self.path, isolation_level=None)) as db:
            db.execute('DROP TABLE approval_content_digests')

    def assert_history(self, ledger):
        self.assertEqual(ledger.usage_receipt('run', 'rev', self.cap), self.receipt)
        self.assertEqual(ledger.authorized_approval('run', 'rev', self.cap), self.old)
        self.assertEqual(ledger.reserve('run', 'rev', 'settled', self.cap, self.digest, self.ceiling, 4).cached_response, b'{"synthetic":true}')
        self.assertEqual(ledger.reserve('run', 'rev', 'uncertain', self.cap, self.digest, self.ceiling, 4).status, 'unknown')
        with self.assertRaises(LedgerError):
            ledger.authorized_approval('revoked', 'rev', self.revoked_cap)
        with self.assertRaises(LedgerError):
            ledger.usage_receipt('run', 'rev', self.cap, schema=2)
        with self.assertRaises(LedgerError):
            ledger.issue_control_approval(dataclasses.replace(self.old, approved_content_digest='b'*64), self.rate)
        with closing(sqlite3.connect(ledger.path)) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM approval_content_digests').fetchone()[0], 0)
            self.assertEqual(db.execute('SELECT count(*) FROM closed_runs').fetchone()[0], 1)
            self.assertEqual(db.execute('SELECT count(*) FROM revoked_capabilities').fetchone()[0], 1)

    def test_sqlite_backup_restore_and_repeated_migration(self):
        backup = Path(self.tmp.name) / 'backup.db'
        # SQLite's online backup produces a consistent snapshot; keep it private.
        fd = os.open(backup, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(fd)
        with closing(sqlite3.connect(self.path)) as source, closing(sqlite3.connect(backup)) as target:
            source.backup(target)
        restored = ModelLedger(backup)
        self.assert_history(restored)
        self.assert_history(ModelLedger(backup))
        bound = dataclasses.replace(self.old, run_id='new', approved_content_digest='b'*64)
        cap = restored.issue_control_approval(bound, self.rate)
        self.assertEqual(ModelLedger(backup).usage_receipt('new', 'rev', cap, schema=2)['approvedContentDigest'], 'b'*64)
        with closing(sqlite3.connect(backup)) as db:
            self.assertEqual(db.execute('SELECT run_id, content_digest FROM approval_content_digests').fetchall(), [('new', 'b'*64)])

    def test_legacy_ddl_failure_then_retry(self):
        original = ModelLedger._connect
        def deny_binding(instance):
            db = original(instance)
            db.set_authorizer(lambda action, arg1, arg2, database, trigger:
                              sqlite3.SQLITE_DENY if action == sqlite3.SQLITE_CREATE_TABLE and arg1 == 'approval_content_digests' else sqlite3.SQLITE_OK)
            return db
        with patch.object(ModelLedger, '_connect', deny_binding):
            with self.assertRaises(LedgerError) as failure:
                ModelLedger(self.path)
        self.assertEqual(failure.exception.code, 'ledger_storage_unavailable')
        self.assert_history(ModelLedger(self.path))
        self.assert_history(ModelLedger(self.path))

    def test_partially_completed_ddl_can_be_reentered(self):
        path = Path(self.tmp.name) / 'partial.db'
        original = ModelLedger._connect
        def deny_calls(instance):
            db = original(instance)
            db.set_authorizer(lambda action, arg1, arg2, database, trigger:
                              sqlite3.SQLITE_DENY if action == sqlite3.SQLITE_CREATE_TABLE and arg1 == 'calls' else sqlite3.SQLITE_OK)
            return db
        with patch.object(ModelLedger, '_connect', deny_calls):
            with self.assertRaises(LedgerError) as failure:
                ModelLedger(path)
        self.assertEqual(failure.exception.code, 'ledger_storage_unavailable')
        with closing(sqlite3.connect(path)) as db:
            names = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        self.assertIn('approvals', names)
        self.assertIn('approval_content_digests', names)
        self.assertNotIn('calls', names)
        ledger = ModelLedger(path)
        approval = dataclasses.replace(self.old, approved_content_digest='b'*64)
        cap = ledger.issue_control_approval(approval, self.rate)
        self.assertEqual(ModelLedger(path).authorized_approval('run', 'rev', cap), approval)
        self.assertEqual(ModelLedger(path).usage_receipt('run', 'rev', cap, schema=2)['approvedContentDigest'], 'b'*64)


if __name__ == '__main__':
    unittest.main()
