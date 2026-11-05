from __future__ import annotations

import base64
import io
import json
import posixpath
import re
import tarfile
import unittest

import tianhe_r_session as session
from tianhe_r_bridge import TianheRError


class FakeClock:
    def __init__(self, now: float = 1_000.0):
        self.now = now

    def __call__(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.now += max(float(seconds), 0.001)


class FakeTransport:
    """In-memory cluster that evaluates a tiny R-like language.

    It is a protocol/lifecycle double, not an R interpreter: only the forms
    used by the tests are understood (assignments, cat(), stop(), sleeps).
    """

    def __init__(self, *, ready: bool = True, running: bool = True, key_by_dir: bool = False):
        self.ready = ready
        self.running = running
        self.key_by_dir = key_by_dir
        self.sessions: dict[str, dict] = {}
        self.cancelled: list[str] = []
        self.cleaned: list[str] = []
        self.job_counter = 7_280_000

    def _state(self, session_dir: str) -> dict:
        sid = session_dir if self.key_by_dir else posixpath.basename(session_dir)
        state = self.sessions.get(sid)
        if state is None:
            state = {"files": {}, "job_id": None, "env": {}, "running": self.running,
                     "responses": {}, "started": False}
            self.sessions[sid] = state
        return state

    def stage_and_submit(self, session_dir, files, *, job_name):
        state = self._state(session_dir)
        # A new submission is a new R process: previous variables and pending
        # responses are gone (attach does not resubmit, so state survives it).
        state["files"] = {name: data.decode("utf-8") for name, data in files.items()}
        state["env"] = {}
        state["responses"] = {}
        self.job_counter += 1
        state["job_id"] = str(self.job_counter)
        state["started"] = True
        if self.ready:
            state["files"]["ready"] = "host=fake pid=1 r=4.2.2 started=0\n"
        return state["job_id"]

    def write_text(self, session_dir, name, text):
        state = self._state(session_dir)
        state["files"][name] = text
        if name == "shutdown":
            state["running"] = False
            state["files"]["state"] = "closed 1\n"
        if name.startswith("requests/") and name.endswith(".ok"):
            request_id = name[len("requests/"):-len(".ok")]
            self._process(state, request_id)

    def _process(self, state, request_id):
        code = state["files"].get("requests/" + request_id + ".R", "")
        if "Sys.sleep" in code:
            return  # stuck request: never answers
        env = state["env"]
        text = ""
        stderr = ""
        ok = True
        timed_out = False
        exit_code = 0
        if "slow_block" in code:
            ok, timed_out, exit_code, stderr = False, True, 1, "request timeout after 1s"
        elif code.strip().startswith("stop("):
            ok, exit_code, stderr = False, 1, code.strip()[6:-2]
        else:
            for statement in filter(None, (part.strip() for part in code.split(";"))):
                match = re.fullmatch(r"([A-Za-z_][A-Za-z0-9_]*)\s*<-\s*(-?\d+)", statement)
                if match:
                    env[match.group(1)] = int(match.group(2))
                    continue
                match = re.fullmatch(r"cat\(([A-Za-z_][A-Za-z0-9_]*)(?:\s*\+\s*(\d+))?\)", statement)
                if match:
                    value = env.get(match.group(1))
                    if value is None:
                        ok, exit_code, stderr = False, 1, "object '" + match.group(1) + "' not found"
                        break
                    if match.group(2):
                        value += int(match.group(2))
                    text += str(value)
                    continue
                ok, exit_code, stderr = False, 1, "unsupported fake statement"
                break
        body = self._response(request_id, ok, exit_code, timed_out, text, stderr)
        body = body.decode("utf-8")
        state["responses"][request_id] = body
        state["files"]["responses/" + request_id + ".body"] = body

    @staticmethod
    def _response(request_id, ok, exit_code, timed_out, text, stderr):
        header = ("A1R1\nid=" + request_id + "\nok=" + ("1" if ok else "0") + "\nexit="
                  + str(exit_code) + "\ntimedout=" + ("1" if timed_out else "0")
                  + "\ntext=" + str(len(text.encode("utf-8"))) + "\nstderr="
                  + str(len(stderr.encode("utf-8"))) + "\n\n")
        return (header + text + stderr).encode("utf-8")

    def read_text(self, session_dir, name, limit):
        return self._state(session_dir)["files"].get(name)

    def poll_request(self, session_dir, request_id, limit):
        state = self._state(session_dir)
        body = state["responses"].get(request_id)
        if body is not None:
            return "ready", body
        if not state["running"]:
            return "exited", state["files"].get("state", "exited 1\n")
        return "waiting", None

    def job_state(self, job_id):
        for state in self.sessions.values():
            if state["job_id"] == job_id:
                return "running" if state["running"] else "gone"
        return "gone"

    def cancel(self, job_id):
        self.cancelled.append(job_id)
        for state in self.sessions.values():
            if state["job_id"] == job_id:
                state["running"] = False

    def cleanup(self, session_dir):
        self.cleaned.append(session_dir)


def make(config=None, transport=None, clock=None):
    config = config or session.PersistentSessionConfig(
        poll_interval_seconds=0.5, request_timeout_seconds=5,
        startup_timeout_seconds=30, shutdown_timeout_seconds=5)
    clock = clock or FakeClock()
    transport = transport if transport is not None else FakeTransport()
    client = session.PersistentRSession(config, "chat-1", transport=transport,
                                        clock=clock, wall_clock=lambda: 1_700_000_000 + clock() - 1_000,
                                        sleep=clock.sleep)
    return client, transport, clock, config


class SessionLifecycleTests(unittest.TestCase):
    def test_start_writes_registry_and_jobs(self):
        client, transport, _, _ = make()
        registry = client.start()
        self.assertTrue(client.active)
        self.assertEqual(registry["sessionId"], "chat-1")
        self.assertEqual(registry["jobId"], "7280001")
        self.assertEqual(registry["node"], "fake")
        files = transport.sessions["chat-1"]["files"]
        self.assertIn("run.sh", files)
        self.assertIn("supervisor.R", files)
        self.assertIn("supervisor.R", files["run.sh"])
        stored = json.loads(files["session.json"])
        self.assertEqual(stored["jobId"], "7280001")
        self.assertIn("#SBATCH -p ft_test", files["run.sh"])
        self.assertIn("A1_IDLE_TIMEOUT=600", files["run.sh"])

    def test_r_state_persists_across_executes(self):
        client, _, _, _ = make()
        client.start()
        first = client.execute("x <- 41")
        self.assertEqual(first["status"], "completed")
        self.assertEqual(first["text"], "")
        second = client.execute("cat(x + 1)")
        self.assertEqual(second["text"], "42")
        third = second
        self.assertEqual(third["exitCode"], 0)
        self.assertEqual(third["sessionId"], "chat-1")
        self.assertTrue(client.active)

    def test_r_error_is_completed_with_exit_code_and_session_survives(self):
        client, _, _, _ = make()
        client.start()
        client.execute("x <- 7")
        failed = client.execute("stop('boom')")
        self.assertEqual(failed["status"], "completed")
        self.assertEqual(failed["exitCode"], 1)
        self.assertEqual(failed["stderr"], "boom")
        self.assertTrue(client.active)
        self.assertEqual(client.execute("cat(x)")["text"], "7")

    def test_cooperative_timeout_keeps_session(self):
        client, _, _, _ = make()
        client.start()
        result = client.execute("slow_block", timeout_seconds=5)
        self.assertEqual(result["status"], "timeout")
        self.assertIsNone(result["exitCode"])
        self.assertTrue(result["timedOut"])
        self.assertTrue(client.active)

    def test_hard_timeout_cancels_and_closes(self):
        client, transport, clock, _ = make()
        client.start()
        result = client.execute("Sys.sleep(999)", timeout_seconds=2)
        self.assertEqual(result["status"], "timeout")
        self.assertFalse(client.active)
        self.assertEqual(len(transport.cancelled), 1)
        self.assertEqual(len(transport.cleaned), 1)
        self.assertGreater(clock.now, 1_000)

    def test_cancel_is_terminal_and_idempotent(self):
        client, transport, _, _ = make()
        client.start()
        client.cancel()
        client.cancel()
        self.assertEqual(len(transport.cancelled), 1)
        self.assertEqual(len(transport.cleaned), 1)
        with self.assertRaises(TianheRError) as raised:
            client.execute("cat(1)")
        self.assertEqual(raised.exception.code, "tianhe_r_session_closed")

    def test_close_writes_shutdown_and_cleans(self):
        client, transport, _, _ = make()
        client.start()
        client.close()
        client.close()
        files = transport.sessions["chat-1"]["files"]
        self.assertEqual(files["shutdown"], client.token)
        self.assertEqual(len(transport.cleaned), 1)

    def test_execute_before_start_is_refused(self):
        client, _, _, _ = make()
        with self.assertRaises(TianheRError) as raised:
            client.execute("cat(1)")
        self.assertEqual(raised.exception.code, "tianhe_r_session_not_started")

    def test_request_validation(self):
        client, _, _, _ = make()
        client.start()
        for code in ("", "x" * (512_000 + 1)):
            with self.assertRaises(TianheRError):
                client.execute(code)
        for timeout in (0, 3_601, True, "5"):
            with self.assertRaises(TianheRError):
                client.execute("cat(1)", timeout_seconds=timeout)


class StartupAndExpiryTests(unittest.TestCase):
    def test_startup_timeout_cancels_job(self):
        client, transport, _, _ = make(transport=FakeTransport(ready=False))
        with self.assertRaises(TianheRError) as raised:
            client.start()
        self.assertEqual(raised.exception.code, "tianhe_r_session_start_timeout")
        self.assertEqual(len(transport.cancelled), 1)
        self.assertEqual(len(transport.cleaned), 1)

    def test_startup_gone_job_fails(self):
        transport = FakeTransport(ready=False, running=False)
        client, _, _, _ = make(transport=transport)
        with self.assertRaises(TianheRError) as raised:
            client.start()
        self.assertEqual(raised.exception.code, "tianhe_r_session_start_failed")

    def test_attach_restores_state_after_worker_restart(self):
        client, transport, clock, config = make()
        client.start()
        client.execute("x <- 41")
        # Simulate the worker process dying: a new client attaches to the same
        # remote session and the R environment is still alive.
        restarted = session.PersistentRSession.attach(
            "chat-1", config, token=client.token, transport=transport, clock=clock,
            wall_clock=lambda: 1_700_000_000 + clock() - 1_000, sleep=clock.sleep)
        self.assertTrue(restarted.active)
        result = restarted.execute("cat(x + 1)")
        self.assertEqual(result["text"], "42")

    def test_attach_to_expired_session(self):
        client, transport, clock, config = make()
        client.start()
        transport.sessions["chat-1"]["files"]["state"] = "idle_exit 1793880000\n"
        with self.assertRaises(TianheRError) as raised:
            session.PersistentRSession.attach("chat-1", config, token=client.token,
                                              transport=transport, clock=clock, sleep=clock.sleep)
        self.assertEqual(raised.exception.code, "tianhe_r_session_expired")

    def test_attach_to_dead_job(self):
        client, transport, clock, config = make()
        client.start()
        transport.sessions["chat-1"]["running"] = False
        with self.assertRaises(TianheRError) as raised:
            session.PersistentRSession.attach("chat-1", config, token=client.token,
                                              transport=transport, clock=clock, sleep=clock.sleep)
        self.assertEqual(raised.exception.code, "tianhe_r_session_not_running")

    def test_attach_unknown_session(self):
        _, transport, clock, config = make()
        with self.assertRaises(TianheRError) as raised:
            session.PersistentRSession.attach("missing", config, token="0" * 64,
                                              transport=transport, clock=clock, sleep=clock.sleep)
        self.assertEqual(raised.exception.code, "tianhe_r_session_not_found")

    def test_attach_invalid_registry(self):
        _, transport, clock, config = make()
        transport.sessions["chat-1"] = {"files": {"session.json": "not json"},
                                        "job_id": None, "env": {}, "running": True,
                                        "responses": {}, "started": True}
        with self.assertRaises(TianheRError) as raised:
            session.PersistentRSession.attach("chat-1", config, token="0" * 64,
                                              transport=transport, clock=clock, sleep=clock.sleep)
        self.assertEqual(raised.exception.code, "tianhe_r_session_registry_invalid")


class ResponseAndConfigTests(unittest.TestCase):
    def test_response_parser(self):
        body = FakeTransport._response("a" * 32, True, 0, False, "42", "warn")
        parsed = session._parse_response(body.decode("utf-8"))
        self.assertEqual(parsed["text"], "42")
        self.assertEqual(parsed["stderr"], "warn")
        self.assertTrue(parsed["ok"])
        self.assertFalse(parsed["timedOut"])

    def test_response_parser_rejects_truncation(self):
        body = FakeTransport._response("a" * 32, True, 0, False, "42", "").decode("utf-8")
        with self.assertRaises(TianheRError) as raised:
            session._parse_response(body[:-1])
        self.assertEqual(raised.exception.code, "tianhe_r_session_protocol_invalid")
        with self.assertRaises(TianheRError):
            session._parse_response("garbage")

    def test_config_requires_lifetime_below_walltime(self):
        with self.assertRaises(TianheRError) as raised:
            session.PersistentSessionConfig.from_env({
                "A1_TIANHE_R_SESSION_WALLTIME": "00:10:00",
                "A1_TIANHE_R_SESSION_MAX_LIFETIME": "3300",
            })
        self.assertEqual(raised.exception.code, "tianhe_r_session_config_invalid")

    def test_config_rejects_invalid_paths(self):
        for environ in ({"A1_TIANHE_R_SESSION_ROOT": "relative"},
                        {"A1_TIANHE_R_SESSION_ROOT": "/tmp/../etc"},
                        {"A1_TIANHE_R_SSH_TARGET": "bad target"},
                        {"A1_TIANHE_R_SESSION_POLL_SECONDS": "0"}):
            with self.assertRaises(TianheRError):
                session.PersistentSessionConfig.from_env(environ)

    def test_config_env_overrides(self):
        config = session.PersistentSessionConfig.from_env({
            "A1_TIANHE_R_SESSION_ROOT": "/vol8/home/hnyy_lc/chat/sessions",
            "A1_TIANHE_R_SESSION_WALLTIME": "02:00:00",
            "A1_TIANHE_R_SESSION_IDLE_TIMEOUT": "120",
            "A1_TIANHE_R_SESSION_MAX_LIFETIME": "6000",
            "A1_TIANHE_R_SESSION_KEEP_SCRATCH": "1",
        })
        self.assertEqual(config.remote_root, "/vol8/home/hnyy_lc/chat/sessions")
        self.assertEqual(config.idle_timeout_seconds, 120)
        self.assertEqual(config.max_lifetime_seconds, 6_000)
        self.assertTrue(config.keep_scratch)


class _RunnerRecorder:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def __call__(self, command, stdin):
        self.calls.append((command, stdin))
        return self.responses.pop(0)


class SshTransportTests(unittest.TestCase):
    def make(self, responses):
        config = session.PersistentSessionConfig()
        recorder = _RunnerRecorder(responses)
        return session.SshSessionTransport(config, recorder), recorder

    def test_stage_and_submit(self):
        transport, recorder = self.make([(0, b"Submitted batch job 7287099\n", b"")])
        files = {"run.sh": b"#!/bin/bash\n", "supervisor.R": b"cat(1)\n"}
        job_id = transport.stage_and_submit("/vol8/home/hnyy_lc/zhisheng-chat-r/sessions/chat-1",
                                            files, job_name="a1rs-deadbeef")
        self.assertEqual(job_id, "7287099")
        command, stdin = recorder.calls[0]
        self.assertIn("yhbatch run.sh", command)
        with tarfile.open(fileobj=io.BytesIO(stdin), mode="r") as archive:
            self.assertEqual(sorted(archive.getnames()), ["run.sh", "supervisor.R"])

    def test_write_text_is_base64_over_stdin(self):
        transport, recorder = self.make([(0, b"", b"")])
        transport.write_text("/vol8/home/hnyy_lc/zhisheng-chat-r/sessions/chat-1",
                             "requests/" + "a" * 32 + ".R", "x <- 'ü'\n")
        command, stdin = recorder.calls[0]
        self.assertIn("base64 -d", command)
        self.assertEqual(base64.b64decode(stdin).decode("utf-8"), "x <- 'ü'\n")

    def test_write_rejects_unknown_name(self):
        transport, recorder = self.make([])
        with self.assertRaises(TianheRError):
            transport.write_text("/vol8/home/hnyy_lc/zhisheng-chat-r/sessions/chat-1",
                                 "../../etc/passwd", "x")
        self.assertEqual(recorder.calls, [])

    def test_read_and_poll(self):
        transport, recorder = self.make([
            (0, b"running\n", b""),
            (0, b"RES\nA1R1\n", b""),
            (0, b"STATE\nidle_exit 1\n", b""),
            (0, b"WAIT\n", b""),
            (3, b"", b""),
            (0, b"idle", b""),
        ])
        base = "/vol8/home/hnyy_lc/zhisheng-chat-r/sessions/chat-1"
        self.assertEqual(transport.read_text(base, "heartbeat", 100), "running\n")
        self.assertEqual(transport.poll_request(base, "a" * 32, 100), ("ready", "A1R1\n"))
        self.assertEqual(transport.poll_request(base, "a" * 32, 100), ("exited", "idle_exit 1\n"))
        self.assertEqual(transport.poll_request(base, "a" * 32, 100), ("waiting", None))
        self.assertIsNone(transport.read_text(base, "ready", 100))
        self.assertEqual(transport.job_state("7287099"), "running")

    def test_job_state_empty_is_gone(self):
        transport, _ = self.make([(0, b"", b"")])
        self.assertEqual(transport.job_state("7287099"), "gone")

    def test_cleanup_guards_remote_root(self):
        transport, recorder = self.make([(0, b"", b"")])
        transport.cleanup("/etc")
        self.assertEqual(recorder.calls, [])
        transport.cleanup("/vol8/home/hnyy_lc/zhisheng-chat-r/sessions/chat-1")
        self.assertIn("rm -rf", recorder.calls[0][0])


if __name__ == "__main__":
    unittest.main(verbosity=2)
