import sqlite3
import unittest
from pathlib import Path


class ModelApprovalMigrationTests(unittest.TestCase):
    def test_additive_idempotence_and_immutable_keys(self):
        sql = (Path(__file__).resolve().parents[1] / 'prisma/sql/20261028_a1_model_approval.sql').read_text()
        db = sqlite3.connect(':memory:')
        try:
            db.execute('CREATE TABLE legacy (value TEXT)')
            db.execute("INSERT INTO legacy VALUES ('preserved')")
            db.executescript(sql)
            db.executescript(sql)
            values = ('run', 'revision', 1, 'user', 'project', 'hash', 1, 'hash', '{}', 'hash')
            insert = 'INSERT INTO AgentModelApproval(runId,revisionId,revision,userId,projectId,inputHash,configVersion,configHash,policyJson,policyHash) VALUES(?,?,?,?,?,?,?,?,?,?)'
            db.execute(insert, values)
            for command, args in [('UPDATE AgentModelApproval SET revision=2', ()), ('DELETE FROM AgentModelApproval', ()), (insert.replace('INSERT INTO', 'INSERT OR REPLACE INTO'), values)]:
                with self.assertRaises(sqlite3.IntegrityError): db.execute(command, args)
            for changed in [('run', 'other', *values[2:]), ('other', 'revision', *values[2:])]:
                with self.assertRaises(sqlite3.IntegrityError): db.execute(insert.replace('INSERT INTO', 'INSERT OR REPLACE INTO'), changed)
            self.assertEqual(db.execute('SELECT value FROM legacy').fetchone(), ('preserved',))
        finally:
            db.close()


if __name__ == '__main__': unittest.main()
