#!/usr/bin/env bash
# Healthcheck for the BioAgent standalone MCP Server (bioagent-mcp.service).
#
# Verifies liveness, OAuth 2.1 / RFC 9728 discovery, and unauthenticated auth
# boundary without creating any upstream BioAgent tasks:
#   1. GET  /healthz                                -> 200 JSON ("status":"ok")
#   2. GET  /.well-known/oauth-protected-resource/mcp -> 200 JSON with
#                                                      "resource" & "authorization_servers"
#   3. GET  /.well-known/oauth-authorization-server -> 200 JSON with "issuer"
#   4. POST /mcp (unauthenticated)                  -> 401 with
#                                                      WWW-Authenticate: Bearer ...
#   5. systemctl is-active bioagent-mcp.service     -> optional (skipped when
#                                                      --skip-systemd or no systemd)
#
# Exit codes: 0 healthy, 1 unhealthy, 2 configuration/tool problem.
# Output: single JSON line on stdout (journald friendly); never prints secrets.
#
# Usage:
#   deploy/mcp-server/healthcheck-mcp.sh
#   deploy/mcp-server/healthcheck-mcp.sh --base-url https://mcp.bioagent.cloud --skip-systemd
#   MCP_BASE_URL=http://127.0.0.1:43128 deploy/mcp-server/healthcheck-mcp.sh --timeout 5
set -u

BASE_URL="${MCP_BASE_URL:-http://127.0.0.1:${MCP_PORT:-43128}}"
TIMEOUT="${MCP_HEALTHCHECK_TIMEOUT:-5}"
UNIT="${MCP_HEALTHCHECK_UNIT:-bioagent-mcp.service}"
CHECK_SYSTEMD=1

while [[ $# -gt 0 ]]; do
  case "$1" in
    --base-url)
      [[ $# -ge 2 ]] || { echo '{"status":"error","reason":"missing_argument","arg":"--base-url"}'; exit 2; }
      BASE_URL="$2"
      shift 2
      ;;
    --timeout)
      [[ $# -ge 2 ]] || { echo '{"status":"error","reason":"missing_argument","arg":"--timeout"}'; exit 2; }
      TIMEOUT="$2"
      shift 2
      ;;
    --unit)
      [[ $# -ge 2 ]] || { echo '{"status":"error","reason":"missing_argument","arg":"--unit"}'; exit 2; }
      UNIT="$2"
      shift 2
      ;;
    --skip-systemd)
      CHECK_SYSTEMD=0
      shift
      ;;
    -h|--help)
      awk 'NR > 1 && $0 == "set -u" { exit } NR > 1 { print }' "$0"
      exit 0
      ;;
    *)
      echo "{\"status\":\"error\",\"reason\":\"unknown_argument\",\"arg\":\"$1\"}"
      exit 2
      ;;
  esac
done

BASE_URL="${BASE_URL%/}"

if ! command -v curl >/dev/null 2>&1; then
  echo '{"status":"error","reason":"curl_missing"}'
  exit 2
fi

tmp_body="$(mktemp "${TMPDIR:-/tmp}/bioagent-mcp-body.XXXXXX")" || exit 2
tmp_hdr="$(mktemp "${TMPDIR:-/tmp}/bioagent-mcp-hdr.XXXXXX")" || exit 2
trap 'rc=$?; rm -f "$tmp_body" "$tmp_hdr" 2>/dev/null || :; exit $rc' EXIT

request() {
  local method="$1" path="$2"
  shift 2
  : >"$tmp_body"
  : >"$tmp_hdr"
  curl -sS -D "$tmp_hdr" -o "$tmp_body" -w '%{http_code}' --max-time "$TIMEOUT" -X "$method" "$@" "${BASE_URL}${path}" 2>/dev/null
}

fail() {
  echo "{\"status\":\"unhealthy\",\"reason\":\"$1\",\"detail\":\"$2\",\"baseUrl\":\"${BASE_URL}\"}"
  exit 1
}

# 1. Liveness: GET /healthz -> 200 JSON with status=ok
code="$(request GET /healthz)" || fail "healthz_unreachable" "curl_error"
body="$(cat "$tmp_body")"
[[ "$code" == "200" ]] || fail "healthz_status" "$code"
grep -Eq '"status"[[:space:]]*:[[:space:]]*"ok"' <<<"$body" || fail "healthz_body" "status_not_ok"
grep -Eq '"service"[[:space:]]*:[[:space:]]*"bioagent-mcp"' <<<"$body" || fail "healthz_body" "service_mismatch"

# 2. RFC 9728 Protected Resource Metadata: 200 JSON with resource & authorization_servers
code="$(request GET /.well-known/oauth-protected-resource/mcp)" || fail "prm_unreachable" "curl_error"
body="$(cat "$tmp_body")"
[[ "$code" == "200" ]] || fail "prm_status" "$code"
grep -Eq '"resource"[[:space:]]*:[[:space:]]*"https?://[^"]+"' <<<"$body" || fail "prm_body" "missing_resource"
grep -Eq '"authorization_servers"[[:space:]]*:[[:space:]]*\[' <<<"$body" || fail "prm_body" "missing_authorization_servers"

# 3. RFC 8414 Authorization Server Metadata: 200 JSON with issuer & PKCE S256
code="$(request GET /.well-known/oauth-authorization-server)" || fail "as_metadata_unreachable" "curl_error"
body="$(cat "$tmp_body")"
[[ "$code" == "200" ]] || fail "as_metadata_status" "$code"
grep -Eq '"issuer"[[:space:]]*:[[:space:]]*"https?://[^"]+"' <<<"$body" || fail "as_metadata_body" "missing_issuer"
grep -Eq '"S256"' <<<"$body" || fail "as_metadata_body" "missing_pkce_s256"

# 4. Unauthenticated POST /mcp -> 401 with WWW-Authenticate: Bearer ...
code="$(request POST /mcp -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')" \
  || fail "mcp_unreachable" "curl_error"
[[ "$code" == "401" ]] || fail "mcp_auth_boundary" "$code"
grep -Eiq '^www-authenticate:[[:space:]]*Bearer[[:space:]]+.*resource_metadata=' "$tmp_hdr" \
  || fail "mcp_www_authenticate" "missing_bearer_challenge"

# 5. Optional systemd supervision check
if [[ "$CHECK_SYSTEMD" == "1" ]] && command -v systemctl >/dev/null 2>&1; then
  state="$(systemctl is-active "$UNIT" 2>/dev/null || true)"
  if [[ -n "$state" && "$state" != "active" && "$state" != "unknown" ]]; then
    fail "unit_not_active" "$state"
  fi
fi

echo "{\"status\":\"ok\",\"healthz\":200,\"protectedResourceMetadata\":200,\"authorizationServerMetadata\":200,\"mcpAuthBoundary\":401,\"baseUrl\":\"${BASE_URL}\"}"
exit 0
