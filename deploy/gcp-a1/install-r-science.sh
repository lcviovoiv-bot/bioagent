#!/usr/bin/env bash
# install-r-science.sh — 补齐 /opt/biomni/r-runtime（R 4.4.3 / Bioconductor 3.20）的缺口包。
#
# 已装（不要重装）: DESeq2 1.46.0 / apeglm / clusterProfiler 4.14.0 / org.Hs.eg.db / GO.db
# 缺 18 个: edgeR, limma, dada2, xcms, flowCore, impute, preprocessCore (Bioc)
#           lme4, readr, harmony, devtools, remotes, Hmisc, foreach, doParallel,
#           dynamicTreeCut, fastcluster, WGCNA (CRAN)
#
# 设计约束：
#   1. 一律 `BiocManager::install(..., update = FALSE, ask = FALSE)` —— 绝不让 Bioc
#      顺手升级 DESeq2/clusterProfiler 那一坨（Bioc 3.20 里升级会连带重编译半天）。
#   2. Ncpus 取 min(4, nproc)：dada2/xcms 是 C++ 大工程，单核会跑到 2 小时。
#   3. 顺序固定：先 CRAN 基础件，再 Bioc；WGCNA 依赖链
#      impute → preprocessCore → dynamicTreeCut → fastcluster → foreach/doParallel
#      → Hmisc → WGCNA，不能打乱。
#   4. 每包一个独立 Rscript 进程：某包编译失败只记 FAILED，不中断后面的包。
#   5. options(timeout = 1800)：dada2/xcms 的源码包下载 + 编译经常超过默认 60s。
#
# 退出码：0 就绪 / 1 有失败项 / 2 配置问题 / 3 网络不可用 / 4 磁盘不足
set -Eeuo pipefail

SCRIPT_NAME="$(basename "${BASH_SOURCE[0]}" .sh)"
readonly SCRIPT_NAME
readonly DEFAULT_RSCRIPT="/opt/biomni/r-runtime/bin/Rscript"
readonly DEFAULT_LOG_DIR="/var/log/bioagent"
readonly DEFAULT_WORK_DIR="/var/tmp/bioagent-a1"
readonly CRAN_MIRROR="https://cloud.r-project.org"

RSCRIPT="${DEFAULT_RSCRIPT}"
LOG_DIR="${DEFAULT_LOG_DIR}"
WORK_DIR="${DEFAULT_WORK_DIR}"
DRY_RUN=0
FORCE=0
SKIP_APT=0
ALLOW_LOW_SPACE=0
ONLY_FILTER=""
# 增量空间估算：装好 ~250–300 MB，但 dada2/xcms(mzR) 编译峰值临时件很大 → 取 2.0 GiB 上界。
readonly NEED_BYTES=$(( 2048 * 1024 * 1024 ))   # ≈2.0 GiB

usage() {
  cat <<'USAGE'
install-r-science.sh — 补齐 A1 宿主 R 运行时的生物信息缺口包

用法:
  deploy/gcp-a1/install-r-science.sh [选项]

选项:
  --rscript <path>    Rscript 路径（默认 /opt/biomni/r-runtime/bin/Rscript）
  --only <列表>       只处理这些包，逗号分隔，例如: edgeR,xcms
  --force             已装也重装
  --dry-run           只打印将要执行的命令
  --skip-apt          跳过 apt 系统依赖补齐
  --allow-low-space   可用空间 < 2.0 GiB 也继续（默认 exit 4）
  --work-dir <dir>    临时 R 脚本落地目录（默认 /var/tmp/bioagent-a1）
  --log-dir <dir>     日志目录（默认 /var/log/bioagent）
  -h, --help          显示本帮助

安装顺序（固定，勿改）:
  CRAN: readr → remotes → devtools → dynamicTreeCut → fastcluster → foreach
        → doParallel → Hmisc → lme4 → harmony
  Bioc: impute → preprocessCore → edgeR → limma → flowCore → dada2 → xcms
  CRAN: WGCNA（依赖上面整条链，必须最后）

注意:
  * CRAN 的 `harmony` 与 Python 的 `harmonypy` **不是**同一个东西：前者是 R 版
    的 Harmony 批次校正，后者是 Python 实现，两者算法同源但互不替代。
  * `impute` / `preprocessCore` 虽在 CRAN 也有历史版本，但这里统一走 Bioconductor
    3.20，避免版本错配导致 WGCNA 编译失败。
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --rscript)     [[ $# -ge 2 ]] || { echo "错误: --rscript 缺少参数" >&2; exit 2; }; RSCRIPT="$2"; shift 2 ;;
    --rscript=*)   RSCRIPT="${1#*=}"; shift ;;
    --only)        [[ $# -ge 2 ]] || { echo "错误: --only 缺少参数" >&2; exit 2; }; ONLY_FILTER="$2"; shift 2 ;;
    --only=*)      ONLY_FILTER="${1#*=}"; shift ;;
    --work-dir)    [[ $# -ge 2 ]] || { echo "错误: --work-dir 缺少参数" >&2; exit 2; }; WORK_DIR="$2"; shift 2 ;;
    --work-dir=*)  WORK_DIR="${1#*=}"; shift ;;
    --log-dir)     [[ $# -ge 2 ]] || { echo "错误: --log-dir 缺少参数" >&2; exit 2; }; LOG_DIR="$2"; shift 2 ;;
    --log-dir=*)   LOG_DIR="${1#*=}"; shift ;;
    --force)       FORCE=1; shift ;;
    --dry-run)     DRY_RUN=1; shift ;;
    --skip-apt)    SKIP_APT=1; shift ;;
    --allow-low-space) ALLOW_LOW_SPACE=1; shift ;;
    -h|--help)     usage; exit 0 ;;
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

log()  { printf '[%s] %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }
warn() { printf '[%s] WARN  %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }
err()  { printf '[%s] ERROR %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }
DRY()  { printf '%s\n' "$*"; }

OK_LIST=(); SKIP_LIST=(); FAIL_LIST=()

# ---------------------------------------------------------------- 预检
human() { numfmt --to=iec --suffix=B "$1" 2>/dev/null || echo "$1 bytes"; }

# 空间预检（硬约束）：GCP 根盘 194G / 已用 187G / 只剩 6.9G。
# dada2 与 xcms(mzR) 的源码编译临时件能吃掉 1–2 GB，所以必须提前算账，不足就 exit 4。
# 本函数**只读**，不会清理任何东西。
disk_precheck() {
  local target="/opt"
  while [[ ! -d "$target" ]]; do
    local up
    up="$(dirname "$target")"
    [[ "$up" == "$target" ]] && break
    target="$up"
  done

  local avail
  avail="$( { df -B1 --output=avail "$target" 2>/dev/null || :; } | tail -n 1 | tr -d ' ')"
  if [[ ! "$avail" =~ ^[0-9]+$ ]]; then
    warn "无法读取 ${target} 的可用空间（df 不可用/输出异常），跳过空间预检"
    return 0
  fi

  if (( avail >= NEED_BYTES )); then
    log "磁盘预检通过: 需要 $(human "$NEED_BYTES")，可用 $(human "$avail")（${target}）"
    return 0
  fi

  err "================ 空间不足，已拒绝安装 (exit 4) ================"
  err "本步骤需要: $(human "$NEED_BYTES")（增量，含 dada2/xcms 编译临时件）"
  err "现有可用:   $(human "$avail")（${target}）"
  err "缺口:       $(human $(( NEED_BYTES - avail )))"
  err ""
  err "建议："
  err "  1) 先腾空间：/opt/build 3.2G 与 /opt/release-build 1.6G 是构建产物，"
  err "     与运行无关，经**人工确认**后可清理（本脚本不会替你删任何东西）"
  err "  2) 分批装：先 --only edgeR,limma（快），再 --only dada2、--only xcms（重）"
  err "  3) 临时调大 TMPDIR 到大盘，减少 /opt 上的一次性占用"
  err ""
  err "确认算过账再绕过: --allow-low-space"
  err "=============================================================="
  if (( ALLOW_LOW_SPACE )); then
    warn "--allow-low-space 已开启：继续，但可能把盘写满"
    return 0
  fi
  exit 4
}

preflight() {
  log "预检: Rscript=${RSCRIPT}"
  if [[ ! -x "$RSCRIPT" ]]; then
    if (( DRY_RUN )); then
      warn "Rscript 不存在（${RSCRIPT}）—— dry-run 继续，按\"全部未装\"打印计划"
    else
      err "找不到可执行的 Rscript: ${RSCRIPT}"
      err "提示: 用 --rscript 指定，例如 /opt/biomni/r-runtime/bin/Rscript"
      exit 2
    fi
  fi

  log "预检: 网络出口（${CRAN_MIRROR}, 超时 5s）"
  if (( DRY_RUN )); then
    DRY "curl -fsS --connect-timeout 5 --max-time 5 -o /dev/null ${CRAN_MIRROR}"
  elif ! curl -fsS --connect-timeout 5 --max-time 5 -o /dev/null "$CRAN_MIRROR"; then
    err "GCP 出口/代理不可用：${CRAN_MIRROR} 探测失败（exit 3）"
    err "本脚本跑在宿主 shell（不进沙箱），若有白名单代理请先 export HTTPS_PROXY=..."
    exit 3
  fi

  disk_precheck

  mkdir -p "$WORK_DIR"
}

# ---------------------------------------------------------------- apt 依赖
R_APT_PKGS=(
  build-essential
  gfortran
  pkg-config
  cmake
  zlib1g-dev
  libbz2-dev
  liblzma-dev
  libcurl4-openssl-dev
  libssl-dev
  libxml2-dev
  libgit2-dev
  libnetcdf-dev
  libhdf5-dev
  libglpk-dev
  libgsl-dev
  libnlopt-dev
  libfontconfig1-dev
  libfreetype6-dev
  libpng-dev
  libtiff-dev
  libjpeg-dev
  libharfbuzz-dev
  libfribidi-dev
  libproj-dev
  libgeos-dev
  libudunits2-dev
)

ensure_apt_deps() {
  if (( SKIP_APT )); then
    log "跳过 apt 依赖（--skip-apt）"
    return 0
  fi
  if ! command -v dpkg >/dev/null 2>&1 || ! command -v apt-get >/dev/null 2>&1; then
    warn "不是 Debian/Ubuntu，跳过 apt 依赖；dada2/xcms 可能需要 netcdf/hdf5 头文件"
    return 0
  fi

  local missing=() pkg
  for pkg in "${R_APT_PKGS[@]}"; do
    if ! dpkg -s "$pkg" >/dev/null 2>&1; then
      missing+=("$pkg")
    fi
  done

  if (( ${#missing[@]} == 0 )); then
    log "apt 依赖齐全（${#R_APT_PKGS[@]} 项）"
    return 0
  fi

  log "缺少 ${#missing[@]} 个 apt 包（dada2/xcms/WGCNA 编译必需）"
  if (( DRY_RUN )); then
    DRY "apt-get update -qq"
    DRY "apt-get install -y --no-install-recommends ${missing[*]}"
    return 0
  fi

  if [[ "$(id -u)" -ne 0 ]]; then
    warn "非 root，无法 apt-get。dada2(xcms) 会因缺 netcdf/hdf5 头文件编译失败。"
    warn "建议: sudo apt-get install -y --no-install-recommends ${missing[*]}"
    return 0
  fi

  if ! DEBIAN_FRONTEND=noninteractive apt-get update -qq; then
    err "apt-get update 失败；受阻包: ${missing[*]}"
    FAIL_LIST+=("apt-deps")
    return 0
  fi
  if ! DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${missing[@]}"; then
    err "apt-get install 失败: ${missing[*]}"
    FAIL_LIST+=("apt-deps")
    return 0
  fi
  log "apt 依赖补齐完成"
}

# ---------------------------------------------------------------- 探测
pkg_installed() {
  local pkg="$1"
  "$RSCRIPT" -e "quit(status = !requireNamespace(\"${pkg}\", quietly = TRUE))" >/dev/null 2>&1
}

pkg_version() {
  local pkg="$1"
  "$RSCRIPT" -e "cat(as.character(utils::packageVersion(\"${pkg}\")))" 2>/dev/null || echo "SKIP_VERSION"
}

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

# ---------------------------------------------------------------- 安装
# 用临时 R 脚本文件而不是 -e 长串：xcms/dada2 编译报错几百行，需要行号才能定位。
write_r_program() {
  local pkg="$1" repo="$2" out="$3"
  cat > "$out" <<EOF
# 自动生成 by ${SCRIPT_NAME} —— 只装一个包，失败只影响自己。
options(timeout = 1800)
options(repos = c(CRAN = "${CRAN_MIRROR}"))
options(Ncpus = min(4L, max(1L, parallel::detectCores(logical = TRUE))))

if (!suppressPackageStartupMessages(requireNamespace("BiocManager", quietly = TRUE))) {
  message("R_ERROR: BiocManager 缺失，无法解析 Bioconductor 仓库")
  quit(status = 1L)
}

repos <- c(BiocManager::repositories(), CRAN = "${CRAN_MIRROR}")

message("R_INSTALL: ${pkg} (repo=${repo}) Ncpus=", getOption("Ncpus"))
ok <- tryCatch({
  BiocManager::install(
    "${pkg}",
    update = FALSE,      # 绝不连带升级 DESeq2/clusterProfiler 那一批
    ask = FALSE,
    Ncpus = getOption("Ncpus"),
    repos = repos,
    quiet = TRUE
  )
  requireNamespace("${pkg}", quietly = TRUE)
}, error = function(e) {
  message("R_ERROR: ", conditionMessage(e))
  FALSE
})

if (!ok) {
  message("R_FAILED: ${pkg}")
  quit(status = 1L)
}
message("R_OK: ${pkg} == ", as.character(utils::packageVersion("${pkg}")))
quit(status = 0L)
EOF
}

install_one() {
  local pkg="$1" repo="$2"

  if (( ! FORCE )) && pkg_installed "$pkg"; then
    log "SKIP  ${pkg} 已装（$(pkg_version "$pkg")）"
    SKIP_LIST+=("$pkg")
    return 0
  fi

  log "INSTALL ${pkg}（repo=${repo}）"

  # dry-run：给一条可直接复制执行的一行式，语义与临时脚本等价。
  if (( DRY_RUN )); then
    DRY "${RSCRIPT} -e 'options(timeout=1800, repos=c(CRAN=\"${CRAN_MIRROR}\"), Ncpus=min(4L,parallel::detectCores())); BiocManager::install(\"${pkg}\", update=FALSE, ask=FALSE, Ncpus=getOption(\"Ncpus\"), repos=c(BiocManager::repositories(), CRAN=\"${CRAN_MIRROR}\"))'"
    OK_LIST+=("$pkg")
    return 0
  fi

  local script
  script="$(mktemp "${WORK_DIR}/${pkg}.XXXXXX.R")"
  write_r_program "$pkg" "$repo" "$script"
  log "  → R 脚本: ${script}"

  if "$RSCRIPT" --vanilla "$script"; then
    log "OK    ${pkg} == $(pkg_version "$pkg")"
    OK_LIST+=("$pkg")
    rm -f "$script"
  else
    err "R 包 ${pkg} 安装失败（完整输出见 ${LOG_FILE}，R 脚本留在 ${script} 便于复盘）"
    err "  常见原因: 缺 netcdf/hdf5/gfortran、Bioconductor 源不通、编译内存不足"
    FAIL_LIST+=("$pkg")
  fi
}

# ---------------------------------------------------------------- 主流程
# 顺序固定：CRAN 基础 → Bioc → WGCNA 收尾。
ORDERED_PKGS=(
  "readr:CRAN"
  "remotes:CRAN"
  "devtools:CRAN"
  "dynamicTreeCut:CRAN"
  "fastcluster:CRAN"
  "foreach:CRAN"
  "doParallel:CRAN"
  "Hmisc:CRAN"
  "lme4:CRAN"
  "harmony:CRAN"
  "impute:Bioc"
  "preprocessCore:Bioc"
  "edgeR:Bioc"
  "limma:Bioc"
  "flowCore:Bioc"
  "dada2:Bioc"
  "xcms:Bioc"
  "WGCNA:CRAN"
)

summary_and_exit() {
  log "------------------------------------------------------------"
  log "SUMMARY ok=${#OK_LIST[@]} skip=${#SKIP_LIST[@]} fail=${#FAIL_LIST[@]}"
  if (( ${#OK_LIST[@]} > 0 )); then
    log "  installed/attempted: ${OK_LIST[*]}"
  fi
  if (( ${#SKIP_LIST[@]} > 0 )); then
    log "  already-present:     ${SKIP_LIST[*]}"
  fi
  if (( ${#FAIL_LIST[@]} > 0 )); then
    err "  FAILED:              ${FAIL_LIST[*]}"
    err "日志: ${LOG_FILE}"
    return 1
  fi
  log "R 缺口包已就绪。版本核对: deploy/gcp-a1/verify-science-stack.sh"
  log "日志: ${LOG_FILE}"
  return 0
}

main() {
  log "== ${SCRIPT_NAME} ==  dry-run=${DRY_RUN} force=${FORCE} only=${ONLY_FILTER:-<all>}"
  preflight
  ensure_apt_deps

  local entry pkg repo
  for entry in "${ORDERED_PKGS[@]}"; do
    pkg="${entry%%:*}"
    repo="${entry#*:}"
    if ! selected "$pkg"; then
      continue
    fi
    install_one "$pkg" "$repo"
  done

  summary_and_exit
}

main
