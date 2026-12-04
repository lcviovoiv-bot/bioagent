"""One-shot A1 child process. stdout is private captured diagnostics plus one result marker."""
from __future__ import annotations

import importlib.util
import hashlib
import json
import os
import subprocess
import sys
import threading
from importlib.machinery import ModuleSpec
from pathlib import Path


def verify_source_lock(source_root: Path, lock_path: Path | None = None) -> None:
    """Recheck locked source in the child immediately before importing A1."""
    lock_path = lock_path or Path(__file__).resolve().parent / "SOURCE.lock.json"
    try:
        if any(
            item.is_symlink()
            or (item.is_file() and item.suffix.lower() in {".py", ".pyc", ".pyd", ".so", ".pth", ".zip", ".egg"})
            for item in source_root.iterdir()
        ):
            raise ValueError("unlocked_source_import")
        expected = json.loads(lock_path.read_text(encoding="utf-8"))["files"]
        actual = {
            item.relative_to(source_root).as_posix()
            for item in (source_root / "biomni").rglob("*")
            if item.is_file() and "__pycache__" not in item.parts and item.suffix != ".pyc"
        } | {"LICENSE", "pyproject.toml"}
        if actual != set(expected):
            raise ValueError("source_file_set_changed")
        for relative, digest in expected.items():
            item = source_root / relative
            if item.is_symlink() or any(parent.is_symlink() for parent in item.parents if parent != source_root.parent):
                raise ValueError("source_symlink")
            raw = item.read_bytes()
            if item.suffix in {".py", ".toml", ".md", ".txt", ".json", ".yaml", ".yml", ".csv", ".tsv"} or item.name == "LICENSE":
                raw = raw.replace(b"\r\n", b"\n")
            if hashlib.sha256(raw).hexdigest() != digest:
                raise ValueError("source_hash_changed")
    except (OSError, ValueError, KeyError, TypeError):
        raise RuntimeError("biomni_source_lock_mismatch") from None


class ToolCallBudgetExceeded(RuntimeError):
    """Raised by the execution hook when code-execution rounds exceed the budget.

    The tool count is observed by the hook, never reported by the caller or by
    the LLM. ``count`` is the real number of ``run_with_timeout`` invocations.
    """

    def __init__(self, count: int, max_calls: int):
        self.count = count
        self.max_calls = max_calls
        super().__init__(f"tool_call_budget_exceeded:{count}:{max_calls}")


class TokenBudgetExceeded(RuntimeError):
    """Raised by the LLM hook when cumulative token usage exceeds the budget.

    Token usage is observed by wrapping ``agent.llm.invoke`` and reading the
    usage metadata from each returned message; it is never trusted from the
    caller or the LLM's own text. ``tokens`` is the real accumulated total.
    """

    def __init__(self, tokens: int, max_tokens: int):
        self.tokens = tokens
        self.max_tokens = max_tokens
        super().__init__(f"token_budget_exceeded:{tokens}:{max_tokens}")


def _extract_tokens(result) -> int:
    """Read the total token count from one LLM result.

    ``langchain-core >= 0.2`` exposes ``AIMessage.usage_metadata`` as
    ``{"input_tokens", "output_tokens", "total_tokens"}``; older releases keep
    the OpenAI-style ``response_metadata["token_usage"]`` with
    ``prompt_tokens``/``completion_tokens``. Both are tolerated, and a result
    without any usage metadata contributes zero rather than failing the run.
    """
    usage = getattr(result, "usage_metadata", None)
    if isinstance(usage, dict):
        total = usage.get("total_tokens")
        if isinstance(total, int):
            return total
        input_tokens = usage.get("input_tokens", 0)
        output_tokens = usage.get("output_tokens", 0)
        if isinstance(input_tokens, int) and isinstance(output_tokens, int):
            return input_tokens + output_tokens
    response_metadata = getattr(result, "response_metadata", None)
    if isinstance(response_metadata, dict):
        token_usage = response_metadata.get("token_usage")
        if isinstance(token_usage, dict):
            total = token_usage.get("total_tokens")
            if isinstance(total, int):
                return total
            prompt_tokens = token_usage.get("prompt_tokens", 0)
            completion_tokens = token_usage.get("completion_tokens", 0)
            if isinstance(prompt_tokens, int) and isinstance(completion_tokens, int):
                return prompt_tokens + completion_tokens
    return 0


def install_tool_call_counter(a1_module, max_tool_calls: int) -> dict:
    """Wrap ``a1_module.run_with_timeout`` to count every real code-execution round.

    The locked ``biomni.agent.A1`` (``biomni/agent/a1.py``) funnels every
    ``<execute>`` block through ``run_with_timeout`` at exactly four call sites
    (R at a1.py:1492, CLI at 1505, Bash at 1509, Python at 1517). Because the
    ``execute`` node resolves ``run_with_timeout`` from the module namespace at
    call time, patching the module attribute before ``agent.go`` observes every
    real execution round without copying or modifying the upstream agent.

    Returns a mutable ``{"count": int}`` state shared with the wrapper.
    """
    state = {"count": 0}
    lock = threading.Lock()
    original = a1_module.run_with_timeout

    def counted_run_with_timeout(func, args=None, kwargs=None, timeout=600):
        with lock:
            state["count"] += 1
            count = state["count"]
        if count > max_tool_calls:
            raise ToolCallBudgetExceeded(count, max_tool_calls)
        return original(func, args=args, kwargs=kwargs, timeout=timeout)

    a1_module.run_with_timeout = counted_run_with_timeout
    return state


def install_token_counter(agent, max_tokens: int | None) -> dict:
    """Wrap ``agent.llm.invoke`` to accumulate LLM token usage across every call.

    A1 funnels its paid LLM rounds through ``self.llm.invoke`` (a1.py:1398,
    1599, 1710 and 1967). Patching the instance attribute shadows the class
    method, so every invocation — including those reached indirectly through
    ``with_structured_output`` or the tool retriever — is observed without
    copying or modifying the locked upstream agent.

    ``max_tokens`` may be ``None``: the counter then still records usage but
    never raises, preserving backward compatibility with callers that omit the
    budget field. Returns a mutable ``{"tokens": int}`` state.
    """
    state = {"tokens": 0}
    lock = threading.Lock()
    llm = agent.llm
    original_invoke = llm.invoke

    def counted_invoke(input, *args, **kwargs):
        result = original_invoke(input, *args, **kwargs)
        with lock:
            state["tokens"] += _extract_tokens(result)
            total = state["tokens"]
        if max_tokens is not None and total > max_tokens:
            raise TokenBudgetExceeded(total, max_tokens)
        return result

    # ``agent.llm`` is a Pydantic v2 model (ChatOpenAI): its ``__setattr__``
    # rejects non-field attributes ("object has no field 'invoke'"). Bypass it
    # so the wrapper shadows the bound method on this instance only.
    object.__setattr__(llm, "invoke", counted_invoke)
    return state


def resolve_reference(reference: object) -> dict | None:
    """Resolve an optional ``reference`` request into read-only genome paths.

    ``reference`` is ``{"species": ..., "build": ..., "root"?: ...}``. When the
    request omits ``reference`` (or it is empty) this returns ``None`` and the
    agent runs unchanged. Resolution failures raise ``RuntimeError`` so the run
    fails closed instead of silently proceeding without the reference the
    caller asked for.
    """
    if reference in (None, "", {}, []):
        return None
    if not isinstance(reference, dict):
        raise RuntimeError("reference_request_invalid")
    species = reference.get("species")
    build = reference.get("build")
    if not isinstance(species, str) or not species.strip():
        raise RuntimeError("reference_request_missing_species")
    if not isinstance(build, str) or not build.strip():
        raise RuntimeError("reference_request_missing_build")
    resolver = Path(__file__).resolve().parent / "reference.py"
    command = [sys.executable, str(resolver), "--species", species.strip(), "--build", build.strip(), "--format", "json"]
    root = reference.get("root")
    env = os.environ.copy()
    if isinstance(root, str) and root.strip():
        command += ["--root", root.strip()]
        env["ZS_REF_ROOT"] = root.strip()
    try:
        completed = subprocess.run(command, capture_output=True, text=True, env=env, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        raise RuntimeError("reference_resolution_failed") from None
    if completed.returncode != 0:
        raise RuntimeError("reference_resolution_failed")
    try:
        resolved = json.loads(completed.stdout)
    except json.JSONDecodeError:
        raise RuntimeError("reference_resolution_invalid_output") from None
    if not isinstance(resolved, dict):
        raise RuntimeError("reference_resolution_invalid_output")
    return resolved


def reference_context(resolved: dict) -> str:
    """Render resolved reference paths as a read-only hint prepended to the goal."""
    lines = [
        "READ-ONLY REFERENCE GENOME (mounted read-only; do NOT write, modify, or delete any of these files or directories):",
    ]
    species = resolved.get("species")
    build = resolved.get("build")
    if isinstance(species, str) and isinstance(build, str) and species and build:
        lines.append(f"- species/build: {species}/{build}")
    for key, label in (("star", "STAR genomeDir"), ("gtf", "annotation GTF"), ("fasta", "reference FASTA")):
        value = resolved.get(key)
        if isinstance(value, str) and value:
            lines.append(f"- {label}: {value}")
    lines.append(
        "Use these exact paths as inputs to alignment, counting, or variant tools. Never write into the reference directories."
    )
    return "\n".join(lines)


DATA_LAKE_DOWNLOAD_ENV = "BIOMNI_A1_DATA_LAKE_DOWNLOAD"


SELF_CRITIC_ENV = "BIOMNI_A1_SELF_CRITIC"
TEST_TIME_SCALE_ENV = "BIOMNI_A1_TEST_TIME_SCALE_ROUND"


def self_critic_options(environ=None) -> tuple[bool, int]:
    """Read the two ``A1.configure()`` arguments the RPC path used to drop.

    ``self_critic`` and ``test_time_scale_round`` are ``configure()`` arguments,
    not constructor arguments: upstream ``A1.__init__`` calls ``configure()``
    with ``self_critic=False, test_time_scale_round=0`` (``a1.py:231,1297``).
    Re-calling it is the documented upstream path and is what the kernel adapter
    already does (``a1_kernel_adapter._build_agent``). The defaults here stay at
    the upstream values; the switches only make the RPC path configurable the
    same way the kernel path is.
    """
    env = os.environ if environ is None else environ
    raw_critic = (env.get(SELF_CRITIC_ENV) or "").strip().lower()
    if raw_critic not in {"", "0", "1", "false", "true", "no", "yes"}:
        raise ValueError("a1_self_critic_invalid")
    self_critic = raw_critic in {"1", "true", "yes"}
    raw_rounds = (env.get(TEST_TIME_SCALE_ENV) or "").strip()
    if not raw_rounds:
        return self_critic, 0
    if not raw_rounds.isdigit() or int(raw_rounds) > 10:
        raise ValueError("a1_test_time_scale_round_invalid")
    return self_critic, int(raw_rounds)


def data_lake_selection(environ=None) -> list | None:
    """The ``expected_data_lake_files`` value handed to upstream ``A1``.

    Upstream ``A1.__init__`` (``upstream/biomni/biomni/agent/a1.py:171-197``)
    treats ``None`` -- its own default -- as "check and download the whole data
    lake and the benchmark set from the release bucket"; **any** list,
    including ``[]``, skips both branches. This executor has always pinned
    ``[]`` because the worker sandbox has no egress to that bucket, so the
    upstream branch is opt-in and named after the kernel's equivalent switch
    (``a1_kernel_adapter.KernelAgentOptions.download_data_lake`` /
    ``BIOMNI_A1_KERNEL_DATA_LAKE_DOWNLOAD``). Set ``BIOMNI_A1_DATA_LAKE_DOWNLOAD=1``
    on a host that can reach the bucket to get byte-for-byte upstream init
    semantics.
    """
    env = os.environ if environ is None else environ
    return None if (env.get(DATA_LAKE_DOWNLOAD_ENV) or "").strip() == "1" else []


def execute_in_process(request: dict) -> dict:
    """Existing sandbox path: run the locked A1 agent in this process.

    This stays the default. The per-tenant container branch below delegates to
    ``execute_in_container`` only when the operator opts in explicitly.
    """
    goal = request["goal"]
    resolved_reference = resolve_reference(request.get("reference"))
    if resolved_reference is not None:
        goal = reference_context(resolved_reference) + "\n\n" + goal
    data_root = Path(request["dataPath"])
    data_path = data_root / "runs" / request["runId"]
    data_root.mkdir(parents=True, exist_ok=True)
    data_path.mkdir(parents=True, exist_ok=True)
    if os.name != "posix":
        raise RuntimeError("restricted_posix_runtime_required")
    import resource
    budget = request["budget"]
    resource.setrlimit(resource.RLIMIT_CPU, (budget["cpuSeconds"], budget["cpuSeconds"]))
    memory_bytes = budget["memoryMb"] * 1024 * 1024
    resource.setrlimit(resource.RLIMIT_AS, (memory_bytes, memory_bytes))
    # Load only the locked Biomni package directory. Do not put its parent
    # on sys.path: root-level modules there could shadow installed deps.
    source_root = Path(request["sourceRoot"])
    verify_source_lock(source_root)
    package_root = source_root / "biomni"
    package_spec = importlib.util.spec_from_file_location(
        "biomni",
        package_root / "__init__.py",
        submodule_search_locations=[str(package_root)],
    )
    if not isinstance(package_spec, ModuleSpec) or package_spec.loader is None:
        raise RuntimeError("biomni_package_unavailable")
    package = importlib.util.module_from_spec(package_spec)
    sys.modules["biomni"] = package
    package_spec.loader.exec_module(package)
    from biomni.agent import A1
    import biomni.agent.a1 as a1_module

    max_tool_calls = budget["maxToolCalls"]
    counter = install_tool_call_counter(a1_module, max_tool_calls)

    # ``None`` asks upstream A1 for its own default (download the data lake);
    # ``[]`` keeps the run offline. See ``data_lake_selection``.
    agent = A1(path=str(data_path), expected_data_lake_files=data_lake_selection())
    self_critic, test_time_scale_round = self_critic_options()
    if self_critic or test_time_scale_round:
        agent.configure(self_critic=self_critic, test_time_scale_round=test_time_scale_round)
    token_counter = install_token_counter(agent, budget.get("maxTokens"))
    _logs, answer = agent.go(goal)
    if not isinstance(answer, str):
        answer = str(answer)
    return {"text": answer, "toolCalls": counter["count"], "tokens": token_counter["tokens"]}


def _worker_module(name: str):
    """Load a sibling worker module without changing ``sys.path``."""
    existing = sys.modules.get(name)
    if existing is not None:
        return existing
    path = Path(__file__).resolve().with_name(name + ".py")
    module_spec = importlib.util.spec_from_file_location(name, path)
    if module_spec is None or module_spec.loader is None:
        raise RuntimeError("worker_module_unavailable")
    module = importlib.util.module_from_spec(module_spec)
    sys.modules[name] = module
    module_spec.loader.exec_module(module)
    return module


def container_runtime_enabled() -> bool:
    """Operator switch for the tenant-container branch. Default is off."""
    # Keep the existing sandbox path byte-for-byte unchanged unless the
    # operator explicitly opts in.
    if os.environ.get("BIOMNI_A1_CONTAINER_RUNTIME") != "1":
        return False
    return bool(_worker_module("a1_container_runtime").container_runtime_enabled())


def container_request(request: dict) -> dict:
    """Map trusted host paths onto the image's fixed layout.

    Only operator environment may choose the in-image paths. The host's
    ``dataPath``/``sourceRoot`` are not mounted into the tenant container (the
    data lake is the sole bind), so passing them through would just fail inside
    the image. Reference-genome roots are host paths and are refused until the
    container image has an approved reference layout.
    """
    mapped = dict(request)
    mapped["dataPath"] = os.environ.get("BIOMNI_A1_CONTAINER_DATA_PATH", "/work/data")
    mapped["sourceRoot"] = os.environ.get("BIOMNI_A1_CONTAINER_SOURCE_ROOT", "/opt/biomni/upstream")
    if request.get("reference") not in (None, "", {}, []):
        raise RuntimeError("container_reference_unsupported")
    return mapped


def execute_in_container(request: dict, *, executor=None) -> dict:
    """P4' seam: run this same request through the organisation's container.

    The request payload is written to the image's stdin, so the in-image
    entrypoint can reuse ``a1_executor.py`` unchanged. The data-lake path is
    derived server-side; it is never read from ``request``.
    """
    container_runtime = _worker_module("a1_container_runtime")
    spec = container_runtime.build_spec_from_request(
        request, request["budget"], request.get("timeoutSeconds")
    )
    return container_runtime.execute_request_in_container(container_request(request), spec,
                                                          executor=executor)


def main() -> int:
    try:
        request = json.load(sys.stdin)
        if container_runtime_enabled():
            result = execute_in_container(request)
        else:
            result = execute_in_process(request)
        print(
            "BIOMNI_RESULT:"
            + json.dumps(result, ensure_ascii=False, separators=(",", ":"))
        )
        return 0
    except ToolCallBudgetExceeded as error:
        print(f"BIOMNI_TOOL_BUDGET_EXCEEDED:{error.count}:{error.max_calls}", file=sys.stderr)
        return 2
    except TokenBudgetExceeded as error:
        print(f"BIOMNI_TOKEN_BUDGET_EXCEEDED:{error.tokens}:{error.max_tokens}", file=sys.stderr)
        return 3
    except BaseException as error:
        # The parent ignores diagnostics and returns a stable error code.
        print(f"A1_CHILD_ERROR:{type(error).__name__}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
