"""B2-2 A-batch oracle: glycoengineering (3 mirrored tools).

Run inside the pinned worker image (stdlib only; no third-party dependency):

    python -B services/biomni-worker/test_oracle_glycoengineering.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import oracle_support as oracle  # noqa: E402

CASES = [
    {
        "id": "glycoengineering-n-sequons-default",
        "module": "glycoengineering",
        "function": "find_n_glycosylation_motifs",
        "kwargs": {"sequence": "MANLTSNSTTNPSTV"},
        "note": "non-overlapping N-X-S/T scan with an N-P-S blocked site",
    },
    {
        "id": "glycoengineering-n-sequons-overlap",
        "module": "glycoengineering",
        "function": "find_n_glycosylation_motifs",
        "kwargs": {"sequence": "NNSNNSNNST", "allow_overlap": True},
        "note": "allow_overlap=True reports every start position",
    },
    {
        "id": "glycoengineering-o-hotspots-default",
        "module": "glycoengineering",
        "function": "predict_o_glycosylation_hotspots",
        "kwargs": {"sequence": "MSTPSTSTASPPSTT"},
        "note": "default window=7 / min_st_fraction=0.4, proline-next sites skipped",
    },
    {
        "id": "glycoengineering-o-hotspots-custom-window",
        "module": "glycoengineering",
        "function": "predict_o_glycosylation_hotspots",
        "kwargs": {"sequence": "MSTPSTSTASPPSTT", "window": 5, "min_st_fraction": 0.5},
        "note": "explicit window/threshold path",
    },
    {
        "id": "glycoengineering-o-hotspots-allow-proline",
        "module": "glycoengineering",
        "function": "predict_o_glycosylation_hotspots",
        "kwargs": {"sequence": "MSTPSTSTASPPSTT", "disallow_proline_next": False},
        "note": "proline-next sites allowed, changes the hotspot list",
    },
    {
        "id": "glycoengineering-resource-list",
        "module": "glycoengineering",
        "function": "list_glycoengineering_resources",
        "kwargs": {},
        "note": "static curated resource text, including upstream curly quotes",
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "GlycoengineeringOracleTests")
