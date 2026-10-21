"""One-shot A1 child process. stdout is private captured diagnostics plus one result marker."""
from __future__ import annotations

import importlib.util
import json
import os
import sys
from importlib.machinery import ModuleSpec
from pathlib import Path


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
        package_root = Path(request["sourceRoot"]) / "biomni"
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

        # In the pinned A1 API, any non-None list skips both data-lake and
        # benchmark download branches. An empty list therefore disables fetches.
        agent = A1(path=str(data_path), expected_data_lake_files=[])
        _logs, answer = agent.go(goal)
        if not isinstance(answer, str):
            answer = str(answer)
        print("BIOMNI_RESULT:" + json.dumps({"text": answer}, ensure_ascii=False, separators=(",", ":")))
        return 0
    except BaseException as error:
        # The parent ignores diagnostics and returns a stable error code.
        print(f"A1_CHILD_ERROR:{type(error).__name__}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
