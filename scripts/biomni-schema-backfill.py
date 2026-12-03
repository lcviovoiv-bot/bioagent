"""Build an offline Phylo snapshot from a local copy of the legacy SQLite database."""

import argparse
from contextlib import closing
import json
from pathlib import Path
import sqlite3

SCHEMA = Path(__file__).resolve().parents[1] / "prisma/sql/20261110_biomni_entities_create.sql"

# Each query returns exactly the columns allowed in the offline snapshot.
# In particular, message payloads and storage locations are not copied.
SOURCES = {
    "BiomniProject": """
        SELECT p.id, p.id AS legacyProjectId, p.userId, p.name AS title,
               p.description, p.createdAt
        FROM Project p JOIN User u ON u.id = p.userId
    """,
    "BiomniTask": """
        SELECT c.id, c.id AS legacyConversationId, c.userId, p.id AS projectId, c.title,
               CASE WHEN json_valid(c.context) THEN
                   CASE WHEN json_type(c.context, '$.cancelled') = 'true' THEN 'cancelled' ELSE 'idle' END
               ELSE 'idle' END AS status,
               c.createdAt, c.createdAt AS updatedAt
        FROM Conversation c
        JOIN User u ON u.id = c.userId
        LEFT JOIN Project p ON p.id = c.projectId
        WHERE p.id IS NULL OR p.userId = c.userId
    """,
    "BiomniMessage": """
        SELECT m.id, m.id AS legacyMessageId, m.conversationId AS taskId,
               m.role, m.content, m.aiDisclosure, m.createdAt, m.createdAt AS completedAt,
               ROW_NUMBER() OVER (PARTITION BY m.conversationId ORDER BY m.createdAt, m.id) - 1 AS messageIndex
        FROM Message m
        JOIN Conversation c ON c.id = m.conversationId
        JOIN User u ON u.id = c.userId
        LEFT JOIN Project p ON p.id = c.projectId
        WHERE p.id IS NULL OR p.userId = c.userId
    """,
    "BiomniFile": """
        SELECT 'project_file:' || f.id AS id, f.id AS publicId,
               'project_file' AS sourceKind, f.id AS legacyId, p.id AS projectId,
               p.userId, f.name AS filename, f.mime AS mimeType, f.size AS sizeBytes,
               f.sha256, CASE WHEN f.uploadMethod = 'kernel' THEN 'output' ELSE 'input' END AS purpose,
               f.createdAt
        FROM ProjectFile f JOIN Project p ON p.id = f.projectId JOIN User u ON u.id = p.userId
        UNION ALL
        SELECT 'dataset_object:' || o.id, o.id, 'dataset_object', o.id, p.id,
               d.userId, o.name, NULL, o.sizeBytes, o.sha256, 'input', o.createdAt
        FROM DatasetObject o JOIN Dataset d ON d.id = o.datasetId
        JOIN Project p ON p.id = d.projectId AND p.userId = d.userId
        JOIN User u ON u.id = d.userId
    """,
}


def backfill(db: sqlite3.Connection, *, apply: bool) -> dict[str, int]:
    if db.in_transaction:
        raise RuntimeError("Backfill requires a dedicated connection without an active transaction")
    db.execute("PRAGMA foreign_keys = ON")
    if db.execute("PRAGMA foreign_keys").fetchone()[0] != 1:
        raise RuntimeError("SQLite foreign key enforcement could not be enabled")

    with db:
        if apply:
            # executescript starts with no pending transaction. BEGIN precedes all DDL.
            db.executescript("BEGIN IMMEDIATE;\n" + SCHEMA.read_text(encoding="utf-8"))
            # Release project/public ID slots held by stale files before the upsert.
            file_source = SOURCES["BiomniFile"]
            db.execute(
                "DELETE FROM BiomniFile WHERE (id, projectId) NOT IN "
                f"(SELECT id, projectId FROM ({file_source}))"
            )
        else:
            db.execute("BEGIN")

        counts = {}
        for table, source in SOURCES.items():
            cursor = db.execute(f"SELECT * FROM ({source}) LIMIT 0")
            columns = [column[0] for column in cursor.description]
            counts[table] = db.execute(f"SELECT COUNT(*) FROM ({source})").fetchone()[0]
            if not apply:
                continue

            names = ", ".join(columns)
            assignments = ", ".join(f"{name} = excluded.{name}" for name in columns if name != "id")
            db.execute(
                f"INSERT INTO {table} ({names}) SELECT {names} FROM ({source}) WHERE 1 "
                f"ON CONFLICT(id) DO UPDATE SET {assignments}"
            )

        if apply:
            for table, source in reversed(SOURCES.items()):
                if table != "BiomniFile":
                    db.execute(f"DELETE FROM {table} WHERE id NOT IN (SELECT id FROM ({source}))")
                actual = db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                if actual != counts[table]:
                    raise RuntimeError(f"Snapshot count mismatch for {table}")

        counts["cross_account_tasks_skipped"] = db.execute(
            "SELECT COUNT(*) FROM Conversation c JOIN Project p ON p.id = c.projectId WHERE p.userId <> c.userId"
        ).fetchone()[0]
        counts["cross_account_dataset_files_skipped"] = db.execute(
            "SELECT COUNT(*) FROM DatasetObject o JOIN Dataset d ON d.id = o.datasetId "
            "JOIN Project p ON p.id = d.projectId WHERE p.userId <> d.userId"
        ).fetchone()[0]
        counts["missing_projects_detached"] = db.execute(
            "SELECT COUNT(*) FROM Conversation c LEFT JOIN Project p ON p.id = c.projectId "
            "WHERE c.projectId IS NOT NULL AND p.id IS NULL"
        ).fetchone()[0]
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path, help="Path to the local SQLite copy")
    parser.add_argument("--apply", action="store_true", help="Write the offline snapshot into the copy")
    args = parser.parse_args()
    path = args.database.resolve(strict=True)
    mode = "rw" if args.apply else "ro"
    with closing(sqlite3.connect(f"{path.as_uri()}?mode={mode}", uri=True)) as db:
        counts = backfill(db, apply=args.apply)
    print(json.dumps({"dry_run": not args.apply, "counts": counts}, indent=2))


if __name__ == "__main__":
    main()
