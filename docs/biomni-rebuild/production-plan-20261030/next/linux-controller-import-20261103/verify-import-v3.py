"""Strict source verification and offline real A1 import; no A1 construction."""
import hashlib, importlib.util, importlib.metadata, json, os, sys, traceback
from pathlib import Path
freeze, output = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
actual_source = Path('/vol8/home/hnyy_lc/biomni/upstream/biomni')
source = freeze / 'source'
lock = freeze / 'services/biomni-worker/SOURCE.lock.json'
spec = importlib.util.spec_from_file_location('a1_executor', freeze / 'services/biomni-worker/a1_executor.py')
executor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(executor)
executor.verify_source_lock(actual_source, lock)
executor.verify_source_lock(source, lock)
assert not any(source.rglob('*.pyc')), 'FROZEN_BYTECODE_NOT_ALLOWED'
locked = json.loads(lock.read_text())
assert locked['treeSha256'] == '7cddddea7dda7f7284dfdcfd58e8592bedaeb4fc9f2809c0589b6459ea7d9f7d'
assert len(locked['files']) == 194
os.environ.clear()
os.environ['PYTHONDONTWRITEBYTECODE'] = '1'
def audit(event, args):
    if event in {'socket.connect', 'socket.bind', 'subprocess.Popen', 'os.system'}:
        raise RuntimeError('offline_import_prohibited_side_effect:' + event)
sys.addaudithook(audit)
import dotenv
dotenv.load_dotenv = lambda *args, **kwargs: False
result = dict(scope='Linux controller import only', verifiedActualSource=str(actual_source), importedFrozenSource=str(source), sourceLockVerified=True,
              treeSha256=locked['treeSha256'], sourceFiles=len(locked['files']),
              auditedEventsBlocked=['socket.connect','socket.bind','subprocess.Popen','os.system'], osIsolation=False, dotenvLoadingDisabled=True, agentConstructed=False, providerCalled=False)
try:
    spec = importlib.util.spec_from_file_location('biomni', source / 'biomni/__init__.py', submodule_search_locations=[str(source / 'biomni')])
    module = importlib.util.module_from_spec(spec)
    sys.modules['biomni'] = module
    spec.loader.exec_module(module)
    from biomni.agent import A1
    assert Path(sys.modules[A1.__module__].__file__).resolve() == source / 'biomni/agent/a1.py'
    executor.verify_source_lock(actual_source, lock)
    executor.verify_source_lock(source, lock)
    result.update(importPassed=True, entryPoint=A1.__module__ + '.' + A1.__name__,
                  versions={n: importlib.metadata.version(n) for n in ('pandas','langchain','langgraph','langchain-core','langchain-openai','pydantic')})
except Exception as exc:
    result.update(importPassed=False, errorType=type(exc).__name__, error=str(exc), traceback=traceback.format_exc())
output.write_text(json.dumps(result, indent=2) + '\n')
print(json.dumps(result))
sys.exit(0 if result['importPassed'] else 1)
