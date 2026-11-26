"""Chemistry oracle: rdkit is installed, so the rdkit tool must really run.

This suite is the counterweight to ``test_oracle_dependency_fail_closed.py``.
That suite proves "both sides raise ModuleNotFoundError" in the min layer; this
one proves the opposite end state — on a runtime that ships the pinned rdkit,
``pharmacology.calculate_physicochemical_properties`` returns a real, identical
result on both the pinned upstream body and ``offline_tools.py``.

It is deliberately **not** named ``test_oracle_*.py``:

* the min layer (``requirements-oracle-min.txt``) has no rdkit, and a suite that
  silently skipped there would be a false green;
* the chem layer (``requirements-oracle-chem.txt``) runs it explicitly via the
  image CMD, and the first test fails loudly if rdkit is missing.

Run inside the chem image:

    python -B services/biomni-worker/test_chem_rdkit_oracle.py

Why rdkit is expected at all: the deployed A1 runtime is the ``biomni_e1``
conda env built from ``upstream/biomni/biomni_env/fixed_env.yml``, which pins
``rdkit==2025.3.5`` (L608). See docs/biomni-tools/WORKER-IMAGE-20261110.md §12.
"""

from __future__ import annotations

import sys
import unittest
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import oracle_support as oracle  # noqa: E402

PINNED_RDKIT = "2025.3.5"

CASES = [
    {
        "id": "chemistry-physicochemical-rdkit-ethanol",
        "module": "pharmacology",
        "function": "calculate_physicochemical_properties",
        "kwargs": {"smiles_string": "CCO"},
        "parity": "exact",
        "note": "Real rdkit descriptor table + CSV write; log compared byte for byte",
    },
    {
        "id": "chemistry-physicochemical-rdkit-invalid-smiles",
        "module": "pharmacology",
        "function": "calculate_physicochemical_properties",
        "kwargs": {"smiles_string": "not-a-smiles"},
        "parity": "exact",
        "note": "Invalid SMILES: upstream returns its own ERROR string instead of raising",
    },
]


class RdkitLayerTests(unittest.TestCase):
    """Assert the layer is what it claims to be before trusting any parity result."""

    def test_pinned_rdkit_is_installed(self):
        try:
            installed = version("rdkit")
        except PackageNotFoundError:  # pragma: no cover - min layer
            self.fail(
                "rdkit is not installed: run this suite in the STACK=chem image "
                "(requirements-oracle-chem.txt), never in the min layer"
            )
        self.assertEqual(
            installed,
            PINNED_RDKIT,
            f"rdkit {installed} != fixed_env.yml L608 pin {PINNED_RDKIT}",
        )

    def test_csv_artifact_matches_upstream_byte_for_byte(self):
        """The returned log names a CSV; its contents must also be identical."""
        upstream = oracle.load_upstream_module("pharmacology")
        mirror = oracle.load_mirror()
        contents = []
        for module in (upstream, mirror):
            with oracle.in_temp_cwd():
                module.calculate_physicochemical_properties("CCO")
                contents.append(Path("physicochemical_properties.csv").read_bytes())
        self.assertEqual(contents[0], contents[1])
        self.assertTrue(contents[0].startswith(b"Property,Value\r\n"))
        self.assertIn(b"Molecular Weight,46.07", contents[0])


def main() -> None:
    loader = unittest.defaultTestLoader
    suite = unittest.TestSuite()
    suite.addTests(
        loader.loadTestsFromTestCase(
            oracle.make_oracle_tests(CASES, "ChemRdkitOracleTests")
        )
    )
    suite.addTests(loader.loadTestsFromTestCase(RdkitLayerTests))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    sys.exit(0 if result.wasSuccessful() else 1)


if __name__ == "__main__":
    main()
