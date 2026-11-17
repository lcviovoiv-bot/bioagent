"""Additive-only schema alignment for a legacy sqlite DB.

Builds a pristine DB from the prisma schema, then creates only what is missing in
the target DB: tables, columns, indexes. Never drops or rebuilds anything.

Why this exists: on the production sqlite file `prisma db push` and
`prisma migrate diff --script` both try to rebuild `User` / `Message` / `Project`.
sqlite refuses to drop the implicit PK/UNIQUE indexes, and the
`AgentPlanRevision_financial_no_insert` trigger references a table the script
drops first, so the run ends with a half-migrated database.

Usage (on the app host):
    sudo python3 scripts/align-sqlite-additive.py /opt/biogenius/app/prisma/dev.db

`APP` defaults to `/opt/biogenius/app`; override with the `APP` env var.
A copy of the target is left next to it as `<target>.prealign`.
"""
import os
import shutil
import sqlite3
import subprocess
import sys

APP = os.environ.get("APP", "/opt/biogenius/app")
TARGET = sys.argv[1]
FRESH = "/tmp/fresh-%d.db" % os.getpid()


def build_fresh() -> str:
    subprocess.run(
        [f"{APP}/node_modules/.bin/prisma", "db", "push", "--skip-generate", "--force-reset"],
        cwd=APP, check=True, capture_output=True,
        env={**os.environ, "DATABASE_URL": f"file:{FRESH}",
             "HOME": os.environ.get("HOME", "/home/biogenius")},
    )
    return FRESH


def tables(con):
    return {n: s for n, s in con.execute(
        "select name, sql from sqlite_master where type='table' "
        "and name not like 'sqlite_%' and sql is not null")}


def indexes(con):
    return {n: s for n, s in con.execute(
        "select name, sql from sqlite_master where type='index' "
        "and sql is not null and name not like 'sqlite_%'")}


def cols(con, table):
    return {r[1]: r for r in con.execute(f'pragma table_info("{table}")')}


def main() -> int:
    shutil.copy2(TARGET, TARGET + ".prealign")
    fresh = build_fresh()
    r, f = sqlite3.connect(TARGET), sqlite3.connect(fresh)

    f_tables, r_tables = tables(f), tables(r)
    created, added_cols, created_idx, skipped = [], [], [], []

    for name, sql in f_tables.items():
        if name not in r_tables:
            r.execute(sql)
            created.append(name)

    for name in f_tables:
        if name not in r_tables:
            continue
        have, want = cols(r, name), cols(f, name)
        for col, (_cid, cname, ctype, notnull, dflt, _pk) in want.items():
            if col in have:
                continue
            if notnull and dflt is None:
                skipped.append(f"{name}.{col} NOT NULL without default")
                continue
            ddl = f'ALTER TABLE "{name}" ADD COLUMN "{cname}" {ctype or ""}'
            if dflt is not None:
                ddl += f" DEFAULT {dflt}"
            if notnull:
                ddl += " NOT NULL"
            r.execute(ddl)
            added_cols.append(f"{name}.{col}")

    r_idx = indexes(r)
    for name, sql in indexes(f).items():
        if name not in r_idx:
            try:
                r.execute(sql)
                created_idx.append(name)
            except sqlite3.Error as exc:
                skipped.append(f"index {name}: {exc}")

    r.commit()
    print("fresh_tables=%d target_tables=%d" % (len(f_tables), len(r_tables)))
    print("created_tables=%d %s" % (len(created), created))
    print("added_columns=%d %s" % (len(added_cols), added_cols))
    print("created_indexes=%d" % len(created_idx))
    print("skipped=%d %s" % (len(skipped), skipped))
    print("integrity=", r.execute("pragma integrity_check").fetchone())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
