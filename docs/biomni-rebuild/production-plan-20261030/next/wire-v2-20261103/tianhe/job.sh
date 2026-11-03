#!/bin/bash
#SBATCH --job-name=a1wirev2
#SBATCH --account=trial
#SBATCH --partition=ft_test
#SBATCH --qos=normal
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem=4G
#SBATCH --time=00:15:00
set -euo pipefail
REMOTE_ROOT="$HOME/a1-docker-wire-linux-v2-20261103"
RESULTS="$REMOTE_ROOT/results"
ARCHIVE="$REMOTE_ROOT/wire-gate-v2.zip"
SOURCE="$REMOTE_ROOT/source"
PYTHON="$HOME/a1-venv/bin/python3.11"
PYTHON_HOME="$HOME/a1-venv/bin"
SLURM_TMP="${SLURM_TMPDIR:-/tmp}"
RUN_ROOT="$SLURM_TMP/a1-docker-wire-linux-v2-${SLURM_JOB_ID}"
NODE_SOURCE="$RUN_ROOT/source"
TEST_HOME="$RUN_ROOT/home"
TEST_TMP="$RUN_ROOT/tmp"
EXPECTED_ZIP_SHA256="adc9b937f0b8097a3af55243244d214080dd72806f7e8094314042cc2ea54e41"
mkdir -m 700 -p "$RESULTS" "$RUN_ROOT" "$TEST_HOME" "$TEST_TMP"
chmod 700 "$REMOTE_ROOT" "$RESULTS" "$RUN_ROOT" "$TEST_HOME" "$TEST_TMP"
cleanup() {
  set +e
  if [[ "$RUN_ROOT" == "$SLURM_TMP/a1-docker-wire-linux-v2-${SLURM_JOB_ID}" && "$RUN_ROOT" != "$SLURM_TMP" && -d "$RUN_ROOT" ]]; then rm -rf -- "$RUN_ROOT"; fi
  if [ ! -e "$RUN_ROOT" ]; then printf 'RUN_ROOT_REMOVED=%s\n' "$RUN_ROOT" >>"$RESULTS/cleanup-${SLURM_JOB_ID}.txt"; else printf 'RUN_ROOT_REMOVED=0\n' >>"$RESULTS/cleanup-${SLURM_JOB_ID}.txt"; fi
}
trap cleanup EXIT
printf 'JOB_ID=%s\nNODE=%s\nSLURM_TMPDIR=%s\nRUN_ROOT=%s\nUID=%s\nPYTHON=%s\n' "$SLURM_JOB_ID" "$(hostname)" "$SLURM_TMP" "$RUN_ROOT" "$(id -u)" "$PYTHON" >"$RESULTS/runtime-${SLURM_JOB_ID}.txt"
if [ "$(id -u)" = 0 ]; then echo 'NONROOT_REQUIRED_BUT_ROOT' >>"$RESULTS/runtime-${SLURM_JOB_ID}.txt"; exit 90; fi
printf 'ZIP_EXPECTED_SHA256=%s\n' "$EXPECTED_ZIP_SHA256" >>"$RESULTS/runtime-${SLURM_JOB_ID}.txt"
ACTUAL_ZIP_SHA256="$(sha256sum "$ARCHIVE" | awk '{print $1}')"
printf 'ZIP_ACTUAL_SHA256=%s\n' "$ACTUAL_ZIP_SHA256" >>"$RESULTS/runtime-${SLURM_JOB_ID}.txt"
if [ "$ACTUAL_ZIP_SHA256" != "$EXPECTED_ZIP_SHA256" ]; then echo 'ZIP_HASH_MISMATCH' >>"$RESULTS/runtime-${SLURM_JOB_ID}.txt"; exit 91; fi
if [ ! -x "$PYTHON" ]; then echo 'ACCOUNT_PYTHON_MISSING' >>"$RESULTS/runtime-${SLURM_JOB_ID}.txt"; exit 92; fi
"$PYTHON" -B -c 'import os,sys,unittest,socket,sqlite3,tempfile,subprocess; print("PYTHON_VERSION="+sys.version.split()[0]); print("PYTHON_EXECUTABLE="+sys.executable); print("UID="+str(os.geteuid())); print("STDLIB_PREFLIGHT=OK"); raise SystemExit(0 if os.geteuid()!=0 and sys.version_info >= (3,10) else 1)' >"$RESULTS/python-preflight-${SLURM_JOB_ID}.txt" 2>&1
mkdir -m 700 "$SOURCE"
unzip -q "$ARCHIVE" -d "$SOURCE"
set +e
"$PYTHON" -B "$REMOTE_ROOT/verify_manifest.py" "$SOURCE/manifest.json" "$SOURCE" >"$RESULTS/remote-source-preflight-${SLURM_JOB_ID}.txt" 2>&1
MANIFEST_RC=$?
set -e
if [ "$MANIFEST_RC" -ne 0 ]; then echo 'SOURCE_MANIFEST_PREFLIGHT_FAILED' >>"$RESULTS/runtime-${SLURM_JOB_ID}.txt"; exit 93; fi
cp -a "$SOURCE/." "$NODE_SOURCE/"
set +e
"$PYTHON" -B "$REMOTE_ROOT/verify_manifest.py" "$NODE_SOURCE/manifest.json" "$NODE_SOURCE" >"$RESULTS/node-source-preflight-${SLURM_JOB_ID}.txt" 2>&1
NODE_PRE_RC=$?
set -e
if [ "$NODE_PRE_RC" -ne 0 ]; then echo 'NODE_SOURCE_PREFLIGHT_FAILED' >>"$RESULTS/runtime-${SLURM_JOB_ID}.txt"; exit 94; fi
printf 'SOURCE_MANIFEST_SHA256=%s\nSOURCE_FILES=145\n' "$(sha256sum "$SOURCE/manifest.json" | awk '{print $1}')" >>"$RESULTS/runtime-${SLURM_JOB_ID}.txt"
printf 'COMMAND=python3 -m unittest discover -s tests -p test_a1_docker_wire_linux.py -v\nCWD=%s\n' "$NODE_SOURCE" >"$RESULTS/test-command-${SLURM_JOB_ID}.txt"
printf 'HOME=NODE_LOCAL_PRIVATE\nTMPDIR=NODE_LOCAL_PRIVATE\nPATH=ACCOUNT_PYTHON_PLUS_SYSTEM_ALLOWLIST\nPYTHONDONTWRITEBYTECODE=1\nPYTHONNOUSERSITE=1\nNETWORK_CREDENTIAL_ENV=NOT_INHERITED\n' >"$RESULTS/test-environment-${SLURM_JOB_ID}.txt"
set +e
(cd "$NODE_SOURCE" && env -i "HOME=$TEST_HOME" "PATH=$PYTHON_HOME:/usr/bin:/bin" "TMPDIR=$TEST_TMP" "TMP=$TEST_TMP" "TEMP=$TEST_TMP" "PYTHONNOUSERSITE=1" "PYTHONDONTWRITEBYTECODE=1" python3 -m unittest discover -s tests -p test_a1_docker_wire_linux.py -v) >"$RESULTS/test_a1_docker_wire_linux-${SLURM_JOB_ID}.log" 2>&1
TEST_RC=$?
set -e
printf 'TEST_EXIT=%s\n' "$TEST_RC" >>"$RESULTS/runtime-${SLURM_JOB_ID}.txt"
set +e
"$PYTHON" -B "$REMOTE_ROOT/verify_manifest.py" "$NODE_SOURCE/manifest.json" "$NODE_SOURCE" >"$RESULTS/node-source-postflight-${SLURM_JOB_ID}.txt" 2>&1
POST_NODE_RC=$?
"$PYTHON" -B "$REMOTE_ROOT/verify_manifest.py" "$SOURCE/manifest.json" "$SOURCE" >"$RESULTS/remote-source-postflight-${SLURM_JOB_ID}.txt" 2>&1
POST_REMOTE_RC=$?
set -e
printf 'NODE_SOURCE_POSTFLIGHT_EXIT=%s\nREMOTE_SOURCE_POSTFLIGHT_EXIT=%s\n' "$POST_NODE_RC" "$POST_REMOTE_RC" >>"$RESULTS/runtime-${SLURM_JOB_ID}.txt"
cat "$RESULTS/runtime-${SLURM_JOB_ID}.txt"
cat "$RESULTS/test_a1_docker_wire_linux-${SLURM_JOB_ID}.log"
if [ "$TEST_RC" -ne 0 ] || [ "$POST_NODE_RC" -ne 0 ] || [ "$POST_REMOTE_RC" -ne 0 ]; then exit 1; fi