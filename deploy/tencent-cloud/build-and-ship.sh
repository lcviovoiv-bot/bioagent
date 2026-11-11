#!/usr/bin/env bash
# ============================================================
# 异地构建 + 产物同步（在「构建机」上运行，例如本地物理服务器）
#
# 解决什么问题：
#   云主机只有 2GB 内存时，`next build` 峰值 1.5–2.5GB 极易被 OOM Killer 杀掉。
#   本脚本在有充足算力的机器上完成构建，再把「运行所需的一切」同步到云端，
#   云主机从此只负责跑，不再构建。远端须先准备同 SHA 的源码及依赖。
#
# 前提（已核实本仓库满足）：
#   项目没有任何平台相关原生依赖（无 sharp / better-sqlite3 等），
#   因此 .next 构建产物可以跨机器搬运；Prisma 引擎在目标机重新生成即可。
#
# 用法（在构建机上，Linux/WSL/Git Bash 均可）：
#   bash build-and-ship.sh <user@host> [远程目录]
#   # 例：bash build-and-ship.sh ubuntu@1.2.3.4 /opt/biogenius/app
#
# 完成上传后由远端发布脚本预检、切换并验证服务。
# ============================================================
set -euo pipefail

REMOTE="${1:-}"
REMOTE_DIR="${2:-/opt/biogenius/app}"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"   # 仓库根目录
DOMAIN="${DOMAIN:-https://bioagent.cloud}"

log()  { printf '\033[36m[ship]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[warn]\033[0m %s\n' "$*"; }
die()  { printf '\033[31m[error]\033[0m %s\n' "$*" >&2; exit 1; }

[ -n "${REMOTE}" ] || die "用法: bash build-and-ship.sh <user@host> [远程目录]"
cd "${SRC_DIR}"
[ -f package.json ] || die "未找到 package.json，脚本需放在 <仓库>/deploy/tencent-cloud/ 下"

log "构建机: $(uname -s) / Node $(node -v 2>/dev/null || echo '未找到 node')"
log "源目录: ${SRC_DIR}"
log "目标:   ${REMOTE}:${REMOTE_DIR}"

# ---------- 1. 构建机本地校验 ----------
command -v node >/dev/null || die "构建机缺少 node"
command -v rsync >/dev/null || die "构建机缺少 rsync（Ubuntu: apt install rsync；Windows 可用 WSL 或 Git Bash 自带）"
command -v ssh >/dev/null || die "构建机缺少 ssh"

# ---------- 2. 本地构建 ----------
log "安装依赖 (npm ci)"
npm ci
log "prisma generate"
npx prisma generate
log "next build + 本地源码/构建清单"
node deploy/tencent-cloud/release-provenance.mjs build

# ---------- 3. 暂存产物 ----------
# 跨机器搬运 Turbopack 产物前，必须先确认没有绝对路径软链。
# 否则 tar/rsync 会把 .next/node_modules/@prisma/client-<hash> 这种
# 「指向本机构建路径」的软链原样带过去，云端形成死链，
# 表现为「页面 200 但所有 API 500」（Cannot find module '@prisma/client-<hash>'）。
log "扫描 .next 内的软链（跨机器搬运必须解引用）"
LINKS="$(find .next -type l 2>/dev/null | head -20)"
if [ -n "${LINKS}" ]; then
  warn "发现软链，将以 --dereference 实体化后传输："
  printf '%s\n' "${LINKS}" | sed 's/^/    /'
fi

log "打包 .next（排除 cache，解引用软链）"
STAGE="$(mktemp -d)"
STAGE_REMOTE=""
cleanup() {
  rm -rf -- "${STAGE}"
  if [[ "${STAGE_REMOTE}" =~ ^/tmp/biogenius-next\.[a-zA-Z0-9]{8}$ ]]; then
    ssh "${REMOTE}" "rm -rf -- '${STAGE_REMOTE}'" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
node deploy/tencent-cloud/release-provenance.mjs stage "${STAGE}"

# 硬校验：解引用后别名目录必须是实体目录，不能是链接
ALIAS_DIR="$(find "${STAGE}/node_modules" -maxdepth 2 -name 'client-*' -type d 2>/dev/null | head -1 || true)"
if find "${STAGE}" -type l 2>/dev/null | grep -q .; then
  die "打包后仍存在软链，跨机器部署会形成死链。请检查 .next 生成过程。"
fi
log "软链检查通过（别名目录: ${ALIAS_DIR:-无}）"

RELEASE_SHA="$(git rev-parse HEAD)"
REMOTE_ROOT="$(dirname "${REMOTE_DIR}")"
STAGE_REMOTE="$(ssh "${REMOTE}" 'mktemp -d /tmp/biogenius-next.XXXXXXXX')"
[[ "${STAGE_REMOTE}" =~ ^/tmp/biogenius-next\.[a-zA-Z0-9]{8}$ ]] || die "无效的远端暂存路径"
node deploy/tencent-cloud/release-provenance.mjs verify "${STAGE}"
rsync -a "${STAGE}/" "${REMOTE}:${STAGE_REMOTE}/" || die "暂存产物传输失败"

# ---------- 4. 验证、落位与验收 ----------
log "在远端验证产物、切换、重启并验收"
printf -v deploy_command '%q ' sudo "APP_DIR=${REMOTE_DIR}" "APP_ROOT=${REMOTE_ROOT}" "SHIP_DOMAIN=${DOMAIN}" \
  "BIOGENIUS_RELEASE_RETIRE_LEGACY_GATEWAY=${BIOGENIUS_RELEASE_RETIRE_LEGACY_GATEWAY:-0}" \
  bash "${REMOTE_ROOT}/release-candidates/${RELEASE_SHA}/deploy/tencent-cloud/activate-release.sh" ship "${STAGE_REMOTE}" "${RELEASE_SHA}"
ssh "${REMOTE}" "${deploy_command}" \
  || die "发版失败。请确认已准备隔离候选源码及依赖 ${RELEASE_SHA}。"
log "发版完成并通过全部校验"
