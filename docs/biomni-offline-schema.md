# Phylo schema preview on an offline database copy

Use a consistent SQLite backup taken from the legacy database. This step can
run with Python 3.10+ and SQLite 3.38+ and needs no application environment.
Keep the copy in a private directory with access limited to the operator.

```bash
python3 scripts/biomni-schema-backfill.py /path/to/backup-copy.db
python3 scripts/biomni-schema-backfill.py /path/to/backup-copy.db --apply
```

The first command opens the copy read-only and reports eligible counts. The
second creates the new tables and synchronizes the project, task, message and
file snapshots in one transaction. Repeating it on the same input produces
the same rows. Deleted legacy entries are removed from the managed snapshot
tables on the next successful run. The commands do not change legacy rows.

A conversation owned by a different account from its project is skipped with
its messages. A conversation that references a missing project is copied
without that project link. Dataset files require a matching dataset and
project owner. The report counts these cases.

This phase copies message text and file metadata. It leaves tool-call and
result tables empty and excludes raw message payloads, storage paths and
file-to-task links. The snapshot is not used by the API or worker, and the
deployment scripts do not invoke this migration.
