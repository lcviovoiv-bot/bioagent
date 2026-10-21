import importlib.util
from pathlib import Path
import sqlite3
import tempfile
import unittest
from contextlib import closing

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('migration',ROOT/'scripts'/'apply-biomni-schema.py')
migration=importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)

class MigrationTest(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='biomni-migration-')
        self.path=Path(self.temp.name)/'isolated.db'
        with closing(sqlite3.connect(self.path)) as c, c:
            c.execute('CREATE TABLE User (id TEXT PRIMARY KEY, note TEXT)')
            c.execute("INSERT INTO User VALUES ('sentinel','preserved')")

    def tearDown(self):self.temp.cleanup()

    def test_check_does_not_mutate(self):
        before=self.path.read_bytes()
        result=migration.migrate(self.path)
        self.assertEqual(12,len(result['missing_before']))
        self.assertEqual(before,self.path.read_bytes())

    def test_apply_twice_preserves_legacy_data(self):
        migration.migrate(self.path,True)
        self.assertEqual([],migration.migrate(self.path,True)['missing_before'])
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual([('sentinel','preserved')],c.execute('SELECT * FROM User').fetchall())
            self.assertEqual(0,c.execute('SELECT COUNT(*) FROM AgentRun').fetchone()[0])

    def test_conflicting_table_rolls_back_all_new_tables(self):
        with closing(sqlite3.connect(self.path)) as c, c:c.execute('CREATE TABLE Organization (id TEXT)')
        with self.assertRaisesRegex(ValueError,'incompatible columns'):migration.migrate(self.path,True)
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual([],c.execute("SELECT name FROM sqlite_master WHERE name='AgentRun'").fetchall())
            self.assertEqual(1,c.execute('SELECT COUNT(*) FROM User').fetchone()[0])

    def test_missing_database_is_not_created(self):
        path=self.path.with_name('must-not-create.db')
        with self.assertRaises(FileNotFoundError):migration.migrate(path,True)
        self.assertFalse(path.exists())

    def test_upgrades_existing_runtime_without_touching_rows(self):
        migration.migrate(self.path,True)
        with closing(sqlite3.connect(self.path)) as c, c:
            c.execute('DROP INDEX "AgentRun_status_billingSettledAt_idx"')
            c.execute('ALTER TABLE "AgentRun" DROP COLUMN "billingSettledAt"')
            c.execute('INSERT INTO "AgentRun" (id,userId,projectId,engineVersion,idempotencyKey,inputHash) VALUES (?,?,?,?,?,?)',('run','user','project','v1','key','hash'))
        migration.migrate(self.path,True)
        with closing(sqlite3.connect(self.path)) as c:
            self.assertIn('billingSettledAt',{row[1] for row in c.execute('PRAGMA table_info("AgentRun")')})
            self.assertEqual([('run',None)],c.execute('SELECT id,billingSettledAt FROM "AgentRun"').fetchall())

if __name__=='__main__':unittest.main()
