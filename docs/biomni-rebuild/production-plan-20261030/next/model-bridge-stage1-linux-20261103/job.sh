#!/bin/bash
#SBATCH --job-name=mbstage1
#SBATCH --account=trial
#SBATCH --partition=ft_test
#SBATCH --qos=normal
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem=4G
#SBATCH --time=00:15:00
set -euo pipefail
REMOTE_ROOT="/vol8/home/hnyy_lc/model-bridge-stage1-linux-20261103"
ZIP="$REMOTE_ROOT/stage1-complete-bundle.zip"
MANIFEST="$REMOTE_ROOT/stage1-complete-manifest.json"
VERIFY="$REMOTE_ROOT/verify_manifest.py"
PYTHON="/vol8/home/hnyy_lc/model-bridge-crypto-20261103/v3-run-7283278.GYvLnLo1/venv/bin/python"
EXPECTED_ZIP="8a485fc24885c7326d33391a6a3b14a87c906c19454dd91d304f57bfdd35c7dd"
EXPECTED_MANIFEST="97d4dff89e44ccbb43a2c7cf3463d4f31a956cbcde61779d8bac0f1ccd48771d"
SLURM_TMP="${SLURM_TMPDIR:-/tmp}"
RUN_ROOT="$SLURM_TMP/model-bridge-stage1-$SLURM_JOB_ID"
SAFE_HOME="$RUN_ROOT/home"
SAFE_TMP="$RUN_ROOT/tmp"
mkdir -m 700 -p "$REMOTE_ROOT/results" "$RUN_ROOT" "$SAFE_HOME" "$SAFE_TMP"
chmod 700 "$REMOTE_ROOT" "$REMOTE_ROOT/results" "$RUN_ROOT" "$SAFE_HOME" "$SAFE_TMP"
cleanup() {
  set +e
  case "$RUN_ROOT" in "$SLURM_TMP/model-bridge-stage1-$SLURM_JOB_ID") [ -d "$RUN_ROOT" ] && rm -rf -- "$RUN_ROOT";; esac
  if [ ! -e "$RUN_ROOT" ]; then printf 'RUN_ROOT_REMOVED=%s\n' "$RUN_ROOT" >>"$REMOTE_ROOT/results/cleanup-$SLURM_JOB_ID.txt"; else printf 'RUN_ROOT_REMOVED=0\n' >>"$REMOTE_ROOT/results/cleanup-$SLURM_JOB_ID.txt"; fi
}
trap cleanup EXIT
LOG="$REMOTE_ROOT/results/job-$SLURM_JOB_ID.log"
printf 'JOB_ID=%s\nNODE=%s\nUID=%s\nPYTHON=%s\n' "$SLURM_JOB_ID" "$(hostname)" "$(id -u)" "$PYTHON" >"$LOG"
[ "$(id -u)" != 0 ] || { echo NONROOT_REQUIRED_BUT_ROOT >>"$LOG"; exit 90; }
[ -x "$PYTHON" ] || { echo PRIVATE_PYTHON_MISSING >>"$LOG"; exit 91; }
ZIP_ACTUAL="$(sha256sum "$ZIP" | awk '{print $1}')"
MANIFEST_ACTUAL="$(sha256sum "$MANIFEST" | awk '{print $1}')"
printf 'ZIP_SHA256=%s\nMANIFEST_SHA256=%s\n' "$ZIP_ACTUAL" "$MANIFEST_ACTUAL" >>"$LOG"
[ "$ZIP_ACTUAL" = "$EXPECTED_ZIP" ] || { echo ZIP_HASH_MISMATCH >>"$LOG"; exit 92; }
[ "$MANIFEST_ACTUAL" = "$EXPECTED_MANIFEST" ] || { echo MANIFEST_HASH_MISMATCH >>"$LOG"; exit 93; }
"$PYTHON" -B -c 'import sys,cryptography,cffi; print("PYTHON_VERSION="+sys.version.split()[0]); print("CRYPTOGRAPHY_VERSION="+cryptography.__version__); print("CFFI_VERSION="+cffi.__version__)' >>"$LOG"
mkdir -m 700 "$RUN_ROOT/bundle"
unzip -q "$ZIP" -d "$RUN_ROOT/bundle"
SOURCE="$RUN_ROOT/bundle/stage1-frozen"
"$PYTHON" -B "$VERIFY" "$SOURCE" "$MANIFEST" >"$REMOTE_ROOT/results/source-before-$SLURM_JOB_ID.txt" 2>&1
printf 'SOURCE_BEFORE=PASS\n' >>"$LOG"
cd "$SOURCE"
printf 'TEST_COMMAND=python -B -m unittest discover -s tests -v\n' >>"$LOG"
set +e
env -i HOME="$SAFE_HOME" PATH="$(dirname "$PYTHON"):/usr/bin:/bin" TMPDIR="$SAFE_TMP" TMP="$SAFE_TMP" TEMP="$SAFE_TMP" PYTHONDONTWRITEBYTECODE=1 PYTHONNOUSERSITE=1 "$PYTHON" -B -m unittest discover -s tests -v >"$REMOTE_ROOT/results/tests-$SLURM_JOB_ID.log" 2>&1
TEST_RC=$?
set -e
printf 'TEST_EXIT=%s\n' "$TEST_RC" >>"$LOG"
"$PYTHON" -B "$VERIFY" "$SOURCE" "$MANIFEST" >"$REMOTE_ROOT/results/source-after-$SLURM_JOB_ID.txt" 2>&1
printf 'SOURCE_AFTER=PASS\n' >>"$LOG"
cat "$REMOTE_ROOT/results/tests-$SLURM_JOB_ID.log" >>"$LOG"
exit "$TEST_RC"
