"""One-shot A1 child process. stdout is private captured diagnostics plus one result marker."""
from __future__ import annotations

import json
import sys
import os
from pathlib import Path


def main() -> int:
    try:
        request = json.load(sys.stdin)
        goal = request["goal"]
        data_root = Path(request["dataPath"])
        data_path = data_root / "runs" / request["runId"]
        data_root.mkdir(parents=True, exist_ok=True)
        data_path.mkdir(parents=True, exist_ok=True)
        if os.name != 'posix':raise RuntimeError('restricted_posix_runtime_required')
        import resource
        budget=request['budget']
        resource.setrlimit(resource.RLIMIT_CPU,(budget['cpuSeconds'],budget['cpuSeconds']))
        memory_bytes=budget['memoryMb']*1024*1024
        resource.setrlimit(resource.RLIMIT_AS,(memory_bytes,memory_bytes))
        sys.path.insert(0, request['sourceRoot'])
        from biomni.agent import A1

        # Empty expected-file lists have ambiguous upstream download semantics.
        # Explicitly disable that branch; resources must already be provisioned.
        agent = A1(path=str(data_path), expected_data_lake_files=[], load_datalake=False)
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
