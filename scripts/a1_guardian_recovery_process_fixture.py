"""Offline child process for deterministic guardian crash/restart tests."""
import json
import os
from pathlib import Path
import sys
import time
from contextlib import contextmanager

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
from a1_effect_guardian import EffectGuardian, GuardianBinding, GuardianEffectResult

root, mode, kind = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
binding = GuardianBinding('run', 'rev', 'user', 'project', 'a'*64, 'b'*64,
                          'execution', 'instance', 'nonce', 1, 'c'*64, 'sha256:'+'d'*64, 'e'*64)
payload = {'kind': kind, 'request': 'synthetic'}
def effect(value):
    with (root / 'effects.jsonl').open('a', encoding='utf-8') as f:
        f.write(json.dumps(value) + '\n'); f.flush(); os.fsync(f.fileno())
    return GuardianEffectResult('confirmed', {'kind': kind, 'synthetic_result': 'ok'})

def ready(stage):
    marker=root / 'ready.tmp'
    marker.write_text(stage, encoding='utf-8')
    os.replace(marker, root / 'ready')
    while True:
        time.sleep(1)

g = EffectGuardian(str(root / 'guardian.db'), handler=effect,
                   bootstrap_authorizer=lambda *_: True, store_results=True,
                   result_authorizer=lambda *args: args[-1] == 'trusted')
if mode == 'restart':
    result = {'recovered': g.recover_result(binding, 'op', payload, 'trusted'),
              'duplicate': g.execute(binding, 'op', payload), 'status': g.status(binding)}
    print(json.dumps(result), flush=True)
else:
    g.register(binding, None)
    if mode == 'before_commit':
        original = g._connect
        class Proxy:
            def __init__(self, db): self.db, self.completing = db, False
            def execute(self, sql, *args):
                result = self.db.execute(sql, *args)
                if sql.startswith('UPDATE operations SET state='): self.completing = True
                return result
            def commit(self):
                if self.completing: ready('before_commit')
                return self.db.commit()
            def __getattr__(self, name): return getattr(self.db, name)
        @contextmanager
        def connect():
            with original() as db: yield Proxy(db)
        g._connect = connect
    result = g.execute(binding, 'op', payload)
    if result.get('status') != 'completed': raise RuntimeError('unexpected result: ' + repr(result))
    ready('after_commit')

