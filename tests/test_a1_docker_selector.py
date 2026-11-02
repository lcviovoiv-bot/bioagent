from contextlib import closing
from dataclasses import replace
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
import rpc_server as rpc
import a1_control_adapter as adapter

class Backend:
    def __init__(self):
        self.preflight_calls = 0
        self.execute_calls = 0
        self.cancel_calls = []
        self.started = threading.Event()
        self.stop = threading.Event()
        self.block = False
    def preflight(self, _config): self.preflight_calls += 1
    def execute(self, _plan, _budget, _config, _run, _revision):
        self.execute_calls += 1
        self.started.set()
        if self.block: self.stop.wait(3)
        return {'status': 'completed', 'text': 'synthetic'}
    def cancel(self, key):
        self.cancel_calls.append(key)
        self.stop.set()

class SelectorTests(unittest.TestCase):
    def setUp(self):
        # These legacy tests exercise downstream RPC mechanics using synthetic
        # executors; separate gate tests run without this in-process patch.
        guard=patch.object(rpc,'_require_online_a1_grant',return_value=None)
        guard.start();self.addCleanup(guard.stop)
        self.path = Path(tempfile.mkdtemp(dir=os.environ.get('BIOAGENT_TEST_TMPDIR')))
        self.addCleanup(self.remove_temp)
        self.run_id = '00000000-0000-4000-8000-000000000101'
        self.key = self.run_id + ':1'
        self.body = {'runId': self.run_id, 'revision': 1, 'inputHash': 'a' * 64,
            'budget': {'cpuSeconds': 10, 'memoryMb': 128, 'maxToolCalls': 1},
            'plan': {'planId': 'p', 'pipelineId': 'p', 'params': {}}}
        self.config = rpc.Config(token='x' * 32, db_path=self.path / 'rpc.db', enabled=True,
            sandbox_policy=rpc.A1_DOCKER_POLICY, max_cpu_seconds=60, max_memory_mb=512,
            max_tool_calls=2, execution_timeout=30, duplicate_wait=1, source_root=self.path,
            data_path=self.path, service_uid=None, egress_policy='broker-only-v1', https_proxy='',
            a1_broker_enabled=True, a1_broker_client_config=self.path / 'broker.json')
        self.addCleanup(rpc._CANCELLED_KEYS.discard, self.key)
    def remove_temp(self):
        for name in ('rpc.db', 'rpc.db-journal', 'rpc.db-wal', 'rpc.db-shm'):
            (self.path / name).unlink(missing_ok=True)
        self.path.rmdir()
    def common_gates(self):
        return patch.multiple(rpc, verify_source_lock=Mock(), _configured_r_runtime=Mock(return_value=None))
    def test_default_off_and_absent_backend_never_execute(self):
        backend = Backend()
        app = rpc.RpcApplication(self.config, docker_backend=backend)
        with self.assertRaises(rpc.RpcError) as error: app.execute(self.body, self.key)
        self.assertEqual(error.exception.code, 'a1_docker_adapter_disabled')
        self.assertEqual(backend.execute_calls, 0)
        enabled = replace(self.config, a1_docker_enabled=True, db_path=self.path / 'other.db')
        absent = rpc.RpcApplication(enabled)
        with self.assertRaises(rpc.RpcError) as error: absent.execute(self.body, self.key)
        self.assertEqual(error.exception.code, 'docker_backend_not_registered')
        (self.path / 'other.db').unlink(missing_ok=True)
    def test_no_independent_preflight_executor_or_cancel_override(self):
        config = replace(self.config, a1_docker_enabled=True)
        for kwargs in ({'executor': lambda *_: {}}, {'preflight_fn': lambda _: None}, {'cancel_executor': lambda _: None}):
            with self.subTest(kwargs=list(kwargs)), self.assertRaises(ValueError):
                rpc.RpcApplication(config, docker_backend=Backend(), **kwargs)
        with self.assertRaises(ValueError):
            rpc.RpcApplication(replace(config, sandbox_policy=rpc.A1_BROKER_POLICY), docker_backend=Backend())
    def test_common_gates_and_scientific_input_never_bypassed(self):
        backend = Backend()
        cfg = replace(self.config, a1_docker_enabled=True, a1_data_enabled=True)
        app = rpc.RpcApplication(cfg, docker_backend=backend)
        with self.assertRaises(rpc.RpcError) as error: app.execute(self.body, self.key)
        self.assertEqual(error.exception.code, 'docker_scientific_input_adapter_unavailable')
        self.assertEqual(backend.preflight_calls, 0)
        self.assertEqual(backend.execute_calls, 0)
        with patch.dict(os.environ, {"BIOAGENT_A1_DOCKER_ENABLED": "0"}):
            self.assertEqual(rpc.Config.from_env().a1_docker_enabled, False)
    def test_positive_dispatch_reaches_paired_backend_but_never_claims_completion(self):
        backend = Backend()
        app = rpc.RpcApplication(replace(self.config, a1_docker_enabled=True), docker_backend=backend)
        with self.common_gates(), patch.object(adapter, 'load_broker_client_config', return_value=object()):
            with self.assertRaises(rpc.RpcError) as error: app.execute(self.body, self.key)
        self.assertEqual(error.exception.code, 'execution_outcome_unknown')
        self.assertEqual((backend.preflight_calls, backend.execute_calls), (1, 1))
        self.assertEqual(app.get_status(self.run_id, self.key)[1]['status'], 'execution_unknown')
    def test_backend_rpc_errors_and_fake_cleanup_proof_remain_unknown(self):
        for index, backend_error in enumerate((rpc.RpcError(502, 'private_backend_error'),
                                                rpc.RpcError(409, 'execution_cancelled', cleanup_verified=True), KeyboardInterrupt())):
            backend = Backend()
            def raise_error(*_args): raise backend_error
            backend.execute = raise_error
            config = replace(self.config, a1_docker_enabled=True, db_path=self.path / f'failure-{index}.db')
            app = rpc.RpcApplication(config, docker_backend=backend)
            try:
                with self.common_gates(), patch.object(adapter, 'load_broker_client_config', return_value=object()):
                    with self.assertRaises(rpc.RpcError) as error: app.execute(self.body, self.key)
                self.assertEqual(error.exception.code, 'execution_outcome_unknown')
                status = app.get_status(self.run_id, self.key)[1]
                self.assertEqual(status['status'], 'execution_unknown')
                self.assertNotIn('cleanupVerified', status)
            finally:
                for suffix in ('', '-wal', '-shm', '-journal'):
                    Path(str(config.db_path) + suffix).unlink(missing_ok=True)

    def test_cancel_is_dispatched_to_same_backend_and_no_cleanup_claim(self):
        backend = Backend(); backend.block = True
        app = rpc.RpcApplication(replace(self.config, a1_docker_enabled=True), docker_backend=backend)
        errors = []
        def execute():
            try: app.execute(self.body, self.key)
            except rpc.RpcError as exc: errors.append(exc.code)
        with self.common_gates(), patch.object(adapter, 'load_broker_client_config', return_value=object()):
            thread = threading.Thread(target=execute)
            thread.start()
            try:
                self.assertTrue(backend.started.wait(2))
                status, body = app.cancel(self.run_id, self.key)
                self.assertEqual((status, body), (202, {'status': 'cancellation_requested'}))
                thread.join(3)
                self.assertFalse(thread.is_alive())
            finally:
                backend.stop.set(); thread.join(3)
        self.assertEqual(backend.cancel_calls, [self.key])
        self.assertEqual(errors, ['execution_outcome_unknown'])
        self.assertEqual(app.get_status(self.run_id, self.key)[1]['status'], 'execution_unknown')
    def test_false_preflight_is_not_success(self):
        backend = Backend()
        backend.preflight = lambda _: False
        app = rpc.RpcApplication(replace(self.config, a1_docker_enabled=True), docker_backend=backend)
        with self.common_gates(), patch.object(adapter, 'load_broker_client_config', return_value=object()):
            with self.assertRaises(rpc.RpcError) as error: app.execute(self.body, self.key)
        self.assertEqual(error.exception.code, 'docker_backend_preflight_failed')
        self.assertEqual(backend.execute_calls, 0)

    def test_preflight_failure_never_dispatches(self):
        backend = Backend()
        def reject(_): raise RuntimeError('sensitive diagnostic')
        backend.preflight = reject
        app = rpc.RpcApplication(replace(self.config, a1_docker_enabled=True), docker_backend=backend)
        with self.common_gates(), patch.object(adapter, 'load_broker_client_config', return_value=object()):
            with self.assertRaises(rpc.RpcError) as error: app.execute(self.body, self.key)
        self.assertEqual(error.exception.code, 'docker_backend_preflight_failed')
        self.assertNotIn('sensitive', str(error.exception))
        self.assertEqual(backend.execute_calls, 0)

if __name__ == '__main__': unittest.main()
