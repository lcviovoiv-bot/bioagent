"""Run organization DB tests with an inherited sentinel DB; no package downloads."""
from pathlib import Path
import hashlib
import json
import os
import sqlite3
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent
TESTS = [
    'tests/organization-scoped-api.test.ts',
    'tests/organization-audit-schema.test.ts',
    'tests/organization-audit-logger.test.ts',
    'tests/organization-billing-integration.test.ts',
    'tests/organization-reservation-schema.test.ts',
    'tests/organization-reservation-schema-regression.test.ts',
]

def main():
    with tempfile.TemporaryDirectory(prefix='bioagent-db-isolation-') as directory:
        sentinel = Path(directory) / 'inherited.db'
        with sqlite3.connect(sentinel) as db:
            db.execute('CREATE TABLE sentinel (value TEXT NOT NULL)')
            db.execute('INSERT INTO sentinel VALUES (?)', ('must-remain-unchanged',))
        db.close()
        before = sentinel.read_bytes()
        env = {**os.environ, 'DATABASE_URL': 'file:' + sentinel.as_posix()}
        command = [env.get('BIOAGENT_TEST_NODE', 'node'), 'node_modules/tsx/dist/cli.mjs',
                   '--import', './scripts/test-env.ts', '--test', '--test-concurrency=1', *TESTS]
        result = subprocess.run(command, cwd=ROOT, env=env, timeout=240)
        unchanged = sentinel.read_bytes() == before and sorted(p.name for p in Path(directory).iterdir()) == ['inherited.db']
        print(json.dumps({'inherited_database_unchanged': unchanged,
                          'sentinel_sha256': hashlib.sha256(before).hexdigest(),
                          'test_exit_code': result.returncode}), flush=True)
        return result.returncode if unchanged else 1

if __name__ == '__main__':
    sys.exit(main())
