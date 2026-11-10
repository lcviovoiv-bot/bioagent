"""HTTP bridge for the strict Biomni A1 chat loop.

This is intentionally a small, separate service from the approved-run RPC:

    POST   /v1/chat/a1/exec          {sessionId, language, code, timeoutSeconds}
    DELETE /v1/chat/a1/session/{id}
    GET    /healthz

It never reads a plan, never issues a grant and never freezes credits. It only
owns a table of A1SandboxSession objects (the same isolation used by approved
runs) and executes one marker-stripped <execute> body at a time. With
A1_TIANHE_R=1, language="r" is instead served by tianhe_r_bridge.py as one
Tianhe yhbatch job; the default path is unchanged.

Run it as the same non-root service user and with the same BIOMNI_SANDBOX_*
environment as the worker. The bearer token is required for every route except
/healthz.

Shutdown is centralised in ChatRuntime so the SIGTERM handler and the
serve_forever finally block perform the same idempotent close: sessions are
closed once, the owner thread is stopped once, and a repeated signal (or a
signal arriving after the finally block) is a no-op.
"""
from __future__ import annotations

import hmac
import json
import os
import re
import signal
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

from a1_chat_sessions import ChatSessionError, ChatSessions
from a1_sandbox_session import A1SandboxSession, SessionConfig
from sandbox_backend import SandboxConfig

_MAX_BODY = 1_000_000
# A1SandboxSession labels chat sandboxes "chat-<sessionId>" and rejects run ids
# longer than 120 characters, so a session id may be at most 115 here. The
# shared _SESSION_ID pattern is narrowed to keep that limit a validation error
# (422) instead of a worker failure (503).


class ChatConfig:
    token: str
    host: str
    port: int
    max_sessions: int
    idle_seconds: int
    max_calls: int
    cpu_seconds: int
    memory_mb: int
    session_wall_seconds: int
    source_root: Path
    source_lock: Path
    cgroup_root: Path | None
    python_executable: Path
    runtime_root: Path
    bwrap_executable: Path | None
    max_pids: int
    rscript: Path | None
    r_runtime_root: Path | None

    @classmethod
    def from_env(cls) -> "ChatConfig":
        token = os.environ.get("BIOMNI_CHAT_A1_TOKEN", "")
        if len(token) < 32:
            raise RuntimeError("chat_a1_token_missing")
        source_root = Path(os.environ.get("BIOMNI_SOURCE_ROOT", "upstream/biomni")).resolve()
        source_lock = Path(os.environ.get("BIOMNI_CHAT_A1_SOURCE_LOCK", str(Path(__file__).with_name("SOURCE.lock.json")))).resolve()
        runtime_root = Path(os.environ.get("BIOMNI_SANDBOX_RUNTIME_ROOT", sys.prefix)).absolute()
        config = cls()
        config.token = token
        config.host = os.environ.get("BIOMNI_CHAT_A1_HOST", "127.0.0.1")
        config.port = int(os.environ.get("BIOMNI_CHAT_A1_PORT", "18792"))
        config.max_sessions = int(os.environ.get("BIOMNI_CHAT_A1_MAX_SESSIONS", "4"))
        config.idle_seconds = int(os.environ.get("BIOMNI_CHAT_A1_IDLE_SECONDS", "900"))
        config.max_calls = int(os.environ.get("BIOMNI_CHAT_A1_MAX_CALLS", "500"))
        config.cpu_seconds = int(os.environ.get("BIOMNI_CHAT_A1_CPU_SECONDS", "1800"))
        config.memory_mb = int(os.environ.get("BIOMNI_CHAT_A1_MEMORY_MB", "4096"))
        config.session_wall_seconds = int(os.environ.get("BIOMNI_CHAT_A1_SESSION_WALL_SECONDS", "3600"))
        config.source_root = source_root
        config.source_lock = source_lock
        config.cgroup_root = Path(os.environ["BIOMNI_SANDBOX_CGROUP_ROOT"]).absolute() if os.environ.get("BIOMNI_SANDBOX_CGROUP_ROOT") else None
        python = os.environ.get("BIOMNI_SANDBOX_PYTHON")
        config.python_executable = Path(python).absolute() if python else Path(sys.executable).absolute()
        config.runtime_root = runtime_root
        bwrap = os.environ.get("BIOMNI_SANDBOX_BWRAP")
        config.bwrap_executable = Path(bwrap).absolute() if bwrap else None
        config.max_pids = int(os.environ.get("BIOMNI_SANDBOX_MAX_PIDS", "32"))
        rscript = os.environ.get("BIOMNI_SANDBOX_RSCRIPT")
        config.rscript = Path(rscript).absolute() if rscript else None
        rroot = os.environ.get("BIOMNI_SANDBOX_R_RUNTIME_ROOT")
        config.r_runtime_root = Path(rroot).absolute() if rroot else None
        return config


def build_r_executor(environ=None):
    """Select the optional Tianhe R backend; None keeps the bwrap default.

    A1_TIANHE_R=1 enables Tianhe R. A1_TIANHE_R_PERSISTENT=1 additionally uses
    one long-lived per-session R process (tianhe_r_session.PersistentRSession)
    instead of one yhbatch job per block. Both flags default off; without
    A1_TIANHE_R the persistent flag is ignored.
    """
    env = os.environ if environ is None else environ
    if env.get("A1_TIANHE_R", "").strip() != "1":
        return None
    if env.get("A1_TIANHE_R_PERSISTENT", "").strip() == "1":
        # Persistent sessions are tenant-scoped: one worker serves one tenant
        # directory (root/<tenant>/<session>). Refuse to silently share the
        # default tenant across a multi-tenant deployment.
        if not env.get("A1_TIANHE_R_SESSION_TENANT", "").strip():
            from tianhe_r_session import TianheRError
            raise TianheRError("tianhe_r_tenant_required")
        from tianhe_r_session import PersistentRChatExecutor, PersistentSessionConfig
        return PersistentRChatExecutor(PersistentSessionConfig.from_env(env))
    from tianhe_r_bridge import executor_from_env
    return executor_from_env(env)



def conversation_work_dir_for_session(session_id: str) -> Path | None:
    """Host directory bound to /work for a stable per-conversation sandbox.

    Kernel session ids are `k-<conversationId>` (see session_id_for_conversation).
    Files written there survive sandbox restarts and are what the kernel files
    API lists and collects into the results dock.
    """
    root = (os.environ.get("BIOGENIUS_A1_KERNEL_WORK_DIR") or "").strip()
    if not root:
        return None
    conv = session_id[2:] if session_id.startswith("k-") else session_id
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,119}", conv):
        return None
    path = Path(root) / "conversations" / conv
    try:
        root_resolved = Path(root).resolve()
        path.mkdir(parents=True, exist_ok=True)
        resolved = path.resolve()
        resolved.relative_to(root_resolved)
    except (OSError, ValueError):
        return None
    return resolved


def build_sessions(config: ChatConfig) -> ChatSessions:
    if config.cgroup_root is None:
        raise RuntimeError("chat_a1_cgroup_root_missing")
    # Opt-in only: A1_TIANHE_R=1 serves language="r" from a Tianhe compute job
    # instead of the bwrap sandbox. The default path below is unchanged, and a
    # misconfigured bridge fails startup rather than silently falling back to a
    # local R. See tianhe_r_bridge.py and docs/tianhe-r-chat-bridge.md.
    r_executor = None
    if os.environ.get("A1_TIANHE_R", "").strip() == "1":
        from tianhe_r_bridge import TianheRError
        try:
            r_executor = build_r_executor()
        except TianheRError as error:
            raise RuntimeError(error.code) from None

    def factory(session_id: str, max_calls: int) -> A1SandboxSession:
        sandbox = SandboxConfig(
            cgroup_root=config.cgroup_root,
            source_root=config.source_root,
            python_executable=config.python_executable,
            runtime_root=config.runtime_root,
            max_pids=config.max_pids,
            bwrap_executable=config.bwrap_executable,
            timeout_seconds=min(600, config.cpu_seconds),
        )
        session_config = SessionConfig(
            sandbox=sandbox,
            source_lock=config.source_lock,
            rscript=config.rscript,
            r_runtime_root=config.r_runtime_root,
            session_wall_seconds=config.session_wall_seconds,
            persistent_work_dir=conversation_work_dir_for_session(session_id),
        )
        return A1SandboxSession(
            session_config,
            {"cpuSeconds": config.cpu_seconds, "memoryMb": config.memory_mb, "maxToolCalls": max_calls},
            f"chat-{session_id}",
        )

    return ChatSessions(
        factory,
        max_sessions=config.max_sessions,
        idle_seconds=config.idle_seconds,
        max_calls=config.max_calls,
        r_executor=r_executor,
    )


def make_handler(config: ChatConfig, sessions: ChatSessions):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version = "biomni-chat-a1/1"

        def version_string(self) -> str:
            # BaseHTTPRequestHandler appends sys_version ("Python/3.x"), which
            # advertises the interpreter to anything that can reach this port.
            return "biomni-chat-a1/1"

        def log_message(self, fmt: str, *args) -> None:
            # Never log request bodies or generated code.
            sys.stderr.write("chat-a1 %s\n" % (fmt % args))

        def _send(self, status: int, payload: dict) -> None:
            body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            if self.close_connection:
                self.send_header("Connection", "close")
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                self.close_connection = True

        def _auth(self) -> bool:
            header = self.headers.get("Authorization", "")
            expected = f"Bearer {config.token}"
            # hmac.compare_digest rejects non-ASCII str arguments; compare bytes
            # so a crafted header is a 401, not an unhandled TypeError.
            return hmac.compare_digest(header.encode("utf-8", "replace"), expected.encode("utf-8"))

        def _read_json(self) -> dict:
            # This server never supports chunked bodies. Accepting a request that
            # announces a Transfer-Encoding (or repeats Content-Length) would let
            # two parsers disagree about where the body ends, and the unread bytes
            # would become the next request on this keep-alive connection. Refuse
            # and close instead.
            if self.headers.get("Transfer-Encoding", "").strip():
                self.close_connection = True
                raise ChatSessionError("chat_body_invalid")
            lengths = self.headers.get_all("Content-Length") or []
            if len(lengths) > 1:
                self.close_connection = True
                raise ChatSessionError("chat_body_invalid")
            length = lengths[0] if lengths else "0"
            try:
                size = int(length)
            except (TypeError, ValueError):
                self.close_connection = True
                raise ChatSessionError("chat_body_invalid") from None
            if size < 0:
                self.close_connection = True
                raise ChatSessionError("chat_body_invalid")
            if size > _MAX_BODY:
                # The body is still on the socket; close instead of letting it
                # be parsed as the next request on a keep-alive connection.
                self.close_connection = True
                raise ChatSessionError("chat_body_too_large")
            raw = self.rfile.read(size) if size else b""
            try:
                value = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, ValueError, RecursionError):
                # ValueError covers JSONDecodeError; a deeply nested document
                # raises RecursionError, which is still a client error (422).
                raise ChatSessionError("chat_body_invalid") from None
            if not isinstance(value, dict):
                raise ChatSessionError("chat_body_invalid")
            return value

        def do_GET(self) -> None:
            if urlsplit(self.path).path == "/healthz":
                self._send(200, {"status": "ok"})
                return
            self._send(404, {"code": "not_found"})

        def do_POST(self) -> None:
            if urlsplit(self.path).path != "/v1/chat/a1/exec":
                # The request body was never read; close rather than parse it
                # as the next request on a keep-alive connection.
                self.close_connection = True
                self._send(404, {"code": "not_found"})
                return
            if not self._auth():
                self.close_connection = True
                self._send(401, {"code": "unauthorized"})
                return
            try:
                body = self._read_json()
                result = sessions.execute(
                    body.get("sessionId"), body.get("language"), body.get("code"), body.get("timeoutSeconds", 600),
                )
            except ChatSessionError as error:
                status = 422 if error.code in {
                    "chat_session_id_invalid", "chat_language_invalid", "chat_code_invalid",
                    "chat_timeout_invalid", "chat_body_invalid", "chat_body_too_large",
                } else 503
                self._send(status, {"code": error.code})
                return
            except Exception:
                self._send(503, {"code": "chat_execution_failed"})
                return
            self._send(200, {"status": "completed", "text": result["text"]})

        def do_DELETE(self) -> None:
            path = urlsplit(self.path).path
            prefix = "/v1/chat/a1/session/"
            if not path.startswith(prefix):
                self._send(404, {"code": "not_found"})
                return
            if not self._auth():
                self._send(401, {"code": "unauthorized"})
                return
            try:
                existed = sessions.close(unquote(path[len(prefix):]))
            except ChatSessionError as error:
                status = 503 if error.code == "chat_session_owner_unavailable" else 422
                self._send(status, {"code": error.code})
                return
            self._send(200, {"closed": existed})

    return Handler


def close_sessions(sessions: ChatSessions) -> None:
    """Best-effort close shared by the signal handler and the finally path."""
    for action in (sessions.close_all, sessions.shutdown):
        try:
            action()
        except Exception:
            # Unwinding a signal or a server loop must never raise; the sandbox
            # watchdog reaps a sandbox that could not be closed here.
            pass


class ChatRuntime:
    """Owns the HTTP server and session table for one bridge process."""

    def __init__(
        self,
        config: ChatConfig,
        *,
        sessions: ChatSessions | None = None,
        server: ThreadingHTTPServer | None = None,
    ):
        self.sessions = sessions if sessions is not None else build_sessions(config)
        self.server = server if server is not None else ThreadingHTTPServer(
            (config.host, config.port), make_handler(config, self.sessions),
        )
        self.server.daemon_threads = True
        self._stop_lock = threading.RLock()
        self._shutdown_requested = False
        self._closed = False

    @property
    def shutdown_requested(self) -> bool:
        with self._stop_lock:
            return self._shutdown_requested

    def _close_once(self) -> None:
        with self._stop_lock:
            if self._closed:
                return
            self._closed = True
        close_sessions(self.sessions)

    def stop(self, _signum: Any = None, _frame: Any = None) -> None:
        """Idempotent SIGTERM/SIGINT handler; also safe from the finally path."""
        with self._stop_lock:
            if self._shutdown_requested:
                return
            self._shutdown_requested = True
        self._close_once()
        # serve_forever owns the main thread; shutdown() must be called from
        # another thread or it would wait for the loop it is blocking.
        threading.Thread(target=self.server.shutdown, name="a1-chat-stop", daemon=True).start()

    def serve_forever(self, *, install_signals: bool = True) -> None:
        previous: dict[int, Any] = {}
        if install_signals:
            for signum in (signal.SIGTERM, signal.SIGINT):
                previous[signum] = signal.getsignal(signum)
                signal.signal(signum, self.stop)
        try:
            self.server.serve_forever(poll_interval=0.5)
        finally:
            for signum, handler in previous.items():
                try:
                    signal.signal(signum, handler)
                except (OSError, ValueError):
                    pass
            self._close_once()
            self.server.server_close()


def serve(config: ChatConfig) -> None:
    ChatRuntime(config).serve_forever()


def main() -> int:
    try:
        config = ChatConfig.from_env()
        if os.environ.get("BIOMNI_CHAT_A1_SELFTEST") == "1":
            sessions = build_sessions(config)
            try:
                print(json.dumps(sessions.execute("selftest", "python", "x=1")))
                print(json.dumps(sessions.execute("selftest", "python", "print(x+1)")))
            finally:
                close_sessions(sessions)
            return 0
        serve(config)
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
