from __future__ import annotations

import os
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import tianhe_r_session as session
from a1_chat_server import build_r_executor, build_sessions
from a1_chat_sessions import ChatSessionError, ChatSessions
from tianhe_r_bridge import TianheRChatExecutor, TianheRError
from test_tianhe_r_session import FakeClock, FakeTransport


def make_config(**overrides):
    values = dict(walltime="00:30:00", max_lifetime_seconds=1_200,
                  idle_timeout_seconds=300, startup_timeout_seconds=2,
                  request_timeout_seconds=5, shutdown_timeout_seconds=2,
                  poll_interval_seconds=0.2, tenant_id="tenant-a")
    values.update(overrides)
    return session.PersistentSessionConfig(**values)


def make_adapter(transport=None, config=None, store=None):
    clock = FakeClock()
    return session.PersistentRChatExecutor(
        config or make_config(), transport=transport or FakeTransport(),
        clock=clock, wall_clock=lambda: 1_700_000_000 + clock() - 1_000,
        sleep=clock.sleep, token_store=store)


class DyingTransport(FakeTransport):
    """Answers the first poll with 'job exited', then behaves normally."""

    def __init__(self):
        super().__init__()
        self.die_once = True

    def poll_request(self, session_dir, request_id, limit):
        if self.die_once:
            self.die_once = False
            return "exited", "idle_exit 1\n"
        return super().poll_request(session_dir, request_id, limit)


class RecordingFactory:
    def __init__(self):
        self.created = []

    def __call__(self, session_id, max_calls):
        sandbox = RecordingSession(session_id)
        self.created.append(sandbox)
        return sandbox


class RecordingSession:
    def __init__(self, session_id):
        self.session_id = session_id
        self.calls = []
        self.closed = False

    def execute(self, language, code, timeout_seconds=600):
        self.calls.append((language, code, timeout_seconds))
        return {"status": "completed", "text": "sandbox:" + code}

    def close(self):
        self.closed = True


def server_config():
    return SimpleNamespace(
        cgroup_root=Path("/sys/fs/cgroup/biogenius"), source_root=Path("/src"),
        source_lock=Path("/lock"), runtime_root=Path("/rt"),
        python_executable=Path("/rt/bin/python"), bwrap_executable=None,
        max_pids=32, rscript=None, r_runtime_root=None, cpu_seconds=60,
        max_sessions=4, idle_seconds=900, max_calls=500,
        session_wall_seconds=60)


class SelectionTests(unittest.TestCase):
    def test_backend_selection_defaults_off(self):
        self.assertIsNone(build_r_executor({}))
        self.assertIsNone(build_r_executor({"A1_TIANHE_R": "0"}))
        self.assertIsNone(build_r_executor({"A1_TIANHE_R_PERSISTENT": "1"}))

    def test_persistent_flag_selects_session_executor(self):
        executor = build_r_executor({"A1_TIANHE_R": "1", "A1_TIANHE_R_PERSISTENT": "1",
                                     "A1_TIANHE_R_SESSION_TENANT": "tenant-a"})
        self.assertIsInstance(executor, session.PersistentRChatExecutor)

    def test_persistent_mode_requires_an_explicit_tenant(self):
        with self.assertRaises(TianheRError) as raised:
            build_r_executor({"A1_TIANHE_R": "1", "A1_TIANHE_R_PERSISTENT": "1"})
        self.assertEqual(raised.exception.code, "tianhe_r_tenant_required")

    def test_per_job_executor_is_the_default_tianhe_mode(self):
        executor = build_r_executor({"A1_TIANHE_R": "1"})
        self.assertIsInstance(executor, TianheRChatExecutor)
        self.assertNotIsInstance(executor, session.PersistentRChatExecutor)

    def test_invalid_persistent_config_is_refused(self):
        with self.assertRaises(TianheRError) as raised:
            build_r_executor({"A1_TIANHE_R": "1", "A1_TIANHE_R_PERSISTENT": "1",
                              "A1_TIANHE_R_SESSION_TENANT": "tenant-a",
                              "A1_TIANHE_R_SESSION_WALLTIME": "00:05:00",
                              "A1_TIANHE_R_SESSION_MAX_LIFETIME": "600"})
        self.assertEqual(raised.exception.code, "tianhe_r_session_config_invalid")

    def test_build_sessions_default_off_has_no_r_executor(self):
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("A1_TIANHE_R", None)
            os.environ.pop("A1_TIANHE_R_PERSISTENT", None)
            sessions = build_sessions(server_config())
        try:
            self.assertIsNone(sessions._r_executor)
        finally:
            sessions.shutdown()

    def test_build_sessions_selects_persistent_backend(self):
        with patch.dict(os.environ, {"A1_TIANHE_R": "1", "A1_TIANHE_R_PERSISTENT": "1",
                                     "A1_TIANHE_R_SESSION_TENANT": "tenant-a"}):
            sessions = build_sessions(server_config())
        try:
            self.assertIsInstance(sessions._r_executor, session.PersistentRChatExecutor)
        finally:
            sessions.shutdown()


class ExecutorTests(unittest.TestCase):
    def test_first_execute_starts_and_second_reuses(self):
        transport = FakeTransport()
        executor = make_adapter(transport)
        first = executor.execute("chat-1", "x <- 41")
        self.assertEqual(first["status"], "completed")
        self.assertEqual(first["text"], "")
        self.assertNotIn("sessionRestarted", first)  # new session, not a restart
        second = executor.execute("chat-1", "cat(x + 1)")
        self.assertEqual(second["text"], "42")
        self.assertNotIn("sessionRestarted", second)
        self.assertEqual(transport.job_counter, 7_280_001)  # one submission

    def test_new_worker_attaches_and_keeps_state(self):
        transport = FakeTransport()
        store = {}
        first_worker = make_adapter(transport, store=store)
        first_worker.execute("chat-1", "x <- 41")
        # A new adapter is a new worker process: the in-memory table is empty,
        # so the first execute must attach (with the cached token) instead of
        # submitting again.
        restarted_worker = make_adapter(transport, store=store)
        result = restarted_worker.execute("chat-1", "cat(x + 1)")
        self.assertEqual(result["text"], "42")
        self.assertEqual(transport.job_counter, 7_280_001)
        self.assertEqual(transport.cancelled, [])

    def test_expired_remote_session_starts_a_new_one(self):
        transport = FakeTransport()
        executor = make_adapter(transport)
        executor.execute("chat-1", "x <- 41")
        # Drop the local handle: the next execute must attach, discover the
        # remote session expired, and start a fresh one.
        executor._sessions.pop("chat-1")
        transport.sessions["chat-1"]["files"]["state"] = "idle_exit 1\n"
        result = executor.execute("chat-1", "x <- 7; cat(x)")
        self.assertEqual(result["text"], "7")
        self.assertTrue(result["sessionRestarted"])
        self.assertEqual(transport.job_counter, 7_280_002)

    def test_dead_job_mid_request_retries_once(self):
        transport = DyingTransport()
        executor = make_adapter(transport)
        result = executor.execute("chat-1", "x <- 1")
        self.assertEqual(result["status"], "completed")
        self.assertTrue(result["sessionRestarted"])
        self.assertEqual(transport.job_counter, 7_280_002)

    def test_startup_failure_propagates(self):
        executor = make_adapter(FakeTransport(ready=False),
                                make_config(startup_timeout_seconds=1))
        with self.assertRaises(TianheRError) as raised:
            executor.execute("chat-1", "cat(1)")
        self.assertEqual(raised.exception.code, "tianhe_r_session_start_timeout")

    def test_close_is_graceful_and_idempotent(self):
        transport = FakeTransport()
        executor = make_adapter(transport)
        executor.execute("chat-1", "x <- 1")
        self.assertTrue(executor.close("chat-1"))
        self.assertFalse(executor.close("chat-1"))
        self.assertIn("shutdown", transport.sessions["chat-1"]["files"])
        self.assertEqual(transport.cleaned,
                         ["/vol8/home/hnyy_lc/zhisheng-chat-r/sessions/tenant-a/chat-1"])

    def test_close_all_cancels_remaining_sessions(self):
        transport = FakeTransport()
        executor = make_adapter(transport)
        executor.execute("chat-1", "x <- 1")
        executor.execute("chat-2", "y <- 2")
        executor.close_all()
        self.assertEqual(len(transport.cancelled), 2)
        self.assertEqual(executor._sessions, {})


class ChatSessionsRoutingTests(unittest.TestCase):
    def test_r_is_served_by_persistent_executor_without_a_sandbox(self):
        factory = RecordingFactory()
        transport = FakeTransport()
        sessions = ChatSessions(factory, r_executor=make_adapter(transport))
        try:
            result = sessions.execute("chat-1", "r", "x <- 41", 60)
            self.assertEqual(result["status"], "completed")
            self.assertEqual(factory.created, [])
            self.assertEqual(sessions.execute("chat-1", "r", "cat(x + 1)", 60)["text"], "42")
            self.assertEqual(len(factory.created), 0)
        finally:
            sessions.shutdown()

    def test_python_still_uses_the_sandbox_factory(self):
        factory = RecordingFactory()
        sessions = ChatSessions(factory, r_executor=make_adapter())
        try:
            result = sessions.execute("chat-1", "python", "print(1)", 60)
            self.assertEqual(result["text"], "sandbox:print(1)")
            self.assertEqual(len(factory.created), 1)
        finally:
            sessions.shutdown()

    def test_close_closes_persistent_only_session(self):
        transport = FakeTransport()
        sessions = ChatSessions(RecordingFactory(), r_executor=make_adapter(transport))
        try:
            sessions.execute("chat-1", "r", "x <- 1", 60)
            self.assertTrue(sessions.close("chat-1"))
            self.assertIn("shutdown", transport.sessions["chat-1"]["files"])
        finally:
            sessions.shutdown()

    def test_close_all_cancels_persistent_sessions(self):
        transport = FakeTransport()
        sessions = ChatSessions(RecordingFactory(), r_executor=make_adapter(transport))
        try:
            sessions.execute("chat-1", "r", "x <- 1", 60)
            sessions.close_all()
            self.assertEqual(len(transport.cancelled), 1)
        finally:
            sessions.shutdown()

    def test_default_off_keeps_r_in_the_sandbox(self):
        factory = RecordingFactory()
        sessions = ChatSessions(factory)
        try:
            result = sessions.execute("chat-1", "r", "1 + 1", 60)
        finally:
            sessions.shutdown()
        self.assertEqual(result["text"], "sandbox:1 + 1")
        self.assertEqual(len(factory.created), 1)

    def test_startup_failure_becomes_a_stable_chat_error(self):
        sessions = ChatSessions(RecordingFactory(),
                                r_executor=make_adapter(FakeTransport(ready=False),
                                                        make_config(startup_timeout_seconds=1)))
        try:
            with self.assertRaises(ChatSessionError) as raised:
                sessions.execute("chat-1", "r", "cat(1)", 60)
        finally:
            sessions.shutdown()
        self.assertEqual(raised.exception.code, "tianhe_r_session_start_timeout")

    def test_mixed_conversation_closes_both_backends(self):
        factory = RecordingFactory()
        transport = FakeTransport()
        sessions = ChatSessions(factory, r_executor=make_adapter(transport))
        try:
            sessions.execute("chat-1", "r", "x <- 1", 60)
            sessions.execute("chat-1", "python", "print(1)", 60)
            self.assertTrue(sessions.close("chat-1"))
        finally:
            sessions.shutdown()
        self.assertTrue(factory.created[0].closed)
        self.assertIn("shutdown", transport.sessions["chat-1"]["files"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
