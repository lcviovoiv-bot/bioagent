"""Production adapter that runs the real upstream Biomni A1 kernel.

Flag-gated via BIOMNI_A1_KERNEL=upstream. When that flag is on, the Node
engine (src/lib/agent/biomni/a1-turn.ts) talks to a1_kernel_server.py over SSE
and this module drives upstream biomni/agent/a1.py instead of the TypeScript
loop in src/lib/agent/biomni/a1-loop.ts.

What is real here:
  * the A1 class, its LangGraph generate -> execute graph, its XML parser,
    its correction prompt, and its execute handler all come from the pinned
    upstream source under upstream/biomni;
  * every <execute> block is handed to an injected sandbox executor. The
    production executor is HttpChatSandboxExecutor which speaks the existing
    worker contract (POST /v1/chat/a1/exec); tests use a real subprocess
    executor or a fake recorder.

What is intentionally not here:
  * no plan drafting, no approval/grant, no credit freeze, no worker rewrite;
  * no provider credentials: the model is a scripted fake for the harness.

The event contract is the local, ordered view of one turn::

    think -> execute -> observation -> think -> ... -> solution

parse_error is emitted when upstream rejects a response that has no recognised
tag. observation text is the inner text of the upstream
<observation>...</observation> message, so upstream's 10 kB truncation is
visible in the event.
"""
from __future__ import annotations

import argparse
import ast
import builtins
import contextlib
import hashlib
import importlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Mapping, Protocol, Sequence

import kernel_extensions
import mcp_config

FLAG_ENV = "BIOMNI_A1_KERNEL"
FLAG_VALUES = {"1", "true", "upstream", "biomni-a1-upstream"}

# The exact correction upstream appends after a malformed model response. It is
# duplicated here only so tests can assert that the upstream parser produced
# the message; the adapter never injects it itself.
UPSTREAM_PARSE_CORRECTION = (
    "Each response must include thinking process followed by either <execute> or <solution> tag. "
    "But there are no tags in the current response. Please follow the instruction, fix and regenerate the response again."
)

_THINK = re.compile(r"<think>(.*?)</think>", re.DOTALL | re.IGNORECASE)
_EXECUTE = re.compile(r"<execute>(.*?)</execute>", re.DOTALL | re.IGNORECASE)
_SOLUTION = re.compile(r"<solution>(.*?)</solution>", re.DOTALL | re.IGNORECASE)

_LEGACY_PROTOCOL_TAIL = "，已停止以避免继续消耗额度。请重试，或切换到更稳定的模型。"
_LEGACY_PROTOCOL_NOTICE = "模型连续 3 次未按 A1 协议返回 <execute> 或 <solution>" + _LEGACY_PROTOCOL_TAIL
_PRIOR_PROTOCOL_FAILURE = "上一轮未得到符合 A1 协议的回复。"
_PROTOCOL_STOP_NOTICE = "模型连续 3 次未按 A1 协议返回执行请求或最终答案，本轮已停止。请重试。"
_PROTOCOL_ECHO_FAILURE = "模型返回了上一轮的错误提示，本轮未完成。请重试。"
_PROTOCOL_ERROR_NOTICES = frozenset({
    _LEGACY_PROTOCOL_NOTICE,
    _LEGACY_PROTOCOL_NOTICE + "</execute>",
    _LEGACY_PROTOCOL_NOTICE + "</solution>",
    _LEGACY_PROTOCOL_NOTICE + "</execute></solution>",
    _LEGACY_PROTOCOL_TAIL,
    _LEGACY_PROTOCOL_TAIL + "</execute>",
    _PRIOR_PROTOCOL_FAILURE,
    _PROTOCOL_STOP_NOTICE,
    _PROTOCOL_ECHO_FAILURE,
})


def _is_protocol_error_notice(content: str) -> bool:
    text = content.strip()
    if text in _PROTOCOL_ERROR_NOTICES:
        return True
    think = _THINK.match(text)
    if think is not None:
        text = text[think.end():].lstrip()
        if text in _PROTOCOL_ERROR_NOTICES:
            return True
    opening, closing = "<solution>", "</solution>"
    if text.lower().startswith(opening) and text.lower().endswith(closing):
        return text[len(opening):-len(closing)].strip() in _PROTOCOL_ERROR_NOTICES
    return False


@contextlib.contextmanager
def _guard_protocol_notice_echoes(llm: Any, ai_message: Callable[..., Any]):
    """Preserve the provider instance and its type-dependent upstream prompt."""
    original_invoke = llm.invoke
    missing = object()
    instance_invoke = vars(llm).get("invoke", missing)

    def invoke(*args: Any, **kwargs: Any) -> Any:
        response = original_invoke(*args, **kwargs)
        content = response.content
        if isinstance(content, list):
            # Match the pinned graph's text-block projection for the guard
            # only. Responses that do not match still go through unchanged.
            parts = []
            for block in content:
                if isinstance(block, dict) and block.get("type") in ("text", "output_text", "redacted_text"):
                    part = block.get("text") or block.get("content")
                    if isinstance(part, str):
                        parts.append(part)
            content = "".join(parts)
        if isinstance(content, str) and _is_protocol_error_notice(content):
            return ai_message(content=_PRIOR_PROTOCOL_FAILURE)
        return response

    object.__setattr__(llm, "invoke", invoke)
    try:
        yield
    finally:
        if instance_invoke is missing:
            object.__delattr__(llm, "invoke")
        else:
            object.__setattr__(llm, "invoke", instance_invoke)


class KernelDisabledError(RuntimeError):
    """The feature flag is off."""


class KernelUnavailableError(RuntimeError):
    """The pinned upstream source or its Python dependencies are unavailable."""


class ScriptExhaustedError(RuntimeError):
    """The fake model was asked for more responses than the script provides."""


class KernelProtocolStop(Exception):
    """Internal control-flow stop for cumulative A1 parse failures."""


class KernelCancelledError(RuntimeError):
    """The turn was cancelled or timed out between kernel steps."""


class KernelExtensionToolUnavailable(RuntimeError):
    """An operator-allowlisted ``module:function`` reference is not callable."""


def upstream_kernel_enabled(env: Mapping[str, str] | None = None) -> bool:
    value = (env if env is not None else os.environ).get(FLAG_ENV, "")
    return value.strip().lower() in FLAG_VALUES


class SandboxExecutor(Protocol):
    """The existing worker execute callback shape.

    HttpChatSandboxExecutor implements the real HTTP contract; tests can pass
    any object with this method.
    """

    def execute(self, code: str, runtime: str = "python", timeout_seconds: int = 600) -> Mapping[str, Any]:
        ...


@dataclass
class ExecutionRecord:
    round: int
    runtime: str
    code: str
    ok: bool
    exit_code: int | None
    timed_out: bool
    stdout_chars: int
    stderr_chars: int
    elapsed_ms: int


@dataclass
class KernelTurnResult:
    answer: str
    events: list[dict[str, Any]]
    executions: list[dict[str, Any]]
    rounds: int
    graph_nodes: list[str]
    upstream_module: str
    system_prompt_chars: int
    llm_trace: list[dict[str, Any]]
    plan_approval: dict[str, Any] = field(default_factory=lambda: {"planCreated": False, "approvalCreated": False})
    agent_options: dict[str, Any] = field(default_factory=dict)
    conversation_export: dict[str, Any] | None = None
    mcp: dict[str, Any] | None = None
    extensions: dict[str, Any] | None = None
    turn_inputs: dict[str, Any] | None = None
    project_settings: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "answer": self.answer,
            "events": self.events,
            "executions": self.executions,
            "rounds": self.rounds,
            "graphNodes": self.graph_nodes,
            "upstreamModule": self.upstream_module,
            "systemPromptChars": self.system_prompt_chars,
            "llmTrace": self.llm_trace,
            "planApproval": self.plan_approval,
            "agentOptions": self.agent_options,
            "conversationExport": self.conversation_export,
            "mcp": self.mcp,
            "extensions": self.extensions,
            "turnInputs": self.turn_inputs,
            "projectSettings": self.project_settings,
        }


@dataclass(frozen=True)
class UpstreamConfigDefaults:
    llm: str
    temperature: float
    timeout_seconds: int
    use_tool_retriever: bool
    commercial_mode: bool
    source: str | None
    sha256: str

    @classmethod
    def load(cls, upstream_root: str | Path | None = None) -> "UpstreamConfigDefaults":
        """Read the pinned declarations without importing config or reading its credentials."""
        root = Path(upstream_root) if upstream_root else Path(__file__).resolve().parents[2] / "upstream" / "biomni"
        path = root / "biomni" / "config.py"
        try:
            source_text = path.read_text(encoding="utf-8")
            parsed = ast.parse(source_text)
            config, = [node for node in parsed.body if isinstance(node, ast.ClassDef) and node.name == "BiomniConfig"]
            values = {
                node.target.id: ast.literal_eval(node.value)
                for node in config.body
                if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name)
                and node.target.id in cls.__dataclass_fields__ and node.target.id != "sha256"
            }
            defaults = cls(**values, sha256=hashlib.sha256(source_text.encode("utf-8")).hexdigest())
            if (
                not isinstance(defaults.llm, str) or not defaults.llm
                or type(defaults.temperature) not in (float, int) or not 0 <= defaults.temperature <= 2
                or type(defaults.timeout_seconds) is not int or not 1 <= defaults.timeout_seconds <= 3600
                or type(defaults.use_tool_retriever) is not bool or type(defaults.commercial_mode) is not bool
                or defaults.source is not None and not isinstance(defaults.source, str)
            ):
                raise ValueError("unexpected upstream declarations")
            return defaults
        except (OSError, UnicodeError, SyntaxError, TypeError, ValueError):
            raise KernelUnavailableError("a1_kernel_upstream_config_unavailable") from None


def kernel_temperature(
    env: Mapping[str, str] | None = None,
    *,
    upstream_defaults: UpstreamConfigDefaults | None = None,
) -> float:
    """Resolve explicit deployment overrides before the upstream default."""
    source = env if env is not None else os.environ
    raw = (source.get("BIOMNI_A1_KERNEL_TEMPERATURE") or source.get("BIOMNI_TEMPERATURE") or "").strip()
    if not raw:
        return (upstream_defaults or UpstreamConfigDefaults.load(source.get("BIOMNI_A1_KERNEL_UPSTREAM_ROOT"))).temperature
    try:
        value = float(raw)
    except ValueError as error:
        raise ValueError("a1_kernel_temperature_invalid") from error
    if not 0.0 <= value <= 2.0:
        raise ValueError("a1_kernel_temperature_invalid")
    return value


def _parse_bool(value: str, code: str) -> bool:
    normalized = value.strip().lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    raise ValueError(code)


@dataclass(frozen=True)
class KernelAgentOptions:
    """Explicit upstream ``A1`` constructor/configure passthrough.

    Upstream resolves ``None`` constructor arguments from ``biomni.config.default_config``
    (which in turn reads ``BIOMNI_*`` env vars). The kernel service must be
    deterministic across hosts, so it always passes every value explicitly and
    its own env names win. ``biomni/config.py`` remains the documented source of
    the upstream defaults; the kernel-side defaults below are recorded next to
    each field because one of them intentionally differs from upstream.
    """

    # a1.py __init__ arg. Aligned with upstream default_config.use_tool_retriever
    # = True on 2026-11-09. Upstream ToolRetriever is prompt-based: retriever.py
    # __init__ is empty, and each turn adds one LLM call that narrows tools, data
    # lake and know-how. No embedding model, only tokens. Set
    # BIOMNI_A1_KERNEL_USE_TOOL_RETRIEVER=false to skip that call.
    use_tool_retriever: bool = True
    # a1.py __init__ arg. Upstream default_config.commercial_mode is False. When
    # True upstream itself calls _filter_know_how_for_commercial_mode() in
    # __init__ and imports env_desc_cm; the adapter never re-implements that.
    commercial_mode: bool = False
    # a1.py configure() arg (not a constructor arg). Upstream configure default 0.
    self_critic: bool = False
    # a1.py configure() arg. Upstream configure default 0.
    test_time_scale_round: int = 0
    # a1.py __init__ arg. Upstream passes None, which makes the constructor check
    # and download the whole data lake from S3 (tens of GB) before the first
    # turn. The kernel pins [] so startup stays offline and fast; set
    # BIOMNI_A1_KERNEL_DATA_LAKE_DOWNLOAD=true for upstream behaviour.
    download_data_lake: bool = False
    # Kernel-only extension: when set, save_conversation_history() runs after a
    # successful turn. Upstream save_conversation_history() writes PDF only.
    conversation_export_dir: str | None = None

    @classmethod
    def from_env(
        cls,
        env: Mapping[str, str] | None = None,
        *,
        upstream_defaults: UpstreamConfigDefaults | None = None,
    ) -> "KernelAgentOptions":
        source = env if env is not None else os.environ
        defaults = upstream_defaults or UpstreamConfigDefaults.load(source.get("BIOMNI_A1_KERNEL_UPSTREAM_ROOT"))
        use_tool_retriever = defaults.use_tool_retriever
        commercial_mode = defaults.commercial_mode
        self_critic = False
        test_time_scale_round = 0
        download_data_lake = False
        raw_retriever = source.get("BIOMNI_A1_KERNEL_USE_TOOL_RETRIEVER", source.get("BIOMNI_USE_TOOL_RETRIEVER"))
        if raw_retriever is not None:
            use_tool_retriever = _parse_bool(raw_retriever, "a1_kernel_use_tool_retriever_invalid")
        raw_commercial = source.get("BIOMNI_A1_KERNEL_COMMERCIAL_MODE", source.get("BIOMNI_COMMERCIAL_MODE"))
        if raw_commercial is not None:
            commercial_mode = _parse_bool(raw_commercial, "a1_kernel_commercial_mode_invalid")
        raw_self_critic = source.get("BIOMNI_A1_KERNEL_SELF_CRITIC")
        if raw_self_critic is not None:
            self_critic = _parse_bool(raw_self_critic, "a1_kernel_self_critic_invalid")
        raw_rounds = source.get("BIOMNI_A1_KERNEL_TEST_TIME_SCALE_ROUND")
        if raw_rounds is not None:
            if not re.fullmatch(r"\d{1,2}", raw_rounds.strip()):
                raise ValueError("a1_kernel_test_time_scale_round_invalid")
            test_time_scale_round = int(raw_rounds.strip())
            if test_time_scale_round > 10:
                raise ValueError("a1_kernel_test_time_scale_round_invalid")
        raw_download = source.get("BIOMNI_A1_KERNEL_DATA_LAKE_DOWNLOAD")
        if raw_download is not None:
            download_data_lake = _parse_bool(raw_download, "a1_kernel_data_lake_download_invalid")
        export_dir = (source.get("BIOMNI_A1_KERNEL_CONVERSATION_EXPORT_DIR") or "").strip() or None
        return cls(
            use_tool_retriever=use_tool_retriever,
            commercial_mode=commercial_mode,
            self_critic=self_critic,
            test_time_scale_round=test_time_scale_round,
            download_data_lake=download_data_lake,
            conversation_export_dir=export_dir,
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "useToolRetriever": self.use_tool_retriever,
            "commercialMode": self.commercial_mode,
            "selfCritic": self.self_critic,
            "testTimeScaleRound": self.test_time_scale_round,
            "downloadDataLake": self.download_data_lake,
            "conversationExportDir": self.conversation_export_dir,
        }


class ScriptedChatModel:
    """Minimal duck-typed chat model: upstream calls .invoke(messages)."""

    def __init__(self, responses: Sequence[str], cancel_event: threading.Event | None = None):
        self._responses = list(responses)
        self.calls: list[dict[str, Any]] = []
        self.cancel_event = cancel_event

    def invoke(self, messages: Sequence[Any], config: Any = None, **kwargs: Any) -> Any:
        from langchain_core.messages import AIMessage

        if self.cancel_event is not None and self.cancel_event.is_set():
            raise KernelCancelledError("cancelled")
        contents = [getattr(message, "content", str(message)) for message in messages]
        self.calls.append(
            {
                "messageCount": len(contents),
                "lastMessage": contents[-1] if contents else "",
                "lastType": getattr(messages[-1], "type", "") if messages else "",
            }
        )
        if not self._responses:
            raise ScriptExhaustedError(
                "scripted model exhausted before the upstream A1 graph reached <solution>"
            )
        return AIMessage(content=self._responses.pop(0))


class SubprocessPythonExecutor:
    """A real local executor used by tests/demo when no worker is running.

    It runs the code in a child interpreter and returns the actual stdout. It is
    not the production sandbox; the production adapter uses
    HttpChatSandboxExecutor against the existing worker.
    """

    def __init__(self, python_executable: str | None = None, cwd: str | None = None):
        self.python_executable = python_executable or sys.executable
        self.cwd = cwd

    def execute(self, code: str, runtime: str = "python", timeout_seconds: int = 600) -> Mapping[str, Any]:
        if runtime != "python":
            return {
                "ok": False,
                "runtime": runtime,
                "stdout": "",
                "stderr": "subprocess_executor_supports_python_only",
                "exitCode": None,
                "timedOut": False,
                "errorCode": "runtime_unsupported",
            }
        env = os.environ.copy()
        env.setdefault("PYTHONIOENCODING", "utf-8")
        try:
            completed = subprocess.run(
                [self.python_executable, "-c", code],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout_seconds,
                cwd=self.cwd,
                env=env,
                check=False,
            )
            return {
                "ok": completed.returncode == 0,
                "runtime": runtime,
                "stdout": completed.stdout,
                "stderr": completed.stderr,
                "exitCode": completed.returncode,
                "timedOut": False,
            }
        except subprocess.TimeoutExpired:
            return {
                "ok": False,
                "runtime": runtime,
                "stdout": "",
                "stderr": f"timeout after {timeout_seconds}s",
                "exitCode": None,
                "timedOut": True,
                "errorCode": "request_timeout",
            }


RSCRIPT_ENV = "BIOMNI_SANDBOX_RSCRIPT"


def _resolve_rscript() -> str:
    """Pick the R interpreter that ``#!R`` blocks run with.

    ``Rscript`` on PATH is the wrong interpreter on the production host:
    /usr/bin/Rscript is R 4.1.2 and has no clusterProfiler, so every GO
    enrichment script dies with "there is no package called 'clusterProfiler'".
    The verified runtime is the standalone R 4.4.3 build that
    BIOMNI_SANDBOX_RSCRIPT names (DESeq2, apeglm, clusterProfiler, org.Hs.eg.db,
    ggplot2), so the configured path wins when it really is an executable.

    Fall back to PATH instead of raising: a host without R must still be able to
    run Python and Bash blocks, and the executor reports the R failure per turn.
    """
    configured = os.environ.get(RSCRIPT_ENV, "").strip()
    if configured and os.path.isfile(configured) and os.access(configured, os.X_OK):
        return configured
    return shutil.which("Rscript") or "Rscript"


class PersistentPythonExecutor:
    """Biomni-faithful Python REPL + cwd commands for R/Bash.

    Upstream A1 hands every <execute> block to the same interpreter, so state
    (imports, dataframes, helper functions) must survive between blocks, exactly
    like Biomni's run_python_repl. R and Bash blocks still run as one-shot
    subprocesses in the kernel work dir, which is what upstream does.
    """

    def __init__(self, cwd: str | None = None):
        self.cwd = str(cwd) if cwd else None
        self.namespace: dict[str, Any] = {}
        # Resolved once per executor: the R path must not depend on the PATH of
        # whatever process the kernel happened to inherit.
        self.rscript = _resolve_rscript()

    def close(self) -> None:
        self.namespace.clear()

    def _command(self, code: str, runtime: str):
        if runtime == "bash":
            return ["bash", "-lc", code]
        if runtime == "r":
            return [self.rscript, "-e", code]
        return None

    def execute(self, code: str, runtime: str = "python", timeout_seconds: int = 600) -> Mapping[str, Any]:
        if runtime != "python":
            command = self._command(code, runtime)
            if command is None:
                return {
                    "ok": False,
                    "runtime": runtime,
                    "stdout": "",
                    "stderr": "persistent_executor_runtime_unsupported",
                    "exitCode": None,
                    "timedOut": False,
                    "errorCode": "runtime_unsupported",
                }
            try:
                completed = subprocess.run(
                    command,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=timeout_seconds,
                    cwd=self.cwd,
                    check=False,
                )
                return {
                    "ok": completed.returncode == 0,
                    "runtime": runtime,
                    "stdout": completed.stdout,
                    "stderr": completed.stderr,
                    "exitCode": completed.returncode,
                    "timedOut": False,
                }
            except subprocess.TimeoutExpired:
                return {
                    "ok": False,
                    "runtime": runtime,
                    "stdout": "",
                    "stderr": f"timeout after {timeout_seconds}s",
                    "exitCode": None,
                    "timedOut": True,
                    "errorCode": "request_timeout",
                }
        out, err = io.StringIO(), io.StringIO()
        old = os.getcwd()
        try:
            if self.cwd:
                os.chdir(self.cwd)
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                exec(code, self.namespace)
            return {
                "ok": True,
                "runtime": runtime,
                "stdout": out.getvalue(),
                "stderr": err.getvalue(),
                "exitCode": 0,
                "timedOut": False,
            }
        except Exception as error:
            stderr = err.getvalue()
            if not stderr.endswith("\n"):
                stderr += "\n"
            stderr += type(error).__name__ + ": " + str(error)
            return {
                "ok": False,
                "runtime": runtime,
                "stdout": out.getvalue(),
                "stderr": stderr,
                "exitCode": 1,
                "timedOut": False,
                "errorCode": "python_error",
            }
        finally:
            os.chdir(old)


class HttpChatSandboxExecutor:
    """Client for the existing POST /v1/chat/a1/exec worker route.

    This mirrors createA1WorkerExecutor in
    src/lib/agent/biomni/a1-worker-executor.ts: same body, bearer token, and
    {"status": "completed", "text": ...} result handling.
    """

    def __init__(self, base_url: str, token: str, session_id: str, timeout_seconds: int = 600):
        base = base_url.rstrip("/")
        if not re.match(r"^https?://", base, re.IGNORECASE):
            raise ValueError("a1_worker_url_invalid")
        if not token or len(token) < 16:
            raise ValueError("a1_worker_token_invalid")
        if not re.match(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$", session_id):
            raise ValueError("a1_session_id_invalid")
        self.base_url = base
        self.token = token
        self.session_id = session_id
        self.timeout_seconds = timeout_seconds
        self._session_may_exist = False

    def execute(self, code: str, runtime: str = "python", timeout_seconds: int = 600) -> Mapping[str, Any]:
        # The worker config is a cap: upstream passes its own timeout (600 by
        # default), but a short-lived harness executor must not extend it.
        effective_timeout = max(1, min(3600, int(timeout_seconds), int(self.timeout_seconds)))
        body = {
            "sessionId": self.session_id,
            "language": runtime,
            "code": code,
            "timeoutSeconds": effective_timeout,
        }
        request = urllib.request.Request(
            self.base_url + "/v1/chat/a1/exec",
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {self.token}"},
            method="POST",
        )
        self._session_may_exist = True
        try:
            with urllib.request.urlopen(request, timeout=max(5, effective_timeout + 5)) as response:
                raw = response.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as error:
            code_value = "chat_execution_failed"
            try:
                payload = json.loads(error.read().decode("utf-8", "replace"))
                candidate = payload.get("code") if isinstance(payload, dict) else None
                if isinstance(candidate, str) and re.fullmatch(r"[a-z0-9_]{1,80}", candidate):
                    code_value = candidate
            except (ValueError, OSError):
                pass
            return {
                "ok": False,
                "runtime": runtime,
                "stdout": "",
                "stderr": code_value,
                "exitCode": None,
                "timedOut": error.code == 408 or (error.code == 503 and code_value == "sandbox_timeout"),
                "errorCode": code_value,
            }
        except (urllib.error.URLError, TimeoutError, OSError):
            return {
                "ok": False,
                "runtime": runtime,
                "stdout": "",
                "stderr": "worker_unreachable",
                "exitCode": None,
                "timedOut": False,
                "errorCode": "worker_unreachable",
            }
        try:
            payload = json.loads(raw)
        except ValueError:
            payload = None
        if not isinstance(payload, dict) or payload.get("status") != "completed" or not isinstance(payload.get("text"), str):
            return {
                "ok": False,
                "runtime": runtime,
                "stdout": "",
                "stderr": "chat_execution_result_invalid",
                "exitCode": None,
                "timedOut": False,
                "errorCode": "chat_execution_result_invalid",
            }
        return {
            "ok": True,
            "runtime": runtime,
            "stdout": payload["text"],
            "stderr": "",
            "exitCode": 0,
            "timedOut": False,
        }

    def close(self, *, force: bool = False) -> bool:
        """Discard a session after local execution or execution by a supervised child."""
        if not force and not self._session_may_exist:
            return True
        request = urllib.request.Request(
            self.base_url + "/v1/chat/a1/session/" + self.session_id,
            headers={"Authorization": f"Bearer {self.token}"},
            method="DELETE",
        )
        try:
            with urllib.request.urlopen(request, timeout=5) as response:
                result = json.loads(response.read(1024))
        except (ValueError, OSError):
            return False
        if not isinstance(result, dict) or type(result.get("closed")) is not bool:
            return False
        self._session_may_exist = False
        return True


@contextlib.contextmanager
def _utf8_default_open():
    """Windows-only harness shim.

    Upstream's KnowHowLoader uses open() without an encoding, which picks the
    ANSI code page on Windows and fails on the UTF-8 markdown. The worker runs
    on Linux; this keeps the Windows harness runnable without editing the
    pinned upstream file.
    """
    if os.name != "nt":
        yield
        return
    real_open = builtins.open

    def open_utf8(file: Any, mode: str = "r", buffering: int = -1, encoding: str | None = None,
                  errors: str | None = None, newline: str | None = None, closefd: bool = True,
                  opener: Any = None) -> Any:
        if "b" not in mode and encoding is None:
            encoding = "utf-8"
        return real_open(file, mode, buffering, encoding, errors, newline, closefd, opener)

    builtins.open = open_utf8
    try:
        yield
    finally:
        builtins.open = real_open


def _load_upstream_module(upstream_root: str | Path | None) -> Any:
    root = Path(upstream_root).resolve() if upstream_root else (Path(__file__).resolve().parents[2] / "upstream" / "biomni")
    source = root / "biomni" / "agent" / "a1.py"
    if not source.is_file():
        raise KernelUnavailableError(f"upstream_a1_missing:{source}")
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
    try:
        import biomni.agent.a1 as a1_module
    except ImportError as error:
        raise KernelUnavailableError(f"upstream_a1_import_failed:{error}") from error
    module_path = Path(a1_module.__file__).resolve()
    if root not in module_path.parents:
        raise KernelUnavailableError(f"upstream_a1_wrong_module:{module_path}")
    return a1_module


def _build_agent(
    a1_module: Any,
    llm: Any,
    work_dir: str,
    timeout_seconds: int,
    options: KernelAgentOptions | None = None,
) -> Any:
    options = options or KernelAgentOptions()
    original_get_llm = a1_module.get_llm
    a1_module.get_llm = lambda *args, **kwargs: llm
    try:
        with _utf8_default_open(), contextlib.redirect_stdout(io.StringIO()):
            agent = a1_module.A1(
                path=work_dir,
                llm="scripted-a1-kernel",
                use_tool_retriever=options.use_tool_retriever,
                timeout_seconds=timeout_seconds,
                commercial_mode=options.commercial_mode,
                expected_data_lake_files=None if options.download_data_lake else [],
            )
            # self_critic / test_time_scale_round are configure() arguments, not
            # constructor arguments (upstream A1.__init__ calls configure() with
            # its defaults). Calling it again is the documented upstream path.
            agent.configure(
                self_critic=options.self_critic,
                test_time_scale_round=options.test_time_scale_round,
            )
            return agent
    finally:
        a1_module.get_llm = original_get_llm


def _apply_mcp_to_agent(agent: Any, plan: "mcp_config.McpLoadPlan") -> dict[str, Any] | None:
    """Load operator MCP servers through the upstream ``A1.add_mcp``.

    Returns the MCP state recorded on the turn, or ``None`` when MCP is simply
    off (``BIOMNI_A1_MCP_CONFIG`` unset). A rejected document or a failing
    upstream ``add_mcp`` never raises: MCP is fail-closed, the turn is not.
    """
    if not plan.enabled and plan.config_path is None and not plan.errors:
        return None
    state = plan.to_dict()
    if not plan.enabled:
        return state
    # Upstream add_mcp() registers discovered tools on self.tool_registry (a1.py
    # 579), which only exists when use_tool_retriever=True. Record the reason
    # instead of crashing the turn when the operator disabled the retriever.
    if not hasattr(agent, "tool_registry"):
        state["loaded"] = False
        state["error"] = "mcp_tool_registry_unavailable"
        return state
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            agent.add_mcp(config_path=plan.config_path)
    except Exception as error:  # noqa: BLE001 - MCP failure must not fail a turn
        state["loaded"] = False
        state["error"] = f"{type(error).__name__}: {error}"
        return state
    state["loaded"] = True
    return state


# Operator-configured extensions are process-wide state for one reason: upstream
# A1.add_data/add_software mutate module-level dicts imported from
# biomni/env_desc.py (a1.py:102-112, 716-717, 814-815), so their entries outlive
# the per-turn agent instance. The kernel tracks what it applied (ref -> upstream
# schema name for tools, registered basename for data) so the matching upstream
# remove_* method can undo entries that the operator deleted from the document.
_EXTENSION_LOCK = threading.RLock()
_APPLIED_EXTENSIONS: dict[str, Any] = {"data": set(), "software": set(), "tools": {}}


def _reset_applied_extensions() -> None:
    """Test helper: forget which upstream extensions this process applied."""
    with _EXTENSION_LOCK:
        _APPLIED_EXTENSIONS["data"].clear()
        _APPLIED_EXTENSIONS["software"].clear()
        _APPLIED_EXTENSIONS["tools"].clear()


def _resolve_extension_tool(reference: str) -> Any:
    """Import one operator-allowlisted ``module:function`` callable.

    The reference was already checked against the exact allowlist by
    ``kernel_extensions.load_plan``; this function only resolves it. Any import
    failure is raised as ``KernelExtensionToolUnavailable`` with a stable code so
    the caller records it without leaking a traceback into the turn.
    """
    module_name, _, function_name = reference.partition(":")
    try:
        module = importlib.import_module(module_name)
    except Exception as error:  # noqa: BLE001 - operator config must not fail a turn
        raise KernelExtensionToolUnavailable(
            f"kernel_extensions_tool_import_failed:{type(error).__name__}"
        ) from error
    function = getattr(module, function_name, None)
    if function is None or not callable(function):
        raise KernelExtensionToolUnavailable("kernel_extensions_tool_not_callable")
    return function


def _apply_extensions_to_agent(
    agent: Any, plan: "kernel_extensions.ExtensionPlan"
) -> dict[str, Any] | None:
    """Apply the operator extension plan through the upstream ``A1`` methods.

    Returns the extension state recorded on the turn, or ``None`` when the
    extension document is simply unset. A rejected document is returned with its
    stable error codes and no upstream method is called. Runtime failures are
    recorded per section/item; they never raise out of a turn.

    Call order per section (all direct upstream calls, no re-implementation):
    reconcile stale entries with ``remove_custom_*`` first, then
    ``add_data``/``add_software``/``add_tool``, then confirm the registries with
    ``list_custom_*``.
    """
    if not plan.enabled and plan.config_path is None and not plan.errors:
        return None
    state = plan.to_dict()
    if not plan.enabled:
        return state

    loaded = {"data": 0, "software": 0, "tools": 0}
    removed: dict[str, list[str]] = {"data": [], "software": [], "tools": []}
    errors: list[str] = list(state["errors"])

    with _EXTENSION_LOCK, contextlib.redirect_stdout(io.StringIO()):
        # 1. remove_custom_data / remove_custom_software for entries the operator
        #    deleted since the last turn. Upstream keys data by basename.
        configured_data = set(plan.data_names())
        configured_software = {name for name, _description in plan.software}
        for kind, configured in (("data", configured_data), ("software", configured_software)):
            remover = getattr(agent, f"remove_custom_{kind}", None)
            for name in sorted(_APPLIED_EXTENSIONS[kind] - configured):
                try:
                    if callable(remover) and remover(name):
                        removed[kind].append(name)
                except Exception as error:  # noqa: BLE001 - reconcile is best effort
                    errors.append(f"kernel_extensions_remove_failed:{kind}:{type(error).__name__}")
                    continue
                _APPLIED_EXTENSIONS[kind].discard(name)

        # 2. remove_custom_tool for tool references the operator deleted. The
        #    upstream registry name may differ from the function name (the LLM
        #    produces the schema name), so the previous name is reused.
        configured_tools = set(plan.tools)
        for reference, registered_name in list(_APPLIED_EXTENSIONS["tools"].items()):
            if reference in configured_tools:
                continue
            remover = getattr(agent, "remove_custom_tool", None)
            try:
                if callable(remover) and remover(registered_name):
                    removed["tools"].append(registered_name)
            except Exception as error:  # noqa: BLE001 - reconcile is best effort
                errors.append(f"kernel_extensions_remove_failed:tools:{type(error).__name__}")
                continue
            del _APPLIED_EXTENSIONS["tools"][reference]

        # 3. add_data(data) / add_software(software): one upstream call each with
        #    the validated mapping.
        if plan.data:
            mapping = plan.data_mapping()
            try:
                added = agent.add_data(mapping)
            except Exception as error:  # noqa: BLE001 - upstream add_data catches most
                errors.append(f"kernel_extensions_add_data_failed:{type(error).__name__}")
                added = False
            if added:
                loaded["data"] = len(mapping)
                _APPLIED_EXTENSIONS["data"] = set(plan.data_names())
            else:
                errors.append("kernel_extensions_add_data_failed")
        if plan.software:
            mapping = plan.software_mapping()
            try:
                added = agent.add_software(mapping)
            except Exception as error:  # noqa: BLE001 - upstream add_software catches most
                errors.append(f"kernel_extensions_add_software_failed:{type(error).__name__}")
                added = False
            if added:
                loaded["software"] = len(mapping)
                _APPLIED_EXTENSIONS["software"] = configured_software
            else:
                errors.append("kernel_extensions_add_software_failed")

        # 4. add_tool(callable) per allowlisted reference.
        for reference in plan.tools:
            try:
                function = _resolve_extension_tool(reference)
                schema = agent.add_tool(function)
            except Exception as error:  # noqa: BLE001 - one bad tool must not fail the turn
                # Tool-unavailable messages are our own stable codes; anything else
                # is reduced to the exception class so no operator path leaks.
                detail = (
                    str(error)
                    if isinstance(error, KernelExtensionToolUnavailable)
                    else type(error).__name__
                )
                errors.append(f"kernel_extensions_add_tool_failed:{reference}:{detail}")
                continue
            schema_name = schema.get("name") if isinstance(schema, Mapping) else None
            if not isinstance(schema_name, str) or not schema_name:
                schema_name = reference.partition(":")[2]
            _APPLIED_EXTENSIONS["tools"][reference] = schema_name
            loaded["tools"] += 1

        # 5. list_custom_* confirms what the upstream registries actually hold.
        try:
            verified: dict[str, list[str]] = {
                "tools": list(agent.list_custom_tools()),
                "data": [item[0] if isinstance(item, (tuple, list)) and item else item for item in agent.list_custom_data()],
                "software": [
                    item[0] if isinstance(item, (tuple, list)) and item else item
                    for item in agent.list_custom_software()
                ],
            }
        except Exception as error:  # noqa: BLE001 - diagnostics must not fail the turn
            state["verifiedError"] = f"kernel_extensions_list_failed:{type(error).__name__}"
        else:
            state["verified"] = verified
            if set(verified["data"]) != configured_data:
                errors.append("kernel_extensions_verify_mismatch:data")
            if set(verified["software"]) != configured_software:
                errors.append("kernel_extensions_verify_mismatch:software")
            if len(verified["tools"]) != len(plan.tools):
                errors.append("kernel_extensions_verify_mismatch:tools")

    state["loaded"] = loaded
    state["removed"] = removed
    state["errors"] = errors
    state["ok"] = not errors
    return state


def _register_turn_inputs(agent: Any, work_dir: str, input_files: Sequence[str] | None) -> dict[str, Any] | None:
    """Register this turn's staged input files through upstream ``A1.add_data``.

    A5-b: the kernel work dir is per conversation and the data lake is pruned to
    the current turn's inputs before the runner starts (a1_kernel_server.py).
    This call is the documented upstream way to describe those files to the
    model; it never fails the turn (a registration failure is recorded).
    """
    if not input_files:
        return None
    data_lake = Path(work_dir) / "biomni_data" / "data_lake"
    mapping: dict[str, str] = {}
    missing: list[str] = []
    for name in input_files:
        if not isinstance(name, str) or not name:
            continue
        if not (data_lake / name).is_file():
            missing.append(name)
            continue
        mapping[name] = f"Input file uploaded for this turn: {name}"
    state: dict[str, Any] = {"registered": [], "missing": missing}
    if not mapping:
        return state
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            added = agent.add_data(mapping)
    except Exception as error:  # noqa: BLE001 - input registration must not fail a turn
        state["error"] = f"kernel_turn_inputs_register_failed:{type(error).__name__}"
        return state
    if added:
        state["registered"] = sorted(mapping)
    else:
        state["error"] = "kernel_turn_inputs_register_failed"
    return state


A1_KERNEL_CONTRACT_OPEN = "[A1_KERNEL_CONTRACT]"
A1_KERNEL_CONTRACT_CLOSE = "[/A1_KERNEL_CONTRACT]"

# Upstream builds the whole system prompt in _generate_system_prompt() and it is
# a software blurb (today: one DESeq2 paragraph). It names no interpreter, no
# statistical ground rule and no capability boundary, so the model freely writes
# a log2CPM + t-test and calls the result DESeq2. The block below is the
# operator-agreed contract; it is inserted verbatim, only {rscript} is
# substituted. Do not reword it: every bullet there is a checked failure mode.
_KERNEL_CONTRACT_BODY = """\
runtime:
- R is installed at {rscript} (R 4.4.3). Run R with the #!R marker.
  Verified R packages: DESeq2, apeglm, clusterProfiler, org.Hs.eg.db, ggplot2.
  Python has no R bindings: never emulate an R package in Python.
- Skills are staged under ./skills/<skillId>/ in your working directory. When that
  directory is non-empty, read ./skills/<skillId>/SKILL.md first and follow it,
  then run its scripts exactly as SKILL.md's "执行" section specifies — normally
  `Rscript ./skills/<skillId>/scripts/<name>.R <args...>` with the documented
  arguments. Never rewrite the analysis inline: those scripts are reviewed.

bulk RNA-seq differential expression (non-negotiable):
- Use DESeq2 through the staged skill script. Hand-written log2CPM + t-test (or
  limma-style) code is a different statistical model, does not shrink LFCs, and
  will not reproduce the published numbers.
- The design formula MUST include the pairing/donor covariate when the metadata
  has one, e.g. ~ cell + condition, never ~ condition alone.
- Resolve the coefficient by NAME (e.g. "conditiontrt_vs_untrt"). Never index
  resultsNames(dds)[2]: in a paired design that position is a covariate contrast,
  so the "treatment effect" silently becomes a donor/sex contrast.
- Pin alpha explicitly. DESeq2 results() defaults to alpha = 0.10 and the
  independent-filtering optimum moves with it.
- Call significance on the apeglm-shrunk LFC and keep the MLE LFC only as a
  cross-check column. Do not gate on |shrunk LFC| >= 1: true positives shrink
  below it (SGK1 reaches padj ~9.5e-05 with shrunk LFC ~0.52).
- Write de_calls.csv as the authoritative table.

capability boundary:
- This session runs without a sandbox, so the network is reachable: KEGG
  (rest.kegg.jp) works and enrichment.R fetches it. GO runs locally through
  org.Hs.eg.db + clusterProfiler. If a fetch fails, print
  KEGG_status=NOT_AVAILABLE and write no KEGG files — never invent enrichment
  rows, and never report a status you did not observe.
- No GPU. The data lake holds only this conversation's uploaded inputs. Never
  claim a tool ran unless the observation shows it.
"""


def _kernel_contract_block(rscript: str) -> str:
    """The contract block with the resolved R interpreter substituted in."""
    body = _KERNEL_CONTRACT_BODY.replace("{rscript}", rscript)
    return A1_KERNEL_CONTRACT_OPEN + "\n" + body + A1_KERNEL_CONTRACT_CLOSE


A1_PROJECT_CONTEXT_OPEN = "[PROJECT_SETTINGS]"
A1_PROJECT_CONTEXT_CLOSE = "[/PROJECT_SETTINGS]"


def _project_context_block(text: str) -> str:
    """The project-settings block, with the closing marker neutralised.

    The block body is workspace-owner text; a literal ``[/PROJECT_SETTINGS]``
    inside it could otherwise close the fence early and promote the rest of the
    text to top-level instructions.
    """
    body = text.replace(A1_PROJECT_CONTEXT_CLOSE, "").strip("\n")
    return A1_PROJECT_CONTEXT_OPEN + "\n" + body + "\n" + A1_PROJECT_CONTEXT_CLOSE


def _apply_project_context(agent: Any, text: str) -> dict[str, Any]:
    """Append the project-settings block to the agent's system prompt.

    Same slot as ``_apply_kernel_contract``: called after
    ``_register_turn_inputs`` and before the graph streams, because
    ``A1.__init__`` -> ``_generate_system_prompt()`` is the only other writer of
    ``system_prompt``. Runs *after* the contract so the scientific ground rules
    stay the last word on method; the project block speaks about the workspace
    (what the cohort is, how the lab wants answers), not about statistics.

    Idempotent and fail-open: project settings are configuration, never turn
    control, so a missing prompt must not fail an analysis.
    """
    state: dict[str, Any] = {"appended": False, "chars": 0}
    if not text or not text.strip():
        return state
    try:
        prompt = getattr(agent, "system_prompt", None)
        if not isinstance(prompt, str):
            state["error"] = "system_prompt_unavailable"
            return state
        if A1_PROJECT_CONTEXT_OPEN in prompt:
            return state
        block = _project_context_block(text)
        agent.system_prompt = prompt.rstrip() + "\n\n" + block
        state["appended"] = True
        state["chars"] = len(block)
    except Exception as error:  # noqa: BLE001 - project context must not fail a turn
        state["error"] = f"project_context_apply_failed:{type(error).__name__}"
    return state


def _apply_kernel_contract(agent: Any, rscript: str | None = None) -> dict[str, Any]:
    """Append the A1 scientific contract to the agent's system prompt.

    Called after _register_turn_inputs() and before the graph streams: run_turn()
    drives agent.app.stream() directly (it never calls upstream go()/go_stream()),
    so A1.__init__ -> _generate_system_prompt() is the only writer of
    system_prompt for the turn and this append is the last prompt mutation the
    model reads.

    Idempotent and fail-open: a missing or already-contracted prompt never raises,
    because the contract is guidance, not turn control (same style as
    _register_turn_inputs / _apply_mcp_to_agent).
    """
    state: dict[str, Any] = {"appended": False, "chars": 0}
    try:
        prompt = getattr(agent, "system_prompt", None)
        if not isinstance(prompt, str):
            state["error"] = "system_prompt_unavailable"
            return state
        if A1_KERNEL_CONTRACT_OPEN in prompt:
            return state
        block = _kernel_contract_block(rscript if rscript is not None else _resolve_rscript())
        agent.system_prompt = prompt.rstrip() + "\n\n" + block
        state["appended"] = True
        state["chars"] = len(block)
    except Exception as error:  # noqa: BLE001 - the contract must not fail a turn
        state["error"] = f"{type(error).__name__}: {error}"
    return state


def _runtime_for(func: Any) -> str:
    name = getattr(func, "__name__", "")
    if name == "run_r_code":
        return "r"
    if name == "run_bash_script":
        return "bash"
    return "python"


def _outcome_text(outcome: Any) -> str:
    if isinstance(outcome, str):
        return outcome
    if not isinstance(outcome, Mapping):
        return f"[exec] invalid executor outcome: {type(outcome).__name__}"
    if outcome.get("status") == "completed" and isinstance(outcome.get("text"), str):
        return outcome["text"]
    stdout = outcome.get("stdout")
    stderr = outcome.get("stderr")
    if outcome.get("ok"):
        parts = []
        if isinstance(stdout, str) and stdout:
            parts.append(stdout)
        if isinstance(stderr, str) and stderr:
            parts.append("[stderr]\n" + stderr)
        return "\n".join(parts)
    failure = stderr if isinstance(stderr, str) and stderr else outcome.get("errorCode")
    return f"[exec] {failure or 'execution failed'}"


def _think_text(raw: str) -> str:
    match = _THINK.search(raw)
    return match.group(1).strip() if match else ""


def _solution_text(raw: str) -> str:
    """Answer text of the last real ``<solution>`` block.

    ``divergent-ux`` (2026-11-10, A5-b Q5): upstream greps the FIRST
    ``<solution>...</solution>`` (``a1.py`` 1433/2777/2910), so a response that
    mentions the literal tag in prose before the real answer leaks that prose
    into the displayed/returned answer. The display layer takes the LAST
    ``<solution>`` start that has a closing tag, ignoring mentions before the
    last ``</think>``. The upstream protocol, graph and termination rules are
    untouched; only the extracted answer string differs.
    """
    think_end = 0
    for match in re.finditer(r"</think>", raw, re.IGNORECASE):
        think_end = match.end()
    starts = [match for match in re.finditer(r"<solution>", raw, re.IGNORECASE) if match.start() >= think_end]
    if not starts:
        starts = list(re.finditer(r"<solution>", raw, re.IGNORECASE))
    for start in reversed(starts):
        closing = re.search(r"</solution>", raw[start.end():], re.IGNORECASE)
        if closing is not None:
            return raw[start.end(): start.end() + closing.start()].strip()
    return ""


def _export_conversation(
    agent: Any,
    export_dir: str,
    *,
    include_images: bool = True,
) -> dict[str, Any]:
    """Call upstream ``A1.save_conversation_history`` once (best effort).

    The upstream method only writes a PDF and swallows conversion errors by
    printing a warning, so success is decided by the file existing afterwards.
    Any exception is recorded instead of failing the turn.
    """
    stamp = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime())
    base = os.path.join(export_dir, f"a1-{stamp}-{uuid.uuid4().hex[:8]}")
    pdf_path = base + ".pdf"
    try:
        os.makedirs(export_dir, exist_ok=True)
        with contextlib.redirect_stdout(io.StringIO()):
            agent.save_conversation_history(base, include_images=include_images, save_pdf=True)
    except Exception as error:  # noqa: BLE001 - export must never fail a turn
        return {"path": pdf_path, "ok": False, "error": f"{type(error).__name__}: {error}"}
    if os.path.isfile(pdf_path):
        return {"path": pdf_path, "ok": True, "bytes": os.path.getsize(pdf_path)}
    # Upstream's PDF converter (weasyprint/markdown2pdf/pandoc) is absent, or the
    # SIGALRM guard refused to run outside the main thread; it only warned.
    return {"path": pdf_path, "ok": False, "error": "pdf_not_written"}


def run_turn(
    query: str,
    responses: Sequence[str] = (),
    *,
    llm: Any | None = None,
    executor: SandboxExecutor,
    upstream_root: str | Path | None = None,
    work_dir: str | Path | None = None,
    enabled: bool | None = None,
    timeout_seconds: int = 600,
    max_rounds: int = 50,
    history: Sequence[Mapping[str, Any]] | None = None,
    on_event: Callable[[dict[str, Any]], None] | None = None,
    cancel_event: threading.Event | None = None,
    options: KernelAgentOptions | None = None,
    input_files: Sequence[str] | None = None,
    project_context: str = "",
) -> KernelTurnResult:
    """Run one real upstream A1 turn with a scripted model.

    ``options`` is forwarded to the upstream ``A1`` constructor and to
    ``A1.configure()``; nothing is re-implemented here. ``input_files`` are the
    current turn's already-staged data-lake file names; they are registered with
    upstream ``A1.add_data`` (A5-b) and the caller prunes everything else.

    Raises KernelDisabledError unless the feature flag is explicitly on
    (enabled=True or BIOMNI_A1_KERNEL set to an enabled value).
    """
    if enabled is None:
        enabled = upstream_kernel_enabled()
    if not enabled:
        raise KernelDisabledError(
            f"upstream A1 kernel is disabled; set {FLAG_ENV}=upstream to select the production kernel transport"
        )
    options = options or KernelAgentOptions()
    if cancel_event is not None and cancel_event.is_set():
        raise KernelCancelledError("cancelled")

    a1_module = _load_upstream_module(upstream_root)
    if llm is None:
        llm = ScriptedChatModel(responses, cancel_event=cancel_event)
    events: list[dict[str, Any]] = []
    executions: list[ExecutionRecord] = []
    current_round = [-1]
    answer = [""]
    consecutive_parse_errors = 0
    stop_turn = False

    def check_cancel() -> None:
        if cancel_event is not None and cancel_event.is_set():
            raise KernelCancelledError("cancelled")

    def emit(event: dict[str, Any]) -> None:
        events.append(event)
        if on_event is not None:
            on_event(event)

    temp_dir: tempfile.TemporaryDirectory[str] | None = None
    if work_dir is None:
        temp_dir = tempfile.TemporaryDirectory(prefix="biomni-a1-kernel-")
        work = temp_dir.name
    else:
        work = str(work_dir)
        Path(work).mkdir(parents=True, exist_ok=True)

    original_stdout = sys.stdout
    sys.stdout = io.StringIO()
    final_state: Any = None
    conversation_export: dict[str, Any] | None = None
    mcp_state: dict[str, Any] | None = None
    extensions_state: dict[str, Any] | None = None
    turn_inputs_state: dict[str, Any] | None = None
    project_settings_state: dict[str, Any] | None = None
    model_guard = contextlib.ExitStack()
    try:
        agent = _build_agent(a1_module, llm, work, timeout_seconds, options)
        # Operator-only extensions (add_data/add_software/add_tool). The document
        # is revalidated per turn; a rejected document only disables extensions.
        # No value from the turn request reaches this call.
        extensions_state = _apply_extensions_to_agent(agent, kernel_extensions.load_plan())
        # A5-b: this turn's staged data-lake files, registered with upstream
        # add_data. The work dir was prepared/pruned by the caller.
        turn_inputs_state = _register_turn_inputs(agent, work, input_files)
        # Last prompt mutation of the turn: the contract names the R path, the
        # staged skill scripts and the DESeq2/GO rules the model must follow.
        _apply_kernel_contract(agent)
        # 项目设置（Settings → Projects 三块）随建任务时的快照进来，追加在
        # 契约之后：它描述工作区（队列、物种、回答偏好），不改统计方法。
        project_settings_state = _apply_project_context(agent, project_context)
        # Operator-only MCP stdio servers (WP7-c). Validation happens before any
        # process can be spawned; a rejected document only disables MCP here.
        mcp_state = _apply_mcp_to_agent(agent, mcp_config.load_plan())

        def sandbox_run_with_timeout(func: Any, args: Any = None, kwargs: Any = None, timeout: int = 600) -> str:
            nonlocal consecutive_parse_errors
            check_cancel()
            runtime = _runtime_for(func)
            code = ""
            if args:
                code = args[0] if isinstance(args[0], str) else str(args[0])
            if kwargs:
                code = code or str(kwargs)
            round_index = current_round[0]
            emit(
                {
                    "type": "execute",
                    "round": round_index,
                    "code": code,
                    "runtime": runtime,
                    "handler": getattr(func, "__name__", "unknown"),
                }
            )
            started = time.monotonic()
            # Only actual delegation proves that the upstream execute handler
            # accepted the response; a next_step hint alone is insufficient.
            consecutive_parse_errors = 0
            try:
                outcome = executor.execute(code, runtime, int(timeout or timeout_seconds))
            except KernelCancelledError:
                raise
            except Exception as error:
                outcome = {
                    "ok": False,
                    "runtime": runtime,
                    "stdout": "",
                    "stderr": f"{type(error).__name__}: {error}",
                    "exitCode": None,
                    "timedOut": False,
                    "errorCode": "a1_executor_failed",
                }
            elapsed_ms = int((time.monotonic() - started) * 1000)
            if isinstance(outcome, Mapping):
                completed = outcome.get("status") == "completed" and isinstance(outcome.get("text"), str)
                ok = bool(outcome.get("ok")) or completed
                exit_code = outcome.get("exitCode") if isinstance(outcome.get("exitCode"), int) else None
                timed_out = bool(outcome.get("timedOut"))
                stdout = outcome.get("stdout") if isinstance(outcome.get("stdout"), str) else ""
                stderr = outcome.get("stderr") if isinstance(outcome.get("stderr"), str) else ""
                if completed:
                    stdout = outcome["text"]
            else:
                ok, exit_code, timed_out, stdout, stderr = True, 0, False, str(outcome), ""
            executions.append(
                ExecutionRecord(
                    round=round_index,
                    runtime=runtime,
                    code=code,
                    ok=ok,
                    exit_code=exit_code,
                    timed_out=timed_out,
                    stdout_chars=len(stdout),
                    stderr_chars=len(stderr),
                    elapsed_ms=elapsed_ms,
                )
            )
            check_cancel()
            return _outcome_text(outcome)

        original_run_with_timeout = a1_module.run_with_timeout
        a1_module.run_with_timeout = sandbox_run_with_timeout
        try:
            agent.critic_count = 0
            agent.user_task = query
            agent.log = []
            history_messages: list[Any] = []
            for item in history or []:
                if not isinstance(item, Mapping):
                    raise ValueError("a1_history_invalid")
                role = item.get("role")
                content = item.get("content")
                if role not in ("user", "assistant") or not isinstance(content, str):
                    raise ValueError("a1_history_invalid")
                if role == "assistant":
                    if _is_protocol_error_notice(content):
                        content = _PRIOR_PROTOCOL_FAILURE
                    history_messages.append(a1_module.AIMessage(content=content))
                else:
                    history_messages.append(a1_module.HumanMessage(content=content))
            inputs = {
                "messages": [*history_messages, a1_module.HumanMessage(content=query)],
                "next_step": None,
            }
            config = {"recursion_limit": 500, "configurable": {"thread_id": 42}}
            # The first streamed state echoes the seeded history plus the query;
            # only messages appended by the graph after that are events.
            seen = len(history_messages) + 1
            model_guard.enter_context(_guard_protocol_notice_echoes(llm, a1_module.AIMessage))
            for state in agent.app.stream(inputs, stream_mode="values", config=config):
                final_state = state
                check_cancel()
                messages = state.get("messages", [])
                new_messages = messages[seen:]
                seen = len(messages)
                for message in new_messages:
                    if getattr(message, "type", "") != "ai":
                        continue
                    content = getattr(message, "content", "")
                    if not isinstance(content, str):
                        content = str(content)
                    if content.startswith("<observation>") and content.endswith("</observation>"):
                        inner = content[len("<observation>"):-len("</observation>")]
                        emit(
                            {"type": "observation", "round": current_round[0], "text": inner, "raw": content}
                        )
                        continue

                    current_round[0] += 1
                    if current_round[0] >= max_rounds:
                        raise RuntimeError(f"a1_kernel_max_rounds:{max_rounds}")

                    think = _think_text(content)
                    if think:
                        emit({"type": "think", "round": current_round[0], "text": think})

                    next_step = state.get("next_step")
                    if next_step == "end":
                        solution = _solution_text(content)
                        if _is_protocol_error_notice(solution):
                            emit({"type": "parse_error", "round": current_round[0], "text": "no_tags"})
                            answer[0] = _PROTOCOL_ECHO_FAILURE
                        elif not solution:
                            # Upstream ends the graph after two malformed
                            # responses with a plain termination AIMessage.
                            emit(
                                {
                                    "type": "parse_error",
                                    "round": current_round[0],
                                    "text": "repeated_parse_errors",
                                    "raw": content,
                                }
                            )
                            answer[0] = content.strip()
                        else:
                            consecutive_parse_errors = 0
                            emit(
                                {"type": "solution", "round": current_round[0], "text": solution, "raw": content}
                            )
                            answer[0] = solution
                    elif next_step == "execute":
                        # The execute event is emitted by the callback with the
                        # exact code the upstream handler passed to it.
                        pass
                    else:
                        # Upstream sets next_step="generate" both for a
                        # think-only turn and for a malformed response that
                        # receives its correction prompt.
                        if not think:
                            consecutive_parse_errors += 1
                            emit(
                                {
                                    "type": "parse_error",
                                    "round": current_round[0],
                                    "text": "no_tags",
                                    "raw": content,
                                }
                            )
                            # Bound consecutive malformed responses, not errors
                            # accumulated across successful protocol actions.
                            # Think-only responses do not reset this streak. The
                            # existing round cap and deadline still bound the turn.
                            if consecutive_parse_errors >= 3:
                                answer[0] = _PROTOCOL_STOP_NOTICE
                                stop_turn = True
                                break
                if stop_turn:
                    break
        finally:
            a1_module.run_with_timeout = original_run_with_timeout
        # Conversation export is the upstream A1.save_conversation_history() call
        # point. It runs only for a completed turn (not after cancel/timeout,
        # which raise out of the block above) and can never fail the turn.
        if options.conversation_export_dir:
            agent._conversation_state = final_state
            conversation_export = _export_conversation(agent, options.conversation_export_dir)
    finally:
        try:
            model_guard.close()
        finally:
            sys.stdout = original_stdout
            if temp_dir is not None:
                temp_dir.cleanup()

    graph_nodes_raw = agent.app.get_graph().nodes
    graph_nodes = list(graph_nodes_raw.keys()) if hasattr(graph_nodes_raw, "keys") else list(graph_nodes_raw)

    return KernelTurnResult(
        answer=answer[0],
        events=events,
        executions=[
            {
                "round": record.round,
                "runtime": record.runtime,
                "code": record.code,
                "ok": record.ok,
                "exitCode": record.exit_code,
                "timedOut": record.timed_out,
                "stdoutChars": record.stdout_chars,
                "stderrChars": record.stderr_chars,
                "elapsedMs": record.elapsed_ms,
            }
            for record in executions
        ],
        rounds=current_round[0] + 1,
        graph_nodes=graph_nodes,
        upstream_module=str(Path(a1_module.__file__).resolve()),
        system_prompt_chars=len(getattr(agent, "system_prompt", "")),
        llm_trace=list(getattr(llm, "calls", [])),
        agent_options=options.to_dict(),
        conversation_export=conversation_export,
        mcp=mcp_state,
        extensions=extensions_state,
        turn_inputs=turn_inputs_state,
        project_settings=project_settings_state,
    )


def _read_responses(args: argparse.Namespace) -> list[str]:
    if args.responses_file:
        raw = sys.stdin.read() if args.responses_file == "-" else Path(args.responses_file).read_text(encoding="utf-8")
    elif args.responses:
        raw = args.responses
    else:
        raise SystemExit("--responses or --responses-file is required")
    payload = json.loads(raw)
    if isinstance(payload, dict):
        payload = payload.get("responses")
    if not isinstance(payload, list) or not all(isinstance(item, str) for item in payload):
        raise SystemExit("responses must be a JSON array of strings")
    return payload


def _executor_from_args(args: argparse.Namespace, *, timeout_seconds: int) -> SandboxExecutor:
    if args.executor == "http":
        if not args.http_url or not args.http_token:
            raise SystemExit("--http-url and --http-token are required for --executor http")
        return HttpChatSandboxExecutor(
            args.http_url,
            args.http_token,
            args.session_id,
            timeout_seconds=timeout_seconds,
        )
    return SubprocessPythonExecutor()


def main(argv: Sequence[str] | None = None) -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass
    parser = argparse.ArgumentParser(description="Run one upstream Biomni A1 turn with a scripted model (flag-gated production kernel).")
    parser.add_argument("--query", required=True)
    parser.add_argument("--responses", help="JSON array of scripted assistant responses")
    parser.add_argument("--responses-file", help="Path to a JSON array (use - for stdin)")
    parser.add_argument("--upstream-root", default=None, help="Directory containing biomni/agent/a1.py (default: repo upstream/biomni)")
    parser.add_argument("--executor", choices=("subprocess", "http"), default="subprocess")
    parser.add_argument("--http-url")
    parser.add_argument("--http-token")
    parser.add_argument("--session-id", default="kernel-demo")
    parser.add_argument("--timeout-seconds", type=int)
    parser.add_argument("--max-rounds", type=int, default=50)
    parser.add_argument("--use-tool-retriever", action="store_true", default=None, help="A1(use_tool_retriever=True)")
    parser.add_argument("--commercial-mode", action="store_true", default=None, help="A1(commercial_mode=True): licensed datasets + know-how filter")
    parser.add_argument("--self-critic", action="store_true", default=None, help="A1.configure(self_critic=True)")
    parser.add_argument("--test-time-scale-round", type=int, default=None, help="A1.configure(test_time_scale_round=N)")
    parser.add_argument("--export-conversation-dir", default=None, help="call save_conversation_history() into this directory")
    parser.add_argument("--enable-upstream-kernel", action="store_true", help=f"same as {FLAG_ENV}=upstream")
    args = parser.parse_args(argv)

    enabled = args.enable_upstream_kernel or upstream_kernel_enabled()
    if not enabled:
        print(
            json.dumps(
                {
                    "error": "a1_upstream_kernel_disabled",
                    "hint": f"set {FLAG_ENV}=upstream or pass --enable-upstream-kernel",
                }
            ),
            file=sys.stderr,
        )
        return 2

    try:
        upstream_root = args.upstream_root or os.environ.get("BIOMNI_A1_KERNEL_UPSTREAM_ROOT")
        defaults = UpstreamConfigDefaults.load(upstream_root)
        timeout_override = os.environ.get("BIOMNI_A1_KERNEL_TIMEOUT_SECONDS") or os.environ.get("BIOMNI_TIMEOUT_SECONDS")
        try:
            timeout_seconds = args.timeout_seconds
            if timeout_seconds is None:
                timeout_seconds = int(timeout_override) if timeout_override else defaults.timeout_seconds
        except ValueError:
            raise ValueError("a1_kernel_timeout_invalid") from None
        if not 1 <= timeout_seconds <= 3600:
            raise ValueError("a1_kernel_timeout_invalid")
        env_options = KernelAgentOptions.from_env(upstream_defaults=defaults)
        options = KernelAgentOptions(
            use_tool_retriever=True if args.use_tool_retriever else env_options.use_tool_retriever,
            commercial_mode=True if args.commercial_mode else env_options.commercial_mode,
            self_critic=True if args.self_critic else env_options.self_critic,
            test_time_scale_round=(
                args.test_time_scale_round
                if args.test_time_scale_round is not None
                else env_options.test_time_scale_round
            ),
            conversation_export_dir=args.export_conversation_dir or env_options.conversation_export_dir,
        )
        result = run_turn(
            args.query,
            _read_responses(args),
            executor=_executor_from_args(args, timeout_seconds=timeout_seconds),
            upstream_root=upstream_root,
            enabled=True,
            timeout_seconds=timeout_seconds,
            max_rounds=args.max_rounds,
            options=options,
        )
    except KernelUnavailableError as error:
        print(json.dumps({"error": "a1_upstream_kernel_unavailable", "detail": str(error)}), file=sys.stderr)
        return 3
    except ScriptExhaustedError as error:
        print(json.dumps({"error": "a1_script_exhausted", "detail": str(error)}), file=sys.stderr)
        return 4
    except ValueError as error:
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        return 2

    print(json.dumps(result.to_dict(), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
