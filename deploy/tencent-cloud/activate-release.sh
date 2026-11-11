#!/usr/bin/env bash
# Switch an already uploaded Next.js payload and restore the live release on failure.
set -euo pipefail

APP_ROOT="${APP_ROOT:-/opt/biogenius}"
APP_DIR="${APP_DIR:-${APP_ROOT}/app}"
APP_USER="${APP_USER:-biogenius}"
SERVICE="${SERVICE:-biogenius}"
HEALTH_PORT="${HEALTH_PORT:-3000}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REL="${APP_ROOT}/releases"
LIVE="${APP_DIR}/.next"
PREV="${REL}/previous-next"
MODE="${1:-}"

die() { echo "[release] $*" >&2; exit 1; }

[[ "$(id -u)" -eq 0 ]] || die "请用 sudo 运行"
[[ -d "${APP_DIR}" ]] || die "缺少应用目录 ${APP_DIR}"
mkdir -p "${REL}"
exec 9>"${REL}/activation.lock"
flock -x 9
[[ "$(stat -c %d "${APP_DIR}")" == "$(stat -c %d "${REL}")" ]] || die "应用和发布目录必须在同一个文件系统"
[[ ! -L "${LIVE}" && ! -L "${PREV}" ]] || die "发布目录不能是软链"

WORK="$(mktemp -d "${REL}/.activate.XXXXXXXX")"
old_live=0
new_live=0
service_touched=0
saved_previous=0
published_previous=0
committed=0

restore_identity() {
  local destination="$1" name="$2"
  if [[ -f "${WORK}/${name}" ]]; then
    cp -p -- "${WORK}/${name}" "${destination}"
  else
    rm -f -- "${destination}"
  fi
}

cleanup() {
  local status=$? failed=0
  trap - EXIT HUP INT TERM
  if [[ "${committed}" -eq 0 && "${service_touched}" -eq 1 ]]; then
    set +e
    systemctl stop "${SERVICE}" || failed=1
    if [[ "${published_previous}" -eq 1 ]]; then
      mv -T -- "${PREV}" "${WORK}/live" || failed=1
    fi
    if [[ "${new_live}" -eq 1 ]]; then
      if [[ "${MODE}" == "rollback" ]]; then
        mv -T -- "${LIVE}" "${WORK}/previous" || failed=1
      else
        mv -T -- "${LIVE}" "${WORK}/rejected" || failed=1
      fi
    fi
    if [[ "${old_live}" -eq 1 ]]; then
      mv -T -- "${WORK}/live" "${LIVE}" || failed=1
    fi
    if [[ "${saved_previous}" -eq 1 ]]; then
      mv -T -- "${WORK}/previous" "${PREV}" || failed=1
    fi
    restore_identity "${APP_DIR}/VERSION" version || failed=1
    restore_identity "${REL}/current.json" current.json || failed=1
    restore_identity "${REL}/previous.json" previous.json || failed=1
    if [[ -d "${LIVE}" ]]; then
      systemctl restart "${SERVICE}" || failed=1
      bash "${HERE}/health-gate.sh" "http://127.0.0.1:${HEALTH_PORT}/health" "http://127.0.0.1:${HEALTH_PORT}/api/health" || failed=1
    fi
    if [[ "${failed}" -ne 0 ]]; then
      echo "[release] 自动恢复未完成；恢复数据留在 ${WORK}" >&2
      exit 1
    fi
    echo "[release] 已恢复切换前的产物和发布标识" >&2
  fi
  rm -rf -- "${WORK}"
  exit "${status}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM

for identity in "${APP_DIR}/VERSION:version" "${REL}/current.json:current.json" "${REL}/previous.json:previous.json"; do
  file="${identity%:*}"
  [[ ! -e "${file}" ]] || cp -p -- "${file}" "${WORK}/${identity##*:}"
done

case "${MODE}" in
  ship)
    [[ $# -eq 3 && -d "${2}" && "${3}" =~ ^[0-9a-f]{40}$ ]] || die "用法: activate-release.sh ship STAGE SHA"
    [[ "$(sudo -u "${APP_USER}" git -C "${APP_DIR}" rev-parse HEAD)" == "${3}" ]] && \
      sudo -u "${APP_USER}" git -C "${APP_DIR}" diff --quiet HEAD -- || die "远端源码须先准备到 ${3}"
    CANDIDATE="${WORK}/incoming"
    mkdir -- "${CANDIDATE}"
    # The SSH upload directory belongs to the build account. Verify a private copy.
    cp -a -- "${2}/." "${CANDIDATE}/"
    [[ -z "$(find "${CANDIDATE}" -type l -print -quit)" ]] || die "暂存产物包含软链"
    node "${HERE}/release-provenance.mjs" verify-payload "${CANDIDATE}" "${3}"
    chown -R "${APP_USER}:${APP_USER}" "${CANDIDATE}"
    PREPARE_RELEASE_ONLY=1 BUILD_MODE=skip SKIP_GIT=1 SKIP_NPM=1 \
      APP_DIR="${APP_DIR}" APP_ROOT="${APP_ROOT}" APP_USER="${APP_USER}" SERVICE="${SERVICE}" \
      bash "${APP_DIR}/deploy/tencent-cloud/deploy.sh"
    ;;
  rollback)
    [[ $# -eq 1 && -d "${PREV}" ]] || die "没有上一版产物 ${PREV}"
    if [[ -f "${PREV}/release-provenance.json" ]]; then
      PREVIOUS_SHA="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["source"]["gitSha"])' "${PREV}/release-provenance.json")"
      node "${HERE}/release-provenance.mjs" verify-payload "${PREV}" "${PREVIOUS_SHA}"
    fi
    CANDIDATE="${WORK}/previous"
    ;;
  *) die "用法: activate-release.sh ship STAGE SHA | rollback" ;;
esac

STARTED_AT="$(date '+%F %T')"
service_touched=1
systemctl stop "${SERVICE}"
if [[ -d "${LIVE}" ]]; then
  mv -T -- "${LIVE}" "${WORK}/live"
  old_live=1
fi
if [[ -d "${PREV}" ]]; then
  mv -T -- "${PREV}" "${WORK}/previous"
  saved_previous=1
fi
mv -T -- "${CANDIDATE}" "${LIVE}"
new_live=1
if [[ "${MODE}" == "ship" ]]; then
  START_RELEASE_ONLY=1 DEFER_RELEASE_RECORD=1 BUILD_MODE=skip SKIP_GIT=1 SKIP_NPM=1 \
    APP_DIR="${APP_DIR}" APP_ROOT="${APP_ROOT}" APP_USER="${APP_USER}" SERVICE="${SERVICE}" \
    bash "${APP_DIR}/deploy/tencent-cloud/deploy.sh"
else
  systemctl restart "${SERVICE}"
fi
bash "${HERE}/health-gate.sh" "http://127.0.0.1:${HEALTH_PORT}/health" "http://127.0.0.1:${HEALTH_PORT}/api/health"

if [[ -n "${SHIP_DOMAIN:-}" && "${MODE}" == "ship" ]]; then
  for path in / /login; do
    [[ "$(curl -sS -o /dev/null -w '%{http_code}' --max-time 25 "${SHIP_DOMAIN}${path}")" == 200 ]] || die "冒烟失败 ${path}"
  done
  [[ "$(curl -sS -o /dev/null -w '%{http_code}' --max-time 25 "${SHIP_DOMAIN}/api/auth/me")" == 401 ]] || die "未认证请求未被正确拒绝"
  logs="$(journalctl -u "${SERVICE}" --since "${STARTED_AT}" --no-pager)"
  [[ "${logs}" != *"Cannot find module"* ]] || die "服务端日志有模块加载错误"
fi

if [[ "${old_live}" -eq 1 ]]; then
  mv -T -- "${WORK}/live" "${PREV}"
  published_previous=1
fi
APP_DIR="${APP_DIR}" APP_ROOT="${APP_ROOT}" bash "${HERE}/record-release.sh" commit
committed=1
