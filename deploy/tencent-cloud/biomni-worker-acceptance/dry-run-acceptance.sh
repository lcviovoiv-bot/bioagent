#!/usr/bin/env bash
# Dry-run acceptance: rpc_server on loopback with BIOGENIUS_A1_ENABLED=0.
# Does not enable A1. No secrets committed; uses a disposable local token.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
WORKER="$ROOT/services/biomni-worker"
RPC="$WORKER/rpc_server.py"

if [[ ! -f "$RPC" ]]; then
  echo "rpc_server.py not found at $RPC" >&2
  exit 2
fi

if ! command -v python3 >/dev/null || ! command -v curl >/dev/null; then
  echo "python3 and curl are required" >&2
  exit 2
fi

TMP="$(mktemp -d "${TMPDIR:-/tmp}/biomni-a1-dryrun.XXXXXX")"
cleanup() {
  if [[ -n "${RPC_PID:-}" ]] && kill -0 "$RPC_PID" 2>/dev/null; then
    kill "$RPC_PID" 2>/dev/null || true
    wait "$RPC_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP"
}
trap cleanup EXIT

# Disposable local-only token (>=32 chars). Not a production secret.
TOKEN="dryrun-local-acceptance-token-do-not-reuse-0001"
HOST="127.0.0.1"
PORT="${BIOMNI_DRYRUN_PORT:-18765}"
BASE="http://${HOST}:${PORT}"
DB="$TMP/runs.sqlite3"
mkdir -p "$TMP/data"

export BIOMNI_RPC_TOKEN="$TOKEN"
export BIOMNI_RPC_HOST="$HOST"
export BIOMNI_RPC_PORT="$PORT"
export BIOMNI_RPC_DB="$DB"
export BIOGENIUS_A1_ENABLED=0
export BIOMNI_SOURCE_ROOT="${BIOMNI_SOURCE_ROOT:-$ROOT/upstream/biomni}"
export BIOMNI_DATA_PATH="$TMP/data"
# Leave sandbox policy empty so startup skips tool-sandbox preflight; A1 stays off.
unset BIOMNI_SANDBOX_POLICY || true

python3 "$RPC" >"$TMP/rpc.log" 2>&1 &
RPC_PID=$!

expect_http() {
  local label="$1" method="$2" path="$3" want_code="$4" want_error="${5:-}"
  shift 5 || true
  local body_file="$TMP/body.$label.json"
  local code
  code="$(curl -sS -o "$body_file" -w '%{http_code}' -X "$method" "$@" "${BASE}${path}" || true)"
  if [[ "$code" != "$want_code" ]]; then
    echo "FAIL $label: expected HTTP $want_code, got $code" >&2
    echo "body: $(cat "$body_file" 2>/dev/null || true)" >&2
    echo "rpc log:" >&2
    cat "$TMP/rpc.log" >&2 || true
    exit 1
  fi
  if [[ -n "$want_error" ]]; then
    if ! grep -q "\"error\":\"${want_error}\"" "$body_file"; then
      echo "FAIL $label: expected error=$want_error in body: $(cat "$body_file")" >&2
      exit 1
    fi
  fi
  echo "OK  $label -> $code${want_error:+ ($want_error)}"
}

# Wait for listener
for _ in $(seq 1 50); do
  if curl -sS -o /dev/null -w '%{http_code}' "${BASE}/healthz" 2>/dev/null | grep -q '^200$'; then
    break
  fi
  if ! kill -0 "$RPC_PID" 2>/dev/null; then
    echo "rpc_server exited early:" >&2
    cat "$TMP/rpc.log" >&2 || true
    exit 1
  fi
  sleep 0.1
done

EXECUTE_JSON='{"runId":"00000000-0000-4000-8000-000000000001","inputHash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","revision":1,"budget":{"maxCpuSeconds":1,"maxMemoryMb":64,"maxToolCalls":1},"plan":{"id":"dry-run","pipelineId":"dry-run","params":{}}}'
IDEMP='Idempotency-Key: 00000000-0000-4000-8000-000000000001:1'

expect_http healthz GET /healthz 200
expect_http no_auth POST /v1/approved-runs/execute 401 unauthorized \
  -H 'Content-Type: application/json' -H "$IDEMP" -d "$EXECUTE_JSON"
expect_http bad_token POST /v1/approved-runs/execute 401 unauthorized \
  -H 'Content-Type: application/json' -H "$IDEMP" -H 'Authorization: Bearer wrong-token' -d "$EXECUTE_JSON"
# Good token must fail closed with A1 off. Prefer a1_adapter_disabled (preprod);
# tip may return a1_online_grant_unavailable first (still A1 off).
body_file="$TMP/body.good_token.json"
code="$(curl -sS -o "$body_file" -w '%{http_code}' -X POST \
  -H 'Content-Type: application/json' -H "$IDEMP" -H "Authorization: Bearer ${TOKEN}" \
  -d "$EXECUTE_JSON" "${BASE}/v1/approved-runs/execute" || true)"
if [[ "$code" != "503" ]]; then
  echo "FAIL good_token: expected HTTP 503, got $code; body=$(cat "$body_file")" >&2
  cat "$TMP/rpc.log" >&2 || true
  exit 1
fi
if grep -q '"error":"a1_adapter_disabled"' "$body_file"; then
  echo "OK  good_token -> 503 (a1_adapter_disabled)"
elif grep -q '"error":"a1_online_grant_unavailable"' "$body_file"; then
  echo "OK  good_token -> 503 (a1_online_grant_unavailable; tip grant gate; A1 still off)"
else
  echo "FAIL good_token: expected a1_adapter_disabled or a1_online_grant_unavailable; body=$(cat "$body_file")" >&2
  exit 1
fi

echo
echo "Dry-run acceptance passed (A1 remains disabled)."
echo "Expected codes: healthz=200; no/bad auth=401 unauthorized; good token=503 a1_adapter_disabled (or tip a1_online_grant_unavailable)"