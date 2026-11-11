from contextlib import closing
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/check-legacy-gateway-drain.py"


class LegacyGatewayDrainTest(unittest.TestCase):
    def test_reports_only_gateway_blockers_without_writing(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "backup copy #1.db"
            with closing(sqlite3.connect(path)) as db:
                db.executescript("""
                    CREATE TABLE Job (id TEXT, userId TEXT, adapter TEXT, status TEXT);
                    CREATE TABLE TaskBill (id TEXT, jobId TEXT, userId TEXT, status TEXT);
                    INSERT INTO Job VALUES
                      ('active', 'owner', 'biogenius', 'running'),
                      ('closed', 'owner', 'biogenius', 'completed'),
                      ('missing', 'owner', 'biogenius', 'cancelled'),
                      ('mismatch', 'owner', 'biogenius', 'failed'),
                      ('unrelated', 'owner', 'agent-runtime', 'running');
                    INSERT INTO TaskBill VALUES
                      ('open', 'active', 'owner', 'running'),
                      ('closed', 'closed', 'owner', 'settled'),
                      ('mismatch', 'mismatch', 'different', 'settled');
                """)
                before = path.read_bytes()
                blocked = self.run_report(path)
                self.assertEqual(blocked.returncode, 2, blocked.stderr)
                self.assertEqual(json.loads(blocked.stdout), {
                    "non_terminal_gateway_jobs": 1,
                    "unconfirmed_gateway_bills": 3,
                })
                self.assertEqual(path.read_bytes(), before)

                with db:
                    db.execute("UPDATE Job SET status = 'completed' WHERE id = 'active'")
                    db.execute("UPDATE TaskBill SET status = 'settled', userId = 'owner'")
                    db.execute("INSERT INTO TaskBill VALUES ('missing', 'missing', 'owner', 'settled')")
                before = path.read_bytes()
                ready = self.run_report(path)
                self.assertEqual(ready.returncode, 0, ready.stderr)
                self.assertEqual(json.loads(ready.stdout), {
                    "non_terminal_gateway_jobs": 0,
                    "unconfirmed_gateway_bills": 0,
                })
                self.assertEqual(path.read_bytes(), before)

    def run_report(self, path):
        return subprocess.run([sys.executable, "-B", str(SCRIPT), str(path)], capture_output=True, text=True)


if __name__ == "__main__":
    unittest.main()
