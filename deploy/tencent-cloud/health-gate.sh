#!/usr/bin/env bash
# Wait until a URL returns HTTP 200. Fail the caller if it does not.
#
#   health-gate.sh URL [FALLBACK_URL]
#
# FALLBACK_URL is used only when URL returns 404. That keeps a deploy working
# on a build that does not have /health yet (older trees expose /api/health).
# Connection refused, timeouts, and any status other than 200/404 fail closed.
set -euo pipefail

URL="${1:-}"
FALLBACK="${2:-}"
TRIES="${HEALTH_TRIES:-30}"
[[ -n "${URL}" ]] || { echo "[health] usage: health-gate.sh URL [FALLBACK_URL]" >&2; exit 2; }

probe() {
  local target="$1"
  curl -s -o /dev/null -w '%{http_code}' --max-time 5 "${target}" 2>/dev/null || true
}

code=""
for _ in $(seq 1 "${TRIES}"); do
  code="$(probe "${URL}")"
  if [[ "${code}" == "200" ]]; then
    echo "[health] ${URL} 200"
    exit 0
  fi
  sleep 2
done

if [[ "${code}" == "404" && -n "${FALLBACK}" ]]; then
  echo "[health] ${URL} is 404. Probing ${FALLBACK} until /health is in this build." >&2
  for _ in $(seq 1 "${TRIES}"); do
    code="$(probe "${FALLBACK}")"
    if [[ "${code}" == "200" ]]; then
      echo "[health] ${FALLBACK} 200 (fallback)"
      exit 0
    fi
    sleep 2
  done
fi

echo "[health] ${URL} did not return 200 (last status ${code:-none})" >&2
exit 1
