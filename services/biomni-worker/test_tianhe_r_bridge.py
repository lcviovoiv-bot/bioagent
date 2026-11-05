from __future__ import annotations

import io
import tarfile
import threading
import unittest
from pathlib import Path

import tianhe_r_bridge as bridge
from a1_chat_sessions import ChatSessionError, ChatSessions


class FakeClock:
    def __init__(self, now: float = 1_000.0):
        self.now = now

    def __call__(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.now += max(float(seconds), 0.001)


class FakeSubmitter:
    """Scriptable stand-in for the Tianhe cluster."""

    def __init__(self, *, r_available=True, poll_states=("done",), job_id="7287011",
                 files=None, submit_error=None, probe_error=None, read_error=None):
        self.r_available = r_available
        self.poll_states = list(poll_states)
        self.job_id = job_id
        self.files = dict(files if files is not None else
                          {"exit-code": "0\n", "stdout.log": "42\n", "stderr.log": ""})
        self.submit_error = submit_error
        self.probe_error = probe_error
        self.read_error = read_error
        self.probes = 0
        self.submitted = []
        self.polls = 0
        self.cancelled = []
        self.cleaned = []

    def probe_r(self, rscript):
        self.probes += 1
        if self.probe_error is not None:
            raise self.probe_error
        return self.r_available

    def submit(self, remote_dir, files, *, job_name):
        if self.submit_error is not None:
            raise self.submit_error
        self.submitted.append((remote_dir, dict(files), job_name))
        return self.job_id

    def poll(self, job_id, remote_dir):
        index = min(self.polls, len(self.poll_states) - 1)
        self.polls += 1
        return self.poll_states[index]

    def read(self, remote_dir, name, limit):
        if self.read_error is not None:
            raise self.read_error
        return self.files.get(name)

    def cancel(self, job_id):
        self.cancelled.append(job_id)

    def cleanup(self, remote_dir):
        self.cleaned.append(remote_dir)


def make_bridge(submitter, *, timeout=30, poll=2.0, max_output=100_000, keep_scratch=False):
    config = bridge.TianheRConfig(timeout_seconds=timeout, poll_interval_seconds=poll,
                                  max_output_chars=max_output, keep_scratch=keep_scratch)
    clock = FakeClock()
    return bridge.TianheRBridge(config, submitter, clock=clock, sleep=clock.sleep), clock


class BridgeObservationTests(unittest.TestCase):
    def test_success_returns_worker_observation_shape(self):
        submitter = FakeSubmitter()
        runner, _ = make_bridge(submitter)
        result = runner.execute("chat-1", "cat(40 + 2)")

        self.assertEqual(set(result), {"status", "text", "exitCode", "jobId", "stderr"})
        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["text"], "42\n")
        self.assertEqual(result["exitCode"], 0)
        self.assertEqual(result["jobId"], "7287011")
        self.assertEqual(result["stderr"], "")
        self.assertEqual(submitter.probes, 1)
        self.assertEqual(len(submitter.submitted), 1)
        remote_dir, files, job_name = submitter.submitted[0]
        self.assertTrue(remote_dir.startswith("/vol8/home/hnyy_lc/zhisheng-chat-r/chat-1/"))
        self.assertEqual(files["job.R"], b"cat(40 + 2)")
        script = files["run.sh"].decode("utf-8")
        self.assertIn("#SBATCH -p ft_test", script)
        self.assertIn("#SBATCH -t 00:10:00", script)
        self.assertIn("/vol8/appsoftware/R/R-4.2.2/bin/Rscript --vanilla job.R", script)
        self.assertIn("tianhe_activate_envs", script)
        self.assertIn("exit-code", script)
        self.assertTrue(job_name.startswith("a1r-"))
        self.assertEqual(submitter.cleaned, [remote_dir])

    def test_nonzero_exit_is_completed_with_exit_code(self):
        submitter = FakeSubmitter(files={"exit-code": "2\n", "stdout.log": "before\n",
                                         "stderr.log": "boom\n"})
        runner, _ = make_bridge(submitter)
        result = runner.execute("chat-1", "stop('boom')")

        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["exitCode"], 2)
        self.assertEqual(result["text"], "before\n")
        self.assertEqual(result["stderr"], "boom\n")
        self.assertEqual(result["jobId"], "7287011")

    def test_timeout_cancels_and_reports_partial_output(self):
        submitter = FakeSubmitter(poll_states=("running",),
                                  files={"stdout.log": "partial\n", "stderr.log": ""})
        runner, _ = make_bridge(submitter, timeout=10, poll=2.0)
        result = runner.execute("chat-1", "Sys.sleep(600)")

        self.assertEqual(result["status"], "timeout")
        self.assertIsNone(result["exitCode"])
        self.assertEqual(result["text"], "partial\n")
        self.assertEqual(result["jobId"], "7287011")
        self.assertEqual(submitter.cancelled, ["7287011"])
        self.assertEqual(len(submitter.cleaned), 1)
        self.assertGreaterEqual(submitter.polls, 2)

    def test_missing_r_is_unavailable_without_submit(self):
        submitter = FakeSubmitter(r_available=False)
        runner, _ = make_bridge(submitter)
        result = runner.execute("chat-1", "1 + 1")

        self.assertEqual(result["status"], "unavailable")
        self.assertIsNone(result["exitCode"])
        self.assertIsNone(result["jobId"])
        self.assertIn("Rscript not found", result["text"])
        self.assertEqual(submitter.submitted, [])
        self.assertEqual(submitter.cleaned, [])

    def test_unreachable_probe_is_unavailable(self):
        submitter = FakeSubmitter(probe_error=bridge.TianheRError("tianhe_r_unreachable"))
        runner, _ = make_bridge(submitter)
        result = runner.execute("chat-1", "1 + 1")

        self.assertEqual(result["status"], "unavailable")
        self.assertEqual(result["text"], "tianhe_r_unreachable")
        self.assertIsNone(result["jobId"])

    def test_submit_failure_is_unavailable_and_cleans_staging(self):
        submitter = FakeSubmitter(submit_error=bridge.TianheRError("tianhe_r_submit_failed"))
        runner, _ = make_bridge(submitter)
        result = runner.execute("chat-1", "1 + 1")

        self.assertEqual(result["status"], "unavailable")
        self.assertEqual(result["text"], "tianhe_r_submit_failed")
        self.assertEqual(len(submitter.cleaned), 1)

    def test_job_vanishes_without_marker_is_failed(self):
        submitter = FakeSubmitter(poll_states=("gone",), files={"stdout.log": "", "stderr.log": ""})
        runner, _ = make_bridge(submitter)
        result = runner.execute("chat-1", "1 + 1")

        self.assertEqual(result["status"], "failed")
        self.assertIsNone(result["exitCode"])
        self.assertEqual(result["jobId"], "7287011")

    def test_read_failure_is_unavailable(self):
        submitter = FakeSubmitter(read_error=bridge.TianheRError("tianhe_r_read_failed"))
        runner, _ = make_bridge(submitter)
        result = runner.execute("chat-1", "1 + 1")

        self.assertEqual(result["status"], "unavailable")
        self.assertEqual(result["text"], "tianhe_r_read_failed")
        self.assertEqual(result["jobId"], "7287011")

    def test_output_is_bounded(self):
        submitter = FakeSubmitter(files={"exit-code": "0", "stdout.log": "x" * 50,
                                         "stderr.log": "y" * 50})
        runner, _ = make_bridge(submitter, max_output=10)
        result = runner.execute("chat-1", "1")

        self.assertTrue(result["text"].startswith("x" * 10))
        self.assertIn("[... truncated ...]", result["text"])
        self.assertIn("[... truncated ...]", result["stderr"])

    def test_keep_scratch_skips_cleanup(self):
        submitter = FakeSubmitter()
        runner, _ = make_bridge(submitter, keep_scratch=True)
        runner.execute("chat-1", "1")

        self.assertEqual(submitter.cleaned, [])

    def test_requests_are_validated(self):
        submitter = FakeSubmitter()
        runner, _ = make_bridge(submitter)
        for session_id, code in (("../escape", "1"), ("chat 1", "1"), ("chat-1", ""),
                                 ("chat-1", "x" * (512_000 + 1))):
            with self.assertRaises(bridge.TianheRError) as raised:
                runner.execute(session_id, code)
            self.assertEqual(raised.exception.code, "tianhe_r_request_invalid")
        for timeout in (0, 3_601, True, "60"):
            with self.assertRaises(bridge.TianheRError):
                runner.execute("chat-1", "1", timeout)


class ConfigurationTests(unittest.TestCase):
    def test_env_gate_is_off_by_default(self):
        self.assertIsNone(bridge.executor_from_env({}))

    def test_env_gate_builds_executor_when_enabled(self):
        executor = bridge.executor_from_env({"A1_TIANHE_R": "1"})
        self.assertIsInstance(executor, bridge.TianheRChatExecutor)
        config = executor.bridge.config
        self.assertEqual(config.ssh_target, "hnyy_lc@25.8.100.23")
        self.assertEqual(config.rscript, "/vol8/appsoftware/R/R-4.2.2/bin/Rscript")
        self.assertEqual(config.queue, "ft_test")
        self.assertEqual(config.timeout_seconds, 300)

    def test_env_overrides_are_read(self):
        config = bridge.TianheRConfig.from_env({
            "A1_TIANHE_R": "1",
            "A1_TIANHE_R_SSH_TARGET": "csns-th",
            "A1_TIANHE_R_SCRATCH_ROOT": "/vol8/home/hnyy_lc/chat",
            "A1_TIANHE_R_RSCRIPT": "/opt/R/bin/Rscript",
            "A1_TIANHE_R_TIMEOUT_SECONDS": "45",
            "A1_TIANHE_R_POLL_SECONDS": "0.5",
            "A1_TIANHE_R_KEEP_SCRATCH": "1",
        })
        self.assertEqual(config.ssh_target, "csns-th")
        self.assertEqual(config.remote_scratch_root, "/vol8/home/hnyy_lc/chat")
        self.assertEqual(config.timeout_seconds, 45)
        self.assertEqual(config.poll_interval_seconds, 0.5)
        self.assertTrue(config.keep_scratch)

    def test_invalid_config_is_rejected(self):
        for environ in ({"A1_TIANHE_R_RSCRIPT": "relative/Rscript"},
                        {"A1_TIANHE_R_SCRATCH_ROOT": "/tmp/../etc"},
                        {"A1_TIANHE_R_QUEUE": "bad queue"},
                        {"A1_TIANHE_R_WALLTIME": "10m"},
                        {"A1_TIANHE_R_TIMEOUT_SECONDS": "0"},
                        {"A1_TIANHE_R_POLL_SECONDS": "nope"}):
            with self.assertRaises(bridge.TianheRError) as raised:
                bridge.TianheRConfig.from_env(environ)
            self.assertEqual(raised.exception.code, "tianhe_r_config_invalid")

    def test_parse_job_id_variants(self):
        self.assertEqual(bridge.parse_job_id("Submitted batch job 7287011\n"), "7287011")
        self.assertEqual(bridge.parse_job_id("", "Job ID: 12345"), "12345")
        self.assertEqual(bridge.parse_job_id("noise\n98765\n"), "98765")
        self.assertIsNone(bridge.parse_job_id("no id here"))


class _RunnerRecorder:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def __call__(self, command, stdin):
        self.calls.append((command, stdin))
        return self.responses.pop(0)


class SshSubmitterTests(unittest.TestCase):
    def make(self, responses):
        config = bridge.TianheRConfig()
        recorder = _RunnerRecorder(responses)
        return bridge.SshSubmitter(config, recorder), recorder

    def test_probe(self):
        submitter, recorder = self.make([(0, b"R_OK", b""), (1, b"", b""), (255, b"", b"denied")])
        self.assertTrue(submitter.probe_r("/opt/R/bin/Rscript"))
        self.assertIn("/opt/R/bin/Rscript", recorder.calls[0][0])
        self.assertFalse(submitter.probe_r("/opt/R/bin/Rscript"))
        with self.assertRaises(bridge.TianheRError) as raised:
            submitter.probe_r("/opt/R/bin/Rscript")
        self.assertEqual(raised.exception.code, "tianhe_r_unreachable")

    def test_submit_stages_tar_and_parses_job_id(self):
        submitter, recorder = self.make([(0, b"Submitted batch job 7287011\n", b"")])
        remote = "/vol8/home/hnyy_lc/zhisheng-chat-r/chat-1/deadbeef"
        files = {"job.R": b"1 + 1", "run.sh": b"#!/bin/bash\n"}
        job_id = submitter.submit(remote, files, job_name="a1r-deadbeef")

        self.assertEqual(job_id, "7287011")
        command, stdin = recorder.calls[0]
        self.assertIn("yhbatch run.sh", command)
        self.assertIn(remote, command)
        with tarfile.open(fileobj=io.BytesIO(stdin), mode="r") as archive:
            self.assertEqual(sorted(archive.getnames()), ["job.R", "run.sh"])
            self.assertEqual(archive.extractfile("job.R").read(), b"1 + 1")

    def test_submit_failure_is_refused(self):
        submitter, _ = self.make([(1, b"", b"sbatch: error: invalid partition")])
        with self.assertRaises(bridge.TianheRError) as raised:
            submitter.submit("/vol8/home/hnyy_lc/zhisheng-chat-r/chat-1/x", {"job.R": b"1"},
                             job_name="a1r-x")
        self.assertEqual(raised.exception.code, "tianhe_r_submit_failed")
        self.assertIn("invalid partition", raised.exception.detail)

    def test_submit_rejects_path_outside_scratch_root(self):
        submitter, recorder = self.make([])
        with self.assertRaises(bridge.TianheRError):
            submitter.submit("/etc", {"job.R": b"1"}, job_name="a1r-x")
        self.assertEqual(recorder.calls, [])

    def test_poll_and_read(self):
        submitter, recorder = self.make([
            (0, b"DONE", b""), (0, b"RUNNING", b""), (0, b"GONE", b""),
            (0, b"42\n", b""), (3, b"", b""),
        ])
        remote = "/vol8/home/hnyy_lc/zhisheng-chat-r/chat-1/x"
        self.assertEqual(submitter.poll("7287011", remote), "done")
        self.assertEqual(submitter.poll("7287011", remote), "running")
        self.assertEqual(submitter.poll("7287011", remote), "gone")
        self.assertEqual(submitter.read(remote, "stdout.log", 100), "42\n")
        self.assertIsNone(submitter.read(remote, "exit-code", 32))
        self.assertIn("yhqueue -h -j 7287011", recorder.calls[0][0])

    def test_read_rejects_unknown_file(self):
        submitter, recorder = self.make([])
        with self.assertRaises(bridge.TianheRError):
            submitter.read("/vol8/home/hnyy_lc/zhisheng-chat-r/chat-1/x", "../job.R", 10)
        self.assertEqual(recorder.calls, [])


class _FactoryMustNotRun:
    def __call__(self, session_id, max_calls):
        raise AssertionError("sandbox session must not be created for a Tianhe R call")


class _RecordingFactory:
    def __init__(self):
        self.created = []

    def __call__(self, session_id, max_calls):
        session = _RecordingSession(session_id)
        self.created.append(session)
        return session


class _RecordingSession:
    def __init__(self, session_id):
        self.session_id = session_id
        self.calls = []
        self.closed = False

    def execute(self, language, code, timeout_seconds=600):
        self.calls.append((language, code, timeout_seconds))
        return {"status": "completed", "text": "sandbox:" + code}

    def close(self):
        self.closed = True


class ChatWiringTests(unittest.TestCase):
    def test_chat_sessions_routes_r_to_tianhe_executor(self):
        submitter = FakeSubmitter()
        runner, _ = make_bridge(submitter)
        executor = bridge.TianheRChatExecutor(runner)
        sessions = ChatSessions(_FactoryMustNotRun(), r_executor=executor)
        try:
            result = sessions.execute("chat-1", "r", "1 + 1", 60)
        finally:
            sessions.shutdown()
        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["text"], "42\n")
        self.assertEqual(result["exitCode"], 0)
        self.assertEqual(result["jobId"], "7287011")
        self.assertEqual(sessions.size, 0)

    def test_chat_sessions_default_r_path_is_unchanged(self):
        factory = _RecordingFactory()
        sessions = ChatSessions(factory)
        try:
            result = sessions.execute("chat-1", "r", "1 + 1", 60)
        finally:
            sessions.shutdown()
        self.assertEqual(result["text"], "sandbox:1 + 1")
        self.assertEqual(len(factory.created), 1)
        self.assertEqual(factory.created[0].calls, [("r", "1 + 1", 60)])

    def test_chat_executor_maps_failures_to_refusal_codes(self):
        class StubBridge:
            def __init__(self, result):
                self.result = result

            def execute(self, session_id, code, timeout_seconds=None):
                return self.result

        completed = {"status": "completed", "text": "ok", "exitCode": 0,
                     "jobId": "1", "stderr": ""}
        executor = bridge.TianheRChatExecutor(StubBridge(completed))
        self.assertEqual(executor.execute("chat-1", "1", 60)["text"], "ok")

        for status, code in (("timeout", "tianhe_r_timeout"),
                             ("unavailable", "tianhe_r_unavailable"),
                             ("failed", "tianhe_r_job_failed")):
            executor = bridge.TianheRChatExecutor(StubBridge(
                {"status": status, "text": "", "exitCode": None, "jobId": "1", "stderr": ""}))
            with self.assertRaises(bridge.TianheRError) as raised:
                executor.execute("chat-1", "1", 60)
            self.assertEqual(raised.exception.code, code)

    def test_chat_http_error_mapping_uses_bridge_code(self):
        # ChatSessions re-raises a coded exception as ChatSessionError so the
        # HTTP layer answers 503 {"code": "tianhe_r_timeout"}.
        submitter = FakeSubmitter(poll_states=("running",))
        runner, _ = make_bridge(submitter, timeout=1, poll=0.05)
        sessions = ChatSessions(_FactoryMustNotRun(),
                                r_executor=bridge.TianheRChatExecutor(runner))
        try:
            with self.assertRaises(ChatSessionError) as raised:
                sessions.execute("chat-1", "r", "Sys.sleep(60)", 1)
        finally:
            sessions.shutdown()
        self.assertEqual(raised.exception.code, "tianhe_r_timeout")


if __name__ == "__main__":
    unittest.main(verbosity=2)
