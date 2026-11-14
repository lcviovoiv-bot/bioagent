"""Experimental, controller-owned A1 frame session; never a security boundary.

This adapter is deliberately not wired into RPC. The caller must establish the
approved lifecycle and isolation before construction. Artifact bytes remain
untrusted and unpublished; this module has no file publication API or cleanup
proof, and transport/container removal is not A1-level cleanup proof. Its
export_artifacts signature is experimental and is not compatible with the
upstream controller artifact publication interface; do not attach this session
to that controller or RPC.
"""
from __future__ import annotations

import threading
import time

try:
    from .a1_docker_frames import A1FrameClient, MAX_SOURCE_BYTES
except ImportError:
    from a1_docker_frames import A1FrameClient, MAX_SOURCE_BYTES

try:
    from .a1_languages import LANGUAGES
except ImportError:
    from a1_languages import LANGUAGES


class SessionError(Exception):
    """Stable error without untrusted request or response content."""
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class A1DockerSession:
    """One stateful session. Any ambiguous outcome permanently poisons it.

    The injected frame client must be a ready A1FrameClient. Its transport must
    honor deadlines and close must interrupt pending I/O. No cleanup assertion
    can be derived from the result of close or terminal export.
    """
    def __init__(self, client: A1FrameClient, max_calls: int, wall_seconds: int):
        # Executor semantic ceiling: Biomni's recursion_limit is 500.
        if (not isinstance(client, A1FrameClient) or type(max_calls) is not int
                or not 1 <= max_calls <= 500 or type(wall_seconds) is not int
                or not 1 <= wall_seconds <= 86400):
            raise SessionError("a1_session_config_invalid")
        self._client = client
        self._max_calls = max_calls
        self._calls = 0
        self._deadline = time.monotonic() + wall_seconds
        self._lock = threading.Lock()
        self._state = "ready"
        self._busy = False
        self._stop = threading.Event()
        self._watchdog = threading.Thread(target=self._watch, daemon=True)
        self._watchdog.start()

    def _watch(self):
        if not self._stop.wait(max(0.0, self._deadline - time.monotonic())):
            self._poison()

    def _poison(self):
        with self._lock:
            self._state = "unknown"
            self._stop.set()
        try:
            self._client.close()
        except BaseException:
            pass

    def _begin(self, timeout, count):
        if type(timeout) is not int or not 1 <= timeout <= 3600:
            raise SessionError("a1_execution_request_invalid")
        poison = False
        with self._lock:
            if self._state != "ready":
                raise SessionError("a1_session_unknown")
            if self._busy or time.monotonic() >= self._deadline:
                self._state = "unknown"
                self._stop.set()
                poison = True
            elif count and self._calls >= self._max_calls:
                raise SessionError("a1_execution_budget_exhausted")
            else:
                self._busy = True
                if count:
                    self._calls += 1
                return min(float(timeout), self._deadline - time.monotonic()), self._calls
        if poison:
            self._poison()
        raise SessionError("a1_session_unknown")

    def _finish(self, terminal=False):
        with self._lock:
            if self._state != "ready" or time.monotonic() >= self._deadline:
                self._state = "unknown"
                self._stop.set()
                raise SessionError("a1_session_unknown")
            self._busy = False
            if terminal:
                self._state = "terminal"
                self._stop.set()

    def execute(self, language: str, code: str, timeout_seconds: int) -> dict:
        try:
            valid = (isinstance(language, str) and language in LANGUAGES
                     and isinstance(code, str) and len(code.encode("utf-8")) <= MAX_SOURCE_BYTES)
        except UnicodeEncodeError:
            valid = False
        if not valid:
            raise SessionError("a1_execution_request_invalid")
        timeout, calls = self._begin(timeout_seconds, True)
        try:
            result = self._client.execute(language, code, timeout)
            if (type(result) is not dict or result.get("ok") is not True
                    or not isinstance(result.get("text"), str)):
                raise SessionError("a1_session_unknown")
            self._finish()
            return {"status": "completed", "text": result["text"], "callCount": calls}
        except BaseException as exc:
            self._poison()
            if not isinstance(exc, Exception):
                raise
            raise SessionError("a1_session_unknown") from None

    def export_artifacts(self, names, timeout_seconds: int) -> list[dict]:
        """Return terminal, untrusted in-memory bytes; never publish or write."""
        timeout, _ = self._begin(timeout_seconds, False)
        try:
            artifacts = self._client.export_artifacts(names, timeout)
            self._finish(terminal=True)
            return artifacts
        except BaseException as exc:
            self._poison()
            if not isinstance(exc, Exception):
                raise
            raise SessionError("a1_session_unknown") from None

    def cancel(self):
        """Interrupt I/O and report that A1 cleanup remains unverified."""
        self._poison()
        raise SessionError("sandbox_cleanup_unverified")

    def close(self):
        """Close the channel; no A1 cleanup proof is available here."""
        self._poison()
        raise SessionError("sandbox_cleanup_unverified")
