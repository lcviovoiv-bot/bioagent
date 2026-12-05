#!/usr/bin/env bash
# 门 `gpu-nnunet-weights` 的探针（GATES.json#probe）。
#
# 判据：nnU-Net 任务检查点在 /vol8 上且 sha256 与 ASSETS.lock 相等。
# 缺任一条 → 作业不启动，输出 `E_ASSET_MISSING:nnunet`（DESIGN §10.3 的文案要求）。
#
# 退出码：0 = 齐备；1 = fail-closed
set -uo pipefail

CODE="E_ASSET_MISSING:nnunet"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
ACCOUNT="${TIANHE_ACCOUNT:-hnyy_lc}"
ROOT="${VOL8_ROOT:-/vol8/home/$ACCOUNT/biomni-assets}"

fail() {
  echo "$CODE"
  printf 'probe: %s\n' "$*" >&2
  printf 'fix:   bash %s/scripts/fetch-biomni-assets.py --only nnunet --dest %s\n' "$REPO_ROOT" "$ROOT" >&2
  exit 1
}

[ -d "/vol8" ] || fail "/vol8 未挂载"

# 用 lock 自己的校验器判（同一份真值源，避免探针另立一套判据）。
PY="${PYTHON:-python3}"
command -v "$PY" >/dev/null 2>&1 || PY=python
command -v "$PY" >/dev/null 2>&1 || fail "找不到 python，探针无法执行（按判据纪律算红）"

set +e
OUT="$("$PY" "$REPO_ROOT/scripts/verify-biomni-assets.py" --require volume --id nnunet \
  --root "$ROOT" --json-report /tmp/probe-nnunet.json 2>&1)"
RC=$?
set -e

if [ "$RC" -ne 0 ]; then
  echo "$CODE"
  printf '%s\n' "$OUT" >&2
  printf 'fix:   bash %s/scripts/fetch-biomni-assets.py --only nnunet --dest %s；' "$REPO_ROOT" "$ROOT" >&2
  printf '权重源 https://zenodo.org/api/records/4003545（需浏览器 UA 的出网主机）\n' >&2
  exit 1
fi

echo "E_ASSET_OK:nnunet"
exit 0
