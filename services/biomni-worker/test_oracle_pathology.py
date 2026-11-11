"""B2-2 A-batch oracle: pathology (1 mirror that executes offline).

``analyze_atp_luminescence_assay`` runs on plain CSV input, so with a missing
input file both call paths return the same deterministic error log (exact parity).
The other pathology tools need cv2/skimage/matplotlib and are covered by
``test_oracle_dependency_fail_closed.py``.

Run inside the pinned worker image:

    python -B services/biomni-worker/test_oracle_pathology.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import oracle_support as oracle  # noqa: E402

CASES = [
    {
        "id": "pathology-atp-luminescence-missing-input",
        "module": "pathology",
        "function": "analyze_atp_luminescence_assay",
        "kwargs": {"data_file": "missing-data.csv", "standard_curve_file": "missing-standard.csv"},
        "freeze_datetime": "2026-11-09 12:00:00",
        "note": "missing CSV: both paths return the same error log",
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "PathologyOracleTests")
