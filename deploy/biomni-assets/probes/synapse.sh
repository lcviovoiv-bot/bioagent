#!/usr/bin/env bash
# 门 `assets-synapse-credential` 的探针（GATES.json#probe）。
#
# 判据：SYNAPSE_AUTH_TOKEN 有效，且 syn4939648 能返回 200。
# 匿名访问一律 403（docs/biomni-assets/evidence/synapse-403.txt），
# 此时**必须**精确输出 `E_CREDENTIAL_MISSING:synapse`。
#
# 退出码：0 = token 有效；1 = fail-closed
set -uo pipefail

CODE="E_CREDENTIAL_MISSING:synapse"
ENTITY="${SYNAPSE_ENTITY_ID:-syn4939648}"

fail() {
  echo "$CODE"
  printf 'probe: %s\n' "$*" >&2
  printf 'unblock: export SYNAPSE_AUTH_TOKEN=<personal access token>（synapse.org → Account Settings → Personal Access Tokens）\n' >&2
  exit 1
}

[ -n "${SYNAPSE_AUTH_TOKEN:-}" ] || fail "SYNAPSE_AUTH_TOKEN 未设置"

# 不打印 token 本身，只打印状态码；错误信息里也不回显。
set +e
HTTP="$(curl -sS -o /tmp/probe-synapse.json -w '%{http_code}' --max-time 25 \
  -H "Authorization: Bearer ${SYNAPSE_AUTH_TOKEN}" \
  "https://repo-prod.prod.sagebase.org/repo/v1/entity/${ENTITY}" 2>/dev/null)"
RC=$?
set -e

if [ "$RC" -ne 0 ]; then
  fail "REST 不可达（rc=$RC）——token 未被证伪，但门仍保持红"
fi
if [ "$HTTP" = "200" ]; then
  echo "E_CREDENTIAL_OK:synapse"
  exit 0
fi
fail "REST 返回 HTTP $HTTP（401/403 = token 无效或过期）"
