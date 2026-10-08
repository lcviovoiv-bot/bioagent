#!/usr/bin/env bash
# ============================================================
# Enable Tianhe dispatch on the Tencent control plane.
#
# What this does (dual-write + restart):
#   - HPC_ADAPTER=hpc-agent          # cluster default → pull agent
#   - BIOGENIUS_AGENT_PIPELINES=...  # agent-supported SKUs (claim allowlist)
#   - keeps BIOGENIUS_PUBLIC_URL / AGENT_ID / tokens already present
#
# Routing after restart (with approve-adapter fallback in tree):
#   - allowlisted pipelines → hpc-agent (Tianhe outbound agent claims)
#   - other cluster SKUs    → tianhe-yh (SSH / SOCKS → ln2)
#   - requiresTianhe:local  → local
#   - biogenius-v1 / chains  → Python gateway :43128
#
# On b098f33 *without* the fallback patch, prefer leaving HPC_ADAPTER=tianhe-yh
# and only setting BIOGENIUS_AGENT_PIPELINES — allowlisted jobs still go to the
# pull agent; the rest stay on SSH. Pass KEEP_TIANHE_YH=1 for that mode.
#
# Usage (on 1.117.65.211):
#   # Safe on current main (b098f33): keep SSH default, open pull for allowlist
#   sudo bash .../enable-hpc-agent-dispatch.sh
#   # After deploying the approve-adapter fallback: primary = pull agent
#   sudo USE_HPC_AGENT=1 bash .../enable-hpc-agent-dispatch.sh
# ============================================================
set -euo pipefail

APP_ROOT="${APP_ROOT:-/opt/biogenius}"
APP_DIR="${APP_DIR:-$APP_ROOT/app}"
SYSTEM_ENV="${SYSTEM_ENV:-$APP_ROOT/biogenius.env}"
APP_ENV="${APP_ENV:-$APP_DIR/.env}"
PIPELINES="${BIOGENIUS_AGENT_PIPELINES:-bulk-rnaseq-fastq-v1}"
# Default tianhe-yh: allowlisted → hpc-agent, other cluster → SSH (works without
# the approve-adapter fallback). USE_HPC_AGENT=1 pins HPC_ADAPTER=hpc-agent.
ADAPTER="${HPC_ADAPTER:-tianhe-yh}"
if [[ "${USE_HPC_AGENT:-0}" == "1" ]]; then
  ADAPTER="hpc-agent"
fi
if [[ "${KEEP_TIANHE_YH:-0}" == "1" ]]; then
  ADAPTER="tianhe-yh"
fi

die() { printf '\033[31m[error]\033[0m %s\n' "$*" >&2; exit 1; }
log() { printf '\033[36m[hpc-agent]\033[0m %s\n' "$*"; }

[[ "$(id -u)" -eq 0 ]] || die "run as root (sudo)"
[[ -f "$SYSTEM_ENV" ]] || die "missing $SYSTEM_ENV"
[[ -f "$APP_ENV" ]] || die "missing $APP_ENV"

upsert() {
  local file="$1" key="$2" value="$3"
  local tmp
  tmp="$(mktemp)"
  if grep -qE "^[[:space:]]*(export[[:space:]]+)?${key}=" "$file"; then
    # Preserve quoting style loosely: always rewrite as KEY="value"
    sed -E "s|^[[:space:]]*(export[[:space:]]+)?${key}=.*|${key}=\"${value}\"|" "$file" >"$tmp"
  else
    printf '%s\n' "${key}=\"${value}\"" | cat "$file" - >"$tmp"
  fi
  install -o biogenius -g biogenius -m 600 "$tmp" "$file"
  rm -f "$tmp"
}

require_set() {
  local file="$1" key="$2"
  local line raw
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?${key}=" "$file" | tail -n1 || true)"
  [[ -n "$line" ]] || die "$file missing $key (set the token/id before enabling dispatch)"
  raw="${line#*=}"
  raw="${raw%\"}"
  raw="${raw#\"}"
  raw="$(printf '%s' "$raw" | tr -d '[:space:]')"
  [[ -n "$raw" ]] || die "$file has empty $key"
}

log "preflight: agent credentials must already be present"
require_set "$APP_ENV" "BIOGENIUS_AGENT_TOKEN"
require_set "$APP_ENV" "BIOGENIUS_AGENT_ID"

# PUBLIC_URL must be agent-reachable HTTPS in production.
if grep -qE '^[[:space:]]*BIOGENIUS_PUBLIC_URL=.*127\.0\.0\.1' "$APP_ENV" \
  || grep -qE '^[[:space:]]*BIOGENIUS_PUBLIC_URL=.*localhost' "$APP_ENV"; then
  die "BIOGENIUS_PUBLIC_URL must be a public HTTPS URL (not 127.0.0.1) for the Tianhe agent"
fi

log "dual-write adapter=$ADAPTER pipelines=$PIPELINES"
for f in "$SYSTEM_ENV" "$APP_ENV"; do
  upsert "$f" "HPC_ADAPTER" "$ADAPTER"
  upsert "$f" "BIOGENIUS_AGENT_PIPELINES" "$PIPELINES"
  # Keep claim/default queue aligned with Tianhe approved partitions.
  if ! grep -qE '^[[:space:]]*BIOGENIUS_HPC_DEFAULT_QUEUE=' "$f"; then
    upsert "$f" "BIOGENIUS_HPC_DEFAULT_QUEUE" "ft_test"
  fi
  if ! grep -qE '^[[:space:]]*BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES=' "$f"; then
    upsert "$f" "BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES" "8388608"
  fi
  # Copy agent id/token into systemd env so the Next process sees them without
  # relying solely on Next dotenv (and so /proc/.../environ matches reality).
  if [[ "$f" == "$SYSTEM_ENV" ]]; then
    id_line="$(grep -E '^[[:space:]]*BIOGENIUS_AGENT_ID=' "$APP_ENV" | tail -n1 || true)"
    tok_line="$(grep -E '^[[:space:]]*BIOGENIUS_AGENT_TOKEN=' "$APP_ENV" | tail -n1 || true)"
    pub_line="$(grep -E '^[[:space:]]*BIOGENIUS_PUBLIC_URL=' "$APP_ENV" | tail -n1 || true)"
    [[ -n "$id_line" ]] && upsert "$f" "BIOGENIUS_AGENT_ID" "$(printf '%s' "${id_line#*=}" | tr -d '"')"
    [[ -n "$tok_line" ]] && upsert "$f" "BIOGENIUS_AGENT_TOKEN" "$(printf '%s' "${tok_line#*=}" | tr -d '"')"
    [[ -n "$pub_line" ]] && upsert "$f" "BIOGENIUS_PUBLIC_URL" "$(printf '%s' "${pub_line#*=}" | tr -d '"')"
  fi
done

log "restart biogenius (Next picks up EnvironmentFile + .env)"
systemctl restart biogenius
sleep 2
systemctl is-active biogenius >/dev/null || die "biogenius failed to start — check journalctl -u biogenius"

log "runtime check (redacted)"
sudo -u biogenius bash -lc "cd '$APP_DIR' && node -e '
const { loadEnvConfig } = require(\"@next/env\");
loadEnvConfig(process.cwd());
for (const k of [\"HPC_ADAPTER\",\"BIOGENIUS_AGENT_PIPELINES\",\"BIOGENIUS_AGENT_ID\",\"BIOGENIUS_PUBLIC_URL\"]) {
  console.log(k + \"=\" + (process.env[k] || \"MISSING\"));
}
console.log(\"BIOGENIUS_AGENT_TOKEN=\" + (process.env.BIOGENIUS_AGENT_TOKEN && process.env.BIOGENIUS_AGENT_TOKEN.trim() ? \"SET\" : \"EMPTY\"));
'"

log "claim channel probe (expect 401 without Bearer, not 503)"
code="$(curl -sS -o /tmp/bg-claim.json -w '%{http_code}' -X POST \
  -H 'Content-Type: application/json' -d '{}' \
  http://127.0.0.1:3000/api/agents/claim || true)"
echo "POST /api/agents/claim → HTTP $code $(head -c 120 /tmp/bg-claim.json 2>/dev/null || true)"
[[ "$code" == "401" ]] || die "expected 401 from claim (token configured); got $code"

cat <<EOF

Done.
  adapter=$ADAPTER
  pipelines=$PIPELINES
  Tianhe outbound agent must use the same BIOGENIUS_AGENT_ID/TOKEN and
  BIOGENIUS_CLOUD_URL=https://biogenius.online

Verify a fresh approve of bulk-rnaseq-fastq-v1 creates job.adapter=hpc-agent
(queued until the agent claims). Other cluster SKUs use tianhe-yh when the
approve-adapter fallback is deployed, or when KEEP_TIANHE_YH=1.
EOF
