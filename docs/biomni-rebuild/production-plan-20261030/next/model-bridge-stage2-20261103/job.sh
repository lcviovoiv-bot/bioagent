#!/bin/bash
#SBATCH --job-name=mbstage2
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
REMOTE_ROOT="/vol8/home/hnyy_lc/model-bridge-stage2-linux-20261103"
ZIP="$REMOTE_ROOT/stage2-candidate-1.zip"
MANIFEST="$REMOTE_ROOT/stage2-candidate-1-manifest.json"
VERIFY="$REMOTE_ROOT/verify_manifest.py"
PYTHON="/vol8/home/hnyy_lc/model-bridge-stage2-deps-20261103/v3-run-7283299.z0EGrmKL/venv/bin/python"
EXPECTED_ZIP="bcadae9b03dbf19ee453bfd627761c30005a0e87acb3f9b7e7d4d5c568995d14"
EXPECTED_MANIFEST="0c897723a87aab0334188347cea8c8b9a2c3db6c87dc8ed1c30e440e803e65d4"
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
RUN_ROOT="$(mktemp -d -- "$CANON_PARENT/model-bridge-stage2-$JOB_ID.XXXXXXXX")"
cleanup() {
  set +e
  if [[ "${RUN_ROOT:-}" == "$CANON_PARENT/$(basename -- "${RUN_ROOT:-invalid}")" && "$(basename -- "${RUN_ROOT:-invalid}")" =~ ^model-bridge-stage2-${JOB_ID}\.[A-Za-z0-9]{8}$ && -d "$RUN_ROOT" && ! -L "$RUN_ROOT" && "$(readlink -e -- "$RUN_ROOT")" == "$RUN_ROOT" && "$(stat -c %u -- "$RUN_ROOT")" == "$UID_NOW" && "$(stat -c %a -- "$RUN_ROOT")" == 700 ]]; then
    rm -rf -- "$RUN_ROOT"
    printf 'RUN_ROOT_REMOVED=%s\n' "$RUN_ROOT" >>"$REMOTE_ROOT/results/cleanup-$JOB_ID.txt"
  else
    printf 'RUN_ROOT_REMOVED=0\n' >>"$REMOTE_ROOT/results/cleanup-$JOB_ID.txt"
  fi
}
trap cleanup EXIT

RUN_BASE="$(basename -- "$RUN_ROOT")"
[[ "$RUN_ROOT" == "$CANON_PARENT/$RUN_BASE" ]] || exit 94
[[ "$RUN_BASE" =~ ^model-bridge-stage2-${JOB_ID}\.[A-Za-z0-9]{8}$ ]] || exit 95
[[ -d "$RUN_ROOT" && ! -L "$RUN_ROOT" ]] || exit 96
[[ "$(readlink -e -- "$RUN_ROOT")" == "$RUN_ROOT" ]] || exit 97
[[ "$(stat -c %u -- "$RUN_ROOT")" == "$UID_NOW" ]] || exit 98
[[ "$(stat -c %a -- "$RUN_ROOT")" == 700 ]] || exit 99
SAFE_HOME="$RUN_ROOT/home"
SAFE_TMP="$RUN_ROOT/tmp"
mkdir -m 700 -- "$SAFE_HOME" "$SAFE_TMP"

printf 'JOB_ID=%s\nNODE=%s\nUID=%s\nSLURM_TMP_CANON=%s\nRUN_ROOT=%s\nPYTHON=%s\n' "$JOB_ID" "$(hostname)" "$UID_NOW" "$CANON_PARENT" "$RUN_ROOT" "$PYTHON" >"$LOG"
[[ -x "$PYTHON" ]] || { echo PRIVATE_PYTHON_MISSING >>"$LOG"; exit 103; }
ZIP_ACTUAL="$(sha256sum -- "$ZIP" | awk '{print $1}')"
MANIFEST_ACTUAL="$(sha256sum -- "$MANIFEST" | awk '{print $1}')"
printf 'ZIP_SHA256=%s\nMANIFEST_SHA256=%s\n' "$ZIP_ACTUAL" "$MANIFEST_ACTUAL" >>"$LOG"
[[ "$ZIP_ACTUAL" == "$EXPECTED_ZIP" ]] || { echo ZIP_HASH_MISMATCH >>"$LOG"; exit 104; }
[[ "$MANIFEST_ACTUAL" == "$EXPECTED_MANIFEST" ]] || { echo MANIFEST_HASH_MISMATCH >>"$LOG"; exit 105; }
env -i HOME="$SAFE_HOME" PATH="$(dirname "$PYTHON"):/usr/bin:/bin" TMPDIR="$SAFE_TMP" PYTHONDONTWRITEBYTECODE=1 PYTHONNOUSERSITE=1 "$PYTHON" -I -B -c 'import sys,importlib.metadata as md; print("PYTHON_VERSION="+sys.version.split()[0]); print("CRYPTOGRAPHY="+md.version("cryptography")); print("HTTPX="+md.version("httpx")); print("OPENAI="+md.version("openai")); print("LANGCHAIN_OPENAI="+md.version("langchain-openai"))' >>"$LOG"
mkdir -m 700 -- "$RUN_ROOT/bundle"
unzip -q "$ZIP" -d "$RUN_ROOT/bundle"
SOURCE="$RUN_ROOT/bundle/stage2-candidate-1"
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
