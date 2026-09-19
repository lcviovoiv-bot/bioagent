#!/usr/bin/env bash
# Install Biomni-E1 in an ln2 user account. No sudo or system paths are used.
# Requires ALL_PROXY to point to the temporary loopback SOCKS tunnel when ln2
# has no direct Internet route.
set -Eeuo pipefail

BIOMNI_ROOT="${BIOMNI_ROOT:-$HOME/biomni-e1}"
MAMBA_ROOT_PREFIX="${MAMBA_ROOT_PREFIX:-$BIOMNI_ROOT/mamba-root}"
BIOMNI_SOURCE_DIR="${BIOMNI_SOURCE_DIR:-$BIOMNI_ROOT/Biomni}"
BIOMNI_TOOLS_DIR="${BIOMNI_TOOLS_DIR:-$BIOMNI_ROOT/biomni-tools}"
BIOMNI_REF="${BIOMNI_REF:-400c1f366b96a35ca253e13c9b06c5076af41d65}"
LOG_DIR="$BIOMNI_ROOT/logs"
MICROMAMBA="$BIOMNI_ROOT/bin/micromamba"

mkdir -p "$BIOMNI_ROOT/bin" "$LOG_DIR"
exec > >(tee -a "$LOG_DIR/install-$(date +%Y%m%dT%H%M%SZ).log") 2>&1

echo "Biomni-E1 install started at $(date -u +%FT%TZ)"
echo "root=$BIOMNI_ROOT"
echo "source_ref=$BIOMNI_REF"
echo "arch=$(uname -m)"
echo "proxy_configured=$([[ -n ${ALL_PROXY:-} ]] && echo yes || echo no)"

if [[ ! -x "$MICROMAMBA" ]]; then
  echo "Downloading micromamba for linux-aarch64"
  curl --fail --location --retry 3 \
    "https://micro.mamba.pm/api/micromamba/linux-aarch64/latest" \
    | tar -xj -C "$BIOMNI_ROOT/bin" --strip-components=1 bin/micromamba
fi

export MAMBA_ROOT_PREFIX
export PATH="$BIOMNI_ROOT/bin:$PATH"
export MAMBA_EXE="$MICROMAMBA"
export MAMBA_ALWAYS_YES=true
export NON_INTERACTIVE=1

if [[ ! -f "$BIOMNI_SOURCE_DIR/pyproject.toml" ]]; then
  git clone https://github.com/snap-stanford/Biomni.git "$BIOMNI_SOURCE_DIR"
fi
if [[ -d "$BIOMNI_SOURCE_DIR/.git" ]]; then
  if ! git -C "$BIOMNI_SOURCE_DIR" rev-parse --verify --quiet "${BIOMNI_REF}^{commit}" >/dev/null; then
    git -C "$BIOMNI_SOURCE_DIR" fetch --depth 1 origin "$BIOMNI_REF"
  fi
  git -C "$BIOMNI_SOURCE_DIR" checkout --detach "$BIOMNI_REF"
else
  echo "Using an upstream Biomni source snapshot supplied with BioGenius."
fi

cd "$BIOMNI_SOURCE_DIR/biomni_env"

# The upstream setup script also downloads Linux x86_64-only CLI binaries via
# wget. Install its three declared environment layers directly instead so an
# aarch64 node gets Conda-native packages where available. Any unavailable
# package remains recorded as unsupported, never silently substituted.
#
# PySocks must exist before the upstream pip dependencies can use ALL_PROXY.
# Bootstrap it from Conda first, then apply the complete upstream YAML.
if [[ ! -d "$MAMBA_ROOT_PREFIX/envs/biomni_e1" ]]; then
  "$MICROMAMBA" create -n biomni_e1 python=3.11 pip pysocks --yes
else
  "$MICROMAMBA" install -n biomni_e1 pysocks --yes
fi
"$MICROMAMBA" env update -n biomni_e1 -f environment.yml --yes
"$MICROMAMBA" env update -n biomni_e1 -f bio_env.yml --yes
"$MICROMAMBA" env update -n biomni_e1 -f r_packages.yml --yes

UNSUPPORTED_LOG="$LOG_DIR/aarch64-unsupported-tools.txt"
: > "$UNSUPPORTED_LOG"
# Keep FastQC explicit even though bio_env.yml declares it.  This makes the
# user-facing RNA-seq prerequisites visible in the transaction and prevents a
# later YAML edit from silently removing it.
for package in fastp fastqc hisat2 subread star multiqc; do
  if ! "$MICROMAMBA" install -n biomni_e1 -c conda-forge -c bioconda "$package" --yes; then
    echo "$package" >> "$UNSUPPORTED_LOG"
  fi
done

missing_required=()
for executable in fastp fastqc STAR featureCounts; do
  if [[ ! -x "$MAMBA_ROOT_PREFIX/envs/biomni_e1/bin/$executable" ]]; then
    missing_required+=("$executable")
  fi
done
if ((${#missing_required[@]} > 0)); then
  printf 'Missing required RNA-seq executables: %s\n' "${missing_required[*]}" >&2
  exit 1
fi

"$MICROMAMBA" run -n biomni_e1 python -m pip install --upgrade \
  "$BIOMNI_SOURCE_DIR"
"$MICROMAMBA" run -n biomni_e1 python - <<'PY'
import platform
import biomni

print(f"biomni={getattr(biomni, '__version__', 'installed')}")
print(f"python_arch={platform.machine()}")
PY

cat > "$BIOMNI_ROOT/INSTALL_MANIFEST.txt" <<EOF
source=https://github.com/snap-stanford/Biomni.git
commit=$BIOMNI_REF
architecture=$(uname -m)
installed_at=$(date -u +%FT%TZ)
tools_dir=$BIOMNI_TOOLS_DIR
mamba_root=$MAMBA_ROOT_PREFIX
unsupported_tools_log=$UNSUPPORTED_LOG
EOF

echo "Biomni-E1 environment installation completed at $(date -u +%FT%TZ)"
