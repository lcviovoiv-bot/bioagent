#!/usr/bin/env bash
# 门 `tianhe-yhbatch-chain` 的探针（GATES.json#probe）。
#
# 判据：**能不能把作业提交到天河**（与 GPU 无关，与"作业跑没跑成功"也无关）。
# 无凭证/无通路/无提交权限时**必须**精确输出 `E_YHBATCH_SUBMIT_FAILED`
# （ACCEPTANCE L6-7a：probe 沉默失败与"门通过"在机器上不可区分，
#  所以每个失败分支都打印同一个可判定的码，且只打印这一行到 stdout）。
#
# 退出码：0 = 可提交；1 = fail-closed（打印 expectFailClosedCode）
#
# 注意：本探针**不产生作业**。只做只读探测（yhbatch/yhqueue 是否在 PATH），
# 因为门必须幂等可重跑（判定五条第 4 款）。「作业真的能跑完」由
# deploy/biomni-gate/tianhe/smoke.sbatch 的真实提交证明，其 job id 由
# scripts/parse-yhbatch-job-id.py 解析，禁止手填。
set -uo pipefail

CODE="E_YHBATCH_SUBMIT_FAILED"
HOST="${TIANHE_SSH_HOST:-}"
ACCOUNT="${TIANHE_ACCOUNT:-hnyy_lc}"

fail() {
  echo "$CODE"
  printf 'probe: %s\n' "$*" >&2
  exit 1
}

[ -n "$HOST" ] || fail "TIANHE_SSH_HOST 未设置，无法到达天河"
[ -n "$ACCOUNT" ] || fail "TIANHE_ACCOUNT 为空"

# 只读探测，全部套 timeout：登录节点偶发无输出，"卡住"不能当"通过"。
OUT="$(timeout 60 ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" \
  'command -v yhbatch >/dev/null 2>&1 && command -v yhqueue >/dev/null 2>&1 && echo YHBATCH_BINARIES_OK' \
  2>/dev/null)"
RC=$?

[ "$RC" -eq 0 ] || fail "ssh 失败（rc=$RC）或超时"

# 计数比较而非 `! grep -q`：grep 有 0/1/2 三态，
# `! grep -q` 在"命令出错"时会返回 0 → 判据失效被当成通过（ACCEPTANCE §2 规则 10）。
[ "$(printf '%s\n' "$OUT" | grep -c '^YHBATCH_BINARIES_OK$' || true)" -eq 1 ] \
  || fail "yhbatch / yhqueue 不在 PATH 上"

echo "E_YHBATCH_SUBMITTABLE:$HOST:$ACCOUNT"
