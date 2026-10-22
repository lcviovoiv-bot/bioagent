#!/usr/bin/env bash
# scripts/hpc-smoke/lib.sh — 共享 fail-closed 工具函数。
#
# 所有远程命令一律用「命令名」调用（ssh / scp / yhbatch / yhqueue / yhacct /
# yhcancel），绝不写绝对路径，这样测试可以经 PATH 注入 fake 实现来验证脚本的
# 真实退出码；生产环境由真实集群命令承接。本文件不真正提交作业，也不访问网络。
#
# 关键 fail-closed 语义：
#   - 预算未授权（BIOGENIUS_HPC_BUDGET_AUTHORIZED != 1）时，任何 submit 类脚本
#     只打印它「会」执行的命令并 exit 0，绝不写业务目录、绝不 SSH、绝不提交；
#   - queue / account / gateway host / user 必须是安全 token（字母数字 + 少量
#     标点），拒绝含空格、换行、shell 元字符的值，防止命令注入；
#   - 每个 run 使用唯一目录，输出路径不硬编码 $HOME；产物必须下载回本机并校验
#     sha256 与预期内容，才允许判定成功；
#   - submit 成功后立即原子持久化 submitted.json，resume 只读它并只查询、不重投。

set -uo pipefail

SMOKE_LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# ------------------------------------------------------------------ #
# 安全 token 校验
# ------------------------------------------------------------------ #

# 合法 token：非空，且仅由 [A-Za-z0-9_.:+-] 组成（拒绝空格/引号/换行/元字符）。
is_safe_token() {
  [[ -n "$1" ]] && [[ "$1" =~ ^[A-Za-z0-9_.:+-]+$ ]]
}

# 校验并导出必填 env token。失败返回 1。
require_safe_token() {
  local name="$1" val="${!1:-}"
  if ! is_safe_token "$val"; then
    echo "[fail-closed] 非法或缺失的环境变量 $name（仅允许安全 token）" >&2
    return 1
  fi
}

# ------------------------------------------------------------------ #
# 预算门禁
# ------------------------------------------------------------------ #

budget_authorized() {
  [[ "${BIOGENIUS_HPC_BUDGET_AUTHORIZED:-0}" == "1" ]]
}

# ------------------------------------------------------------------ #
# 唯一 run 目录
# ------------------------------------------------------------------ #

# 生成本次 run 的唯一 id。测试可用 HPC_SMOKE_RUN_ID 固定，便于断言。
new_run_id() {
  if [[ -n "${HPC_SMOKE_RUN_ID:-}" ]]; then
    printf '%s' "$HPC_SMOKE_RUN_ID"
  else
    printf '%s-%05d' "$(date -u +%Y%m%dT%H%M%SZ)" "$((RANDOM % 100000))"
  fi
}

# 本机 run 目录（存放 submitted.json、下载产物、日志）。默认 mktemp，测试可注入。
local_run_dir() {
  local run_id="$1"
  local base="${HPC_SMOKE_LOCAL_ROOT:-$(mktemp -d)}"
  mkdir -p "$base"
  printf '%s/%s' "$base" "$run_id"
}

# 远端 run 目录（stage 脚本与调度器输出的地方）。默认 $HOME/hpc-smoke-runs/<runId>。
remote_run_dir() {
  local run_id="$1"
  local base="${HPC_SMOKE_REMOTE_ROOT:-$HOME/hpc-smoke-runs}"
  printf '%s/%s' "$base" "$run_id"
}

# ------------------------------------------------------------------ #
# sha256（跨平台：优先 sha256sum，回退 shasum）
# ------------------------------------------------------------------ #

file_sha256() {
  local f="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$f" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$f" | awk '{print $1}'
  else
    echo ""
  fi
}

# ------------------------------------------------------------------ #
# submitted.json 原子持久化
# ------------------------------------------------------------------ #

# 原子写入 submitted.json（先写 tmp 再 mv，避免读到半截文件）。
write_submitted() {
  local local_dir="$1" run_id="$2" external_id="$3" bundle_hash="$4" expected_path="$5" state="$6"
  local tmp="$local_dir/submitted.json.tmp"
  local dst="$local_dir/submitted.json"
  cat > "$tmp" <<EOF
{"runId":"$run_id","externalId":"$external_id","bundleHash":"$bundle_hash","expectedPath":"$expected_path","state":"$state"}
EOF
  mv "$tmp" "$dst"
}

# ------------------------------------------------------------------ #
# 远端命令（经 ssh），全部可注入
# ------------------------------------------------------------------ #

remote() {
  ssh "$SMOKE_USER@$SMOKE_GATEWAY" "$@"
}

# ------------------------------------------------------------------ #
# job id 提取：从 yhbatch 输出中稳健地取 job id。
# ------------------------------------------------------------------ #
# 生产 yhbatch 输出形如 "Submitted batch job 6235733"。这里锚定关键词
# （Submitted batch job / Job <id> 等），取关键词后的数字，避免误匹配
# 命令行参数里出现的数字（如 -N 1）。
extract_job_id() {
  local out="$1"
  local id
  # 优先锚定 "Submitted batch job <id>"
  id="$(printf '%s' "$out" | sed -nE 's/.*[Ss]ubmitted batch job[[:space:]]+([0-9]+).*/\1/p' | tail -n1)"
  if [[ -n "$id" ]]; then
    printf '%s' "$id"
    return 0
  fi
  # 回退：取输出中最后一个数字（job id 通常在输出末尾）
  id="$(printf '%s' "$out" | grep -oE '[0-9]+' | tail -n1)"
  printf '%s' "$id"
  return 0
}

# ------------------------------------------------------------------ #
# 终态探测：区分「queue 暂时无记录」与「历史真实终态」
# ------------------------------------------------------------------ #
# 输出两行：STATE 与 EXITCODE（缺省为 -）。
# yhacct：State 在第 6 列，ExitCode 在第 7 列（第 5 列是 AllocCPUS，历史误读已订正）。

probe_job_state() {
  local job_id="$1"
  local st exitc

  # 1) 先查活跃队列（yhqueue State 在第 5 列）
  st="$(remote yhqueue -j "$job_id" 2>/dev/null | awk 'NR>1 && $5 != "" {print $5}' | head -n1)"
  if [[ -n "$st" ]]; then
    printf 'QUEUE_%s\n-\n' "$st"
    return 0
  fi

  # 2) 队列无记录，再查历史记账（yhacct State 第6列 / ExitCode 第7列）
  st="$(remote yhacct -j "$job_id" 2>/dev/null | awk 'NF>=6 && $1 ~ /^[0-9]+$/ {print $6}' | head -n1)"
  exitc="$(remote yhacct -j "$job_id" 2>/dev/null | awk 'NF>=7 && $1 ~ /^[0-9]+$/ {print $7}' | head -n1)"
  printf '%s\n%s\n' "${st:-UNKNOWN}" "${exitc:--}"
  return 0
}

# 判定 state 是否终端态（completed/failed/cancelled 的各类缩写）。
is_terminal_state() {
  case "$1" in
    CD|COMPLETED|F|FAILED|CA|CANCELLED) return 0 ;;
    *) return 1 ;;
  esac
}

# 读取 probe_job_state 的两行输出（避免进程替换 < <(...) 在部分 shell 下的兼容问题）。
read_probe() {
  local job_id="$1" out
  out="$(probe_job_state "$job_id")"
  STATE_LINE="$(printf '%s' "$out" | sed -n '1p')"
  EXIT_LINE="$(printf '%s' "$out" | sed -n '2p')"
}
