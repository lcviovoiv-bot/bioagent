"""Verify admin API tests cannot touch an inherited database; uses installed tools."""
from pathlib import Path
import json
import os
import sqlite3
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent

def main():
    with tempfile.TemporaryDirectory(prefix='bioagent-admin-isolation-') as directory:
        sentinel = Path(directory) / 'inherited.db'
        with sqlite3.connect(sentinel) as db:
            db.execute('CREATE TABLE sentinel (value TEXT NOT NULL)')
            db.execute('INSERT INTO sentinel VALUES (?)', ('preserve-inherited-database',))
        db.close()
        before = sentinel.read_bytes()
        result = subprocess.run(
            ['node', 'node_modules/tsx/dist/cli.mjs', '--import', './scripts/test-env.ts',
             '--test', '--test-concurrency=1', 'tests/bioagent-admin-console.test.ts',
             'tests/bioagent-admin-navigation.test.ts'],
            cwd=ROOT, env={**os.environ, 'DATABASE_URL': 'file:' + sentinel.as_posix()}, timeout=180,
        )
        unchanged = sentinel.read_bytes() == before and sorted(p.name for p in Path(directory).iterdir()) == ['inherited.db']
        print(json.dumps({'inherited_database_unchanged': unchanged, 'test_exit_code': result.returncode}), flush=True)
        return result.returncode if unchanged else 1

if __name__ == '__main__':
    raise SystemExit(main())
