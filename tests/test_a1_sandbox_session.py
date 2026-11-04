"""Decision and framing tests; Linux resource acceptance is a separate live check."""
from __future__ import annotations

import hashlib
import io
import json
import os
try:
    import fcntl
except ImportError:
    fcntl = None
from pathlib import Path, PurePosixPath
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services/biomni-worker"))
import a1_sandbox_payload as payload
import a1_sandbox_session as session
import sandbox_backend as backend


class A1SandboxSessionTests(unittest.TestCase):
    def test_r_prefix_mirror_binds_only_the_operator_runtime_readonly(self):
        root = PurePosixPath('/opt/biogenius-acceptance-20261026/r-runtime')
        self.assertEqual(session._r_original_prefix_args(root), [
            '--dir', '/opt', '--dir', '/opt/biogenius-acceptance-20261026',
            '--ro-bind', str(root), str(root)])
        for path in ('/', '/opt', '/etc/private', '/home/user/r', '/runtime/private', '/opt/../root'):
            with self.assertRaises(session.SessionError):
                session._r_original_prefix_args(PurePosixPath(path))

    def test_external_scientific_process_has_bounded_threads_and_no_parent_credentials(self):
        import io
        process = mock.Mock()
        process.stdout = io.BytesIO(b'observed')
        process.stderr = io.BytesIO(b'')
        process.wait.return_value = 0
        with mock.patch.object(payload.subprocess, 'Popen', return_value=process) as start:
            self.assertEqual(payload._run_external(['/r-runtime/bin/Rscript', '-e'], 'print(1)'), 'observed')
        env = start.call_args.kwargs['env']
        self.assertEqual(env['OMP_NUM_THREADS'], '1')
        self.assertEqual(env['OPENBLAS_NUM_THREADS'], '1')
        self.assertEqual(env['MKL_NUM_THREADS'], '1')
        self.assertNotIn('OPENAI_API_KEY', env)
        # stdout and stderr are drained through separate pipes.
        self.assertIs(start.call_args.kwargs['stderr'], payload.subprocess.PIPE)
        with mock.patch.object(payload, '_run_external', return_value='observed') as execute:
            frame = json.dumps({'id': 'bash-r', 'language': 'bash', 'code': 'echo "$BIOMNI_RSCRIPT"'}).encode()
            payload._request(frame, {}, '/r-runtime/bin/Rscript')
        self.assertEqual(execute.call_args.kwargs, {'r_runtime': True, 'rscript': '/r-runtime/bin/Rscript'})

    def test_input_is_sealed_snapshot_and_later_source_changes_cannot_change_mount(self):
        if not hasattr(os, "memfd_create") or fcntl is None or not hasattr(fcntl, "F_GET_SEALS"):
            self.skipTest("Linux sealed memfd required")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "counts.tsv"
            original = b"sample\tcount\nA\t1\n"
            path.write_bytes(original)
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            fd = session._snapshot_input("airway_counts", path, digest)
            try:
                path.write_bytes(b"sample\tcount\nA\t9\n")
                os.lseek(fd, 0, os.SEEK_SET)
                self.assertEqual(os.read(fd, 4096), original)
                actual_seals = fcntl.fcntl(fd, fcntl.F_GET_SEALS)
                needed = fcntl.F_SEAL_SEAL | fcntl.F_SEAL_SHRINK | fcntl.F_SEAL_GROW | fcntl.F_SEAL_WRITE
                self.assertEqual(actual_seals & needed, needed)
                with self.assertRaises(OSError):
                    os.write(fd, b"overwrite")
            finally:
                os.close(fd)

    def test_input_snapshot_rejects_hash_mismatch_and_symlink(self):
        if not hasattr(os, "memfd_create") or fcntl is None:
            self.skipTest("Linux sealed memfd required")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "counts.tsv"
            path.write_bytes(b"sample\tcount\nA\t1\n")
            with self.assertRaisesRegex(session.SessionError, "a1_input_hash_mismatch"):
                session._snapshot_input("airway_counts", path, "0" * 64)
            link = Path(directory) / "link.tsv"
            link.symlink_to(path)
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            with self.assertRaisesRegex(session.SessionError, "a1_input_unavailable"):
                session._safe_input_config("airway_counts", (link, digest))
            for alias in ("../counts", "/host/file", "x" * 65):
                with self.subTest(alias=alias), self.assertRaisesRegex(session.SessionError, "a1_input_alias_invalid"):
                    session._safe_input_config(alias, (path, digest))

    def test_input_mutation_during_copy_is_detected(self):
        if not hasattr(os, "memfd_create") or fcntl is None:
            self.skipTest("Linux sealed memfd required")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "input.txt"
            original = b"A" * (2 * 1024 * 1024)
            path.write_bytes(original)
            digest = hashlib.sha256(original).hexdigest()
            original_read = os.read
            changed = False
            def mutate_after_read(fd, size):
                nonlocal changed
                block = original_read(fd, size)
                if block and not changed:
                    changed = True
                    with path.open("r+b") as stream:
                        stream.seek(1024 * 1024)
                        stream.write(b"B" * 1024 * 1024)
                return block
            with mock.patch.object(session.os, "read", side_effect=mutate_after_read):
                with self.assertRaises(session.SessionError) as error:
                    session._snapshot_input("test", path, digest)
                self.assertIn(error.exception.code, {"a1_input_changed_during_snapshot", "a1_input_hash_mismatch"})

    def test_bwrap_receives_only_fd_backed_input_bind(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "source"; source.mkdir()
            runtime = root / "runtime"; (runtime / "bin").mkdir(parents=True)
            lock = root / "SOURCE.lock.json"; lock.write_text("{}")
            sandbox = backend.SandboxConfig(root / "cg", source, runtime / "bin/python", runtime)
            config = session.SessionConfig(sandbox, lock, {"input1": (root / "data.bin", "0" * 64)})
            with mock.patch.object(session.shutil, "which", return_value="/usr/bin/bwrap"), \
                 mock.patch.object(backend, "_safe_path", side_effect=lambda value: Path(value)), \
                 mock.patch("a1_executor.verify_source_lock"), \
                 mock.patch.object(session.os.path, "exists", return_value=False):
                command = session._mount_command(config, {"input1": 73})
            index = command.index("--ro-bind-data")
            self.assertEqual(command[index + 1:index + 3], ["73", "/inputs/input1"])
            self.assertNotIn(str(root / "data.bin"), command)
            self.assertIn("--unshare-net", command)

    def test_payload_rejects_bad_or_oversized_frames_before_execution(self):
        namespace = {"__builtins__": __builtins__}
        for frame in (b"[]", b'{"id":"x","language":"python","code":"print(1)","hostPath":"/"}', b"\xff"):
            with self.subTest(frame=frame):
                result = payload._request(frame, namespace, None)
                self.assertFalse(result["ok"])
                self.assertIn(result["error"], {"ValueError", "UnicodeDecodeError"})
        self.assertEqual(namespace.keys(), {"__builtins__"})
        result = payload._request(b" " * (payload.MAX_FRAME_BYTES + 1), namespace, None)
        self.assertEqual(result["error"], "ValueError")

    def test_payload_language_is_fixed_and_r_requires_configured_runtime(self):
        frame = json.dumps({"id": "r-1", "language": "r", "code": "print(1)"}).encode()
        result = payload._request(frame, {"__builtins__": __builtins__}, None)
        self.assertEqual(result, {"id": "r-1", "ok": False, "error": "ValueError"})
        for language in ("node", "shell", "url"):
            frame = json.dumps({"id": "x", "language": language, "code": "pass"}).encode()
            self.assertFalse(payload._request(frame, {"__builtins__": __builtins__}, None)["ok"])

    def test_missing_delegation_refuses_before_spawning_any_process(self):
        sandbox = backend.SandboxConfig(None, Path("/source"), Path("/runtime/bin/python"), Path("/runtime"))
        config = session.SessionConfig(sandbox, Path("/worker/SOURCE.lock.json"))
        with mock.patch.object(backend, "preflight", side_effect=backend.SandboxError("sandbox_cgroup_unavailable")), \
             mock.patch.object(session.subprocess, "Popen") as popen:
            with self.assertRaisesRegex(session.SessionError, "sandbox_cgroup_unavailable"):
                session.A1SandboxSession(config, {"cpuSeconds": 3, "memoryMb": 128, "maxToolCalls": 2}, "run-1")
            popen.assert_not_called()

    def test_payload_returns_error_shape_without_echoing_exception_or_source(self):
        frame = json.dumps({"id": "p-1", "language": "python", "code": "this is not valid python ="}).encode()
        result = payload._request(frame, {"__builtins__": __builtins__}, None)
        self.assertTrue(result["ok"])
        self.assertIn("SyntaxError", result["text"])
        self.assertNotIn("this is not valid", result["text"])

    def test_request_deadline_is_capped_by_global_session_lifetime(self):
        self.assertEqual(session._request_deadline(100, 30, 200), 130)
        self.assertEqual(session._request_deadline(190, 30, 200), 200)

    def test_external_nonzero_exit_reports_structured_exit_code_and_stderr(self):
        process = mock.Mock()
        process.stdout = io.BytesIO(b'partial output\n')
        process.stderr = io.BytesIO(b'boom: command not found\n')
        process.wait.return_value = 3
        capture = {}
        with mock.patch.object(payload.subprocess, 'Popen', return_value=process):
            text = payload._run_external(['/bin/bash', '-c'], 'exit 3', capture)
        self.assertIn('partial output', text)
        self.assertIn('boom: command not found', text)
        self.assertIn('[exit status 3]', text)
        self.assertEqual(capture['exitCode'], 3)
        self.assertEqual(capture['stderr'], 'boom: command not found\n')

    def test_request_frame_distinguishes_nonzero_exit_from_transport_success(self):
        process = mock.Mock()
        process.stdout = io.BytesIO(b'')
        process.stderr = io.BytesIO(b'denied\n')
        process.wait.return_value = 3
        frame = json.dumps({'id': 'b-1', 'language': 'bash', 'code': 'exit 3'}).encode()
        with mock.patch.object(payload.subprocess, 'Popen', return_value=process):
            result = payload._request(frame, {}, None)
        self.assertTrue(result['ok'])  # transport contract: a frame was produced
        self.assertEqual((result['status'], result['exitCode'], result['stderr']), ('failed', 3, 'denied\n'))

    def test_successful_and_python_frames_report_completed_status(self):
        process = mock.Mock()
        process.stdout = io.BytesIO(b'done\n')
        process.stderr = io.BytesIO(b'')
        process.wait.return_value = 0
        with mock.patch.object(payload.subprocess, 'Popen', return_value=process):
            result = payload._request(json.dumps({'id': 'b-2', 'language': 'bash', 'code': 'true'}).encode(), {}, None)
        self.assertEqual((result['ok'], result['status'], result['exitCode']), (True, 'completed', 0))
        python = payload._request(json.dumps({'id': 'p-2', 'language': 'python', 'code': 'print(1)'}).encode(),
                                  {'__builtins__': __builtins__}, None)
        self.assertEqual((python['ok'], python['status'], python['exitCode']), (True, 'completed', None))
        self.assertEqual(python['stderr'], '')

    def test_session_result_shape_carries_structured_exit_code(self):
        shaped = session._execution_result({'ok': True, 'text': 'x', 'exitCode': 3, 'stderr': 'boom'}, 2)
        self.assertEqual(shaped, {'text': 'x', 'status': 'completed', 'callCount': 2,
                                  'exitCode': 3, 'stderr': 'boom'})
        self.assertEqual(session._execution_result({'ok': True, 'text': 'x'}, 1),
                         {'text': 'x', 'status': 'completed', 'callCount': 1,
                          'exitCode': None, 'stderr': ''})
        self.assertEqual(session._execution_result({'ok': True, 'text': 'x', 'exitCode': True}, 1)['exitCode'], None)


if __name__ == "__main__":
    unittest.main()
