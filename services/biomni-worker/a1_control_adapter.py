"""A1 control-side adapter that delegates every generated code block.

The agent process owns the model client and its loopback broker token. This
module never reads a provider key. Generated Python, R and Bash callbacks are
recognized by exact function identity and sent to a credential-free isolated
session; the original upstream execution functions are never invoked.
"""
from __future__ import annotations

from dataclasses import dataclass
import contextlib
import json
import os
from pathlib import Path
import re
import stat
import threading
from typing import Any, Callable
from urllib.parse import urlsplit

from a1_languages import LANGUAGES


_LANGUAGES = {"run_python_repl": "python", "run_r_code": "r", "run_bash_script": "bash"}
_MODEL = re.compile(r"deepseek-[a-z0-9][a-z0-9._-]{0,63}\Z")
_TOKEN = re.compile(r"[!-~]{32,512}\Z")
_SCOPED_PATH = re.compile(r"/v1/approved-runs/([A-Za-z0-9][A-Za-z0-9_-]{0,127})/revisions/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\Z")


class A1ControlError(Exception):
    """Stable control-plane error with no code, prompt, URL or credential text."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class BrokerClientConfig:
    base_url: str
    token: str
    model: str


@dataclass
class IsolatedExecution:
    max_calls: int
    _dispatch: Callable[[str, Any, int], str]
    _lock: threading.Lock
    _calls: int = 0

    @property
    def calls_used(self) -> int:
        with self._lock:
            return self._calls


def install_isolated_execution(a1_module: Any, session: Any, max_calls: int) -> IsolatedExecution:
    """Patch the locked A1 execution choke point and its direct aliases.

    Exact identities for the three imported upstream callbacks are captured
    before patching. Function name, repr, or a caller-provided wrapper cannot
    authorize code execution. The isolated session independently enforces its
    own execution-call budget and process-tree lifecycle.
    """
    # Executor semantic ceiling (Biomni recursion_limit); the frozen path's
    # approved budget never exceeds 100, so this is only headroom for biomni.
    if isinstance(max_calls, bool) or not isinstance(max_calls, int) or not 1 <= max_calls <= 500:
        raise A1ControlError("a1_execution_budget_invalid")
    if getattr(a1_module, "_biogenius_isolated_execution", None) is not None:
        raise A1ControlError("a1_execution_adapter_already_installed")
    if not callable(getattr(session, "execute", None)):
        raise A1ControlError("a1_isolated_session_unavailable")
    original_runner = getattr(a1_module, "run_with_timeout", None)
    if not callable(original_runner):
        raise A1ControlError("a1_execution_adapter_unavailable")
    functions: dict[int, str] = {}
    names: dict[str, Callable[..., Any]] = {}
    for name, language in _LANGUAGES.items():
        function = getattr(a1_module, name, None)
        if not callable(function) or id(function) in functions:
            raise A1ControlError("a1_execution_adapter_unavailable")
        functions[id(function)] = language
        names[name] = function
    lock = threading.Lock()
    state = IsolatedExecution(max_calls, lambda *_: "", lock)

    def execute(language: str, code: Any, timeout: Any) -> str:
        if (language not in LANGUAGES or not isinstance(code, str)
                or len(code.encode("utf-8")) > 512_000 or isinstance(timeout, bool)
                or not isinstance(timeout, int) or not 1 <= timeout <= 3600):
            raise A1ControlError("a1_execution_request_invalid")
        with lock:
            if state._calls >= max_calls:
                raise A1ControlError("a1_execution_budget_exhausted")
            state._calls += 1
        try:
            result = session.execute(language, code, timeout)
        except Exception as error:
            code_value = getattr(error, "code", None)
            if isinstance(code_value, str) and re.fullmatch(r"[a-z0-9_]{1,80}", code_value):
                raise A1ControlError(code_value) from None
            raise A1ControlError("a1_isolated_execution_failed") from None
        if (not isinstance(result, dict) or result.get("status") != "completed"
                or not isinstance(result.get("text"), str)):
            raise A1ControlError("a1_isolated_result_invalid")
        return result["text"]

    def run_with_timeout(func: Any, args: Any = None, kwargs: Any = None, timeout: Any = 600) -> str:
        language = functions.get(id(func))
        if language is not None and func is not names[_NAME_BY_LANGUAGE[language]]:
            language = None
        if language is None:
            language = adapter_functions.get(id(func))
            if language is not None and func is not direct_wrappers[_NAME_BY_LANGUAGE[language]]:
                language = None
        if language is None:
            raise A1ControlError("a1_execution_callback_rejected")
        if (kwargs is not None and (type(kwargs) is not dict or kwargs)
                or type(args) not in (tuple, list) or len(args) != 1):
            raise A1ControlError("a1_execution_arguments_rejected")
        return execute(language, args[0], timeout)

    adapter_functions: dict[int, str] = {}
    direct_wrappers: dict[str, Callable[..., Any]] = {}
    for name, language in _LANGUAGES.items():
        def make_direct(callback_name: str, callback_language: str) -> Callable[[Any], str]:
            def direct(code: Any) -> str:
                return execute(callback_language, code, 600)
            direct.__name__ = callback_name
            direct.__doc__ = getattr(names[callback_name], "__doc__", None)
            return direct
        direct = make_direct(name, language)
        direct_wrappers[name] = direct
        adapter_functions[id(direct)] = language

    # State is published only after every original callback and signature has
    # been checked. Store identity metadata for audit/tests, never call originals.
    state._dispatch = execute
    state.language_by_original = dict(functions)
    state.original_runner = original_runner
    state.direct_wrappers = dict(direct_wrappers)
    a1_module.run_with_timeout = run_with_timeout
    for name, direct in direct_wrappers.items():
        setattr(a1_module, name, direct)
    a1_module._biogenius_isolated_execution = state
    return state


_NAME_BY_LANGUAGE = {language: name for name, language in _LANGUAGES.items()}


def configure_agent_execution(agent: Any, session: Any, max_calls: int, *, protocol: str = 'legacy') -> IsolatedExecution:
    if protocol=='guardian-v2':
        from a1_guardian_execution_session import GuardianExecutionSession
        if type(session) is not GuardianExecutionSession:
            raise A1ControlError('guardian_execution_session_required')
    elif protocol!='legacy':
        raise A1ControlError('a1_execution_protocol_invalid')
    """Fail closed on parent-executable custom functions and disable injection."""
    custom = getattr(agent, "_custom_functions", {})
    custom_tools = getattr(agent, "_custom_tools", {})
    if not isinstance(custom, dict) or custom or not isinstance(custom_tools, dict) or custom_tools:
        raise A1ControlError("a1_parent_custom_functions_forbidden")
    try:
        import builtins
        global_custom = getattr(builtins, "_biomni_custom_functions", {})
    except ImportError:
        global_custom = {}
    if not isinstance(global_custom, dict) or global_custom:
        raise A1ControlError("a1_parent_custom_functions_forbidden")
    if not callable(getattr(agent, "_inject_custom_functions_to_repl", None)):
        raise A1ControlError("a1_agent_configuration_invalid")
    state = install_isolated_execution(_find_a1_module(agent), session, max_calls)
    agent._inject_custom_functions_to_repl = lambda: None
    return state


def _find_a1_module(agent: Any) -> Any:
    """Resolve the already loaded module owning the instance class."""
    import sys
    module = sys.modules.get(type(agent).__module__)
    if module is None or getattr(module, "A1", None) is not type(agent):
        raise A1ControlError("a1_execution_adapter_unavailable")
    return module


def load_broker_client_config(path: Path) -> BrokerClientConfig:
    """Read a separately issued loopback broker token from a private file."""
    if os.name != "posix" or not hasattr(os, "geteuid"):
        raise A1ControlError("a1_broker_client_config_unavailable")
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0))
        try:
            info = os.fstat(fd)
            if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                    or stat.S_IMODE(info.st_mode) != 0o600 or info.st_nlink != 1 or info.st_size > 8192):
                raise A1ControlError("a1_broker_client_config_unavailable")
            chunks = []
            while True:
                chunk = os.read(fd, 4096)
                if not chunk: break
                chunks.append(chunk)
                if sum(map(len, chunks)) > 8192:
                    raise A1ControlError("a1_broker_client_config_unavailable")
        finally:
            os.close(fd)
        raw = json.loads(b"".join(chunks).decode("utf-8"))
        if not isinstance(raw, dict) or set(raw) != {"baseUrl", "token", "model"}:
            raise ValueError
        base_url, token, model = raw["baseUrl"], raw["token"], raw["model"]
        parsed = urlsplit(base_url) if isinstance(base_url, str) else None
        if (parsed is None or parsed.scheme != "http" or parsed.hostname not in {"127.0.0.1", "::1"}
                or parsed.port is None or parsed.username is not None or parsed.password is not None
                or (parsed.path.rstrip("/") != "/v1" and not _SCOPED_PATH.fullmatch(parsed.path))
                or parsed.query or parsed.fragment):
            raise ValueError
        if not isinstance(token, str) or not _TOKEN.fullmatch(token):
            raise ValueError
        if not isinstance(model, str) or not _MODEL.fullmatch(model):
            raise ValueError
        return BrokerClientConfig(base_url.rstrip("/"), token, model)
    except A1ControlError:
        raise
    except Exception:
        raise A1ControlError("a1_broker_client_config_unavailable") from None


def _close_broker_clients(clients: dict[str, Any]) -> None:
    """Attempt both closes, without leaking transport exception details."""
    import asyncio
    failed = False
    for name, client in reversed(list(clients.items())):
        try:
            if name == "http_async_client":
                asyncio.run(client.aclose())
            else:
                client.close()
        except Exception:
            failed = True
    if failed:
        raise A1ControlError("a1_broker_client_cleanup_failed")


@contextlib.contextmanager
def create_broker_llm(config_path: Path, factory: Callable[..., Any] | None = None, *, journal=None) -> Any:
    """Own the lazy broker LLM and its transports for a synchronous controller."""
    config = load_broker_client_config(config_path)
    scope = _SCOPED_PATH.fullmatch(urlsplit(config.base_url).path)
    if scope and (journal is None or scope.group(1) != journal.run_id
                  or scope.group(2) != journal.revision
                  or journal.endpoint != config.base_url + "/chat/completions"):
        raise A1ControlError("a1_broker_scope_invalid")
    if factory is None:
        if journal is None:
            raise A1ControlError("a1_broker_request_journal_unavailable")
        try:
            from langchain_openai import ChatOpenAI
        except ImportError:
            raise A1ControlError("a1_broker_llm_dependency_unavailable") from None
        factory = ChatOpenAI
    clients = {}
    try:
        if journal is not None:
            import httpx
            # Publish ownership after each construction so a later failure
            # cannot discard an already created transport.
            clients["http_client"] = httpx.HTTPTransport(retries=0)
            clients["http_client"] = httpx.Client(trust_env=False, follow_redirects=False, timeout=100.0,
                transport=clients["http_client"], event_hooks={"request": [journal.bind]})
            clients["http_async_client"] = httpx.AsyncHTTPTransport(retries=0)
            clients["http_async_client"] = httpx.AsyncClient(trust_env=False, follow_redirects=False, timeout=100.0,
                transport=clients["http_async_client"], event_hooks={"request": [journal.bind_async]})
        llm = factory(model=config.model, base_url=config.base_url, api_key=config.token,
                       max_tokens=_max_output_tokens(), streaming=False, temperature=0.7,
                       # Ambiguous sends must be reconciled by the durable
                       # broker protocol, never silently retried by the SDK.
                       max_retries=0, **clients)
    except BaseException as error:
        try:
            _close_broker_clients(clients)
        except A1ControlError:
            pass
        if isinstance(error, Exception):
            raise A1ControlError("a1_broker_llm_initialization_failed") from None
        raise
    try:
        yield llm
    except BaseException:
        # In particular, never mask the sandbox's cleanup proof failure.
        try:
            _close_broker_clients(clients)
        except A1ControlError:
            pass
        raise
    else:
        _close_broker_clients(clients)

# Upstream Biomni generates with max_tokens=8192 (llm.py). We used 2048, which
# truncated long plans mid-sentence (observed as finishReason "length"). The
# broker caps a request at BrokerConfig.max_completion_tokens (default 4096), so
# the default here stays at that ceiling and a deployment may raise it only
# together with the broker/policy values.
def _max_output_tokens() -> int:
    raw = os.environ.get("A1_MAX_OUTPUT_TOKENS", "8192").strip()
    try:
        value = int(raw)
    except ValueError:
        return 8192
    return max(256, min(8192, value))