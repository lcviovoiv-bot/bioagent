"""Persistent sandbox sessions for the strict Biomni A1 chat loop.

The approved-run RPC creates one A1SandboxSession per (run, revision) and tears
it down at the end of the run. A chat turn instead needs a session that survives
multiple <execute> blocks and is keyed by the conversation's A1 session id.
This module owns only the lifecycle (create / reuse / idle reaping / close); the
actual isolation remains A1SandboxSession.
"""
from __future__ import annotations

import re
import threading
import time
from typing import Any, Callable

_SESSION_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,119}\Z")
_LANGUAGES = {"python", "r", "bash"}


class ChatSessionError(Exception):
    """Stable refusal code; never includes request contents."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class ChatSessions:
    """Thread-safe session table with a hard cap and idle expiry."""

    def __init__(
        self,
        factory: Callable[[str, int], Any],
        *,
        max_sessions: int = 4,
        idle_seconds: int = 900,
        max_calls: int = 500,
        clock: Callable[[], float] = time.monotonic,
    ):
        if isinstance(max_sessions, bool) or not isinstance(max_sessions, int) or not 1 <= max_sessions <= 32:
            raise ChatSessionError("chat_max_sessions_invalid")
        if isinstance(idle_seconds, bool) or not isinstance(idle_seconds, int) or not 30 <= idle_seconds <= 86_400:
            raise ChatSessionError("chat_idle_seconds_invalid")
        if isinstance(max_calls, bool) or not isinstance(max_calls, int) or not 1 <= max_calls <= 500:
            raise ChatSessionError("chat_max_calls_invalid")
        self._factory = factory
        self._max_sessions = max_sessions
        self._idle_seconds = idle_seconds
        self._max_calls = max_calls
        self._clock = clock
        self._lock = threading.RLock()
        self._sessions: dict[str, dict[str, Any]] = {}

    def _validate(self, session_id: Any, language: Any, code: Any, timeout_seconds: Any) -> tuple[str, str, str, int]:
        if not isinstance(session_id, str) or not _SESSION_ID.fullmatch(session_id):
            raise ChatSessionError("chat_session_id_invalid")
        if language not in _LANGUAGES:
            raise ChatSessionError("chat_language_invalid")
        if not isinstance(code, str) or not code.strip() or len(code.encode("utf-8")) > 512_000:
            raise ChatSessionError("chat_code_invalid")
        if isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, int) or not 1 <= timeout_seconds <= 3600:
            raise ChatSessionError("chat_timeout_invalid")
        return session_id, language, code, timeout_seconds

    def _reap_locked(self, now: float) -> None:
        expired = [
            sid for sid, entry in self._sessions.items()
            if now - entry["last_used"] > self._idle_seconds
        ]
        for sid in expired:
            self._close_locked(sid)

    def _close_locked(self, session_id: str) -> None:
        entry = self._sessions.pop(session_id, None)
        if entry is None:
            return
        try:
            entry["session"].close()
        except Exception:
            # A close failure must not resurrect a session that has already been
            # removed from the table; the sandbox's own watchdog still reaps it.
            pass

    def _get_or_create_locked(self, session_id: str) -> Any:
        entry = self._sessions.get(session_id)
        if entry is not None:
            return entry["session"]
        if len(self._sessions) >= self._max_sessions:
            oldest = min(self._sessions.items(), key=lambda item: item[1]["last_used"])
            self._close_locked(oldest[0])
        try:
            session = self._factory(session_id, self._max_calls)
        except ChatSessionError:
            raise
        except Exception as error:
            code = getattr(error, "code", None)
            if isinstance(code, str) and re.fullmatch(r"[a-z0-9_]{1,80}", code):
                raise ChatSessionError(code) from None
            raise ChatSessionError("chat_session_start_failed") from None
        self._sessions[session_id] = {"session": session, "last_used": self._clock()}
        return session

    def execute(self, session_id: Any, language: Any, code: Any, timeout_seconds: Any = 600) -> dict:
        sid, lang, body, timeout = self._validate(session_id, language, code, timeout_seconds)
        with self._lock:
            now = self._clock()
            self._reap_locked(now)
            session = self._get_or_create_locked(sid)
            self._sessions[sid]["last_used"] = now
        try:
            result = session.execute(lang, body, timeout)
        except Exception as error:
            code = getattr(error, "code", None)
            if isinstance(code, str) and re.fullmatch(r"[a-z0-9_]{1,80}", code):
                raise ChatSessionError(code) from None
            raise ChatSessionError("chat_execution_failed") from None
        with self._lock:
            if sid in self._sessions:
                self._sessions[sid]["last_used"] = self._clock()
        if not isinstance(result, dict) or result.get("status") != "completed" or not isinstance(result.get("text"), str):
            raise ChatSessionError("chat_execution_result_invalid")
        return result

    def close(self, session_id: Any) -> bool:
        if not isinstance(session_id, str) or not _SESSION_ID.fullmatch(session_id):
            raise ChatSessionError("chat_session_id_invalid")
        with self._lock:
            existed = session_id in self._sessions
            self._close_locked(session_id)
            return existed

    def close_all(self) -> None:
        with self._lock:
            for sid in list(self._sessions):
                self._close_locked(sid)

    @property
    def size(self) -> int:
        with self._lock:
            return len(self._sessions)
