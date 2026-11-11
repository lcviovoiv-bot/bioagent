#!/usr/bin/env bash
# Switch a staged source, dependency and Next.js release as one recovery unit.
set -euo pipefail

APP_ROOT="${APP_ROOT:-/opt/biogenius}"
APP_DIR="${APP_DIR:-${APP_ROOT}/app}"
APP_USER="${APP_USER:-biogenius}"
SERVICE="${SERVICE:-biogenius}"
GATEWAY_SERVICE="${GATEWAY_SERVICE:-biogenius-gateway}"
HEALTH_PORT="${HEALTH_PORT:-3000}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REL="${APP_ROOT}/releases"
LIVE="${APP_DIR}/.next"
DEPS="${APP_DIR}/node_modules"
PREV="${REL}/previous-release"
LIVE_MODE="${REL}/service-mode"
ENV_FILE="${ENV_FILE:-${APP_ROOT}/biogenius.env}"
MODE="${1:-}"
RETIRE_GATEWAY="${BIOGENIUS_RELEASE_RETIRE_LEGACY_GATEWAY:-0}"

die() { echo "[release] $*" >&2; exit 1; }

[[ "$(id -u)" -eq 0 ]] || die "请用 sudo 运行"
[[ -d "${APP_DIR}" ]] || die "缺少应用目录 ${APP_DIR}"
[[ -f "${ENV_FILE}" ]] || die "缺少应用环境文件"
[[ "${RETIRE_GATEWAY}" == 0 || "${RETIRE_GATEWAY}" == 1 ]] || die "旧网关退役开关必须是 0 或 1"
[[ "${SERVICE}" != "${GATEWAY_SERVICE}" ]] || die "应用与旧网关必须使用不同的服务单元"
mkdir -p "${REL}"
exec 9>"${REL}/activation.lock"
flock -x 9
[[ "$(stat -c %d "${APP_DIR}")" == "$(stat -c %d "${REL}")" ]] || die "应用和发布目录必须在同一个文件系统"
[[ -d "${LIVE}" && -d "${DEPS}" && ! -L "${LIVE}" && ! -L "${DEPS}" && ! -L "${PREV}" ]] || die "缺少当前完整发布或发布目录是软链"
[[ ! -L "${LIVE_MODE}" && ( ! -e "${LIVE_MODE}" || -f "${LIVE_MODE}" ) ]] || die "当前服务模式记录无效"
recorded_mode=dual
if [[ -f "${LIVE_MODE}" ]]; then
  recorded_mode="$(cat "${LIVE_MODE}")"
  case "${recorded_mode}" in
    web-only) [[ "${RETIRE_GATEWAY}" == 1 ]] || die "当前发布已退役旧网关，请显式启用仅 Web 发布" ;;
    dual) ;;
    *) die "当前服务模式记录无效" ;;
  esac
fi
if [[ "${RETIRE_GATEWAY}" == 1 && "${recorded_mode}" != web-only ]]; then
  die "当前发布缺少已验证的仅 Web 服务记录；请先完成首次切换"
fi

WORK="$(mktemp -d "${REL}/.activate.XXXXXXXX")"
chmod 0711 "${WORK}"
mkdir -- "${WORK}/tools" "${WORK}/live"
cp -- "${HERE}"/{health-gate.sh,record-release.sh,release-provenance.mjs} "${WORK}/tools/"
TOOLS="${WORK}/tools"
source_touched=0
service_touched=0
start_attempted=0
committed=0
target_services=("${SERVICE}")
if [[ "${RETIRE_GATEWAY}" == 0 ]]; then target_services=("${GATEWAY_SERVICE}" "${SERVICE}"); fi

app_git() { sudo -u "${APP_USER}" git -C "${APP_DIR}" "$@"; }
switch_source() { app_git checkout --detach --no-overwrite-ignore "$1"; }
check_web() { bash "${TOOLS}/health-gate.sh" "http://127.0.0.1:${HEALTH_PORT}/health" "http://127.0.0.1:${HEALTH_PORT}/api/health"; }
check_gateway() { bash "${TOOLS}/health-gate.sh" "http://127.0.0.1:${GATEWAY_PORT}/health"; }
gateway_state() { systemctl show --property=ActiveState --value "${GATEWAY_SERVICE}"; }
require_gateway_stopped() {
  local load
  load="$(systemctl show --property=LoadState --value "${GATEWAY_SERVICE}")" || return 1
  case "${load}" in
    not-found) return 0 ;;
    loaded|masked) [[ "$(gateway_state)" =~ ^(inactive|failed)$ ]] ;;
    *) return 1 ;;
  esac
}

resolve_gateway_db() {
  (unset DATABASE_URL; . "${ENV_FILE}"; APP_DIR="${APP_DIR}" DATABASE_URL="${DATABASE_URL:?}" bash "${HERE}/ensure-sqlite-additive.sh" --resolve)
}

require_gateway_drained() {
  local report
  [[ "$(resolve_gateway_db)" == "${SQLITE_DB}" && -f "${SQLITE_DB}" && ! -L "${SQLITE_DB}"
      && "$(stat -c '%d:%i' "${SQLITE_DB}")" == "${sqlite_identity}" ]] || die "旧网关排空检查的 SQLite 绑定改变"
  report="$(python3 "${TOOLS}/check-legacy-gateway-drain.py" "${SQLITE_DB}")" || die "旧网关排空检查失败"
  python3 -c 'import json, sys
report = json.loads(sys.argv[1])
keys = {"non_terminal_gateway_jobs", "unconfirmed_gateway_bills"}
sys.exit(not (type(report) is dict and report.keys() == keys and all(type(report[k]) is int and report[k] == 0 for k in keys)))' \
    "${report}" || die "旧网关排空结果须为两个整数零"
}

restore_services() {
  local failed=0
  if [[ "${old_gateway_state}" == active ]]; then
    systemctl start "${GATEWAY_SERVICE}" || failed=1
  fi
  if [[ "${old_web_state}" == active ]]; then
    systemctl start "${SERVICE}" || failed=1
  fi
  if [[ "${old_gateway_state}" == active ]]; then check_gateway || failed=1; fi
  if [[ "${old_web_state}" == active ]]; then check_web || failed=1; fi
  return "${failed}"
}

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
    if [[ "${start_attempted}" -eq 1 ]] && ! systemctl stop "${target_services[@]}"; then
      echo "[release] 无法确认候选服务已停止；恢复数据留在 ${WORK}" >&2
      exit 1
    fi
    if [[ "${start_attempted}" -eq 1 && "${RETIRE_GATEWAY}" == 1 ]] && ! require_gateway_stopped; then
      if ! systemctl stop "${GATEWAY_SERVICE}" || ! require_gateway_stopped; then
        echo "[release] 无法确认候选旧网关已停止；恢复数据留在 ${WORK}" >&2
        exit 1
      fi
    fi
    if [[ ! -d "${WORK}/live" && -d "${PREV}" ]]; then
      mv -T -- "${PREV}" "${WORK}/live" || failed=1
    fi
    if [[ -d "${WORK}/live/.next" ]]; then
      if [[ -d "${LIVE}" ]]; then
        mv -T -- "${LIVE}" "${CANDIDATE}" || failed=1
      fi
      mv -T -- "${WORK}/live/.next" "${LIVE}" || failed=1
    fi
    if [[ -d "${WORK}/live/node_modules" ]]; then
      if [[ -d "${DEPS}" ]]; then
        mv -T -- "${DEPS}" "${CANDIDATE_DEPS}" || failed=1
      fi
      mv -T -- "${WORK}/live/node_modules" "${DEPS}" || failed=1
    fi
    if [[ "${source_touched}" -eq 1 ]]; then
      if [[ -n "${OLD_BRANCH}" ]]; then
        app_git checkout --no-overwrite-ignore "${OLD_BRANCH}" || failed=1
      else
        switch_source "${OLD_SHA}" || failed=1
      fi
      [[ "$(app_git rev-parse HEAD)" == "${OLD_SHA}" ]] && app_git diff --quiet HEAD -- || failed=1
    fi
    if [[ -d "${WORK}/previous" ]]; then
      mv -T -- "${WORK}/previous" "${PREV}" || failed=1
    fi
    restore_identity "${APP_DIR}/VERSION" version || failed=1
    restore_identity "${REL}/current.json" current.json || failed=1
    restore_identity "${REL}/previous.json" previous.json || failed=1
    restore_identity "${LIVE_MODE}" service-mode || failed=1
    if [[ "${failed}" -eq 0 && -d "${LIVE}" && -d "${DEPS}" ]]; then
      (cd "${APP_DIR}"; sudo -u "${APP_USER}" node "${TOOLS}/release-provenance.mjs" verify) &&
        restore_services || failed=1
    fi
    if [[ "${failed}" -ne 0 ]]; then
      echo "[release] 自动恢复未完成；恢复数据留在 ${WORK}" >&2
      exit 1
    fi
    echo "[release] 已恢复切换前的源码、依赖、产物和发布标识" >&2
  fi
  rm -rf -- "${WORK}"
  exit "${status}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM

for identity in "${APP_DIR}/VERSION:version" "${REL}/current.json:current.json" "${REL}/previous.json:previous.json" "${LIVE_MODE}:service-mode"; do
  file="${identity%:*}"
  [[ ! -e "${file}" ]] || cp -p -- "${file}" "${WORK}/${identity##*:}"
done

OLD_SHA="$(app_git rev-parse HEAD)"
OLD_BRANCH="$(app_git symbolic-ref --quiet --short HEAD || true)"
app_git diff --quiet HEAD -- || die "当前源码有 tracked 修改，无法安全切换"
printf '%s\n' "${OLD_SHA}" > "${WORK}/live/source-sha"
[[ -f "${LIVE}/release-provenance.json" ]] || die "当前产物缺少 provenance；请先保全并核对当前发布"
(cd "${APP_DIR}"; sudo -u "${APP_USER}" node "${TOOLS}/release-provenance.mjs" verify) \
  || die "当前源码与运行产物不一致；请先保全并核对当前发布"

old_web_state="$(systemctl show --property=ActiveState --value "${SERVICE}")"
[[ "${old_web_state}" =~ ^(active|inactive|failed)$ ]] || die "无法确认应用服务状态"
gateway_load="$(systemctl show --property=LoadState --value "${GATEWAY_SERVICE}")"
old_gateway_state=inactive
if [[ "${gateway_load}" == loaded || "${gateway_load}" == masked ]]; then
  old_gateway_state="$(gateway_state)"
  [[ "${old_gateway_state}" =~ ^(active|inactive|failed)$ ]] || die "无法确认旧网关服务状态"
elif [[ "${gateway_load}" != not-found || "${RETIRE_GATEWAY}" != 1 ]]; then
  die "无法确认旧网关单元"
fi
if [[ "${RETIRE_GATEWAY}" == 0 || "${old_gateway_state}" == active ]]; then
  GATEWAY_PORT="$(. "${ENV_FILE}"; printf '%s' "${BIOGENIUS_GATEWAY_PORT:-43128}")"
  [[ "${GATEWAY_PORT}" =~ ^[0-9]{1,5}$ ]] && ((10#${GATEWAY_PORT} > 0 && 10#${GATEWAY_PORT} <= 65535)) || die "网关端口无效"
fi
if [[ "${RETIRE_GATEWAY}" == 1 ]]; then
  if [[ "${gateway_load}" != not-found ]]; then
    gateway_enabled="$(systemctl show --property=UnitFileState --value "${GATEWAY_SERVICE}")"
    [[ "${gateway_enabled}" =~ ^(disabled|masked|masked-runtime)$ ]] || die "请先用首次切换流程停用旧网关开机启动"
  fi
  drain_tool="${HERE}/../../scripts/check-legacy-gateway-drain.py"
  [[ -f "${drain_tool}" && ! -L "${drain_tool}" ]] || die "缺少旧网关排空检查脚本"
  cp -- "${drain_tool}" "${TOOLS}/"
  SQLITE_DB="$(resolve_gateway_db)"
  [[ -f "${SQLITE_DB}" && ! -L "${SQLITE_DB}" ]] || die "排空检查未绑定生产 SQLite 文件"
  sqlite_identity="$(stat -c '%d:%i' "${SQLITE_DB}")"
  require_gateway_drained
fi
printf '%s\n' "${recorded_mode}" > "${WORK}/live/service-mode"

case "${MODE}" in
  ship)
    [[ $# -eq 3 && -d "${2}" && "${3}" =~ ^[0-9a-f]{40}$ ]] || die "用法: activate-release.sh ship STAGE SHA"
    TARGET_SHA="${3}"
    CANDIDATE_SOURCE="${APP_ROOT}/release-candidates/${TARGET_SHA}"
    CANDIDATE_DEPS="${CANDIDATE_SOURCE}/node_modules"
    [[ -d "${CANDIDATE_DEPS}" && ! -L "${CANDIDATE_SOURCE}" && ! -L "${CANDIDATE_DEPS}" ]] || die "缺少隔离候选源码或依赖"
    [[ "$(stat -c %d "${CANDIDATE_DEPS}")" == "$(stat -c %d "${REL}")" ]] || die "候选依赖须与发布目录在同一个文件系统"
    [[ "$(sudo -u "${APP_USER}" git -C "${CANDIDATE_SOURCE}" rev-parse HEAD)" == "${TARGET_SHA}" ]] || die "隔离候选源码 SHA 不匹配"
    [[ "$(sudo -u "${APP_USER}" git -C "${CANDIDATE_SOURCE}" rev-parse --path-format=absolute --git-common-dir)" == "$(app_git rev-parse --path-format=absolute --git-common-dir)" ]] || die "候选源码必须是当前仓库的独立 Git worktree"
    CANDIDATE="${WORK}/incoming"
    mkdir -- "${CANDIDATE}"
    # The SSH upload directory belongs to the build account. Verify a private copy.
    cp -a -- "${2}/." "${CANDIDATE}/"
    [[ -z "$(find "${CANDIDATE}" -type l -print -quit)" ]] || die "暂存产物包含软链"
    chown -R "${APP_USER}:${APP_USER}" "${CANDIDATE}"
    (cd "${CANDIDATE_SOURCE}"; sudo -u "${APP_USER}" node "${TOOLS}/release-provenance.mjs" verify "${CANDIDATE}") \
      || die "候选源码字节与构建不符；确认两端同 SHA、Windows 构建 checkout 设置 core.autocrlf=false"
    (cd "${CANDIDATE_SOURCE}"; sudo -u "${APP_USER}" node "${CANDIDATE_SOURCE}/deploy/tencent-cloud/release-provenance.mjs" verify-prisma-client)
    (cd "${APP_DIR}"; bash "${CANDIDATE_SOURCE}/deploy/tencent-cloud/preflight-env.sh" "${ENV_FILE}" production)
    if [[ "${RETIRE_GATEWAY}" == 1 ]]; then
      [[ "$(< "${CANDIDATE_SOURCE}/deploy/tencent-cloud/deploy.sh")" == *BIOGENIUS_RELEASE_RETIRE_LEGACY_GATEWAY* ]] \
        || die "候选发布脚本不支持旧网关退役模式"
    fi
    ;;
  rollback)
    [[ $# -eq 1 && -d "${PREV}/.next" && -d "${PREV}/node_modules" && -f "${PREV}/source-sha" ]] || die "没有完整的上一版源码、依赖和产物"
    TARGET_SHA="$(cat "${PREV}/source-sha")"
    [[ "${TARGET_SHA}" =~ ^[0-9a-f]{40}$ ]] || die "上一版源码 SHA 无效"
    app_git cat-file -e "${TARGET_SHA}^{commit}"
    node "${TOOLS}/release-provenance.mjs" verify-payload "${PREV}/.next" "${TARGET_SHA}"
    if [[ "${RETIRE_GATEWAY}" == 1 ]]; then
      [[ -f "${PREV}/service-mode" && ! -L "${PREV}/service-mode" && "$(cat "${PREV}/service-mode")" == web-only ]] \
        || die "上一版缺少已验证的仅 Web 服务记录"
    fi
    CANDIDATE="${WORK}/previous/.next"
    CANDIDATE_DEPS="${WORK}/previous/node_modules"
    ;;
  *) die "用法: activate-release.sh ship STAGE SHA | rollback" ;;
esac

STARTED_AT="$(date '+%F %T')"
service_touched=1
if [[ "${old_web_state}" == active ]]; then systemctl stop "${SERVICE}"; fi
if [[ "${old_gateway_state}" == active ]]; then systemctl stop "${GATEWAY_SERVICE}"; fi
if [[ "${RETIRE_GATEWAY}" == 1 ]]; then
  require_gateway_stopped || die "旧网关仍在运行"
  require_gateway_drained
fi
mv -T -- "${LIVE}" "${WORK}/live/.next"
if [[ -d "${PREV}" ]]; then
  mv -T -- "${PREV}" "${WORK}/previous"
fi
source_touched=1
switch_source "${TARGET_SHA}"
mv -T -- "${DEPS}" "${WORK}/live/node_modules"
mv -T -- "${CANDIDATE_DEPS}" "${DEPS}"
mv -T -- "${CANDIDATE}" "${LIVE}"
[[ "$(app_git rev-parse HEAD)" == "${TARGET_SHA}" ]] && app_git diff --quiet HEAD -- || die "切换后源码 SHA 不匹配"
(cd "${APP_DIR}"; sudo -u "${APP_USER}" node "${TOOLS}/release-provenance.mjs" verify)
if [[ "${MODE}" == "ship" ]]; then
  PREPARE_RELEASE_ONLY=1 BUILD_MODE=skip SKIP_GIT=1 SKIP_NPM=1 ENV_FILE="${ENV_FILE}" \
    BIOGENIUS_RELEASE_RETIRE_LEGACY_GATEWAY="${RETIRE_GATEWAY}" \
    APP_DIR="${APP_DIR}" APP_ROOT="${APP_ROOT}" APP_USER="${APP_USER}" SERVICE="${SERVICE}" GATEWAY_SERVICE="${GATEWAY_SERVICE}" \
    bash "${APP_DIR}/deploy/tencent-cloud/deploy.sh"
  start_attempted=1
  START_RELEASE_ONLY=1 DEFER_RELEASE_RECORD=1 BUILD_MODE=skip SKIP_GIT=1 SKIP_NPM=1 \
    BIOGENIUS_RELEASE_RETIRE_LEGACY_GATEWAY="${RETIRE_GATEWAY}" \
    APP_DIR="${APP_DIR}" APP_ROOT="${APP_ROOT}" APP_USER="${APP_USER}" SERVICE="${SERVICE}" GATEWAY_SERVICE="${GATEWAY_SERVICE}" ENV_FILE="${ENV_FILE}" \
    bash "${APP_DIR}/deploy/tencent-cloud/deploy.sh"
else
  start_attempted=1
  systemctl restart "${target_services[@]}"
fi
check_web
if [[ "${RETIRE_GATEWAY}" == 0 ]]; then
  check_gateway
else
  require_gateway_stopped || die "候选启动了已退役的旧网关"
fi

if [[ -n "${SHIP_DOMAIN:-}" && "${MODE}" == "ship" ]]; then
  for path in / /login; do
    [[ "$(curl -sS -o /dev/null -w '%{http_code}' --max-time 25 "${SHIP_DOMAIN}${path}")" == 200 ]] || die "冒烟失败 ${path}"
  done
  [[ "$(curl -sS -o /dev/null -w '%{http_code}' --max-time 25 "${SHIP_DOMAIN}/api/auth/me")" == 401 ]] || die "未认证请求未被正确拒绝"
  logs="$(journalctl -u "${SERVICE}" --since "${STARTED_AT}" --no-pager)"
  [[ "${logs}" != *"Cannot find module"* ]] || die "服务端日志有模块加载错误"
fi

mv -T -- "${WORK}/live" "${PREV}"
APP_DIR="${APP_DIR}" APP_ROOT="${APP_ROOT}" bash "${TOOLS}/record-release.sh" commit
target_mode=dual
if [[ "${RETIRE_GATEWAY}" == 1 ]]; then target_mode=web-only; fi
printf '%s\n' "${target_mode}" > "${WORK}/new-mode"
mv -T -- "${WORK}/new-mode" "${LIVE_MODE}"
committed=1
