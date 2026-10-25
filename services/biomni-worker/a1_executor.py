"""One-shot A1 child process. stdout is private captured diagnostics plus one result marker."""
from __future__ import annotations

import importlib.util
import hashlib
import json
import os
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


def main() -> int:
    try:
        request = json.load(sys.stdin)
        goal = request["goal"]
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
        spec = importlib.util.spec_from_file_location(
            "biomni",
            package_root / "__init__.py",
            submodule_search_locations=[str(package_root)],
        )
        if not isinstance(spec, ModuleSpec) or spec.loader is None:
            raise RuntimeError("biomni_package_unavailable")
        package = importlib.util.module_from_spec(spec)
        sys.modules["biomni"] = package
        spec.loader.exec_module(package)
        from biomni.agent import A1
        import biomni.agent.a1 as a1_module

        max_tool_calls = budget["maxToolCalls"]
        counter = install_tool_call_counter(a1_module, max_tool_calls)

        # In the pinned A1 API, any non-None list skips both data-lake and
        # benchmark download branches. An empty list therefore disables fetches.
        agent = A1(path=str(data_path), expected_data_lake_files=[])
        try:
            _logs, answer = agent.go(goal)
        except ToolCallBudgetExceeded as error:
            print(f"BIOMNI_TOOL_BUDGET_EXCEEDED:{error.count}:{error.max_calls}", file=sys.stderr)
            return 2
        if not isinstance(answer, str):
            answer = str(answer)
        print(
            "BIOMNI_RESULT:"
            + json.dumps({"text": answer, "toolCalls": counter["count"]}, ensure_ascii=False, separators=(",", ":"))
        )
        return 0
    except BaseException as error:
        # The parent ignores diagnostics and returns a stable error code.
        print(f"A1_CHILD_ERROR:{type(error).__name__}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
