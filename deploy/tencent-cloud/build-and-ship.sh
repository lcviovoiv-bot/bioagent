#!/usr/bin/env bash
# ============================================================
# 异地构建 + 产物同步（在「构建机」上运行，例如本地物理服务器）
#
# 解决什么问题：
#   云主机只有 2GB 内存时，`next build` 峰值 1.5–2.5GB 极易被 OOM Killer 杀掉。
#   本脚本在有充足算力的机器上完成构建，再把「运行所需的一切」同步到云端，
#   云主机从此只负责跑，不再构建。
#
# 前提（已核实本仓库满足）：
#   项目没有任何平台相关原生依赖（无 sharp / better-sqlite3 等），
#   因此 .next 构建产物可以跨机器搬运；Prisma 引擎在目标机重新生成即可。
#
# 用法（在构建机上，Linux/WSL/Git Bash 均可）：
#   bash build-and-ship.sh <user@host> [远程目录]
#   # 例：bash build-and-ship.sh ubuntu@1.2.3.4 /opt/biogenius/app
#
# 之后在云主机上执行（不构建、不装依赖、不动 git）：
#   sudo SKIP_GIT=1 SKIP_NPM=1 BUILD_MODE=skip /opt/biogenius/deploy.sh
# ============================================================
set -euo pipefail

REMOTE="${1:-}"
REMOTE_DIR="${2:-/opt/biogenius/app}"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"   # 仓库根目录
KEEP_RELEASES="${KEEP_RELEASES:-3}"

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

# ---------- 2. 同步源码（不含产物与数据） ----------
log "同步源码到目标机"
rsync -az --delete \
  --exclude '.git' \
  --exclude 'node_modules' \
  --exclude '.next' \
  --exclude 'prisma/*.db' \
  --exclude 'prisma/*.db-journal' \
  --exclude '*.log' \
  --exclude '.env' \
  ./ "${REMOTE}:${REMOTE_DIR}/"

# ---------- 3. 本地构建 ----------
log "安装依赖 (npm ci)"
npm ci

log "prisma generate"
npx prisma generate

log "next build（本机算力充足，不会 OOM）"
npx next build

# ---------- 4. 同步产物 ----------
log "同步 node_modules 与 .next 到目标机（首次约数百 MB，后续增量）"
rsync -az --delete \
  --exclude '*.log' \
  node_modules/ "${REMOTE}:${REMOTE_DIR}/node_modules/"
rsync -az --delete \
  .next/ "${REMOTE}:${REMOTE_DIR}/.next/"

# ---------- 5. 远端收尾 ----------
log "远端修正权限并重启（不构建、不装依赖）"
ssh "${REMOTE}" "sudo chown -R biogenius:biogenius '${REMOTE_DIR}' && \
  sudo SKIP_GIT=1 SKIP_NPM=1 BUILD_MODE=skip /opt/biogenius/deploy.sh"

log "✅ 完成。云端已在运行最新构建产物。"
warn "提醒：以后每次发版都走本脚本；云端不要再手动跑 npm run build。"
