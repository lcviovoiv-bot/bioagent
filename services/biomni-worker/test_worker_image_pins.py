"""B2-1: pin checks for the worker-tools image definition (stdlib only).

The full upstream E1 environment (711 pins, ~13 GB, >10 h) cannot be built on a
workstation, so the *definition* is what CI and reviewers can verify without a
build host. This test fails if the image definition drifts from the pinned
upstream snapshot:

* base Python is the ``fixed_env.yml`` pin (3.11.13), not an unpinned tag;
* every package pin in the oracle layer appears verbatim in ``fixed_env.yml``;
* the image labels carry the date + upstream commit ``77488682``;
* no ``latest`` tag is used anywhere;
* the documentation keeps the honest "full layer not built" statement and the
  landed CI wiring (``ci-linux`` installs the pins and runs the oracle suites).

Run (no third-party package needed, works under ``python -B -S``):

    python -B -S services/biomni-worker/test_worker_image_pins.py
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
DOCKER_DIR = REPO / "services" / "biomni-worker" / "docker" / "worker-tools"
DOCKERFILE = DOCKER_DIR / "Dockerfile"
MIN_PINS = DOCKER_DIR / "requirements-oracle-min.txt"
CHEM_PINS = DOCKER_DIR / "requirements-oracle-chem.txt"
FULL_PINS = DOCKER_DIR / "requirements-oracle-a-batch.txt"
FIXED_ENV = REPO / "upstream" / "biomni" / "biomni_env" / "fixed_env.yml"
WORKER_ENV_DOC = REPO / "docs" / "biomni-tools" / "WORKER-ENV-20261109.md"
IMAGE_DOC = REPO / "docs" / "biomni-tools" / "WORKER-IMAGE-20261110.md"
CI_LINUX = REPO / ".github" / "workflows" / "ci-linux.yml"

UPSTREAM_COMMIT = "77488682d7f687486742a19f5177a1ea37cfb698"
PINNED_PYTHON = "3.11.13"
IMAGE_TAG = "biomni/biomni-tools:20261130-77488682-oracle"


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def requirement_pins(path: Path) -> dict[str, str]:
    pins: dict[str, str] = {}
    for line in read(path).splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        match = re.fullmatch(r"([A-Za-z0-9_.\-]+)==([0-9][^\s#]*)", line)
        if match:
            pins[match.group(1).lower()] = match.group(2)
    return pins


def fixed_env_pins() -> dict[str, str]:
    """Parse fixed_env.yml dependency entries into ``{lowercase-name: version}``."""
    pins: dict[str, str] = {}
    pattern = re.compile(r"^\s*-\s*([A-Za-z0-9_.\-]+)\s*(?:==?)\s*([^\s#]+)\s*$")
    for line in read(FIXED_ENV).splitlines():
        match = pattern.match(line)
        if match:
            pin = match.group(2)
            if re.match(r"^[0-9]", pin):  # version constraint, not a git/url/path
                pins[match.group(1).lower()] = pin
    return pins


CONDA_TO_PIP = {"matplotlib": "matplotlib-base"}


class WorkerImagePinsTests(unittest.TestCase):
    def test_base_python_matches_fixed_env_pin(self):
        text = read(DOCKERFILE)
        self.assertIn(f"FROM python:{PINNED_PYTHON}-slim-bookworm", text)
        fixed = read(FIXED_ENV)
        self.assertTrue(
            re.search(rf"(?m)^\s*-\s*python={re.escape(PINNED_PYTHON)}\s*$", fixed),
            "fixed_env.yml must pin python=" + PINNED_PYTHON,
        )
        self.assertIn(f"python={PINNED_PYTHON}", read(WORKER_ENV_DOC))

    def test_every_min_layer_pin_comes_from_fixed_env(self):
        fixed = fixed_env_pins()
        pins = requirement_pins(MIN_PINS)
        self.assertGreaterEqual(len(pins), 7, f"unexpectedly few oracle-layer pins: {pins}")
        for package, version in pins.items():
            upstream_name = CONDA_TO_PIP.get(package, package)
            self.assertIn(upstream_name, fixed, f"{package} has no fixed_env.yml pin")
            self.assertEqual(
                fixed[upstream_name],
                version,
                f"{package}=={version} differs from fixed_env.yml ({fixed[upstream_name]})",
            )

    def test_chem_layer_is_min_plus_the_pinned_rdkit(self):
        """STACK=chem must differ from min by exactly one pin, taken from fixed_env.

        The A1 runtime is a conda env built from fixed_env.yml, which pins
        rdkit==2025.3.5 (L608); the chem layer only mirrors that. If the chem
        file grew extra packages, the oracle would compare against a runtime
        nobody deploys.
        """
        min_pins = requirement_pins(MIN_PINS)
        chem_pins = requirement_pins(CHEM_PINS)
        self.assertEqual(
            set(chem_pins) - set(min_pins),
            {"rdkit"},
            f"chem layer must add only rdkit, got {sorted(set(chem_pins) - set(min_pins))}",
        )
        self.assertEqual(
            {name: version for name, version in chem_pins.items() if name != "rdkit"},
            min_pins,
            "chem layer must carry the min pins unchanged",
        )
        self.assertEqual(chem_pins["rdkit"], "2025.3.5")
        self.assertEqual(fixed_env_pins().get("rdkit"), "2025.3.5")

    def test_dockerfile_selects_the_chem_stack_and_guards_the_tag(self):
        text = read(DOCKERFILE)
        self.assertIn("requirements-oracle-${STACK}.txt", text)
        self.assertIn("ARG IMAGE_LAYER=oracle", text)
        # A chem build must not be recordable under the historical oracle tag.
        self.assertIn('if stack == "chem" and layer != "chem"', text)
        self.assertIn('BIOMNI_WORKER_STACK="${STACK}"', text)
        # The rdkit-dependent suite must be run explicitly for the chem stack.
        self.assertIn("test_chem_rdkit_oracle.py", text)

    def test_full_layer_spec_is_pinned_but_declared_unbuilt(self):
        pins = requirement_pins(FULL_PINS)
        self.assertGreaterEqual(len(pins), 25, f"full layer should declare the A-batch pins: {len(pins)}")
        fixed = fixed_env_pins()
        for package, version in pins.items():
            if package == "torch":
                continue  # installed from the CPU-only wheel index, documented in the file
            upstream_name = CONDA_TO_PIP.get(package, package)
            self.assertIn(upstream_name, fixed, f"full layer pin {package} has no fixed_env.yml pin")
            self.assertEqual(
                fixed[upstream_name],
                version,
                f"full layer pin {package}=={version} differs from fixed_env.yml ({fixed[upstream_name]})",
            )
        doc = read(IMAGE_DOC)
        # The doc is written in Chinese; accept either the Chinese or English wording.
        self.assertTrue(
            "未构建" in doc or "not built" in doc.lower(),
            "documentation must state the full layer was not built",
        )
        self.assertIn("711", doc, "documentation must cite the 711-pin full environment")
        self.assertIn("not built in this task", read(FULL_PINS).lower() + read(DOCKERFILE).lower())

    def test_image_labels_carry_date_and_upstream_commit(self):
        text = read(DOCKERFILE)
        self.assertIn(f"ARG UPSTREAM_COMMIT={UPSTREAM_COMMIT}", text)
        self.assertIn('LABEL biomni.upstream.biomni.commit="${UPSTREAM_COMMIT}"', text)
        self.assertIn("ARG IMAGE_DATE=20261130", text)
        # Tag is assembled from the three pinned build args; check the expansion form
        # and that every component (date, commit, layer) is present.
        self.assertIn(
            'B2_WORKER_IMAGE="biomni/biomni-tools:${IMAGE_DATE}-${UPSTREAM_COMMIT}-${IMAGE_LAYER}"',
            text,
        )
        tag_parts = IMAGE_TAG.split(":", 1)[1].split("-")
        self.assertEqual(tag_parts, ["20261130", "77488682", "oracle"])

    def test_no_floating_latest_tag(self):
        for path in (DOCKERFILE, IMAGE_DOC):
            self.assertNotRegex(read(path), r"biomni-tools:latest", f"{path.name} must not use :latest")

    def test_documentation_keeps_landed_ci_wiring_and_honest_scope(self):
        doc = read(IMAGE_DOC)
        self.assertIn(IMAGE_TAG, doc)
        self.assertIn(UPSTREAM_COMMIT[:12], doc)
        self.assertIn("python-suites", doc, "CI wiring must name the affected job")
        self.assertIn(".github/workflows", doc, "CI wiring must name the workflow file")
        # The doc must not claim a build that did not happen for the full layer.
        self.assertNotIn("full E1 image built", doc.lower())
        self.assertIn("requirements-oracle-min.txt", doc)

    def test_ci_linux_installs_the_pins_and_runs_every_oracle_suite(self):
        text = read(CI_LINUX)
        self.assertIn("python-suites:", text)
        self.assertIn('python -m venv "$oracle_env"', text)
        self.assertIn('"$oracle_env/bin/python" -m pip install', text)
        self.assertIn("requirements-oracle-min.txt", text)
        self.assertIn('export PYTHONPATH="$PWD/upstream/biomni"\n', text)
        self.assertIn("for suite in services/biomni-worker/test_oracle_*.py; do", text)
        self.assertIn('"$oracle_env/bin/python" -B "${suite}"', text)

if __name__ == "__main__":
    unittest.main(verbosity=2)
