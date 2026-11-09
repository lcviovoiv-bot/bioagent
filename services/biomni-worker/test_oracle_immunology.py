"""B2-2/B2-3 A-batch oracle: immunology (1 of 3 mirrors).

``isolate_purify_immune_cells`` is included as **structural** parity: upstream
draws cell counts from numpy's RNG and the stdlib-only mirror draws its own
random counts, so the numeric values cannot match; the protocol template must.
It therefore counts as runnable, never as validated.

Documented divergences (NOT included, see WORKER-IMAGE doc §8):
* ``estimate_cell_cycle_phase_durations`` - different optimizer path: parameter
  estimates and the comparison-text wording differ.
* ``track_immune_cells_under_flow`` - needs trackpy; the mirror is a fail-closed
  stub, so a rebuilt image with cv2 would compare a real track against an error.

Run inside the pinned worker image:

    python -B services/biomni-worker/test_oracle_immunology.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import oracle_support as oracle  # noqa: E402

CASES = [
    {
        "id": "immunology-isolate-purify-structural",
        "module": "immunology",
        "function": "isolate_purify_immune_cells",
        "kwargs": {"tissue_type": "liver", "target_cell_type": "CD4+ T cells"},
        "parity": "structural",
        "freeze_datetime": "2026-11-09 12:00:00",
        "note": "protocol template parity; RNG-drawn cell counts are masked",
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "ImmunologyOracleTests")
