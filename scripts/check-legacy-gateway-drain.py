"""Report legacy gateway jobs that need attention before the service is retired."""

import argparse
from contextlib import closing
import json
from pathlib import Path
import sqlite3


def drain_report(database: Path) -> dict[str, int]:
    uri = f"{database.resolve(strict=True).as_uri()}?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        active, unsettled = db.execute("""
            SELECT
              COUNT(CASE WHEN j.status NOT IN
                ('completed', 'failed', 'cancelled', 'paused_forfeit') THEN 1 END),
              COUNT(CASE WHEN b.id IS NULL OR b.status NOT IN ('settled', 'forfeit')
                OR b.userId <> j.userId THEN 1 END)
            FROM Job j
            LEFT JOIN TaskBill b ON b.jobId = j.id
            WHERE j.adapter = 'biogenius'
        """).fetchone()
    return {"non_terminal_gateway_jobs": active, "unconfirmed_gateway_bills": unsettled}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("backup", type=Path, help="Consistent local SQLite backup")
    args = parser.parse_args()
    report = drain_report(args.backup)
    print(json.dumps(report, indent=2))
    return 2 if any(report.values()) else 0


if __name__ == "__main__":
    raise SystemExit(main())
