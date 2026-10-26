#!/usr/bin/env python3
"""Verify A1_TOOL_CALL_COUNTER against the REAL locked biomni.agent.a1 on Linux.

This is NOT a fixture: it loads the actual locked upstream ``biomni/agent/a1.py``
(verified against SOURCE.lock.json) on the restricted Linux runtime and proves
that ``install_tool_call_counter`` patches the single ``run_with_timeout`` choke
point that all four <execute> code paths (R / CLI / Bash / Python) resolve at
call time. Runs without any model call — the counter is exercised directly.

Exit 0 = counter verified against the real A1; 1 = verification failed.
"""
from __future__ import annotations

import importlib.util
import re
import sys
from importlib.machinery import ModuleSpec
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORKER = HERE.parents[1] / "services" / "biomni-worker"
SOURCE_ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else (HERE.parents[1] / "upstream" / "biomni")

# The four exact <execute> call sites in the pinned a1.py (R / CLI / Bash / Python).
EXPECTED_CALL_SITES = [1492, 1505, 1509, 1517]


def load_real_a1():
    a1_path = SOURCE_ROOT / "biomni" / "agent" / "a1.py"
    if not a1_path.exists():
        raise SystemExit(f"a1.py not found: {a1_path}")

    # Static check: run_with_timeout must be imported once and called exactly at
    # the four known sites, referenced as a module-level name (not a local alias).
    text = a1_path.read_text(encoding="utf-8")
    lines = text.splitlines()
    calls = [i + 1 for i, line in enumerate(lines) if re.search(r"\brun_with_timeout\(", line)]
    import_line = next(i + 1 for i, line in enumerate(lines) if line.startswith("    run_with_timeout,"))
    assert import_line == 41, f"run_with_timeout import moved: {import_line}"
    assert calls == EXPECTED_CALL_SITES, f"call sites drifted: {calls} != {EXPECTED_CALL_SITES}"

    # Dynamic load (mirrors a1_executor.main): load only the locked biomni package.
    spec = importlib.util.spec_from_file_location(
        "biomni",
        SOURCE_ROOT / "biomni" / "__init__.py",
        submodule_search_locations=[str(SOURCE_ROOT / "biomni")],
    )
    assert isinstance(spec, ModuleSpec) and spec.loader is not None
    package = importlib.util.module_from_spec(spec)
    sys.modules["biomni"] = package
    spec.loader.exec_module(package)

    import biomni.agent.a1 as a1_module  # noqa: PLC0415
    return a1_module, calls


def main() -> int:
    if sys.platform != "linux":
        print("SKIP: requires the restricted Linux runtime (never a Windows fixture)")
        return 1

    a1_module, calls = load_real_a1()
    assert hasattr(a1_module, "run_with_timeout"), "a1 module lacks run_with_timeout"

    # Load the hook from the worker.
    import importlib.util as iu  # noqa: PLC0415
    spec = iu.spec_from_file_location("a1_executor_verify", WORKER / "a1_executor.py")
    assert spec and spec.loader
    executor = iu.module_from_spec(spec)
    spec.loader.exec_module(executor)

    # Install the counter on the REAL module, not a fake.
    counter = executor.install_tool_call_counter(a1_module, max_tool_calls=3)

    # A real execute round is exactly one run_with_timeout invocation.
    a1_module.run_with_timeout(lambda: "ok", timeout=1)
    assert counter["count"] == 1, f"counter not incrementing: {counter['count']}"

    a1_module.run_with_timeout(lambda: "ok", timeout=1)
    a1_module.run_with_timeout(lambda: "ok", timeout=1)
    assert counter["count"] == 3, f"counter drift: {counter['count']}"

    try:
        a1_module.run_with_timeout(lambda: "boom", timeout=1)
    except executor.ToolCallBudgetExceeded as exc:
        assert exc.count == 4 and exc.max_calls == 3
    else:
        raise AssertionError("budget exceed not raised")

    print(f"VERIFIED: real A1 counter patched; call sites={calls}; counted rounds={counter['count']}; budget raised")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
