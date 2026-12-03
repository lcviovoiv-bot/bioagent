#!/usr/bin/env bash
# install-python-science.sh — 补齐 A1 kernel venv 的科学栈缺口（只补缺口，不整体升级）。
#
# 设计约束（务必先读）：
#   1. 目标 venv 已经装了 314 个包（pandas 2.3.3 / numpy 2.1.0 / scipy 1.17.1 /
#      scikit-learn 1.9.1 / scanpy / rdkit / harmonypy ...），**不能**整体 upgrade。
#      所有 pip 调用都带 `-c <constraints>` + `--upgrade-strategy only-if-needed`，
#      约束文件把核心包钉死在实际已装版本上，pip 只能"顺手"补新包的缺失依赖。
#   2. 每项先探测 `import <module>`，已装即打印 SKIP，--force 才重装。
#   3. 编译型包（pysam / pybedtools）先补 apt 的 -dev 头文件，否则 pip 会甩一屏
#      gcc 报错，运维看不出根因。
#   4. 本脚本在**宿主 shell** 里跑（不经沙箱），直连 pypi 是允许的；但如果宿主机
#      走的是白名单出口代理，需要先 export 好 HTTPS_PROXY 再执行。
#
# 退出码：0 全部就绪 / 1 有单项失败（见 SUMMARY）/ 2 配置问题 / 3 网络不可用 / 4 磁盘不足
set -Eeuo pipefail

SCRIPT_NAME="$(basename "${BASH_SOURCE[0]}" .sh)"
readonly SCRIPT_NAME
readonly DEFAULT_VENV="/opt/biomni/a1-kernel-prototype/venv"
readonly DEFAULT_LOG_DIR="/var/log/bioagent"
readonly DEFAULT_WORK_DIR="/var/tmp/bioagent-a1"

VENV="${DEFAULT_VENV}"
LOG_DIR="${DEFAULT_LOG_DIR}"
WORK_DIR="${DEFAULT_WORK_DIR}"
CONSTRAINTS_IN=""
DRY_RUN=0
FORCE=0
SKIP_APT=0
ALLOW_LOW_SPACE=0
ONLY_FILTER=""
# 本脚本需要的**增量**空间估算（含 pip 下载缓存 + 解包临时件）。
# 实测：26 项里 25 项合计 250–350 MB，scvi-tools 单独 ~0.9 GB → 取 1.2 GiB 上界。
readonly NEED_BYTES=$(( 1229 * 1024 * 1024 ))   # ≈1.2 GiB

usage() {
  cat <<'USAGE'
install-python-science.sh — 补齐 A1 kernel venv 的 Python 科学栈缺口

用法:
  deploy/gcp-a1/install-python-science.sh [选项]

选项:
  --venv <dir>        目标 venv（默认 /opt/biomni/a1-kernel-prototype/venv）
  --only <列表>       只处理这些 module 名，逗号分隔，例如: skimage,pysam,cobra
  --force             已装也重装（默认已装直接 SKIP）
  --dry-run           只打印将要执行的命令，不落盘、不联网
  --skip-apt          跳过 apt 依赖补齐（自己保证 zlib/htslib/cairo 已就位）
  --allow-low-space   可用空间 < 1.2 GiB 也继续（默认 exit 4）
  --constraints <f>   使用现成的 pip 约束文件（默认在 --work-dir 下自动生成）
  --work-dir <dir>    约束文件/tmp 落地目录（默认 /var/tmp/bioagent-a1）
  --log-dir <dir>     日志目录（默认 /var/log/bioagent）
  -h, --help          显示本帮助

装什么:
  skimage=scikit-image  lifelines  libsbml=python-libsbml  cobra  pybiomart  gget
  pybedtools  pysam  pyfaidx  pyliftover  reportlab  weasyprint  markdown=Markdown
  community=python-louvain  cooler  msprime  pykalman  tdc=PyTDC  trackpy  flowkit
  FlowCytometryTools=flowcytometrytools  SimpleITK  nibabel  nilearn
  langchain_aws=langchain-aws  scvi=scvi-tools

不装什么（故意）:
  * opencv-python-headless —— venv 里已有 opencv-python 5.0.0.93，headless 变体
    会覆盖同名 cv2 模块导致冲突。
  * pandas / numpy / scipy / scikit-learn —— 已装且被全栈依赖，重装等于重编译全树。

示例:
  # 只看会做什么
  sudo deploy/gcp-a1/install-python-science.sh --dry-run
  # 只补生物信息三件套
  sudo deploy/gcp-a1/install-python-science.sh --only pysam,pybedtools,cobra
USAGE
}

# ---------------------------------------------------------------- 参数解析
while [[ $# -gt 0 ]]; do
  case "$1" in
    --venv)        [[ $# -ge 2 ]] || { echo "错误: --venv 缺少参数" >&2; exit 2; }; VENV="$2"; shift 2 ;;
    --venv=*)      VENV="${1#*=}"; shift ;;
    --only)        [[ $# -ge 2 ]] || { echo "错误: --only 缺少参数" >&2; exit 2; }; ONLY_FILTER="$2"; shift 2 ;;
    --only=*)      ONLY_FILTER="${1#*=}"; shift ;;
    --constraints) [[ $# -ge 2 ]] || { echo "错误: --constraints 缺少参数" >&2; exit 2; }; CONSTRAINTS_IN="$2"; shift 2 ;;
    --constraints=*) CONSTRAINTS_IN="${1#*=}"; shift ;;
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

# ---------------------------------------------------------------- 日志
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
# 所有输出同时进 stdout 与日志文件。
exec > >(tee -a "$LOG_FILE") 2>&1

log()  { printf '[%s] %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }
warn() { printf '[%s] WARN  %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }
err()  { printf '[%s] ERROR %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }

# dry-run 打印的命令必须能直接复制执行：不带前缀、原样输出。
DRY() { printf '%s\n' "$*"; }
run() { if (( DRY_RUN )); then DRY "$@"; else "$@"; fi; }

# ---------------------------------------------------------------- 计数器
OK_LIST=(); SKIP_LIST=(); FAIL_LIST=()
mark_ok()   { OK_LIST+=("$1"); }
mark_skip() { SKIP_LIST+=("$1"); }
mark_fail() { FAIL_LIST+=("$1"); }

# ---------------------------------------------------------------- 预检
human() { numfmt --to=iec --suffix=B "$1" 2>/dev/null || echo "$1 bytes"; }

# 空间预检（硬约束）：GCP 根盘 194G / 已用 187G / 只剩 6.9G。
# 装任何东西之前先算账；不足就 exit 4，绝不"装着看"。
# 本函数**只读**，不会清理任何东西。
disk_precheck() {
  local target="/opt"
  # 本地演练/dry-run 时 /opt 可能不存在：逐级上退到一个存在的目录再 df。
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
  err "本步骤需要: $(human "$NEED_BYTES")（增量，含 pip 缓存与解包临时件）"
  err "现有可用:   $(human "$avail")（${target}）"
  err "缺口:       $(human $(( NEED_BYTES - avail )))"
  err ""
  err "建议："
  err "  1) 先腾空间：/opt/build 3.2G 与 /opt/release-build 1.6G 是构建产物，"
  err "     与运行无关，经**人工确认**后可清理（本脚本不会替你删任何东西）"
  err "  2) 分批装：--only <少量包名> 逐批推进"
  err "  3) 不加 scvi-tools（省 ~0.9 GB）：--only 里不含 scvi"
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
  log "预检: venv=${VENV}"
  if [[ ! -x "${VENV}/bin/python" ]]; then
    if (( DRY_RUN )); then
      # dry-run 的意义就是"在任何机器上预览计划"：venv 不在也能看清要装什么。
      warn "venv 不存在（${VENV}/bin/python）—— dry-run 继续，按\"全部未装\"打印计划"
    else
      err "找不到可执行的 ${VENV}/bin/python"
      err "提示: 用 --venv 指定真实的 A1 kernel venv，或先跑 deploy/gcp-a1/setup-*.sh"
      exit 2
    fi
  fi

  log "预检: 网络出口（https://pypi.org/simple, 超时 5s）"
  if (( DRY_RUN )); then
    DRY "curl -fsS --connect-timeout 5 --max-time 5 -o /dev/null https://pypi.org/simple"
  elif ! curl -fsS --connect-timeout 5 --max-time 5 -o /dev/null https://pypi.org/simple; then
    err "GCP 出口/代理不可用：https://pypi.org/simple 探测失败"
    err "本脚本跑在宿主 shell（不进沙箱），若宿主机走白名单代理请先 export HTTPS_PROXY=..."
    exit 3
  fi

  # ---- pip 目标解释器：必须用 venv 自己的 python（`<venv>/bin/python -m pip`），
  #      绝不用裸 `pip` / `pip3`（PATH 上很可能解析到 conda 或系统 pip，装错地方）。
  # 实机布局（2026-11-30 核对，venv 是 --system-site-packages 叠在 conda env 上）:
  #   <venv>/lib/python3.11/site-packages            29 MB  ← 新装的包落这里
  #   /home/ubuntu/.local/lib/python3.11/site-packages 1.2 GB（pandas / scanpy / rdkit）
  #   conda env biomni_e1                              1.6 GB（numpy / scikit-learn）
  # ⇒ import 看到的是三者合并视图，所以"探测用 venv python"是对的；
  #   安装同样必须用这个 python，否则 pip 会写进 ~/.local 或 conda env，污染共享环境。
  if [[ -x "${VENV}/bin/python" ]]; then
    local sys_prefix
    sys_prefix="$("${VENV}/bin/python" -c 'import sys; print(sys.prefix)' 2>&1 || :)"
    local venv_real prefix_real
    venv_real="$(readlink -f "$VENV" 2>/dev/null || echo "$VENV")"
    prefix_real="$(readlink -f "$sys_prefix" 2>/dev/null || echo "$sys_prefix")"
    if [[ "$prefix_real" != "$venv_real" ]]; then
      warn "sys.prefix=${sys_prefix} 与 --venv ${VENV} 不一致：pip 可能装到非预期位置，请核对"
    else
      log "pip 目标解释器: ${VENV}/bin/python（sys.prefix 一致，新包落 venv site-packages）"
    fi
  fi

  disk_precheck

  mkdir -p "$WORK_DIR"
}

# ---------------------------------------------------------------- 约束文件
# 核心包的版本**取自 2026-11-30 的实机 pip freeze**（314 条快照）。
# 注意: 简报里写的 langgraph==1.2.20 / langchain-core==1.3.* 与实机不符，
# 实机是 langgraph 0.3.18 / langchain-core 0.3.86；约束必须按实机写，
# 否则 pip 会把 langgraph 当"需要升级"从而拖动整棵 langchain 树。
PIN_NUMPY="2.1.0"
PIN_PANDAS="2.3.3"
PIN_SCIPY="1.17.1"
PIN_SKLEARN="1.9.1"
PIN_MPL="3.11.2"
PIN_LANGGRAPH="0.3.18"
PIN_LANGCHAIN_CORE="0.3.86"
PIN_LANGCHAIN="0.3.30"
PIN_OPENCV="5.0.0.93"
PIN_SEABORN="0.13.2"
PIN_SCANPY="1.11.5"
PIN_ANNDATA="0.12.19"
PIN_HARMONYPY="2.1.0"
PIN_UMAP="0.6.0"
PIN_GSEAPY="1.3.2"
PIN_RDKIT="2026.9.2"
PIN_BIOPYTHON="1.88"
PIN_PYDANTIC="2.14.2"
PIN_NEST_ASYNCIO2="1.7.4"

CONSTRAINTS_FILE=""
prepare_constraints() {
  if [[ -n "$CONSTRAINTS_IN" ]]; then
    if [[ ! -r "$CONSTRAINTS_IN" ]]; then
      err "约束文件不可读: ${CONSTRAINTS_IN}"
      exit 2
    fi
    CONSTRAINTS_FILE="$CONSTRAINTS_IN"
    log "约束文件（外部提供）: ${CONSTRAINTS_FILE}"
    return 0
  fi
  CONSTRAINTS_FILE="${WORK_DIR}/constraints-a1-kernel.txt"
  if (( DRY_RUN )); then
    log "约束文件（将生成）: ${CONSTRAINTS_FILE}"
    DRY "install -d -m 0755 ${WORK_DIR}"
    DRY "cat > ${CONSTRAINTS_FILE} <<'EOF'   # 钉死实机已装的核心包，禁止 pip 顺带升级"
    DRY "${CONSTRAINTS_FILE} 内容: numpy==${PIN_NUMPY} pandas==${PIN_PANDAS} scipy==${PIN_SCIPY} scikit-learn==${PIN_SKLEARN} matplotlib==${PIN_MPL} langgraph==${PIN_LANGGRAPH} langchain-core==${PIN_LANGCHAIN_CORE} langchain==${PIN_LANGCHAIN} opencv-python==${PIN_OPENCV} seaborn==${PIN_SEABORN} scanpy==${PIN_SCANPY} anndata==${PIN_ANNDATA} harmonypy==${PIN_HARMONYPY} umap-learn==${PIN_UMAP} gseapy==${PIN_GSEAPY} rdkit==${PIN_RDKIT} biopython==${PIN_BIOPYTHON} pydantic==${PIN_PYDANTIC} nest-asyncio2==${PIN_NEST_ASYNCIO2}"
    DRY "EOF"
    return 0
  fi
  install -d -m 0755 "$WORK_DIR"
  cat > "${CONSTRAINTS_FILE}" <<EOF
# 自动生成 by ${SCRIPT_NAME}。用途: 让 pip 在补齐新包时"不要动"这些已装好的核心包。
# 版本取自 2026-11-30 GCP biomni-a1 实机 pip freeze。
numpy==${PIN_NUMPY}
pandas==${PIN_PANDAS}
scipy==${PIN_SCIPY}
scikit-learn==${PIN_SKLEARN}
matplotlib==${PIN_MPL}
seaborn==${PIN_SEABORN}
langgraph==${PIN_LANGGRAPH}
langchain-core==${PIN_LANGCHAIN_CORE}
langchain==${PIN_LANGCHAIN}
opencv-python==${PIN_OPENCV}
scanpy==${PIN_SCANPY}
anndata==${PIN_ANNDATA}
harmonypy==${PIN_HARMONYPY}
umap-learn==${PIN_UMAP}
gseapy==${PIN_GSEAPY}
rdkit==${PIN_RDKIT}
biopython==${PIN_BIOPYTHON}
pydantic==${PIN_PYDANTIC}
nest-asyncio2==${PIN_NEST_ASYNCIO2}
EOF
  log "约束文件已生成: ${CONSTRAINTS_FILE}"
}

# ---------------------------------------------------------------- apt 依赖
# pysam    —— 自带 htslib，但源码构建路径需要 zlib/bz2/lzma/curl 头文件；
# pybedtools —— 运行时依赖 bedtools 可执行文件（已在 PATH）+ zlib；
# weasyprint —— 纯 Python，但运行时链接 cairo/pango/gdk-pixbuf。
APT_PKGS=(
  zlib1g-dev
  libbz2-dev
  liblzma-dev
  libcurl4-openssl-dev
  libssl-dev
  libffi-dev
  pkg-config
  libcairo2
  libpango-1.0-0
  libpangocairo-1.0-0
  libgdk-pixbuf-2.0-0
  shared-mime-info
  libxml2-dev
  libxslt1-dev
)

ensure_apt_deps() {
  if (( SKIP_APT )); then
    log "跳过 apt 依赖（--skip-apt）"
    return 0
  fi
  if ! command -v dpkg >/dev/null 2>&1 || ! command -v apt-get >/dev/null 2>&1; then
    warn "不是 Debian/Ubuntu（无 dpkg/apt-get），跳过 apt 依赖；若编译型包失败请手工补头文件"
    return 0
  fi

  local missing=() pkg
  for pkg in "${APT_PKGS[@]}"; do
    if ! dpkg -s "$pkg" >/dev/null 2>&1; then
      missing+=("$pkg")
    fi
  done

  if (( ${#missing[@]} == 0 )); then
    log "apt 依赖齐全（${#APT_PKGS[@]} 项）"
    return 0
  fi

  log "缺少 ${#missing[@]} 个 apt 包: ${missing[*]}"
  if (( DRY_RUN )); then
    DRY "apt-get update -qq"
    DRY "apt-get install -y --no-install-recommends ${missing[*]}"
    return 0
  fi

  if [[ "$(id -u)" -ne 0 ]]; then
    warn "非 root，无法 apt-get；编译型包（pysam/pybedtools）可能需要先手工补齐，"
    warn "否则 pip 会以 gcc 报错的方式失败。可重跑: sudo $0 --only pysam,pybedtools"
    return 0
  fi

  if ! DEBIAN_FRONTEND=noninteractive apt-get update -qq; then
    err "apt-get update 失败（镜像源/代理问题）。受阻包: ${missing[*]}"
    err "手工解法: sudo apt-get install -y --no-install-recommends ${missing[*]}"
    mark_fail "apt-deps"
    return 0
  fi
  if ! DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${missing[@]}"; then
    err "apt-get install 失败: ${missing[*]}"
    err "pip 的编译型包会因此失败；请先修好 apt 再重跑本脚本"
    mark_fail "apt-deps"
    return 0
  fi
  log "apt 依赖补齐完成"
}

# ---------------------------------------------------------------- 探测表
# 格式: "import 名:pip 包名"。左边是上游代码里真实出现的 import，右边是 PyPI 分发名。
TARGETS=(
  "skimage:scikit-image"
  "lifelines:lifelines"
  "libsbml:python-libsbml"
  "cobra:cobra"
  "pybiomart:pybiomart"
  "gget:gget"
  "pybedtools:pybedtools"
  "pysam:pysam"
  "pyfaidx:pyfaidx"
  "pyliftover:pyliftover"
  "reportlab:reportlab"
  "weasyprint:weasyprint"
  "markdown:Markdown"
  "community:python-louvain"
  "cooler:cooler"
  "msprime:msprime"
  "pykalman:pykalman"
  "tdc:PyTDC"
  "trackpy:trackpy"
  "flowkit:flowkit"
  "FlowCytometryTools:flowcytometrytools"
  "SimpleITK:SimpleITK"
  "nibabel:nibabel"
  "nilearn:nilearn"
  "langchain_aws:langchain-aws"
  "scvi:scvi-tools"
)

# nest_asyncio 特殊处理：实机装的是 nest-asyncio2，模块名同为 nest_asyncio，
# 探测 import 即可，任何情况下都不要重装（重装会让 nest-asyncio 与 nest-asyncio2 互踩）。
NEST_MODULE="nest_asyncio"

module_installed() {
  local module="$1"
  "${VENV}/bin/python" -c "import ${module}" >/dev/null 2>&1
}

module_version() {
  local module="$1"
  "${VENV}/bin/python" - "${module}" <<'PY' 2>/dev/null || echo "SKIP_VERSION"
import importlib
import sys

name = sys.argv[1]
try:
    mod = importlib.import_module(name)
except Exception:  # noqa: BLE001 - 探测失败也要给调用方一个值
    print("SKIP_VERSION")
    raise SystemExit(0)
print(getattr(mod, "__version__", "SKIP_VERSION"))
PY
}

selected() {
  local name="$1"
  if [[ -z "$ONLY_FILTER" ]]; then
    return 0
  fi
  local needle
  local IFS=','
  for needle in $ONLY_FILTER; do
    if [[ "$needle" == "$name" ]]; then
      return 0
    fi
  done
  return 1
}

# ---------------------------------------------------------------- 主流程
install_one() {
  local module="$1" spec="$2"
  local pip_cmd=(
    # 用 venv 自己的 python 跑 pip：等价于"该 venv 的 pip"，但不会因 PATH 解析错解释器。
    "${VENV}/bin/python" -m pip install
    --no-input
    --disable-pip-version-check
    --upgrade-strategy only-if-needed
    -c "$CONSTRAINTS_FILE"
    "$spec"
  )

  if (( ! FORCE )) && module_installed "$module"; then
    log "SKIP  ${module} 已可 import（$(module_version "$module")）"
    mark_skip "$module"
    return 0
  fi

  log "INSTALL ${spec}（探测名: ${module}）"
  if (( DRY_RUN )); then
    DRY "${pip_cmd[*]}"
    mark_ok "$module"
    return 0
  fi

  if ! "${pip_cmd[@]}"; then
    err "pip install ${spec} 失败"
    err "  编译型包（pysam/pybedtools/weasyprint）常见原因: 缺 -dev 头文件 或 出口被墙"
    err "  定位: 重跑 sudo $0 --only ${module} --skip-apt 看完整 pip 输出"
    mark_fail "$module"
    return 0
  fi

  # 装完立刻自检 import，pip 说成功不等于能 import（缺 .so 很常见）。
  if module_installed "$module"; then
    local ver
    ver="$(module_version "$module")"
    log "OK    ${module} == ${ver}"
    mark_ok "$module"
  else
    err "装完仍无法 import ${module}（pip 成功但运行期缺依赖，检查 apt 库）"
    mark_fail "$module"
  fi
}

handle_nest_asyncio() {
  if ! selected "nest_asyncio"; then
    return 0
  fi
  if module_installed "$NEST_MODULE"; then
    log "SKIP  ${NEST_MODULE} 已可 import（实机为 nest-asyncio2，模块名相同）"
    mark_skip "nest_asyncio"
  elif (( DRY_RUN )); then
    # dry-run 的 venv 可能根本不存在（在任意机器上预览计划），此时探测失败不代表缺包。
    warn "dry-run: 无法探测 ${NEST_MODULE}（venv 不可用）—— 正式执行时会重新探测"
    mark_skip "nest_asyncio"
  else
    warn "${NEST_MODULE} 无法 import。实机应是 nest-asyncio2==${PIN_NEST_ASYNCIO2}，"
    warn "不要装 nest-asyncio（两者模块名相同会互踩）。请核对 pip freeze。"
    mark_fail "nest_asyncio"
  fi
}

summary_and_exit() {
  log "------------------------------------------------------------"
  log "SUMMARY ok=${#OK_LIST[@]} skip=${#SKIP_LIST[@]} fail=${#FAIL_LIST[@]}"
  local item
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
  log "全部 Python 缺口已就绪。日志: ${LOG_FILE}"
  return 0
}

main() {
  log "== ${SCRIPT_NAME} ==  dry-run=${DRY_RUN} force=${FORCE} only=${ONLY_FILTER:-<all>}"
  preflight
  prepare_constraints
  ensure_apt_deps

  local entry module spec
  for entry in "${TARGETS[@]}"; do
    module="${entry%%:*}"
    spec="${entry#*:}"
    if ! selected "$module"; then
      continue
    fi
    # scvi-tools 是唯一会拖 torch 的项：CPU 轮子 ~0.9 GB，默认 PyPI index 还可能带
    # nvidia-* 依赖（合计数 GB）。在只剩 17 GB 的机器上必须先给出提示。
    if [[ "$module" == "scvi" ]]; then
      warn "scvi-tools 依赖 torch：CPU 轮子约 0.9 GB（默认 index 若带 CUDA 依赖可达数 GB）"
      warn "  空间紧就跳过它（--only 里不含 scvi）；只想装 CPU 版可单独执行:"
      warn "  ${VENV}/bin/python -m pip install -c ${CONSTRAINTS_FILE:-<constraints>} --upgrade-strategy only-if-needed \\"
      warn "    --extra-index-url https://download.pytorch.org/whl/cpu scvi-tools"
    fi
    install_one "$module" "$spec"
  done
  handle_nest_asyncio

  summary_and_exit
}

main
