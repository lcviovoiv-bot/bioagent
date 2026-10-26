from pathlib import Path
import sys,unittest
root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'tests'))
suite=unittest.TestSuite()
for pattern in ['test_model_ledger.py','test_ledgered_model_broker.py','test_ledgered_broker_http.py','test_model_broker.py']:
    suite.addTests(unittest.defaultTestLoader.discover(str(root/'tests'),pattern=pattern))
r=unittest.TextTestRunner(verbosity=2).run(suite)
raise SystemExit(0 if r.wasSuccessful() else 1)
