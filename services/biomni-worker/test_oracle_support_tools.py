"""B2-2 A-batch oracle: support_tools (2 mirrored tools).

``run_python_repl`` keeps a persistent interpreter namespace upstream; the case
only sends a side-effect-free expression so both call paths are comparable and
no repository file is written.

Run inside the pinned worker image (stdlib only):

    python -B services/biomni-worker/test_oracle_support_tools.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import oracle_support as oracle  # noqa: E402

CASES = [
    {
        "id": "support-tools-repl-arithmetic",
        "module": "support_tools",
        "function": "run_python_repl",
        "kwargs": {"command": "1 + 1"},
        "note": "expression evaluation text is identical",
    },
    {
        "id": "support-tools-repl-print",
        "module": "support_tools",
        "function": "run_python_repl",
        "kwargs": {"command": "print('biomni-parity')"},
        "note": "stdout capture text is identical",
    },
    {
        "id": "support-tools-repl-error",
        "module": "support_tools",
        "function": "run_python_repl",
        "kwargs": {"command": "1 / 0"},
        "note": "division-by-zero text is identical (fail-closed error path)",
    },
    {
        "id": "support-tools-read-function-source",
        "module": "support_tools",
        "function": "read_function_source_code",
        "kwargs": {"function_name": "biomni.tool.support_tools.run_python_repl"},
        "note": "function source introspection text is identical",
    },
]

# Newly registered upstream public functions (`support_tools.get_captured_plots`
# and `support_tools.clear_captured_plots`) verified directly against upstream.
UPSTREAM_CASES = [
    {
        "id": "support-tools-get-captured-plots-empty",
        "module": "support_tools",
        "function": "get_captured_plots",
        "parity": "exact",
        "kwargs": {},
        "assert_fn": lambda val, _d: isinstance(val, list) or (_ for _ in ()).throw(AssertionError(f"expected list: {val!r}")),
    },
    {
        "id": "support-tools-clear-captured-plots",
        "module": "support_tools",
        "function": "clear_captured_plots",
        "parity": "exact",
        "kwargs": {},
        "assert_fn": lambda val, _d: val is None or (_ for _ in ()).throw(AssertionError(f"expected None: {val!r}")),
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "SupportToolsOracleTests")
