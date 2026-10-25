"""Custody tests on real private files; no model, network or production state."""
import hashlib
import io
import os
from pathlib import Path
import sys
import tempfile
import unittest
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'biomni-worker'))
from scientific_data import LimitedBody, ScientificDataError, ScientificDataStore, normalize_context, output_names


class ScientificDataTests(unittest.TestCase):
    def setUp(self):
        self.context = dict(runId=str(uuid.uuid4()), revision=2, inputHash='a' * 64,
                            ownerId='owner', projectId='project', inputs=[])

    def test_http_body_does_not_consume_the_next_request(self):
        stream = io.BytesIO(b'abcNEXT')
        body = LimitedBody(stream, 3)
        self.assertEqual(body.read(65536), b'abc')
        self.assertEqual(body.read(1), b'')
        self.assertEqual(stream.read(), b'NEXT')

    def test_context_is_exact_and_bound_to_selection_and_revision(self):
        identity = {**{k: v for k, v in self.context.items() if k != 'inputs'},
                    'fileId': 'counts', 'name': 'counts.tsv', 'sizeBytes': 3, 'sha256': 'b' * 64}
        context = {**self.context, 'inputs': [identity]}
        params = {'inputFileIds': ['counts']}
        self.assertEqual(normalize_context(context, context['runId'], 2, 'a' * 64, params), context)
        for altered, revision, selected in (({**context, 'hostPath': '/etc'}, 2, params),
                                            (context, 3, params), (context, 2, {}),
                                            ({**context, 'inputs': [{**identity, 'ownerId': 'other'}]}, 2, params)):
            with self.assertRaises(ScientificDataError):
                normalize_context(altered, context['runId'], revision, 'a' * 64, selected)

    def test_output_selection_rejects_paths_and_unsupported_extensions(self):
        self.assertEqual(output_names({}), [])
        self.assertEqual(output_names({'outputFiles': ['summary.tsv']}), ['summary.tsv'])
        for names in (['../summary.tsv'], ['raw.RData'], ['x.tsv', 'x.tsv']):
            with self.assertRaises(ScientificDataError):
                output_names({'outputFiles': names})

    @unittest.skipUnless(os.name == 'posix', 'requires POSIX ownership and dir_fd')
    def test_uploaded_input_and_exported_output_use_opaque_bound_receipts(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            store = ScientificDataStore(root / 'private')
            data = b'gene\tvalue\nA\t2\n'
            identity = {**{k: v for k, v in self.context.items() if k != 'inputs'},
                        'fileId': 'counts', 'name': 'counts.tsv', 'sizeBytes': len(data),
                        'sha256': hashlib.sha256(data).hexdigest()}
            receipt = store.upload(identity, io.BytesIO(data + b'NEXT'), len(data))
            resolved = store.resolve({**self.context, 'inputs': [identity]}, [receipt])
            self.assertEqual(next(iter(resolved.values()))[0].read_bytes(), data)
            exports = root / 'exports'
            exports.mkdir(mode=0o700)
            output = exports / 'summary.tsv'
            output.write_bytes(data)
            artifact = dict(name=output.name, mime='text/tab-separated-values', size=len(data),
                            sha256=identity['sha256'], path=str(output))
            published = store.publish(self.context, [artifact], exports, ['summary.tsv'])
            self.assertNotIn('path', published[0])
            _, receipt_id, digest = published[0]['uri'].split(':')
            with store.open_artifact(self.context['runId'], 2, published[0], receipt_id, digest) as stream:
                self.assertEqual(stream.read(), data)
            with self.assertRaises(ScientificDataError):
                store.open_artifact(str(uuid.uuid4()), 2, published[0], receipt_id, digest)
            with self.assertRaises(ScientificDataError):
                store.publish(self.context, [{**artifact, 'path': '/etc/passwd'}], exports, ['summary.tsv'])

    @unittest.skipUnless(os.name == 'posix', 'requires POSIX ownership and dir_fd')
    def test_export_refuses_symlinks_and_hardlinks(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            store = ScientificDataStore(root / 'private')
            exports = root / 'exports'
            exports.mkdir(mode=0o700)
            original = root / 'original'
            original.write_bytes(b'abc')
            artifact = dict(name='summary.tsv', mime='text/tab-separated-values', size=3,
                            sha256=hashlib.sha256(b'abc').hexdigest(), path=str(exports / 'summary.tsv'))
            (exports / 'summary.tsv').symlink_to(original)
            with self.assertRaises(ScientificDataError):
                store.publish(self.context, [artifact], exports, ['summary.tsv'])
            (exports / 'summary.tsv').unlink()
            os.link(original, exports / 'summary.tsv')
            with self.assertRaises(ScientificDataError):
                store.publish(self.context, [artifact], exports, ['summary.tsv'])


if __name__ == '__main__':
    unittest.main()
