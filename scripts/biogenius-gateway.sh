#!/usr/bin/env bash
# Start the BioGenius Plan/Execute gateway (long-running uvicorn on :43128).
# Not deployable on Vercel serverless — run locally / on a VM / desktop demo.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VENV="$ROOT/vendor/biogenius/.venv"
# Cross-platform venv layout: POSIX uses bin/, Windows uses Scripts/.
if [[ -x "$VENV/Scripts/python.exe" ]]; then
  PY="$VENV/Scripts/python.exe"
  VENV_BIN="$VENV/Scripts"
else
  PY="$VENV/bin/python"
  VENV_BIN="$VENV/bin"
fi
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
  # `python3` is not present on every platform (notably Windows); fall back to `python`.
  VENV_PY="python3"
  command -v python3 >/dev/null 2>&1 || VENV_PY="python"
  # Create without pip first: in restricted/sandboxed environments the default
  # ensurepip bootstrap can fail silently and leave an EMPTY venv directory.
  # We add pip explicitly below, which reports real errors.
  if ! "$VENV_PY" -m venv --without-pip "$VENV"; then
    echo "[biogenius:gateway] $VENV_PY -m venv failed. On Debian/Ubuntu: sudo apt install python3-venv" >&2
    exit 1
  fi
  # Re-resolve the interpreter path for the freshly created venv.
  if [[ -x "$VENV/Scripts/python.exe" ]]; then
    PY="$VENV/Scripts/python.exe"
    VENV_BIN="$VENV/Scripts"
  else
    PY="$VENV/bin/python"
    VENV_BIN="$VENV/bin"
  fi
fi

if ! "$PY" -m pip --version >/dev/null 2>&1; then
  echo "[biogenius:gateway] bootstrapping pip into the venv"
  "$PY" -m ensurepip --upgrade
fi

# fastapi/uvicorn alone is not enough: a half-installed venv can import those
# while missing langchain (and the agent stack BioGenius.py loads at startup),
# then crash-loop with ModuleNotFoundError before the gateway binds.
if ! "$PY" -c "import uvicorn, fastapi, langchain, langchain_openai, langchain_community, langgraph" 2>/dev/null; then
  echo "[biogenius:gateway] installing integrations/biogenius/requirements.txt"
  "$PY" -m pip install -U pip
  "$PY" -m pip install -r "$REQ"
fi

if [[ ! -f "$ROOT/.env" && -f "$ROOT/.env.example" ]]; then
  cp "$ROOT/.env.example" "$ROOT/.env"
  echo "[biogenius:gateway] wrote .env from .env.example (set DEEPSEEK_API_KEY for PLAN and BIOGENIUS_GATEWAY_TOKEN for auth)"
fi

# Run from the app dir itself: passing `--app-dir` while cwd is the repo root
# makes uvicorn fail with 'Could not import module "gateway"' on Windows.
cd "$ROOT/integrations/biogenius"

exec "$PY" -m uvicorn gateway:app \
  --host "$HOST" \
  --port "$PORT"
