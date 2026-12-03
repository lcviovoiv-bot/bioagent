# Pinned Biomni worker-tools image (B2-1)
#
# Build from the repository root (the build context must contain `upstream/`):
#
#   docker build -f services/biomni-worker/docker/worker-tools/Dockerfile \
#     --build-arg STACK=min \
#     -t biomni/biomni-tools:20261130-77488682-oracle .
#
# `STACK=min` installs the exact pins the A-batch oracle suites need
# (requirements-oracle-min.txt). `STACK=a-batch` installs the declared full
# A-batch layer (requirements-oracle-a-batch.txt) - it has unresolved upstream
# pins and is documented as not built in docs/biomni-tools/WORKER-IMAGE-20261110.md.
#
# `STACK=chem` is the min layer plus `rdkit==2025.3.5`
# (requirements-oracle-chem.txt). It exists because the deployed A1 runtime is
# a conda env built from upstream fixed_env.yml, which pins that exact rdkit, so
# pharmacology.calculate_physicochemical_properties *does* run upstream-side.
# The chem layer therefore mirrors the runtime instead of forcing fail-closed
# parity. See docs/biomni-tools/WORKER-IMAGE-20261110.md §12.
#
# The tag scheme is required by the B2 plan: <date>-<upstream/biomni commit
# prefix>-<layer>. Never tag `latest`: CI must reference the pinned tag.

ARG STACK=min
FROM python:3.11.13-slim-bookworm

ARG STACK=min
# Baseline history: the 20261110 image was built against 400c1f366b96a35ca253e13c9b06c5076af41d65.
# The vendored tree moved to 77488682 on 2026-11-29 (see docs/biomni-parity/INCREMENT-20261129.md);
# this build arg follows it so the image label records the source actually vendored.
ARG UPSTREAM_COMMIT=77488682d7f687486742a19f5177a1ea37cfb698
ARG IMAGE_DATE=20261130
# Tag suffix. Historical min/a-batch builds used "oracle"; a chem build must
# pass --build-arg IMAGE_LAYER=chem, otherwise the build fails below so a chem
# image can never be recorded under the oracle tag.
ARG IMAGE_LAYER=oracle

LABEL org.opencontainers.image.title="biomni biomni worker tools (oracle layer)"
LABEL org.opencontainers.image.description="Pinned Python 3.11.13 environment for the WP4 A-batch oracle parity suites (B2)"
LABEL org.opencontainers.image.version="${IMAGE_DATE}-${UPSTREAM_COMMIT}"
LABEL biomni.upstream.biomni.commit="${UPSTREAM_COMMIT}"
LABEL biomni.worker.stack="${STACK}"

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/opt/biomni \
    BIOMNI_WORKER_STACK="${STACK}" \
    B2_WORKER_IMAGE="biomni/biomni-tools:${IMAGE_DATE}-${UPSTREAM_COMMIT}-${IMAGE_LAYER}"

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates procps \
 && rm -rf /var/lib/apt/lists/*

COPY services/biomni-worker/docker/worker-tools/requirements-oracle-${STACK}.txt /tmp/requirements.txt
RUN pip install --no-cache-dir --timeout 180 --retries 5 -r /tmp/requirements.txt

# Pinned upstream source, read-only, exactly the snapshot the oracle compares against.
COPY upstream/biomni /opt/biomni

# Fail the build if the environment drifted from the pins the oracle requires.
RUN python - <<'PY'
import importlib.metadata as metadata
import os
import sys

stack = os.environ.get("BIOMNI_WORKER_STACK", "min")
layer = os.environ.get("B2_WORKER_IMAGE", "").rsplit("-", 1)[-1]
if stack == "chem" and layer != "chem":
    raise SystemExit("STACK=chem requires --build-arg IMAGE_LAYER=chem")
if stack != "chem" and layer != "oracle":
    raise SystemExit(f"STACK={stack} builds the historical oracle tag, got {layer!r}")

expected = {
    "numpy": "2.1.0",
    "pandas": "2.3.1",
    "scipy": "1.15.0",
    "biopython": "1.85",
    "requests": "2.32.4",
    "beautifulsoup4": "4.13.4",
}
if stack == "chem":
    # fixed_env.yml L608; the A1 runtime env is built from the same file.
    expected["rdkit"] = "2025.3.5"
assert sys.version_info[:3] == (3, 11, 13), sys.version
for package, version in expected.items():
    actual = metadata.version(package)
    assert actual == version, f"{package} {actual} != pinned {version}"
import Bio, bs4, numpy, pandas, requests, scipy  # noqa: E401,F401
if stack == "chem":
    from rdkit import Chem

    assert Chem.MolFromSmiles("CCO") is not None
print("worker-tools oracle environment OK:", ", ".join(f"{k}=={v}" for k, v in expected.items()))
PY

WORKDIR /repo

# Default command: run the A-batch oracle suites from a mounted checkout.
#   docker run --rm -v "$PWD:/repo" biomni/biomni-tools:20261130-77488682-oracle
# The chem layer additionally runs test_chem_rdkit_oracle.py, which asserts the
# rdkit-dependent tool really executes (it is not part of the test_oracle_*
# glob on purpose: the min layer has no rdkit and must not skip it silently).
CMD ["sh", "-c", "cd /repo && suites='services/biomni-worker/test_oracle_*.py'; if [ \"$BIOMNI_WORKER_STACK\" = chem ]; then suites=\"$suites services/biomni-worker/test_chem_rdkit_oracle.py\"; fi; for f in $suites; do echo \"== $f\"; python -B \"$f\" || exit 1; done"]
