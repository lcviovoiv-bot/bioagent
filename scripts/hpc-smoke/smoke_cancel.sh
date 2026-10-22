#!/usr/bin/env bash
# scripts/hpc-smoke/smoke_cancel.sh — T22 取消路径。
#
# 提交一个会长时间运行的作业，随后 yhcancel 取消它，期望终态 CANCELLED，
# 且取消后不再出现在活跃队列（无运行后代）。
#
# fail-closed 语义：
#   - 预算未授权只打印 dry-run 命令并 exit 0；
#   - 取消后若作业仍出现在队列（仍在运行），exit 非 0；
#   - 终态非 CANCELLED 也 exit 非 0。

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

RUN_ID="$(new_run_id)"
LOCAL_DIR="$(local_run_dir "$RUN_ID")"
REMOTE_DIR="$(remote_run_dir "$RUN_ID")"
JOB_TAG="hpc_smoke_cancel"

ACCOUNT="${HPC_SMOKE_ACCOUNT:-}"
QUEUE="${HPC_SMOKE_QUEUE:-}"
YHBATCH_CMD="yhbatch -A $ACCOUNT -p $QUEUE -N 1 -n 1 -c 1 -t 00:10:00 -J $JOB_TAG -o $REMOTE_DIR/%j.out -e $REMOTE_DIR/%j.err $REMOTE_DIR/job_cancel.sh"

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

cat > "$LOCAL_DIR/job_cancel.sh" <<'EOF'
#!/bin/bash
echo "HPC_SMOKE_CANCEL $(hostname) $(date -u +%Y-%m-%dT%H:%M:%SZ)"
sleep 600
exit 0
EOF

echo "[stage] mkdir -p $REMOTE_DIR"
ssh "$SMOKE_USER@$SMOKE_GATEWAY" "mkdir -p $REMOTE_DIR" || { echo "[FAIL] stage mkdir failed"; exit 1; }
echo "[stage] scp job_cancel.sh -> $REMOTE_DIR/job_cancel.sh"
scp "$LOCAL_DIR/job_cancel.sh" "$SMOKE_USER@$SMOKE_GATEWAY:$REMOTE_DIR/job_cancel.sh" || { echo "[FAIL] stage scp failed"; exit 1; }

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

BUNDLE_HASH="$(file_sha256 "$LOCAL_DIR/job_cancel.sh")"
write_submitted "$LOCAL_DIR" "$RUN_ID" "$JOBID" "$BUNDLE_HASH" "$REMOTE_DIR/job_cancel.err" "submitted"

# ---- 取消 ----
echo "[cancel] yhcancel $JOBID"
CANCEL_OUT=$(ssh "$SMOKE_USER@$SMOKE_GATEWAY" "yhcancel $JOBID" 2>&1)
RC=$?
if [ $RC -ne 0 ]; then
  echo "[FAIL] yhcancel failed (rc=$RC): $CANCEL_OUT"
  exit 1
fi

# ---- 轮询：确认取消后队列无运行后代，且历史终态 CANCELLED ----
POLL_SECONDS="${HPC_SMOKE_POLL_SECONDS:-10}"
POLL_MAX="${HPC_SMOKE_POLL_MAX:-60}"
STATE_LINE=""
EXIT_LINE=""
for i in $(seq 1 "$POLL_MAX"); do
  sleep "$POLL_SECONDS"
  read_probe "$JOBID"
  # 若仍出现在活跃队列（QUEUE_ 前缀）说明还在运行
  case "$STATE_LINE" in
    QUEUE_*)
      echo "[FAIL] job still running after cancel: state=$STATE_LINE"
      exit 1
      ;;
  esac
  if is_terminal_state "$STATE_LINE"; then
    break
  fi
  if [ "$i" = "$POLL_MAX" ]; then
    echo "[FAIL] timeout waiting for terminal state; last_state=$STATE_LINE"
    exit 1
  fi
done

if [ "$STATE_LINE" != "CA" ] && [ "$STATE_LINE" != "CANCELLED" ]; then
  echo "[FAIL] unexpected terminal state=$STATE_LINE (expected CANCELLED); exit=$EXIT_LINE"
  exit 1
fi
echo "[OK] job=$JOBID cancelled state=$STATE_LINE exit=$EXIT_LINE"

write_submitted "$LOCAL_DIR" "$RUN_ID" "$JOBID" "$BUNDLE_HASH" "$REMOTE_DIR/job_cancel.err" "$STATE_LINE"

echo "[SUCCESS] T22 cancel path verified (run=$RUN_ID job=$JOBID state=$STATE_LINE)"
exit 0
