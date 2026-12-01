"""B2-2/B2-3 A-batch oracle: physiology (4 of 10 mirrors).

Included (real parity):
* ``analyze_abr_waveform_p1_metrics``
* ``simulate_thyroid_hormone_pharmacokinetics``
* ``perform_cosinor_analysis``
* ``analyze_fatty_acid_composition_by_gc`` (CSV fixture)

Documented divergences (NOT included, see WORKER-IMAGE doc §8):
* ``analyze_hemodynamic_data`` - SBP/DBP/MAP statistics differ from upstream.
* ``analyze_endolysosomal_calcium_dynamics`` - baseline/CV statistics differ.
* ``analyze_ciliary_beat_frequency`` / ``analyze_protein_colocalization`` /
  ``reconstruct_3d_face_from_mri`` / ``calculate_brain_adc_map`` - need video,
  microscopy or NIfTI inputs and dependencies the mirror does not implement.

Run inside the pinned worker image:

    python -B services/biomni-worker/test_oracle_physiology.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np  # noqa: E402  (pinned in the worker-tools image)

import oracle_support as oracle  # noqa: E402

CASES = [
    {
        "id": "physiology-abr-p1-metrics",
        "module": "physiology",
        "function": "analyze_abr_waveform_p1_metrics",
        "kwargs": {
            "time_ms": np.linspace(0, 10, 101),
            "amplitude_uv": np.array([-0.5 + (0.1 * i if i < 30 else 3.0 - 0.05 * i) for i in range(101)]),
        },
        "note": "first-positive-peak amplitude/latency extraction",
    },
    {
        "id": "physiology-thyroid-pharmacokinetics",
        "module": "physiology",
        "function": "simulate_thyroid_hormone_pharmacokinetics",
        "kwargs": {
            "parameters": {
                "t4_production_rate": 100.0,
                "t3_production_rate": 30.0,
                "t4_clearance": 0.05,
                "t3_clearance": 0.1,
            },
            "initial_conditions": {"t4_plasma": 8.0, "t3_plasma": 1.2, "t4_tissue": 4.0, "t3_tissue": 0.6},
        },
        "note": "ODE compartment model log",
    },
    {
        "id": "physiology-cosinor",
        "module": "physiology",
        "function": "perform_cosinor_analysis",
        "kwargs": {
            "time_data": np.arange(0, 48, 0.5),
            "physiological_data": 1.0 + 0.5 * np.sin(2 * np.pi * np.arange(0, 48, 0.5) / 24.0),
        },
        "freeze_datetime": "2026-11-09 12:00:00",
        "note": "24 h cosine fit (mesor/amplitude/acrophase/R^2); log embeds a timestamp",
    },
    {
        "id": "physiology-fatty-acid-composition",
        "module": "physiology",
        "function": "analyze_fatty_acid_composition_by_gc",
        "kwargs": {"gc_data_file": "gc.csv", "tissue_type": "liver", "sample_id": "S1", "output_directory": "./results"},
        "freeze_datetime": "2026-11-09 12:00:00",
        "fixtures": {"gc.csv": "gc"},
        "note": "retention-time peak-area composition analysis over a CSV fixture",
    },
]

UPSTREAM_CASES = [
    {
        "id": "physiology-endolysosomal-calcium-dynamics",
        "module": "physiology",
        "function": "analyze_endolysosomal_calcium_dynamics",
        "parity": "exact",
        "kwargs": {
            "time_points": list(range(20)),
            "luminescence_values": [10.0, 10.2, 10.1, 10.0, 15.0, 28.0, 42.0, 35.0, 25.0, 18.0] + [11.0] * 10,
            "treatment_time": 4.0,
            "cell_type": "HEK293",
            "treatment_name": "ML-SA1",
        },
        "assert_fn": lambda val, _d: (
            isinstance(val, str) and ("calcium" in val.lower() or "HEK293" in val)
        ) or (_ for _ in ()).throw(AssertionError(f"unexpected calcium log: {str(val)[:200]}")),
    },
    {
        "id": "physiology-hemodynamic-data",
        "module": "physiology",
        "function": "analyze_hemodynamic_data",
        "parity": "exact",
        "kwargs": {
            "pressure_data": [100.0 + 20.0 * float(np.sin(2 * np.pi * i / 50.0)) for i in range(250)],
            "sampling_rate": 50.0,
        },
        "assert_fn": lambda val, _d: (
            isinstance(val, str) and ("pressure" in val.lower() or "hemodynamic" in val.lower())
        ) or (_ for _ in ()).throw(AssertionError(f"unexpected hemodynamic log: {str(val)[:200]}")),
    },
    {
        "id": "physiology-protein-colocalization-matplotlib-fail-closed",
        "module": "physiology",
        "function": "analyze_protein_colocalization",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "matplotlib",
        "kwargs": {"channel1_path": "c1.tif", "channel2_path": "c2.tif"},
    },
    {
        "id": "physiology-reconstruct-3d-face-nibabel-fail-closed",
        "module": "physiology",
        "function": "reconstruct_3d_face_from_mri",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "nibabel",
        "kwargs": {"mri_file_path": "brain.nii.gz"},
    },
    {
        "id": "physiology-amyloid-plaques-skimage-fail-closed",
        "module": "physiology",
        "function": "quantify_amyloid_beta_plaques",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "skimage",
        "kwargs": {"image_path": "plaque.tif"},
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "PhysiologyOracleTests")
