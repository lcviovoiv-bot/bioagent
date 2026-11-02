#!/bin/bash
#SBATCH --job-name=a1importv2
#SBATCH --account=trial
#SBATCH --partition=ft_test
#SBATCH --qos=normal
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem=4G
#SBATCH --time=00:30:00
set -euo pipefail
umask 077
INPUT=/vol8/home/hnyy_lc/a1-controller-import-linux-20261103/v2-input
PARENT=/vol8/home/hnyy_lc/a1-controller-import-linux-20261103
BASE=/vol8/home/hnyy_lc/.local/share/uv/python/cpython-3.11.18-linux-aarch64-gnu/bin/python3.11
[[ ${SLURM_JOB_ID:-} =~ ^[0-9]+$ ]] || exit 90
[[ $(id -u) != 0 && -x "$BASE" && -d "$INPUT" && ! -L "$INPUT" ]] || exit 91
for cmd in realpath mktemp sha256sum unzip stat; do command -v "$cmd" >/dev/null; done
[[ $(realpath "$PARENT") == "$PARENT" ]] || exit 92
cd "$INPUT"
sha256sum -c inputs-v2.sha256
TMP_PARENT=$(realpath -e -- "${SLURM_TMPDIR:-/tmp}")
[[ "$TMP_PARENT" == /* && "$TMP_PARENT" != / && -d "$TMP_PARENT" && -w "$TMP_PARENT" ]] || exit 93
SCRATCH=$(mktemp -d "$TMP_PARENT/a1import-v2-${SLURM_JOB_ID}.XXXXXXXX")
cleanup() {
    local rc=$?
    trap - EXIT
    if [[ "$SCRATCH" == "$TMP_PARENT/a1import-v2-${SLURM_JOB_ID}."* && ! -L "$SCRATCH" && -d "$SCRATCH" && $(realpath -e "$SCRATCH") == "$SCRATCH" && $(stat -c %u "$SCRATCH") == "$(id -u)" ]]; then
        rm -rf -- "$SCRATCH"
        printf 'SCRATCH_REMOVED=%s\n' "$SCRATCH"
    else
        printf 'SCRATCH_CLEANUP_REFUSED=%s\n' "$SCRATCH"
    fi
    printf 'FINAL_EXIT=%s\n' "$rc"
    exit "$rc"
}
trap cleanup EXIT
RUN=$(mktemp -d "$PARENT/v2-run-${SLURM_JOB_ID}.XXXXXXXX")
echo "RUN_ROOT=$RUN"
mkdir "$SCRATCH/home" "$SCRATCH/tmp" "$SCRATCH/cache" "$SCRATCH/empty" "$RUN/wheels" "$RUN/freeze"
runpy() {
    env -i HOME="$SCRATCH/home" PATH=/usr/bin:/bin TMPDIR="$SCRATCH/tmp" TMP="$SCRATCH/tmp" TEMP="$SCRATCH/tmp" PIP_CACHE_DIR="$SCRATCH/cache" PIP_CONFIG_FILE=/dev/null PIP_INDEX_URL=https://pypi.org/simple PYTHONDONTWRITEBYTECODE=1 PYTHONNOUSERSITE=1 "$@"
}
exec > >(tee "$RUN/job.log") 2>&1
echo STAGE=BASE_PREFLIGHT
runpy "$BASE" -I -B -c 'import venv, ensurepip, ssl, sys; print(sys.version); print(ensurepip.version()); print(ssl.OPENSSL_VERSION)'
unzip -q "$INPUT/source-freeze.zip" -d "$RUN/freeze"
runpy "$BASE" -I -B "$INPUT/verify_remote_source.py" "$RUN/freeze"
echo STAGE=CREATE_PRIVATE_VENV
runpy "$BASE" -I -B -m venv --without-pip "$RUN/venv"
PY="$RUN/venv/bin/python"
runpy "$PY" -I -B -c 'import sys,pathlib; expected=pathlib.Path(sys.argv[1]); assert pathlib.Path(sys.prefix)==expected; assert sys.prefix != sys.base_prefix; assert "include-system-site-packages = false" in (expected/"pyvenv.cfg").read_text(); print(sys.prefix)' "$RUN/venv"
runpy "$PY" -I -B -m ensurepip
runpy "$PY" -I -B -c 'import pip,sys,pathlib; assert pathlib.Path(pip.__file__).is_relative_to(pathlib.Path(sys.prefix)); print(pip.__file__)'
runpy "$PY" -I -B -m pip --version
cd "$SCRATCH/empty"
echo STAGE=RESOLVE_LINUX_WHEELS
runpy "$PY" -I -B -m pip install --disable-pip-version-check --no-input --dry-run --ignore-installed --only-binary=:all: --report "$RUN/resolver-report.json" -r "$INPUT/requirements.in" -c "$INPUT/linux-constraints.txt"
runpy "$PY" -I -B "$INPUT/lock-report-v2.py" "$RUN/resolver-report.json" "$RUN/linux-requirements.lock"
echo STAGE=DOWNLOAD_HASH_LOCKED_WHEELS
runpy "$PY" -I -B -m pip download --disable-pip-version-check --no-input --only-binary=:all: --require-hashes --dest "$RUN/wheels" -r "$RUN/linux-requirements.lock"
echo STAGE=INSTALL_PRIVATE_VENV
runpy "$PY" -I -B -m pip install --disable-pip-version-check --no-input --no-index --find-links "$RUN/wheels" --only-binary=:all: --require-hashes -r "$RUN/linux-requirements.lock"
echo STAGE=PIP_CHECK
runpy "$PY" -I -B -m pip check
runpy "$PY" -I -B -m pip freeze --all > "$RUN/installed.txt"
echo STAGE=REAL_LOCKED_A1_IMPORT
runpy "$PY" -I -B "$INPUT/verify-import-v2.py" "$RUN/freeze" "$RUN/import-result.json"
sha256sum "$RUN/linux-requirements.lock" "$RUN"/wheels/*.whl > "$RUN/artifact-hashes.txt"
echo RESULT=PASS
