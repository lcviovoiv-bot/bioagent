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

# ---------- 2. 本地构建（成功前不改变远端源码） ----------
log "安装依赖 (npm ci)"
npm ci
log "prisma generate"
npx prisma generate
log "next build + 本地源码/构建清单"
node deploy/tencent-cloud/release-provenance.mjs build

# ---------- 3. 同步源码（不含产物与数据） ----------
node deploy/tencent-cloud/release-provenance.mjs verify
log "同步源码到目标机"
# Never --delete runtime data: blobs/uploads are owned by the app user and
# must survive ship. Matching build-and-ship-win.sh staging mindset.
rsync -az --delete \
  --exclude '.git' \
  --exclude 'node_modules' \
  --exclude '.next' \
  --exclude 'blobs' \
  --exclude 'uploads' \
  --exclude 'cache' \
  --exclude 'tmp' \
  --exclude 'data' \
  --exclude 'vendor/biogenius/.venv' \
  --exclude '**/.venv' \
  --exclude 'prisma/*.db' \
  --exclude 'prisma/*.db-journal' \
  --exclude '*.log' \
  --exclude '.env' \
  ./ "${REMOTE}:${REMOTE_DIR}/"

# ---------- 4. 同步产物 ----------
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
trap 'rm -rf "${STAGE}"' EXIT
node deploy/tencent-cloud/release-provenance.mjs stage "${STAGE}"

# 硬校验：解引用后别名目录必须是实体目录，不能是链接
ALIAS_DIR="$(find "${STAGE}/node_modules" -maxdepth 2 -name 'client-*' -type d 2>/dev/null | head -1 || true)"
if find "${STAGE}" -type l 2>/dev/null | grep -q .; then
  die "打包后仍存在软链，跨机器部署会形成死链。请检查 .next 生成过程。"
fi
log "软链检查通过（别名目录: ${ALIAS_DIR:-无}）"

log "保留远端上一版 .next"
REMOTE_ROOT="$(dirname "${REMOTE_DIR}")"
ssh "${REMOTE}" "sudo APP_DIR='${REMOTE_DIR}' APP_ROOT='${REMOTE_ROOT}' bash '${REMOTE_DIR}/deploy/tencent-cloud/record-release.sh' snapshot" \
  || die "无法保留上一版产物（源码同步应已带上 record-release.sh）"

log "同步产物到目标机"
node deploy/tencent-cloud/release-provenance.mjs verify "${STAGE}"
if ! rsync -a --delete \
  "${STAGE}/" "${REMOTE}:${REMOTE_DIR}/.next/"; then
  ssh "${REMOTE}" "sudo APP_DIR='${REMOTE_DIR}' APP_ROOT='${REMOTE_ROOT}' bash '${REMOTE_DIR}/deploy/tencent-cloud/record-release.sh' restore" || true
  die "同步产物失败，已尝试恢复上一版 .next"
fi

# ---------- 5. 远端收尾 ----------
log "远端修正权限并重启（不构建、不装依赖）"
# deploy.sh applies prisma/sql/20261009_analysis_plan_species.sql via
# ensure-sqlite-additive.sh before prisma db push. Do not add
# --accept-data-loss. See README「离线发布与 AnalysisPlan.species」.
ssh "${REMOTE}" "sudo chown -R biogenius:biogenius '${REMOTE_DIR}' && \
  sudo SKIP_GIT=1 SKIP_NPM=1 BUILD_MODE=skip /opt/biogenius/deploy.sh"

# ---------- 6. 阻断式冒烟校验 ----------
# 只测页面 200 是不够的：server 端外部模块加载失败时，静态页面照常 200。
# 必须打一次真实 API。校验失败直接 die，避免「以为发成功了」。
log "冒烟校验（页面 + 真实 API）"

check() { # $1=描述 $2=curl 参数...
  local desc="$1"; shift
  local code
  code="$(ssh "${REMOTE}" "curl -s -o /dev/null -w '%{http_code}' --max-time 25 $*" || true)"
  if [ "${code}" != "200" ]; then
    die "冒烟失败：${desc} 返回 HTTP ${code}"
  fi
  log "  ✓ ${desc} (200)"
}

check "首页"        "https://bioagent.cloud/"
check "登录页"      "https://bioagent.cloud/login"
check "登录接口"    "-X POST https://bioagent.cloud/api/auth/login -H 'Content-Type: application/json' -d '{\"phone\":\"13800138000\",\"password\":\"demo1234\",\"mode\":\"password\"}'"

# 再确认服务端日志没有模块加载错误
ERRS="$(ssh "${REMOTE}" "sudo journalctl -u biogenius --since '2 minutes ago' --no-pager 2>/dev/null | grep -c 'Cannot find module'" || true)"
if [ "${ERRS}" != "0" ]; then
  die "服务端日志出现 ${ERRS} 条 'Cannot find module'，部署未生效（疑似软链问题）。"
fi
log "  ✓ 服务端日志无模块加载错误"

log "✅ 完成。云端已在运行最新构建产物，且通过 API 冒烟校验。"
warn "提醒：以后每次发版都走本脚本；云端不要再手动跑 npm run build（2C2G 会 OOM 僵死整机）。"
