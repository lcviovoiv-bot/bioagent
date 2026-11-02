"""Real process-death recovery against isolated SQLite and synthetic effects."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest

FIXTURE = Path(__file__).resolve().parents[1] / 'scripts' / 'a1_guardian_recovery_process_fixture.py'

class GuardianRecoveryProcessTests(unittest.TestCase):
    def test_kill_before_and_after_result_commit(self):
        for kind in ('model', 'container'):
            for stage in ('before_commit', 'after_commit'):
                with self.subTest(kind=kind, stage=stage), tempfile.TemporaryDirectory() as directory:
                    root = Path(directory)
                    child = subprocess.Popen([sys.executable, str(FIXTURE), directory, stage, kind],
                                             stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                    try:
                        deadline = time.monotonic() + 15
                        while not (root / 'ready').exists() and child.poll() is None and time.monotonic() < deadline:
                            time.sleep(.02)
                        self.assertTrue((root / 'ready').exists(), 'child did not reach crash boundary')
                        self.assertEqual((root / 'ready').read_text(encoding='utf-8'), stage)
                        child.kill(); child.communicate(timeout=10)
                    finally:
                        if child.poll() is None:
                            child.kill(); child.communicate(timeout=10)
                    with closing(sqlite3.connect(root / 'guardian.db')) as db:
                        state = db.execute('SELECT state FROM operations WHERE operation_id=?', ('op',)).fetchone()[0]
                        result_count = db.execute('SELECT count(*) FROM private_results').fetchone()[0]
                    self.assertEqual((state, result_count), ('admitted', 0) if stage == 'before_commit' else ('completed', 1))
                    restart = subprocess.run([sys.executable, str(FIXTURE), directory, 'restart', kind],
                                             capture_output=True, text=True, timeout=15, check=True)
                    actual = json.loads(restart.stdout)
                    expected_state = 'unknown' if stage == 'before_commit' else 'completed'
                    self.assertEqual(actual['duplicate'], {'status': 'duplicate', 'operation_state': expected_state})
                    if stage == 'before_commit':
                        self.assertEqual(actual['recovered'], {'status': 'unavailable'})
                        self.assertEqual(actual['status']['status'], 'unknown')
                    else:
                        self.assertEqual(actual['recovered'], {'status': 'completed', 'result': {'kind': kind, 'synthetic_result': 'ok'}})
                        self.assertEqual(actual['status']['status'], 'ready')
                    effects = [json.loads(line) for line in (root / 'effects.jsonl').read_text(encoding='utf-8').splitlines()]
                    self.assertEqual(effects, [{'kind': kind, 'request': 'synthetic'}])

if __name__ == '__main__': unittest.main()

