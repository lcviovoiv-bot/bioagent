# Pinned Biomni worker-tools image (B2-1)
#
# Build from the repository root (the build context must contain `upstream/`):
#
#   docker build -f services/biomni-worker/docker/worker-tools/Dockerfile \
#     --build-arg STACK=min \
#     -t biogenius/biomni-tools:20261110-400c1f36-oracle .
#
# `STACK=min` installs the exact pins the A-batch oracle suites need
# (requirements-oracle-min.txt). `STACK=a-batch` installs the declared full
# A-batch layer (requirements-oracle-a-batch.txt) - it has unresolved upstream
# pins and is documented as not built in docs/biomni-tools/WORKER-IMAGE-20261110.md.
#
# The tag scheme is required by the B2 plan: <date>-<upstream/biomni commit
# prefix>-<layer>. Never tag `latest`: CI must reference the pinned tag.

ARG STACK=min
FROM python:3.11.13-slim-bookworm

ARG STACK=min
ARG UPSTREAM_COMMIT=400c1f366b96a35ca253e13c9b06c5076af41d65
ARG IMAGE_DATE=20261110

LABEL org.opencontainers.image.title="biogenius biomni worker tools (oracle layer)"
LABEL org.opencontainers.image.description="Pinned Python 3.11.13 environment for the WP4 A-batch oracle parity suites (B2)"
LABEL org.opencontainers.image.version="${IMAGE_DATE}-${UPSTREAM_COMMIT}"
LABEL biogenius.upstream.biomni.commit="${UPSTREAM_COMMIT}"
LABEL biogenius.worker.stack="${STACK}"

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/opt/biomni \
    B2_WORKER_IMAGE="biogenius/biomni-tools:${IMAGE_DATE}-${UPSTREAM_COMMIT}-oracle"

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
import sys

expected = {
    "numpy": "2.1.0",
    "pandas": "2.3.1",
    "scipy": "1.15.0",
    "biopython": "1.85",
    "requests": "2.32.4",
    "beautifulsoup4": "4.13.4",
}
assert sys.version_info[:3] == (3, 11, 13), sys.version
for package, version in expected.items():
    actual = metadata.version(package)
    assert actual == version, f"{package} {actual} != pinned {version}"
import Bio, bs4, numpy, pandas, requests, scipy  # noqa: E401,F401
print("worker-tools oracle environment OK:", ", ".join(f"{k}=={v}" for k, v in expected.items()))
PY

WORKDIR /repo

# Default command: run the A-batch oracle suites from a mounted checkout.
#   docker run --rm -v "$PWD:/repo" biogenius/biomni-tools:20261110-400c1f36-oracle
CMD ["sh", "-c", "cd /repo && for f in services/biomni-worker/test_oracle_*.py; do echo \"== $f\"; python -B \"$f\" || exit 1; done"]
