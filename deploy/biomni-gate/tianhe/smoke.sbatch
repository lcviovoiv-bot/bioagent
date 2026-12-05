#!/bin/bash
#SBATCH -J biomni_smoke
#SBATCH -p ft_test
#SBATCH -N 1
#SBATCH --ntasks=1
#SBATCH -t 00:05:00
#SBATCH -o /vol8/home/hnyy_lc/biomni_gate/out/smoke-%j.out
#SBATCH -e /vol8/home/hnyy_lc/biomni_gate/out/smoke-%j.err
#
# 天河 yhbatch 冒烟作业 —— 只证明「提交 → 运行 → 取回产物」这条链路通，
# 不证明任何 GPU 能力。GPU 能力由 NO_GPU / NO_PCI_GPU 这两个显式哨兵值对外宣告。
#
# 设计约束（照抄 ACCEPTANCE §3.5 + §2 规则 7 的两条红线）：
#   1. 负向能力不许用空值表达。`nvidia-smi` 失败时**必须**打印字面量 `NO_GPU`，
#      不许 `2>/dev/null` 静默、也不许写成空行。空行的含义与「这行没跑」不可区分。
#   2. 判据失效 ≠ 判据不通过。`nvidia-smi` 不存在（命令缺失）与「存在但报错」是两件事，
#      这里用 `command -v` 先判存在性，再执行，两条路径各有自己的哨兵值。
#
# 分区固定 ft_test：`src/lib/hpc/his.ts#ALLOWED_YH_QUEUES` 与
# `src/lib/pipelines/real/gpu-weight-ids.ts#NOT_GPU_PARTITIONS` 都把它登记为 CPU 分区。
# 本作业**刻意**不请求 GPU，所以落在 CPU 分区是正确行为，不是降级。

set -uo pipefail

echo "JOB_ID=${SLURM_JOB_ID:-UNKNOWN}"
echo "NODELIST=${SLURM_JOB_NODELIST:-UNKNOWN}"
echo "PARTITION=${SLURM_JOB_PARTITION:-UNKNOWN}"
echo "SUBMIT_DIR=$(pwd)"

echo "=== hostname ==="
hostname

echo "=== nvidia-smi ==="
# 三态显式区分：命令缺失 / 命令存在但退出非 0 / 命令成功。
# `nvidia-smi || echo NO_GPU` 是团队约定的字面形态；外面再包一层 command -v，
# 因为「命令不存在」和「命令存在但报错」是两件事，不能合并成同一个哨兵值。
# 本机（天河计算节点）两条路径都落到 NO_GPU —— 这是**证据**，不是失败。
if command -v nvidia-smi >/dev/null 2>&1; then
  nvidia-smi || echo NO_GPU
else
  echo NO_GPU
fi

echo "=== lspci GPU ==="
# lspci 的 grep 也有三态：0 匹配 / 1 无匹配 / 2 错误。用计数比较而不是 `! grep -q`，
# 否则 lspci 缺失时会因为 `!` 把「判据失效」当成「通过」。
if ! command -v lspci >/dev/null 2>&1; then
  echo "NO_LSPCI"
else
  gpu_pci_count=$(lspci 2>/dev/null | grep -ciE "vga|nvidia|display|3d" || true)
  if [ "${gpu_pci_count:-0}" -eq 0 ]; then
    echo "NO_PCI_GPU"
  else
    echo "PCI_GPU_COUNT=${gpu_pci_count}"
    lspci 2>/dev/null | grep -iE "vga|nvidia|display|3d" || true
  fi
fi

echo "=== python ==="
python3 -V 2>&1 || echo "NO_PYTHON3"

echo "=== arch ==="
uname -m

echo "SMOKE_DONE"
