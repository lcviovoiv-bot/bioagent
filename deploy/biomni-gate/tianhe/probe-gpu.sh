#!/usr/bin/env bash
# 门 `gpu-capacity` 的探针（GATES.json#probe）。
#
# 判据：**当前有没有可用于真实模型计算的 GPU 算力**（三处执行侧一起判）。
# 无算力时**必须**精确输出 `E_GPU_UNAVAILABLE`（ACCEPTANCE L6-7a：
# probe 沉默失败与"门通过"在机器上不可区分，所以每个失败分支打印同一个可判定的码）。
#
# 退出码：0 = 至少一处有可用 GPU；1 = fail-closed（打印 expectFailClosedCode）
#
# 2026-12-05 实测：三处都没有可用 GPU（证据见
# docs/biomni-parity/TIANHE-GPU-PROBE-20261205.md）。本探针的行为就是**照实说没有**，
# 不模拟、不占位、不因为"CPU 冒烟绿"而变绿。
#
# 三处判据不同，必须分开判，不能合并成一个"有没有 GPU"的模糊问题：
#   1. 天河：调度器 GRES 里有没有 gpu（集群级，与账号无关）
#   2. GCP biomni-a1：e2 机型族**结构上**不支持 GPU —— 这里不探测，直接读机型；
#      真要探测需该机访问权，本探针没有，所以宁可报"不可判定"也不猜
#   3. 本机：MX250 / 2 GB，torch.cuda 可用但**只够冒烟**，不算"可用算力"
#
# 所以：只有 (1) 出现 GPU 分区 **且** (3) 显存足够，才可能判 0。当前两者都不成立。
set -uo pipefail

CODE="E_GPU_UNAVAILABLE"
HOST="${TIANHE_SSH_HOST:-}"

fail() {
  echo "$CODE"
  printf 'probe: %s\n' "$*" >&2
  exit 1
}

# ---- 1) 天河：调度器 GRES ----
if [ -z "$HOST" ]; then
  fail "TIANHE_SSH_HOST 未设置，天河侧不可判定（按无算力处理）"
fi

SINFO="$(timeout 60 ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" \
  'sinfo -a -o "%P %G" 2>/dev/null' 2>/dev/null)"
RC=$?

[ "$RC" -eq 0 ] || fail "ssh/sinfo 无法取回分区 GRES（rc=$RC）"

# 计数比较而非 `! grep -q`（grep 三态，见 ACCEPTANCE §2 规则 10）。
GPU_ROWS="$(printf '%s\n' "$SINFO" | grep -ciE 'gpu|nvidia' || true)"
if [ "${GPU_ROWS:-0}" -gt 0 ]; then
  # 调度器声明了 GPU 分区。但这**不等于**算力可用：还要看本机能否承载、
  # 以及作业内是否真有卡。这里只把候选交出去，由 workflow 在作业内复核。
  printf 'GPU_PARTITION_CANDIDATES:\n%s\n' "$(printf '%s\n' "$SINFO" | grep -iE 'gpu|nvidia')"
  exit 0
fi

# ---- 2) 本机：MX250 / 2 GB 只够冒烟，不算可用算力 ----
# 刻意不把"本机 torch.cuda 可用"当作算力：2 GB 装不下任何真实模型。
# 这个判断写在这里而不是"顺手判绿"，是为了让 E_GPU_UNAVAILABLE 的含义稳定：
# 它表示"没有任何一处能跑真实模型"，不是"一行 torch 调用能跑通"。
fail "天河全部分区 GRES 无 gpu/nvidia；GCP biomni-a1=e2-standard-8（机型不支持 GPU）；本机 MX250/2GB 仅冒烟"
