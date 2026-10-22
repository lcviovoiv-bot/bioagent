#!/usr/bin/env bash
# scripts/hpc-smoke/smoke_resume.sh — T22 续跑（只读）路径。
#
# 读取 submitted.json 里的 externalId，只查询其终态，绝不重新提交（绝不 yhbatch）。
# 这验证「重启后按已提交 ID 续查，不重复提交」的语义。
#
# 无状态文件 → 打印说明并 exit 0（nothing submitted, never submits）。

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
source "$SCRIPT_DIR/lib.sh"

# 状态文件路径：优先 env，其次本机 run 目录下的 submitted.json。
STATE_FILE="${HPC_SMOKE_SUBMITTED_JSON:-}"

if [ -z "$STATE_FILE" ]; then
  # 无显式路径时，尝试在 run 目录查找（不创建目录）
  if [ -n "${HPC_SMOKE_RUN_ID:-}" ]; then
    LOCAL_DIR="$(local_run_dir "$HPC_SMOKE_RUN_ID")"
    if [ -f "$LOCAL_DIR/submitted.json" ]; then
      STATE_FILE="$LOCAL_DIR/submitted.json"
    fi
  fi
fi

if [ -z "$STATE_FILE" ] || [ ! -f "$STATE_FILE" ]; then
  echo "[resume] no submitted.json found; nothing submitted, never submits. (query only, no re-submit)"
  exit 0
fi

# 提取 externalId（grep + sed，避免依赖 python3/node）
JOBID=$(grep -oE '"externalId"[[:space:]]*:[[:space:]]*"[^"]*"' "$STATE_FILE" | head -n1 | sed -E 's/.*"([^"]*)"$/\1/')
if [ -z "$JOBID" ]; then
  echo "[FAIL] state file has no externalId: $STATE_FILE"
  exit 1
fi

require_safe_token HPC_SMOKE_GATEWAY_HOST || exit 1
require_safe_token HPC_SMOKE_GATEWAY_USER || exit 1
SMOKE_GATEWAY="${HPC_SMOKE_GATEWAY_HOST}"
SMOKE_USER="${HPC_SMOKE_GATEWAY_USER}"

echo "[resume] externalId=$JOBID (query only, no re-submit)"

# 只读查询，绝不 yhbatch
read_probe "$JOBID"
echo "[resume] job=$JOBID state=$STATE_LINE exit=$EXIT_LINE"

exit 0
