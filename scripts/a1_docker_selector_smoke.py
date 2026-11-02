"""Exercise paired RPC selector + real fixed Docker fixture (not real A1).

The test explicitly mocks source/broker preflight inputs because it has no
approved scientific source or broker. Runtime selector itself retains those
mandatory checks. All results remain unknown and no provider call occurs.
"""
from __future__ import annotations
import argparse
from contextlib import closing
import json
from pathlib import Path
import secrets
import sqlite3
import sys
import threading
from unittest.mock import patch
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'services' / 'biomni-worker'))
sys.path.insert(0, str(ROOT / 'scripts'))
import a1_control_adapter as control_adapter
from a1_docker_executor import A1DockerExecutor, ExecutorError
from a1_docker_identity import DockerIdentityStore
from a1_docker_offline_probe import OfflineProbe, ProbeJournal, IMAGE_ID
from a1_docker_executor_smoke import FixtureEngine, FixtureGate
import rpc_server as rpc

class SyntheticBackend:
    def __init__(self, store, engine, db_path, case):
        self.store, self.engine, self.db_path = store, engine, db_path
        self.case = case
        self.core = None
        self.core_lock = threading.Lock()
        self.preflight_calls = 0
    def preflight(self, _config):
        # This is an offline fixture image gate, not production A1 preflight.
        self.engine._verify_image()
        self.preflight_calls += 1
    def _digest(self, key):
        with closing(sqlite3.connect(self.db_path)) as db:
            row = db.execute('SELECT request_digest FROM rpc_run WHERE idempotency_key=?', (key,)).fetchone()
        if not row: raise RuntimeError('synthetic_rpc_record_missing')
        return row[0]
    def execute(self, _plan, _budget, _config, run_id, revision):
        key = f'{run_id}:{revision}'
        digest = self._digest(key)
        driver = FixtureEngine(self.engine, self.case)
        core = A1DockerExecutor(store=self.store, gate=FixtureGate(key, digest), engine=driver, image_id=IMAGE_ID)
        with self.core_lock:
            self.core, self.driver = core, driver
        core.execute(run_id=run_id, revision=revision, idempotency_key=key, request_digest=digest)
    def cancel(self, key):
        run_id, revision = key.rsplit(':', 1)
        with self.core_lock: core = self.core
        if core is None: raise RuntimeError('synthetic_core_unavailable')
        core.cancel(run_id=run_id, revision=int(revision), idempotency_key=key, request_digest=self._digest(key))


def main():
    parser = argparse.ArgumentParser()
    for name in ('docker-executable', 'docker-config', 'docker-host', 'journal', 'rpc-db'):
        parser.add_argument('--' + name, required=True)
    args = parser.parse_args()
    for path in (Path(args.journal), Path(args.rpc_db)):
        with path.open('x', encoding='utf-8'): pass
    probe = OfflineProbe(journal=ProbeJournal(Path(args.journal)), docker_executable=args.docker_executable,
        docker_config=args.docker_config, daemon_host=args.docker_host)
    config = rpc.Config(token='synthetic-local-token-' + 'x' * 32, db_path=Path(args.rpc_db), enabled=True,
        sandbox_policy=rpc.A1_DOCKER_POLICY, max_cpu_seconds=60, max_memory_mb=512, max_tool_calls=2,
        execution_timeout=30, duplicate_wait=1, source_root=Path(args.rpc_db).parent, data_path=Path(args.rpc_db).parent,
        service_uid=None, egress_policy='broker-only-v1', https_proxy='', a1_broker_enabled=True,
        a1_broker_client_config=Path(args.rpc_db).parent / 'synthetic-broker-config', a1_docker_enabled=True)
    store = DockerIdentityStore(Path(args.rpc_db))
    # RpcApplication must create rpc_run before experimental journal provisioning.
    # Initialise the RPC schema once; each case gets its own paired backend.
    bootstrap = rpc.RpcApplication(config)
    store.provision()
    evidence = {'schemaVersion': 1, 'syntheticCommonPreflightMocks': True, 'syntheticOnlineGrantBypass': True, 'fixtureOnly': True,
        'realA1Executed': False, 'a1CleanupProof': 'unknown', 'productionReady': False, 'cases': []}
    # Offline fixture exercises selector mechanics, never real grant handling.
    with patch.object(rpc, '_require_online_a1_grant'), patch.object(rpc, 'verify_source_lock'), \
         patch.object(rpc, '_configured_r_runtime', return_value=None), \
         patch.object(control_adapter, 'load_broker_client_config', return_value=object()):
        for case in ('success', 'cancel'):
            backend = SyntheticBackend(store, probe, Path(args.rpc_db), case)
            app = rpc.RpcApplication(config, docker_backend=backend)
            run_id = str(uuid.uuid4()); key = run_id + ':1'
            body = {'runId': run_id, 'revision': 1, 'inputHash': 'a' * 64,
                'budget': {'cpuSeconds': 10, 'memoryMb': 128, 'maxToolCalls': 1},
                'plan': {'planId': 'synthetic', 'pipelineId': 'synthetic', 'params': {}}}
            digest = rpc.canonical_digest(rpc.validate_request(body, key, config))
            outcome = []
            def execute(app=app, body=body, key=key, outcome=outcome):
                try: app.execute(body, key); outcome.append('unexpected_success')
                except rpc.RpcError as exc: outcome.append(exc.code)
                except Exception: outcome.append('unexpected_exception')
            thread = threading.Thread(target=execute, daemon=True)
            entry = {'case': case, 'runKey': key, 'outcome': 'unknown', 'dockerContainerRemoved': False}
            try:
                thread.start()
                if case == 'cancel':
                    # Wait for this exact backend driver to be installed and started.
                    import time
                    deadline = time.monotonic() + 8
                    while time.monotonic() < deadline:
                        with backend.core_lock: driver = getattr(backend, 'driver', None)
                        if driver is not None and driver.case == case and driver.started.wait(.05): break
                        if not thread.is_alive(): break
                    else: raise RuntimeError('fixture_start_timeout')
                    try: app.cancel(run_id, key)
                    except rpc.RpcError as exc: entry['cancelCode'] = exc.code
                thread.join(timeout=12)
                if thread.is_alive(): raise RuntimeError('fixture_thread_unknown')
                _, status = app.get_status(run_id, key)
                with backend.core_lock: driver = backend.driver
                entry.update(outcome=outcome[0] if outcome else 'unknown', rpcStatus=status['status'],
                    cleanupClaimed='cleanupVerified' in status, dockerContainerRemoved=bool(driver.removed),
                    started=driver.started.is_set(), exitCode=driver.exit_code)
            except Exception as exc:
                entry['errorType'] = type(exc).__name__
            finally:
                if thread.is_alive():
                    entry['threadStillAlive'] = True
                    # Do not reconcile while create/start is still in flight.
                    # Ask the paired RPC to persist cancellation on a bounded
                    # helper thread; preserve the private journal if blocked.
                    def request_cancel(app=app, run_id=run_id, key=key, digest=digest):
                        try: app.cancel(run_id, key, request_digest=digest)
                        except Exception: pass
                    threading.Thread(target=request_cancel, daemon=True).start()
                else:
                    with backend.core_lock: driver = getattr(backend, 'driver', None)
                    if driver is not None and not driver.removed:
                        try:
                            # Do not create an identity during recovery. First
                            # confirm an existing intent in the same RPC DB.
                            with closing(sqlite3.connect(args.rpc_db)) as db:
                                exists = db.execute('SELECT 1 FROM docker_identity WHERE run_key=?', (key,)).fetchone()
                            if exists:
                                identity, nonce = store.prepare_for_existing_run(key, digest, IMAGE_ID)
                                info = probe._inspect('container', identity.name)
                                cid = info.get('Id')
                                labels = (info.get('Config') or {}).get('Labels') or {}
                                if (nonce is None and isinstance(cid, str) and len(cid) == 64
                                        and all(c in '0123456789abcdef' for c in cid)
                                        and (identity.container_id is None or identity.container_id == cid)
                                        and info.get('Name') == '/' + identity.name
                                        and labels.get('org.bioagent.a1.owner') == identity.owner):
                                    if identity.container_id is None: store.bind_created(key, cid)
                                    driver.stop(identity, cid)
                                    entry['dockerContainerRemoved'] = bool(driver.removed)
                        except Exception:
                            entry['reconcileUnknown'] = True
            evidence['cases'].append(entry)
    print(json.dumps(evidence, sort_keys=True))
    return 0 if (len(evidence['cases']) == 2 and all(c.get('outcome') == 'execution_outcome_unknown'
        and c.get('rpcStatus') == 'execution_unknown' and c.get('cleanupClaimed') is False
        and c.get('dockerContainerRemoved') is True and c.get('started') is True for c in evidence['cases'])
        and evidence['cases'][0].get('exitCode') == 0
        and evidence['cases'][1].get('cancelCode') == 'execution_outcome_unknown') else 1

if __name__ == '__main__': raise SystemExit(main())
