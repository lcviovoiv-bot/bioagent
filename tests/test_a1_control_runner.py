"""Unit tests for the trusted controller lifecycle; temp dirs are not cgroups."""
from __future__ import annotations

import os
import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services/biomni-worker"))
import a1_control_runner as runner


class ControlRunnerTests(unittest.TestCase):
    def test_real_backend_cleanup_exception_is_normalized_for_execute_and_cancel(self):
        backend = runner._backend()
        self.assertIsNot(backend.SandboxError, runner.SandboxError)
        key = '00000000-0000-4000-8000-000000000049:1'
        lease = runner._Lease()
        lease.cgroup = Path('/owned/run-' + 'b' * 32)
        with mock.patch.object(backend, '_kill_and_drain', side_effect=backend.SandboxError('sandbox_cleanup_unverified')):
            with self.assertRaises(runner.SandboxError) as error:
                runner._cleanup_run(Path('/owned'), lease.cgroup)
            self.assertEqual(error.exception.code, 'sandbox_cleanup_unverified')
            self.assertFalse(error.exception.cleanup_verified)
            runner._RUNS[key] = lease
            try:
                with self.assertRaises(runner.SandboxError) as cancellation:
                    runner.cancel(key)
                self.assertEqual(cancellation.exception.code, 'sandbox_cleanup_unverified')
                self.assertFalse(cancellation.exception.cleanup_verified)
            finally:
                runner._RUNS.pop(key, None)
    def test_proven_cleanup_is_idempotent_when_cancel_races_result(self):
        lease = runner._Lease()
        lease.event.set()
        group = Path('/owned/run-' + 'a' * 32)
        lease.cgroup = group
        with mock.patch.object(runner, '_cleanup_run') as cleanup:
            for _ in range(2):
                with self.assertRaisesRegex(runner.SandboxError, 'sandbox_cancelled'):
                    runner._retire_run(lease, Path('/owned'), group)
            cleanup.assert_called_once()
            self.assertTrue(lease.cleanup_verified)
            self.assertIsNone(lease.cgroup)
    def test_clean_environment_has_only_controller_basics(self):
        state = Path("/private/run-state")
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": "secret", "DEEPSEEK_API_KEY": "secret",
                                          "HTTPS_PROXY": "http://proxy", "HTTP_PROXY": "http://proxy",
                                          "AWS_PROFILE": "profile", "PYTHONPATH": "/tmp/host"}):
            env = runner._clean_env(state)
        self.assertEqual(set(env), {"PATH", "LANG", "LC_ALL", "PYTHONNOUSERSITE",
                                    "PYTHONDONTWRITEBYTECODE", "HOME", "TMPDIR"})
        self.assertEqual(env["HOME"], str(state))
        self.assertNotIn("OPENAI_API_KEY", env)
        self.assertNotIn("HTTPS_PROXY", env)

    def test_bootstrap_gate_checks_membership_before_release(self):
        lease = runner._Lease()
        with mock.patch.object(runner, "_backend") as backend:
            backend.return_value._place_then_release.side_effect = lambda proc, leaf, fd: self.assertEqual((proc.pid, Path(leaf), fd), (77, Path("/owned/control"), 9))
            runner._attach_gate(mock.Mock(pid=77), Path("/owned/control"), 9, lease)
            backend.return_value._place_then_release.assert_called_once()
        lease.event.set()
        with mock.patch.object(runner, "_backend") as backend:
            with self.assertRaisesRegex(runner.SandboxError, "sandbox_cancelled"):
                runner._attach_gate(mock.Mock(pid=78), Path("/owned/control"), 10, lease)
            backend.return_value._place_then_release.assert_not_called()

    def test_cancel_before_spawn_tombstone_is_adopted(self):
        key = "00000000-0000-4000-8000-000000000001:1"
        with runner._LOCK:
            runner._RUNS.pop(key, None)
        runner.cancel(key)
        fake_backend = mock.Mock()
        with mock.patch.object(runner, "_backend", return_value=fake_backend), \
             mock.patch.object(runner, "_validate_request", return_value=("goal", "/private/broker.json", {
                 "cpuSeconds": 1, "memoryMb": 64, "maxToolCalls": 1}, [])), \
             mock.patch.object(runner.subprocess, "Popen") as popen:
            with self.assertRaisesRegex(runner.SandboxError, "sandbox_cancelled"):
                runner.execute_controlled({}, {}, object(), Path("/private/broker.json"),
                                          "00000000-0000-4000-8000-000000000001", 1, Path("/data"))
            fake_backend.preflight.assert_not_called()
            popen.assert_not_called()
        with runner._LOCK:
            self.assertNotIn(key, runner._RUNS)

    def test_unknown_cleanup_fails_closed(self):
        fake = mock.Mock()
        fake._kill_and_drain.side_effect = runner.SandboxError("sandbox_cleanup_unverified")
        run = Path("/delegated/run-" + "a" * 32)
        with mock.patch.object(runner, "_backend", return_value=fake):
            with self.assertRaisesRegex(runner.SandboxError, "sandbox_cleanup_unverified"):
                runner._cleanup_run(Path("/delegated"), run)

    def test_recursive_cleanup_deletion_stays_inside_unique_run_group(self):
        # Ordinary directories are used only to test path confinement, never as
        # evidence that cgroup creation, limits, or kill semantics work.
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "delegated"
            root.mkdir()
            run = root / ("run-" + "a" * 32)
            nested = run / "run-session-1"
            sibling = root / "do-not-touch"
            nested.mkdir(parents=True)
            sibling.mkdir()
            (sibling / "sentinel").write_text("preserve", encoding="utf-8")
            for folder in (run, nested, sibling):
                (folder / "cgroup.events").write_text("populated 0\n", encoding="ascii")
            paths = runner._owned_cgroups(root, run)
            self.assertEqual(paths, [nested, run])
            removed = []
            backend = mock.Mock()
            backend._kill_and_drain.return_value = None
            backend._populated.return_value = False
            backend._remove_empty_cgroup.side_effect = lambda path: removed.append(Path(path))
            with mock.patch.object(runner, "_backend", return_value=backend):
                runner._cleanup_run(root, run)
            self.assertEqual(removed, [nested, run])
            self.assertTrue(all(path == run or run in path.parents for path in removed))
            self.assertTrue((sibling / "sentinel").exists())
            self.assertTrue(sibling.is_dir())

    def test_result_marker_requires_fixed_schema_and_scope(self):
        good = b'log\nBIOMNI_RESULT:{"text":"observed","toolCalls":1,"artifacts":[],"scope":"broker-controlled-a1-no-input-mounts-no-artifact-export"}\n'
        self.assertEqual(runner._parse_result(good, 2), {
            "text": "observed", "toolCalls": 1, "artifacts": []})
        bad = b'BIOMNI_RESULT:{"text":"claimed","toolCalls":0,"artifacts":["/etc/passwd"],"scope":"other"}\n'
        with self.assertRaisesRegex(runner.SandboxError, "sandbox_result_invalid"):
            runner._parse_result(bad, 2)

    def test_cpu_monitor_reads_hierarchical_parent_usage_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / ("run-" + "b" * 32)
            child = root / "run-session"
            child.mkdir(parents=True)
            (root / "cpu.stat").write_text("usage_usec 100\n", encoding="ascii")
            (child / "cpu.stat").write_text("usage_usec 70\n", encoding="ascii")
            self.assertEqual(runner._tree_cpu_usage(root), 100)

    def test_controller_output_is_bounded(self):
        chunks = []
        overflow = runner.threading.Event()
        runner._drain(io.BytesIO(b"abcdef"), 4, chunks, overflow)
        self.assertEqual(b"".join(chunks), b"abcd")
        self.assertTrue(overflow.is_set())

    def test_requested_tool_names_are_reduced_to_fixed_basenames(self):
        self.assertEqual(runner._approved_tools({"requestedBiomniTool": "molecular_biology.pcr_simple"}), ['pcr_simple'])
        self.assertEqual(runner._approved_tools({"tools": ["biomni.tool.pcr_simple", "molecular_biology/find_restriction_sites"]}),
                         ["pcr_simple", "find_restriction_sites"])
        with self.assertRaisesRegex(runner.SandboxError, "sandbox_approved_tools_invalid"):
            runner._approved_tools({"tools": ["biomni.tool.shell_exec"]})
        with self.assertRaisesRegex(runner.SandboxError, "sandbox_approved_tools_invalid"):
            runner._approved_tools({"requestedBiomniTool": "unsupported_tool"})

    def test_known_controller_error_code_is_rebuilt_from_stderr(self):
        stderr = (b"BIOMNI_RESULT:ignored\nA1_CONTROL_ERROR:a1_result_too_large\n"
                  b"A1_CONTROL_FAILURE_TYPE:MemoryError:a1_control_main.py:136\n")
        error = runner._controller_failure(2, stderr)
        self.assertEqual(error.code, "a1_result_too_large")
        self.assertFalse(error.unknown_code)
        self.assertEqual(error.exit_code, 2)
        self.assertIn("a1_result_too_large", error.stderr)
        with self.assertRaisesRegex(runner.SandboxError, "a1_result_too_large"):
            raise error

    def test_unknown_controller_error_code_is_preserved_and_flagged(self):
        error = runner._controller_failure(2, b"noise\nA1_CONTROL_ERROR:some_future_control_code\n")
        self.assertEqual(error.code, "some_future_control_code")
        self.assertTrue(error.unknown_code)
        self.assertEqual(error.exit_code, 2)

    def test_controller_failure_without_a_marker_stays_generic(self):
        stderr = b"Traceback (most recent call last):\nMemoryError\n"
        error = runner._controller_failure(3, stderr)
        self.assertEqual(error.code, "sandbox_controller_failed")
        self.assertEqual(error.exit_code, 3)
        self.assertIn("MemoryError", error.stderr)
        # A marker with a non-code payload is never trusted as a code.
        for marker in (b"A1_CONTROL_ERROR:../../etc/passwd\n", b"A1_CONTROL_ERROR:\n",
                       b"A1_CONTROL_ERROR:" + b"a" * 81 + b"\n"):
            with self.subTest(marker=marker):
                self.assertEqual(runner._controller_failure(2, marker).code, "sandbox_controller_failed")
        self.assertIsNone(runner._parse_control_error(b"nothing here\n"))
        self.assertEqual(runner._parse_control_error(b"A1_CONTROL_ERROR:sandbox_timeout\n"),
                         ("sandbox_timeout", True))


if __name__ == "__main__":
    unittest.main()
