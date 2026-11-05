"""HTTP bridge for the strict Biomni A1 chat loop.

This is intentionally a small, separate service from the approved-run RPC:

    POST   /v1/chat/a1/exec          {sessionId, language, code, timeoutSeconds}
    DELETE /v1/chat/a1/session/{id}
    GET    /healthz

It never reads a plan, never issues a grant and never freezes credits. It only
owns a table of A1SandboxSession objects (the same isolation used by approved
runs) and executes one marker-stripped <execute> body at a time.

Run it as the same non-root service user and with the same BIOMNI_SANDBOX_*
environment as the worker. The bearer token is required for every route except
/healthz.
"""
from __future__ import annotations

import hmac
import json
import os
import signal
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

from a1_chat_sessions import ChatSessionError, ChatSessions
from a1_sandbox_session import A1SandboxSession, SessionConfig
from sandbox_backend import SandboxConfig

_MAX_BODY = 1_000_000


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


def build_sessions(config: ChatConfig) -> ChatSessions:
    if config.cgroup_root is None:
        raise RuntimeError("chat_a1_cgroup_root_missing")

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
    )


def make_handler(config: ChatConfig, sessions: ChatSessions):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version = "biomni-chat-a1/1"

        def log_message(self, fmt: str, *args) -> None:
            # Never log request bodies or generated code.
            sys.stderr.write("chat-a1 %s\n" % (fmt % args))

        def _send(self, status: int, payload: dict) -> None:
            body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _auth(self) -> bool:
            header = self.headers.get("Authorization", "")
            expected = f"Bearer {config.token}"
            return hmac.compare_digest(header, expected)

        def _read_json(self) -> dict:
            length = self.headers.get("Content-Length", "0")
            try:
                size = int(length)
            except ValueError:
                raise ChatSessionError("chat_body_invalid") from None
            if size < 0 or size > _MAX_BODY:
                raise ChatSessionError("chat_body_too_large")
            raw = self.rfile.read(size) if size else b""
            try:
                value = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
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
                self._send(404, {"code": "not_found"})
                return
            if not self._auth():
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
                self._send(422, {"code": error.code})
                return
            self._send(200, {"closed": existed})

    return Handler


def serve(config: ChatConfig) -> None:
    sessions = build_sessions(config)
    server = ThreadingHTTPServer((config.host, config.port), make_handler(config, sessions))
    server.daemon_threads = True

    def shutdown(_signum=None, _frame=None):
        try: sessions.close_all()
        except ChatSessionError: pass
        sessions.shutdown()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT, shutdown)
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        try: sessions.close_all()
        except ChatSessionError: pass
        sessions.shutdown()
        server.server_close()


def main() -> int:
    try:
        config = ChatConfig.from_env()
        if os.environ.get("BIOMNI_CHAT_A1_SELFTEST") == "1":
            sessions = build_sessions(config)
            try:
                print(json.dumps(sessions.execute("selftest", "python", "x=1")))
                print(json.dumps(sessions.execute("selftest", "python", "print(x+1)")))
            finally:
                sessions.close_all()
            return 0
        serve(config)
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
