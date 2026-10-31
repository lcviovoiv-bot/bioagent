#!/bin/bash
# Submit with explicit site partition/account, e.g. sbatch --partition=... this-file.
# This is an inventory job, NOT a production worker or enable action.
#SBATCH --job-name=a1-capability-preflight
#SBATCH --nodes=1
#SBATCH --ntasks=1
#SBATCH --cpus-per-task=1
#SBATCH --mem=256M
#SBATCH --time=00:02:00
#SBATCH --output=a1-preflight-%j.log
set -eu
umask 077
: "${A1_PREFLIGHT_PYTHON:?Set the absolute path of an existing compute-node Python}"
: "${A1_PREFLIGHT_REPO:?Set the absolute path of the candidate checkout}"
[[ "$A1_PREFLIGHT_PYTHON" = /* && "$A1_PREFLIGHT_REPO" = /* ]] || exit 64
[[ -n "${SLURM_JOB_ID:-}" && -n "${SLURMD_NODENAME:-}" ]] || exit 65
args=()
if [[ -n "${A1_PREFLIGHT_CGROUP_ROOT:-}" ]]; then args+=(--cgroup-root "$A1_PREFLIGHT_CGROUP_ROOT"); fi
if [[ -n "${A1_PREFLIGHT_GATEWAY_HEALTH_URL:-}" ]]; then args+=(--gateway-health-url "$A1_PREFLIGHT_GATEWAY_HEALTH_URL"); fi
exec "$A1_PREFLIGHT_PYTHON" -B "$A1_PREFLIGHT_REPO/scripts/biomni-audit/tianhe-a1-preflight.py" "${args[@]}"
