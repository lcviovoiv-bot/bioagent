"""Preflight output cannot authorize production, even with positive facts."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

FILE = Path(__file__).resolve().parents[1] / 'scripts/biomni-audit/tianhe-a1-preflight.py'
spec = importlib.util.spec_from_file_location('tianhe_preflight', FILE)
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class PreflightTests(unittest.TestCase):
    def test_every_positive_static_fact_still_cannot_enable_or_prove_execution(self):
        with mock.patch.dict(os.environ, {'SLURM_JOB_ID': '123', 'SLURMD_NODENAME': 'compute'}, clear=True), \
                mock.patch.object(probe.platform, 'machine', return_value='aarch64'), \
                mock.patch.object(probe.sys, 'version_info', (3, 11)), \
                mock.patch.object(probe.sys, 'platform', 'linux'), \
                mock.patch.object(probe.os, 'getuid', return_value=1000, create=True), \
                mock.patch.object(probe.shutil, 'which', return_value='/usr/bin/bwrap'), \
                mock.patch.object(probe, 'cgroup_inventory', return_value={'staticDelegateCandidate': True}), \
                mock.patch.object(probe, 'probe_gateway', return_value={'reachable': True}):
            result = probe.collect('/delegate', 'https://broker.invalid/health')
        self.assertTrue(result['capabilityPreflightPassed'])
        self.assertFalse(result['productionEnabled'])
        self.assertFalse(result['executionVerified'])
        self.assertEqual(len(result['unverifiedProductionGates']), 9)

    def test_login_node_old_python_and_missing_delegate_remain_blocked(self):
        with mock.patch.dict(os.environ, {}, clear=True), \
                mock.patch.object(probe.sys, 'version_info', (3, 8)):
            result = probe.collect()
        self.assertFalse(result['capabilityPreflightPassed'])
        for key in ['python311Plus', 'slurmComputeAllocation', 'cgroupDelegateCandidate', 'gatewayTlsReachable']:
            self.assertIn(key, result['blockedReasons'])

    def test_gateway_credentials_query_fragment_and_plain_http_never_reach_transport(self):
        with mock.patch.object(probe, 'build_opener') as connect:
            for url in ['http://broker.invalid', 'https://user:secret@broker.invalid',
                        'https://broker.invalid/?token=secret', 'https://broker.invalid/#secret']:
                with self.assertRaises(ValueError):
                    probe.probe_gateway(url)
            connect.assert_not_called()

    def test_gateway_errors_do_not_leak_exception_or_credentials(self):
        with mock.patch.object(probe, 'build_opener') as connect:
            connect.return_value.open.side_effect = OSError('synthetic-private-error-text')
            result = probe.probe_gateway('https://broker.invalid/health')
        self.assertFalse(result['reachable'])
        self.assertNotIn('synthetic-private-error-text', json.dumps(result))

    def test_partial_cgroup_interfaces_are_not_a_delegate(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'cgroup.controllers').write_text('cpu memory pids')
            self.assertFalse(probe.cgroup_inventory(root)['staticDelegateCandidate'])


if __name__ == '__main__':
    unittest.main()
