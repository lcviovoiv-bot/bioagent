#!/usr/bin/env bash
# 门 `assets-vol8-write` 的探针（GATES.json#probe）。
#
# 判据：`/vol8/home/<account>/biomni-assets/` 可写。
# 无凭证/无挂载时**必须**精确输出 `E_VOL8_NOT_WRITABLE`（ACCEPTANCE L6-7a）：
# probe 沉默失败（空输出）与"门通过"在机器上不可区分，所以每个失败分支都要打印可判定的码。
#
# 退出码：0 = 可写；1 = fail-closed（打印 expectFailClosedCode）
set -uo pipefail

CODE="E_VOL8_NOT_WRITABLE"
ACCOUNT="${TIANHE_ACCOUNT:-hnyy_lc}"
ROOT="${VOL8_ROOT:-/vol8/home/$ACCOUNT/biomni-assets}"

fail() {
  echo "$CODE"
  printf 'probe: %s\n' "$*" >&2
  exit 1
}

[ -d "/vol8" ] || fail "/vol8 未挂载（THFS 卷不可见）"
[ -n "$ACCOUNT" ] || fail "TIANHE_ACCOUNT 为空"
mkdir -p "$ROOT" 2>/dev/null || fail "$ROOT 无法创建（账号暂停/无配额）"

PROBE_FILE="$ROOT/.probe.$$"
if ! printf 'ok %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$PROBE_FILE" 2>/dev/null; then
  fail "$ROOT 不可写"
fi
if ! grep -q '^ok ' "$PROBE_FILE" 2>/dev/null; then
  rm -f "$PROBE_FILE" 2>/dev/null || true
  fail "$ROOT 写入后读回不一致"
fi
rm -f "$PROBE_FILE" 2>/dev/null || true

echo "E_VOL8_WRITABLE:$ROOT"
exit 0
