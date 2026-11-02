#!/bin/bash
#SBATCH --job-name=mbstage2c2
#SBATCH --nodelist=cn6153
#SBATCH --account=trial
#SBATCH --partition=ft_test
#SBATCH --qos=normal
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem=4G
#SBATCH --time=00:15:00
set -euo pipefail
umask 077
REMOTE_ROOT="/vol8/home/hnyy_lc/model-bridge-stage2-candidate2-linux-20261103"
ZIP="$REMOTE_ROOT/stage2-candidate-2.zip"
MANIFEST="$REMOTE_ROOT/stage2-candidate-2-manifest.json"
DIFF="$REMOTE_ROOT/stage2-candidate-1-to-2-file-diff.json"
VERIFY="$REMOTE_ROOT/verify_manifest.py"
PYTHON="/vol8/home/hnyy_lc/model-bridge-stage2-deps-20261103/v3-run-7283299.z0EGrmKL/venv/bin/python"
EXPECTED_ZIP="3ff12b126e932f292fdbe1e3e021d0186580eabe010e6f7989fe82a03e19eabf"
EXPECTED_MANIFEST="0b573713ef67efd493fdeab289b5ef629b125e66b117d40d677f6ad29ae705e9"
EXPECTED_DIFF="8c34a4d6ef7e861e3f5a4482e60f3978b397ea18a190b32d346d3fa2fed4ce88"
[[ "${SLURM_JOB_ID:-}" =~ ^[0-9]+$ ]] || exit 80
JOB_ID="$SLURM_JOB_ID"
UID_NOW="$(id -u)"
[[ "$UID_NOW" != 0 ]] || exit 81
[[ -d "$REMOTE_ROOT" && ! -L "$REMOTE_ROOT" ]] || exit 82
[[ "$(readlink -e -- "$REMOTE_ROOT")" == "$REMOTE_ROOT" ]] || exit 83
[[ "$(stat -c %u -- "$REMOTE_ROOT")" == "$UID_NOW" ]] || exit 84
chmod 700 -- "$REMOTE_ROOT"
[[ -d "$REMOTE_ROOT/results" && ! -L "$REMOTE_ROOT/results" ]] || exit 85
[[ "$(readlink -e -- "$REMOTE_ROOT/results")" == "$REMOTE_ROOT/results" ]] || exit 86
[[ "$(stat -c %u -- "$REMOTE_ROOT/results")" == "$UID_NOW" ]] || exit 87
chmod 700 -- "$REMOTE_ROOT/results"
LOG="$REMOTE_ROOT/results/job-$JOB_ID.log"
STALE_STATUS=NONE
STALE_PARENT="$(readlink -e -- /tmp)"
[[ "$STALE_PARENT" == /tmp && ! -L /tmp ]] || exit 107
for OLD_RUN in /tmp/model-bridge-stage2-c2-7283311.*; do
  [[ -e "$OLD_RUN" || -L "$OLD_RUN" ]] || continue
  OLD_BASE="$(basename -- "$OLD_RUN")"
  [[ "$OLD_RUN" == "/tmp/$OLD_BASE" ]] || exit 108
  [[ "$OLD_BASE" =~ ^model-bridge-stage2-c2-7283311\.[A-Za-z0-9]{8}$ ]] || exit 109
  [[ -d "$OLD_RUN" && ! -L "$OLD_RUN" ]] || exit 110
  [[ "$(readlink -e -- "$OLD_RUN")" == "$OLD_RUN" ]] || exit 111
  [[ "$(stat -c %u -- "$OLD_RUN")" == "$UID_NOW" ]] || exit 112
  [[ "$(stat -c %a -- "$OLD_RUN")" == 700 ]] || exit 113
  rm -rf -- "$OLD_RUN"
  STALE_STATUS="REMOVED:$OLD_RUN"
done
SLURM_TMP="${SLURM_TMPDIR:-/tmp}"
[[ -d "$SLURM_TMP" && ! -L "$SLURM_TMP" ]] || exit 88
CANON_PARENT="$(cd -P -- "$SLURM_TMP" && pwd -P)"
[[ -n "$CANON_PARENT" && -d "$CANON_PARENT" && ! -L "$CANON_PARENT" ]] || exit 89
[[ "$(readlink -e -- "$CANON_PARENT")" == "$CANON_PARENT" ]] || exit 90
PARENT_UID="$(stat -c %u -- "$CANON_PARENT")"
PARENT_MODE="$(stat -c %a -- "$CANON_PARENT")"
if [[ "$PARENT_UID" != "$UID_NOW" ]]; then
  [[ "$CANON_PARENT" == /tmp ]] || exit 91
  (( (8#$PARENT_MODE & 01000) != 0 )) || exit 92
else
  (( (8#$PARENT_MODE & 0077) == 0 )) || exit 93
fi
RUN_ROOT="$(mktemp -d -- "$CANON_PARENT/model-bridge-stage2-c2-$JOB_ID.XXXXXXXX")"
cleanup() {
  set +e
  if [[ "${RUN_ROOT:-}" == "$CANON_PARENT/$(basename -- "${RUN_ROOT:-invalid}")" && "$(basename -- "${RUN_ROOT:-invalid}")" =~ ^model-bridge-stage2-c2-${JOB_ID}\.[A-Za-z0-9]{8}$ && -d "$RUN_ROOT" && ! -L "$RUN_ROOT" && "$(readlink -e -- "$RUN_ROOT")" == "$RUN_ROOT" && "$(stat -c %u -- "$RUN_ROOT")" == "$UID_NOW" && "$(stat -c %a -- "$RUN_ROOT")" == 700 ]]; then
    rm -rf -- "$RUN_ROOT"
    printf 'RUN_ROOT_REMOVED=%s\n' "$RUN_ROOT" >>"$REMOTE_ROOT/results/cleanup-$JOB_ID.txt"
  else
    printf 'RUN_ROOT_REMOVED=0\n' >>"$REMOTE_ROOT/results/cleanup-$JOB_ID.txt"
  fi
}
trap cleanup EXIT

RUN_BASE="$(basename -- "$RUN_ROOT")"
[[ "$RUN_ROOT" == "$CANON_PARENT/$RUN_BASE" ]] || exit 94
[[ "$RUN_BASE" =~ ^model-bridge-stage2-c2-${JOB_ID}\.[A-Za-z0-9]{8}$ ]] || exit 95
[[ -d "$RUN_ROOT" && ! -L "$RUN_ROOT" ]] || exit 96
[[ "$(readlink -e -- "$RUN_ROOT")" == "$RUN_ROOT" ]] || exit 97
[[ "$(stat -c %u -- "$RUN_ROOT")" == "$UID_NOW" ]] || exit 98
[[ "$(stat -c %a -- "$RUN_ROOT")" == 700 ]] || exit 99
SAFE_HOME="$RUN_ROOT/home"
SAFE_TMP="$RUN_ROOT/tmp"
mkdir -m 700 -- "$SAFE_HOME" "$SAFE_TMP"

printf 'JOB_ID=%s\nNODE=%s\nUID=%s\nSTALE_SCRATCH_STATUS=%s\nSLURM_TMP_CANON=%s\nRUN_ROOT=%s\nPYTHON=%s\n' "$JOB_ID" "$(hostname)" "$UID_NOW" "$STALE_STATUS" "$CANON_PARENT" "$RUN_ROOT" "$PYTHON" >"$LOG"
[[ -x "$PYTHON" ]] || { echo PRIVATE_PYTHON_MISSING >>"$LOG"; exit 103; }
ZIP_ACTUAL="$(sha256sum -- "$ZIP" | awk '{print $1}')"
MANIFEST_ACTUAL="$(sha256sum -- "$MANIFEST" | awk '{print $1}')"
DIFF_ACTUAL="$(sha256sum -- "$DIFF" | awk '{print $1}')"
printf 'ZIP_SHA256=%s\nMANIFEST_SHA256=%s\nDIFF_SHA256=%s\n' "$ZIP_ACTUAL" "$MANIFEST_ACTUAL" "$DIFF_ACTUAL" >>"$LOG"
[[ "$ZIP_ACTUAL" == "$EXPECTED_ZIP" ]] || { echo ZIP_HASH_MISMATCH >>"$LOG"; exit 104; }
[[ "$MANIFEST_ACTUAL" == "$EXPECTED_MANIFEST" ]] || { echo MANIFEST_HASH_MISMATCH >>"$LOG"; exit 105; }
[[ "$DIFF_ACTUAL" == "$EXPECTED_DIFF" ]] || { echo DIFF_HASH_MISMATCH >>"$LOG"; exit 106; }
env -i HOME="$SAFE_HOME" PATH="$(dirname "$PYTHON"):/usr/bin:/bin" TMPDIR="$SAFE_TMP" PYTHONDONTWRITEBYTECODE=1 PYTHONNOUSERSITE=1 "$PYTHON" -I -B -c 'import sys,importlib.metadata as md; print("PYTHON_VERSION="+sys.version.split()[0]); print("CRYPTOGRAPHY="+md.version("cryptography")); print("HTTPX="+md.version("httpx")); print("OPENAI="+md.version("openai")); print("LANGCHAIN_OPENAI="+md.version("langchain-openai"))' >>"$LOG"
mkdir -m 700 -- "$RUN_ROOT/bundle"
unzip -q "$ZIP" -d "$RUN_ROOT/bundle"
SOURCE="$RUN_ROOT/bundle/stage2-candidate-2"
env -i HOME="$SAFE_HOME" PATH="$(dirname "$PYTHON"):/usr/bin:/bin" TMPDIR="$SAFE_TMP" PYTHONDONTWRITEBYTECODE=1 PYTHONNOUSERSITE=1 "$PYTHON" -I -B "$VERIFY" "$SOURCE" "$MANIFEST" >"$REMOTE_ROOT/results/source-before-$JOB_ID.txt" 2>&1
printf 'SOURCE_BEFORE=PASS\n' >>"$LOG"
cd "$SOURCE"
printf 'TEST_COMMAND=python -B -m unittest discover -s tests -v\n' >>"$LOG"
set +e
env -i HOME="$SAFE_HOME" PATH="$(dirname "$PYTHON"):/usr/bin:/bin" TMPDIR="$SAFE_TMP" TMP="$SAFE_TMP" TEMP="$SAFE_TMP" PYTHONDONTWRITEBYTECODE=1 PYTHONNOUSERSITE=1 "$PYTHON" -B -m unittest discover -s tests -v >"$REMOTE_ROOT/results/tests-$JOB_ID.log" 2>&1
TEST_RC=$?
set -e
printf 'TEST_EXIT=%s\n' "$TEST_RC" >>"$LOG"
env -i HOME="$SAFE_HOME" PATH="$(dirname "$PYTHON"):/usr/bin:/bin" TMPDIR="$SAFE_TMP" PYTHONDONTWRITEBYTECODE=1 PYTHONNOUSERSITE=1 "$PYTHON" -I -B "$VERIFY" "$SOURCE" "$MANIFEST" >"$REMOTE_ROOT/results/source-after-$JOB_ID.txt" 2>&1
printf 'SOURCE_AFTER=PASS\n' >>"$LOG"
cat "$REMOTE_ROOT/results/tests-$JOB_ID.log" >>"$LOG"
exit "$TEST_RC"
