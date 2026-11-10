#!/usr/bin/env bash
# Host-side installer for biomni-a1. Installs:
#   1) core pip target tree at /opt/biomni-sandbox-env
#   2) extra bio_env.yml pip packages (best-effort)
#   3) R/Bioconductor via install_r_packages.R (addition vs original PR env)
# CLI tools (blast/samtools/bowtie2/bwa/bedtools/fastqc/trimmomatic/mafft)
# are expected to already be present via apt.
set -u
DEST="${BIOGENIUS_A1_SANDBOX_ENV:-/opt/biomni-sandbox-env}"
PYTHON="${BIOGENIUS_A1_SANDBOX_PYTHON:-python3}"
HERE="$(cd "$(dirname "$0")" && pwd)"
LOGDIR="${BIOGENIUS_A1_SANDBOX_LOGDIR:-/opt/r-packages-logs}"
mkdir -p "$DEST" "$LOGDIR"

# fs needs libuv (or USE_BUNDLED_LIBUV=1); nloptr needs cmake or libnlopt;
# textshaping needs harfbuzz/fribidi; units needs udunits2; s2 needs cmake.
export USE_BUNDLED_LIBUV="${USE_BUNDLED_LIBUV:-1}"
install_r_sysdeps() {
  if ! command -v sudo >/dev/null 2>&1; then
    echo "skip apt r-sysdeps (no sudo)"
    return 0
  fi
  if ! sudo -n true >/dev/null 2>&1; then
    echo "skip apt r-sysdeps (no passwordless sudo)"
    return 0
  fi
  if pgrep -x apt-get >/dev/null || pgrep -x apt >/dev/null || pgrep -x dpkg >/dev/null; then
    echo "waiting for existing apt/dpkg"
    while pgrep -x apt-get >/dev/null || pgrep -x apt >/dev/null || pgrep -x dpkg >/dev/null; do
      sleep 10
    done
  fi
  export DEBIAN_FRONTEND=noninteractive
  echo "=== apt r-sysdeps $(date -Is) ===" | tee -a "$LOGDIR/apt-r-deps.log"
  if sudo -n apt-get update && sudo -n apt-get install -y --no-install-recommends \
      cmake \
      libuv1-dev \
      libnlopt-dev \
      libharfbuzz-dev \
      libfribidi-dev \
      libcairo2-dev \
      libgit2-dev \
      libudunits2-dev \
      libgeos-dev \
      libproj-dev \
      libwebp-dev; then
    echo "APT_R_SYSDEPS_OK" | tee -a "$LOGDIR/apt-r-deps.log"
  else
    echo "APT_R_SYSDEPS_FAIL" | tee -a "$LOGDIR/apt-r-deps.log"
  fi
}
install_r_sysdeps

if ! "$PYTHON" -m pip --version >/dev/null 2>&1; then
  echo "python3 -m pip is required" >&2
  exit 1
fi

"$PYTHON" -m pip install --upgrade pip wheel setuptools
echo "=== core pip $(date -Is) ===" | tee -a "$LOGDIR/pip-core.log"
while pgrep -f "pip install --target $DEST -r" >/dev/null; do
  echo "waiting for in-flight core pip" | tee -a "$LOGDIR/pip-core.log"
  sleep 15
done
if [ -d "$DEST/pandas" ]; then
  echo "CORE_SKIPPED already present" | tee -a "$LOGDIR/pip-core.log"
else
  if ! "$PYTHON" -m pip install --target "$DEST" -r "$HERE/requirements.txt" 2>&1 | tee -a "$LOGDIR/pip-core.log"; then
    echo "CORE pip install failed" | tee -a "$LOGDIR/pip-core.log"
    exit 1
  fi
  echo "CORE_OK" | tee -a "$LOGDIR/pip-core.log"
fi

: > "$LOGDIR/pip-extra-failed.txt"

echo "=== R packages $(date -Is) ===" | tee "$LOGDIR/r-install.log"
R_PID=""
if command -v Rscript >/dev/null 2>&1; then
  sudo -n env USE_BUNDLED_LIBUV="${USE_BUNDLED_LIBUV}" Rscript "$HERE/install_r_packages.R" >>"$LOGDIR/r-install.log" 2>&1 &
  R_PID=$!
  echo "R_STARTED pid=$R_PID" | tee -a "$LOGDIR/r-install.log"
else
  echo "Rscript not found" | tee -a "$LOGDIR/r-install.log"
fi

echo "=== extra pip $(date -Is) ===" | tee "$LOGDIR/pip-extra.log"
while IFS= read -r pkg || [ -n "$pkg" ]; do
  case "$pkg" in
    ""|\#*) continue ;;
  esac
  echo "--- extra: $pkg ---" | tee -a "$LOGDIR/pip-extra.log"
  if "$PYTHON" -m pip install --target "$DEST" "$pkg" >>"$LOGDIR/pip-extra.log" 2>&1; then
    echo "EXTRA_OK $pkg" | tee -a "$LOGDIR/pip-extra.log"
  else
    echo "EXTRA_FAIL $pkg" | tee -a "$LOGDIR/pip-extra.log"
    echo "$pkg" >> "$LOGDIR/pip-extra-failed.txt"
  fi
done < "$HERE/requirements-bio-env.txt"

# pip --target may drop stdlib backports (e.g. dataclasses 0.6) into DEST.
# Those shadow the real stdlib when DEST is on PYTHONPATH and break pandas.
for shadow in dataclasses.py typing.py pathlib.py enum.py; do
  rm -f "$DEST/$shadow"
done
rm -rf "$DEST"/dataclasses-*.dist-info "$DEST"/typing-3* "$DEST"/pathlib-*.dist-info "$DEST"/enum34-*.dist-info

if [ -n "$R_PID" ]; then
  if wait "$R_PID"; then
    echo "R_INSTALL_DONE" | tee -a "$LOGDIR/r-install.log"
  else
    echo "R_INSTALL_FAILED" | tee -a "$LOGDIR/r-install.log"
  fi
fi

echo "DONE $(date -Is)"
