#!/usr/bin/env bash
# ============================================================
# Biomni - SQLite 在线备份（无需停服）
# 用法: sudo /opt/biomni/backup-db.sh
# 产物: /opt/biomni/backups/db-YYYYmmdd-HHMMSS.db.gz  保留 14 天
# ============================================================
set -euo pipefail
umask 077

APP_ROOT="${APP_ROOT:-/opt/biomni}"
APP_DIR="${APP_DIR:-${APP_ROOT}/app}"
BACKUP_DIR="${BACKUP_DIR:-${APP_ROOT}/backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
ENV_FILE="${ENV_FILE:-${APP_ROOT}/biomni.env}"

# Prisma 把 file:./dev.db 解析到 schema 所在目录，即 ${APP_DIR}/prisma/dev.db。
# 不要改成 prisma/prisma/dev.db（那是 DATABASE_URL=file:./prisma/dev.db 的错误结果）。
DB_FILE="prisma/dev.db"
TS="$(date +%Y%m%d-%H%M%S)"

mkdir -p "${BACKUP_DIR}"
[ -f "${ENV_FILE}" ] && { set -a; . "${ENV_FILE}"; set +a; }

SRC="${APP_DIR}/${DB_FILE}"
[ -f "${SRC}" ] || { echo "[backup] 数据库不存在: ${SRC}"; exit 1; }

TMP="$(mktemp -- "${BACKUP_DIR}/.snapshot-XXXXXXXX")"
PART="${TMP}.gz"
trap 'rm -f -- "${TMP}" "${PART}"' EXIT
OUT="${BACKUP_DIR}/db-${TS}.db.gz"

command -v sqlite3 >/dev/null 2>&1 || { echo "[backup] 缺少 sqlite3，请先 apt install -y sqlite3"; exit 1; }

# SQLite 官方在线备份接口，热备份安全
sqlite3 -readonly "${SRC}" ".backup '${TMP}'"
[ "$(sqlite3 -readonly "${TMP}" 'PRAGMA quick_check;')" = "ok" ]
gzip -c "${TMP}" > "${PART}"
gzip -t "${PART}"
ln -T -- "${PART}" "${OUT}"

echo "[backup] 完成: ${OUT}  ($(du -h "${OUT}" | cut -f1))"

# 清理过期备份
find "${BACKUP_DIR}" -name 'db-*.db.gz' -type f -mtime +"${KEEP_DAYS}" -print -delete 2>/dev/null || true

# ---------- 可选：同步到腾讯云 COS（异地容灾） ----------
# 前置：安装 coscli 并完成配置 https://cloud.tencent.com/document/product/436/63144
# if command -v coscli >/dev/null 2>&1; then
#   coscli cp "${OUT}" "cos://<bucket>-<appid>/biomni-backup/$(basename "${OUT}")" >/dev/null
#   echo "[backup] 已同步到 COS"
# fi
