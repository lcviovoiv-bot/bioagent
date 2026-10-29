"""Scientific RPC contracts; no Linux isolation claim is made here."""
import importlib.util
import base64
import hashlib
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import urllib.error
import urllib.request
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('scientific_rpc_contract', ROOT / 'services/biomni-worker/rpc_server.py')
rpc = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = rpc
spec.loader.exec_module(rpc)


class ScientificRpcTests(unittest.TestCase):
    def setUp(self):
        self.config = rpc.Config(
            token='test-only-token-that-is-long-enough-to-pass-validation', db_path=Path('/tmp/rpc.sqlite'),
            enabled=True, sandbox_policy=rpc.A1_BROKER_POLICY, max_cpu_seconds=30,
            max_memory_mb=1024, max_tool_calls=4, execution_timeout=30, duplicate_wait=1,
            source_root=Path('/source'), data_path=Path('/private/data'), service_uid=1000,
            egress_policy='broker-only-v1', https_proxy='', a1_broker_enabled=True,
            a1_broker_client_config=Path('/private/client.json'), a1_data_enabled=True)
        self.run_id = '4f519a5e-85fb-4ba0-9a7e-10fd2c33dc53'
        self.body = {'runId': self.run_id, 'revision': 1, 'inputHash': 'a' * 64,
                     'budget': {'cpuSeconds': 2, 'memoryMb': 128, 'maxToolCalls': 1},
                     'plan': {'planId': 'p', 'pipelineId': 'p', 'params': {'execution': 'a1', 'goal': 'analyze'}}}

    def test_scientific_mode_requires_context_and_rejects_reference_paths(self):
        with self.assertRaisesRegex(rpc.RpcError, 'scientific_input_context_required'):
            rpc.validate_request(self.body, self.run_id + ':1', self.config)
        with self.assertRaisesRegex(rpc.RpcError, 'input_staging_adapter_unavailable'):
            rpc.validate_request({**self.body, 'referenceMounts': [{'path': '/etc'}]}, self.run_id + ':1', self.config)

    def test_empty_frozen_context_is_digest_bound(self):
        body = {**self.body, 'stagedInputs': {'runId': self.run_id, 'revision': 1, 'inputHash': 'a' * 64,
                'ownerId': 'owner', 'projectId': 'project', 'inputs': []}, 'inputReceipts': []}
        clean = rpc.validate_request(body, self.run_id + ':1', self.config)
        self.assertEqual(clean['stagedInputs']['inputs'], [])
        self.assertEqual(clean['inputReceipts'], [])
        wire = {'runId': self.run_id, 'inputHash': 'a' * 64, 'revision': 1,
                'budget': body['budget'], 'plan': body['plan'], 'stagedInputs': body['stagedInputs'], 'inputReceipts': []}
        self.assertEqual(rpc.canonical_digest(clean), rpc.canonical_digest(wire))

    def test_nonempty_receipt_file_id_and_snapshot_match_the_canonical_wire(self):
        sys.path.insert(0, str(ROOT / 'services/biomni-worker'))
        from input_vault import InputVault
        identity = {'runId': self.run_id, 'revision': 1, 'inputHash': 'a' * 64, 'ownerId': 'owner',
                    'projectId': 'project', 'fileId': 'airway', 'name': 'airway.RData',
                    'sha256': 'b' * 64, 'sizeBytes': 123}
        receipt = {'fileId': 'airway', 'receiptId': '8b814b72-7701-4f19-877a-0dcc938ff533',
                   'identityDigest': InputVault._identity_digest(identity)}
        staged = {'runId': self.run_id, 'revision': 1, 'inputHash': 'a' * 64,
                  'ownerId': 'owner', 'projectId': 'project', 'inputs': [identity]}
        body = {**self.body, 'stagedInputs': staged, 'inputReceipts': [receipt],
                'plan': {**self.body['plan'], 'params': {'execution': 'a1', 'goal': 'analyze', 'inputFileIds': ['airway']}}}
        clean = rpc.validate_request(body, self.run_id + ':1', self.config)
        wire = {'runId': self.run_id, 'inputHash': 'a' * 64, 'revision': 1, 'budget': body['budget'],
                'plan': body['plan'], 'stagedInputs': staged, 'inputReceipts': [receipt]}
        self.assertEqual(rpc.canonical_digest(clean), rpc.canonical_digest(wire))
        self.assertEqual(clean['inputReceipts'][0]['fileId'], 'airway')

    def test_private_vault_identity_never_leaves_rpc_response(self):
        value = {'text': 'ok', 'artifacts': [{'uri': 'opaque', 'name': 'x.tsv', '_vaultIdentity': {'ownerId': 'owner'}}]}
        public = rpc._public_response(value)
        self.assertNotIn('_vaultIdentity', public['artifacts'][0])
        self.assertIn('_vaultIdentity', value['artifacts'][0])

    def test_non_scientific_modes_keep_staging_closed(self):
        from dataclasses import replace
        config = replace(self.config, a1_data_enabled=False)
        body = {**self.body, 'stagedInputs': {'inputs': []}, 'inputReceipts': []}
        with self.assertRaisesRegex(rpc.RpcError, 'input_staging_adapter_unavailable'):
            rpc.validate_request(body, self.run_id + ':1', config)

    @unittest.skipUnless(os.name == 'posix', 'vault requires Linux dirfd/no-follow semantics')
    def test_authenticated_http_input_upload_and_artifact_download(self):
        from dataclasses import replace
        import os
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            config = replace(self.config, db_path=root / 'rpc.sqlite', data_path=root / 'private-data')
            app = rpc.RpcApplication(config, preflight_fn=lambda _: None)
            server = ThreadingHTTPServer(('127.0.0.1', 0), rpc.make_handler(app))
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            base = f'http://127.0.0.1:{server.server_address[1]}'
            payload = b'approved-airway-input'
            identity = {'runId': self.run_id, 'revision': 1, 'inputHash': 'a' * 64, 'ownerId': 'owner',
                        'projectId': 'project', 'fileId': 'airway', 'name': 'airway.RData',
                        'sha256': hashlib.sha256(payload).hexdigest(), 'sizeBytes': len(payload)}
            metadata = base64.b64encode(json.dumps(identity, separators=(',', ':')).encode()).decode()
            headers = {'Authorization': f'Bearer {config.token}', 'Content-Length': str(len(payload)),
                       'X-Biogenius-Input-Metadata': metadata, 'Content-Type': 'application/octet-stream'}
            try:
                request = urllib.request.Request(f'{base}/v1/approved-runs/{self.run_id}/inputs/1/airway',
                                                 data=payload, headers=headers, method='POST')
                with urllib.request.urlopen(request) as response:
                    self.assertEqual(response.status, 200)
                    uploaded = json.loads(response.read())
                self.assertEqual(len(uploaded['receiptId']), 36)

                context = {'runId': self.run_id, 'revision': 1, 'inputHash': 'a' * 64,
                           'ownerId': 'owner', 'projectId': 'project'}
                export_dir = root / 'exports'
                export_dir.mkdir(mode=0o700)
                artifact_bytes = b'gene_id\tvalue\nG1\t7\n'
                (export_dir / 'summary.tsv').write_bytes(artifact_bytes)
                os.chmod(export_dir / 'summary.tsv', 0o600)
                descriptor = app._scientific_store().publish(context, [{
                    'name': 'summary.tsv', 'mime': 'text/tab-separated-values', 'size': len(artifact_bytes),
                    'sha256': hashlib.sha256(artifact_bytes).hexdigest(), 'path': str(export_dir / 'summary.tsv')
                }], export_dir, ['summary.tsv'])[0]
                with app._connect() as db:
                    db.execute("INSERT INTO rpc_run (idempotency_key, request_digest, status, response_json, error_code, started_at, updated_at) VALUES (?, ?, 'completed', ?, NULL, 0, 0)",
                               (self.run_id + ':1', 'digest', json.dumps({'artifacts': [descriptor]})))
                _, receipt_id, artifact_digest = descriptor['uri'].split(':')
                download = urllib.request.Request(
                    f'{base}/v1/approved-runs/{self.run_id}/artifacts/1/{receipt_id}',
                    headers={'Authorization': f'Bearer {config.token}', 'X-Biogenius-Artifact-Digest': artifact_digest})
                with urllib.request.urlopen(download) as response:
                    self.assertEqual(response.headers['Content-Type'], 'text/tab-separated-values')
                    self.assertEqual(response.read(), artifact_bytes)
            finally:
                server.shutdown()
                thread.join(timeout=2)
                server.server_close()


if __name__ == '__main__':
    unittest.main()
