#!/bin/bash
# 门 probe：天河 yhbatch 提交链路是否可用（与 GPU 无关）。
#
# 契约（ACCEPTANCE §3.5 判定五条第 1 款）：
#   无凭证/无通路时 stdout **精确等于** `E_YHBATCH_UNAVAILABLE:tianhe`，退出非 0。
#   有通路时输出 YHBATCH_REACHABLE 并退出 0。
#
# 本 probe 只回答「能不能提交」，**不**回答「跑没跑成功」。跑没跑成功由
# `deploy/biomni-gate/tianhe/smoke.sbatch` 的真实作业证明，
# 其 job id 由 scripts/parse-yhbatch-job-id.py 从 banner 解析，禁止手填。
#
# 用法：
#   bash deploy/biomni-gate/tianhe/probe-yhbatch.sh
#   TIANHE_SSH_HOST=csns-th TIANHE_ACCOUNT=hnyy_lc bash deploy/biomni-gate/tianhe/probe-yhbatch.sh

set -uo pipefail

CODE="E_YHBATCH_UNAVAILABLE:tianhe"
HOST="${TIANHE_SSH_HOST:-}"
ACCOUNT="${TIANHE_ACCOUNT:-hnyy_lc}"

emit_unavailable() {
  echo "$CODE"
  exit 3
}

if [ -z "$HOST" ]; then
  echo "probe: TIANHE_SSH_HOST 未设置，无法到达天河，按无通路处理" >&2
  emit_unavailable
fi

# 注意这里查的是 `yhbatch --version`（只读、不占队列），不是 `yhbatch <script>`。
# probe 不许产生作业副作用，否则幂等性就没了（判定五条第 4 款：门幂等可重跑）。
PROBE_OUT="$(timeout 60 ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" \
  "command -v yhbatch >/dev/null 2>&1 && command -v yhqueue >/dev/null 2>&1 && echo YHBATCH_BINARIES_OK && echo ACCOUNT=${ACCOUNT}" 2>/dev/null)"
PROBE_RC=$?

if [ "$PROBE_RC" -ne 0 ]; then
  echo "probe: ssh 失败（rc=$PROBE_RC）" >&2
  emit_unavailable
fi

# 计数比较，不用 `! grep -q`（见 probe-gpu.sh 的注释）。
if [ "$(printf '%s\n' "$PROBE_OUT" | grep -c '^YHBATCH_BINARIES_OK$' || true)" -eq 1 ]; then
  echo "YHBATCH_REACHABLE"
  exit 0
fi

echo "probe: yhbatch / yhqueue 不在 PATH 上" >&2
emit_unavailable
