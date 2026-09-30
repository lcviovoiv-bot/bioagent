#!/usr/bin/env bash
# ============================================================
# BioGenius - SQLite 在线备份（无需停服）
# 用法: sudo /opt/biogenius/backup-db.sh
# 产物: /opt/biogenius/backups/db-YYYYmmdd-HHMM.db.gz  保留 14 天
# ============================================================
set -euo pipefail

APP_ROOT="${APP_ROOT:-/opt/biogenius}"
APP_DIR="${APP_DIR:-${APP_ROOT}/app}"
BACKUP_DIR="${BACKUP_DIR:-${APP_ROOT}/backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
ENV_FILE="${ENV_FILE:-${APP_ROOT}/biogenius.env}"

DB_FILE="prisma/dev.db"          # 相对 WorkingDirectory 的路径（与 DATABASE_URL 对齐）
TS="$(date +%Y%m%d-%H%M%S)"

mkdir -p "${BACKUP_DIR}"
[ -f "${ENV_FILE}" ] && { set -a; . "${ENV_FILE}"; set +a; }

SRC="${APP_DIR}/${DB_FILE}"
[ -f "${SRC}" ] || { echo "[backup] 数据库不存在: ${SRC}"; exit 1; }

TMP="${BACKUP_DIR}/.db-in-progress.db"
OUT="${BACKUP_DIR}/db-${TS}.db.gz"

command -v sqlite3 >/dev/null 2>&1 || { echo "[backup] 缺少 sqlite3，请先 apt install -y sqlite3"; exit 1; }

# SQLite 官方在线备份接口，热备份安全
sqlite3 "${SRC}" ".backup '${TMP}'"
gzip -c "${TMP}" > "${OUT}"
rm -f "${TMP}"

echo "[backup] 完成: ${OUT}  ($(du -h "${OUT}" | cut -f1))"

# 清理过期备份
find "${BACKUP_DIR}" -name 'db-*.db.gz' -type f -mtime +"${KEEP_DAYS}" -print -delete 2>/dev/null || true

# ---------- 可选：同步到腾讯云 COS（异地容灾） ----------
# 前置：安装 coscli 并完成配置 https://cloud.tencent.com/document/product/436/63144
# if command -v coscli >/dev/null 2>&1; then
#   coscli cp "${OUT}" "cos://<bucket>-<appid>/biogenius-backup/$(basename "${OUT}")" >/dev/null
#   echo "[backup] 已同步到 COS"
# fi
