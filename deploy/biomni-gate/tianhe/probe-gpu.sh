#!/bin/bash
# 门 probe：天河是否有可用 GPU 分区。
#
# 契约（ACCEPTANCE §3.5 判定五条第 1 款）：
#   无算力时，本脚本的 stdout **精确等于** `E_GPU_UNAVAILABLE:tianhe`，且退出非 0。
#   有算力时，输出 GPU_PRESENT 并退出 0。
#
# 为什么用「精确等于」而不是「包含」：`grep -q E_GPU_UNAVAILABLE` 这种子串判定
# 会让 "E_GPU_UNAVAILABLE:tianhe (stale probe)" 也通过。门要能区分
# 「查过了、确认没有」与「查的时候出了别的事」，所以只认单一精确行。
#
# 2026-12-05 实测结论：本集群无 GPU（证据见 docs/biomni-parity/TIANHE-GPU-PROBE-20261205.md）。
# 本 probe 现在的行为就是**照实说不存在**，不模拟、不占位。
#
# 用法：
#   bash deploy/biomni-gate/tianhe/probe-gpu.sh
#   # 想连真机则设 TIANHE_SSH_HOST / TIANHE_ACCOUNT，并保证有 key
#   TIANHE_SSH_HOST=csns-th bash deploy/biomni-gate/tianhe/probe-gpu.sh

set -uo pipefail

CODE="E_GPU_UNAVAILABLE:tianhe"
HOST="${TIANHE_SSH_HOST:-}"

emit_unavailable() {
  # 单行、精确、无前后缀。任何附加文字都走 stderr，避免污染判据。
  echo "$CODE"
  exit 3
}

# 无主机配置：门在没有天河通路时不可能有 GPU，fail closed。
if [ -z "$HOST" ]; then
  echo "probe: TIANHE_SSH_HOST 未设置，无法到达天河，按无算力处理" >&2
  emit_unavailable
fi

# 只读探测，全部套 timeout：登录节点偶发无输出，不能把「卡住」当「通过」。
SINFO_OUT="$(timeout 60 ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" \
  'sinfo -a -o "%P %G" 2>/dev/null' 2>/dev/null)"
SINFO_RC=$?

if [ "$SINFO_RC" -ne 0 ] || [ -z "$SINFO_OUT" ]; then
  echo "probe: ssh/sinfo 无法取回分区 GRES（rc=$SINFO_RC），按无算力处理" >&2
  emit_unavailable
fi

# 计数比较而非 `! grep -q`：grep 有 0/1/2 三态，
# `! grep -q` 在「命令出错」时会返回 0 → 判据失效被当成通过（ACCEPTANCE §2 规则 10）。
GPU_ROWS="$(printf '%s\n' "$SINFO_OUT" | grep -ciE 'gpu|nvidia' || true)"
if [ "${GPU_ROWS:-0}" -gt 0 ]; then
  # 有声明了 GPU 的分区。但仍不能直接判通过——分区声明不等于卡真的在。
  # 由 workflow 在作业内用 nvidia-smi 复核，这里只把候选分区交给调用方。
  echo "GPU_PARTITION_CANDIDATES:"
  printf '%s\n' "$SINFO_OUT" | grep -iE 'gpu|nvidia'
  exit 0
fi

echo "probe: sinfo 全部分区 GRES 中无 gpu/nvidia 字样" >&2
emit_unavailable
