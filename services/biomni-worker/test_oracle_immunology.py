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

UPSTREAM_CASES = [
    {
        "id": "immunology-ebv-antibody-titers",
        "module": "immunology",
        "function": "analyze_ebv_antibody_titers",
        "parity": "exact",
        "kwargs": {
            "raw_od_data": {
                "S1": {"VCA_IgG": 1.2, "VCA_IgM": 0.3, "EA_IgG": 0.4, "EA_IgM": 0.1, "EBNA1_IgG": 1.1, "EBNA1_IgM": 0.1},
                "S2": {"VCA_IgG": 0.9, "VCA_IgM": 0.2, "EA_IgG": 0.2, "EA_IgM": 0.1, "EBNA1_IgG": 0.8, "EBNA1_IgM": 0.1},
            },
            "standard_curve_data": {
                "IgG": [(10.0, 0.2), (50.0, 0.6), (100.0, 1.0), (200.0, 1.5)],
                "IgM": [(10.0, 0.15), (50.0, 0.5), (100.0, 0.9), (200.0, 1.4)],
            },
            "sample_metadata": {
                "S1": {"group": "patient", "collection_date": "2026-11-01"},
                "S2": {"group": "control", "collection_date": "2026-11-01"},
            },
        },
        "freeze_datetime": "2026-11-09 12:00:00",
        "assert_fn": lambda val, _d: (
            isinstance(val, str) and "EBV" in val
        ) or (_ for _ in ()).throw(AssertionError(f"unexpected EBV log: {str(val)[:200]}")),
    },
    {
        "id": "immunology-cell-cycle-phase-durations",
        "module": "immunology",
        "function": "estimate_cell_cycle_phase_durations",
        "parity": "exact",
        "kwargs": {
            "flow_cytometry_data": {
                "time_points": [0.0, 2.0, 4.0, 6.0, 8.0],
                "edu_positive": [0.30, 0.38, 0.45, 0.50, 0.52],
                "brdu_positive": [0.30, 0.28, 0.25, 0.22, 0.20],
                "double_positive": [0.30, 0.24, 0.18, 0.12, 0.08],
            },
            "initial_estimates": {
                "g1_duration": 8.0,
                "s_duration": 6.0,
                "g2m_duration": 4.0,
                "death_rate": 0.02,
            },
        },
        "freeze_time": "2026-11-09 12:00:00",
        "assert_fn": lambda val, _d: (
            isinstance(val, str) and ("phase" in val.lower() or "cycle" in val.lower())
        ) or (_ for _ in ()).throw(AssertionError(f"unexpected cell cycle log: {str(val)[:200]}")),
    },
    {
        "id": "immunology-bacterial-growth-matplotlib-fail-closed",
        "module": "immunology",
        "function": "analyze_bacterial_growth_curve",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "matplotlib",
        "kwargs": {"time_points": [0, 1, 2], "od_values": [0.05, 0.2, 0.6], "strain_name": "E. coli"},
    },
    {
        "id": "immunology-cfse-simulated-fallback-structural",
        "module": "immunology",
        "function": "analyze_cfse_cell_proliferation",
        "parity": "structural",
        "kwargs": {"fcs_file_path": "cfse.fcs"},
        "seed_numpy": 20261109,
        "assert_fn": lambda val, _d: (
            isinstance(val, str) and "Could not import FlowCytometryTools" in val
        ) or (_ for _ in ()).throw(AssertionError(f"expected FlowCytometryTools fallback warning: {str(val)[:200]}")),
    },
    {
        "id": "immunology-cytokine-cd4-flow-fail-closed",
        "module": "immunology",
        "function": "analyze_cytokine_production_in_cd4_tcells",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "FlowCytometryTools",
        "kwargs": {"fcs_files_dict": {"stim": "stim.fcs"}},
    },
    {
        "id": "immunology-cns-lesion-simulated-fallback-structural",
        "module": "immunology",
        "function": "analyze_cns_lesion_histology",
        "parity": "structural",
        "kwargs": {"image_path": "cns.tif"},
        "freeze_datetime": "2026-11-09 12:00:00",
        "seed_numpy": 20261109,
        "assert_fn": lambda val, _d: (
            isinstance(val, str) and "scikit-image not available" in val
        ) or (_ for _ in ()).throw(AssertionError(f"expected skimage fallback warning: {str(val)[:200]}")),
    },
    {
        "id": "immunology-ihc-skimage-fail-closed",
        "module": "immunology",
        "function": "analyze_immunohistochemistry_image",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "skimage",
        "kwargs": {"image_path": "ihc.tif", "protein_name": "CD3"},
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "ImmunologyOracleTests")
