#!/usr/bin/env bash
# ============================================================
# BioGenius - 发布 / 更新（拉取代码 -> 依赖 -> Prisma -> 构建 -> 平滑重启）
# 用法: sudo /opt/biogenius/deploy.sh [git-ref]   # 默认 main
# 注意: 不用 npm run build —— 该脚本绑定 Windows 专用的 prisma generate，
#       这里直接调用 npx prisma generate（Linux 原生可用）
# ============================================================
set -euo pipefail

APP_ROOT="${APP_ROOT:-/opt/biogenius}"
APP_DIR="${APP_DIR:-${APP_ROOT}/app}"
APP_USER="${APP_USER:-biogenius}"
ENV_FILE="${ENV_FILE:-${APP_ROOT}/biogenius.env}"
SERVICE="${SERVICE:-biogenius}"
REF="${1:-${BRANCH:-main}}"
HEALTH_PORT="${HEALTH_PORT:-3000}"
BUILD_MODE="${BUILD_MODE:-remote}"   # remote=在服务器构建 | skip=跳过构建(适用于本地 build 后同步产物)

# 是否需要构建：本地没有 .next 就跳过
if [ "${BUILD_MODE}" = "skip" ]; then
  SKIP_BUILD=1
else
  SKIP_BUILD=0
fi

log()  { echo -e "\033[36m[deploy]\033[0m $*"; }
warn() { echo -e "\033[33m[warn]\033[0m $*"; }
die()  { echo -e "\033[31m[error]\033[0m $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "请用 sudo 运行"
# 代码目录本身必须存在；.git 只在需要拉代码时才要求（云端是「异地构建 + 产物
# 同步」模式，app 目录并非 git 仓库，无条件检查会让 SKIP_GIT=1 也直接退出）。
[ -d "${APP_DIR}" ] || die "代码目录不存在: ${APP_DIR}"
if [ "${SKIP_GIT:-0}" -ne 1 ]; then
  [ -d "${APP_DIR}/.git" ] || die "代码目录未初始化 git（如需无 git 部署，请设 SKIP_GIT=1）: ${APP_DIR}"
fi
[ -f "${ENV_FILE}" ] || die "环境变量文件缺失: ${ENV_FILE}"

# `npm exec` spawns `sh` in the caller's cwd; sudo keeps /home/ubuntu, which the
# biogenius user cannot write (npm error: spawn sh EACCES). Work from the app
# directory so every npm/next invocation runs where it is allowed to.
cd "${APP_DIR}"

# 载入生产环境变量（后续命令需要 DATABASE_URL 等）
set -a; . "${ENV_FILE}"; set +a
export NODE_ENV=production

# ---------- 0. 备份当前数据库（回滚保险） ----------
if [ -f "${APP_DIR}/prisma/dev.db" ]; then
  TS="$(date +%Y%m%d-%H%M%S)"
  mkdir -p "${APP_ROOT}/backups"
  gzip -c "${APP_DIR}/prisma/dev.db" > "${APP_ROOT}/backups/pre-deploy-${TS}.db.gz"
  log "已备份数据库 -> backups/pre-deploy-${TS}.db.gz"
fi

# ---------- 1. 拉代码 ----------
if [ "${SKIP_GIT:-0}" -eq 1 ]; then
  warn "SKIP_GIT=1：跳过 git 操作（用于「异地构建 + 产物同步」模式）"
  CURRENT="$(sudo -u "${APP_USER}" git -C "${APP_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'n/a')"
else
  log "拉取代码 origin/${REF}"
  sudo -u "${APP_USER}" git -C "${APP_DIR}" fetch --tags --prune origin
  sudo -u "${APP_USER}" git -C "${APP_DIR}" checkout "${REF}"
  sudo -u "${APP_USER}" git -C "${APP_DIR}" reset --hard "origin/${REF}"
  CURRENT="$(sudo -u "${APP_USER}" git -C "${APP_DIR}" rev-parse --short HEAD)"
  log "当前版本: ${CURRENT}"
fi

# ---------- 2. 依赖 ----------
if [ "${SKIP_NPM:-0}" -eq 1 ]; then
  warn "SKIP_NPM=1：跳过依赖安装（node_modules 已由构建机同步）"
else
  log "安装依赖 (npm ci，含构建期 devDependencies)"
  sudo -u "${APP_USER}" npm --prefix "${APP_DIR}" ci
fi

# ---------- 3. Prisma ----------
log "prisma generate"
sudo -u "${APP_USER}" npm --prefix "${APP_DIR}" exec -- prisma generate

log "prisma db push（同步表结构，保留数据）"
if output="$(sudo -u "${APP_USER}" npm --prefix "${APP_DIR}" exec -- prisma db push --skip-generate 2>&1)"; then
  echo "${output}" | tail -3
else
  echo "${output}" | tail -20
  warn "db push 因数据变更警告中断（常见：新增唯一约束）。正在用 --accept-data-loss 重试"
  sudo -u "${APP_USER}" npm --prefix "${APP_DIR}" exec -- prisma db push --skip-generate --accept-data-loss | tail -3
fi

# ---------- 4. 构建 ----------
if [ "${SKIP_BUILD}" -eq 1 ]; then
  warn "BUILD_MODE=skip，跳过构建（假定已有 .next 产物）"
else
  log "next build（这一步最耗时，约 1–3 分钟）"
  sudo -u "${APP_USER}" npm --prefix "${APP_DIR}" exec -- next build
fi

# ---------- 5. 重启 ----------
log "重启服务 ${SERVICE}"
systemctl restart "${SERVICE}"

# ---------- 6. 健康检查 ----------
log "等待服务就绪..."
for i in $(seq 1 30); do
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${HEALTH_PORT}/login" || true)"
  if [ "${code}" = "200" ]; then
    log "✅ 上线成功  HTTP ${code}  (版本 ${CURRENT})"
    systemctl --no-pager status "${SERVICE}" | head -6
    exit 0
  fi
  sleep 2
done

die "健康检查未通过（30 次重试均为非 200）。用 journalctl -u ${SERVICE} -n 80 查看日志"
