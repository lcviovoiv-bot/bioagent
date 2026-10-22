#!/usr/bin/env bash
# T22 smoke: failure path — submit an exit-1 job, expect FAILED exit 1:0.
set -uo pipefail

GATEWAY="${HPC_SMOKE_GATEWAY_HOST:-}"
USER="${HPC_SMOKE_GATEWAY_USER:-}"
ACCOUNT="${HPC_SMOKE_ACCOUNT:-}"
QUEUE="${HPC_SMOKE_QUEUE:-}"
BUDGET="${BIOGENIUS_HPC_BUDGET_AUTHORIZED:-0}"
OUTDIR="${HPC_SMOKE_OUT:-$HOME/hpc-smoke/fail}"
JOB_TAG="hpc_smoke_fail"

mkdir -p "$OUTDIR"

cat > "$OUTDIR/job_fail.sh" <<'EOF'
#!/bin/bash
echo "HPC_SMOKE_FAIL_probe stderr" >&2
exit 1
EOF

YHBATCH_CMD="yhbatch -A $ACCOUNT -p $QUEUE -N 1 -n 1 -c 1 -t 00:05:00 -J $JOB_TAG -o $OUTDIR/%j.out -e $OUTDIR/%j.err $OUTDIR/job_fail.sh"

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
for i in $(seq 1 60); do
  sleep 10
  ST=$(ssh "$USER@$GATEWAY" "yhqueue -j $JOBID" 2>/dev/null | awk 'NR>1{print $5}')
  [ -z "$ST" ] && ST=$(ssh "$USER@$GATEWAY" "yhacct -j $JOBID" 2>/dev/null | awk 'NR>2{print $6}')
  case "$ST" in
    F|FAILED) echo "[EXPECTED] failed"; break;;
    CD|COMPLETED) echo "[UNEXPECTED] succeeded"; break;;
    CA|CANCELLED) echo "[END] state=$ST"; break;;
  esac
  [ "$i" = "60" ] && echo "[TIMEOUT] 300s without terminal state"
done

echo "[exit-log] tail $OUTDIR/$JOBID.err:"
ssh "$USER@$GATEWAY" "tail -n 20 $OUTDIR/$JOBID.err" 2>/dev/null
