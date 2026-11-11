"""Record the A-batch oracle fixture from the pinned upstream source.

Run once when the case list or the upstream snapshot changes:

    python tests/biomni-tools/record_a_batch_oracles.py

The script executes *upstream* functions (loaded from `upstream/biomni` by file path)
with the deterministic inputs in `oracle_cases.py`, and writes their exact return
values to `fixtures/a-batch-oracles-20261109.json`, together with the upstream module
SHA-256 so drift is detectable. It does not import BioAgent code and does not touch
the network; B-batch cases (replayed HTTP) are out of scope here.

The recorded values are upstream outputs, not BioAgent outputs: the test compares
both the upstream call (drift check) and the BioAgent mirror (parity check) against
this fixture.
"""

from __future__ import annotations

import json
import sys
import tempfile
from contextlib import ExitStack, chdir
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import oracle_cases  # noqa: E402
import upstream_loader  # noqa: E402

FIXTURE_PATH = HERE / "fixtures" / "a-batch-oracles-20261109.json"


def call(module, case: dict):
    func = getattr(module, case["function"])
    determinism = case.get("determinism", {})
    with ExitStack() as stack:
        if "frozen_datetime" in determinism:
            stack.enter_context(upstream_loader.frozen_datetime(determinism["frozen_datetime"]))
        if "random_seed" in determinism:
            stack.enter_context(upstream_loader.seeded_random(determinism["random_seed"]))
        if determinism.get("chdir_tmp"):
            stack.enter_context(chdir(tempfile.mkdtemp(prefix="wp4-oracle-")))
        with upstream_loader.network_disabled():
            return func(**case["kwargs"])


def main() -> int:
    recorded = []
    module_cache: dict[str, object] = {}
    for case in oracle_cases.CASES:
        module_name = case["module"]
        if module_name not in module_cache:
            module_cache[module_name] = upstream_loader.load_upstream_module(module_name)
        output = call(module_cache[module_name], case)
        recorded.append(
            {
                "id": case["id"],
                "tool": case["tool"],
                "module": module_name,
                "function": case["function"],
                "kwargs": case["kwargs"],
                "determinism": case.get("determinism", {}),
                "mirrorExpected": case.get("mirror", False),
                "note": case.get("note", ""),
                "expected": output if isinstance(output, (str, int, float, bool, list, dict, type(None))) else repr(output),
            }
        )
        print(f"recorded {case['id']} ({len(str(output))} chars)")

    module_hashes = {
        name: upstream_loader.module_sha256(name) for name in sorted({c["module"] for c in oracle_cases.CASES})
    }
    fixture = {
        "schemaVersion": 1,
        "generatedBy": "tests/biomni-tools/record_a_batch_oracles.py",
        "upstreamSource": "upstream/biomni/biomni/tool/*.py (runtime 0.0.8 snapshot)",
        "upstreamCommit": "400c1f366b96a35ca253e13c9b06c5076af41d65",
        "method": (
            "A-batch only: each output is the exact return value of the upstream function "
            "executed by file-path import, with datetime frozen and the stdlib RNG seeded "
            "where the case declares it. No network, no GPU, no data lake."
        ),
        "moduleSha256": module_hashes,
        "cases": recorded,
    }
    FIXTURE_PATH.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(fixture, ensure_ascii=False, indent=2) + "\n"
    FIXTURE_PATH.write_bytes(text.replace("\r\n", "\n").encode("utf-8"))
    print(f"wrote {FIXTURE_PATH} ({len(recorded)} cases)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
