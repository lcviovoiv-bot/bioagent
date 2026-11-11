import importlib.util
from pathlib import Path
import sqlite3
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/biomni-schema-backfill.py"
SPEC = importlib.util.spec_from_file_location("biomni_schema_backfill", SCRIPT)
BACKFILL = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BACKFILL)


class BiomniBackfillTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE User (id TEXT PRIMARY KEY);
            CREATE TABLE Project (id TEXT PRIMARY KEY, userId TEXT, name TEXT, description TEXT, createdAt TEXT);
            CREATE TABLE Conversation (id TEXT PRIMARY KEY, userId TEXT, projectId TEXT, title TEXT, context TEXT, createdAt TEXT);
            CREATE TABLE Message (id TEXT PRIMARY KEY, conversationId TEXT, role TEXT, content TEXT, aiDisclosure TEXT, createdAt TEXT);
            CREATE TABLE ProjectFile (id TEXT PRIMARY KEY, projectId TEXT, name TEXT, mime TEXT, size INTEGER, sha256 TEXT, uploadMethod TEXT, createdAt TEXT);
            CREATE TABLE Dataset (id TEXT PRIMARY KEY, projectId TEXT, userId TEXT);
            CREATE TABLE DatasetObject (id TEXT PRIMARY KEY, datasetId TEXT, name TEXT, sizeBytes INTEGER, sha256 TEXT, createdAt TEXT);

            INSERT INTO User VALUES ('alice'), ('bob');
            INSERT INTO Project VALUES ('p1','alice','one','', '2026-01-01'), ('p2','bob','two','','2026-01-01');
            INSERT INTO Conversation VALUES
                ('ok','alice','p1','valid','{"cancelled":true}','2026-01-01'),
                ('missing','alice','gone','detached','{}','2026-01-01'),
                ('cross','alice','p2','invalid','{}','2026-01-01');
            INSERT INTO Message VALUES
                ('m2','ok','assistant','second','','2026-01-02'),
                ('m1','ok','user','first','','2026-01-01'),
                ('m3','cross','user','restricted','','2026-01-01');
            INSERT INTO ProjectFile VALUES ('f1','p1','file','text/plain',10,'','kernel','2026-01-01');
            INSERT INTO Dataset VALUES ('d1','p1','alice'), ('d2','p1','bob');
            INSERT INTO DatasetObject VALUES ('o1','d1','owned',10,'','2026-01-01'), ('o2','d2','restricted',10,'','2026-01-01');
        """)

    def rows(self, sql):
        return self.db.execute(sql).fetchall()

    def test_dry_run_then_repeated_backfill_and_reconciliation(self):
        expected = BACKFILL.backfill(self.db, apply=False)
        self.assertEqual(self.rows("SELECT name FROM sqlite_master WHERE name LIKE 'Biomni%'"), [])
        self.assertEqual(BACKFILL.backfill(self.db, apply=True), expected)
        self.assertEqual(BACKFILL.backfill(self.db, apply=True), expected)
        self.assertEqual(expected["cross_account_tasks_skipped"], 1)
        self.assertEqual(expected["cross_account_dataset_files_skipped"], 1)
        self.assertEqual(expected["missing_projects_detached"], 1)
        self.assertEqual(self.rows("SELECT id,projectId FROM BiomniTask ORDER BY id"),
                         [("missing", None), ("ok", "p1")])
        self.assertEqual(self.rows("SELECT id,messageIndex FROM BiomniMessage ORDER BY id"),
                         [("m1", 0), ("m2", 1)])
        self.assertEqual(self.rows("SELECT publicId,taskId,relPath FROM BiomniFile ORDER BY publicId"),
                         [("f1", None, ""), ("o1", None, "")])
        self.assertEqual(self.rows("SELECT id FROM BiomniResultFile"), [])
        with self.db:
            self.db.execute("DELETE FROM Message WHERE id='m1'")
        BACKFILL.backfill(self.db, apply=True)
        self.assertEqual(self.rows("SELECT id,messageIndex FROM BiomniMessage"), [("m2", 0)])
        self.assertEqual(self.rows("SELECT projectId FROM Conversation WHERE id='missing'"), [("gone",)])

    def test_failure_rolls_back_schema_and_existing_snapshot(self):
        with self.db:
            self.db.execute("INSERT INTO DatasetObject VALUES ('f1','d1','collision',1,'','2026-01-01')")
        with self.assertRaises(sqlite3.IntegrityError):
            BACKFILL.backfill(self.db, apply=True)
        self.assertEqual(self.rows("SELECT name FROM sqlite_master WHERE name LIKE 'Biomni%'"), [])
        with self.db:
            self.db.execute("DELETE FROM DatasetObject WHERE id='f1'")
        BACKFILL.backfill(self.db, apply=True)
        with self.db:
            self.db.execute("UPDATE Project SET name='uncommitted snapshot' WHERE id='p1'")
            self.db.execute("INSERT INTO DatasetObject VALUES ('f1','d1','collision',1,'','2026-01-01')")
        with self.assertRaises(sqlite3.IntegrityError):
            BACKFILL.backfill(self.db, apply=True)
        self.assertEqual(self.rows("SELECT title FROM BiomniProject WHERE id='p1'"), [("one",)])


if __name__ == "__main__":
    unittest.main()
