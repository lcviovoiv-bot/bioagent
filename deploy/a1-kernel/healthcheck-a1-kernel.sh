#!/usr/bin/env bash
# DRAFT — healthcheck for the formal A1 upstream-kernel unit.
#
# Proves the route is alive WITHOUT spending model tokens:
#   1. GET /healthz                 must be 200 with {"status":"ok","kernel":"upstream"}
#   2. GET turn/<unknown> + bearer  must be 404 kernel_turn_not_found
#                                   (auth accepted + route wired; no turn created)
#   3. GET turn/<unknown> no bearer must be 401 unauthorized
#   4. systemctl is-active <unit>   optional (skipped when systemd is absent)
#
# Exit codes: 0 healthy, 1 unhealthy, 2 configuration problem.
# Output: one JSON line on stdout (journald friendly); never prints the token.
#
# Usage:
#   BIOMNI_A1_KERNEL_PORT=18796 BIOMNI_A1_KERNEL_TOKEN=... deploy/a1-kernel/healthcheck-a1-kernel.sh
#   deploy/a1-kernel/healthcheck-a1-kernel.sh --token-file /etc/biomni-worker/a1-kernel.env
#   deploy/a1-kernel/healthcheck-a1-kernel.sh --skip-systemd
set -u

BASE_URL="${BIOMNI_A1_KERNEL_BASE_URL:-http://127.0.0.1:${BIOMNI_A1_KERNEL_PORT:-18796}}"
TOKEN="${BIOMNI_A1_KERNEL_TOKEN:-}"
TIMEOUT="${A1_KERNEL_HEALTHCHECK_TIMEOUT:-5}"
UNIT="${A1_KERNEL_HEALTHCHECK_UNIT:-a1-kernel.service}"
CHECK_SYSTEMD=1
TOKEN_FILE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --token-file) [[ $# -ge 2 ]] || { echo '{"status":"error","reason":"missing_argument","arg":"--token-file"}'; exit 2; }; TOKEN_FILE="$2"; shift 2 ;;
    --skip-systemd) CHECK_SYSTEMD=0; shift ;;
    --timeout) [[ $# -ge 2 ]] || { echo '{"status":"error","reason":"missing_argument","arg":"--timeout"}'; exit 2; }; TIMEOUT="$2"; shift 2 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "{\"status\":\"error\",\"reason\":\"unknown_argument\",\"arg\":\"$1\"}"; exit 2 ;;
  esac
done

if [[ -z "$TOKEN" && -n "$TOKEN_FILE" ]]; then
  # The env file is KEY=VALUE; only read the token line, never echo the file.
  TOKEN="$(grep -E '^BIOMNI_A1_KERNEL_TOKEN=' "$TOKEN_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '"' | tr -d '\r')"
fi
if [[ -z "$TOKEN" ]]; then
  echo '{"status":"error","reason":"kernel_token_missing"}'
  exit 2
fi
if ! command -v curl >/dev/null 2>&1; then
  echo '{"status":"error","reason":"curl_missing"}'
  exit 2
fi

tmp_body="$(mktemp "${TMPDIR:-/tmp}/a1-kernel-healthcheck.XXXXXX")" || exit 2
trap 'rm -f "$tmp_body"' EXIT

request() {
  # $1 method, $2 path, rest: extra curl args
  local method="$1" path="$2"; shift 2
  curl -sS -o "$tmp_body" -w '%{http_code}' --max-time "$TIMEOUT" -X "$method" "$@" "${BASE_URL}${path}" 2>/dev/null
}

fail() {
  echo "{\"status\":\"unhealthy\",\"reason\":\"$1\",\"detail\":\"$2\",\"baseUrl\":\"${BASE_URL}\"}"
  exit 1
}

# 1. public liveness
code="$(request GET /healthz)" || fail "healthz_unreachable" "curl_error"
body="$(cat "$tmp_body")"
[[ "$code" == "200" ]] || fail "healthz_status" "$code"
grep -q '"status":"ok"' <<<"$body" || fail "healthz_body" "status_not_ok"
grep -q '"kernel":"upstream"' <<<"$body" || fail "healthz_body" "kernel_not_upstream"

# 2. authenticated route (unknown turn id is a pure lookup, never a turn)
code="$(request GET /v1/chat/a1/kernel/turn/__healthcheck__ -H "Authorization: Bearer ${TOKEN}")" \
  || fail "turn_route_unreachable" "curl_error"
body="$(cat "$tmp_body")"
[[ "$code" == "404" ]] || fail "turn_route_status" "$code"
grep -q '"code":"kernel_turn_not_found"' <<<"$body" || fail "turn_route_body" "unexpected_body"

# 3. auth boundary: same route without the bearer must be 401
code="$(request GET /v1/chat/a1/kernel/turn/__healthcheck__)" || fail "turn_route_unreachable" "curl_error"
[[ "$code" == "401" ]] || fail "auth_boundary" "$code"

# 4. process supervision (optional: not every host runs this unit)
if [[ "$CHECK_SYSTEMD" == "1" ]] && command -v systemctl >/dev/null 2>&1; then
  state="$(systemctl is-active "$UNIT" 2>/dev/null || true)"
  if [[ -n "$state" && "$state" != "active" && "$state" != "unknown" ]]; then
    fail "unit_not_active" "$state"
  fi
fi

echo "{\"status\":\"ok\",\"healthz\":200,\"turnRoute\":404,\"authBoundary\":401,\"baseUrl\":\"${BASE_URL}\"}"
exit 0
