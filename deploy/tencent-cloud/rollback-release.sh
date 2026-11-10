#!/usr/bin/env bash
# Put the previous shipped .next back and refuse to leave the process unhealthy.
#
#   sudo bash deploy/tencent-cloud/rollback-release.sh
#
# One previous payload is kept by record-release.sh snapshot, which
# build-and-ship*.sh runs before replacing .next. This does not touch the
# SQLite database. Gateway restart is skipped when that unit is not installed.
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/biogenius/app}"
APP_ROOT="${APP_ROOT:-/opt/biogenius}"
APP_USER="${APP_USER:-biogenius}"
REL="${APP_ROOT}/releases"
HEALTH_PORT="${HEALTH_PORT:-3000}"
PREV="${REL}/previous-next"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

die() { echo "[rollback] $*" >&2; exit 1; }

[[ "$(id -u)" -eq 0 ]] || die "请用 sudo 运行"
[[ -d "${PREV}" ]] || die "没有上一版产物（${PREV}）。需要先用 build-and-ship 发过一版，它会在替换 .next 前做 snapshot。"

systemctl stop biogenius
rm -rf "${REL}/rejected-next"
if [[ -d "${APP_DIR}/.next" ]]; then
  mv "${APP_DIR}/.next" "${REL}/rejected-next"
fi
mv "${PREV}" "${APP_DIR}/.next"
if id "${APP_USER}" >/dev/null 2>&1; then
  chown -R "${APP_USER}:${APP_USER}" "${APP_DIR}/.next"
fi
APP_DIR="${APP_DIR}" APP_ROOT="${APP_ROOT}" bash "${HERE}/record-release.sh" commit

systemctl restart biogenius
if systemctl cat biogenius-gateway >/dev/null 2>&1; then
  systemctl restart biogenius-gateway
fi

if ! bash "${HERE}/health-gate.sh" "http://127.0.0.1:${HEALTH_PORT}/health" "http://127.0.0.1:${HEALTH_PORT}/api/health"; then
  echo "[rollback] /health 未就绪，把刚换下的版本移回" >&2
  systemctl stop biogenius || true
  rm -rf "${APP_DIR}/.next"
  if [[ -d "${REL}/rejected-next" ]]; then
    mv "${REL}/rejected-next" "${APP_DIR}/.next"
  fi
  systemctl restart biogenius || true
  die "回滚后健康检查失败，已尝试恢复刚才的版本"
fi

echo "[rollback] 已回到上一版。版本文件 ${APP_DIR}/VERSION ，记录 ${REL}/current.json"
