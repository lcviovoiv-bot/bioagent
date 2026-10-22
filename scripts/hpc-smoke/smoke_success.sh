#!/usr/bin/env bash
# scripts/hpc-smoke/smoke_success.sh — T22 成功路径。
#
# 提交一个最小无容器作业，期望 COMPLETED + ExitCode 0:0，并下载产物校验 sha256。
#
# fail-closed 语义：
#   - 预算未授权只打印 dry-run 命令并 exit 0，绝不写目录/SSH/提交；
#   - 终态必须是 COMPLETED 且 ExitCode 0:0，否则脚本 exit 非 0；
#   - SSH/scp/yhbatch 失败、解析不到 jobid、超时，均 exit 非 0，不得被 tail 掩盖；
#   - 产物必须下载回本机并 sha256 校验，缺失/校验失败也 exit 非 0。

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

RUN_ID="$(new_run_id)"
LOCAL_DIR="$(local_run_dir "$RUN_ID")"
REMOTE_DIR="$(remote_run_dir "$RUN_ID")"
JOB_TAG="hpc_smoke_success"

EXPECTED_ARTIFACT_CONTENT="exit0_probe_ok"

ACCOUNT="${HPC_SMOKE_ACCOUNT:-}"
QUEUE="${HPC_SMOKE_QUEUE:-}"
YHBATCH_CMD="yhbatch -A $ACCOUNT -p $QUEUE -N 1 -n 1 -c 1 -t 00:05:00 -J $JOB_TAG -o $REMOTE_DIR/%j.out -e $REMOTE_DIR/%j.err $REMOTE_DIR/job_success.sh"

echo "[dry-run] would run: $YHBATCH_CMD"

# ---- 预算门禁：未授权只打印，不写任何目录、不 SSH、不提交 ----
if ! budget_authorized; then
  echo "[fail-closed] budget not authorized; set BIOGENIUS_HPC_BUDGET_AUTHORIZED=1 to submit."
  exit 0
fi

# ---- 参数安全校验 ----
require_safe_token HPC_SMOKE_GATEWAY_HOST || exit 1
require_safe_token HPC_SMOKE_GATEWAY_USER || exit 1
require_safe_token HPC_SMOKE_ACCOUNT || exit 1
require_safe_token HPC_SMOKE_QUEUE || exit 1
SMOKE_GATEWAY="${HPC_SMOKE_GATEWAY_HOST}"
SMOKE_USER="${HPC_SMOKE_GATEWAY_USER}"

mkdir -p "$LOCAL_DIR"

# ---- stage：本地写 job 脚本 → 上传到独立远端 run 目录 ----
cat > "$LOCAL_DIR/job_success.sh" <<'EOF'
#!/bin/bash
echo "HPC_SMOKE_SUCCESS $(hostname) $(date -u +%Y-%m-%dT%H:%M:%SZ)"
printf '%s' 'exit0_probe_ok' > probe.out
exit 0
EOF

echo "[stage] mkdir -p $REMOTE_DIR"
ssh "$SMOKE_USER@$SMOKE_GATEWAY" "mkdir -p $REMOTE_DIR" || { echo "[FAIL] stage mkdir failed"; exit 1; }
echo "[stage] scp job_success.sh -> $REMOTE_DIR/job_success.sh"
scp "$LOCAL_DIR/job_success.sh" "$SMOKE_USER@$SMOKE_GATEWAY:$REMOTE_DIR/job_success.sh" || { echo "[FAIL] stage scp failed"; exit 1; }

# ---- 提交 ----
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

# ---- 原子持久化 submitted.json（成功后立即，先于任何 poll）----
BUNDLE_HASH="$(file_sha256 "$LOCAL_DIR/job_success.sh")"
write_submitted "$LOCAL_DIR" "$RUN_ID" "$JOBID" "$BUNDLE_HASH" "$REMOTE_DIR/probe.out" "submitted"

# ---- 轮询到终态，明确断言 ExitCode（轮询间隔/上限可配置，便于测试）----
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

# 终态必须是 completed 且 exit 0:0
if [ "$STATE_LINE" != "CD" ] && [ "$STATE_LINE" != "COMPLETED" ]; then
  echo "[FAIL] unexpected terminal state=$STATE_LINE (expected COMPLETED); exit=$EXIT_LINE"
  exit 1
fi
EXIT_LEFT="$(printf '%s' "$EXIT_LINE" | cut -d: -f1)"
if [ "$EXIT_LEFT" != "0" ]; then
  echo "[FAIL] job completed but ExitCode=$EXIT_LINE (expected 0:0)"
  exit 1
fi
echo "[OK] job=$JOBID completed ExitCode=$EXIT_LINE"

# ---- 下载产物并校验 ----
echo "[artifact] download $REMOTE_DIR/probe.out"
scp "$SMOKE_USER@$SMOKE_GATEWAY:$REMOTE_DIR/probe.out" "$LOCAL_DIR/probe.out" || { echo "[FAIL] artifact download failed"; exit 1; }
ART_CONTENT="$(cat "$LOCAL_DIR/probe.out")"
if [ "$ART_CONTENT" != "$EXPECTED_ARTIFACT_CONTENT" ]; then
  echo "[FAIL] artifact content mismatch: got='$ART_CONTENT' want='$EXPECTED_ARTIFACT_CONTENT'"
  exit 1
fi
ART_SHA="$(file_sha256 "$LOCAL_DIR/probe.out")"
echo "[OK] artifact verified: content=$EXPECTED_ARTIFACT_CONTENT sha256=$ART_SHA"

# 更新持久化状态为终态
write_submitted "$LOCAL_DIR" "$RUN_ID" "$JOBID" "$BUNDLE_HASH" "$REMOTE_DIR/probe.out" "$STATE_LINE"

echo "[SUCCESS] T22 success path verified (run=$RUN_ID job=$JOBID artifact_sha256=$ART_SHA)"
exit 0
