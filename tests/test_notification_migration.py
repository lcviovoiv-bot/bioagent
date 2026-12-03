"""WB3A — notification inbox migration tests (isolated SQLite, sentinel preserved).

Runs against a temporary copy of the applier + SQL tree so tampered SQL can be
tested without touching the repository files. The historical TABLES set and its
missing_before==13 contract must stay intact (test_biomni_migration.py is a
read-only regression for this package).
"""
import importlib.util
import shutil
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def load_applier(root: Path):
    spec = importlib.util.spec_from_file_location(f"apply_biomni_schema_{abs(hash(root))}", root / "scripts" / "apply-biomni-schema.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def make_tree(tmp: Path, tamper=None) -> Path:
    """Copy the applier and prisma/sql into a temp tree; optionally tamper SQL."""
    root = tmp / f"repo-{abs(id(tamper))}-{abs(hash(tamper)) % 10000}"
    (root / "scripts").mkdir(parents=True, exist_ok=True)
    (root / "prisma" / "sql").mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / "scripts" / "apply-biomni-schema.py", root / "scripts" / "apply-biomni-schema.py")
    for sql in (ROOT / "prisma" / "sql").glob("*.sql"):
        target = root / "prisma" / "sql" / sql.name
        text = sql.read_text(encoding="utf-8-sig")
        if tamper and sql.name == "20261023_notification_inbox_v1.sql":
            text = tamper(text)
        target.write_text(text, encoding="utf-8")
    return root


class NotificationMigrationTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="wb3a-migration-")
        self.base = Path(self.temp.name)
        self.path = self.base / "isolated.db"
        with closing(sqlite3.connect(self.path)) as c, c:
            c.execute("CREATE TABLE User (id TEXT PRIMARY KEY, note TEXT)")
            c.execute("INSERT INTO User VALUES ('sentinel','preserved')")
        self.migration = load_applier(make_tree(self.base))

    def tearDown(self):
        self.temp.cleanup()

    def test_notification_tables_created_and_legacy_missing_count_unchanged(self):
        check = self.migration.migrate(self.path)
        # The historical TABLES set is untouched by WB3A: still 13 missing on a
        # fresh database (test_biomni_migration.py relies on this contract).
        self.assertEqual(13, len(check["missing_before"]))
        self.migration.migrate(self.path, True)
        with closing(sqlite3.connect(self.path)) as c:
            tables = {row[0] for row in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            self.assertIn("NotificationTemplate", tables)
            self.assertIn("NotificationDelivery", tables)
            self.assertEqual([("sentinel", "preserved")], c.execute("SELECT * FROM User").fetchall())

    def test_repeat_apply_is_idempotent_and_keeps_rows(self):
        self.migration.migrate(self.path, True)
        with closing(sqlite3.connect(self.path)) as c, c:
            c.execute(
                'INSERT INTO NotificationDelivery (id,recipientUserId,eventKey,channel,status,title,body) '
                "VALUES ('n1','u1','plan.ready','in_app','recorded','标题','正文')"
            )
        self.migration.migrate(self.path, True)
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual(1, c.execute("SELECT COUNT(*) FROM NotificationDelivery").fetchone()[0])

    def test_tampered_sql_is_refused_and_rolls_back_everything(self):
        def tamper(text: str) -> str:
            return text + "\nDROP TABLE User;"

        migration = load_applier(make_tree(self.base, tamper))
        with self.assertRaisesRegex(ValueError, "non-allowlisted"):
            migration.migrate(self.path, True)
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual(1, c.execute("SELECT COUNT(*) FROM User").fetchone()[0])
            self.assertEqual(
                [], c.execute("SELECT name FROM sqlite_master WHERE name='NotificationDelivery'").fetchall(),
                "refused migration must leave no new tables behind",
            )

    def test_non_create_statement_appended_to_migration_is_refused(self):
        # The allowlist gates on statement *kind*. Reading "not a CREATE" as
        # "allowed" was the WB3A regression, so cover a non-DROP shape too.
        def tamper(text: str) -> str:
            return text + "\nPRAGMA user_version = 7;"

        migration = load_applier(make_tree(self.base, tamper))
        with self.assertRaisesRegex(ValueError, "non-allowlisted"):
            migration.migrate(self.path, True)
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual(0, c.execute("PRAGMA user_version").fetchone()[0])
            self.assertEqual(1, c.execute("SELECT COUNT(*) FROM User").fetchone()[0])

    def test_foreign_create_table_in_notification_file_is_refused(self):
        def tamper(text: str) -> str:
            return text + '\nCREATE TABLE IF NOT EXISTS "Coupon" ("id" TEXT NOT NULL PRIMARY KEY);'

        migration = load_applier(make_tree(self.base, tamper))
        with self.assertRaisesRegex(ValueError, "non-allowlisted"):
            migration.migrate(self.path, True)

    def test_tampered_notification_unique_index_cannot_be_downgraded_to_plain_index(self):
        def tamper(text: str) -> str:
            return text.replace(
                'CREATE UNIQUE INDEX IF NOT EXISTS "NotificationDelivery_recipientUserId_eventKey_key"',
                'CREATE INDEX IF NOT EXISTS "NotificationDelivery_recipientUserId_eventKey_key"',
            )

        migration = load_applier(make_tree(self.base, tamper))
        with self.assertRaisesRegex(ValueError, "non-allowlisted"):
            migration.migrate(self.path, True)
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual([], c.execute("SELECT name FROM sqlite_master WHERE name='NotificationDelivery'").fetchall())

    def test_existing_table_with_same_columns_but_weak_schema_is_rejected(self):
        migration = self.migration
        with closing(sqlite3.connect(self.path)) as c, c:
            c.execute('CREATE TABLE "NotificationTemplate" ("id" TEXT, "key" TEXT, "title" TEXT, "body" TEXT, "enabled" BOOLEAN, "createdAt" DATETIME, "updatedAt" DATETIME)')
        with self.assertRaisesRegex(ValueError, "Incompatible existing notification table"):
            migration.migrate(self.path, True)

    def test_existing_unique_index_name_with_wrong_definition_is_rejected(self):
        self.migration.migrate(self.path, True)
        with closing(sqlite3.connect(self.path)) as c, c:
            c.execute('DROP INDEX "NotificationDelivery_recipientUserId_eventKey_key"')
            c.execute('CREATE INDEX "NotificationDelivery_recipientUserId_eventKey_key" ON "NotificationDelivery"("recipientUserId")')
        with self.assertRaisesRegex(ValueError, "Incompatible notification enforcement"):
            self.migration.migrate(self.path)

    def test_channel_and_status_are_constrained_to_in_app_recorded(self):
        self.migration.migrate(self.path, True)
        with closing(sqlite3.connect(self.path)) as c, c:
            with self.assertRaises(sqlite3.IntegrityError):
                c.execute('INSERT INTO NotificationDelivery (id,recipientUserId,eventKey,channel,status,title,body) VALUES (\'bad-channel\',\'u1\',\'bad-1\',\'email\',\'recorded\',\'t\',\'b\')')
            with self.assertRaises(sqlite3.IntegrityError):
                c.execute('INSERT INTO NotificationDelivery (id,recipientUserId,eventKey,channel,status,title,body) VALUES (\'bad-status\',\'u1\',\'bad-2\',\'in_app\',\'sent\',\'t\',\'b\')')

    def test_duplicate_event_key_is_rejected_by_the_unique_index(self):
        self.migration.migrate(self.path, True)
        insert = (
            'INSERT INTO NotificationDelivery (id,recipientUserId,eventKey,channel,status,title,body) '
            "VALUES (?,'u1','plan.ready','in_app','recorded','标题','正文')"
        )
        with closing(sqlite3.connect(self.path)) as c, c:
            c.execute(insert, ("n1",))
            with self.assertRaises(sqlite3.IntegrityError):
                c.execute(insert, ("n2",))

    def test_read_write_boundary_columns_match_prisma_layout(self):
        self.migration.migrate(self.path, True)
        with closing(sqlite3.connect(self.path)) as c:
            columns = [row[1] for row in c.execute('PRAGMA table_info("NotificationDelivery")')]
            self.assertEqual(
                ["id", "templateId", "recipientUserId", "organizationId", "eventKey", "channel", "status", "title", "body", "createdAt", "readAt"],
                columns,
                "SQL layout must match the Prisma model so db push and this applier converge",
            )
            unique = c.execute("SELECT sql FROM sqlite_master WHERE name='NotificationDelivery_recipientUserId_eventKey_key'").fetchone()
            self.assertIsNotNone(unique, "the (recipientUserId, eventKey) idempotency index must exist")


if __name__ == "__main__":
    unittest.main()
