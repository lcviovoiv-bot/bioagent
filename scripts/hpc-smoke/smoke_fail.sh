#!/usr/bin/env bash
# scripts/hpc-smoke/smoke_fail.sh — T22 失败路径。
#
# 提交一个会故意失败的最小作业，期望 FAILED + ExitCode 1:0。
#
# fail-closed 语义：
#   - 预算未授权只打印 dry-run 命令并 exit 0；
#   - 终态必须是 FAILED 且 ExitCode 1:0，否则（如 COMPLETED）exit 非 0；
#   - SSH/scp/yhbatch 失败、解析不到 jobid、超时，均 exit 非 0。

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

RUN_ID="$(new_run_id)"
LOCAL_DIR="$(local_run_dir "$RUN_ID")"
REMOTE_DIR="$(remote_run_dir "$RUN_ID")"
JOB_TAG="hpc_smoke_fail"

ACCOUNT="${HPC_SMOKE_ACCOUNT:-}"
QUEUE="${HPC_SMOKE_QUEUE:-}"
YHBATCH_CMD="yhbatch -A $ACCOUNT -p $QUEUE -N 1 -n 1 -c 1 -t 00:05:00 -J $JOB_TAG -o $REMOTE_DIR/%j.out -e $REMOTE_DIR/%j.err $REMOTE_DIR/job_fail.sh"

echo "[dry-run] would run: $YHBATCH_CMD"

if ! budget_authorized; then
  echo "[fail-closed] budget not authorized; set BIOGENIUS_HPC_BUDGET_AUTHORIZED=1 to submit."
  exit 0
fi

require_safe_token HPC_SMOKE_GATEWAY_HOST || exit 1
require_safe_token HPC_SMOKE_GATEWAY_USER || exit 1
require_safe_token HPC_SMOKE_ACCOUNT || exit 1
require_safe_token HPC_SMOKE_QUEUE || exit 1
SMOKE_GATEWAY="${HPC_SMOKE_GATEWAY_HOST}"
SMOKE_USER="${HPC_SMOKE_GATEWAY_USER}"

mkdir -p "$LOCAL_DIR"

cat > "$LOCAL_DIR/job_fail.sh" <<'EOF'
#!/bin/bash
echo "HPC_SMOKE_FAIL $(hostname) $(date -u +%Y-%m-%dT%H:%M:%SZ)" >&2
exit 1
EOF

echo "[stage] mkdir -p $REMOTE_DIR"
ssh "$SMOKE_USER@$SMOKE_GATEWAY" "mkdir -p $REMOTE_DIR" || { echo "[FAIL] stage mkdir failed"; exit 1; }
echo "[stage] scp job_fail.sh -> $REMOTE_DIR/job_fail.sh"
scp "$LOCAL_DIR/job_fail.sh" "$SMOKE_USER@$SMOKE_GATEWAY:$REMOTE_DIR/job_fail.sh" || { echo "[FAIL] stage scp failed"; exit 1; }

JOBID_OUT=$(ssh "$SMOKE_USER@$SMOKE_GATEWAY" "$YHBATCH_CMD" 2>&1)
RC=$?
if [ $RC -ne 0 ]; then
  echo "[FAIL] yhbatch submit failed (rc=$RC): $JOBID_OUT"
  exit 1
fi
JOBID=$(extract_job_id "$JOBID_OUT")
if [ -z "$JOBID" ]; then
  echo "[FAIL] could not parse job id from submit output: $JOBID_OUT"
  exit 1
fi
echo "[submitted] job=$JOBID run=$RUN_ID"

BUNDLE_HASH="$(file_sha256 "$LOCAL_DIR/job_fail.sh")"
write_submitted "$LOCAL_DIR" "$RUN_ID" "$JOBID" "$BUNDLE_HASH" "$REMOTE_DIR/job_fail.err" "submitted"

POLL_SECONDS="${HPC_SMOKE_POLL_SECONDS:-10}"
POLL_MAX="${HPC_SMOKE_POLL_MAX:-60}"
STATE_LINE=""
EXIT_LINE=""
for i in $(seq 1 "$POLL_MAX"); do
  sleep "$POLL_SECONDS"
  read_probe "$JOBID"
  if is_terminal_state "$STATE_LINE"; then
    break
  fi
  if [ "$i" = "$POLL_MAX" ]; then
    echo "[FAIL] timeout waiting for terminal state; last_state=$STATE_LINE"
    exit 1
  fi
done

if [ "$STATE_LINE" != "F" ] && [ "$STATE_LINE" != "FAILED" ]; then
  echo "[FAIL] unexpected terminal state=$STATE_LINE (expected FAILED); exit=$EXIT_LINE"
  exit 1
fi
EXIT_LEFT="$(printf '%s' "$EXIT_LINE" | cut -d: -f1)"
if [ "$EXIT_LEFT" = "0" ]; then
  echo "[FAIL] job reported failure state=$STATE_LINE but ExitCode=$EXIT_LINE (expected non-zero)"
  exit 1
fi
echo "[OK] job=$JOBID failed ExitCode=$EXIT_LINE"

write_submitted "$LOCAL_DIR" "$RUN_ID" "$JOBID" "$BUNDLE_HASH" "$REMOTE_DIR/job_fail.err" "$STATE_LINE"

echo "[SUCCESS] T22 failure path verified (run=$RUN_ID job=$JOBID expected FAILED exit=$EXIT_LINE)"
exit 0
