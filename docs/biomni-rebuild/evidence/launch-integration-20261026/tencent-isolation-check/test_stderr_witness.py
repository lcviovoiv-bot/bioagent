"""Local fake streams only; never starts a process, namespace or remote unit."""
import hashlib
import ast
import importlib.util
import io
import json
from pathlib import Path
import sys
import threading
from types import SimpleNamespace
import unittest

BUNDLE = Path('E:/ResDomain/outputs/biomni-isolation-check-c0465ef9-r3')
sys.path.insert(0, str(BUNDLE / 'code/services/biomni-worker'))
import sandbox_backend
spec = importlib.util.spec_from_file_location('r3_probe', BUNDLE / 'probe.py')
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class StderrWitnessTests(unittest.TestCase):
    def test_r3_changes_only_probe_observation_and_manifest_not_boundaries(self):
        r2 = BUNDLE.with_name('biomni-isolation-check-c0465ef9-r2')
        changed = sorted(path.relative_to(r2).as_posix() for path in r2.rglob('*')
            if path.is_file() and path.read_bytes() != (BUNDLE / path.relative_to(r2)).read_bytes())
        self.assertEqual(changed, ['probe.py', 'source-manifest.json'])
        original = ast.parse((r2 / 'probe.py').read_text(encoding='utf-8'))
        diagnostic = ast.parse((BUNDLE / 'probe.py').read_text(encoding='utf-8'))
        def fixed_call(tree):
            return [ast.dump(node) for node in ast.walk(tree) if isinstance(node, ast.Call)
                    and isinstance(node.func, ast.Attribute) and node.func.attr == 'execute_reviewed']
        self.assertEqual(fixed_call(original), fixed_call(diagnostic))
        self.assertEqual(len(fixed_call(diagnostic)), 1)
        self.assertEqual(hashlib.sha256((BUNDLE / 'biogenius-isolation-check-c0465ef9.service').read_bytes()).hexdigest(),
                         'b329e34e3194e4651dd16383f0479b659ec88258e7d747a41e8e7662df3f4800')
        manifest = json.loads((BUNDLE / 'source-manifest.json').read_bytes())
        for relative, expected in manifest['files'].items():
            self.assertEqual(hashlib.sha256((BUNDLE / relative).read_bytes()).hexdigest(), expected)

    def make(self, stderr, stdout=None, drain=sandbox_backend._drain):
        process = SimpleNamespace(stderr=stderr, stdout=stdout, returncode=1)
        backend = SimpleNamespace(_LOCK=threading.RLock(),
            _LEASES={'fixed':SimpleNamespace(process=process)}, _drain=drain)
        witness = probe.FixedChildStderrWitness(backend, 'fixed')
        witness.install()
        self.addCleanup(witness.restore)
        return backend, witness

    def test_captures_same_bounded_stderr_and_never_stdout(self):
        stderr, stdout = io.BytesIO(b'bwrap: synthetic startup failure\n'), io.BytesIO(b'not captured')
        backend, witness = self.make(stderr, stdout)
        out_chunks, err_chunks = [], []
        overflow = threading.Event()
        backend._drain(stdout, 65536, out_chunks, overflow)
        self.assertFalse(witness.snapshot()['stderrObserved'])
        backend._drain(stderr, 65536, err_chunks, overflow)
        self.assertEqual(err_chunks, [b'bwrap: synthetic startup failure\n'])
        self.assertEqual(out_chunks, [b'not captured'])
        report = witness.snapshot()
        self.assertTrue(report['stderrDrainFinished'])
        self.assertEqual(report['processReturnCode'], 1)
        self.assertEqual(report['stderrUtf8'], 'bwrap: synthetic startup failure\n')
        self.assertFalse(report['stdoutCaptured'])
        self.assertFalse(overflow.is_set())
        witness.restore()
        self.assertIs(backend._drain, sandbox_backend._drain)

    def test_diagnostic_cap_does_not_change_backend_overflow_or_retention(self):
        stderr = io.BytesIO(b'x' * 70000)
        backend, witness = self.make(stderr)
        chunks, overflow = [], threading.Event()
        backend._drain(stderr, 65536, chunks, overflow)
        self.assertTrue(overflow.is_set())
        self.assertEqual(sum(map(len, chunks)), 65536)
        report = witness.snapshot()
        self.assertEqual(report['backendRetainedStderrBytes'], 65536)
        self.assertEqual(report['diagnosticBytes'], 4096)
        self.assertTrue(report['diagnosticTruncated'])
        self.assertEqual(report['diagnosticSha256'], hashlib.sha256(b'x' * 4096).hexdigest())

    def test_original_drain_failure_propagates_and_does_not_claim_finished(self):
        def fail(stream, limit, chunks, overflow):
            chunks.append(b'partial')
            raise OSError('synthetic read failure')
        stderr = io.BytesIO()
        backend, witness = self.make(stderr, drain=fail)
        with self.assertRaises(OSError): backend._drain(stderr, 65536, [], threading.Event())
        self.assertFalse(witness.snapshot()['stderrDrainFinished'])
        self.assertEqual(witness.snapshot()['stderrUtf8'], 'partial')


if __name__ == '__main__': unittest.main()
