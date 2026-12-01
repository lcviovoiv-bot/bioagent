"""B2-2/B2-3 A-batch oracle: pharmacology (4-5 of 7 mirrors).

Included (real parity, frozen clock because every log embeds a timestamp):
* ``analyze_accelerated_stability_of_pharmaceutical_formulations``
* ``estimate_alpha_particle_radiotherapy_dosimetry``
* ``run_3d_chondrogenic_aggregate_assay``
* ``grade_adverse_events_using_vcog_ctcae`` (the mirror's symptom-summary
  ordering/float formatting was aligned with the pandas output in this PR)

Documented divergences (NOT included, see WORKER-IMAGE doc §8):
* ``analyze_radiolabeled_antibody_biodistribution`` - bi-exponential fit
  parameters differ between the upstream scipy fit and the mirror.
* ``analyze_xenograft_tumor_growth_inhibition`` - upstream needs
  matplotlib/statsmodels while the mirror is a fail-closed stub for exactly
  those packages, so the oracle image deliberately keeps them out (see
  requirements-oracle-min.txt); pending mirror implementation.
* ``calculate_physicochemical_properties`` - needs rdkit, not in the oracle image.

Run inside the pinned worker image:

    python -B services/biomni-worker/test_oracle_pharmacology.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import oracle_support as oracle  # noqa: E402

CASES = [
    {
        "id": "pharmacology-accelerated-stability",
        "module": "pharmacology",
        "function": "analyze_accelerated_stability_of_pharmaceutical_formulations",
        "kwargs": {
            "formulations": [
                {"name": "F1", "active_ingredient": "Drug A", "concentration": 10.0, "excipients": ["mannitol"]},
                {"name": "F2", "active_ingredient": "Drug A", "concentration": 20.0, "excipients": ["sucrose"]},
            ],
            "storage_conditions": [
                {"temperature": 40.0, "humidity": 75.0, "description": "Accelerated"},
                {"temperature": 25.0, "humidity": 60.0, "description": "Room Temperature"},
            ],
            "time_points": [0, 1, 3, 6],
        },
        "freeze_datetime": "2026-11-09 12:00:00",
        "note": "Arrhenius degradation + physical stability table; timestamped CSV name",
    },
    {
        "id": "pharmacology-alpha-dosimetry",
        "module": "pharmacology",
        "function": "estimate_alpha_particle_radiotherapy_dosimetry",
        "kwargs": {
            "biodistribution_data": {
                "tumor": [(0.0, 10.0), (24.0, 8.0), (72.0, 5.0), (168.0, 3.0)],
                "liver": [(0.0, 5.0), (24.0, 4.0), (72.0, 2.0), (168.0, 1.0)],
                "kidney": [(0.0, 8.0), (24.0, 6.0), (72.0, 3.0), (168.0, 1.5)],
                "blood": [(0.0, 15.0), (24.0, 9.0), (72.0, 4.0), (168.0, 1.0)],
            },
            "radiation_parameters": {
                "radionuclide": "Ac-225",
                "half_life_hours": 240.0,
                "energy_per_decay_MeV": 6.0,
                "radiation_weighting_factor": 5.0,
                "S_factors": {
                    ("tumor", "tumor"): 1e-4,
                    ("liver", "tumor"): 2e-6,
                    ("kidney", "tumor"): 1e-6,
                    ("blood", "tumor"): 5e-7,
                    ("tumor", "liver"): 2e-6,
                    ("liver", "liver"): 5e-6,
                    ("tumor", "kidney"): 1e-6,
                    ("kidney", "kidney"): 3e-6,
                    ("tumor", "blood"): 5e-7,
                    ("blood", "blood"): 2e-6,
                },
            },
        },
        "freeze_datetime": "2026-11-09 12:00:00",
        "note": "MIRD time-integrated activity + absorbed doses, writes dosimetry CSV",
    },
    {
        "id": "pharmacology-chondrogenic-assay-protocol",
        "module": "pharmacology",
        "function": "run_3d_chondrogenic_aggregate_assay",
        "kwargs": {
            "chondrocyte_cells": {
                "source": "human articular cartilage",
                "passage_number": 2,
                "cell_density": 1_000_000,
            },
            "test_compounds": [
                {"name": "TGF-beta1", "concentration": "10 ng/mL", "vehicle": "PBS"},
                {"name": "BMP-2", "concentration": "100 ng/mL", "vehicle": "0.1% BSA"},
            ],
        },
        "freeze_datetime": "2026-11-09 12:00:00",
        "note": "static protocol with a timestamped CHOND3D experiment id",
    },
    {
        "id": "pharmacology-vcog-ctcae",
        "module": "pharmacology",
        "function": "grade_adverse_events_using_vcog_ctcae",
        "kwargs": {"clinical_data_file": "vcog-clinical.csv"},
        "freeze_datetime": "2026-11-09 12:00:00",
        "fixtures": {"vcog-clinical.csv": "vcog"},
        "note": "VCOG-CTCAE grading of a 4-record CSV; pandas groupby order aligned in mirror",
    },
]

UPSTREAM_CASES = [
    {
        "id": "pharmacology-radiolabeled-biodistribution",
        "module": "pharmacology",
        "function": "analyze_radiolabeled_antibody_biodistribution",
        "parity": "exact",
        "kwargs": {
            "time_points": [1.0, 4.0, 24.0, 48.0, 72.0],
            "tissue_data": {
                "blood": [25.0, 18.0, 9.0, 4.5, 2.2],
                "tumor": [4.0, 8.5, 14.0, 12.0, 9.5],
            },
        },
        "assert_fn": lambda val, _d: (
            isinstance(val, str) and ("biodistribution" in val.lower() or "blood" in val.lower())
        ) or (_ for _ in ()).throw(AssertionError(f"unexpected biodistribution log: {str(val)[:200]}")),
    },
    {
        "id": "pharmacology-physicochemical-rdkit-fail-closed",
        "module": "pharmacology",
        "function": "calculate_physicochemical_properties",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "rdkit",
        "kwargs": {"smiles_string": "CC(=O)OC1=CC=CC=C1C(=O)O"},
    },
    {
        "id": "pharmacology-xenograft-matplotlib-fail-closed",
        "module": "pharmacology",
        "function": "analyze_xenograft_tumor_growth_inhibition",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "matplotlib",
        "fixtures": {"xenograft.csv": "xenograft"},
        "kwargs": {
            "data_path": "xenograft.csv",
            "time_column": "Day",
            "volume_column": "Volume",
            "group_column": "Group",
            "subject_column": "Subject",
        },
    },
    {
        "id": "pharmacology-pixel-distribution-cv2-fail-closed",
        "module": "pharmacology",
        "function": "analyze_pixel_distribution",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "cv2",
        "kwargs": {"image_path": "blot.png"},
    },
    {
        "id": "pharmacology-find-roi-cv2-fail-closed",
        "module": "pharmacology",
        "function": "find_roi_from_image",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "cv2",
        "kwargs": {
            "image_path": "blot.png",
            "lower_threshold": 50,
            "upper_threshold": 200,
            "number_of_bands": 3,
        },
    },
    {
        "id": "pharmacology-western-blot-skimage-fail-closed",
        "module": "pharmacology",
        "function": "analyze_western_blot",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "skimage",
        "kwargs": {
            "blot_image_path": "blot.tif",
            "target_bands": ["TP53"],
            "loading_control_band": "ACTB",
            "antibody_info": {"TP53": "1:1000"},
        },
    },
    {
        "id": "pharmacology-mwas-cyp2c19-statsmodels-fail-closed",
        "module": "pharmacology",
        "function": "perform_mwas_cyp2c19_metabolizer_status",
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "expected_error_contains": "statsmodels",
        "kwargs": {"methylation_data_path": "m.csv", "metabolizer_status_path": "s.csv"},
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "PharmacologyOracleTests")
