#!/usr/bin/env bash
# 门 `assets-cellranger-credential` 的探针（GATES.json#probe）。
#
# 判据：10x 账号 + 已接受 EULA，能取回 cellranger 发行包。
# 无凭证时 10x CDN 一律 403（docs/biomni-assets/evidence/cellranger-403.txt），
# 此时**必须**精确输出 `E_CREDENTIAL_MISSING:cell_ranger`。
#
# 凭证从两处取（任一即可，不落盘明文）：
#   TENX_ACCOUNT_ID + TENX_ACCOUNT_PASSWORD   —— 10x 下载页登录
#   CELLRANGER_TARBALL_URL                    —— 已授权的直链（若组织内已有镜像）
#
# 退出码：0 = 有凭证且能取回；1 = fail-closed
set -uo pipefail

CODE="E_CREDENTIAL_MISSING:cell_ranger"

fail() {
  echo "$CODE"
  printf 'probe: %s\n' "$*" >&2
  printf 'unblock: 在 https://www.10xgenomics.com/support/software/cell-ranger/downloads 登录并接受 EULA；' >&2
  printf '然后导出 CELLRANGER_TARBALL_URL 或 TENX_ACCOUNT_ID/TENX_ACCOUNT_PASSWORD 复跑本探针\n' >&2
  exit 1
}

if [ -n "${CELLRANGER_TARBALL_URL:-}" ]; then
  UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  set +e
  HEAD="$(curl -sSL -A "$UA" -o /dev/null -w '%{http_code}' -I --max-time 25 "$CELLRANGER_TARBALL_URL" 2>/dev/null)"
  RC=$?
  set -e
  if [ "$RC" -eq 0 ] && [ "$HEAD" = "200" ]; then
    echo "E_CREDENTIAL_OK:cell_ranger"
    exit 0
  fi
  fail "授权直链返回 HTTP ${HEAD:-none}（rc=$RC）"
fi

[ -n "${TENX_ACCOUNT_ID:-}" ] && [ -n "${TENX_ACCOUNT_PASSWORD:-}" ] \
  || fail "未设置 TENX_ACCOUNT_ID/TENX_ACCOUNT_PASSWORD，也没有 CELLRANGER_TARBALL_URL"

# 有账号密码不等于有下载权（还要点过 EULA）。这里只做登录页可达性探测，
# 把「凭证存在」与「能取包」分开报告，避免用 200 冒充"已拿到 tar.gz"。
UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
set +e
CODE_HTTP="$(curl -sSL -A "$UA" -o /dev/null -w '%{http_code}' --max-time 25 \
  'https://www.10xgenomics.com/support/software/cell-ranger/downloads' 2>/dev/null)"
RC=$?
set -e
[ "$RC" -eq 0 ] || fail "登录页不可达（rc=$RC）；凭证注入后仍需一次实跑"

echo "E_CREDENTIAL_PRESENT_UNVERIFIED:cell_ranger (login page HTTP $CODE_HTTP)"
printf 'probe: 凭证已注入但未取回 tar.gz；请跑 fetch-biomni-assets.py --only cell_ranger 完成首绿\n' >&2
exit 1
