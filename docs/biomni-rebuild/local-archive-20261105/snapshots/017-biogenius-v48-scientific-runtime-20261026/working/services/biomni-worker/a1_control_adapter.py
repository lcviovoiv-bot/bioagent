"""A1 control-side adapter that delegates every generated code block.

The agent process owns the model client and its loopback broker token. This
module never reads a provider key. Generated Python, R and Bash callbacks are
recognized by exact function identity and sent to a credential-free isolated
session; the original upstream execution functions are never invoked.
"""
from __future__ import annotations

from dataclasses import dataclass, field
import json
import os
from pathlib import Path
import re
import stat
import threading
from typing import Any, Callable
from urllib.parse import urlsplit


_LANGUAGES = {"run_python_repl": "python", "run_r_code": "r", "run_bash_script": "bash"}
_MODEL = re.compile(r"deepseek-[a-z0-9][a-z0-9._-]{0,63}\Z")
_TOKEN = re.compile(r"[!-~]{32,512}\Z")


class A1ControlError(Exception):
    """Stable control-plane error with no code, prompt, URL or credential text."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class BrokerClientConfig:
    base_url: str
    token: str = field(repr=False)
    model: str
    run_id: str | None = None
    revision: str | None = None
    approved_input_hash: str | None = None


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
    if isinstance(max_calls, bool) or not isinstance(max_calls, int) or not 1 <= max_calls <= 128:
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
        if (language not in {"python", "r", "bash"} or not isinstance(code, str)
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


def configure_agent_execution(agent: Any, session: Any, max_calls: int) -> IsolatedExecution:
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
        def unique(pairs):
            value = {}
            for key, item in pairs:
                if key in value:
                    raise ValueError
                value[key] = item
            return value
        raw = json.loads(b"".join(chunks).decode("utf-8"), object_pairs_hook=unique)
        base_fields = {"baseUrl", "token", "model"}
        scoped_fields = {'runId', 'revision', 'approvedInputHash'}
        if not isinstance(raw, dict) or set(raw) not in (base_fields, base_fields | scoped_fields):
            raise ValueError
        base_url, token, model = raw["baseUrl"], raw["token"], raw["model"]
        parsed = urlsplit(base_url) if isinstance(base_url, str) else None
        if (parsed is None or parsed.scheme != "http" or parsed.hostname not in {"127.0.0.1", "::1"}
                or parsed.port is None or parsed.username is not None or parsed.password is not None
                or parsed.path.rstrip("/") != "/v1" or parsed.query or parsed.fragment):
            raise ValueError
        if not isinstance(token, str) or not _TOKEN.fullmatch(token):
            raise ValueError
        if not isinstance(model, str) or not _MODEL.fullmatch(model):
            raise ValueError
        if scoped_fields <= set(raw):
            if (any(not isinstance(raw[k], str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,127}', raw[k]) for k in ('runId', 'revision'))
                    or not isinstance(raw['approvedInputHash'], str) or not re.fullmatch(r'[0-9a-f]{64}', raw['approvedInputHash'])):
                raise ValueError
            return BrokerClientConfig(base_url.rstrip('/'), token, model, raw['runId'], raw['revision'], raw['approvedInputHash'])
        return BrokerClientConfig(base_url.rstrip("/"), token, model)
    except A1ControlError:
        raise
    except Exception:
        raise A1ControlError("a1_broker_client_config_unavailable") from None


def create_broker_llm(config_path: Path, factory: Callable[..., Any] | None = None,
                      *, expected_scope: tuple[str, str, str] | None = None) -> Any:
    """Create a lazy ChatOpenAI client that holds only the broker token."""
    config = load_broker_client_config(config_path)
    if config.run_id is not None:
        if expected_scope != (config.run_id, config.revision, config.approved_input_hash) or factory is not None:
            raise A1ControlError('a1_broker_run_scope_invalid')
        from scoped_model_client import ScopedModelClient, create_scoped_llm
        return create_scoped_llm(ScopedModelClient(config))
    if factory is None:
        try:
            from langchain_openai import ChatOpenAI
        except ImportError:
            raise A1ControlError("a1_broker_llm_dependency_unavailable") from None
        factory = ChatOpenAI
    try:
        return factory(model=config.model, base_url=config.base_url, api_key=config.token,
                       max_tokens=2048, streaming=False, temperature=0.7)
    except Exception:
        raise A1ControlError("a1_broker_llm_initialization_failed") from None
