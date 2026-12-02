"""Minimal flag-gated HTTP/SSE turn route for the upstream A1 kernel.

Flag-gated production SSE turn server for the upstream A1 kernel. It is a separate process
from the existing a1_chat_server.py and is never imported by it.

Routes (bearer token required except /healthz and /health):
    POST   /v1/chat/a1/kernel/turn          body {conversationId, query, history?, turnId?, timeoutSeconds?, inputFiles?, projectContext?, projectSkills?}
    GET    /v1/chat/a1/kernel/turn/{id}     persisted turn record
    DELETE /v1/chat/a1/kernel/turn/{id}     cooperative cancel
    GET    /healthz
    GET    /health

The POST response is SSE in the exact event names the existing browser client
already parses (src/lib/agent/stream-client.ts):
    event: a1    data {type:"thinking"|"execute"|"observation"|"solution"|"parse_error", round, ...}
    event: reply data {reply}
    event: done  data {conversationId, mode:"biomni-a1-kernel", turnId, rounds, reply}
    event: error data {code, message, retryable}

Persistence is an in-memory TurnStore with the same fields a DB row would need:
turnId, conversationId, query, history, status, events, reply, error, rounds,
createdAt, updatedAt, mode. It is deliberately not a database.
"""
from __future__ import annotations

import argparse
import hmac
import base64
import hashlib
import re
import json
import multiprocessing
import os
import queue
import signal
import sys
import threading
import time
import traceback
import uuid
from collections import OrderedDict
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field
from multiprocessing.connection import Connection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable, Mapping, Protocol, Sequence
from urllib.parse import parse_qs, unquote, urlsplit

import a1_kernel_adapter as kernel
import a1_kernel_contract as contract
import a1_kernel_sandbox as kernel_sandbox
import kernel_extensions
import kernel_skills
import mcp_config

# `BIOMNI_A1_KERNEL_EXECUTOR` 取这两个值都走 bwrap 硬化沙箱（`bwrap` 是可读的
# 明确写法，`sandbox` 是它的同义词）。两者都**不会**回退到进程内 exec。
_SANDBOX_EXECUTOR_KINDS = frozenset({"bwrap", "sandbox"})
# 共享数据湖（宿主只读数据湖）的环境变量；kernel 只读它，不写。
_SHARED_LAKE_ENV = "BIOMNI_A1_KERNEL_SHARED_DATA_LAKE"

_MAX_BODY = 1_000_000

# A5-b input isolation. The single-file server cap stays 64 MiB (configurable
# downward only); chunked upload keeps each HTTP body under _MAX_BODY.
MAX_INPUT_BYTES = 64 * 1024 * 1024
MAX_INPUT_CHUNK_BYTES = 1024 * 1024
_INPUT_MAX_ENV = "BIOMNI_A1_KERNEL_INPUT_MAX_BYTES"
_CONVERSATIONS_DIR = "conversations"
_CONVERSATION_ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,119}\Z")
_INPUT_NAME_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}\Z")
_SHA256_RE = re.compile(r"[0-9a-f]{64}\Z")


def _input_max_bytes_from_env(raw: "str | None") -> int:
    """Parse BIOMNI_A1_KERNEL_INPUT_MAX_BYTES with the client's rule.

    src/lib/agent/biomni/a1-kernel-transport.ts (`kernelInputMaxBytes`) is the
    other reader of this shared variable. Both sides now agree: plain decimal
    digits only, anything else is ignored with a warning, and a value above the
    64 MiB cap is clamped rather than refused. The kernel used to raise
    KernelServerDisabled here, so a typo the client silently ignored stopped the
    kernel while the app kept serving.
    """
    if raw is None:
        return MAX_INPUT_BYTES
    text = raw.strip()
    if not text.isdigit():
        print(
            f"[a1-kernel] ignoring invalid {_INPUT_MAX_ENV}={raw!r}; using {MAX_INPUT_BYTES} bytes",
            file=sys.stderr,
        )
        return MAX_INPUT_BYTES
    significant = text.lstrip("0") or "0"
    if len(significant) > 9:
        print(
            f"[a1-kernel] {_INPUT_MAX_ENV} above the {MAX_INPUT_BYTES}-byte cap; clamping to the cap",
            file=sys.stderr,
        )
        return MAX_INPUT_BYTES
    value = int(significant)
    if value <= 0:
        print(
            f"[a1-kernel] ignoring non-positive {_INPUT_MAX_ENV}={raw!r}; using {MAX_INPUT_BYTES} bytes",
            file=sys.stderr,
        )
        return MAX_INPUT_BYTES
    if value > MAX_INPUT_BYTES:
        print(
            f"[a1-kernel] {_INPUT_MAX_ENV}={value} above the {MAX_INPUT_BYTES}-byte cap; clamping to the cap",
            file=sys.stderr,
        )
        return MAX_INPUT_BYTES
    return value


class KernelServerDisabled(RuntimeError):
    """The flag or bearer token is missing; the kernel server must not start."""


class KernelTurnError(RuntimeError):
    def __init__(self, code: str, status: int = 500):
        super().__init__(code)
        self.code = code
        self.status = status


@dataclass
class KernelServerConfig:
    token: str
    host: str = "127.0.0.1"
    port: int = 18793
    # `max_turns` 是**保留的 turn 记录条数**上限（内存里留多少条历史记录），
    # 不是单轮的步数上限。单轮步数由 `kernel.run_turn(recursion_limit=500)`
    # 控制，两者恰好都是 500，但语义不同、不要混用。
    max_turns: int = 500
    max_active: int = 4
    default_timeout_seconds: int = 600
    upstream_defaults: kernel.UpstreamConfigDefaults | None = None
    config_sources: dict[str, str] = field(default_factory=dict)
    upstream_root: str | None = None
    enabled: bool = True
    mode: str = "biomni-a1-kernel"
    agent_options: kernel.KernelAgentOptions = field(default_factory=kernel.KernelAgentOptions)
    # A5-b: per-file cap for staged kernel inputs. The plan keeps 64 MiB; a
    # deployment may lower it, never raise it above the plan cap.
    input_max_bytes: int = MAX_INPUT_BYTES

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "KernelServerConfig":
        source = env if env is not None else os.environ
        if not kernel.upstream_kernel_enabled(source):
            raise KernelServerDisabled("a1_upstream_kernel_disabled")
        token = source.get("BIOMNI_A1_KERNEL_TOKEN") or source.get("BIOMNI_CHAT_A1_TOKEN") or ""
        if len(token) < 32:
            raise KernelServerDisabled("a1_kernel_token_missing")
        upstream_root = source.get("BIOMNI_A1_KERNEL_UPSTREAM_ROOT") or None
        try:
            defaults = kernel.UpstreamConfigDefaults.load(upstream_root)
            timeout_override = source.get("BIOMNI_A1_KERNEL_TIMEOUT_SECONDS") or source.get("BIOMNI_TIMEOUT_SECONDS")
            timeout_seconds = int(timeout_override) if timeout_override else defaults.timeout_seconds
        except kernel.KernelUnavailableError as error:
            raise KernelServerDisabled(str(error)) from None
        except ValueError:
            raise KernelServerDisabled("a1_kernel_timeout_invalid") from None
        if not 1 <= timeout_seconds <= 3600:
            raise KernelServerDisabled("a1_kernel_timeout_invalid")
        raw_input_max = source.get(_INPUT_MAX_ENV)
        input_max_bytes = _input_max_bytes_from_env(raw_input_max)
        try:
            agent_options = kernel.KernelAgentOptions.from_env(source, upstream_defaults=defaults)
        except ValueError as error:
            raise KernelServerDisabled(str(error)) from None
        return cls(
            token=token,
            host=source.get("BIOMNI_A1_KERNEL_HOST", "127.0.0.1"),
            port=int(source.get("BIOMNI_A1_KERNEL_PORT", "18793")),
            max_turns=int(source.get("BIOMNI_A1_KERNEL_MAX_TURNS", "500")),
            max_active=int(source.get("BIOMNI_A1_KERNEL_MAX_ACTIVE", "4")),
            default_timeout_seconds=timeout_seconds,
            upstream_root=upstream_root,
            upstream_defaults=defaults,
            config_sources={
                "upstreamConfig": "configured-source" if upstream_root else "vendored-source",
                "upstreamConfigSha256": defaults.sha256,
                "timeout": "deployment" if timeout_override else "upstream",
                "useToolRetriever": "deployment" if any(key in source for key in (
                    "BIOMNI_A1_KERNEL_USE_TOOL_RETRIEVER", "BIOMNI_USE_TOOL_RETRIEVER",
                )) else "upstream",
                "commercialMode": "deployment" if any(key in source for key in (
                    "BIOMNI_A1_KERNEL_COMMERCIAL_MODE", "BIOMNI_COMMERCIAL_MODE",
                )) else "upstream",
            },
            enabled=True,
            agent_options=agent_options,
            input_max_bytes=input_max_bytes,
        )


class TurnStore:
    """Thread-safe bounded in-memory store. Replace with a DB in production."""

    def __init__(self, max_turns: int = 500):
        # 保留的 turn 记录条数（内存上限），与单轮 recursion_limit 无关。
        if isinstance(max_turns, bool) or not isinstance(max_turns, int) or not 1 <= max_turns <= 2048:
            raise ValueError("kernel_max_turns_invalid")
        self._max_turns = max_turns
        self._lock = threading.RLock()
        self._records: "OrderedDict[str, contract.TurnRecord]" = OrderedDict()

    def create(self, record: contract.TurnRecord) -> None:
        with self._lock:
            if record.turn_id in self._records:
                raise KernelTurnError("kernel_turn_exists", 409)
            while len(self._records) >= self._max_turns:
                removable = next(
                    (key for key, existing in self._records.items() if existing.status != "running"),
                    None,
                )
                if removable is None:
                    break
                self._records.pop(removable, None)
            self._records[record.turn_id] = record

    def update(self, record: contract.TurnRecord) -> None:
        with self._lock:
            record.touch()
            self._records[record.turn_id] = record
            self._records.move_to_end(record.turn_id)

    def get(self, turn_id: str) -> dict[str, Any] | None:
        with self._lock:
            record = self._records.get(turn_id)
            return record.to_dict() if record is not None else None

    def status(self, turn_id: str) -> str | None:
        with self._lock:
            record = self._records.get(turn_id)
            return record.status if record is not None else None


@dataclass
class TurnControl:
    turn_id: str
    conversation_id: str
    event: threading.Event = field(default_factory=threading.Event)
    reason: str = ""
    timer: threading.Timer | None = None

    def cancel(self, reason: str) -> None:
        if not self.reason:
            self.reason = reason
        self.event.set()

    def stop(self) -> None:
        if self.timer is not None:
            self.timer.cancel()


class TurnRuntime:
    """Tracks active turns, their cancellation event and their deadline."""

    def __init__(self, max_active: int = 4):
        if isinstance(max_active, bool) or not isinstance(max_active, int) or not 1 <= max_active <= 32:
            raise ValueError("kernel_max_active_invalid")
        self._slots = threading.BoundedSemaphore(max_active)
        self._lock = threading.RLock()
        self._active: dict[str, TurnControl] = {}
        self._leased_conversations: set[str] = set()

    def begin(self, turn_id: str, conversation_id: str, timeout_seconds: int) -> TurnControl:
        control = TurnControl(turn_id=turn_id, conversation_id=conversation_id)
        timer = threading.Timer(timeout_seconds, lambda: control.cancel("timeout"))
        timer.daemon = True
        control.timer = timer
        with self._lock:
            if turn_id in self._active:
                raise KernelTurnError("kernel_turn_exists", 409)
            if conversation_id in self._leased_conversations:
                raise KernelTurnError("kernel_conversation_busy", 409)
            if not self._slots.acquire(blocking=False):
                raise KernelTurnError("kernel_too_many_turns", 429)
            self._active[turn_id] = control
            self._leased_conversations.add(conversation_id)
        try:
            timer.start()
        except BaseException:
            self.finish(control)
            raise
        return control

    @contextmanager
    def stage_upload(self, conversation_id: str):
        with self._lock:
            if conversation_id in self._leased_conversations:
                raise KernelTurnError("kernel_conversation_busy", 409)
            self._leased_conversations.add(conversation_id)
        try:
            yield
        finally:
            with self._lock:
                self._leased_conversations.remove(conversation_id)

    def cancel(self, turn_id: str, reason: str = "cancelled") -> bool:
        with self._lock:
            control = self._active.get(turn_id)
        if control is None:
            return False
        control.cancel(reason)
        return True

    def finish(self, control: TurnControl) -> None:
        with self._lock:
            if self._active.get(control.turn_id) is control:
                del self._active[control.turn_id]
                control.stop()
                self._leased_conversations.remove(control.conversation_id)
                self._slots.release()


class TurnRunner(Protocol):
    def __call__(
        self,
        query: str,
        *,
        history: list[dict[str, str]],
        on_event: Callable[[dict[str, Any]], None],
        cancel_event: threading.Event,
        timeout_seconds: int,
        conversation_id: str,
        input_files: list[str],
        work_dir: str,
        project_context: str = "",
    ) -> kernel.KernelTurnResult | IsolatedTurnReply:
        ...


class ProviderKernelRunner:
    """Real-model runner for production.

    The upstream A1 graph is unchanged; only the chat model is replaced with
    an OpenAI-compatible provider. Credentials stay in the process env and are
    never logged or returned by the SSE route.
    """

    def __init__(
        self,
        llm: Any,
        executor_factory: Callable[[], kernel.SandboxExecutor],
        *,
        upstream_root: str | None = None,
        options: kernel.KernelAgentOptions | None = None,
    ):
        self.llm = llm
        self.executor_factory = executor_factory
        self.upstream_root = upstream_root
        self.options = options or kernel.KernelAgentOptions()

    def __call__(
        self,
        query: str,
        *,
        history: list[dict[str, str]],
        on_event: Callable[[dict[str, Any]], None],
        cancel_event: threading.Event,
        timeout_seconds: int,
        conversation_id: str,
        input_files: list[str],
        work_dir: str,
        project_context: str = "",
    ) -> kernel.KernelTurnResult:
        executor = self.executor_factory()
        try:
            return kernel.run_turn(
                query,
                executor=executor,
                llm=self.llm,
                upstream_root=self.upstream_root,
                work_dir=work_dir,
                enabled=True,
                timeout_seconds=timeout_seconds,
                history=history,
                on_event=on_event,
                cancel_event=cancel_event,
                options=self.options,
                input_files=input_files,
                project_context=project_context,
            )
        finally:
            # 任何带 close() 的执行器都要显式关：bwrap 会话不关会一直占着
            # cgroup 子树与 bwrap 进程，靠"子进程退出会带走"是不够干净的。
            closer = getattr(executor, "close", None)
            if callable(closer):
                if isinstance(executor, kernel.HttpChatSandboxExecutor):
                    if not closer():
                        print("a1_kernel_worker_session_close_unconfirmed", file=sys.stderr)
                else:
                    try:
                        closer()
                    except Exception as error:
                        print("a1_kernel_executor_close_failed:%s" % type(error).__name__, file=sys.stderr)


@dataclass(frozen=True)
class IsolatedTurnReply:
    answer: str
    rounds: int


_PROVIDER_BALANCE_CODE = "a1_kernel_provider_insufficient_balance"


class _IsolatedProviderBalanceError(RuntimeError):
    """An allowlisted failure received from the private provider child."""


def _is_provider_balance_error(error: Exception) -> bool:
    # The OpenAI SDK may normalize the nested error to its inner object.
    # Only a structured 402 from the provider is classified as balance.
    provider_error = getattr(sys.modules.get("openai"), "APIStatusError", None)
    if (isinstance(provider_error, type) and isinstance(error, provider_error)
            and getattr(error, "status_code", None) == 402):
        body = error.body
        detail = body.get("error", body) if isinstance(body, Mapping) else None
        if not isinstance(detail, Mapping):
            return False
        # Providers disagree on where the reason lives. DeepSeek puts
        # `insufficient_balance_error` in `type` while `code` says
        # `invalid_request_error`; reading only `code` reported an empty account
        # as "model unavailable" and sent the operator to inspect a deployment
        # that was working. Both spellings are the same fact.
        return "insufficient_balance_error" in {detail.get("code"), detail.get("type")}
    return False


def _kernel_turn_failure(error: Exception) -> dict[str, Any]:
    if isinstance(error, _IsolatedProviderBalanceError) or _is_provider_balance_error(error):
        return {
            "code": _PROVIDER_BALANCE_CODE,
            "message": "The research model service has insufficient balance.",
            "retryable": False,
        }
    return {
        "code": "a1_kernel_turn_failed",
        "message": "The upstream kernel turn failed.",
        "retryable": True,
    }


# Match the HTTP admission cap with extra room for private metadata. Apply a
# separate bounded cap to each emitted message, not to the total transcript.
_MAX_TURN_REQUEST = 2_000_000
_MAX_TURN_FRAME = 2_000_000
_TURN_HEARTBEAT = 1.0


def _send_turn_frame(channel: Connection, kind: str, value: Any) -> None:
    raw = json.dumps({"kind": kind, "value": value}, ensure_ascii=False).encode("utf-8")
    if len(raw) > _MAX_TURN_FRAME:
        raise ValueError("kernel_turn_frame_too_large")
    channel.send_bytes(raw)


_CHILD_FAILURE_MAX = 200


def _child_failure_detail(error: BaseException) -> str:
    """Describe a failed turn without reproducing anything it was told.

    Exception *messages* in this path are provider payloads: an upstream SDK
    error carries the response body, and a balance error carries the account
    notice. The journal is therefore allowed to name the failure class and the
    numeric facts that classify it, and nothing else.
    """
    parts = [type(error).__name__]
    status = getattr(error, "status_code", None)
    if status is None:
        status = getattr(error, "status", None)
    if type(status) is int:
        parts.append(f"status={status}")
    if isinstance(error, ImportError):
        missing = getattr(error, "name", None)
        if isinstance(missing, str) and re.fullmatch(r"[A-Za-z0-9_.]{1,80}", missing):
            parts.append(f"module={missing}")
    errno = getattr(error, "errno", None)
    if type(errno) is int:
        parts.append(f"errno={errno}")
    return " ".join(parts)[:_CHILD_FAILURE_MAX]


def _report_child_failure(error: BaseException) -> None:
    try:
        print(f"a1_kernel_child_failed {_child_failure_detail(error)}", file=sys.stderr, flush=True)
    except Exception:  # a diagnostic must never become the failure
        pass


def _provider_turn_child(channel: Connection, raw_request: bytes) -> None:
    try:
        if os.name == "posix":
            os.setsid()
        _send_turn_frame(channel, "ready", None)
        request = json.loads(raw_request)
        source = os.environ
        upstream_root = request["upstreamRoot"]
        defaults = kernel.UpstreamConfigDefaults.load(upstream_root)
        llm = provider_model_from_env(source, upstream_defaults=defaults, config_sources={})
        factory = _provider_executor_factory(source, work_dir=request["workDir"])
        # Parent owns the HTTP session ID and closes it after the child exits,
        # including on cancellation or a process crash.
        executor = factory(request["workerSession"]) if isinstance(factory, HttpExecutorFactory) else factory()
        try:
            result = kernel.run_turn(
                request["query"], executor=executor, llm=llm, upstream_root=upstream_root,
                work_dir=request["workDir"], enabled=True, timeout_seconds=request["timeoutSeconds"],
                history=request["history"], options=kernel.KernelAgentOptions(**request["options"]),
                input_files=request["inputFiles"], on_event=lambda event: _send_turn_frame(channel, "event", event),
                project_context=request.get("projectContext") or "",
            )
        finally:
            # 同上：有 close() 就一定调，bwrap 会话不显式关会泄漏到子进程退出。
            closer = getattr(executor, "close", None)
            if callable(closer):
                try:
                    closer()
                except Exception as error:
                    print("a1_kernel_executor_close_failed:%s" % type(error).__name__, file=sys.stderr)
        _send_turn_frame(channel, "result", {"answer": result.answer, "rounds": result.rounds})
    except Exception as error:
        # The parent owns the public envelope; only this fixed classifier may
        # cross the private channel as a failure value. The reason still has to
        # exist somewhere, and the journal is that somewhere: without it the
        # parent can only report `kernel_turn_child_failed` and every cause —
        # missing provider key, unreachable endpoint, broken sandbox — looks
        # identical from the outside.
        _report_child_failure(error)
        try:
            code = _PROVIDER_BALANCE_CODE if _is_provider_balance_error(error) else None
            _send_turn_frame(channel, "failure", code)
        except (OSError, ValueError):
            pass
    finally:
        channel.close()


def _run_isolated_turn(
    target: Callable[[Connection, bytes], None],
    request: dict[str, Any],
    on_event: Callable[[dict[str, Any]], None],
    cancel_event: threading.Event,
    timeout_seconds: int,
) -> IsolatedTurnReply:
    if cancel_event.is_set():
        raise kernel.KernelCancelledError("cancelled")
    raw = json.dumps(request, ensure_ascii=False).encode("utf-8")
    if len(raw) > _MAX_TURN_REQUEST:
        raise ValueError("kernel_turn_request_too_large")
    ctx = multiprocessing.get_context("spawn")
    incoming, outgoing = ctx.Pipe(duplex=False)
    child = ctx.Process(target=target, args=(outgoing, raw))
    frames: queue.Queue[tuple[str, Any]] = queue.Queue(maxsize=4)
    stop = threading.Event()
    reader: threading.Thread | None = None
    ready = False
    deadline = time.monotonic() + timeout_seconds
    heartbeat_at = time.monotonic() + _TURN_HEARTBEAT
    result: IsolatedTurnReply | None = None

    def read_frames() -> None:
        while not stop.is_set():
            try:
                frame = json.loads(incoming.recv_bytes(maxlength=_MAX_TURN_FRAME))
                if not isinstance(frame, dict) or set(frame) != {"kind", "value"}:
                    raise ValueError("kernel_turn_frame_invalid")
                item = (frame["kind"], frame["value"])
            except EOFError:
                item = ("eof", None)
            except (OSError, ValueError):
                item = ("failure", None)
            while not stop.is_set():
                try:
                    frames.put(item, timeout=0.05)
                    break
                except queue.Full:
                    continue
            if item[0] in ("eof", "failure"):
                break

    try:
        child.start()
        outgoing.close()
        reader = threading.Thread(target=read_frames, name="a1-turn-ipc", daemon=True)
        reader.start()
        while True:
            if cancel_event.is_set():
                raise kernel.KernelCancelledError("cancelled")
            now = time.monotonic()
            if now >= deadline:
                raise kernel.KernelCancelledError("timeout")
            if now >= heartbeat_at:
                on_event({"type": "_kernel_heartbeat"})
                heartbeat_at = now + _TURN_HEARTBEAT
            try:
                kind, value = frames.get(timeout=0.05)
            except queue.Empty:
                continue
            if kind == "eof":
                if result is None:
                    print(
                        f"a1_kernel_turn_child_exited exit={child.exitcode} ready={ready}",
                        file=sys.stderr,
                        flush=True,
                    )
                    raise RuntimeError("kernel_turn_child_failed")
                while child.is_alive():
                    if cancel_event.is_set():
                        raise kernel.KernelCancelledError("cancelled")
                    if time.monotonic() >= deadline:
                        raise kernel.KernelCancelledError("timeout")
                    child.join(timeout=0.05)
                if child.exitcode != 0:
                    raise RuntimeError("kernel_turn_child_failed")
                return result
            if kind == "ready" and not ready and value is None:
                ready = True
            elif not ready or result is not None:
                raise ValueError("kernel_turn_frame_invalid")
            elif kind == "event" and isinstance(value, dict) and value.get("type") != "_kernel_heartbeat":
                on_event(value)
            elif kind == "result" and isinstance(value, dict) and set(value) == {"answer", "rounds"} and (
                isinstance(value["answer"], str) and type(value["rounds"]) is int and 0 <= value["rounds"] <= 50
            ):
                result = IsolatedTurnReply(value["answer"], value["rounds"])
            elif kind == "failure" and type(value) is str and value == _PROVIDER_BALANCE_CODE:
                raise _IsolatedProviderBalanceError(_PROVIDER_BALANCE_CODE)
            else:
                raise RuntimeError("kernel_turn_child_failed")
    finally:
        stop.set()
        outgoing.close()
        if child.pid is not None:
            # A healthy child can exit before one of its subprocesses. The
            # established group is still ours and must be shut down as well.
            try:
                if os.name == "posix" and (ready or os.getpgid(child.pid) == child.pid):
                    os.killpg(child.pid, signal.SIGKILL)
                elif child.is_alive():
                    child.kill()
            except ProcessLookupError:
                pass
            child.join(timeout=1)
            if child.is_alive():
                child.kill()
                child.join()
        incoming.close()
        if reader is not None:
            reader.join(timeout=1)
        if child.pid is not None and child.exitcode is not None:
            child.close()


class IsolatedProviderKernelRunner:
    """Supervise each configured provider turn in a fresh interpreter."""

    def __init__(
        self,
        executor_factory: Callable[[], kernel.SandboxExecutor],
        upstream_root: str | None,
        options: kernel.KernelAgentOptions,
    ):
        self.executor_factory = executor_factory
        self.upstream_root = upstream_root
        self.options = options

    def __call__(
        self, query: str, *, history: list[dict[str, str]],
        on_event: Callable[[dict[str, Any]], None], cancel_event: threading.Event,
        timeout_seconds: int, conversation_id: str, input_files: list[str], work_dir: str,
        project_context: str = "",
    ) -> IsolatedTurnReply:
        executor = self.executor_factory() if isinstance(self.executor_factory, HttpExecutorFactory) else None
        try:
            return _run_isolated_turn(
                _provider_turn_child,
                {
                    "query": query, "history": history, "timeoutSeconds": timeout_seconds,
                    "inputFiles": input_files, "workDir": work_dir, "upstreamRoot": self.upstream_root,
                    "options": asdict(self.options), "workerSession": executor.session_id if executor else None,
                    "projectContext": project_context,
                },
                on_event, cancel_event, timeout_seconds,
            )
        finally:
            if executor:
                try:
                    closed = executor.close(force=True)
                except Exception:
                    closed = False
                if not closed:
                    print("a1_kernel_worker_session_close_unconfirmed", file=sys.stderr)


def _provider_model_settings(
    env: Mapping[str, str],
    *,
    upstream_defaults: kernel.UpstreamConfigDefaults,
    config_sources: dict[str, str],
) -> dict[str, Any]:
    """Resolve the selected provider profile without implicit provider changes."""
    provider = (env.get("BIOMNI_A1_KERNEL_PROVIDER") or "").strip().lower()
    if provider not in {"deepseek", "openai-compatible"}:
        raise KernelServerDisabled("a1_kernel_provider_invalid")
    api_key = (env.get("DEEPSEEK_API_KEY") or env.get("LLM_API_KEY") or env.get("BIOMNI_CUSTOM_API_KEY") or "").strip()
    if len(api_key) < 16:
        raise KernelServerDisabled("a1_kernel_provider_key_missing")
    base_url = (env.get("DEEPSEEK_BASE_URL") or env.get("BIOMNI_CUSTOM_BASE_URL") or "").strip()
    if not base_url:
        if provider != "deepseek":
            raise KernelServerDisabled("a1_kernel_provider_endpoint_missing")
        base_url = "https://api.deepseek.com"
    model_override = (env.get("DEEPSEEK_MODEL") or env.get("BIOMNI_LLM") or env.get("BIOMNI_LLM_MODEL") or "").strip()
    model = model_override or ("deepseek-chat" if provider == "deepseek" else upstream_defaults.llm)
    try:
        temperature = kernel.kernel_temperature(env, upstream_defaults=upstream_defaults)
    except ValueError:
        raise KernelServerDisabled("a1_kernel_temperature_invalid") from None
    config_sources.update({
        "provider": "deployment",
        "model": "deployment" if model_override else "provider-profile" if provider == "deepseek" else "upstream",
        "temperature": "deployment" if (
            env.get("BIOMNI_A1_KERNEL_TEMPERATURE") or env.get("BIOMNI_TEMPERATURE") or ""
        ).strip() else "upstream",
    })
    return {
        "model": model,
        "api_key": api_key,
        "base_url": base_url,
        "temperature": temperature,
        "max_tokens": int(env.get("BIOMNI_A1_KERNEL_MAX_TOKENS", "8192")),
        "timeout": float(env.get("BIOMNI_A1_KERNEL_LLM_TIMEOUT_SECONDS", "540")),
        "max_retries": _max_retries_from_env(env),
    }


_MAX_RETRIES_DEFAULT = 2


def _max_retries_from_env(env: Mapping[str, str]) -> int:
    """``BIOMNI_A1_KERNEL_MAX_RETRIES``，默认 2（与 langchain 默认一致），clamp 0..5。

    旧值硬编码 1：一次 429/连接抖动就让整轮分析失败。2 次重试在"别把限额
    耗光"和"别因为一次抖动丢掉一轮 20 分钟的分析"之间取得平衡；上限 5 防止
    运维把它配成无限重试。
    """
    raw = env.get("BIOMNI_A1_KERNEL_MAX_RETRIES")
    if raw is None or raw.strip() == "":
        return _MAX_RETRIES_DEFAULT
    try:
        value = int(raw.strip(), 10)
    except (TypeError, ValueError):
        raise KernelServerDisabled("a1_kernel_max_retries_invalid") from None
    if not 0 <= value <= 5:
        raise KernelServerDisabled("a1_kernel_max_retries_invalid")
    return value


def _provider_model_type() -> Any:
    try:
        from langchain_openai import ChatOpenAI
    except Exception as error:  # pragma: no cover - deployment dependency guard
        raise KernelServerDisabled("a1_kernel_provider_dependency_missing") from error
    return ChatOpenAI


def provider_model_from_env(
    env: Mapping[str, str],
    *,
    upstream_defaults: kernel.UpstreamConfigDefaults,
    config_sources: dict[str, str],
) -> Any:
    settings = _provider_model_settings(env, upstream_defaults=upstream_defaults, config_sources=config_sources)
    return _provider_model_type()(**settings)



class HttpExecutorFactory:
    """Create one bearer-authenticated worker session per kernel turn."""

    def __init__(self, env: Mapping[str, str]):
        self.url = env.get("BIOMNI_A1_KERNEL_HTTP_URL") or env.get("BIOMNI_A1_CHAT_URL") or ""
        self.token = env.get("BIOMNI_CHAT_A1_TOKEN") or env.get("BIOMNI_A1_CHAT_TOKEN") or ""
        if not self.url or len(self.token) < 16:
            raise KernelServerDisabled("a1_kernel_http_executor_configuration_missing")

    def __call__(self, session_id: str | None = None) -> kernel.HttpChatSandboxExecutor:
        return kernel.HttpChatSandboxExecutor(
            self.url,
            self.token,
            session_id or "kernel-" + uuid.uuid4().hex[:16],
        )


class ScriptedKernelRunner:
    """Default local runner: scripted model + injected executor.

    Production must replace this with the provider LLM and the existing worker
    HTTP executor; the SSE route itself does not care.
    """

    def __init__(
        self,
        responses: list[str],
        executor: kernel.SandboxExecutor,
        *,
        upstream_root: str | None = None,
        options: kernel.KernelAgentOptions | None = None,
    ):
        if not responses or not all(isinstance(item, str) for item in responses):
            raise ValueError("a1_kernel_responses_invalid")
        self.responses = list(responses)
        self.executor = executor
        self.upstream_root = upstream_root
        self.options = options or kernel.KernelAgentOptions()

    def __call__(
        self,
        query: str,
        *,
        history: list[dict[str, str]],
        on_event: Callable[[dict[str, Any]], None],
        cancel_event: threading.Event,
        timeout_seconds: int,
        conversation_id: str,
        input_files: list[str],
        work_dir: str,
        project_context: str = "",
    ) -> kernel.KernelTurnResult:
        return kernel.run_turn(
            query,
            self.responses,
            executor=self.executor,
            upstream_root=self.upstream_root,
            work_dir=work_dir,
            enabled=True,
            timeout_seconds=timeout_seconds,
            history=history,
            on_event=on_event,
            cancel_event=cancel_event,
            options=self.options,
            input_files=input_files,
            project_context=project_context,
        )


_MAX_FILE_BYTES = 64 * 1024 * 1024


def _json_bytes(payload: Mapping[str, Any]) -> bytes:
    return json.dumps(dict(payload), ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _work_root() -> Path:
    return Path(os.environ.get("BIOMNI_A1_KERNEL_WORK_DIR") or "/var/lib/biomni-kernel")


def conversation_root(conversation_id: str) -> Path | None:
    """Resolved per-conversation work dir (A5-b), or ``None`` when invalid.

    Every turn gets ``<WORK_DIR>/conversations/<conversationId>/``; upstream A1
    then appends ``/biomni_data`` itself (a1.py:202). The id is validated against
    the contract's identifier pattern so it can never contain a path separator,
    ``..`` or a NUL byte.
    """
    if not isinstance(conversation_id, str) or not _CONVERSATION_ID_RE.fullmatch(conversation_id):
        return None
    return _work_root() / _CONVERSATIONS_DIR / conversation_id


def conversation_data_lake(conversation_id: str) -> Path | None:
    root = conversation_root(conversation_id)
    return None if root is None else root / "biomni_data" / "data_lake"


def shared_data_lake_root(env: Mapping[str, str] | None = None) -> Path | None:
    """共享（只读）数据湖根；未配置返回 ``None``。

    生产用 ``BIOMNI_A1_KERNEL_SHARED_DATA_LAKE`` 指向宿主整份数据湖
    （例如 ``/opt/biomni/data-lake``）。沙箱只读挂载同一个绝对路径，kernel 这边
    用符号链接把它暴露进本会话的 ``biomni_data/data_lake``，因此：
      * 数据湖不进每一轮的 upload/prune 逻辑（不会被复制、不会被删）；
      * 用户上传的同名真实文件永远优先（链接时跳过已存在的名字）。
    """
    source = env if env is not None else os.environ
    raw = (source.get(_SHARED_LAKE_ENV) or "").strip()
    if not raw:
        return None
    return Path(raw).absolute()


def _inside(path: Path, root: Path) -> bool:
    """``path`` 解析后是否落在 ``root`` 里（用于识别共享湖符号链接）。"""
    try:
        Path(os.path.realpath(path)).relative_to(Path(os.path.realpath(root)))
        return True
    except (OSError, ValueError):
        return False


def link_shared_data_lake(data_lake: Path, shared_root: Path | None) -> dict[str, Any]:
    """把共享湖的每个文件以符号链接暴露到 ``data_lake``；绝不覆盖真实文件。"""
    if shared_root is None:
        return {"root": None, "linked": 0}
    summary: dict[str, Any] = {"root": str(shared_root), "linked": 0}
    try:
        if not shared_root.is_dir():
            # 与 executor 侧一致：配置了就必须存在，这里只记录（executor 会
            # fail-closed 抛 a1_kernel_shared_data_lake_missing）。
            summary["error"] = "a1_kernel_shared_data_lake_missing"
            return summary
        entries = sorted(shared_root.iterdir(), key=lambda item: item.name)
    except OSError:
        summary["error"] = "a1_kernel_shared_data_lake_unreadable"
        return summary
    for item in entries:
        try:
            if item.is_symlink() or not item.is_file():
                continue
            target = data_lake / item.name
            if target.exists() or target.is_symlink():
                # 用户上传的同名文件优先，绝覆盖。
                continue
            target.symlink_to(item)
            summary["linked"] += 1
        except OSError:
            continue
    return summary


def prepare_conversation_workdir(conversation_id: str, input_files: Sequence[str]) -> dict[str, Any]:
    """Make the conversation work dir hold exactly this turn's inputs (A5-b).

    Everything else previously staged in the conversation's data lake is
    deleted, so a previous turn's upload can never be visible to this turn (and
    another conversation's directory is a different subtree entirely). Returns
    the resolved work dir plus what was kept/pruned/missing for the turn record
    and tests.
    """
    data_lake = conversation_data_lake(conversation_id)
    if data_lake is None:
        raise contract.KernelRequestError("kernel_conversation_id_invalid")
    data_lake.mkdir(parents=True, exist_ok=True)
    shared_root = shared_data_lake_root()
    keep = list(dict.fromkeys(input_files))
    pruned: list[str] = []
    for item in sorted(data_lake.iterdir(), key=lambda path: path.name):
        if item.name in keep:
            continue
        # 指向共享数据湖的符号链接是本会话的"基础设施"，不是上一轮的上传：
        # 清理循环必须放过它们（否则每轮都要重建一次链接）。
        if item.is_symlink() and shared_root is not None and _inside(item, shared_root):
            continue
        try:
            if item.is_symlink() or item.is_file():
                item.unlink()
                pruned.append(item.name)
        except OSError:
            continue
    existing = [name for name in keep if (data_lake / name).is_file()]
    return {
        "conversationId": conversation_id,
        "workDir": str(conversation_root(conversation_id)),
        "dataLake": str(data_lake),
        "inputs": existing,
        "pruned": pruned,
        "missing": [name for name in keep if name not in existing],
        "sharedLake": link_shared_data_lake(data_lake, shared_root),
    }


def stage_skill_files(work_dir: str, extra_skills: Sequence[str] = ()) -> None:
    """Stage the enabled skill packages into the conversation work dir.

    ``extra_skills`` are the project's Auto attached Skills for this turn
    (Settings → Projects). They are staged alongside the deployment-wide list:
    the project block names them, and a name the model cannot open is worse than
    no name at all. Order is deployment first, then the project's, de-duplicated.

    The model's ``source('./skills/<skillId>/...')`` only works when the
    package files exist on disk; the prompt alone cannot carry them. Staging
    happens after ``prepare_conversation_workdir`` because that call prunes the
    data lake to this turn's inputs -- packages live in ``<workDir>/skills``
    instead, which the pruning never touches. Failures are logged by id only
    (never file contents) and never abort the turn.
    """
    try:
        selected = list(dict.fromkeys([*kernel_skills.enabled_skills(), *extra_skills]))
        state = kernel_skills.materialize(work_dir, skills=selected)
    except Exception as cause:  # materialize is fail-closed; belt and braces
        print(f"[a1-kernel] skill_staging_failed kind={type(cause).__name__}", file=sys.stderr)
        return
    for skill_id, entry in state["skills"].items():
        if entry["missing"]:
            print(f"[a1-kernel] skill_missing id={skill_id}", file=sys.stderr)
        elif entry["error"]:
            print(f"[a1-kernel] skill_error id={skill_id} reason={entry['error']}", file=sys.stderr)
        else:
            print(
                f"[a1-kernel] skill_staged id={skill_id}"
                f" staged={len(entry['staged'])} skipped={len(entry['skipped'])}",
                file=sys.stderr,
            )


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def stage_input_chunk(
    conversation_id: str,
    name: str,
    data: bytes,
    sha256_hex: str,
    offset: int,
    complete: bool,
    *,
    max_bytes: int,
) -> dict[str, Any]:
    """Append one upload chunk and atomically publish the file when complete.

    The upload is written to ``.<name>.upload`` in the conversation's data lake
    and only renamed to its final name after the whole-file sha256 matches, so a
    turn can never see a partially uploaded file. Offsets must be sequential.
    """
    data_lake = conversation_data_lake(conversation_id)
    if data_lake is None:
        raise contract.KernelRequestError("kernel_conversation_id_invalid")
    if not isinstance(name, str) or not _INPUT_NAME_RE.fullmatch(name):
        raise contract.KernelRequestError("kernel_input_name_invalid")
    if isinstance(offset, bool) or not isinstance(offset, int) or offset < 0:
        raise contract.KernelRequestError("kernel_input_offset_invalid")
    if not isinstance(complete, bool):
        raise contract.KernelRequestError("kernel_input_invalid")
    if not isinstance(sha256_hex, str) or not _SHA256_RE.fullmatch(sha256_hex):
        raise contract.KernelRequestError("kernel_input_sha256_invalid")
    data_lake.mkdir(parents=True, exist_ok=True)
    temp = data_lake / ("." + name + ".upload")
    current = temp.stat().st_size if temp.is_file() and not temp.is_symlink() else 0
    if offset != current:
        raise contract.KernelRequestError("kernel_input_offset_mismatch")
    if offset + len(data) > max_bytes:
        raise contract.KernelRequestError("kernel_input_too_large")
    try:
        with temp.open("ab") as handle:
            handle.write(data)
        if not complete:
            return {"name": name, "received": offset + len(data), "complete": False}
        digest = _sha256_file(temp)
        if digest != sha256_hex:
            temp.unlink(missing_ok=True)
            raise contract.KernelRequestError("kernel_input_digest_mismatch")
        os.replace(temp, data_lake / name)
    except contract.KernelRequestError:
        raise
    except OSError:
        raise contract.KernelRequestError("kernel_input_write_failed") from None
    return {"name": name, "size": offset + len(data), "sha256": digest, "complete": True}


def _resolve_work_file(relative: str, conversation_id: str | None = None) -> Path | None:
    """Resolve a work-dir relative path for download, refusing escapes.

    A5-b: when ``conversation_id`` is provided the file must live inside that
    conversation's subtree, so one conversation cannot download another's
    inputs or results. Without it the legacy whole-tree behaviour is kept for
    operator tooling; the web client always sends the conversation id.
    """
    if not relative or len(relative) > 1024 or relative.startswith("/") or "\x00" in relative:
        return None
    try:
        root = _work_root().resolve(strict=True)
    except OSError:
        return None
    candidate = (root / relative).resolve(strict=False)
    try:
        candidate.relative_to(root)
    except ValueError:
        return None
    if conversation_id is not None:
        conversation = conversation_root(conversation_id)
        if conversation is None:
            return None
        try:
            candidate.relative_to(conversation.resolve(strict=False))
        except ValueError:
            return None
    if candidate == root or not candidate.is_file() or candidate.is_symlink():
        return None
    try:
        if candidate.stat().st_size > _MAX_FILE_BYTES:
            return None
    except OSError:
        return None
    return candidate


def make_handler(config: KernelServerConfig, store: TurnStore, runtime: TurnRuntime, runner: TurnRunner):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version = "biomni-a1-kernel/1"

        def log_message(self, fmt: str, *args: Any) -> None:
            # Never log request bodies, prompts or generated code.
            sys.stderr.write("kernel-a1 %s\n" % (fmt % args))

        def _auth(self) -> bool:
            header = self.headers.get("Authorization", "")
            expected = f"Bearer {config.token}"
            return hmac.compare_digest(header.encode("utf-8", "replace"), expected.encode("utf-8"))

        def _send(self, status: int, payload: Mapping[str, Any]) -> None:
            body = _json_bytes(payload)
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            if self.close_connection:
                self.send_header("Connection", "close")
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError, OSError):
                self.close_connection = True

        def _send_bytes(self, data: bytes, content_type: str) -> None:
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass

        def _read_json(self) -> dict[str, Any]:
            length = self.headers.get("Content-Length", "0")
            try:
                size = int(length)
            except (TypeError, ValueError):
                self.close_connection = True
                raise contract.KernelRequestError("kernel_body_invalid") from None
            if size < 0:
                self.close_connection = True
                raise contract.KernelRequestError("kernel_body_invalid")
            if size > _MAX_BODY:
                self.close_connection = True
                raise contract.KernelRequestError("kernel_body_too_large")
            raw = self.rfile.read(size) if size else b""
            try:
                value = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                raise contract.KernelRequestError("kernel_body_invalid") from None
            if not isinstance(value, dict):
                raise contract.KernelRequestError("kernel_body_invalid")
            return value

        def _sse_headers(self) -> None:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store, no-transform")
            self.send_header("Connection", "close")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            self.close_connection = True
            self.wfile.flush()

        def _sse(self, event: str, payload: Mapping[str, Any]) -> None:
            self.wfile.write(contract.sse_frame(event, payload))
            self.wfile.flush()

        def _safe_sse(self, event: str, payload: Mapping[str, Any]) -> None:
            try:
                self._sse(event, payload)
            except (BrokenPipeError, ConnectionResetError, OSError):
                self.close_connection = True

        def do_GET(self) -> None:
            path = urlsplit(self.path).path
            if path in {"/healthz", "/health"}:
                self._send(200, {"status": "ok", "kernel": "upstream", "mode": config.mode})
                return
            if path == "/v1/chat/a1/kernel/files":
                if not self._auth():
                    self._send(401, {"code": "unauthorized"})
                    return
                query = parse_qs(urlsplit(self.path).query)
                conversation_id = (query.get("conversationId") or [""])[0]
                root: Path | None = _work_root()
                if conversation_id:
                    root = conversation_root(conversation_id)
                    if root is None:
                        self._send(422, {"code": "kernel_conversation_id_invalid"})
                        return
                files = []
                if root is not None and root.is_dir():
                    for item in sorted(root.rglob("*")):
                        if item.is_file() and not item.is_symlink():
                            stat = item.stat()
                            files.append({
                                # POSIX-style relative paths: the TS client joins
                                # them into URLs, and the kernel host is Linux.
                                "path": item.relative_to(_work_root()).as_posix(),
                                "size": stat.st_size,
                                # Milliseconds since epoch: the web side diffs a
                                # before/after snapshot to find this turn's outputs.
                                "mtimeMs": int(stat.st_mtime_ns // 1_000_000),
                            })
                self._send(200, {"files": files})
                return
            if path == "/v1/chat/a1/kernel/file":
                if not self._auth():
                    self.close_connection = True
                    self._send(401, {"code": "unauthorized"})
                    return
                query = parse_qs(urlsplit(self.path).query)
                relative = (query.get("path") or [""])[0]
                conversation_id = (query.get("conversationId") or [""])[0]
                if conversation_id and conversation_root(conversation_id) is None:
                    self._send(422, {"code": "kernel_conversation_id_invalid"})
                    return
                target = _resolve_work_file(relative, conversation_id or None)
                if target is None:
                    self._send(404, {"code": "kernel_file_not_found"})
                    return
                try:
                    data = target.read_bytes()
                except OSError:
                    self._send(404, {"code": "kernel_file_not_found"})
                    return
                self._send_bytes(data, "application/octet-stream")
                return
            prefix = "/v1/chat/a1/kernel/turn/"
            if path.startswith(prefix):
                if not self._auth():
                    self.close_connection = True
                    self._send(401, {"code": "unauthorized"})
                    return
                record = store.get(unquote(path[len(prefix):]))
                if record is None:
                    self._send(404, {"code": "kernel_turn_not_found"})
                    return
                self._send(200, record)
                return
            self._send(404, {"code": "not_found"})

        def do_POST(self) -> None:
            if urlsplit(self.path).path == "/v1/chat/a1/kernel/input":
                if not self._auth():
                    self.close_connection = True
                    self._send(401, {"code": "unauthorized"})
                    return
                try:
                    body = self._read_json()
                    conversation_id = body.get("conversationId")
                    name = body.get("name")
                    encoded = body.get("data")
                    expected = body.get("sha256")
                    offset = body.get("offset", 0)
                    complete = body.get("complete", True)
                    if not isinstance(conversation_id, str) or conversation_root(conversation_id) is None:
                        raise contract.KernelRequestError("kernel_conversation_id_invalid")
                    if not isinstance(encoded, str):
                        raise contract.KernelRequestError("kernel_input_invalid")
                    try:
                        data = base64.b64decode(encoded.encode("ascii"), validate=True)
                    except (ValueError, UnicodeEncodeError):
                        raise contract.KernelRequestError("kernel_input_invalid") from None
                    if len(data) > MAX_INPUT_CHUNK_BYTES:
                        raise contract.KernelRequestError("kernel_input_chunk_too_large")
                    with runtime.stage_upload(conversation_id):
                        result = stage_input_chunk(
                            conversation_id,
                            name if isinstance(name, str) else "",
                            data,
                            expected if isinstance(expected, str) else "",
                            offset if isinstance(offset, int) and not isinstance(offset, bool) else -1,
                            complete if isinstance(complete, bool) else None,
                            max_bytes=config.input_max_bytes,
                        )
                    self._send(200, result)
                except KernelTurnError as error:
                    self._send(error.status, {"code": error.code})
                except contract.KernelRequestError as error:
                    self.close_connection = True
                    self._send(422, {"code": error.code})
                except Exception:
                    self.close_connection = True
                    self._send(422, {"code": "a1_kernel_input_invalid"})
                return
            if urlsplit(self.path).path != "/v1/chat/a1/kernel/turn":
                self.close_connection = True
                self._send(404, {"code": "not_found"})
                return
            if not self._auth():
                self.close_connection = True
                self._send(401, {"code": "unauthorized"})
                return
            if not config.enabled:
                self.close_connection = True
                self._send(404, {"code": "not_found"})
                return
            try:
                request = contract.validate_turn_request(
                    self._read_json(),
                    default_timeout_seconds=config.default_timeout_seconds,
                )
            except contract.KernelRequestError as error:
                self._send(422, {"code": error.code})
                return

            turn_id = request["turnId"] or uuid.uuid4().hex
            record = contract.TurnRecord(
                turn_id=turn_id,
                conversation_id=request["conversationId"],
                query=request["query"],
                history=request["history"],
            )
            try:
                if store.status(turn_id) is not None:
                    raise KernelTurnError("kernel_turn_exists", 409)
                control = runtime.begin(turn_id, request["conversationId"], request["timeoutSeconds"])
            except KernelTurnError as error:
                self._send(error.status, {"code": error.code})
                return
            def on_event(raw: Mapping[str, Any]) -> None:
                try:
                    if raw.get("type") == "_kernel_heartbeat":
                        self.wfile.write(b": kernel turn active\n\n")
                        self.wfile.flush()
                        return
                    mapped = contract.map_kernel_event(raw)
                    if mapped is None:
                        return
                    record.events.append(mapped)
                    record.rounds = max(record.rounds, mapped["round"] + 1)
                    store.update(record)
                    self._sse("a1", mapped)
                except (BrokenPipeError, ConnectionResetError, OSError):
                    control.cancel("disconnected")
                    raise kernel.KernelCancelledError("disconnected") from None

            streaming = False
            try:
                try:
                    store.create(record)
                except KernelTurnError as error:
                    runtime.finish(control)
                    self._send(error.status, {"code": error.code})
                    return
                prepared = prepare_conversation_workdir(request["conversationId"], request["inputFiles"])
                stage_skill_files(prepared["workDir"], request["projectSkills"])
                streaming = True
                if isinstance(runner, IsolatedProviderKernelRunner):
                    self.connection.settimeout(min(5, request["timeoutSeconds"]))
                self._sse_headers()
                result = runner(
                    request["query"],
                    history=request["history"],
                    on_event=on_event,
                    cancel_event=control.event,
                    timeout_seconds=request["timeoutSeconds"],
                    conversation_id=request["conversationId"],
                    input_files=list(prepared["inputs"]),
                    work_dir=str(prepared["workDir"]),
                    project_context=request["projectContext"],
                )
            except contract.KernelRequestError as error:
                detail = {"code": error.code, "message": "The turn request was invalid.", "retryable": False}
                record.set_status("failed", error=detail)
                store.update(record)
                if streaming:
                    self._safe_sse("error", detail)
                else:
                    runtime.finish(control)
                    self._send(422, {"code": error.code})
            except kernel.KernelCancelledError as error:
                reason = control.reason or ("timeout" if str(error) == "timeout" else "cancelled")
                if reason == "timeout":
                    status, code = "timeout", "turn_timeout"
                    message, retryable = "The turn exceeded its deadline.", True
                else:
                    status, code = "cancelled", "turn_cancelled"
                    message, retryable = "The turn was cancelled.", False
                error = {"code": code, "message": message, "retryable": retryable}
                record.set_status(status, error=error, rounds=record.rounds)
                store.update(record)
                self._safe_sse("error", error)
            except Exception as cause:
                error = _kernel_turn_failure(cause)
                # SDK exception text and source excerpts can include provider
                # data. Record only the failure class and frame coordinates.
                frames = [
                    f"{Path(frame.f_code.co_filename).name}:{line}:{frame.f_code.co_name}"
                    for frame, line in traceback.walk_tb(cause.__traceback__)
                ]
                print(f"kernel-a1 turn_failed code={error['code']} kind={type(cause).__name__}"
                      f" frames={','.join(frames[-4:])}", file=sys.stderr)
                record.set_status("failed", error=error, rounds=record.rounds)
                store.update(record)
                if streaming:
                    self._safe_sse("error", error)
                else:
                    runtime.finish(control)
                    self._send(500, error)
            else:
                record.set_status(
                    "completed",
                    reply=result.answer,
                    rounds=result.rounds,
                )
                store.update(record)
                self._safe_sse("reply", {"reply": result.answer})
                self._safe_sse(
                    "done",
                    {
                        "conversationId": request["conversationId"],
                        "mode": "biomni-a1-kernel",
                        "turnId": turn_id,
                        "rounds": result.rounds,
                        "reply": result.answer,
                    },
                )
            finally:
                runtime.finish(control)
                self.close_connection = True

        def do_DELETE(self) -> None:
            path = urlsplit(self.path).path
            prefix = "/v1/chat/a1/kernel/turn/"
            if not path.startswith(prefix):
                self._send(404, {"code": "not_found"})
                return
            if not self._auth():
                self.close_connection = True
                self._send(401, {"code": "unauthorized"})
                return
            turn_id = unquote(path[len(prefix):])
            status = store.status(turn_id)
            if status is None:
                self._send(404, {"code": "kernel_turn_not_found"})
                return
            cancelled = runtime.cancel(turn_id, "cancelled")
            self._send(200, {"turnId": turn_id, "cancelled": cancelled, "status": status})

    return Handler


def create_server(
    config: KernelServerConfig,
    runner: TurnRunner,
    *,
    store: TurnStore | None = None,
    runtime: TurnRuntime | None = None,
) -> ThreadingHTTPServer:
    store = store or TurnStore(config.max_turns)
    runtime = runtime or TurnRuntime(config.max_active)
    server = ThreadingHTTPServer((config.host, config.port), make_handler(config, store, runtime, runner))
    server.daemon_threads = True
    return server


def _responses_from_env(env: Mapping[str, str]) -> list[str]:
    path = env.get("BIOMNI_A1_KERNEL_RESPONSES_FILE", "")
    if not path:
        raise KernelServerDisabled("a1_kernel_responses_file_missing")
    try:
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise KernelServerDisabled(f"a1_kernel_responses_file_invalid:{type(error).__name__}") from None
    if not isinstance(payload, list) or not payload or not all(isinstance(item, str) for item in payload):
        raise KernelServerDisabled("a1_kernel_responses_file_invalid")
    return payload


def _sandbox_session_dir(env: Mapping[str, str], work_dir: str | None = None) -> str:
    """bwrap 执行器要的会话目录：``<work_root>/conversations/<session>``。

    provider 路径已经由 ``prepare_conversation_workdir`` 造好了
    ``<work_root>/conversations/<conversationId>``，直接用它；scripted/dev 路径
    没有会话，就在 work dir 下用一个固定的本地会话名（同样受
    ``KernelSandboxConfig`` 的"直接子目录"校验约束）。
    """
    if work_dir:
        return str(work_dir)
    root = Path(env.get("BIOMNI_A1_KERNEL_WORK_DIR") or "/var/lib/biomni-kernel")
    name = (env.get("BIOMNI_A1_KERNEL_SESSION_ID") or "kernel-local").strip()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}", name):
        name = "kernel-local"
    local = root / "conversations" / name
    try:
        # 只有这条 dev/scripted 路径没有经过 prepare_conversation_workdir，
        # 因此这里自己把目录建出来（权限交给 executor 的 _ensure_workdir）。
        local.mkdir(mode=0o700, parents=True, exist_ok=True)
    except OSError:
        pass
    return str(local)


def _sandbox_config_from_env(env: Mapping[str, str], work_dir: str | None = None):
    """构造 ``KernelSandboxConfig``；不可用时抛 ``KernelServerDisabled``。

    绝不回退到 persistent：沙箱起不来就必须让 turn 明确失败（fail-closed）。
    """
    try:
        return kernel_sandbox.KernelSandboxConfig.from_env(env, _sandbox_session_dir(env, work_dir))
    except kernel_sandbox.KernelSandboxError as error:
        raise KernelServerDisabled(error.code) from None


def _executor_from_env(env: Mapping[str, str]) -> kernel.SandboxExecutor:
    kind = env.get("BIOMNI_A1_KERNEL_EXECUTOR", "subprocess")
    if kind == "http":
        url = env.get("BIOMNI_A1_KERNEL_HTTP_URL") or env.get("BIOMNI_A1_CHAT_URL") or ""
        token = env.get("BIOMNI_CHAT_A1_TOKEN") or env.get("BIOMNI_A1_CHAT_TOKEN") or ""
        session_id = env.get("BIOMNI_A1_KERNEL_SESSION_ID", "kernel-http")
        return kernel.HttpChatSandboxExecutor(url, token, session_id)
    if kind == "subprocess":
        return kernel.SubprocessPythonExecutor(cwd=env.get("BIOMNI_A1_KERNEL_WORK_DIR") or None)
    if kind == "persistent":
        return kernel.PersistentPythonExecutor(cwd=env.get("BIOMNI_A1_KERNEL_WORK_DIR") or None)
    if kind in _SANDBOX_EXECUTOR_KINDS:
        config = _sandbox_config_from_env(env)
        return kernel_sandbox.KernelSandboxExecutor(config)
    raise KernelServerDisabled("a1_kernel_executor_invalid")


def _provider_executor_factory(
    env: Mapping[str, str], *, work_dir: str | None = None,
) -> Callable[[], kernel.SandboxExecutor]:
    kind = env.get("BIOMNI_A1_KERNEL_EXECUTOR", "subprocess")
    if kind == "http":
        return HttpExecutorFactory(env)
    if kind == "persistent":
        cwd = work_dir or env.get("BIOMNI_A1_KERNEL_WORK_DIR") or None
        return lambda: kernel.PersistentPythonExecutor(cwd=cwd)
    if kind == "subprocess":
        executor = kernel.SubprocessPythonExecutor(cwd=work_dir or env.get("BIOMNI_A1_KERNEL_WORK_DIR") or None)
        return lambda: executor
    if kind in _SANDBOX_EXECUTOR_KINDS:
        # 每个 turn 一个 bwrap 会话；构造失败（bwrap/cgroup/egress 缺失）在
        # 子进程里抛 KernelServerDisabled，turn 直接失败，绝不回退 persistent。
        def _build_sandbox() -> kernel.SandboxExecutor:
            return kernel_sandbox.KernelSandboxExecutor(_sandbox_config_from_env(env, work_dir))
        return _build_sandbox
    raise KernelServerDisabled("a1_kernel_executor_invalid")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Flag-gated A1 kernel SSE turn server (production transport).")
    parser.add_argument("--host", default=None)
    parser.add_argument("--port", type=int, default=None)
    args = parser.parse_args(argv)
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass
    env = os.environ
    try:
        config = KernelServerConfig.from_env(env)
        if args.host:
            config.host = args.host
        if args.port:
            config.port = args.port
        if (env.get("BIOMNI_A1_KERNEL_PROVIDER") or "").strip():
            executor_factory = _provider_executor_factory(env)
            defaults = config.upstream_defaults
            assert defaults is not None
            _provider_model_settings(env, upstream_defaults=defaults, config_sources=config.config_sources)
            _provider_model_type()
            runner: TurnRunner = IsolatedProviderKernelRunner(
                executor_factory,
                upstream_root=config.upstream_root,
                options=config.agent_options,
            )
            mode = "biomni-a1-kernel-provider"
        else:
            runner = ScriptedKernelRunner(
                _responses_from_env(env),
                _executor_from_env(env),
                upstream_root=config.upstream_root,
                options=config.agent_options,
            )
            mode = "biomni-a1-kernel"
        config.mode = mode
        server = create_server(config, runner)
    except KernelServerDisabled as error:
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        return 2
    print(
        json.dumps(
            {
                "status": "listening",
                "host": config.host,
                "port": config.port,
                "mode": mode,
                "agentOptions": config.agent_options.to_dict(),
                "configSources": config.config_sources,
                # Operator-only MCP gate: enabled=false with errors means the
                # document was rejected and turns run without MCP tools.
                "mcp": mcp_config.load_plan().to_dict(),
                # Operator-only add_data/add_software/add_tool extensions:
                # same fail-closed contract (enabled=false + errors = rejected).
                "extensions": kernel_extensions.load_plan().to_dict(),
                # A5-b: conversations are isolated directories under WORK_DIR;
                # this is the per-file staged-input cap in bytes.
                "inputMaxBytes": config.input_max_bytes,
            }
        )
    )
    sys.stdout.flush()
    try:
        server.serve_forever(poll_interval=0.1)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
