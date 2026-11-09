#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# BioGenius 像素对比环境入口（固定 Chromium 容器）。
#
# 子命令：
#   check-env  打印并校验镜像版本、时区、语言、字体、视口（默认）
#   serve      启动 Chromium 并暴露 CDP，供宿主机脚本连 127.0.0.1:9222
#   capture    启动 Chromium 后执行 capture.mjs（其余参数透传）
#   shell      进入容器 shell
#   help       帮助
#
# 说明见 docs/biomni-parity/pixel-env/README.md。
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

PIXEL_DIFF_DIR="${PIXEL_DIFF_DIR:-/opt/pixel-diff}"
PIXEL_CDP_PORT="${PIXEL_CDP_PORT:-9222}"
PIXEL_CHROME_PROFILE="${PIXEL_CHROME_PROFILE:-/tmp/pixel-chrome-profile}"
PIXEL_TZ="${PIXEL_TZ:-Asia/Shanghai}"
PIXEL_VIEWPORT="${PIXEL_VIEWPORT:-1680x1050}"
PIXEL_VIEWPORT_MOBILE="${PIXEL_VIEWPORT_MOBILE:-390x844}"

export TZ="${PIXEL_TZ}"
CDP_ENDPOINT="http://127.0.0.1:${PIXEL_CDP_PORT}"
CHROME_PID=""
CHROME_LOG="${TMPDIR:-/tmp}/pixel-chrome.log"

log() { printf '[pixel-env] %s\n' "$*" >&2; }
die() { log "ERROR: $*"; exit 2; }

usage() {
  cat <<'EOF'
BioGenius 像素对比环境（固定 Chromium + Noto CJK + Asia/Shanghai）

用法：
  pixel-entrypoint check-env
  pixel-entrypoint serve
  pixel-entrypoint capture [capture.mjs 参数...]
  pixel-entrypoint shell

环境变量：
  PIXEL_CDP_PORT          CDP 端口，默认 9222
  PIXEL_CDP_ADDRESS       绑定地址；serve 默认 0.0.0.0，capture 默认 127.0.0.1
  PIXEL_CHROME_PROFILE    Chromium 用户目录，默认 /tmp/pixel-chrome-profile
  PIXEL_CHROME_BIN        指定 Chromium 可执行文件（默认在 PLAYWRIGHT_BROWSERS_PATH 下查找）
  PIXEL_VIEWPORT          默认视口，默认 1680x1050
  PIXEL_VIEWPORT_MOBILE   390 宽档，默认 390x844

示例：
  docker run --rm biogenius-pixel-env:2026-11-09 check-env
  docker run --rm -p 9222:9222 biogenius-pixel-env:2026-11-09 serve
  docker run --rm -v "$PWD/plan.json:/work/plan.json:ro" -v "$PWD/out:/work/out" \
      biogenius-pixel-env:2026-11-09 capture --plan /work/plan.json --out /work/out
EOF
}

resolve_chrome() {
  local bin="${PIXEL_CHROME_BIN:-}"
  if [[ -z "${bin}" ]]; then
    local root="${PLAYWRIGHT_BROWSERS_PATH:-/opt/ms-playwright}"
    if [[ -d "${root}" ]]; then
      bin="$(find "${root}" -type f -name chrome -print -quit 2>/dev/null || true)"
    fi
  fi
  if [[ -z "${bin}" ]]; then
    bin="$(command -v chromium 2>/dev/null || command -v chromium-browser 2>/dev/null || true)"
  fi
  [[ -n "${bin}" && -x "${bin}" ]] || die "找不到 Chromium 可执行文件（PIXEL_CHROME_BIN / PLAYWRIGHT_BROWSERS_PATH）"
  printf '%s' "${bin}"
}

start_chrome() {
  local address="${1:-127.0.0.1}"
  local bin
  bin="$(resolve_chrome)"
  local win_size="${PIXEL_VIEWPORT%x*},${PIXEL_VIEWPORT#*x}"

  mkdir -p "${PIXEL_CHROME_PROFILE}"
  rm -rf "${PIXEL_CHROME_PROFILE:?}/"* 2>/dev/null || true
  : > "${CHROME_LOG}"

  log "启动 Chromium：${bin}"
  log "CDP ${address}:${PIXEL_CDP_PORT}，视口 ${PIXEL_VIEWPORT}，TZ=${TZ}，LANG=${LANG:-unset}"

  "${bin}" \
    --headless=new \
    --no-sandbox \
    --disable-gpu \
    --disable-dev-shm-usage \
    --hide-scrollbars \
    --force-color-profile=srgb \
    --force-device-scale-factor=1 \
    --disable-lcd-text \
    --font-render-hinting=none \
    --window-size="${win_size}" \
    --lang=zh-CN \
    --accept-lang=zh-CN,zh,en \
    --no-first-run \
    --no-default-browser-check \
    --disable-sync \
    --disable-extensions \
    --disable-default-apps \
    --disable-background-networking \
    --disable-component-update \
    --disable-renderer-backgrounding \
    --disable-backgrounding-occluded-windows \
    --metrics-recording-only \
    --mute-audio \
    --password-store=basic \
    --use-mock-keychain \
    "--remote-allow-origins=*" \
    --user-data-dir="${PIXEL_CHROME_PROFILE}" \
    --remote-debugging-address="${address}" \
    --remote-debugging-port="${PIXEL_CDP_PORT}" \
    >"${CHROME_LOG}" 2>&1 &

  CHROME_PID=$!
  local _
  for _ in $(seq 1 120); do
    if curl -fsS "${CDP_ENDPOINT}/json/version" >/dev/null 2>&1; then
      log "CDP 就绪：${CDP_ENDPOINT}"
      return 0
    fi
    if ! kill -0 "${CHROME_PID}" 2>/dev/null; then
      log "Chromium 提前退出，最后 40 行日志："
      tail -n 40 "${CHROME_LOG}" >&2 || true
      return 1
    fi
    sleep 0.5
  done
  log "等待 CDP 超时（60s），最后 40 行日志："
  tail -n 40 "${CHROME_LOG}" >&2 || true
  return 1
}

stop_chrome() {
  if [[ -n "${CHROME_PID}" ]]; then
    local pid="${CHROME_PID}"
    CHROME_PID=""
    kill "${pid}" 2>/dev/null || true
    wait "${pid}" 2>/dev/null || true
  fi
}

cmd_check_env() {
  local bin
  bin="$(resolve_chrome)"

  printf 'pixel-env-version: %s\n' "${PIXEL_ENV_VERSION:-unknown}"
  printf 'node: %s\n' "$(node --version)"
  printf 'playwright: %s\n' "$(playwright --version 2>/dev/null || echo MISSING)"
  printf 'chrome-bin: %s\n' "${bin}"
  printf 'chrome: %s\n' "$("${bin}" --version 2>&1 || echo UNKNOWN)"
  printf 'timezone: TZ=%s -> %s\n' "${TZ}" "$(date +%Z)"
  printf 'node-timezone: %s\n' "$(node -e 'process.stdout.write(Intl.DateTimeFormat().resolvedOptions().timeZone)')"
  printf 'locale: %s\n' "${LANG:-unset}"
  printf 'font-sans: %s\n' "$(fc-match sans-serif 2>/dev/null || echo MISSING)"
  printf 'font-cjk: %s\n' "$(fc-match 'Noto Sans CJK SC' 2>/dev/null || echo MISSING)"
  printf 'cjk-font-count: %s\n' "$(fc-list :lang=zh family 2>/dev/null | wc -l | tr -d ' ')"
  printf 'viewport: %s (mobile: %s)\n' "${PIXEL_VIEWPORT}" "${PIXEL_VIEWPORT_MOBILE}"

  if [[ -f /opt/pixel-env/versions.txt ]]; then
    printf 'versions.txt:\n'
    sed 's/^/  /' /opt/pixel-env/versions.txt
  fi

  # 硬性断言：时区、中文字体。失败直接退出 2，避免带着错误环境去抓基线。
  [[ "${TZ}" == "Asia/Shanghai" ]] || die "TZ 不是 Asia/Shanghai：${TZ}"
  node -e 'const tz = Intl.DateTimeFormat().resolvedOptions().timeZone; if (tz !== "Asia/Shanghai") { console.error("node 时区不是 Asia/Shanghai: " + tz); process.exit(1); }'
  [[ -n "$(fc-list :lang=zh family 2>/dev/null)" ]] || die "没有中文字体（fonts-noto-cjk 未安装？）"

  log "环境自检通过（未启动浏览器渲染；像素级验证见 README 的构建后检查清单）"
}

cmd_serve() {
  start_chrome "${PIXEL_CDP_ADDRESS:-0.0.0.0}"
  log "CDP 已暴露（容器端口 ${PIXEL_CDP_PORT}），等待外部脚本连接；Ctrl+C 退出"
  wait "${CHROME_PID}"
}

cmd_capture() {
  [[ $# -gt 0 ]] || die "capture 需要参数，例如：capture --plan /work/plan.json --out /work/out"
  [[ -d "${PIXEL_DIFF_DIR}" ]] || die "找不到捕获脚本目录：${PIXEL_DIFF_DIR}"
  start_chrome "${PIXEL_CDP_ADDRESS:-127.0.0.1}"
  local status=0
  node "${PIXEL_DIFF_DIR}/capture.mjs" "$@" --endpoint "${CDP_ENDPOINT}" || status=$?
  stop_chrome
  exit "${status}"
}

main() {
  local command="${1:-check-env}"
  case "${command}" in
    check-env|check) cmd_check_env ;;
    serve) shift; cmd_serve "$@" ;;
    capture) shift; cmd_capture "$@" ;;
    shell|bash) shift; exec bash "$@" ;;
    help|-h|--help) usage ;;
    *) die "未知子命令：${command}（支持 check-env / serve / capture / shell / help）" ;;
  esac
}

trap stop_chrome EXIT
main "$@"
