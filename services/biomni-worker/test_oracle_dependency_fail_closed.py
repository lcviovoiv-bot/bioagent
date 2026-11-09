"""B2-5: A-batch tools whose only possible execution is a dependency-missing fail-closed path.

For these 13 mirrored A-batch tools both the upstream function and the
`offline_tools.py` entry raise the *same* ModuleNotFoundError because the
A1 runtime image deliberately does not ship cv2 / skimage / matplotlib /
nibabel / rdkit. The oracle asserts the exception type and message are
identical (fail-closed parity), so they count as **runnable but not validated**
(see `record_oracle_receipts.py` `executed` field).

Run inside the pinned worker image:

    python -B services/biomni-worker/test_oracle_dependency_fail_closed.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import oracle_support as oracle  # noqa: E402

CASES = [
    {
        "id": "dependency-pharmacology-physicochemical-rdkit",
        "module": "pharmacology",
        "function": "calculate_physicochemical_properties",
        "kwargs": {"smiles_string": "CCO"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "rdkit absent: both paths raise No module named 'rdkit'",
    },
    {
        "id": "dependency-microbiology-colonies-cv2",
        "module": "microbiology",
        "function": "count_bacterial_colonies",
        "kwargs": {"image_path": "plate.png"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2 absent",
    },
    {
        "id": "dependency-immunology-track-cv2",
        "module": "immunology",
        "function": "track_immune_cells_under_flow",
        "kwargs": {"image_sequence_path": "./frames"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2/trackpy absent",
    },
    {
        "id": "dependency-pathology-aortic-cv2",
        "module": "pathology",
        "function": "analyze_aortic_diameter_and_geometry",
        "kwargs": {"image_path": "img.png"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2 absent",
    },
    {
        "id": "dependency-pathology-thrombus-cv2",
        "module": "pathology",
        "function": "analyze_thrombus_histology",
        "kwargs": {"image_path": "img.png"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2 absent",
    },
    {
        "id": "dependency-pathology-corneal-skimage",
        "module": "pathology",
        "function": "quantify_corneal_nerve_fibers",
        "kwargs": {"image_path": "img.png", "marker_type": "betaIII-tubulin"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "skimage absent",
    },
    {
        "id": "dependency-pathology-rhod2-cv2",
        "module": "pathology",
        "function": "analyze_intracellular_calcium_with_rhod2",
        "kwargs": {"background_image_path": "bg.png", "control_image_path": "ctl.png", "sample_image_path": "s.png"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2 absent",
    },
    {
        "id": "dependency-cell-biology-mitochondria-cv2",
        "module": "cell_biology",
        "function": "analyze_mitochondrial_morphology_and_potential",
        "kwargs": {"morphology_image_path": "m.png", "potential_image_path": "p.png"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2 absent",
    },
    {
        "id": "dependency-cell-biology-motility-cv2",
        "module": "cell_biology",
        "function": "quantify_and_cluster_cell_motility",
        "kwargs": {"image_sequence_path": "./frames"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2 absent",
    },
    {
        "id": "dependency-cell-biology-cellcycle-skimage",
        "module": "cell_biology",
        "function": "quantify_cell_cycle_phases_from_microscopy",
        "kwargs": {"image_paths": ["a.png", "b.png"]},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "skimage absent",
    },
    {
        "id": "dependency-physiology-adc-nibabel",
        "module": "physiology",
        "function": "calculate_brain_adc_map",
        "kwargs": {"dwi_file_path": "dwi.nii.gz", "b_values": [0, 1000]},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "nibabel absent",
    },
    {
        "id": "dependency-physiology-ciliary-cv2",
        "module": "physiology",
        "function": "analyze_ciliary_beat_frequency",
        "kwargs": {"video_path": "video.avi"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2 absent",
    },
    {
        "id": "dependency-microbiology-anaerobic-matplotlib",
        "module": "microbiology",
        "function": "optimize_anaerobic_digestion_process",
        "kwargs": {
            "waste_characteristics": {"total_solids": 65.0, "volatile_solids": 45.0, "cod": 50000.0},
            "operational_parameters": {
                "hrt": (5, 20),
                "olr": (1, 5),
                "if_ratio": (0.5, 2),
                "temperature": (25, 45),
                "ph": (6, 8),
            },
        },
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "matplotlib/differential_evolution absent",
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "DependencyFailClosedOracleTests")
