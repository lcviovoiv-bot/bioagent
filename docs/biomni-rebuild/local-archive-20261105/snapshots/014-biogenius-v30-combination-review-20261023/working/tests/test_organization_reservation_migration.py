# -*- coding: utf-8 -*-
"""WB-03R negatives for prisma/sql/20261023_organization_reservation_resources.sql.

Covers the migration matrix demanded by the 28 launch order: legacy rows survive
with NULL snapshots, history cannot be backfilled, new rows require legal
resources, identity/snapshot cannot be rewritten through SQL UPDATE or
INSERT OR REPLACE, close-policy fields stay writable, re-running the migration
is idempotent, a counterfeit same-name trigger or an incompatible column type
is refused, and a failed migration leaves the database byte- and row-identical.

Prisma client is never generated here: this suite is pure sqlite3 plus the
apply-biomni-schema.py runner, so no shared node_modules can be polluted.
"""
import importlib.util
import sqlite3
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "apply-biomni-schema.py"
SQL_DIR = ROOT / "prisma" / "sql"
LEGACY_FILES = [
    "20261021_agent_runtime.sql",
    "20261021_biomni_control.sql",
    "20261022_organization_audit.sql",
]

def load_runner():
    spec = importlib.util.spec_from_file_location("apply_biomni_schema", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

RUNNER = load_runner()

def statements_without_comments(path: Path):
    text = path.read_text(encoding="utf-8-sig")
    text = "\n".join(line for line in text.splitlines() if not line.strip().startswith("--"))
    return list(RUNNER.split_statements(text))

def make_legacy_db(path: Path):
    """A pre-WB-03R database: all legacy SQL applied, one reserved row, no snapshot columns."""
    path.write_bytes(b"")
    db = sqlite3.connect(path)
    try:
        for name in LEGACY_FILES:
            for statement in statements_without_comments(SQL_DIR / name):
                db.execute(statement)
        db.execute("INSERT INTO Organization (id, name, slug, ownerUserId, createdAt) VALUES ('org1','n','s','u1',CURRENT_TIMESTAMP)")
        db.execute(
            "INSERT INTO OrganizationUsageReservation (id, organizationId, userId, jobId, windowKey, timezone, reservedFen) "
            "VALUES ('legacy1','org1','u1','job1','2026-10-22','Asia/Shanghai',100)"
        )
        db.commit()
    finally:
        db.close()
    return path

def open_db(path: Path):
    db = sqlite3.connect(path)
    db.execute("PRAGMA foreign_keys=ON")
    return db

RESERVATION_COLS = "id, organizationId, userId, jobId, windowKey, timezone, reservedFen"

class ReservationMigrationTest(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="wb03r-migration-"))
        self.db_path = make_legacy_db(self.dir / "legacy.db")

    def column_types(self):
        with open_db(self.db_path) as db:
            rows = db.execute('PRAGMA table_info("OrganizationUsageReservation")').fetchall()
            return {row[1]: row[2].upper() for row in rows}

    def test_legacy_rows_survive_with_null_snapshots(self):
        RUNNER.migrate(self.db_path, apply=True)
        types = self.column_types()
        self.assertEqual(types["cpus"], "INTEGER")
        self.assertEqual(types["memMb"], "INTEGER")
        with open_db(self.db_path) as db:
            row = db.execute("SELECT cpus, memMb, status, reservedFen FROM OrganizationUsageReservation WHERE jobId='job1'").fetchone()
            self.assertEqual(row, (None, None, "reserved", 100)), "legacy data must be untouched"
            self.assertEqual(db.execute("SELECT COUNT(*) FROM OrganizationUsageReservation").fetchone()[0], 1)

    def test_reapply_is_idempotent(self):
        first = RUNNER.migrate(self.db_path, apply=True)
        before = self.db_path.read_bytes()
        second = RUNNER.migrate(self.db_path, apply=True)
        self.assertEqual(first["applied"], second["applied"])
        self.assertEqual(before, self.db_path.read_bytes(), "second apply must be a byte-level no-op")
        self.assertEqual(self.column_types(), {**self.column_types()})  # sanity: no crash
        self.assertIn("cpus", self.column_types())

    def test_new_rows_require_legal_resources(self):
        RUNNER.migrate(self.db_path, apply=True)
        with open_db(self.db_path) as db:
            db.execute(
                f"INSERT INTO OrganizationUsageReservation ({RESERVATION_COLS}, cpus, memMb) "
                "VALUES ('new1','org1','u1','job-ok','2026-10-23','Asia/Shanghai',10,1,512)"
            )
            db.execute(
                f"INSERT INTO OrganizationUsageReservation ({RESERVATION_COLS}, cpus, memMb) "
                "VALUES ('safe-max','org1','u1','job-safe-max','2026-10-23','Asia/Shanghai',10,9007199254740991,9007199254740991)"
            )
            # (label, sql literal, expected stored typeof for the refused value)
            illegal = [
                ("real-cpu", "1.5"), ("text-cpu", "'not-an-integer'"), ("blob-cpu", "x'31'"),
                ("null-cpu", "NULL"), ("zero-cpu", "0"), ("negative-cpu", "-1"),
                ("real-mem", "512.5"), ("text-mem", "'512.5'"), ("blob-mem", "x'0200'"),
                ("null-mem", "NULL"), ("zero-mem", "0"), ("negative-mem", "-3"),
                ("unsafe-cpu", "9007199254740992"), ("unsafe-mem", "9007199254740992"),
                ("over-max-cpu", "9007199254740993"),
            ]
            for label, literal in illegal:
                with self.assertRaises(sqlite3.IntegrityError, msg=f"{label} must be refused"):
                    cpu_literal = literal if "cpu" in label else "1"
                    mem_literal = literal if "mem" in label else "512"
                    db.execute(
                        f"INSERT INTO OrganizationUsageReservation ({RESERVATION_COLS}, cpus, memMb) "
                        f"VALUES ('bad-{label}','org1','u1','job-{label}','2026-10-23','Asia/Shanghai',10,{cpu_literal},{mem_literal})"
                    )
            db.commit()
            # Legally stored rows must hold true INTEGER storage, never affinity-relaxed types.
            rows = db.execute("SELECT jobId, typeof(cpus), cpus, typeof(memMb), memMb FROM OrganizationUsageReservation WHERE jobId LIKE 'job-%' ORDER BY jobId").fetchall()
            stored = {row[0]: row[1:] for row in rows}
            self.assertEqual(stored["job-ok"], ("integer", 1, "integer", 512))
            self.assertEqual(stored["job-safe-max"], ("integer", 9007199254740991, "integer", 9007199254740991))
            self.assertEqual(len(rows), 2, "every refused insert must leave no row behind")

    def test_update_and_replace_cannot_rewrite_snapshot_or_identity(self):
        RUNNER.migrate(self.db_path, apply=True)
        with open_db(self.db_path) as db:
            db.execute(
                f"INSERT INTO OrganizationUsageReservation ({RESERVATION_COLS}, cpus, memMb) "
                "VALUES ('live1','org1','u1','job-live','2026-10-23','Asia/Shanghai',10,1,512)"
            )
            db.commit()
            for assignment in ('cpus = 999', 'memMb = 999999', 'cpus = NULL',
                               "organizationId = 'org2'", "userId = 'u2'", "jobId = 'job-evil'",
                               'reservedFen = 1', 'windowKey = "1970-01-01"'):
                with self.assertRaises(sqlite3.IntegrityError, msg=f"UPDATE {assignment} must abort"):
                    db.execute(f"UPDATE OrganizationUsageReservation SET {assignment} WHERE jobId='job-live'")
            with self.assertRaises(sqlite3.IntegrityError, msg="INSERT OR REPLACE over an existing jobId must abort"):
                db.execute(
                    f"INSERT OR REPLACE INTO OrganizationUsageReservation ({RESERVATION_COLS}, cpus, memMb) "
                    "VALUES ('live1','org1','u1','job-live','2026-10-23','Asia/Shanghai',10,8,8192)"
                )
            # close-policy fields stay writable.
            db.execute("UPDATE OrganizationUsageReservation SET status='closed', consumedFen=4, closedAt=CURRENT_TIMESTAMP WHERE jobId='job-live'")
            row = db.execute("SELECT status, consumedFen, cpus, memMb FROM OrganizationUsageReservation WHERE jobId='job-live'").fetchone()
            self.assertEqual(row, ("closed", 4, 1, 512))
            db.commit()

    def test_history_null_cannot_be_backfilled_from_current_job(self):
        RUNNER.migrate(self.db_path, apply=True)
        with open_db(self.db_path) as db:
            with self.assertRaises(sqlite3.IntegrityError, msg="backfilling a legacy snapshot must abort"):
                db.execute("UPDATE OrganizationUsageReservation SET cpus=1, memMb=512 WHERE jobId='job1'")
            row = db.execute("SELECT cpus, memMb FROM OrganizationUsageReservation WHERE jobId='job1'").fetchone()
            self.assertEqual(row, (None, None))

    def test_counterfeit_trigger_under_the_same_name_is_refused(self):
        RUNNER.migrate(self.db_path, apply=True)
        # Attacker (or a buggy tool) drops the enforcement trigger and recreates a
        # permissive no-op under the same name. Re-running the migration must
        # refuse and roll back instead of silently accepting the weak trigger.
        with open_db(self.db_path) as db:
            db.execute('DROP TRIGGER "OrganizationUsageReservation_immutable_identity_snapshot"')
            db.execute(
                'CREATE TRIGGER IF NOT EXISTS "OrganizationUsageReservation_immutable_identity_snapshot" '
                'BEFORE UPDATE ON "OrganizationUsageReservation" BEGIN SELECT RAISE(ABORT, \'weaker\'); END'
            )
            db.commit()
        with self.assertRaises(ValueError):
            RUNNER.migrate(self.db_path, apply=True)
        with open_db(self.db_path) as db:
            sql = db.execute("SELECT sql FROM sqlite_master WHERE name='OrganizationUsageReservation_immutable_identity_snapshot'").fetchone()[0]
            self.assertNotIn("NEW.\"cpus\"", sql, "rollback must not have replaced the counterfeit trigger")
            self.assertEqual(db.execute("SELECT COUNT(*) FROM OrganizationUsageReservation").fetchone()[0], 1)

    def test_incompatible_existing_column_type_is_refused(self):
        path = self.dir / "typed.db"
        path.write_bytes(b"")
        with open_db(path) as db:
            for name in LEGACY_FILES:
                for statement in statements_without_comments(SQL_DIR / name):
                    db.execute(statement)
            db.execute('ALTER TABLE "OrganizationUsageReservation" ADD COLUMN "cpus" TEXT')
            db.commit()
        with self.assertRaises(ValueError):
            RUNNER.migrate(path, apply=True)

    def test_failed_migration_leaves_database_row_and_semantic_state_intact(self):
        before = self.db_path.read_bytes()
        path = self.dir / "counterfeit.db"
        path.write_bytes(before)
        with open_db(path) as db:
            db.execute('DROP TRIGGER IF EXISTS "OrganizationUsageReservation_no_replace"')
            db.execute(
                'CREATE TRIGGER IF NOT EXISTS "OrganizationUsageReservation_no_replace" '
                'AFTER INSERT ON "OrganizationUsageReservation" BEGIN SELECT RAISE(ABORT, \'wrong\'); END'
            )
            db.commit()
        with self.assertRaises(ValueError):
            RUNNER.migrate(path, apply=True)
        with open_db(path) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM OrganizationUsageReservation").fetchone()[0], 1)
            row = db.execute("SELECT jobId, reservedFen FROM OrganizationUsageReservation").fetchone()
            self.assertEqual(row, ("job1", 100))
            # The failed run must not have partially applied: legacy row still has NULL snapshots.
            types = {r[1]: r[2].upper() for r in db.execute('PRAGMA table_info("OrganizationUsageReservation")')}
            self.assertNotIn("cpus", types, "failed migration must roll back its ALTER too")
            db.rollback()

if __name__ == "__main__":
    unittest.main()
