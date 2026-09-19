#!/usr/bin/env bash
# Start the BioGenius Plan/Execute gateway (long-running uvicorn on :43128).
# Not deployable on Vercel serverless — run locally / on a VM / desktop demo.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VENV="$ROOT/vendor/biogenius/.venv"
PY="$VENV/bin/python"
REQ="$ROOT/integrations/biogenius/requirements.txt"
# P0 hardening: loopback-only by default. Override BIOGENIUS_GATEWAY_HOST only
# behind an authenticated reverse proxy / private network — the shared token
# is not TLS-protected.
HOST="${BIOGENIUS_GATEWAY_HOST:-127.0.0.1}"
PORT="${BIOGENIUS_GATEWAY_PORT:-43128}"

# P0 hardening: refuse to start without a service-to-service token (fail closed).
# The gateway answers 503 on every endpoint except GET /health when the token is
# unset, and the web client refuses to call it — a token-less gateway is useless.
gateway_token_present() {
  # Never prints the token value.
  local line raw
  if [[ -n "${BIOGENIUS_GATEWAY_TOKEN:-}" ]]; then
    return 0
  fi
  line="$(grep -E '^[[:space:]]*(export[[:space:]]+)?BIOGENIUS_GATEWAY_TOKEN[[:space:]]*=' "$ROOT/.env" 2>/dev/null | tail -n 1 || true)"
  raw="${line#*=}"
  raw="${raw%\"}"
  raw="${raw#\"}"
  raw="${raw%'}"
  raw="${raw#'}"
  [[ -n "$(printf '%s' "$raw" | tr -d '[:space:]')" ]]
}

if ! gateway_token_present; then
  echo "[biogenius:gateway] BIOGENIUS_GATEWAY_TOKEN is empty/missing — refusing to start (fail closed)." >&2
  echo '[biogenius:gateway] generate one: python3 -c "import secrets; print(secrets.token_urlsafe(32))"' >&2
  echo "[biogenius:gateway] then set BIOGENIUS_GATEWAY_TOKEN=<value> in $ROOT/.env" >&2
  echo "[biogenius:gateway] the web app sends it as X-BioGenius-Gateway-Token; the gateway rejects every other request." >&2
  exit 1
fi

if [[ ! -x "$PY" ]]; then
  echo "[biogenius:gateway] creating venv at vendor/biogenius/.venv"
  if ! python3 -m venv "$VENV"; then
    echo "[biogenius:gateway] python3 -m venv failed. On Debian/Ubuntu: sudo apt install python3-venv" >&2
    exit 1
  fi
fi

if ! "$PY" -c "import uvicorn, fastapi" 2>/dev/null; then
  echo "[biogenius:gateway] installing integrations/biogenius/requirements.txt"
  "$VENV/bin/pip" install -U pip
  "$VENV/bin/pip" install -r "$REQ"
fi

if [[ ! -f "$ROOT/.env" && -f "$ROOT/.env.example" ]]; then
  cp "$ROOT/.env.example" "$ROOT/.env"
  echo "[biogenius:gateway] wrote .env from .env.example (set DEEPSEEK_API_KEY for PLAN and BIOGENIUS_GATEWAY_TOKEN for auth)"
fi

exec "$PY" -m uvicorn gateway:app \
  --app-dir "$ROOT/integrations/biogenius" \
  --host "$HOST" \
  --port "$PORT"
