#!/usr/bin/env bash
# T22 smoke: resume path — simulate agent restart: recover externalId from a
# persisted state file and re-query, WITHOUT re-submitting (never calls yhbatch).
# Read-only: safe to run anytime.
set -uo pipefail

GATEWAY="${HPC_SMOKE_GATEWAY_HOST:-}"
USER="${HPC_SMOKE_GATEWAY_USER:-}"
STATE_DIR="${HPC_SMOKE_STATE_DIR:-$HOME/hpc-smoke/agent-state}"
STATE_FILE="$STATE_DIR/submitted.json"

if [ ! -f "$STATE_FILE" ]; then
  echo "[info] no state file at $STATE_FILE — nothing submitted yet to resume."
  echo "[info] run smoke_success.sh (authorized) and record its externalId here first."
  echo "[fail-closed] this script only queries; it never submits."
  exit 0
fi

JOBID=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1])).get('externalId',''))" "$STATE_FILE" 2>/dev/null)
if [ -z "$JOBID" ]; then echo "[FAIL] state file has no externalId"; exit 1; fi

echo "[resume] externalId=$JOBID — query only, no re-submit"
STQ=$(ssh "$USER@$GATEWAY" "yhqueue -j $JOBID" 2>/dev/null | awk 'NR>1{print $5}')
STH=$(ssh "$USER@$GATEWAY" "yhacct -j $JOBID" 2>/dev/null | awk 'NR>2{print $6}')
echo "[result] queue_state=${STQ:-none} hist_state=${STH:-none}"

case "${STH:-${STQ:-}}" in
  CD|COMPLETED) echo "[done] completed -> settle";;
  F|FAILED) echo "[done] failed -> record, no refund/no zeroing";;
  CA|CANCELLED) echo "[done] cancelled -> refund path";;
  *) echo "[pending] still $STH";;
esac
