#!/usr/bin/env bash
# install-science-stack.sh — 伞脚本：一条命令补齐 GCP A1 宿主的整条科学栈，最后自检。
#
# 顺序（固定）：Python 缺口 → R 缺口 → CLI 缺口 → verify
#   * Python 放第一：它是 kernel 侧报错最多的一块，且最便宜（3–8 min）——先拿到收益。
#     （注意：CLI 里的 macs2/mageck/plannotate 走的是 `python3 -m pip --prefix`，
#      不依赖 kernel venv，所以这个顺序是"先收益"而不是"有依赖"。）
#   * R 放第二：dada2/xcms 编译最久（60–90 min）且最吃磁盘临时空间。
#   * CLI 放最后：Download 为主，失败也只影响自己。
#   * verify 最后跑：它只读，产出 JSON 作为"装完了"的证据；**安装失败也照跑**
#     （越失败越需要证据）。
#   * 某一步失败不中断后续步骤，最后统一汇总。
#
# ⚠ 本脚本（及其调用的三个安装脚本）跑在**宿主 shell**，不进沙箱。
#    如果内核侧改成了 allowlist 出网代理，安装流量走的是宿主机自身的网络策略，
#    不被沙箱代理影响；反之若宿主机整体被墙，则需要先 export HTTPS_PROXY。
#
# 退出码：0 全绿 / 1 有步骤失败 / 2 参数问题 / 3 网络不可用 / 4 空间不足
set -Eeuo pipefail

SCRIPT_NAME="$(basename "${BASH_SOURCE[0]}" .sh)"
readonly SCRIPT_NAME
readonly DEFAULT_LOG_DIR="/var/log/bioagent"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly SCRIPT_DIR

LOG_DIR="${DEFAULT_LOG_DIR}"
DRY_RUN=0
FORCE=0
SKIP_APT=0
NO_VERIFY=0
ALLOW_LOW_SPACE=0
COMPONENTS="python,r,cli,verify"
PKG_FILTER=""
VENV="/opt/biomni/a1-kernel-prototype/venv"
RSCRIPT="/opt/biomni/r-runtime/bin/Rscript"
PREFIX="/opt/biomni/cli-tools"
DATA_LAKE="/opt/biomni/data-lake"
VERIFY_OUT=""

# 三步增量预算（与三个子脚本里的 NEED_BYTES 保持同源，改一处要同步改三处）。
readonly BUDGET_PYTHON=$(( 1229 * 1024 * 1024 ))   # ≈1.2 GiB
readonly BUDGET_R=$(( 2048 * 1024 * 1024 ))        # ≈2.0 GiB
readonly BUDGET_CLI=$(( 819 * 1024 * 1024 ))       # ≈0.8 GiB

usage() {
  cat <<'USAGE'
install-science-stack.sh — 一次性补齐 A1 宿主的 Python / R / CLI 科学栈并自检

用法:
  sudo deploy/gcp-a1/install-science-stack.sh [选项]

选项:
  --only <列表>        只跑这些环节，逗号分隔。可选: python,r,cli,verify
                       （默认 python,r,cli,verify）
  --packages <列表>    透传给 python/r 安装器的包级过滤（如 pysam,edgeR）
  --venv <dir>         A1 kernel venv（默认 /opt/biomni/a1-kernel-prototype/venv）
  --rscript <path>     Rscript（默认 /opt/biomni/r-runtime/bin/Rscript）
  --prefix <dir>       CLI 安装根（默认 /opt/biomni/cli-tools）
  --data-lake <dir>    数据湖根，供 verify 使用（默认 /opt/biomni/data-lake）
  --force              已装也重装
  --dry-run            只打印每个子脚本会执行的命令
  --skip-apt           跳过所有 apt 系统依赖补齐
  --allow-low-space    空间不足也继续（透传给三个子脚本；默认各处 exit 4）
  --no-verify          不跑最后的只读自检
  --verify-out <path>  自检 JSON 另存一份
  --log-dir <dir>      日志目录（默认 /var/log/bioagent）
  -h, --help           显示本帮助

示例:
  # 看全部动作
  sudo deploy/gcp-a1/install-science-stack.sh --dry-run
  # 只补 Python（先止血）
  sudo deploy/gcp-a1/install-science-stack.sh --only python
  # 补完顺手出证据
  sudo deploy/gcp-a1/install-science-stack.sh --verify-out /var/log/bioagent/science-stack.json
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --only)       [[ $# -ge 2 ]] || { echo "错误: --only 缺少参数" >&2; exit 2; }; COMPONENTS="$2"; shift 2 ;;
    --only=*)     COMPONENTS="${1#*=}"; shift ;;
    --packages)   [[ $# -ge 2 ]] || { echo "错误: --packages 缺少参数" >&2; exit 2; }; PKG_FILTER="$2"; shift 2 ;;
    --packages=*) PKG_FILTER="${1#*=}"; shift ;;
    --venv)       [[ $# -ge 2 ]] || { echo "错误: --venv 缺少参数" >&2; exit 2; }; VENV="$2"; shift 2 ;;
    --venv=*)     VENV="${1#*=}"; shift ;;
    --rscript)    [[ $# -ge 2 ]] || { echo "错误: --rscript 缺少参数" >&2; exit 2; }; RSCRIPT="$2"; shift 2 ;;
    --rscript=*)  RSCRIPT="${1#*=}"; shift ;;
    --prefix)     [[ $# -ge 2 ]] || { echo "错误: --prefix 缺少参数" >&2; exit 2; }; PREFIX="$2"; shift 2 ;;
    --prefix=*)   PREFIX="${1#*=}"; shift ;;
    --data-lake)  [[ $# -ge 2 ]] || { echo "错误: --data-lake 缺少参数" >&2; exit 2; }; DATA_LAKE="$2"; shift 2 ;;
    --data-lake=*) DATA_LAKE="${1#*=}"; shift ;;
    --verify-out) [[ $# -ge 2 ]] || { echo "错误: --verify-out 缺少参数" >&2; exit 2; }; VERIFY_OUT="$2"; shift 2 ;;
    --verify-out=*) VERIFY_OUT="${1#*=}"; shift ;;
    --force)      FORCE=1; shift ;;
    --dry-run)    DRY_RUN=1; shift ;;
    --skip-apt)   SKIP_APT=1; shift ;;
    --allow-low-space) ALLOW_LOW_SPACE=1; shift ;;
    --no-verify)  NO_VERIFY=1; shift ;;
    --log-dir)    [[ $# -ge 2 ]] || { echo "错误: --log-dir 缺少参数" >&2; exit 2; }; LOG_DIR="$2"; shift 2 ;;
    --log-dir=*)  LOG_DIR="${1#*=}"; shift ;;
    -h|--help)    usage; exit 0 ;;
    *) echo "错误: 未知参数 $1（看 --help）" >&2; exit 2 ;;
  esac
done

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

log()  { printf '[%s] %s\n' "$(date -u +%Y%m%dT%H%M%SZ)" "$*"; }
err()  { printf '[%s] ERROR %s\n' "$(date -u +%Y%m%dT%H%M%SZ)" "$*"; }
warn() { printf '[%s] WARN  %s\n' "$(date -u +%Y%m%dT%H%M%SZ)" "$*"; }
DRY()  { printf '%s\n' "$*"; }
human() { numfmt --to=iec --suffix=B "$1" 2>/dev/null || echo "$1 bytes"; }

# 磁盘预算横幅：根盘 194G 已用 187G，只剩 6.9G，三步合计约 4.0G。
# 这里只做**提示**（不 exit）：真正拦人的是三个子脚本各自的 disk_precheck，
# 因为它们知道"这一步"到底需要多少。
report_disk_budget() {
  local total=$(( BUDGET_PYTHON + BUDGET_R + BUDGET_CLI ))
  local target="/opt"
  while [[ ! -d "$target" ]]; do
    local up
    up="$(dirname "$target")"
    [[ "$up" == "$target" ]] && break
    target="$up"
  done

  log "磁盘预算: Python $(human "$BUDGET_PYTHON") + R $(human "$BUDGET_R") + CLI $(human "$BUDGET_CLI") = $(human "$total")（增量合计）"

  local avail
  avail="$( { df -B1 --output=avail "$target" 2>/dev/null || :; } | tail -n 1 | tr -d ' ')"
  if [[ ! "$avail" =~ ^[0-9]+$ ]]; then
    warn "无法读取 ${target} 可用空间，跳过预算核对"
    return 0
  fi
  log "当前可用: $(human "$avail")（${target}）"

  if (( avail < total )); then
    warn "可用空间小于三步合计预算：$(human "$avail") < $(human "$total")"
    warn "建议分三次跑（--only python / --only r / --only cli），每步之间先腾空间；"
    warn "或先清 /opt/build 3.2G 与 /opt/release-build 1.6G（构建产物，需人工确认，本脚本不删）"
  fi
}

STEP_FAILED=()
STEP_PASSED=()

selected() {
  local needle
  local IFS=','
  for needle in $COMPONENTS; do
    if [[ "$needle" == "$1" ]]; then
      return 0
    fi
  done
  return 1
}

# 公共参数：只转发显式给过的开关，避免子脚本收到无意义默认值。
COMMON_ARGS=()
[[ "$DRY_RUN" == "1" ]]   && COMMON_ARGS+=(--dry-run)
[[ "$FORCE" == "1" ]]     && COMMON_ARGS+=(--force)
[[ "$SKIP_APT" == "1" ]]  && COMMON_ARGS+=(--skip-apt)
[[ "$ALLOW_LOW_SPACE" == "1" ]] && COMMON_ARGS+=(--allow-low-space)
COMMON_ARGS+=(--log-dir "$LOG_DIR")

step() { # <label> <script> [args...]
  local label="$1" script="$2"; shift 2
  local path="${SCRIPT_DIR}/${script}"
  log "▶ ${label}: ${script} $*"

  if [[ ! -x "$path" ]]; then
    if [[ -f "$path" ]]; then
      err "  ${script} 存在但不可执行（chmod +x 修一下）"
    else
      err "  找不到 ${script}（应与本脚本同在 ${SCRIPT_DIR}）"
    fi
    STEP_FAILED+=("$label")
    return 1
  fi

  # 先抓退出码再分支：`if cmd; then` 之后 $? 是 if 语句自身的状态（恒 0），
  # 直接读会把失败报成 rc=0。
  local rc=0
  "$path" "$@" || rc=$?

  if (( rc == 0 )); then
    log "✔ ${label} 完成"
    STEP_PASSED+=("$label")
    return 0
  fi

  err "✘ ${label} 失败（rc=${rc}）"
  STEP_FAILED+=("${label}")
  return 1
}

main() {
  log "============================================================"
  log "A1 科学栈补齐: components=${COMPONENTS}"
  log "  venv=${VENV}"
  log "  rscript=${RSCRIPT}"
  log "  prefix=${PREFIX}"
  log "  dry-run=${DRY_RUN} force=${FORCE} skip-apt=${SKIP_APT}"
  log "  ⚠ 安装流量走**宿主网络**，不经沙箱出网代理"
  log "============================================================"
  report_disk_budget

  # 1. Python
  if selected "python"; then
    local py_args=("${COMMON_ARGS[@]}" --venv "$VENV")
    [[ -n "$PKG_FILTER" ]] && py_args+=(--only "$PKG_FILTER")
    step "python-science" "install-python-science.sh" "${py_args[@]}"
  fi

  # 2. R
  if selected "r"; then
    local r_args=("${COMMON_ARGS[@]}" --rscript "$RSCRIPT")
    [[ -n "$PKG_FILTER" ]] && r_args+=(--only "$PKG_FILTER")
    step "r-science" "install-r-science.sh" "${r_args[@]}"
  fi

  # 3. CLI
  if selected "cli"; then
    local cli_args=("${COMMON_ARGS[@]}" --prefix "$PREFIX")
    step "cli-tools" "install-cli-tools.sh" "${cli_args[@]}"
  fi

  # 4. verify（只读，永远不因安装失败而跳过 —— 失败时更需要证据）
  if selected "verify" && [[ "$NO_VERIFY" != "1" ]]; then
    local v_args=(--venv "$VENV" --rscript "$RSCRIPT" --prefix "$PREFIX" --data-lake "$DATA_LAKE")
    [[ -n "$VERIFY_OUT" ]] && v_args+=(--out "$VERIFY_OUT")
    step "verify" "verify-science-stack.sh" "${v_args[@]}"
  fi

  log "============================================================"
  log "SUMMARY pass=${#STEP_PASSED[@]} fail=${#STEP_FAILED[@]}"
  if (( ${#STEP_PASSED[@]} > 0 )); then log "  passed: ${STEP_PASSED[*]}"; fi
  if (( ${#STEP_FAILED[@]} > 0 )); then
    err "  failed: ${STEP_FAILED[*]}"
    err "逐项日志在 ${LOG_DIR}；单点重试示例:"
    err "  sudo ${SCRIPT_DIR}/install-python-science.sh --only pysam --force"
    err "  sudo ${SCRIPT_DIR}/install-r-science.sh --only xcms --force"
    err "  sudo ${SCRIPT_DIR}/install-cli-tools.sh --only plink2 --force"
    log "日志: ${LOG_FILE}"
    exit 1
  fi
  log "全部完成。下一步:"
  log "  1) systemd drop-in 注入 PATH=${PREFIX}/bin:/opt/biomni/r-runtime/bin"
  log "  2) deploy/gcp-a1/sync-data-lake.sh --from-tianhe --dry-run"
  log "  3) deploy/gcp-a1/run-isolation-tests.sh"
  log "日志: ${LOG_FILE}"
  exit 0
}

main
