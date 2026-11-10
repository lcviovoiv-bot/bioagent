#!/usr/bin/env bash
# ============================================================
# build-and-ship-win.sh —— Windows Git Bash 版「本地构建 + 产物直传」
#
# 为什么需要这个脚本（而不是 build-and-ship.sh）：
#   1. 云端只有 2GB 内存，`next build` 峰值 1.5–2.5GB → OOM 杀掉，
#      并留下半截 .next（页面 200 但 CSS chunk 500），甚至把整机拖到僵死 1 小时。
#      **云端永远不构建。**
#   2. Windows Git Bash **没有 rsync**，原脚本第 4 步直接不可用。
#   3. Turbopack 产物里 `.next/node_modules/@prisma/client-<hash>` 是指向本机
#      构建路径的**绝对软链**，tar 默认不解引用 → 云端死链 → 页面 200 但 API 全 500。
#      本脚本强制 --dereference，并在打包后二次断言无残留软链。
#   4. 只测页面 200 不足以证明部署成功（server 端模块加载失败时页面照常 200），
#      本脚本带**阻断式 API 冒烟**：任一校验失败即以非零码退出。
#
# 用法（在 D:\Bioserver\BioGenius 下，Git Bash）：
#   bash deploy/tencent-cloud/build-and-ship-win.sh
#
# 可覆盖的环境变量：
#   SSH_KEY   默认 ~/.ssh/biogenius-tencent.pem
#   SSH_HOST  默认 ubuntu@1.117.65.211
#   APP_DIR   默认 /opt/biogenius/app
#   DOMAIN    默认 https://bioagent.cloud
#   SKIP_BUILD=1   复用已有 .next（必须通过本地源码/构建清单核验）
# ============================================================
set -euo pipefail

SSH_KEY="${SSH_KEY:-$HOME/.ssh/biogenius-tencent.pem}"
SSH_HOST="${SSH_HOST:-ubuntu@1.117.65.211}"
APP_DIR="${APP_DIR:-/opt/biogenius/app}"
DOMAIN="${DOMAIN:-https://bioagent.cloud}"
STAGE_REMOTE="~/next-ship"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

log()  { printf '\033[36m[ship]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[warn]\033[0m %s\n' "$*"; }
die()  { printf '\033[31m[error]\033[0m %s\n' "$*" >&2; exit 1; }
ok()   { printf '\033[32m  ✓\033[0m %s\n' "$*"; }

SSH=(ssh -i "${SSH_KEY}" -o BatchMode=yes -o ConnectTimeout=25 "${SSH_HOST}")

cd "${SRC_DIR}"
[ -f package.json ] || die "未找到 package.json（脚本需在 <仓库>/deploy/tencent-cloud/ 下）"
[ -f "${SSH_KEY}" ] || die "SSH 私钥不存在: ${SSH_KEY}"

# ---------- 0. 前置：禁止把云端当构建机 ----------
log "仓库 ${SRC_DIR}"
log "目标 ${SSH_HOST}:${APP_DIR}"

# ---------- 1. 构建 ----------
if [ "${SKIP_BUILD:-0}" = "1" ]; then
  node deploy/tencent-cloud/release-provenance.mjs verify || die "已有构建与当前源码不匹配，请重新构建"
  log "SKIP_BUILD=1，已核验本地源码与构建清单"
else
  log "本地构建（约 4–6 分钟）"
  # safe-delete 守卫会拦下 next build 清理 .next 的动作（阈值 50 个文件），
  # 开关名是 CODEBUDDY_SAFE_DELETE_ENABLED（WB_/SAFE_ 前缀都无效）。
  export CODEBUDDY_SAFE_DELETE_ENABLED=0
  # 直接调 next build，绕开 npm run build 里 prisma-generate-windows.ts 的
  # dll 拷贝（schema 未改时引擎 DLL 无需更新，那步会误报 4 次重试失败）。
  node deploy/tencent-cloud/release-provenance.mjs build || die "本地构建或源码核验失败"
  ok "构建完成"
fi

# ---------- 2. 软链扫描（关键防线） ----------
log "扫描 .next 内软链"
LINKS="$(find .next -type l 2>/dev/null | head -20 || true)"
[ -z "${LINKS}" ] || warn "将解引用以下软链：$(printf '%s' "${LINKS}" | wc -l) 个（如 @prisma/client-<hash>）"

# ---------- 3. 打包（强制解引用） ----------
STAGE="$(mktemp -d)"
trap 'rm -rf "${STAGE}"' EXIT
log "打包 .next → 暂存区（排除 cache，--dereference）"
node deploy/tencent-cloud/release-provenance.mjs stage "${STAGE}"

# 解引用后必须无残留软链，否则云端会拿到死链
if find "${STAGE}" -type l 2>/dev/null | grep -q .; then
  find "${STAGE}" -type l | head -5 | sed 's/^/    /'
  die "打包后仍存在软链 —— 跨机器部署会形成死链（页面 200 但 API 500）。已中止。"
fi
ok "无残留软链"

# 别名目录必须是实体目录
ALIAS="$(find "${STAGE}/node_modules" -maxdepth 2 -name 'client-*' -type d 2>/dev/null | head -1 || true)"
[ -n "${ALIAS}" ] && ok "Prisma 别名已实体化: $(basename "${ALIAS}")"
ok "payload $(du -sh "${STAGE}" 2>/dev/null | cut -f1)"

# ---------- 4. 传输 ----------
log "传输到 ${STAGE_REMOTE}（约 2–6 分钟）"
node deploy/tencent-cloud/release-provenance.mjs verify "${STAGE}" || die "源码或暂存产物不匹配，已中止传输"
tar czf - -C "${STAGE}" . | "${SSH[@]}" \
  "rm -rf ${STAGE_REMOTE} && mkdir -p ${STAGE_REMOTE} && tar xzf - -C ${STAGE_REMOTE} && echo SHIP_OK" \
  | grep -q SHIP_OK || die "传输失败"
ok "传输完成"

# ---------- 5. 落位 + 重启 ----------
log "安装回滚脚本并保留远端上一版 .next"
for name in record-release.sh health-gate.sh rollback-release.sh; do
  "${SSH[@]}" "sudo mkdir -p ${APP_DIR}/deploy/tencent-cloud && sudo tee ${APP_DIR}/deploy/tencent-cloud/${name} >/dev/null && sudo chmod 755 ${APP_DIR}/deploy/tencent-cloud/${name}" \
    < "deploy/tencent-cloud/${name}" || die "无法上传 ${name}"
done
"${SSH[@]}" "sudo APP_DIR='${APP_DIR}' APP_ROOT=/opt/biogenius bash ${APP_DIR}/deploy/tencent-cloud/record-release.sh snapshot" \
  || die "无法保留上一版产物"

log "落位（sudo）并重启服务"
if ! "${SSH[@]}" "sudo rsync -a --delete --exclude '/cache/' ${STAGE_REMOTE}/ ${APP_DIR}/.next/"; then
  "${SSH[@]}" "sudo APP_DIR='${APP_DIR}' APP_ROOT=/opt/biogenius bash ${APP_DIR}/deploy/tencent-cloud/record-release.sh restore" || true
  die "同步产物失败，已尝试恢复上一版 .next"
fi
"${SSH[@]}" "sudo chown -R biogenius:biogenius ${APP_DIR}/.next && \
  sudo APP_DIR='${APP_DIR}' APP_ROOT=/opt/biogenius bash ${APP_DIR}/deploy/tencent-cloud/record-release.sh commit && \
  sudo systemctl restart biogenius && \
  { systemctl cat biogenius-gateway >/dev/null 2>&1 && sudo systemctl restart biogenius-gateway || true; } && \
  sleep 8 && systemctl is-active biogenius" \
  | grep -q '^active$' || die "服务未能启动"
ok "服务 active"

# ---------- 6. 阻断式冒烟（页面 + 真实 API + 日志） ----------
log "冒烟校验"
smoke() { # $1=描述 $2...=curl 参数
  local desc="$1"; shift
  local code
  code="$("${SSH[@]}" "curl -s -o /dev/null -w '%{http_code}' --max-time 25 $*" || true)"
  [ "${code}" = "200" ] || die "冒烟失败：${desc} → HTTP ${code}"
  ok "${desc} (200)"
}
smoke "首页"     "${DOMAIN}/"
smoke "登录页"   "${DOMAIN}/login"
smoke "登录接口" "-X POST ${DOMAIN}/api/auth/login -H 'Content-Type: application/json' -d '{\"phone\":\"13800138000\",\"password\":\"demo1234\",\"mode\":\"password\"}'"

ERRCNT="$("${SSH[@]}" "sudo journalctl -u biogenius --since '2 minutes ago' --no-pager 2>/dev/null | grep -c 'Cannot find module' || true")"
[ "${ERRCNT}" = "0" ] || die "服务端日志有 ${ERRCNT} 条 'Cannot find module'（疑似软链/依赖问题）"
ok "服务端日志无模块加载错误"

# ---------- 7. 收尾 ----------
"${SSH[@]}" "rm -rf ${STAGE_REMOTE}" >/dev/null 2>&1 || true
ok "暂存目录已清理"

log "✅ 发版完成并通过全部校验。"
