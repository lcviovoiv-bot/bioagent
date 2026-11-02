import sys
from pathlib import Path
import threading
import time
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "biomni-worker"))
from a1_docker_frames import A1FrameClient
from a1_docker_session import A1DockerSession, SessionError


class Client(A1FrameClient):
    def __init__(self):
        self.closed = False
        self.calls = 0
        self.result = {"ok": True, "text": "ok"}
        self.entered = threading.Event()
        self.release = threading.Event()
        self.block = False

    def execute(self, language, code, timeout):
        self.calls += 1
        self.entered.set()
        if self.block:
            self.release.wait(2)
        return self.result

    def export_artifacts(self, names, timeout):
        return [{"name": names[0], "data": b"untrusted"}]

    def close(self):
        self.closed = True
        self.release.set()


class Tests(unittest.TestCase):
    def test_budget_and_persistent_client(self):
        client = Client()
        session = A1DockerSession(client, 2, 60)
        self.assertEqual(session.execute("python", "x=1", 2),
                         {"status": "completed", "text": "ok", "callCount": 1})
        self.assertEqual(session.execute("r", "x", 2)["callCount"], 2)
        with self.assertRaisesRegex(SessionError, "budget_exhausted"):
            session.execute("bash", "true", 2)
        self.assertEqual(client.calls, 2)
        with self.assertRaisesRegex(SessionError, "sandbox_cleanup_unverified"):
            session.close()

    def test_failure_poisoned_and_no_retry(self):
        client = Client()
        client.result = {"ok": False, "error": "secret"}
        session = A1DockerSession(client, 2, 60)
        for _ in range(2):
            with self.assertRaisesRegex(SessionError, "a1_session_unknown") as error:
                session.execute("python", "secret", 2)
            self.assertNotIn("secret", str(error.exception))
        self.assertEqual(client.calls, 1)
        self.assertTrue(client.closed)

    def test_cancel_racing_execution_never_returns_success(self):
        client = Client()
        client.block = True
        session = A1DockerSession(client, 2, 60)
        outcomes = []
        def execute():
            try:
                outcomes.append(session.execute("python", "x", 2))
            except SessionError as error:
                outcomes.append(error.code)
        thread = threading.Thread(target=execute)
        thread.start()
        self.assertTrue(client.entered.wait(1))
        with self.assertRaisesRegex(SessionError, "sandbox_cleanup_unverified"):
            session.cancel()
        thread.join(2)
        self.assertEqual(outcomes, ["a1_session_unknown"])
        self.assertTrue(client.closed)

    def test_competing_execute_poisons_both(self):
        client = Client()
        client.block = True
        session = A1DockerSession(client, 2, 60)
        outcomes = []
        def execute():
            try:
                session.execute("python", "x", 2)
            except SessionError as error:
                outcomes.append(error.code)
        thread = threading.Thread(target=execute)
        thread.start()
        self.assertTrue(client.entered.wait(1))
        execute()
        thread.join(2)
        self.assertEqual(outcomes.count("a1_session_unknown"), 2)
        self.assertEqual(client.calls, 1)

    def test_terminal_export_only_returns_untrusted_bytes(self):
        client = Client()
        session = A1DockerSession(client, 2, 60)
        self.assertEqual(session.export_artifacts(["x.txt"], 2)[0]["data"], b"untrusted")
        with self.assertRaisesRegex(SessionError, "a1_session_unknown"):
            session.execute("python", "x", 2)
        with self.assertRaisesRegex(SessionError, "sandbox_cleanup_unverified"):
            session.close()

    def test_wall_deadline_interrupts(self):
        client = Client()
        client.block = True
        session = A1DockerSession(client, 2, 1)
        with self.assertRaisesRegex(SessionError, "a1_session_unknown"):
            session.execute("python", "x", 2)
        self.assertTrue(client.closed)

    def test_controller_finally_cannot_report_cleanup_success(self):
        session = A1DockerSession(Client(), 1, 60)
        def controller():
            try:
                return session.execute("python", "x", 1)
            finally:
                session.close()
        with self.assertRaisesRegex(SessionError, "sandbox_cleanup_unverified"):
            controller()
        # Repeated close and cancel also cannot imply cleanup was proven.
        for operation in (session.close, session.cancel):
            with self.assertRaisesRegex(SessionError, "sandbox_cleanup_unverified"):
                operation()

    def test_invalid_requests_do_not_consume_budget(self):
        client = Client()
        session = A1DockerSession(client, 1, 60)
        for language, code, timeout in [("bad", "x", 1), ("python", "\ud800", 1), ("python", "x", True)]:
            with self.assertRaises(SessionError):
                session.execute(language, code, timeout)
        self.assertEqual(session.execute("python", "x", 1)["callCount"], 1)
        with self.assertRaisesRegex(SessionError, "sandbox_cleanup_unverified"):
            session.close()


if __name__ == "__main__":
    unittest.main()
