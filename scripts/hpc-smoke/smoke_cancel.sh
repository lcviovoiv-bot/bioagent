#!/usr/bin/env bash
# T22 smoke: cancel path — submit a sleep job then cancel, expect CA/cancelled.
set -uo pipefail

GATEWAY="${HPC_SMOKE_GATEWAY_HOST:-}"
USER="${HPC_SMOKE_GATEWAY_USER:-}"
ACCOUNT="${HPC_SMOKE_ACCOUNT:-}"
QUEUE="${HPC_SMOKE_QUEUE:-}"
BUDGET="${BIOGENIUS_HPC_BUDGET_AUTHORIZED:-0}"
OUTDIR="${HPC_SMOKE_OUT:-$HOME/hpc-smoke/cancel}"
JOB_TAG="hpc_smoke_cancel"

mkdir -p "$OUTDIR"

cat > "$OUTDIR/job_sleep.sh" <<'EOF'
#!/bin/bash
echo "HPC_SMOKE_CANCEL_probe start $(date -u +%H:%M:%S)"
sleep 300
echo "HPC_SMOKE_CANCEL_probe end (should not run if cancelled)"
EOF

YHBATCH_CMD="yhbatch -A $ACCOUNT -p $QUEUE -N 1 -n 1 -c 1 -t 00:10:00 -J $JOB_TAG -o $OUTDIR/%j.out -e $OUTDIR/%j.err $OUTDIR/job_sleep.sh"

echo "[dry-run] would run: $YHBATCH_CMD"
if [ "$BUDGET" != "1" ]; then
  echo "[fail-closed] budget not authorized; set BIOGENIUS_HPC_BUDGET_AUTHORIZED=1 to submit."
  exit 0
fi
if [ -z "$GATEWAY" ] || [ -z "$USER" ] || [ -z "$ACCOUNT" ] || [ -z "$QUEUE" ]; then
  echo "[fail-closed] missing HPC_SMOKE_GATEWAY_HOST / USER / ACCOUNT / QUEUE" >&2
  exit 1
fi

JOBID_OUT=$(ssh "$USER@$GATEWAY" "$YHBATCH_CMD" 2>&1)
echo "$JOBID_OUT"
JOBID=$(echo "$JOBID_OUT" | grep -oE '[0-9]+' | head -n1)
if [ -z "$JOBID" ]; then echo "[FAIL] could not parse job id"; exit 1; fi

echo "[submitted] job=$JOBID"
sleep 15
echo "[cancel] yhcancel $JOBID"
ssh "$USER@$GATEWAY" "yhcancel $JOBID" 2>&1
sleep 5
ST=$(ssh "$USER@$GATEWAY" "yhacct -j $JOBID" 2>/dev/null | awk 'NR>2{print $6}')
STQ=$(ssh "$USER@$GATEWAY" "yhqueue -j $JOBID" 2>/dev/null | awk 'NR>1{print $5}')
echo "[result] queue_state=${STQ:-none} hist_state=${ST:-none}"

echo "[exit-log] tail $OUTDIR/$JOBID.out:"
ssh "$USER@$GATEWAY" "tail -n 20 $OUTDIR/$JOBID.out" 2>/dev/null
