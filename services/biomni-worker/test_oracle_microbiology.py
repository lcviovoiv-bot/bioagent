"""B2-2/B2-3 A-batch oracle: microbiology (6 of 8 mirrors).

Included (real parity):
* ``analyze_arsenic_speciation_hplc_icpms``  - pandas/datetime log, frozen clock
* ``quantify_biofilm_biomass_crystal_violet`` - pandas log
* ``simulate_generalized_lotka_volterra_dynamics`` - numpy arrays + scipy odeint
* ``simulate_microbial_population_dynamics`` - numpy/scipy log
* ``predict_rna_secondary_structure`` - fail-closed text without ViennaRNA

Documented divergences (NOT included, see WORKER-IMAGE doc §8):
* ``enumerate_bacterial_cfu_by_serial_dilution`` - upstream seeds numpy and draws
  Poisson counts, the stdlib-only mirror draws a different RNG stream. It IS
  included as ``structural`` parity (same template, numbers masked) so the tool
  counts as runnable but never as validated.
* ``count_bacterial_colonies`` - needs cv2; the mirror is a fail-closed stub, so
  bringing cv2 into the image would compare a real count against an error text.
* ``optimize_anaerobic_digestion_process`` - matplotlib 3-D surface + scipy
  differential_evolution; heavy and RNG-driven, pending mirror review.

Run inside the pinned worker image:

    python -B services/biomni-worker/test_oracle_microbiology.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np  # noqa: E402  (pinned in the worker-tools image)

import oracle_support as oracle  # noqa: E402

CASES = [
    {
        "id": "microbiology-arsenic-speciation",
        "module": "microbiology",
        "function": "analyze_arsenic_speciation_hplc_icpms",
        "kwargs": {
            "sample_data": {
                "Sample A": {
                    2.8: 12500.0,
                    3.9: 800.0,
                    4.7: 300.0,
                    5.3: 450.0,
                    6.2: 600.0,
                    7.5: 3200.0,
                }
            },
            "sample_name": "Sample A",
        },
        "freeze_datetime": "2026-11-09 12:00:00",
        "note": "retention-time peak quantification; frozen clock for the timestamped log/CSV name",
    },
    {
        "id": "microbiology-biofilm-biomass",
        "module": "microbiology",
        "function": "quantify_biofilm_biomass_crystal_violet",
        "kwargs": {
            "od_values": [0.12, 0.15, 0.66, 0.71, 0.82, 0.19, 0.75],
            "sample_names": ["s1", "s2", "s3", "s4", "s5", "ctl", "s7"],
            "control_index": 5,
        },
        "freeze_datetime": "2026-11-09 12:00:00",
        "note": "crystal-violet OD classification against the control well; the log's Date line needs a frozen clock",
    },
    {
        "id": "microbiology-glv-dynamics",
        "module": "microbiology",
        "function": "simulate_generalized_lotka_volterra_dynamics",
        "kwargs": {
            "initial_abundances": np.array([0.1, 0.2, 0.3]),
            "growth_rates": np.array([0.5, 0.4, 0.6]),
            "interaction_matrix": np.array(
                [[-0.1, 0.02, 0.0], [0.01, -0.1, 0.02], [0.02, 0.01, -0.1]]
            ),
            "time_points": np.linspace(0, 20, 51),
        },
        "note": "3-species gLV ODE integration (scipy odeint), writes glv CSV",
    },
    {
        "id": "microbiology-population-dynamics",
        "module": "microbiology",
        "function": "simulate_microbial_population_dynamics",
        "kwargs": {
            "initial_populations": [10, 20, 30],
            "growth_rates": [0.5, 0.4, 0.6],
            "clearance_rates": [0.05, 0.04, 0.06],
            "carrying_capacities": [100, 200, 300],
            "max_time": 20,
            "num_simulations": 5,
            "time_points": 10,
        },
        "note": "stochastic Gillespie summary log",
    },
    {
        "id": "microbiology-rna-secondary-structure",
        "module": "microbiology",
        "function": "predict_rna_secondary_structure",
        "kwargs": {"rna_sequence": "GGGAAACCC"},
        "note": "ViennaRNA is absent from the oracle image; upstream and mirror must fail closed identically",
    },
    {
        "id": "microbiology-cfu-enumeration-structural",
        "module": "microbiology",
        "function": "enumerate_bacterial_cfu_by_serial_dilution",
        "kwargs": {
            "initial_sample_volume_ml": 1.0,
            "estimated_concentration": 1e8,
            "dilution_factor": 10,
            "num_dilutions": 8,
            "spots_per_dilution": 3,
        },
        "parity": "structural",
        "note": "upstream draws numpy Poisson counts, stdlib mirror cannot reproduce the stream: template parity only",
    },
]

UPSTREAM_CASES = [
    {
        "id": "microbiology-model-bacterial-growth-dynamics",
        "module": "microbiology",
        "function": "model_bacterial_growth_dynamics",
        "parity": "exact",
        "kwargs": {
            "initial_population": 1e5,
            "growth_rate": 0.6,
            "clearance_rate": 0.1,
            "niche_size": 1e8,
            "simulation_time": 12,
            "time_step": 0.5,
        },
        "assert_fn": lambda val, _d: (
            isinstance(val, str) and ("population" in val.lower() or "growth" in val.lower())
        ) or (_ for _ in ()).throw(AssertionError(f"unexpected growth log: {str(val)[:200]}")),
    },
    {
        "id": "microbiology-segment-cells-skimage-fail-closed",
        "module": "microbiology",
        "function": "segment_and_analyze_microbial_cells",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "skimage",
        "kwargs": {"image_path": "cells.tif"},
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "MicrobiologyOracleTests")
