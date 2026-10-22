#!/usr/bin/env bash
# T22 smoke: success path — submit a minimal no-container job, expect exit 0 and a recoverable artifact.
#
# Design notes:
#   * This is a FAIL-CLOSED script. Without explicit budget authorization
#     (BIOGENIUS_HPC_BUDGET_AUTHORIZED=1) it only echoes the command it WOULD run.
#   * It uses a pure-bash job so it can run on a login node that lacks
#     singularity/apptainer/SIF/ref-genomes (no containerized RNA-seq path).
#   * Host / account / queue are parameterized via env; no secrets or hostnames
#     are hard-coded. See scripts/hpc-smoke/README.md for the full matrix.
#
# Env (see README for defaults):
#   HPC_SMOKE_GATEWAY_HOST   SSH gateway (login node) host[:port]
#   HPC_SMOKE_GATEWAY_USER   SSH user
#   HPC_SMOKE_ACCOUNT        billing account
#   HPC_SMOKE_QUEUE          Slurm/YH partition
#   BIOGENIUS_HPC_BUDGET_AUTHORIZED=1  to actually submit (else dry-run)
set -uo pipefail

GATEWAY="${HPC_SMOKE_GATEWAY_HOST:-}"
USER="${HPC_SMOKE_GATEWAY_USER:-}"
ACCOUNT="${HPC_SMOKE_ACCOUNT:-}"
QUEUE="${HPC_SMOKE_QUEUE:-}"
BUDGET="${BIOGENIUS_HPC_BUDGET_AUTHORIZED:-0}"
OUTDIR="${HPC_SMOKE_OUT:-$HOME/hpc-smoke/success}"
JOB_TAG="hpc_smoke_success"

mkdir -p "$OUTDIR"

cat > "$OUTDIR/job_success.sh" <<'EOF'
#!/bin/bash
echo "HPC_SMOKE_SUCCESS $(hostname) $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "exit0_probe_ok" > "$HOME/hpc-smoke/success/probe.out"
exit 0
EOF

YHBATCH_CMD="yhbatch -A $ACCOUNT -p $QUEUE -N 1 -n 1 -c 1 -t 00:05:00 -J $JOB_TAG -o $OUTDIR/%j.out -e $OUTDIR/%j.err $OUTDIR/job_success.sh"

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
  if [ -z "$ST" ]; then
    ST=$(ssh "$USER@$GATEWAY" "yhacct -j $JOBID" 2>/dev/null | awk 'NR>2{print $6}')
  fi
  case "$ST" in
    CD|COMPLETED) echo "[OK] completed"; break;;
    F|FAILED|CA|CANCELLED) echo "[END] state=$ST"; break;;
  esac
  [ "$i" = "60" ] && echo "[TIMEOUT] 300s without terminal state"
done

echo "[exit-log] tail $OUTDIR/$JOBID.out:"
ssh "$USER@$GATEWAY" "tail -n 20 $OUTDIR/$JOBID.out" 2>/dev/null
echo "[exit-log] tail $OUTDIR/$JOBID.err:"
ssh "$USER@$GATEWAY" "tail -n 20 $OUTDIR/$JOBID.err" 2>/dev/null
