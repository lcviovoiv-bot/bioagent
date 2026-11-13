#!/usr/bin/env bash
# ============================================================
# 用法: sudo BUILD_MODE=skip /opt/biogenius/deploy.sh [git-ref]   # git-ref 默认 main
# 注意: 不用 npm run build —— 该脚本绑定 Windows 专用的 prisma generate，
#       这里直接调用 npx prisma generate（Linux 原生可用）
# ============================================================
set -euo pipefail

APP_ROOT="${APP_ROOT:-/opt/biogenius}"
APP_DIR="${APP_DIR:-${APP_ROOT}/app}"
APP_USER="${APP_USER:-biogenius}"
ENV_FILE="${ENV_FILE:-${APP_ROOT}/biogenius.env}"
SERVICE="${SERVICE:-biogenius}"
GATEWAY_SERVICE="${GATEWAY_SERVICE:-biogenius-gateway}"
RETIRE_GATEWAY="${BIOGENIUS_RELEASE_RETIRE_LEGACY_GATEWAY:-0}"
REF="${1:-${BRANCH:-main}}"
HEALTH_PORT="${HEALTH_PORT:-3000}"
GATEWAY_PORT="${BIOGENIUS_GATEWAY_PORT:-43128}"
# 首次启动会创建 venv 并安装 Python 依赖，小机器上可能要几分钟。
HEALTH_TRIES="${HEALTH_TRIES:-150}"
log()  { echo -e "\033[36m[deploy]\033[0m $*"; }
warn() { echo -e "\033[33m[warn]\033[0m $*"; }
die()  { echo -e "\033[31m[error]\033[0m $*" >&2; exit 1; }

[[ "${RETIRE_GATEWAY}" == 0 || "${RETIRE_GATEWAY}" == 1 ]] || die "旧网关退役开关必须是 0 或 1"
if [[ "${RETIRE_GATEWAY}" == 1 && "${PREPARE_RELEASE_ONLY:-0}" != 1 && "${START_RELEASE_ONLY:-0}" != 1 ]]; then
  die "仅 Web 发布必须通过 activate-release.sh 执行排空检查和回滚保护"
fi

if [ "${BUILD_MODE:-}" != "skip" ]; then
  die "本机不跑 next build。BUILD_MODE=remote（未设置时的旧默认）会在 2G 主机上 OOM。请改跑 deploy/tencent-cloud/build-and-ship-win.sh，再用 BUILD_MODE=skip 执行本脚本。"
fi
SKIP_BUILD=1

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
GATEWAY_PORT="${BIOGENIUS_GATEWAY_PORT:-43128}"

# biogenius.service 固定 NODE_ENV=production，门禁始终按生产检查。
PREFLIGHT_SH=""
# 仓库里的副本跟本次代码一致。/opt/biogenius/preflight-env.sh 只是 install 时的拷贝，会落后。
for candidate in \
  "${APP_DIR}/deploy/tencent-cloud/preflight-env.sh" \
  "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/preflight-env.sh" \
  "${APP_ROOT}/preflight-env.sh"
do
  if [ -f "${candidate}" ]; then
    PREFLIGHT_SH="${candidate}"
    break
  fi
done
[ -n "${PREFLIGHT_SH}" ] || die "缺少 preflight-env.sh（应与 deploy.sh 同目录，或在 ${APP_DIR}/deploy/tencent-cloud/）"
# shellcheck disable=SC1090
source "${PREFLIGHT_SH}"
preflight_production_env "${ENV_FILE}" production || die "生产环境预检未通过：${ENV_FILE}"

if [[ "${RETIRE_GATEWAY}" == 0 && -z "${BIOGENIUS_GATEWAY_TOKEN:-}" ]]; then
  die "BIOGENIUS_GATEWAY_TOKEN 为空。网关拒绝无 token 启动。生成：python3 -c \"import secrets; print(secrets.token_urlsafe(32))\" ，写入 ${ENV_FILE} 后重试。"
fi

# file:./prisma/dev.db 会被 Prisma 解析到 prisma/prisma/dev.db。若只改 URL 不搬文件，
# 接下来的 db push 会新建一个空的 prisma/dev.db，把原库留在错误路径上。
CANON_DB="${APP_DIR}/prisma/dev.db"
DOUBLED_DB="${APP_DIR}/prisma/prisma/dev.db"
if [ -f "${DOUBLED_DB}" ] && [ ! -f "${CANON_DB}" ]; then
  die "数据库在 ${DOUBLED_DB}（旧 DATABASE_URL=file:./prisma/dev.db）。先 sudo -u ${APP_USER} mv '${DOUBLED_DB}' '${CANON_DB}'，并把 DATABASE_URL 设为 file:./dev.db，再发布。不要对空库做 db push。"
elif [ -f "${DOUBLED_DB}" ] && [ -f "${CANON_DB}" ]; then
  warn "同时存在 ${DOUBLED_DB} 与 ${CANON_DB}。发布使用后者（file:./dev.db）。确认无误后可删除错误路径上的库。"
fi

# ---------- 0. 备份当前数据库（回滚保险） ----------
CURRENT="$(sudo -u "${APP_USER}" git -C "${APP_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'n/a')"
prepare_release() {
  if [ -f "${APP_DIR}/prisma/dev.db" ]; then
    TS="$(date +%Y%m%d-%H%M%S)"
    mkdir -p "${APP_ROOT}/backups"
    gzip -c "${APP_DIR}/prisma/dev.db" > "${APP_ROOT}/backups/pre-deploy-${TS}.db.gz"
    log "已备份数据库 -> backups/pre-deploy-${TS}.db.gz"
  fi

  # ---------- 1. 拉代码 ----------
  if [[ "${PREPARE_RELEASE_ONLY:-0}" == 1 || "${SKIP_GIT:-0}" == 1 ]]; then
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
  if [[ "${PREPARE_RELEASE_ONLY:-0}" == 1 || "${SKIP_NPM:-0}" == 1 ]]; then
    warn "SKIP_NPM=1：跳过依赖安装（node_modules 已由构建机同步）"
  else
    log "安装依赖 (npm ci，含构建期 devDependencies)"
    sudo -u "${APP_USER}" npm --prefix "${APP_DIR}" ci
  fi

  # ---------- 3. Prisma ----------
  if [[ "${PREPARE_RELEASE_ONLY:-0}" == 1 ]]; then
    log "核对预先安装的 Prisma 客户端"
    sudo -u "${APP_USER}" node "${APP_DIR}/deploy/tencent-cloud/release-provenance.mjs" verify-prisma-client \
      || die "请先准备匹配候选源码的 Prisma 客户端"
  else
    log "prisma generate"
    sudo -u "${APP_USER}" npm --prefix "${APP_DIR}" exec -- prisma generate
  fi

  # AnalysisPlan.species is an additive column. Never retry with
  # --accept-data-loss: on SQLite that flag rebuilds tables and can drop rows.
  log "SQLite 可加列（AnalysisPlan.species；不重建表）"
  ENSURE_SH="${APP_DIR}/deploy/tencent-cloud/ensure-sqlite-additive.sh"
  [ -f "${ENSURE_SH}" ] || die "缺少 ${ENSURE_SH}"
  RESOLVED_DB="$(APP_DIR="${APP_DIR}" DATABASE_URL="${DATABASE_URL:-file:./dev.db}" bash "${ENSURE_SH}" --resolve)"
  migrate_sqlite() {
    local path="$1"
    [ -n "${path}" ] && [ -f "${path}" ] || return 0
    log "ensure-sqlite-additive ${path}"
    sudo -u "${APP_USER}" bash "${ENSURE_SH}" "${path}"
  }
  migrate_sqlite "${CANON_DB}"
  if [ "${RESOLVED_DB}" != "${CANON_DB}" ]; then
    migrate_sqlite "${RESOLVED_DB}"
  fi
  if [ ! -f "${CANON_DB}" ] && [ ! -f "${RESOLVED_DB}" ]; then
    warn "未找到 SQLite 文件，跳过可加列（新库由后面的 prisma db push 创建）"
  fi

  if [ "${BIOGENIUS_SKIP_DB_PUSH:-0}" = "1" ]; then
    # Custom-migration mode. Several runtime tables (A1*/Runtime* owner/close
    # bookkeeping) are created by reviewed SQL, not Prisma models, so
    # `prisma db push` would want to DROP them. This mode applies the reviewed
    # additive columns above, then the reviewed CREATE TABLE artifacts.
    warn "BIOGENIUS_SKIP_DB_PUSH=1：跳过 prisma db push（自定义迁移模式：ensure-sqlite-additive + 评审 SQL 建表）"
  else
    log "prisma db push（同步表结构；会丢数据的变更直接中止，不用 --accept-data-loss）"
    prisma=(npm --prefix "${APP_DIR}" exec -- prisma)
    if [[ "${PREPARE_RELEASE_ONLY:-0}" == 1 ]]; then
      prisma=(node "${APP_DIR}/node_modules/prisma/build/index.js")
    fi
    if output="$(sudo -u "${APP_USER}" "${prisma[@]}" db push --skip-generate 2>&1)"; then
      echo "${output}" | tail -3
    else
      echo "${output}" | tail -40
      die "prisma db push 未完成。没有使用 --accept-data-loss。备份在 ${APP_ROOT}/backups/。AnalysisPlan.species 只通过 ensure-sqlite-additive.sh 加列。看上方 diff，确认不会丢行后再处理。若库里存在评审 SQL 建的表（A1*/Runtime*），改用 BIOGENIUS_SKIP_DB_PUSH=1 的自定义迁移模式。"
    fi
  fi

}
if [[ "${START_RELEASE_ONLY:-0}" != 1 ]]; then
  prepare_release
fi
if [[ "${PREPARE_RELEASE_ONLY:-0}" == 1 ]]; then
  exit 0
fi
# ---------- 4. 构建 ----------
if [ "${SKIP_BUILD}" -eq 1 ]; then
  warn "BUILD_MODE=skip，跳过构建（假定已有 .next 产物）"
else
  die "本机不跑 next build。BUILD_MODE=remote（未设置时的旧默认）会在 2G 主机上 OOM。请改跑 deploy/tencent-cloud/build-and-ship-win.sh，再用 BUILD_MODE=skip 执行本脚本。"
  log "next build（这一步最耗时，约 1–3 分钟）"
  sudo -u "${APP_USER}" npm --prefix "${APP_DIR}" exec -- next build
fi

# ---------- 5. 网关 unit + 重启 ----------
# 拉完代码再装 unit，这样 /etc 里的副本跟仓库一致。
# The managed release restarts the installed unit. Installing a system unit
# here would escape the source/dependency rollback transaction.
if [[ "${RETIRE_GATEWAY}" == 0 && "${START_RELEASE_ONLY:-0}" != 1 ]]; then
  GATEWAY_UNIT_SRC="${APP_DIR}/deploy/tencent-cloud/biogenius-gateway.service"
  if [[ -f "${GATEWAY_UNIT_SRC}" ]]; then
    sed "s#__APP_DIR__#${APP_DIR}#g; s#__APP_USER__#${APP_USER}#g; s#__APP_ROOT__#${APP_ROOT}#g" \
      "${GATEWAY_UNIT_SRC}" > "/etc/systemd/system/${GATEWAY_SERVICE}.service"
    systemctl daemon-reload
    systemctl enable "${GATEWAY_SERVICE}"
  else
    warn "仓库已删除 BioGenius 网关，本轮不安装、不重启 ${GATEWAY_SERVICE}"
    RETIRE_GATEWAY=1
  fi
fi
mkdir -p "${APP_DIR}/blobs"
chown "${APP_USER}:${APP_USER}" "${APP_DIR}/blobs"
if [[ "${RETIRE_GATEWAY}" == 0 && -f "${APP_DIR}/scripts/biogenius-gateway.sh" ]]; then
  chmod 0755 "${APP_DIR}/scripts/biogenius-gateway.sh"
fi

RECORD_SH="${APP_DIR}/deploy/tencent-cloud/record-release.sh"

services=("${SERVICE}")
if [[ "${RETIRE_GATEWAY}" == 0 ]]; then services=("${GATEWAY_SERVICE}" "${SERVICE}"); fi
log "重启服务 ${services[*]}"
for unit in "${services[@]}"; do systemctl restart "${unit}"; done

# ---------- 6. 健康检查 ----------
log "等待发布服务就绪（最多 $((HEALTH_TRIES * 2)) 秒）..."
app_ok=0
gw_ok="${RETIRE_GATEWAY}"
for i in $(seq 1 "${HEALTH_TRIES}"); do
  if [ "${app_ok}" -ne 1 ]; then
    code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${HEALTH_PORT}/login" || true)"
    [ "${code}" = "200" ] && app_ok=1
  fi
  if [ "${gw_ok}" -ne 1 ]; then
    gcode="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${GATEWAY_PORT}/health" || true)"
    [ "${gcode}" = "200" ] && gw_ok=1
  fi
  if [ "${app_ok}" -eq 1 ] && [ "${gw_ok}" -eq 1 ]; then
    # Next /health. Keep this call if the gateway probe in this loop is removed.
    HEALTH_GATE="${APP_DIR}/deploy/tencent-cloud/health-gate.sh"
    [ -f "${HEALTH_GATE}" ] || die "缺少 ${HEALTH_GATE}"
    bash "${HEALTH_GATE}" "http://127.0.0.1:${HEALTH_PORT}/health" "http://127.0.0.1:${HEALTH_PORT}/api/health" \
      || die "Next /health 未就绪，发布失败"
    if [[ "${DEFER_RELEASE_RECORD:-0}" != 1 && -f "${RECORD_SH}" ]]; then
      APP_DIR="${APP_DIR}" APP_ROOT="${APP_ROOT}" bash "${RECORD_SH}" commit || die "无法记录发布版本（git SHA / 产物摘要）"
    fi
    log "✅ 上线成功 ${services[*]} HTTP 200 (版本 ${CURRENT})"
    systemctl --no-pager --lines=10 status "${services[@]}" || true
    exit 0
  fi
  sleep 2
done

die "健康检查未通过（Next=${app_ok} 网关=${gw_ok}）。journalctl -u ${SERVICE} -n 80；journalctl -u ${GATEWAY_SERVICE} -n 80"
