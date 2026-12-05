# 三处算力实测结论（2026-12-05）

**用途**：为 `biomni-gpu-gate.yml` 与 `deploy/biomni-assets/GATES.json#tianhe-gpu-first-run` 提供
「我们手上到底有几分 GPU 算力」的一手证据。

> **结论先写**：`gpuCapacity = none`。
> 三处执行侧**都没有可用于真实模型计算的 GPU**：
> 天河无 GPU 分区；GCP `biomni-a1` 是 `e2-standard-8`（该机型族**不支持挂 GPU**）；
> 本机只有 `MX250 / 2 GB`，**只够接口冒烟，不能做模型计算**。
> 因此 GPU 门的状态是 **`blocked-by-capacity`**，不是「待首绿」——
> 它缺的不是凭证也不是代码，是**机器**。

## 0. 三处一览

| 执行侧 | 机型 / 设备 | GPU | 可否跑 GPU 模型 | 证据来源 |
|---|---|---|---|---|
| 天河 `csns-th`（Slurm `ynhpc`） | 纯 CPU，aarch64 / 飞腾 FT3000，10 个分区 / 11264 节点槽位 | **无**（无 GPU 分区、无 GPU 硬件） | 否 | 本文 §1（本轮实测 + QA 独立复核） |
| GCP `biomni-a1`（gcp-build runner） | `machineTypes/e2-standard-8` | **无**（`nvidia-smi` 不存在、`lspci` 无 NVIDIA/3D、`/dev/nvidia*` 不存在） | 否（e2 系列本身不支持挂 GPU） | 本文 §2（主理人实测，命令与输出照录） |
| 本机（开发机） | `NVIDIA GeForce MX250`，2048 MiB，driver 528.79（另有 Intel UHD） | **有，2 GB** | **否，仅接口冒烟** | 本文 §3（本轮实测） |

**判据口径**：`gpu=false` 的判定必须来自「查过了、确认没有」，不能来自「没查」。
每处都给了**正向否定哨兵**（`NO_GPU` / `NO_PCI_GPU` / `nvidia-smi 不存在`），
不许用空值或 `null` 表达负向能力（ACCEPTANCE §2 规则 7）。

---

## 1. 天河 `csns-th`：无 GPU 分区、无 GPU 硬件

登录节点 `ln3`，Slurm 控制器 `mn0`（单集群；`mn1` 为 DOWN 的 backup）。

**证据 A｜调度器级配置（与账号无关）**

```
$ scontrol show config | grep -i gres
GresTypes               = (null)
```

`GresTypes` 为空 = 该 Slurm **从未登记任何泛型资源类型**。任何分区因此都不可能持有
`gres/gpu`——这一条单独就足以排除「有 GPU 但没权限」。

**证据 B｜分区清单（含隐藏分区）**

默认 `sinfo` 只露 2 个分区，`sinfo -a` 才是全部：

```
$ sinfo -s
PARTITION AVAIL  TIMELIMIT   NODES(A/I/O/T)  NODELIST
ft_test      up   infinite       14/44/6/64 cn[6144-6207]
mt_test      up   infinite    32/203/21/256 cn[0-255]

$ sinfo -a -h -o "%P" | tr -d "*" | sort -u
all
ft3k
ft_module
ft_standby
ft_test
ft_work
mt_module
mt_standby
mt_test
mt_work

$ sinfo -a -h -o "%D" | awk '{s+=$1} END {print "sum_all_partition_nodes="s}'
sum_all_partition_nodes=11264
```

**全部 10 个分区**的 GRES 列均为 `(null)`，且无任何 `gpu|nvidia` 字样：

```
$ sinfo -a -o "%P|%a|%G|%D|%t"
all up (null) 6496 idle
all up (null) 3216 alloc
ft3k up (null) 693 idle
ft_module up (null) 223 idle
ft_standby up (null) 120 idle
ft_test up (null) 44 idle
ft_work up (null) 306 idle
mt_module up (null) 4281 idle
mt_standby up (null) 414 idle
mt_test up (null) 203 idle
mt_work up (null) …（同为 (null)，行略）

$ sinfo -a -o "%P %G" | grep -i -E "gpu|nvidia"; echo "GPU_IN_A=$?"
GPU_IN_A=1                      # grep 未匹配 ⇒ 全集群无分区声明 GPU
```

**证据 C｜节点级 GRES：0/320**

```
$ scontrol show node | grep -i "gres=" | grep -vc "(null)"
0

$ scontrol show node cn6152
NodeName=cn6152 Arch=aarch64 CoresPerSocket=8
   Gres=(null)
   CfgTRES=cpu=64,mem=126000M,billing=64
   Partitions=ft_test
```

**证据 D｜作业内物理探测（决定性）**

作业 `7373194` 跑在真实计算节点 `cn6186` 上，直接看 PCI 总线：

```
$ yhbatch smoke.sbatch
Submitted batch job 7373194

$ sacct -j 7373194 --format=JobID,JobName,Partition,State,ExitCode,Elapsed,NodeList
7373194      biomni_sm+    ft_test  COMPLETED      0:0   00:00:00          cn6186

$ cat /vol8/home/hnyy_lc/biomni_gate/out/smoke-7373194.out
JOB_ID=7373194
NODELIST=cn6186
PARTITION=ft_test
SUBMIT_DIR=/vol8/home/hnyy_lc/biomni_gate
=== hostname ===
cn6186
=== nvidia-smi ===
NO_GPU
=== lspci GPU ===
NO_PCI_GPU
=== python ===
Python 3.7.3
=== arch ===
aarch64
SMOKE_DONE
```

`NO_GPU` / `NO_PCI_GPU` 是**证据不是失败**：链路的成功由 `SMOKE_DONE` + `COMPLETED`
+ `ExitCode 0:0` 判，GPU 能力由这两个哨兵判，两件事分开判、分开引用。

**证据 E｜其它可能藏 GPU 的角落（逐一排除）**

| 检查项 | 命令 | 结果 |
|---|---|---|
| 环境模块系统（CUDA 通常由此提供） | `type module` | `bash: type: module: not found` |
| 登录环境是否 load CUDA | `grep -iE "module\|cuda" ~/.bashrc` | 无输出 |
| 站点软件目录 | `ls /vol8/appsoftware \| grep -iE "cuda\|gpu\|nvidia"` | 无输出 |
| 是否存在 `gpu` 分区 | `srun -p gpu -N1 true` | `Invalid partition name specified` |
| 是否存在多集群 | `scontrol ping` | 只有 `mn0`(UP) / `mn1`(DOWN)，单集群 |

**账号与存储**（说明「不是权限、也不是容量问题」）：

```
$ id
uid=2046(hnyy_lc) groups=2051(hnyy_lc),1878(trial_mt),1879(trial_ft)

$ lfs quota -h -u hnyy_lc /vol8
          /vol8  349.9G    900G   1000G       - 1399657       0       0       -
```

属组 `trial_ft`/`trial_mt`，**已实测能提交并完成作业**（§1-D），可用存储 ≈550G。

### 1.1 首绿证据与提交字节同源

`7373194` 跑的 `smoke.sbatch` sha256 = `7bf738fff4f6…`，与本次 commit 的 **blob sha256**
完全一致（`git cat-file -p :deploy/biomni-gate/tianhe/smoke.sbatch | sha256sum`）：

```
7bf738fff4f6ecd2b3a041c8c822619f29e19d592f7d17037506f70ad98bc86c  smoke.sbatch
```

远端落地后复算相同 → 远端执行的字节 == 仓内 commit 的字节。stdout 230 字节，stderr **0 字节**。

（历次探测还跑过 `7373151`（探测期临时脚本）与 `7373154`（上一版提交字节）。
三条 id 都保留——只留「最好看的那条」等于丢证据。）

---

## 2. GCP `biomni-a1`：`e2-standard-8`，无 GPU

> 本节证据由**主理人**在 `biomni-a1` 上实测，命令与输出照录。
> 我没有该机的访问权（本机无 `gcloud`），因此**不冒称是我跑的**。

| 检查项 | 命令 | 结果 |
|---|---|---|
| 机型 | — | `machineTypes/e2-standard-8` |
| nvidia-smi 是否存在 | `command -v nvidia-smi` | 不存在 |
| PCI 上有没有 NVIDIA/3D 设备 | `lspci \| grep -iE "nvidia\|3d\|vga"` | 无任何 NVIDIA / 3D 设备 |
| 设备节点 | `ls /dev/nvidia*` | 不存在 |

**结论**：`gpu=false`。且这不是「临时没装驱动」——**E2 机型族本身不支持挂 GPU**，
换驱动、换镜像都不会改变；要 GPU 必须换机型族（`n1` / `g2` / `a2` 等）并申请配额。

---

## 3. 本机：`MX250 / 2 GB`，仅够接口冒烟

```
$ nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv
name, memory.total [MiB], driver_version
NVIDIA GeForce MX250, 2048 MiB, 528.79
```

- 显存 **2048 MiB**（另有 Intel UHD 核显，不参与 CUDA）。
- 主理人实测 `torch.cuda.is_available() = True`（在有 torch 的解释器里）。
- **量级判断**：2 GB 连一个 7B 参数模型都放不下（fp16 约 14 GB），
  连 `nnU-Net` / `scGPT` / `ESM2-650M`（约 1.3 GB 权重 + 激活）这类「最小」的真实模型
  都不稳。**只够接口冒烟**：确认 `torch.cuda` 可用 + 一个 2 GB 内的小 kernel。

冒烟脚本见 `scripts/gpu-smoke-local.py`。它**只**断言两件事：
`torch.cuda.is_available()` 为真，以及 512×512 `matmul` 能跑完。
它**不**断言任何模型可跑——脚本注释与输出里都写死这条，避免被引用成「本机能算」。

> 本机基础解释器当前**没有安装 torch**（`ModuleNotFoundError: No module named 'torch'`）。
> 所以该脚本设计为：缺 torch 时打印 `SKIP_NO_TORCH` 并以退出码 0 跳过，
> 而不是伪造一个通过。判据失效 ≠ 判据不通过（ACCEPTANCE §2 规则 10）。

---

## 4. 对 GATES.json 的影响

`deploy/biomni-assets/GATES.json` 由 `scripts/build-assets-lock.py` **生成**
（有 `generatedBy` 字段，门定义在 `gate_definitions()`）。手改 JSON 会被下次
regen 覆盖，所以本轮的门是**加进生成器**再重新生成的。新增两条：

| gate | 状态 | 依据 |
|---|---|---|
| `tianhe-yhbatch-chain` | **已首绿**，`slurmJobId="7373194"`，`firstGreenPending=false` | §1-D / §1.1 |
| `tianhe-gpu-first-run` | **`status:"blocked"`**，`reason:"blocked-by-capacity: …"` | §1 / §2 / §3 |

GPU 门的 `unblockBy`：`GCP n1-standard-8 + 1×T4/L4（需控制台+配额）或外部 GPU 租用`。

**关键口径（防「顺手变绿」）**：
`tianhe-yhbatch-chain` 绿 **不等于** `tianhe-gpu-first-run` 绿。
前者证明「能提交作业、能取回产物」，后者问「有没有 GPU 算力」。
CPU 冒烟作业自己打印 `NO_GPU`，正是为了让这两件事在证据层就无法混淆。
任何把「CPU 冒烟绿」当作「GPU 门绿」的表述都属于伪造通过。

按 ACCEPTANCE §3.5 判定五条第 5 款，M3 允许未首绿的门存在（对应工具进入
`blocked-on-credential`）；但 **M5/DoD 前必须换到真有 GPU 的执行侧重跑**，
在此之前不得声称任何 GPU 工具「已复刻」或「已证明」。

## 5. 复跑命令（可离线重放）

```bash
# 天河（只读，不占队列；全部套 timeout，登录节点偶发无输出）
timeout 60 ssh csns-th 'sinfo -a -o "%P|%G|%D|%t"'
timeout 60 ssh csns-th 'scontrol show config | grep -i gres'
timeout 60 ssh csns-th 'scontrol show node | grep -c "Gres=(null)"'

# 本机
nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv
python3 scripts/gpu-smoke-local.py          # 无 torch 时应打印 SKIP_NO_TORCH

# GCP biomni-a1（需该机访问权）
command -v nvidia-smi || echo NO_NVIDIA_SMI
lspci | grep -iE "nvidia|3d" || echo NO_PCI_GPU
ls /dev/nvidia* 2>/dev/null || echo NO_NVIDIA_DEV
```

**判据作废条件**：§1 只要出现任一非 `(null)` 的 GRES 行，或 §2/§3 任一处出现真实可用的
GPU，本结论即作废，必须重跑 §1-D / §2 / §3 重新定级，`GATES.json#tianhe-gpu-first-run` 同步改。
