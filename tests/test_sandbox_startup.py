"""Configuration/startup contracts; mocks do not certify Linux isolation."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from dataclasses import replace
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services/biomni-worker"))
import sandbox_backend as backend
import rpc_server as rpc


class FixedToolStartupTests(unittest.TestCase):
    def config(self, **values):
        return backend.SandboxConfig(cgroup_root=None, source_root=Path('/missing'),
                                     python_executable=Path('/missing/python'),
                                     runtime_root=None, **values)

    def success(self):
        lock = json.loads(Path(backend.__file__).with_name('SOURCE.lock.json').read_text())
        return {'status': 'completed', 'completed': True, 'text': json.dumps({
            'tool': 'find_restriction_sites',
            'result': {'restriction_sites': {'EcoRI': {'sites': [2]}}},
            'provenance': {'execution': 'reviewed-upstream-function-child',
                           'sourceSha256': lock['files']['biomni/tool/molecular_biology.py']}})}

    def test_invalid_mode_rejected_before_cgroup_access(self):
        for value in ('', 'auto', True, None, ['private']):
            with self.subTest(value=value), mock.patch.object(backend, '_cgroup_root') as root:
                with self.assertRaisesRegex(backend.SandboxError, 'sandbox_proc_mode_invalid'):
                    backend.preflight(self.config(proc_mode=value))
                root.assert_not_called()

    def test_empty_mode_changes_only_one_argv_token(self):
        with tempfile.TemporaryDirectory() as tmp:
            runtime = Path(tmp) / 'runtime'
            cfg = replace(self.config(), runtime_root=runtime,
                          python_executable=runtime / 'bin/python')
            with mock.patch.object(backend, '_bwrap_executable', return_value='/usr/bin/bwrap'):
                private, data = backend._mount_command(cfg, b'')
                empty, empty_data = backend._mount_command(replace(cfg, proc_mode='empty'), b'')
            index = private.index('--proc')
            self.assertEqual(private.count('--proc'), 1)
            self.assertEqual(private[index + 1], '/proc')
            private[index] = '--dir'
            self.assertEqual(empty, private)
            self.assertEqual(data, empty_data)

    def test_a1_cannot_use_fixed_tool_empty_mode(self):
        cfg = replace(rpc.Config.from_env(), sandbox_policy=rpc.A1_BROKER_POLICY,
                      sandbox_proc_mode='empty')
        with self.assertRaisesRegex(rpc.RpcError, 'sandbox_proc_mode_policy_invalid'):
            rpc.tool_sandbox_config(cfg)

    def test_fixed_tool_mode_comes_from_operator_configuration(self):
        with mock.patch.dict(os.environ, {'BIOMNI_TOOL_PROC_MODE': 'empty'}):
            cfg = replace(rpc.Config.from_env(), sandbox_policy=rpc.TOOL_SANDBOX_POLICY)
        self.assertEqual(rpc.tool_sandbox_config(cfg).proc_mode, 'empty')

    def test_probe_is_bounded_unique_and_checks_provenance(self):
        with mock.patch.object(backend, 'preflight'), mock.patch.object(
                backend, 'execute_reviewed', return_value=self.success()) as execute:
            for _ in range(2):
                report = backend.verify_fixed_tool_startup(self.config())
                self.assertTrue(report['runtimeProbePassed'])
                self.assertFalse(report['independentDiskQuota'])
            first, second = execute.call_args_list
            self.assertNotEqual(first.args[4], second.args[4])
            self.assertEqual(first.args[2], {'cpuSeconds': 6, 'memoryMb': 192, 'maxToolCalls': 1})
            self.assertLessEqual(first.args[3].timeout_seconds, 10)
            self.assertLessEqual(first.args[3].max_pids, 16)
        for bad in ({'text': '{}'}, {'status': 'failed'}, {'completed': False}):
            with mock.patch.object(backend, 'preflight'), mock.patch.object(
                    backend, 'execute_reviewed', return_value={**self.success(), **bad}):
                with self.assertRaisesRegex(backend.SandboxError, 'sandbox_startup_result_invalid'):
                    backend.verify_fixed_tool_startup(self.config())

    def test_failed_probe_never_binds_listener(self):
        cfg = replace(rpc.Config.from_env(), token='x'*40,
                      sandbox_policy=rpc.TOOL_SANDBOX_POLICY)
        for code in ('sandbox_tool_failed', 'sandbox_cleanup_unverified'):
            with mock.patch.object(rpc.Config, 'from_env', return_value=cfg), \
                 mock.patch.object(rpc, 'preflight'), \
                 mock.patch.object(rpc, 'sandbox_backend', return_value=backend), \
                 mock.patch.object(backend, 'verify_fixed_tool_startup', side_effect=backend.SandboxError(code)), \
                 mock.patch.object(rpc, 'ThreadingHTTPServer') as listener:
                with self.assertRaisesRegex(backend.SandboxError, code):
                    rpc.serve()
                listener.assert_not_called()

    def test_wrong_source_or_execution_provenance_refuses_startup(self):
        for field, value in [('sourceSha256', '0'*64), ('execution', 'simulated')]:
            result = self.success()
            observed = json.loads(result['text'])
            observed['provenance'][field] = value
            result['text'] = json.dumps(observed)
            with mock.patch.object(backend, 'preflight'), mock.patch.object(
                    backend, 'execute_reviewed', return_value=result):
                with self.assertRaisesRegex(backend.SandboxError, 'sandbox_startup_result_invalid'):
                    backend.verify_fixed_tool_startup(self.config())

    def test_request_cannot_override_operator_mode(self):
        cfg = replace(rpc.Config.from_env(), sandbox_policy=rpc.TOOL_SANDBOX_POLICY,
                      sandbox_proc_mode='private')
        run_id = '4f519a5e-85fb-4ba0-9a7e-10fd2c33dc53'
        body = {'runId': run_id, 'revision': 1, 'inputHash': 'a'*64,
                'proc_mode': 'empty', 'sandbox_proc_mode': 'empty',
                'budget': {'cpuSeconds': 1, 'memoryMb': 64, 'maxToolCalls': 1},
                'plan': {'planId': 'p', 'pipelineId': 'biogenius-v1',
                         'params': {'proc_mode': 'empty'}}}
        validated = rpc.validate_request(body, run_id + ':1', cfg)
        self.assertNotIn('sandbox_proc_mode', validated)
        self.assertNotIn('proc_mode', validated)
        self.assertEqual(rpc.tool_sandbox_config(cfg).proc_mode, 'private')


if __name__ == '__main__':
    unittest.main()
