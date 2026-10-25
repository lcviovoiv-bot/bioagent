"""RPC routing/state contracts only; mock backend is not Linux isolation evidence."""
import importlib.util
from contextlib import closing
import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('sandbox_rpc_contract', ROOT / 'services/biomni-worker/rpc_server.py')
rpc = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = rpc
spec.loader.exec_module(rpc)


class Error(Exception):
    def __init__(self, code):
        self.code = code


class SandboxRpcTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.config = rpc.Config(
            token='unit-test-only-token-with-more-than-32-characters', db_path=Path(self.temp.name) / 'rpc.db',
            enabled=False, sandbox_policy=rpc.TOOL_SANDBOX_POLICY, max_cpu_seconds=120,
            max_memory_mb=512, max_tool_calls=3, execution_timeout=30, duplicate_wait=1,
            source_root=Path(self.temp.name), data_path=Path(self.temp.name), service_uid=1000,
            egress_policy='deny-all-v1', https_proxy='', tool_sandbox_enabled=True)
        self.backend = SimpleNamespace(SandboxError=Error, SandboxConfig=lambda **kwargs: SimpleNamespace(**kwargs),
                                       preflight=Mock(), execute_reviewed=Mock(), cancel=Mock())
        self.patch = patch.object(rpc, '_SANDBOX_BACKEND', self.backend)
        self.patch.start()
        self.run_id = '4f519a5e-85fb-4ba0-9a7e-10fd2c33dc53'
        self.key = self.run_id + ':1'
        self.body = {'runId': self.run_id, 'revision': 1, 'inputHash': 'a' * 64,
                     'budget': {'cpuSeconds': 10, 'memoryMb': 128, 'maxToolCalls': 1},
                     'plan': {'planId': 'p', 'pipelineId': 'biogenius-v1', 'params': {
                         'execution': 'reviewed-upstream-tool', 'reviewedTool': 'find_restriction_sites',
                         'biomniArgs': {'dna_sequence': 'GAATTC', 'enzymes': ['EcoRI'], 'is_circular': False}}}}

    def tearDown(self):
        self.patch.stop()
        self.temp.cleanup()

    def test_separate_tool_enable_and_deny_network_policy(self):
        with patch.object(rpc, 'verify_source_lock'):
            rpc.preflight(self.config)
        self.backend.preflight.assert_called_once()
        self.assertFalse(self.config.enabled, 'full A1 remains disabled')
        from dataclasses import replace
        for config, code in [(replace(self.config, tool_sandbox_enabled=False), 'sandbox_tool_adapter_disabled'),
                             (replace(self.config, egress_policy='allowlisted-proxy-v1'), 'sandbox_network_policy_invalid')]:
            with self.assertRaises(rpc.RpcError) as error:
                rpc.preflight(config)
            self.assertEqual(error.exception.code, code)

    def test_missing_resource_delegation_never_invokes_tool(self):
        self.backend.preflight.side_effect = Error('sandbox_cgroup_unavailable')
        app = rpc.RpcApplication(self.config)
        with patch.object(rpc, 'verify_source_lock'), self.assertRaises(rpc.RpcError) as error:
            app.execute(self.body, self.key)
        self.assertEqual(error.exception.code, 'sandbox_cgroup_unavailable')
        self.backend.execute_reviewed.assert_not_called()
        with closing(app._connect()) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM rpc_run').fetchone()[0], 0)

    def test_real_dispatch_entry_passes_only_selected_tool_and_arguments(self):
        self.backend.execute_reviewed.return_value = {'text': '{"tool":"find_restriction_sites","result":{},"provenance":{}}', 'artifacts': []}
        app = rpc.RpcApplication(self.config, preflight_fn=lambda _: None)
        status, result = app.execute(self.body, self.key)
        self.assertEqual(status, 200)
        self.assertIn('find_restriction_sites', result['text'])
        args = self.backend.execute_reviewed.call_args.args
        self.assertEqual(args[0:2], ('find_restriction_sites', self.body['plan']['params']['biomniArgs']))
        self.assertEqual(args[-1], self.key)
        self.assertEqual(app.execute(self.body, self.key), (status, result))
        self.backend.execute_reviewed.assert_called_once()

    def test_full_a1_and_arbitrary_tools_never_fall_back(self):
        for params, code in [({'execution': 'a1', 'goal': 'test'}, 'a1_model_execution_requires_separate_broker'),
                             ({'execution': 'reviewed-upstream-tool', 'reviewedTool': 'os.system', 'biomniArgs': {}}, 'sandbox_tool_not_allowed')]:
            with self.assertRaises(rpc.RpcError) as error:
                rpc.execute_a1({'params': params}, self.body['budget'], self.config, self.run_id, 1)
            self.assertEqual(error.exception.code, code)
        self.backend.execute_reviewed.assert_not_called()

    def test_unconsumed_mount_fields_are_rejected(self):
        for field in ('stagedInputs', 'referenceMounts'):
            with self.assertRaises(rpc.RpcError) as error:
                rpc.validate_request({**self.body, field: [{'name': 'input'}]}, self.key, self.config)
            self.assertEqual(error.exception.code, 'input_staging_adapter_unavailable')

    def test_unproven_cleanup_is_persisted_unknown_never_retry_failed(self):
        self.backend.execute_reviewed.side_effect = Error('sandbox_cleanup_unverified')
        app = rpc.RpcApplication(self.config, preflight_fn=lambda _: None)
        for _ in range(2):
            with self.assertRaises(rpc.RpcError) as error:
                app.execute(self.body, self.key)
            self.assertEqual(error.exception.code, 'execution_outcome_unknown')
        self.backend.execute_reviewed.assert_called_once()
        with closing(app._connect()) as db:
            self.assertEqual(db.execute('SELECT status FROM rpc_run').fetchone()[0], 'execution_unknown')

    def test_cancel_calls_cgroup_backend_and_quarantines_cleanup_failure(self):
        app = rpc.RpcApplication(self.config, preflight_fn=lambda _: None)
        with closing(app._connect()) as db:
            db.execute("INSERT INTO rpc_run VALUES (?, 'digest', 'running', NULL, NULL, 0, 0)", (self.key,))
        self.backend.cancel.side_effect = Error('sandbox_cleanup_unverified')
        with self.assertRaises(rpc.RpcError) as error:
            app.cancel(self.run_id, self.key)
        self.assertEqual(error.exception.code, 'execution_outcome_unknown')
        self.backend.cancel.assert_called_once_with(self.key)
        with closing(app._connect()) as db:
            self.assertEqual(db.execute('SELECT status FROM rpc_run').fetchone()[0], 'execution_unknown')

    def test_only_proven_backend_cancel_becomes_cancelled(self):
        app = rpc.RpcApplication(self.config, preflight_fn=lambda _: None)
        def cancelled(*_args):
            self.assertEqual(app.cancel(self.run_id, self.key)[0], 202)
            raise Error('sandbox_cancelled')
        self.backend.execute_reviewed.side_effect = cancelled
        for _ in range(2):
            with self.assertRaises(rpc.RpcError) as error:
                app.execute(self.body, self.key)
            self.assertEqual(error.exception.code, 'execution_cancelled')
        self.backend.execute_reviewed.assert_called_once()
        with closing(app._connect()) as db:
            self.assertEqual(db.execute('SELECT status FROM rpc_run').fetchone()[0], 'cancelled')


if __name__ == '__main__':
    unittest.main()
