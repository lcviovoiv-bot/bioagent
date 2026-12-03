#!/usr/bin/env bash
# run-isolation-tests.sh — 在 GCP 上跑 A1 沙箱隔离/出网回归（unittest）。
#
# 纪律：**绝不用 `|| true` 掩盖失败**。
#   前置条件不满足 → 打印 `PRECONDITION-MISSING: <item>` 并 exit 2（而不是"跳过"）。
#   测试失败 → 如实透传非零退出码。
#
# 为什么必须非 root：沙箱隔离用例断言"用户命名空间 + cgroup 委派"这条路径，
#   以 root 跑会把权限检查全部短路，测出来的绿是假的。
#
# 退出码：0 全绿 / 1 有失败 / 2 前置条件缺失 / 3 找不到测试文件
set -Eeuo pipefail

SCRIPT_NAME="$(basename "${BASH_SOURCE[0]}" .sh)"
readonly SCRIPT_NAME
readonly DEFAULT_LOG_DIR="/var/log/bioagent"

REPO_ROOT=""
PYTHON_BIN=""
LOG_DIR="${DEFAULT_LOG_DIR}"
DRY_RUN=0
ONLY_FILTER=""
VERBOSE=1

usage() {
  cat <<'USAGE'
run-isolation-tests.sh — 跑 A1 kernel 沙箱隔离 + 出网回归

用法:
  deploy/gcp-a1/run-isolation-tests.sh [选项]

选项:
  --repo <dir>       仓库根（默认: 本脚本所在仓库）
  --python <bin>     Python 解释器（默认: <repo>/.venv/bin/python 或 python3）
  --only <列表>      只跑这些，逗号分隔: isolation,egress
  --quiet            不带 -v（默认带 -v）
  --dry-run          只打印将执行的命令
  --log-dir <dir>    日志目录（默认 /var/log/bioagent）
  -h, --help         显示本帮助

前置条件（缺任何一个都会 PRECONDITION-MISSING + exit 2）:
  1. 以非 root 身份运行
  2. bwrap 存在且可执行
  3. BIOMNI_SANDBOX_CGROUP_ROOT 指向一个满足以下条件的目录:
       - 属主是当前 uid
       - group/other 不可写
       - cgroup.subtree_control 含 cpu memory pids
  4. 出网用例额外需要 BIOMNI_SANDBOX_EGRESS_SOCKET（默认 /run/a1-egress/proxy.sock）

示例:
  BIOMNI_SANDBOX_CGROUP_ROOT=/sys/fs/cgroup/system.slice/<目标 unit>/sandbox \
    deploy/gcp-a1/run-isolation-tests.sh --repo /opt/biomni/app
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)     [[ $# -ge 2 ]] || { echo "错误: --repo 缺少参数" >&2; exit 2; }; REPO_ROOT="$2"; shift 2 ;;
    --repo=*)   REPO_ROOT="${1#*=}"; shift ;;
    --python)   [[ $# -ge 2 ]] || { echo "错误: --python 缺少参数" >&2; exit 2; }; PYTHON_BIN="$2"; shift 2 ;;
    --python=*) PYTHON_BIN="${1#*=}"; shift ;;
    --only)     [[ $# -ge 2 ]] || { echo "错误: --only 缺少参数" >&2; exit 2; }; ONLY_FILTER="$2"; shift 2 ;;
    --only=*)   ONLY_FILTER="${1#*=}"; shift ;;
    --quiet)    VERBOSE=0; shift ;;
    --dry-run)  DRY_RUN=1; shift ;;
    --log-dir)  [[ $# -ge 2 ]] || { echo "错误: --log-dir 缺少参数" >&2; exit 2; }; LOG_DIR="$2"; shift 2 ;;
    --log-dir=*) LOG_DIR="${1#*=}"; shift ;;
    -h|--help)  usage; exit 0 ;;
    *) echo "错误: 未知参数 $1（看 --help）" >&2; exit 2 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -z "$REPO_ROOT" ]]; then
  REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
fi

LOG_FILE="${LOG_DIR}/${SCRIPT_NAME}-$(date -u +%Y%m%dT%H%M%SZ).log"
init_log() {
  if mkdir -p "$LOG_DIR" 2>/dev/null && [[ -w "$LOG_DIR" ]]; then
    return 0
  fi
  LOG_DIR="${TMPDIR:-/var/tmp}/bioagent-logs"
  mkdir -p "$LOG_DIR"
  LOG_FILE="${LOG_DIR}/${SCRIPT_NAME}-$(date -u +%Y%m%dT%H%M%SZ).log"
  echo "警告: 原日志目录不可写，改用 ${LOG_DIR}" >&2
}
init_log
exec > >(tee -a "$LOG_FILE") 2>&1

log()  { printf '[%s] %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }
err()  { printf '[%s] ERROR %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }
DRY()  { printf '%s\n' "$*"; }

selected() {
  if [[ -z "$ONLY_FILTER" ]]; then
    return 0
  fi
  local needle
  local IFS=','
  for needle in $ONLY_FILTER; do
    if [[ "$needle" == "$1" ]]; then
      return 0
    fi
  done
  return 1
}

# ---------------------------------------------------------------- 选择解释器
resolve_python() {
  if [[ -n "$PYTHON_BIN" ]]; then
    return 0
  fi
  if [[ -x "${REPO_ROOT}/.venv/bin/python" ]]; then
    PYTHON_BIN="${REPO_ROOT}/.venv/bin/python"
  elif command -v python3 >/dev/null 2>&1; then
    PYTHON_BIN="$(command -v python3)"
  else
    PYTHON_BIN=""
  fi
}

# ---------------------------------------------------------------- 前置条件
MISSING=()
add_missing() { MISSING+=("$1"); }

check_cgroup_root() {
  local root="${BIOMNI_SANDBOX_CGROUP_ROOT:-}"
  if [[ -z "$root" ]]; then
    add_missing "BIOMNI_SANDBOX_CGROUP_ROOT 未设置（需要一个已委派的 cgroup 子树）"
    return 0
  fi
  if [[ ! -d "$root" ]]; then
    add_missing "cgroup 根不存在: ${root}"
    return 0
  fi

  # 条件 1: 属主是当前 uid（delegation 的前提）
  local owner
  owner="$(stat -c %u "$root" 2>/dev/null || echo "")"
  if [[ -z "$owner" ]]; then
    add_missing "无法 stat cgroup 根: ${root}"
    return 0
  fi
  if [[ "$owner" != "$(id -u)" ]]; then
    add_missing "cgroup 根属主 uid=${owner} 不是当前 uid=$(id -u): ${root}"
  fi

  # 条件 2: group/other 不可写（0660 以内）
  local mode
  mode="$(stat -c %a "$root" 2>/dev/null || echo "")"
  if [[ -n "$mode" ]]; then
    local last_two="${mode: -2}"
    # 后两位任一位含 2/3/6/7 就说明 group 或 other 可写
    if [[ "${last_two:0:1}" =~ [2367] || "${last_two:1:1}" =~ [2367] ]]; then
      add_missing "cgroup 根 ${root} 权限 ${mode}：group/other 可写（应 ≤ 0770 且 group 只读）"
    fi
  fi

  # 条件 3: subtree_control 已开 cpu/memory/pids
  local ctl=""
  if [[ -r "${root}/cgroup.subtree_control" ]]; then
    ctl="$(cat "${root}/cgroup.subtree_control" 2>/dev/null || true)"
  fi
  if [[ -z "$ctl" ]]; then
    add_missing "cgroup.subtree_control 不可读: ${root}/cgroup.subtree_control"
    return 0
  fi
  local controller
  for controller in cpu memory pids; do
    if [[ " $ctl " != *" $controller "* ]]; then
      add_missing "cgroup.subtree_control 缺少 ${controller}（当前: ${ctl}）"
    fi
  done
}

preflight() {
  log "前置检查（repo=${REPO_ROOT} python=${PYTHON_BIN:-<未找到>}）"

  if [[ "$(id -u)" -eq 0 ]]; then
    add_missing "以 root 运行 —— 隔离用例必须用非 root 跑（root 下权限检查会被短路）"
  fi

  if ! command -v bwrap >/dev/null 2>&1; then
    add_missing "bwrap 不存在（apt-get install -y bubblewrap）"
  else
    log "bwrap: $(command -v bwrap)"
  fi

  check_cgroup_root

  if selected "egress"; then
    local sock="${BIOMNI_SANDBOX_EGRESS_SOCKET:-/run/a1-egress/proxy.sock}"
    if [[ ! -S "$sock" ]]; then
      add_missing "出网代理 socket 不存在: ${sock}（先起 a1-egress 代理）"
    else
      log "egress socket: ${sock}"
    fi
  fi

  if [[ -z "$PYTHON_BIN" || ! -x "$PYTHON_BIN" ]]; then
    add_missing "找不到可执行的 Python 解释器（--python 指定，或先建 .venv）"
  fi

  local f
  for f in test_a1_kernel_isolation.py test_a1_sandbox_egress.py; do
    if selected "$([[ "$f" == *isolation* ]] && echo isolation || echo egress)"; then
      if [[ ! -f "${REPO_ROOT}/tests/${f}" ]]; then
        add_missing "测试文件缺失: ${REPO_ROOT}/tests/${f}"
      fi
    fi
  done
}

# ---------------------------------------------------------------- 执行
FAILED_GROUPS=()
PASSED_GROUPS=()

run_suite() { # <pattern> <group-label>
  local pattern="$1" label="$2"
  local -a cmd=("$PYTHON_BIN" -B -m unittest discover -s tests -p "$pattern")
  if (( VERBOSE )); then
    cmd+=(-v)
  fi

  log "RUN ${label}: ${cmd[*]}（cwd=${REPO_ROOT}）"
  if (( DRY_RUN )); then
    DRY "cd ${REPO_ROOT} && BIOMNI_SANDBOX_CGROUP_ROOT=\"\${BIOMNI_SANDBOX_CGROUP_ROOT:-/sys/fs/cgroup/bioagent-a1}\" ${cmd[*]}"
    PASSED_GROUPS+=("$label(dry-run)")
    return 0
  fi

  if ( cd "$REPO_ROOT" && "${cmd[@]}" ); then
    log "PASS ${label}"
    PASSED_GROUPS+=("$label")
    return 0
  fi
  err "FAIL ${label}"
  FAILED_GROUPS+=("$label")
  return 1
}

main() {
  log "== ${SCRIPT_NAME} ==  dry-run=${DRY_RUN} only=${ONLY_FILTER:-<all>}"
  resolve_python
  preflight

  if (( ${#MISSING[@]} > 0 )); then
    err "======================================================"
    local item
    for item in "${MISSING[@]}"; do
      printf 'PRECONDITION-MISSING: %s\n' "$item" >&2
    done
    err "======================================================"
    err "前置条件不满足，拒绝运行（不用 skip 冒充通过）→ exit 2"
    exit 2
  fi

  local rc=0
  if selected "isolation"; then
    run_suite "test_a1_kernel_isolation.py" "isolation" || rc=1
  fi

  # 无论前一组是否失败都继续跑：一次拿到全部信息比"第一处失败就停"有用。
  if selected "egress"; then
    run_suite "test_a1_sandbox_egress.py" "egress" || rc=1
  fi

  log "------------------------------------------------------------"
  log "SUMMARY pass=${#PASSED_GROUPS[@]} fail=${#FAILED_GROUPS[@]}"
  if (( ${#PASSED_GROUPS[@]} > 0 )); then log "  passed: ${PASSED_GROUPS[*]}"; fi
  if (( ${#FAILED_GROUPS[@]} > 0 )); then err "  failed: ${FAILED_GROUPS[*]}"; fi
  log "日志: ${LOG_FILE}"
  exit "$rc"
}

main
