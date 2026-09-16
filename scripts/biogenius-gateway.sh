#!/usr/bin/env bash
# Start the BioGenius Plan/Execute gateway (long-running uvicorn on :43128).
# Not deployable on Vercel serverless — run locally / on a VM / desktop demo.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

VENV="$ROOT/vendor/biogenius/.venv"
PY="$VENV/bin/python"
REQ="$ROOT/integrations/biogenius/requirements.txt"
HOST="${BIOGENIUS_GATEWAY_HOST:-0.0.0.0}"
PORT="${BIOGENIUS_GATEWAY_PORT:-43128}"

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
  echo "[biogenius:gateway] wrote .env from .env.example (set DEEPSEEK_API_KEY for PLAN)"
fi

exec "$PY" -m uvicorn gateway:app \
  --app-dir "$ROOT/integrations/biogenius" \
  --host "$HOST" \
  --port "$PORT"
