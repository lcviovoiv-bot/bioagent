#!/usr/bin/env bash
# Build a Biomni-like Python env for the A1 bwrap sandbox.
# Repo-only helper: operators must run this on the biomni-a1 host.
set -euo pipefail

DEST="${BIOGENIUS_A1_SANDBOX_ENV:-/opt/biomni-sandbox-env}"
PYTHON="${BIOGENIUS_A1_SANDBOX_PYTHON:-python3}"
HERE="$(cd "$(dirname "$0")" && pwd)"

mkdir -p "$DEST"
if ! "$PYTHON" -m pip --version >/dev/null 2>&1; then
  echo "python3 -m pip is required so the sandbox image has pip" >&2
  exit 1
fi
"$PYTHON" -m pip install --upgrade pip
"$PYTHON" -m pip install --target "$DEST" -r "$HERE/requirements.txt"
echo "Installed Biomni core Python packages into $DEST"
echo "Point BIOGENIUS_A1_SANDBOX_ENV at this directory and restart biomni-a1."
echo "R / Bioconductor (DESeq2, etc.) follow upstream biomni_env/install_r_packages.R."
