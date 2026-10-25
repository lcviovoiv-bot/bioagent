"""Unit tests for fail-closed sandbox decisions; fixtures do not emulate Linux cgroups."""
from __future__ import annotations

import os
from pathlib import Path
import io
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services/biomni-worker"))
import sandbox_backend as backend


class SandboxBackendTests(unittest.TestCase):
    def config(self, **changes):
        values = dict(cgroup_root=None, source_root=Path("/missing"),
                      python_executable=Path("/missing/python"), runtime_root=None)
        values.update(changes)
        return backend.SandboxConfig(**values)

    def test_missing_delegation_fails_before_any_spawn(self):
        cfg = self.config()
        with mock.patch.object(backend, "preflight", side_effect=backend.SandboxError("sandbox_cgroup_unavailable")), \
             mock.patch.object(backend.subprocess, "Popen") as popen:
            with self.assertRaisesRegex(backend.SandboxError, "sandbox_cgroup_unavailable"):
                backend.execute_reviewed("pcr_simple", {}, {"cpuSeconds": 1, "memoryMb": 64, "maxToolCalls": 1}, cfg, "no-cgroup")
            popen.assert_not_called()

    def test_ordinary_directory_cannot_masquerade_as_delegated_cgroup(self):
        with tempfile.TemporaryDirectory() as tmp:
            fake = Path(tmp)
            for name, content in (("cgroup.subtree_control", "cpu memory pids"),
                                  ("cgroup.kill", ""), ("cgroup.events", "populated 0\n")):
                (fake / name).write_text(content, encoding="ascii")
            cfg = self.config(cgroup_root=fake)
            with self.assertRaises(backend.SandboxError) as error:
                backend._cgroup_root(cfg)
            self.assertIn(error.exception.code, {"sandbox_cgroup_unavailable", "sandbox_cgroup_not_mounted", "sandbox_cgroup_not_delegated"})

    def test_cgroup_limits_are_written_and_read_back_in_order(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            writes = []
            original = backend._write

            def write(path, value):
                writes.append((path.name, value))
                original(path, value)

            original_mkdir = Path.mkdir

            def mkdir(path, *args, **kwargs):
                result = original_mkdir(path, *args, **kwargs)
                if path.parent == root:
                    (path / "cgroup.kill").write_text("", encoding="ascii")
                    (path / "cgroup.events").write_text("populated 0\n", encoding="ascii")
                    (path / "cgroup.procs").write_text("", encoding="ascii")
                    (path / "cpu.stat").write_text("usage_usec 0\n", encoding="ascii")
                return result

            with mock.patch.object(backend, "_write", side_effect=write), \
                 mock.patch.object(Path, "mkdir", mkdir):
                child = backend._child_cgroup(self.config(max_pids=7), root, "k", 12, 96)
            self.assertEqual([name for name, _ in writes], ["cpu.max", "memory.max", "memory.swap.max", "pids.max"])
            self.assertEqual(writes, [("cpu.max", "100000 100000"), ("memory.max", str(96 * 1024 * 1024)),
                                      ("memory.swap.max", "0"), ("pids.max", "7")])
            self.assertEqual((child / "cgroup.procs").read_text(encoding="ascii"), "")

    def test_bootstrap_gate_releases_only_after_pid_membership_verifies(self):
        with tempfile.TemporaryDirectory() as tmp:
            child = Path(tmp)
            procs = child / "cgroup.procs"
            procs.write_text("", encoding="ascii")
            order = []
            proc = mock.Mock(pid=4321)

            def write_gate(fd, data):
                order.append(("gate", data))
                return len(data)

            with mock.patch.object(backend.os, "write", side_effect=write_gate):
                backend._place_then_release(proc, child, 19)
            order.insert(0, ("membership", procs.read_text(encoding="ascii")))
            self.assertEqual(order, [("membership", "4321"), ("gate", b"1")])

    def test_clean_environment_has_no_inherited_secrets_or_proxy(self):
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": "secret", "HTTPS_PROXY": "proxy", "HOME": "/home/test"}):
            env = backend._clean_env()
        self.assertNotIn("OPENAI_API_KEY", env)
        self.assertNotIn("HTTPS_PROXY", env)
        self.assertNotIn("HOME", env)

    def test_runtime_prefix_cannot_expose_host_root_or_service_home(self):
        for path in (Path(Path.cwd().anchor), Path.home()):
            with self.subTest(path=path), self.assertRaisesRegex(backend.SandboxError, "sandbox_runtime_layout_invalid"):
                backend._runtime_path(path)

    def test_bwrap_uses_read_only_inputs_and_network_namespace(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            runtime = root / "runtime"
            runtime.mkdir()
            py = runtime / "bin/python"
            py.parent.mkdir()
            py.write_text("", encoding="utf-8")
            source = root / "repo"
            (source / "biomni/tool").mkdir(parents=True)
            cfg = self.config(runtime_root=runtime, python_executable=py, source_root=source)
            with mock.patch.object(backend.shutil, "which", return_value="/usr/bin/bwrap"):
                cmd, _ = backend._mount_command(cfg, b"ignored")
            self.assertIn("--unshare-net", cmd)
            self.assertIn("--tmpfs", cmd)
            self.assertIn("/work", cmd)
            self.assertIn("--ro-bind", cmd)
            self.assertIn("/app/upstream/biomni", cmd)
            bind_index = cmd.index("/app/upstream/biomni/biomni/tool/molecular_biology.py")
            self.assertEqual(cmd[bind_index - 1], str(source / "biomni/tool/molecular_biology.py"))
            self.assertIn("--proc", cmd)
            self.assertNotIn("--share-net", cmd)
            self.assertNotIn("--bind", cmd)
            self.assertNotIn("--dev-bind", cmd)
            self.assertNotIn("/home", cmd)
            self.assertNotIn("/sys/fs/cgroup", cmd)

    def test_refuses_unknown_tool_bad_budget_and_large_or_invalid_input(self):
        cfg = self.config()
        budget = {"cpuSeconds": 1, "memoryMb": 64, "maxToolCalls": 1}
        for tool, args, limits, code in (
            ("arbitrary_python", {}, budget, "sandbox_tool_not_allowed"),
            ("pcr_simple", {}, {**budget, "maxToolCalls": 1025}, "sandbox_budget_invalid"),
            ("pcr_simple", {"x": object()}, budget, "sandbox_arguments_invalid"),
        ):
            with self.subTest(code=code), self.assertRaisesRegex(backend.SandboxError, code):
                backend.execute_reviewed(tool, args, limits, cfg, "refusal-" + code)

    def test_budget_allows_approved_call_cap_and_cpu_above_wall_timeout(self):
        cfg = self.config(timeout_seconds=5)
        self.assertEqual(backend._budget({"cpuSeconds": 120, "memoryMb": 64, "maxToolCalls": 3}, cfg), (120, 64))
        with self.assertRaisesRegex(backend.SandboxError, "sandbox_budget_invalid"):
            backend._budget({"cpuSeconds": 1, "memoryMb": 64, "maxToolCalls": 0}, cfg)

    def test_payload_writer_runs_independently_until_fake_pipe_unblocks(self):
        started = backend.threading.Event()
        release = backend.threading.Event()
        finished = backend.threading.Event()

        class FakePipe:
            def write(self, body):
                self.body = body
                started.set()
                release.wait(timeout=2)

            def close(self):
                finished.set()

        pipe = FakePipe()
        writer = backend.threading.Thread(target=backend._write_payload, args=(pipe, b"bounded"))
        writer.start()
        self.assertTrue(started.wait(timeout=1))
        self.assertTrue(writer.is_alive())
        release.set()
        writer.join(timeout=1)
        self.assertFalse(writer.is_alive())
        self.assertEqual(pipe.body, b"bounded")
        self.assertTrue(finished.is_set())

    def test_overflow_observed_after_join_still_fails(self):
        overflow = backend.threading.Event()
        self.assertIsNone(backend._output_failure(None, overflow))
        # Models a reader consuming the final bytes only while join completes.
        overflow.set()
        self.assertEqual(backend._output_failure(None, overflow), "sandbox_output_limit")

    def test_cleanup_failure_is_reported_as_unverified(self):
        with tempfile.TemporaryDirectory() as tmp:
            child = Path(tmp)
            (child / "cgroup.kill").write_text("", encoding="ascii")
            (child / "cgroup.events").write_text("populated 1\n", encoding="ascii")
            with mock.patch.object(backend.time, "sleep"), \
                 mock.patch.object(backend.time, "monotonic", side_effect=[0, 6]):
                with self.assertRaisesRegex(backend.SandboxError, "sandbox_cleanup_unverified"):
                    backend._kill_and_drain(child, timeout=5)

    def test_output_drain_is_bounded_and_signals_overflow(self):
        chunks = []
        overflow = backend.threading.Event()
        backend._drain(io.BytesIO(b"123456789"), 5, chunks, overflow)
        self.assertEqual(b"".join(chunks), b"12345")
        self.assertTrue(overflow.is_set())

    def test_cancel_before_start_sets_same_key_tombstone(self):
        key = "cancel-first"
        with backend._LOCK:
            backend._LEASES.pop(key, None)
        self.assertTrue(backend.cancel(key))
        with self.assertRaisesRegex(backend.SandboxError, "sandbox_cancelled"):
            backend.execute_reviewed("pcr_simple", {}, {"cpuSeconds": 1, "memoryMb": 64, "maxToolCalls": 1},
                                     self.config(), key)
        with backend._LOCK:
            self.assertNotIn(key, backend._LEASES)


if __name__ == "__main__":
    unittest.main()
