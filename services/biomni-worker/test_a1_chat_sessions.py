from __future__ import annotations

import threading
import unittest

from a1_chat_sessions import ChatSessionError, ChatSessions


class FakeSession:
    def __init__(self, session_id: str, max_calls: int):
        self.session_id = session_id
        self.max_calls = max_calls
        self.calls: list[tuple[str, str, int]] = []
        self.closed = False

    def execute(self, language: str, code: str, timeout_seconds: int = 600) -> dict:
        self.calls.append((language, code, timeout_seconds))
        return {"status": "completed", "text": f"{self.session_id}:{code}"}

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
        with self.assertRaises(ChatSessionError) as caught:
            sessions.execute("c1", "python", "print(1)")
        self.assertEqual(caught.exception.code, "chat_execution_failed")
        self.assertNotIn("secret", str(caught.exception))

    def test_concurrent_execute_keeps_one_sandbox(self) -> None:
        threads = [
            threading.Thread(target=self.sessions.execute, args=("c1", "python", str(i)))
            for i in range(8)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(len(self.created), 1)
        self.assertEqual(len(self.created[0].calls), 8)


if __name__ == "__main__":
    unittest.main()
