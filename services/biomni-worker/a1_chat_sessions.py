"""Persistent sandbox sessions for the strict Biomni A1 chat loop.

The approved-run RPC creates one A1SandboxSession per (run, revision) and tears
it down at the end of the run. A chat turn instead needs a session that survives
multiple <execute> blocks and is keyed by the conversation's A1 session id.

A1SandboxSession starts bwrap with --die-with-parent, so the kernel ties the
sandbox to the *thread* that spawned it (PR_SET_PDEATHSIG). An HTTP handler
thread is short-lived; creating the sandbox there made it die after the first
response. Every create/execute/close therefore runs on one long-lived owner
thread, which stays alive for the lifetime of the bridge.

Shutdown is deliberately cooperative and idempotent: one sentinel stops the
owner, jobs queued before the sentinel are still drained, and callers that
arrive after the sentinel is queued get a stable refusal instead of waiting on
an event the owner will never set. close_all()/shutdown() are safe to call from
a signal handler, the server's finally block, and after the owner has stopped.
"""
from __future__ import annotations

import os
import queue
import re
import sys
import threading
import time
from typing import Any, Callable

from a1_languages import LANGUAGES

_DEBUG = os.environ.get("BIOMNI_CHAT_A1_DEBUG") == "1"


def _debug(message: str) -> None:
    if _DEBUG:
        sys.stderr.write("chat-debug " + message + "\n")
        sys.stderr.flush()


# 1 + 114 = 115 characters. a1_chat_server prefixes the id with "chat-" and
# A1SandboxSession caps run ids at 120, so anything longer cannot start a
# sandbox; validating it here reports 422 instead of a 503 at first execute.
_SESSION_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,114}\Z")
# Single source of truth: adding a language in one file used to leave the other
# six rejecting it, which surfaced as 503 instead of 422.
_LANGUAGES = set(LANGUAGES)
_MAX_CODE_BYTES = 512_000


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
        r_executor: Any = None,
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
        # Optional operator-selected R backend (Tianhe yhbatch). When present,
        # language="r" is served there and no bwrap session is created; the
        # default path is unchanged when it is None.
        self._r_executor = r_executor
        self._lock = threading.RLock()
        # Guards the enqueue/stop handshake. Keeping the "stopping" check and the
        # queue.put in one critical section is what makes it impossible to queue
        # a job behind the shutdown sentinel (which would wait forever).
        self._lifecycle = threading.RLock()
        self._stopping = False
        self._sessions: dict[str, dict[str, Any]] = {}
        self._jobs: "queue.Queue[Any]" = queue.Queue()
        self._owner = threading.Thread(target=self._run, name="a1-chat-session-owner", daemon=True)
        self._owner.start()

    # -- owner thread -----------------------------------------------------

    def _run(self) -> None:
        while True:
            job = self._jobs.get()
            if job is None:
                return
            fn, args, box, event = job
            try:
                box["result"] = fn(*args)
            except BaseException as error:  # propagated to the caller
                box["error"] = error
            finally:
                event.set()

    def _call(self, fn: Callable[..., Any], *args: Any) -> Any:
        if threading.current_thread() is self._owner:
            return fn(*args)
        box: dict[str, Any] = {}
        event = threading.Event()
        with self._lifecycle:
            if self._stopping or not self._owner.is_alive():
                raise ChatSessionError("chat_session_owner_unavailable")
            self._jobs.put((fn, args, box, event))
        while not event.wait(0.25):
            if event.is_set():
                # The owner finished this job just as the poll timed out.
                break
            if not self._owner.is_alive():
                # Never wait forever on an event the owner can no longer set.
                # With the handshake above this only happens if the owner died
                # unexpectedly (the queued job is then discarded with it).
                raise ChatSessionError("chat_session_owner_unavailable")
        if "error" in box:
            raise box["error"]
        return box.get("result")

    def shutdown(self) -> None:
        """Stop the owner thread once; safe to call repeatedly and after it died."""
        current = threading.current_thread()
        with self._lifecycle:
            if not self._stopping:
                self._stopping = True
                self._jobs.put(None)
        if current is self._owner:
            # Called from a job: the sentinel is picked up after this job.
            return
        self._owner.join(timeout=5)

    @property
    def stopped(self) -> bool:
        with self._lifecycle:
            return self._stopping

    # -- validation / table ----------------------------------------------

    def _validate(self, session_id: Any, language: Any, code: Any, timeout_seconds: Any) -> tuple[str, str, str, int]:
        if not isinstance(session_id, str) or not _SESSION_ID.fullmatch(session_id):
            raise ChatSessionError("chat_session_id_invalid")
        # Membership alone raises TypeError for JSON arrays/objects, which would
        # surface as a worker refusal (503) instead of a validation error (422).
        if not isinstance(language, str) or language not in _LANGUAGES:
            raise ChatSessionError("chat_language_invalid")
        if not isinstance(code, str) or not code.strip():
            raise ChatSessionError("chat_code_invalid")
        try:
            encoded = code.encode("utf-8")
        except UnicodeEncodeError:
            # A JSON body may carry a lone surrogate escape; it is not code.
            raise ChatSessionError("chat_code_invalid") from None
        if len(encoded) > _MAX_CODE_BYTES:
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

    def _close_locked(self, session_id: str) -> bool:
        entry = self._sessions.pop(session_id, None)
        # An R-only conversation has no sandbox entry but may own a persistent
        # Tianhe session, so the R backend is closed for every id.
        closed_r = self._close_r_executor(session_id)
        _debug(f"close sid={session_id} existed={entry is not None} r={closed_r}")
        if entry is None:
            return closed_r
        try:
            entry["session"].close()
        except Exception:
            # A close failure must not resurrect a session that has already been
            # removed from the table; the sandbox's own watchdog still reaps it.
            pass
        return True

    def _close_r_executor(self, session_id: str) -> bool:
        if self._r_executor is None:
            return False
        close = getattr(self._r_executor, "close", None)
        if close is None:
            return False
        try:
            return bool(close(session_id))
        except Exception:
            # The remote supervisor's idle timeout is the backstop; a close
            # failure must not take the chat server down.
            return False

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

    def _execute(self, sid: str, lang: str, body: str, timeout: int) -> dict:
        if lang == "r" and self._r_executor is not None:
            # Tianhe R is a remote runtime: no bwrap session is created. The
            # executor decides whether the block is a per-job run or a block in
            # a persistent per-session R process.
            _debug(f"execute sid={sid} lang=r backend=tianhe")
            try:
                result = self._r_executor.execute(sid, body, timeout)
            except Exception as error:
                code = getattr(error, "code", None)
                if isinstance(code, str) and re.fullmatch(r"[a-z0-9_]{1,80}", code):
                    raise ChatSessionError(code) from None
                raise ChatSessionError("tianhe_r_failed") from None
            if (not isinstance(result, dict) or result.get("status") != "completed"
                    or not isinstance(result.get("text"), str)):
                raise ChatSessionError("chat_execution_result_invalid")
            return result
        with self._lock:
            now = self._clock()
            self._reap_locked(now)
            session = self._get_or_create_locked(sid)
            self._sessions[sid]["last_used"] = now
        _debug(f"execute sid={sid} lang={lang} size={len(self._sessions)}")
        try:
            result = session.execute(lang, body, timeout)
        except Exception as error:
            code = getattr(error, "code", None)
            if code in ("sandbox_timeout", "execution_cancelled"):
                # A timed-out sandbox is cancelled permanently; leaving it in
                # the table poisons every later <execute> for this conversation.
                with self._lock:
                    entry = self._sessions.pop(sid, None)
                if entry is not None:
                    try:
                        entry["session"].close()
                    except Exception:
                        pass
            if isinstance(code, str) and re.fullmatch(r"[a-z0-9_]{1,80}", code):
                raise ChatSessionError(code) from None
            raise ChatSessionError("chat_execution_failed") from None
        with self._lock:
            if sid in self._sessions:
                self._sessions[sid]["last_used"] = self._clock()
        if not isinstance(result, dict) or result.get("status") != "completed" or not isinstance(result.get("text"), str):
            raise ChatSessionError("chat_execution_result_invalid")
        return result

    # -- public API -------------------------------------------------------

    def execute(self, session_id: Any, language: Any, code: Any, timeout_seconds: Any = 600) -> dict:
        sid, lang, body, timeout = self._validate(session_id, language, code, timeout_seconds)
        return self._call(self._execute, sid, lang, body, timeout)

    def close(self, session_id: Any) -> bool:
        if not isinstance(session_id, str) or not _SESSION_ID.fullmatch(session_id):
            raise ChatSessionError("chat_session_id_invalid")
        return bool(self._call(self._close_public, session_id))

    def _close_public(self, session_id: str) -> bool:
        with self._lock:
            return self._close_locked(session_id)

    def close_all(self) -> None:
        if threading.current_thread() is self._owner:
            self._close_all_owner()
            return
        try:
            self._call(self._close_all_owner)
        except ChatSessionError as error:
            # The owner stopped between the check and the enqueue. There is no
            # owner left to close from, and the sandbox watchdog reaps whatever
            # is still alive, so this is a clean no-op rather than a hang.
            if error.code != "chat_session_owner_unavailable":
                raise

    def _close_all_owner(self) -> None:
        with self._lock:
            for sid in list(self._sessions):
                self._close_locked(sid)
        # Persistent R sessions are not in the sandbox table. Shutdown cancels
        # them instead of waiting for a graceful per-session close: the worker
        # is going away anyway and the scheduler must not keep the allocation.
        close_all = getattr(self._r_executor, "close_all", None)
        if close_all is not None:
            try:
                close_all()
            except Exception:
                pass

    @property
    def size(self) -> int:
        with self._lock:
            return len(self._sessions)
