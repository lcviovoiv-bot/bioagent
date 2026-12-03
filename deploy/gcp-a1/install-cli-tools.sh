#!/usr/bin/env bash
# install-cli-tools.sh — 把生信 CLI 缺口装进 /opt/biomni/cli-tools/bin（自包含目录，不污染 /usr/local）。
#
# 只负责"二进制落到 /opt/biomni/cli-tools/bin 且可执行"。
# **PATH 注入由 systemd drop-in 负责**（deploy/a1-kernel/ 下由另一位工程师维护
# Environment=PATH=...）。本脚本 PRINTS 之后要加的 PATH，但不改任何 unit 文件。
#
# 缺口清单与来源：
#   plink2        s3.amazonaws.com/plink2-assets/plink2_linux_x86_64.zip
#   iqtree2       github.com/iqtree/iqtree2/releases 的 Linux-intel 静态包
#                 （解压后二进制可能叫 iqtree2 也可能叫 iqtree，两个名字都建链）
#   gcta64        yanglab.westlake.edu.cn/software/gcta（GitHub release 作备用源）
#   FastTree      microbesonline.org 的 FastTree.c 源码，gcc -O3 现场编译
#   muscle        github.com/rcedgar/muscle/releases 的 v5 Linux 静态二进制
#   trimmomatic   usadellab 的 zip；本脚本生成 `trimmomatic` 包装脚本调 java -jar
#   macs2         pip install --prefix /opt/biomni/cli-tools MACS2
#   mageck        pip 优先，失败回退 SourceForge 源码包 / Bitbucket git clone
#   plannotate    pip install --prefix /opt/biomni/cli-tools plannotate
#   HOMER         configureHomer.pl（**不接受 --prefix**，只能先 cd 到目标目录再跑）
#
# 退出码：0 全部就绪 / 1 有失败项 / 2 配置问题 / 3 网络不可用 / 4 磁盘不足
set -Eeuo pipefail

SCRIPT_NAME="$(basename "${BASH_SOURCE[0]}" .sh)"
readonly SCRIPT_NAME
readonly DEFAULT_PREFIX="/opt/biomni/cli-tools"
readonly DEFAULT_CACHE="/var/tmp/bioagent-cli-cache"
readonly DEFAULT_LOG_DIR="/var/log/bioagent"

# 版本集中在这里，URL 漂移时只改这一处。
readonly IQTREE_VERSION="${IQTREE_VERSION:-2.3.6}"
readonly GCTA_VERSION="${GCTA_VERSION:-1.94.1}"
readonly MUSCLE_VERSION="${MUSCLE_VERSION:-5.3}"
readonly TRIMMOMATIC_VERSION="${TRIMMOMATIC_VERSION:-0.39}"
readonly MAGECK_VERSION="${MAGECK_VERSION:-0.5.9.5}"
readonly PLINK2_URL="https://s3.amazonaws.com/plink2-assets/plink2_linux_x86_64.zip"
readonly IQTREE_URL="https://github.com/iqtree/iqtree2/releases/download/v${IQTREE_VERSION}/iqtree-${IQTREE_VERSION}-Linux-intel.tar.gz"
readonly GCTA_URL="https://yanglab.westlake.edu.cn/software/gcta/bin/gcta-${GCTA_VERSION}-linux-kernel-3-x86_64.zip"
readonly GCTA_URL_FALLBACK="https://github.com/jianyangqt/gcta/releases/download/v${GCTA_VERSION}/gcta-${GCTA_VERSION}-linux-kernel-3-x86_64.zip"
readonly FASTTREE_URL="https://www.microbesonline.org/fasttree/FastTree.c"
readonly MUSCLE_URL="https://github.com/rcedgar/muscle/releases/download/v${MUSCLE_VERSION}/muscle-linux-x86.v${MUSCLE_VERSION}"
readonly TRIMMOMATIC_URL="http://www.usadellab.org/cms/uploads/supplementary/Trimmomatic/Trimmomatic-${TRIMMOMATIC_VERSION}.zip"
readonly HOMER_CONFIGURE_URL="http://homer.ucsd.edu/homer/configureHomer.pl"
readonly MAGECK_SRC_URL="https://sourceforge.net/projects/mageck/files/${MAGECK_VERSION}/mageck-${MAGECK_VERSION}.tar.gz/download"
readonly MAGECK_GIT_URL="https://bitbucket.org/liulab/mageck.git"

PREFIX="${DEFAULT_PREFIX}"
CACHE="${DEFAULT_CACHE}"
LOG_DIR="${DEFAULT_LOG_DIR}"
BIN="${PREFIX}/bin"
ONLY_FILTER=""
DRY_RUN=0
FORCE=0
SKIP_APT=0
ALLOW_LOW_SPACE=0
# 增量空间估算：10 个工具 ~150–250 MB（含 HOMER），JRE 走 apt 约 200 MB → 取 0.8 GiB 上界。
readonly NEED_BYTES=$(( 819 * 1024 * 1024 ))   # ≈0.8 GiB

usage() {
  cat <<'USAGE'
install-cli-tools.sh — 安装 A1 宿主缺失的生信命令行工具

用法:
  deploy/gcp-a1/install-cli-tools.sh [选项]

选项:
  --prefix <dir>    安装根目录（默认 /opt/biomni/cli-tools，二进制落在 <dir>/bin）
  --cache <dir>     下载缓存（默认 /var/tmp/bioagent-cli-cache，可断点续传）
  --only <列表>     只装这些，逗号分隔。可选名:
                    plink2,iqtree2,gcta64,fasttree,muscle,trimmomatic,macs2,mageck,plannotate,homer
  --force           已存在也重装
  --dry-run         只打印命令（可直接复制执行）
  --skip-apt        跳过系统依赖（gcc/perl/java/expat/gd 等）
  --allow-low-space 可用空间 < 0.8 GiB 也继续（默认 exit 4）
  --log-dir <dir>   日志目录（默认 /var/log/bioagent）
  -h, --help        显示本帮助

装完要做什么（本脚本不做）:
  让 kernel systemd unit 能找到这些工具，需要 drop-in 里注入 PATH:
    Environment=PATH=/opt/biomni/cli-tools/bin:/opt/biomni/r-runtime/bin:/usr/local/bin:/usr/bin:/bin
  然后 `systemctl daemon-reload && systemctl restart a1-kernel.service`。

注意:
  HOMER 的 configureHomer.pl **不支持 --prefix**，它把文件装到"当前工作目录"下。
  因此本脚本先 cd 到 /opt/biomni/cli-tools/homer 再下载执行。基因组数据（-install hg38 等）
  不在本脚本范围内（体积大、按需）。
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --prefix)      [[ $# -ge 2 ]] || { echo "错误: --prefix 缺少参数" >&2; exit 2; }; PREFIX="$2"; shift 2 ;;
    --prefix=*)    PREFIX="${1#*=}"; shift ;;
    --cache)       [[ $# -ge 2 ]] || { echo "错误: --cache 缺少参数" >&2; exit 2; }; CACHE="$2"; shift 2 ;;
    --cache=*)     CACHE="${1#*=}"; shift ;;
    --only)        [[ $# -ge 2 ]] || { echo "错误: --only 缺少参数" >&2; exit 2; }; ONLY_FILTER="$2"; shift 2 ;;
    --only=*)      ONLY_FILTER="${1#*=}"; shift ;;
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

BIN="${PREFIX}/bin"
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
# 下载缓存在 /var/tmp/bioagent-cli-cache（与 /opt 同一块根盘），所以缓存也要算进去。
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
  err "本步骤需要: $(human "$NEED_BYTES")（增量，含下载缓存）"
  err "现有可用:   $(human "$avail")（${target}）"
  err "缺口:       $(human $(( NEED_BYTES - avail )))"
  err ""
  err "建议："
  err "  1) 先腾空间：/opt/build 3.2G 与 /opt/release-build 1.6G 是构建产物，"
  err "     与运行无关，经**人工确认**后可清理（本脚本不会替你删任何东西）"
  err "  2) 只装必需的：--only plink2,muscle（跳过 iqtree2 等大件）"
  err "  3) 清下载缓存：/var/tmp/bioagent-cli-cache（本脚本的缓存，可安全删除）"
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
  log "预检: prefix=${PREFIX} bin=${BIN} cache=${CACHE}"
  log "预检: 网络出口（https://pypi.org/simple, 超时 5s）"
  if (( DRY_RUN )); then
    DRY "curl -fsS --connect-timeout 5 --max-time 5 -o /dev/null https://pypi.org/simple"
  elif ! curl -fsS --connect-timeout 5 --max-time 5 -o /dev/null https://pypi.org/simple; then
    err "GCP 出口/代理不可用（exit 3）。本脚本在宿主 shell 跑，不进沙箱。"
    exit 3
  fi

  disk_precheck

  if (( ! DRY_RUN )); then
    install -d -m 0755 "$BIN" "$CACHE"
  else
    DRY "install -d -m 0755 ${BIN} ${CACHE}"
  fi
}

# ---------------------------------------------------------------- apt 依赖
CLI_APT_PKGS=(
  curl
  unzip
  wget
  ca-certificates
  gcc
  make
  perl
  default-jre-headless
  libexpat1-dev
  libgd-dev
  zlib1g-dev
  libssl-dev
  libxml2-dev
  libcurl4-openssl-dev
)

ensure_apt_deps() {
  if (( SKIP_APT )); then
    log "跳过 apt 依赖（--skip-apt）"
    return 0
  fi
  if ! command -v dpkg >/dev/null 2>&1 || ! command -v apt-get >/dev/null 2>&1; then
    warn "不是 Debian/Ubuntu，跳过 apt 依赖"
    return 0
  fi

  local missing=() pkg
  for pkg in "${CLI_APT_PKGS[@]}"; do
    if ! dpkg -s "$pkg" >/dev/null 2>&1; then
      missing+=("$pkg")
    fi
  done

  if (( ${#missing[@]} == 0 )); then
    log "apt 依赖齐全（${#CLI_APT_PKGS[@]} 项）"
    return 0
  fi

  log "缺少 ${#missing[@]} 个 apt 包: ${missing[*]}"
  if (( DRY_RUN )); then
    DRY "apt-get update -qq"
    DRY "apt-get install -y --no-install-recommends ${missing[*]}"
    return 0
  fi

  if [[ "$(id -u)" -ne 0 ]]; then
    warn "非 root，无法 apt-get；gcc 编译（FastTree）与 HOMER 会失败"
    warn "建议: sudo apt-get install -y --no-install-recommends ${missing[*]}"
    return 0
  fi

  if ! DEBIAN_FRONTEND=noninteractive apt-get update -qq \
     || ! DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${missing[@]}"; then
    err "apt 依赖安装失败: ${missing[*]}"
    FAIL_LIST+=("apt-deps")
    return 0
  fi
  log "apt 依赖补齐完成"
}

# ---------------------------------------------------------------- 工具函数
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

# 幂等短路：--force 时不短路；否则按名字/exe 探测。
skip_if_present() {
  local label="$1"; shift
  (( FORCE )) && return 1
  local p
  for p in "$@"; do
    if [[ -x "$BIN/$p" ]]; then
      log "SKIP  ${label} 已存在: ${BIN}/${p}"
      SKIP_LIST+=("$label")
      return 0
    fi
    if command -v "$p" >/dev/null 2>&1; then
      log "SKIP  ${label} 已在 PATH: $(command -v "$p")"
      SKIP_LIST+=("$label")
      return 0
    fi
  done
  return 1
}

# 断点可续的下载：缓存命中直接用（--force 时重下）。
fetch() {
  local url="$1" dest="$2"
  if (( ! FORCE )) && [[ -s "$dest" ]]; then
    log "  缓存命中: ${dest}"
    return 0
  fi
  if (( DRY_RUN )); then
    DRY "curl -fL --retry 3 --retry-delay 2 --connect-timeout 15 -o ${dest} ${url}"
    return 0
  fi
  log "  下载: ${url}"
  if ! curl -fL --retry 3 --retry-delay 2 --connect-timeout 15 -o "$dest" "$url"; then
    err "  下载失败: ${url}"
    return 1
  fi
}

# 冒烟：跑一次 --version/-h，取首两行。空输出视为不可执行。
smoke() {
  local label="$1"; shift
  if (( DRY_RUN )); then
    DRY "$*"
    return 0
  fi
  local out
  out="$({ "$@" 2>&1 || true; } | head -n 2 | tr '\n' ' ')"
  out="${out% }"
  if [[ -n "${out// /}" ]]; then
    log "  SMOKE ${label}: ${out}"
    return 0
  fi
  err "  SMOKE ${label}: 无输出（glibc/架构不匹配或文件不可执行）"
  return 1
}

fail_tool() { err "$1 安装失败"; FAIL_LIST+=("$1"); }
ok_tool()   { log "OK    $1"; OK_LIST+=("$1"); }

# ---------------------------------------------------------------- 各工具
install_plink2() {
  skip_if_present plink2 plink2 && return 0
  local zip="${CACHE}/plink2_linux_x86_64.zip"
  log "INSTALL plink2（${PLINK2_URL}）"
  fetch "$PLINK2_URL" "$zip" || { fail_tool plink2; return 0; }
  if (( DRY_RUN )); then
    DRY "unzip -o -j ${zip} plink2 -d ${BIN}"
    DRY "chmod 0755 ${BIN}/plink2"
    ok_tool plink2; return 0
  fi
  if ! unzip -o -j "$zip" plink2 -d "$BIN" >/dev/null; then
    fail_tool plink2; return 0
  fi
  chmod 0755 "${BIN}/plink2"
  smoke plink2 "${BIN}/plink2" --version || { fail_tool plink2; return 0; }
  ok_tool plink2
}

install_iqtree2() {
  skip_if_present iqtree2 iqtree2 iqtree && return 0
  local tgz="${CACHE}/iqtree-${IQTREE_VERSION}-Linux-intel.tar.gz"
  log "INSTALL iqtree2 ${IQTREE_VERSION}（${IQTREE_URL}）"
  fetch "$IQTREE_URL" "$tgz" || { fail_tool iqtree2; return 0; }
  if (( DRY_RUN )); then
    DRY "tar -xzf ${tgz} -C ${CACHE}"
    DRY "install -m 0755 ${CACHE}/iqtree-${IQTREE_VERSION}-Linux-intel/bin/iqtree2 ${BIN}/iqtree2"
    DRY "ln -sfn ${BIN}/iqtree2 ${BIN}/iqtree"
    ok_tool iqtree2; return 0
  fi
  tar -xzf "$tgz" -C "$CACHE"
  local src
  src="$(find "${CACHE}/iqtree-${IQTREE_VERSION}-Linux-intel/bin" -maxdepth 1 -type f \
        \( -name 'iqtree2' -o -name 'iqtree' \) 2>/dev/null | head -n 1)"
  if [[ -z "$src" ]]; then
    err "解压后找不到 iqtree2/iqtree 可执行文件（发行包结构可能变了）"
    fail_tool iqtree2; return 0
  fi
  install -m 0755 "$src" "${BIN}/iqtree2"
  # 两个名字都建链：老脚本写 iqtree，新文档写 iqtree2。
  ln -sfn "${BIN}/iqtree2" "${BIN}/iqtree"
  smoke iqtree2 "${BIN}/iqtree2" --version || { fail_tool iqtree2; return 0; }
  ok_tool iqtree2
}

install_gcta64() {
  skip_if_present gcta64 gcta64 && return 0
  local zip="${CACHE}/gcta-${GCTA_VERSION}-linux-kernel-3-x86_64.zip"
  log "INSTALL gcta64 ${GCTA_VERSION}（${GCTA_URL}）"
  if ! fetch "$GCTA_URL" "$zip"; then
    warn "  主源失败，改用 GitHub release 备用源"
    if ! fetch "$GCTA_URL_FALLBACK" "$zip"; then
      fail_tool gcta64; return 0
    fi
  fi
  if (( DRY_RUN )); then
    DRY "unzip -o -j ${zip} gcta64 -d ${BIN}"
    DRY "chmod 0755 ${BIN}/gcta64"
    ok_tool gcta64; return 0
  fi
  # 压缩包里通常是一层目录 + gcta64，-j 直接摊平。
  if ! unzip -o -j "$zip" gcta64 -d "$BIN" >/dev/null 2>&1; then
    err "  解压失败（包内布局可能变了，试 unzip -l 查看）"
    fail_tool gcta64; return 0
  fi
  chmod 0755 "${BIN}/gcta64"
  smoke gcta64 "${BIN}/gcta64" --version || { fail_tool gcta64; return 0; }
  ok_tool gcta64
}

install_fasttree() {
  skip_if_present fasttree FastTree FastTreeMP && return 0
  local src="${CACHE}/FastTree.c"
  log "INSTALL FastTree（源码编译: ${FASTTREE_URL}）"
  fetch "$FASTTREE_URL" "$src" || { fail_tool FastTree; return 0; }
  if (( DRY_RUN )); then
    DRY "gcc -O3 -finline-functions -funroll-loops -Wall -o ${BIN}/FastTree ${src} -lm"
    DRY "chmod 0755 ${BIN}/FastTree"
    ok_tool FastTree; return 0
  fi
  if ! gcc -O3 -finline-functions -funroll-loops -Wall -o "${BIN}/FastTree" "$src" -lm; then
    err "  gcc 编译失败（检查 build-essential）；源文件保留在 ${src}"
    fail_tool FastTree; return 0
  fi
  chmod 0755 "${BIN}/FastTree"
  smoke FastTree "${BIN}/FastTree" -help || { fail_tool FastTree; return 0; }
  ok_tool FastTree
}

install_muscle() {
  skip_if_present muscle muscle && return 0
  local bin="${CACHE}/muscle-linux-x86.v${MUSCLE_VERSION}"
  log "INSTALL muscle v${MUSCLE_VERSION}（${MUSCLE_URL}）"
  fetch "$MUSCLE_URL" "$bin" || { fail_tool muscle; return 0; }
  if (( DRY_RUN )); then
    DRY "install -m 0755 ${bin} ${BIN}/muscle"
    ok_tool muscle; return 0
  fi
  install -m 0755 "$bin" "${BIN}/muscle"
  smoke muscle "${BIN}/muscle" -version || { fail_tool muscle; return 0; }
  ok_tool muscle
}

install_trimmomatic() {
  skip_if_present trimmomatic trimmomatic && return 0
  local zip="${CACHE}/Trimmomatic-${TRIMMOMATIC_VERSION}.zip"
  local dir="${PREFIX}/trimmomatic"
  log "INSTALL Trimmomatic ${TRIMMOMATIC_VERSION}（${TRIMMOMATIC_URL}）"
  if ! command -v java >/dev/null 2>&1; then
    warn "  找不到 java —— Trimmomatic 是 jar，必须有 JRE（apt: default-jre-headless）"
  fi
  fetch "$TRIMMOMATIC_URL" "$zip" || { fail_tool trimmomatic; return 0; }
  if (( DRY_RUN )); then
    DRY "install -d -m 0755 ${dir}"
    DRY "unzip -o -j ${zip} 'Trimmomatic-${TRIMMOMATIC_VERSION}/trimmomatic-${TRIMMOMATIC_VERSION}.jar' -d ${dir}"
    DRY "printf '#!/usr/bin/env bash\\nexec java -jar ${dir}/trimmomatic-${TRIMMOMATIC_VERSION}.jar \"\$@\"\\n' > ${BIN}/trimmomatic"
    DRY "chmod 0755 ${BIN}/trimmomatic"
    ok_tool trimmomatic; return 0
  fi
  install -d -m 0755 "$dir"
  if ! unzip -o -j "$zip" "Trimmomatic-${TRIMMOMATIC_VERSION}/trimmomatic-${TRIMMOMATIC_VERSION}.jar" -d "$dir" >/dev/null 2>&1; then
    err "  解压 jar 失败（zip 内路径可能变了，试 unzip -l $zip）"
    fail_tool trimmomatic; return 0
  fi
  cat > "${BIN}/trimmomatic" <<EOF
#!/usr/bin/env bash
# 自动生成 by ${SCRIPT_NAME} —— Trimmomatic 是 java jar，包一层让它像普通 CLI 使用。
set -Eeuo pipefail
exec java -jar "${dir}/trimmomatic-${TRIMMOMATIC_VERSION}.jar" "\$@"
EOF
  chmod 0755 "${BIN}/trimmomatic"
  smoke trimmomatic "${BIN}/trimmomatic" -version || { fail_tool trimmomatic; return 0; }
  ok_tool trimmomatic
}

# pip --prefix 安装：脚本会落到 <prefix>/bin，不需要额外建链。
pip_prefix_install() { # <label> <pip 包名>
  local label="$1" spec="$2"
  if (( DRY_RUN )); then
    DRY "python3 -m pip install --no-input --prefix ${PREFIX} --no-warn-script-location ${spec}"
    return 0
  fi
  if python3 -m pip install --no-input --prefix "$PREFIX" --no-warn-script-location "$spec"; then
    return 0
  fi
  err "  pip 安装 ${spec} 失败。若报 externally-managed-environment，说明系统 Python 受 PEP668 保护，"
  err "  可改用: python3 -m pip install --break-system-packages --prefix ${PREFIX} ${spec}"
  return 1
}

install_macs2() {
  skip_if_present macs2 macs2 && return 0
  log "INSTALL MACS2（pip --prefix ${PREFIX}）"
  pip_prefix_install macs2 MACS2 || { fail_tool macs2; return 0; }
  (( DRY_RUN )) && { ok_tool macs2; return 0; }
  smoke macs2 "${BIN}/macs2" --version || { fail_tool macs2; return 0; }
  ok_tool macs2
}

install_mageck() {
  skip_if_present mageck mageck && return 0
  log "INSTALL MAGeCK（优先 pip，失败回退源码）"
  if pip_prefix_install mageck MAGeCK; then
    if (( ! DRY_RUN )); then
      smoke mageck "${BIN}/mageck" --version || warn "  MAGeCK 已装但 --version 无输出"
      ok_tool mageck
    else
      ok_tool mageck
    fi
    return 0
  fi

  warn "  PyPI 无可用源，回退 SourceForge 源码包"
  local tar="${CACHE}/mageck-${MAGECK_VERSION}.tar.gz"
  if ! fetch "$MAGECK_SRC_URL" "$tar"; then
    warn "  SourceForge 也不通，回退 Bitbucket git clone"
    if (( DRY_RUN )); then
      DRY "git clone --depth 1 ${MAGECK_GIT_URL} ${CACHE}/mageck-src"
      DRY "cd ${CACHE}/mageck-src && python3 setup.py install --prefix ${PREFIX}"
      ok_tool mageck; return 0
    fi
    rm -rf "${CACHE}/mageck-src"
    if ! git clone --depth 1 "$MAGECK_GIT_URL" "${CACHE}/mageck-src"; then
      err "  三条路径（PyPI / SourceForge / Bitbucket）都失败；MAGeCK 需要人工介入"
      fail_tool mageck; return 0
    fi
    if ! ( cd "${CACHE}/mageck-src" && python3 setup.py install --prefix "$PREFIX" ); then
      fail_tool mageck; return 0
    fi
  else
    if (( DRY_RUN )); then
      DRY "tar -xzf ${tar} -C ${CACHE}"
      DRY "cd ${CACHE}/mageck-${MAGECK_VERSION} && python3 setup.py install --prefix ${PREFIX}"
      ok_tool mageck; return 0
    fi
    tar -xzf "$tar" -C "$CACHE"
    if ! ( cd "${CACHE}/mageck-${MAGECK_VERSION}" && python3 setup.py install --prefix "$PREFIX" ); then
      fail_tool mageck; return 0
    fi
  fi
  smoke mageck "${BIN}/mageck" --version || warn "  MAGeCK 已装但 --version 无输出"
  ok_tool mageck
}

install_plannotate() {
  skip_if_present plannotate plannotate && return 0
  log "INSTALL plannotate（pip --prefix ${PREFIX}）"
  pip_prefix_install plannotate plannotate || { fail_tool plannotate; return 0; }
  (( DRY_RUN )) && { ok_tool plannotate; return 0; }
  smoke plannotate "${BIN}/plannotate" --help || { fail_tool plannotate; return 0; }
  ok_tool plannotate
}

install_homer() {
  skip_if_present findMotifs.pl findMotifs.pl && return 0
  local dir="${PREFIX}/homer"
  log "INSTALL HOMER（${HOMER_CONFIGURE_URL}）"
  log "  注: configureHomer.pl 不接受 --prefix，安装位置 = 运行时 cwd，故先 cd 到 ${dir}"
  if (( DRY_RUN )); then
    DRY "install -d -m 0755 ${dir}"
    DRY "curl -fL --retry 3 --retry-delay 2 -o ${dir}/configureHomer.pl ${HOMER_CONFIGURE_URL}"
    DRY "cd ${dir} && perl ./configureHomer.pl -install"
    DRY "ln -sfn ${dir}/bin/findMotifs.pl ${BIN}/findMotifs.pl"
    DRY "ln -sfn ${dir}/bin/findMotifsGenome.pl ${BIN}/findMotifsGenome.pl"
    ok_tool homer; return 0
  fi
  install -d -m 0755 "$dir"
  if ! fetch "$HOMER_CONFIGURE_URL" "${dir}/configureHomer.pl"; then
    fail_tool homer; return 0
  fi
  chmod 0755 "${dir}/configureHomer.pl" 2>/dev/null || true
  # 必须在目标目录里执行：configureHomer.pl 用 cwd 作为安装根。
  if ! ( cd "$dir" && perl ./configureHomer.pl -install ); then
    err "  configureHomer.pl -install 失败（缺 expat/gd/perl 模块时常见）"
    fail_tool homer; return 0
  fi
  ln -sfn "${dir}/bin/findMotifs.pl" "${BIN}/findMotifs.pl"
  ln -sfn "${dir}/bin/findMotifsGenome.pl" "${BIN}/findMotifsGenome.pl"
  smoke findMotifs.pl "${BIN}/findMotifs.pl" || warn "  findMotifs.pl 已装但无输出"
  ok_tool homer
}

# ---------------------------------------------------------------- 主流程
ALL_TOOLS=(plink2 iqtree2 gcta64 fasttree muscle trimmomatic macs2 mageck plannotate homer)

summary_and_exit() {
  log "------------------------------------------------------------"
  log "SUMMARY ok=${#OK_LIST[@]} skip=${#SKIP_LIST[@]} fail=${#FAIL_LIST[@]}"
  if (( ${#OK_LIST[@]} > 0 )); then log "  installed:      ${OK_LIST[*]}"; fi
  if (( ${#SKIP_LIST[@]} > 0 )); then log "  already-present: ${SKIP_LIST[*]}"; fi
  if (( ${#FAIL_LIST[@]} > 0 )); then
    err "  FAILED:         ${FAIL_LIST[*]}"
    err "日志: ${LOG_FILE}"
    return 1
  fi
  log "PATH 提示（由 systemd drop-in 负责注入，本脚本不改 unit）:"
  log "  Environment=PATH=${BIN}:/opt/biomni/r-runtime/bin:/usr/local/bin:/usr/bin:/bin"
  log "日志: ${LOG_FILE}"
  return 0
}

main() {
  log "== ${SCRIPT_NAME} ==  dry-run=${DRY_RUN} force=${FORCE} only=${ONLY_FILTER:-<all>}"
  preflight
  ensure_apt_deps

  local tool
  for tool in "${ALL_TOOLS[@]}"; do
    if ! selected "$tool"; then
      continue
    fi
    case "$tool" in
      plink2)      install_plink2 ;;
      iqtree2)     install_iqtree2 ;;
      gcta64)      install_gcta64 ;;
      fasttree)    install_fasttree ;;
      muscle)      install_muscle ;;
      trimmomatic) install_trimmomatic ;;
      macs2)       install_macs2 ;;
      mageck)      install_mageck ;;
      plannotate)  install_plannotate ;;
      homer)       install_homer ;;
      *) warn "未知工具 ${tool}，跳过" ;;
    esac
  done

  summary_and_exit
}

main
