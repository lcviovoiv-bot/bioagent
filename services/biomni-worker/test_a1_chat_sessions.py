from __future__ import annotations

import threading
import time
import unittest

from a1_chat_sessions import ChatSessionError, ChatSessions


def run_with_timeout(fn, timeout: float = 3.0) -> dict:
    """Run fn in a helper thread so a regression cannot hang the suite."""
    box: dict = {}

    def target() -> None:
        try:
            box["value"] = fn()
        except BaseException as error:  # noqa: BLE001 - re-raised by the caller
            box["error"] = error

    thread = threading.Thread(target=target, daemon=True)
    thread.start()
    thread.join(timeout)
    if thread.is_alive():
        raise AssertionError(f"call did not return within {timeout:.1f}s")
    return box


class FakeSession:
    def __init__(self, session_id: str, max_calls: int):
        self.session_id = session_id
        self.max_calls = max_calls
        self.calls: list[tuple[str, str, int]] = []
        self.closed = False
        self._guard = threading.Lock()

    def execute(self, language: str, code: str, timeout_seconds: int = 600) -> dict:
        with self._guard:
            self.calls.append((language, code, timeout_seconds))
        return {"status": "completed", "text": f"{self.session_id}:{code}"}

    def close(self) -> None:
        self.closed = True


class TimeoutOnceSession(FakeSession):
    """First execute times out; the sandbox is then cancelled permanently."""

    def __init__(self, session_id: str, max_calls: int):
        super().__init__(session_id, max_calls)
        self.timed_out = False

    def execute(self, language: str, code: str, timeout_seconds: int = 600) -> dict:
        if not self.timed_out:
            self.timed_out = True
            raise ChatSessionError("sandbox_timeout")
        return super().execute(language, code, timeout_seconds)


class SerialSession:
    """Records how many execute() calls overlap inside one sandbox."""

    def __init__(self) -> None:
        self.active = 0
        self.max_active = 0
        self.calls: list[str] = []
        self.closed = False
        self._guard = threading.Lock()

    def execute(self, language: str, code: str, timeout_seconds: int = 600) -> dict:
        with self._guard:
            self.active += 1
            self.max_active = max(self.max_active, self.active)
        time.sleep(0.005)
        with self._guard:
            self.active -= 1
            self.calls.append(code)
        return {"status": "completed", "text": code}

    def close(self) -> None:
        self.closed = True


class ChatSessionsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.created: list[FakeSession] = []
        self.now = 1000.0

        def factory(session_id: str, max_calls: int) -> FakeSession:
            session = FakeSession(session_id, max_calls)
            self.created.append(session)
            return session

        self.sessions = ChatSessions(factory, max_sessions=2, idle_seconds=60, max_calls=7, clock=lambda: self.now)

    def tearDown(self) -> None:
        self.sessions.shutdown()

    def test_reuses_one_session_across_execute_blocks(self) -> None:
        first = self.sessions.execute("c1", "python", "x=1")
        second = self.sessions.execute("c1", "python", "print(x)")
        self.assertEqual(first["text"], "c1:x=1")
        self.assertEqual(second["text"], "c1:print(x)")
        self.assertEqual(len(self.created), 1)
        self.assertEqual([call[1] for call in self.created[0].calls], ["x=1", "print(x)"])
        self.assertEqual(self.created[0].max_calls, 7)

    def test_isolates_sessions_and_evicts_the_oldest(self) -> None:
        self.sessions.execute("c1", "python", "1")
        self.sessions.execute("c2", "python", "2")
        self.sessions.execute("c3", "python", "3")
        self.assertEqual(len(self.created), 3)
        self.assertTrue(self.created[0].closed)
        self.assertEqual(self.sessions.size, 2)

    def test_idle_sessions_are_reaped(self) -> None:
        self.sessions.execute("c1", "python", "1")
        self.now += 61
        self.sessions.execute("c2", "python", "2")
        self.assertTrue(self.created[0].closed)
        self.assertEqual(self.sessions.size, 1)

    def test_close_is_idempotent_and_validates_id(self) -> None:
        self.sessions.execute("c1", "python", "1")
        self.assertTrue(self.sessions.close("c1"))
        self.assertFalse(self.sessions.close("c1"))
        with self.assertRaises(ChatSessionError):
            self.sessions.close("../bad")

    def test_rejects_invalid_requests(self) -> None:
        for args in [
            ("bad id", "python", "1", 600),
            ("c1", "javascript", "1", 600),
            ("c1", "python", "", 600),
            ("c1", "python", "1", 0),
            ("c1", "python", "1", True),
        ]:
            with self.assertRaises(ChatSessionError):
                self.sessions.execute(*args)

    def test_wraps_session_failure_without_leaking_text(self) -> None:
        class Broken:
            def execute(self, *args):
                raise RuntimeError("secret code and path")

            def close(self):
                pass

        sessions = ChatSessions(lambda sid, calls: Broken(), max_sessions=1, idle_seconds=60, max_calls=1)
        self.addCleanup(sessions.shutdown)
        with self.assertRaises(ChatSessionError) as caught:
            sessions.execute("c1", "python", "print(1)")
        self.assertEqual(caught.exception.code, "chat_execution_failed")
        self.assertNotIn("secret", str(caught.exception))

    def test_timeout_evicts_the_cancelled_sandbox(self) -> None:
        created: list[TimeoutOnceSession] = []

        def factory(session_id: str, max_calls: int) -> TimeoutOnceSession:
            session = TimeoutOnceSession(session_id, max_calls) if not created else FakeSession(session_id, max_calls)
            created.append(session)
            return session

        sessions = ChatSessions(factory, max_sessions=2, idle_seconds=60, max_calls=7, clock=lambda: self.now)
        try:
            with self.assertRaises(ChatSessionError) as ctx:
                sessions.execute("c-timeout", "python", "sleep", timeout_seconds=1)
            self.assertEqual(ctx.exception.code, "sandbox_timeout")
            result = sessions.execute("c-timeout", "python", "print(1)", timeout_seconds=1)
            self.assertEqual(result["text"], "c-timeout:print(1)")
            self.assertEqual(len(created), 2)
            self.assertTrue(created[0].closed)
        finally:
            sessions.shutdown()

    def test_concurrent_execute_keeps_one_sandbox(self) -> None:
        created: list[SerialSession] = []
        sessions = ChatSessions(
            lambda sid, calls: created.append(SerialSession()) or created[-1],
            max_sessions=2,
            idle_seconds=60,
            max_calls=7,
        )
        self.addCleanup(sessions.shutdown)
        barrier = threading.Barrier(8)
        errors: list[BaseException] = []

        def worker(index: int) -> None:
            try:
                barrier.wait(timeout=5)
                sessions.execute("c1", "python", str(index))
            except BaseException as error:  # noqa: BLE001 - asserted below
                errors.append(error)

        threads = [threading.Thread(target=worker, args=(index,)) for index in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=5)
        self.assertFalse(any(thread.is_alive() for thread in threads))
        self.assertEqual(errors, [])
        self.assertEqual(len(created), 1)
        self.assertEqual(sorted(created[0].calls), sorted(str(index) for index in range(8)))
        self.assertEqual(created[0].max_active, 1)

    def test_owner_thread_stops_cleanly_and_rejects_later_work(self) -> None:
        self.sessions.execute("c1", "python", "1")
        self.sessions.shutdown()
        self.assertTrue(self.sessions.stopped)

        outcome = run_with_timeout(lambda: self.sessions.execute("c1", "python", "2"))
        self.assertIsInstance(outcome.get("error"), ChatSessionError)
        self.assertEqual(outcome["error"].code, "chat_session_owner_unavailable")

        close_outcome = run_with_timeout(lambda: self.sessions.close("c1"))
        self.assertIsInstance(close_outcome.get("error"), ChatSessionError)
        self.assertEqual(close_outcome["error"].code, "chat_session_owner_unavailable")

        # Both cleanup entry points are safe after the owner is gone.
        self.assertNotIn("error", run_with_timeout(self.sessions.close_all))
        self.assertNotIn("error", run_with_timeout(self.sessions.shutdown))

    def test_shutdown_is_idempotent_across_threads(self) -> None:
        self.sessions.execute("c1", "python", "1")
        barrier = threading.Barrier(4)
        errors: list[BaseException] = []

        def stop() -> None:
            try:
                barrier.wait(timeout=5)
                self.sessions.shutdown()
                self.sessions.shutdown()
            except BaseException as error:  # noqa: BLE001 - asserted below
                errors.append(error)

        threads = [threading.Thread(target=stop) for _ in range(4)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=10)
        self.assertFalse(any(thread.is_alive() for thread in threads))
        self.assertEqual(errors, [])
        self.assertTrue(self.sessions.stopped)
        self.assertNotIn("error", run_with_timeout(self.sessions.close_all))
        self.assertEqual(len(self.created), 1)

    def test_close_all_while_owner_is_draining_does_not_queue_behind_sentinel(self) -> None:
        started = threading.Event()
        release = threading.Event()

        class BlockingSession:
            def __init__(self) -> None:
                self.closed = False

            def execute(self, language: str, code: str, timeout_seconds: int = 600) -> dict:
                started.set()
                release.wait(10)
                return {"status": "completed", "text": "ok"}

            def close(self) -> None:
                self.closed = True

        sessions = ChatSessions(lambda sid, calls: BlockingSession(), max_sessions=1, idle_seconds=60, max_calls=1)
        self.addCleanup(sessions.shutdown)
        self.addCleanup(release.set)
        execution = threading.Thread(target=sessions.execute, args=("c1", "python", "1"), daemon=True)
        execution.start()
        self.assertTrue(started.wait(5))
        stopper = threading.Thread(target=sessions.shutdown, daemon=True)
        stopper.start()
        deadline = time.monotonic() + 5
        while not sessions.stopped and time.monotonic() < deadline:
            time.sleep(0.005)
        self.assertTrue(sessions.stopped)

        # The old implementation queued this behind the shutdown sentinel and
        # waited forever; it must return promptly now.
        began = time.monotonic()
        outcome = run_with_timeout(sessions.close_all, timeout=2)
        self.assertLess(time.monotonic() - began, 1.0)
        self.assertNotIn("error", outcome)

        release.set()
        execution.join(timeout=5)
        stopper.join(timeout=10)
        self.assertFalse(execution.is_alive())
        self.assertFalse(stopper.is_alive())
        self.assertNotIn("error", run_with_timeout(sessions.close_all))
        self.assertNotIn("error", run_with_timeout(sessions.shutdown))

    def test_close_all_closes_every_session_and_sessions_can_be_recreated(self) -> None:
        self.sessions.execute("c1", "python", "1")
        self.sessions.execute("c2", "python", "2")
        self.sessions.close_all()
        self.assertEqual(self.sessions.size, 0)
        self.assertTrue(all(session.closed for session in self.created))
        result = self.sessions.execute("c3", "python", "3")
        self.assertEqual(result["text"], "c3:3")
        self.assertEqual(len(self.created), 3)

    def test_close_all_survives_a_failing_close(self) -> None:
        class CloseBoom(FakeSession):
            def close(self) -> None:
                self.closed = True
                raise RuntimeError("close failed")

        sessions = ChatSessions(lambda sid, calls: CloseBoom(sid, calls), max_sessions=1, idle_seconds=60, max_calls=1)
        self.addCleanup(sessions.shutdown)
        sessions.execute("c1", "python", "1")
        sessions.close_all()
        self.assertEqual(sessions.size, 0)
        sessions.close_all()
        self.assertNotIn("error", run_with_timeout(sessions.shutdown))

    def test_language_validation_rejects_unhashable_values(self) -> None:
        for language in (["python"], {"python": 1}, None, 1, True):
            with self.assertRaises(ChatSessionError) as caught:
                self.sessions.execute("c1", language, "1")
            self.assertEqual(caught.exception.code, "chat_language_invalid")
        self.assertEqual(self.sessions.size, 0)
        self.assertEqual(self.created, [])

    def test_code_validation_rejects_surrogates_and_oversized_bodies(self) -> None:
        for code in ("\ud800", "x" * 512_001):
            with self.assertRaises(ChatSessionError) as caught:
                self.sessions.execute("c1", "python", code)
            self.assertEqual(caught.exception.code, "chat_code_invalid")
        self.assertEqual(self.created, [])

    def test_configuration_bounds_are_enforced(self) -> None:
        for kwargs in (
            {"max_sessions": 0},
            {"max_sessions": 33},
            {"max_sessions": True},
            {"idle_seconds": 29},
            {"idle_seconds": 86_401},
            {"max_calls": 0},
            {"max_calls": 501},
        ):
            with self.assertRaises(ChatSessionError):
                ChatSessions(lambda sid, calls: FakeSession(sid, calls), **kwargs)

    def test_factory_error_code_is_propagated(self) -> None:
        class CodedError(Exception):
            code = "chat_sandbox_unavailable"

        def factory(session_id: str, max_calls: int):
            raise CodedError("secret path")

        sessions = ChatSessions(factory, max_sessions=1, idle_seconds=60, max_calls=1)
        self.addCleanup(sessions.shutdown)
        with self.assertRaises(ChatSessionError) as caught:
            sessions.execute("c1", "python", "1")
        self.assertEqual(caught.exception.code, "chat_sandbox_unavailable")
        self.assertNotIn("secret", str(caught.exception))

    def test_invalid_execution_result_is_a_stable_refusal(self) -> None:
        class Wrong:
            def execute(self, *args):
                return {"status": "failed", "text": "partial"}

            def close(self):
                pass

        sessions = ChatSessions(lambda sid, calls: Wrong(), max_sessions=1, idle_seconds=60, max_calls=1)
        self.addCleanup(sessions.shutdown)
        with self.assertRaises(ChatSessionError) as caught:
            sessions.execute("c1", "python", "1")
        self.assertEqual(caught.exception.code, "chat_execution_result_invalid")


if __name__ == "__main__":
    unittest.main()
