# 天河 GPU 可用性实测（2026-12-05）

**用途**：为 `biomni-gpu-gate.yml` 与 `deploy/biomni-env/GATES.json#tianhe-gpu-first-run` 提供
「天河到底有没有可用 GPU 分区」的一手证据。本文所有输出均为**原始命令 + 原始输出**，只做了
去重与行截断（截断处标注 `…`），未改写任何状态字段。

## 0. 结论（三选一）

> ### **根本无 GPU 队列。**
>
> 天河 `csns-th`（登录节点 `ln3`，Slurm 集群 `ynhpc`，控制器 `mn0`）**不存在 GPU 分区，也不存在
> GPU 硬件**。这不是「本账号无权限」——是调度器层面根本没有登记任何 GPU 资源，且计算节点上
> 物理没有 NVIDIA 设备。因此 GPU 门在**当前集群**上不可首绿，唯一出路是**换执行侧**
> （另一个集群 / 站点 GPU 机 / 云 GPU），而不是申请权限。

判定依据（三条互相独立的证据链，任一成立即排除「权限问题」这一解释）：

| # | 证据层 | 观测 | 为什么能排除「无权限」 |
|---|---|---|---|
| A | 调度器配置 | `GresTypes = (null)` | GRES 类型是**集群级配置**，与账号无关。若集群有 GPU，任何账号都能看到该类型被登记 |
| B | 节点清单 | `scontrol show node` 320 条 `Gres=` 中 **非 null 计数 = 0** | 节点 GRES 是**节点属性**，`sinfo` 对无权限账号只会少列节点，不会把 `nvidia_gpu` 改写成 `(null)` |
| C | 作业内硬件 | 作业 `7373151` 在 `cn6186` 上 `nvidia-smi` → `NO_GPU`、`lspci` → `NO_PCI_GPU` | 作业内以 `hnyy_lc` 身份跑在真实计算节点上，直接看 PCI 总线 |

补充：本账号属组为 `trial_ft`(1879) + `trial_mt`(1878)，**已实测能成功提交并完成作业**（§4），
所以「提交权限」不是瓶颈；瓶颈是「没有可提交到的 GPU 分区」。

## 1. 身份与集群拓扑

```
$ whoami; hostname
hnyy_lc
ln3

$ id
uid=2046(hnyy_lc) gid=2051(hnyy_lc) groups=2051(hnyy_lc),1878(trial_mt),1879(trial_ft)

$ scontrol ping
Slurmctld(primary) at mn0 is UP
Slurmctld(backup) at mn1 is DOWN

$ sinfo -s
PARTITION AVAIL  TIMELIMIT   NODES(A/I/O/T)  NODELIST
ft_test      up   infinite       14/44/6/64 cn[6144-6207]
mt_test      up   infinite    32/203/21/256 cn[0-255]
```

单控制器 `mn0`、单集群；默认 `sinfo` 只暴露两个分区。

## 2. 分区枚举（含隐藏分区）

默认 `sinfo` 会隐藏 `Hidden=YES` 的分区。必须用 `sinfo -a` 才能看全——**这一步是关键**，
只看默认输出会漏掉 8 个分区，其中 `all` / `mt_module` 是万级节点的大分区。

```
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

$ sinfo -a -h -o "%P" | tr -d "*" | sort -u | wc -l
10
```

**逐分区 GRES + 节点数**（`%G` 即 GRES 列）：

```
$ sinfo -a -o "%P|%a|%G|%D|%t"
all up (null) 20 down*
all up (null) 210 drain$
all up (null) 3216 alloc
all up (null) 380 down
all up (null) 460 drain*
all up (null) 482 drain
all up (null) 6496 idle
ft3k up (null) 156 alloc
ft3k up (null) 18 down*
ft3k up (null) 18 drain*
ft3k up (null) 45 down
ft3k up (null) 693 idle
ft3k up (null) 94 drain
ft_module up (null) 13 drain*
ft_module up (null) 142 alloc
ft_module up (null) 18 down*
ft_module up (null) 223 idle
ft_module up (null) 39 down
ft_module up (null) 77 drain
ft_standby up (null) 120 idle
ft_test up (null) 14 alloc
ft_test up (null) 1 drain
ft_test up (null) 44 idle
ft_test up (null) 5 down
ft_work up (null) 16 drain
ft_work up (null) 1 down
ft_work up (null) 306 idle
ft_work up (null) 5 drain*
mt_module up (null) 210 drain$
mt_module up (null) 235 drain
mt_module up (null) 285 down
mt_module up (null) 2 down*
mt_module up (null) 3028 alloc
mt_module up (null) 347 drain*
mt_module up (null) 4281 idle
mt_standby up (null) 11 drain$
mt_standby up (null) 19 down
mt_standby up (null) 1 down*
mt_standby up (null) 414 idle
mt_standby up (null) 45 drain*
…（mt_test / mt_work 同为 (null)，行略）
```

**全部 10 个分区、全部状态行，GRES 均为 `(null)`。没有一行带 `gpu`/`nvidia`。**

```
$ sinfo -a -o "%P %G" | grep -i -E "gpu|nvidia"; echo "GPU_IN_A=$?"
GPU_IN_A=1          # grep 未匹配（exit 1）⇒ 全集群无任何分区声明 GPU

$ sinfo -h -o "%P %G %D %t" | grep -i gpu; echo "GREP_EXIT=$?"
GREP_EXIT=1
```

分区规模合计（`%D` 求和，`all` 是 meta 分区故存在包含关系，仅看量级）：

```
$ sinfo -a -h -o "%D" | awk '{s+=$1} END {print "sum_all_partition_nodes="s}'
sum_all_partition_nodes=11264
```

→ 这是一个**上万节点的纯 CPU（aarch64 / 飞腾 FT3000）集群**。算力不缺，缺的是 GPU。

## 3. 调度器 GRES 配置

```
$ scontrol show config | grep -i gres
GresTypes               = (null)
```

`GresTypes` 为空 = Slurm **从未配置任何泛型资源类型**。这一条决定了任何分区都**不可能**有
`gres/gpu`，因为 GRES 类型必须先在此处登记。（对比：有 GPU 的集群此处必为 `GresTypes = gpu`。）

```
$ scontrol show partition ft_test
PartitionName=ft_test
   AllowGroups=root,trial_ft,testsrestd AllowAccounts=root,test,trial,paid,ecology AllowQos=ALL
   AllocNodes=ALL Default=NO QoS=nor8_part
   DefaultTime=NONE DisableRootJobs=NO ExclusiveUser=NO GraceTime=0 Hidden=NO
   MaxNodes=UNLIMITED MaxTime=UNLIMITED MinNodes=0 LLN=NO MaxCPUsPerNode=UNLIMITED
   Nodes=cn[6144-6207]
   PriorityJobFactor=1 PriorityTier=1 RootOnly=NO ReqResv=NO OverSubscribe=EXCLUSIVE
   OverTimeLimit=NONE PreemptMode=OFF
   State=UP TotalCPUs=4096 TotalNodes=64 SelectTypeParameters=NONE
   JobDefaults=(null)
   DefMemPerNode=UNLIMITED MaxMemPerNode=UNLIMITED
   TRES=cpu=4096,mem=7875G,node=64,billing=4096

$ scontrol show partition mt_test
   （同上结构，略）
   TRES=cpu=4096,mem=15250G,node=256,billing=4096
```

`TRES=` 只含 `cpu` / `mem` / `node` / `billing` 四类，**无 `gres/gpu`**。

隐藏分区对本账号不可读明细（进一步说明它们不是本账号的目标队列）：

```
$ scontrol show partition all
Partition all not found
EXIT=1
```

## 4. 节点级 GRES 与作业内硬件探测（决定性证据）

节点级：

```
$ scontrol show node | grep -i "gres=" | grep -v "(null)" | head -10
（无输出）

$ scontrol show node | grep -i "gres=" | grep -vc "(null)"
0
```

→ **320 个节点属性行里，非 null 的 GRES 数是 0**（320 = `scontrol show node` 输出的节点数 ×
每节点一行 `Gres=`）。抽一个节点看全貌：

```
$ scontrol show node cn6152
NodeName=cn6152 Arch=aarch64 CoresPerSocket=8
   CPUAlloc=0 CPUEfctv=64 CPUTot=64 CPULoad=0.00
   AvailableFeatures=(null)
   ActiveFeatures=(null)
   Gres=(null)
   NodeAddr=cn6152 NodeHostName=cn6152 Version=22.05.3
   OS=Linux 4.19.46-FT3000+-cn-d #9 SMP Tue Aug 4 18:16:11 CST 2026
   RealMemory=126000 AllocMem=0 FreeMem=127077 Sockets=8 Boards=1
   State=IDLE ThreadsPerCore=1 TmpDisk=0 Weight=1 Owner=N/A MCS_label=N/A
   Partitions=ft_test
   BootTime=2026-11-30T09:38:07 SlurmdStartTime=2026-11-30T09:38:35
   LastBusyTime=2026-12-04T20:45:22
   CfgTRES=cpu=64,mem=126000M,billing=64
   AllocTRES=
```

`Arch=aarch64` + `FT3000` 内核串 = 飞腾 ARM CPU；`Gres=(null)`、`CfgTRES` 无 gpu。

**作业内实测**（这是唯一能证明「物理上有没有卡」的方法，见 §5 的作业 `7373151`）：

```
JOB_ID=7373151
NODELIST=cn6186
PARTITION=ft_test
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

`nvidia-smi` 不存在（`command -v nvidia-smi` 失败）；`lspci` 输出经 `grep -iE "vga|nvidia|display|3d"`
后**无任何行** → PCI 总线上没有显示/3D 控制器。这与 §3 的 `GresTypes=(null)` 完全自洽。

## 5. 提交-运行-取回链路实测（首绿证据）

即使没有 GPU，也要证明 `yhbatch` 链路本身是通的。作业脚本见
`deploy/biomni-gate/tianhe/smoke.sbatch`。

```
$ yhbatch smoke.sbatch
Submitted batch job 7373151
```

轮询（作业极短，第一次轮询即已离队）：

```
$ yhqueue -j 7373151
             JOBID PARTITION     NAME         USER ST       TIME  NODES NODELIST(REASON)
JOB_GONE_FROM_QUEUE
```

结算与产物：

```
$ sacct -j 7373151 --format=JobID,JobName,Partition,State,ExitCode,Elapsed,NodeList
JobID           JobName  Partition    State ExitCode    Elapsed        NodeList
--------------- ---------- ---------- ---------- -------- ---------- ---------------
7373151      biomni_sm+    ft_test  COMPLETED      0:0   00:00:00          cn6186
7373151.bat+      batch             COMPLETED      0:0   00:00:00          cn6186

$ ls -l /vol8/home/hnyy_lc/biomni_gate/out
total 4
-rw-rw-r-- 1 hnyy_lc hnyy_lc   0 Dec  5 16:51 smoke-7373151.err
-rw-rw-r-- 1 hnyy_lc hnyy_lc 188 Dec  5 16:51 smoke-7373151.out

$ cat /vol8/home/hnyy_lc/biomni_gate/out/smoke-7373151.out
（同 §4 的 stdout，188 字节）
```

**`7373151` / `COMPLETED` / `ExitCode 0:0` / `cn6186` / stdout 188B 已取回** → 提交、运行、
产物回传三段全通。这是「链路首绿」，**不是「GPU 首绿」**，两者不可混称。

### 5.1 用「提交进仓的那份字节」再跑一次（证据必须对应 commit 内容）

上面 `7373151` 用的是探测期临时写的脚本。为了让证据严格对应**仓库里提交的**
`deploy/biomni-gate/tianhe/smoke.sbatch`，把该文件 base64 上送后复算 sha256 再提交，
确认远端执行的字节与本地 commit 的字节一致：

```
$ sha256sum deploy/biomni-gate/tianhe/smoke.sbatch      # 本地 worktree
e2a3194c963c4f36839da85c1615349788013df85dadf06b7518f909e4d5acf0

$ sha256sum /vol8/home/hnyy_lc/biomni_gate/smoke.sbatch   # 远端，base64 -d 落地后
e2a3194c963c4f36839da85c1615349788013df85dadf06b7518f909e4d5acf0
（66 行）

$ yhbatch smoke.sbatch
Submitted batch job 7373154

$ yhqueue -j 7373154
（第一次轮询即已离队：LEFT_QUEUE_AT_POLL=1）

$ sacct -j 7373154 --format=JobID,JobName,Partition,State,ExitCode,Elapsed,NodeList
JobID           JobName  Partition    State ExitCode    Elapsed        NodeList
--------------- ---------- ---------- ---------- -------- ---------- ---------------
7373154      biomni_sm+    ft_test  COMPLETED      0:0   00:00:00          cn6186
7373154.bat+      batch             COMPLETED      0:0   00:00:00          cn6186

$ cat /vol8/home/hnyy_lc/biomni_gate/out/smoke-7373154.out
JOB_ID=7373154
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

$ wc -c /vol8/home/hnyy_lc/biomni_gate/out/smoke-7373154.err
0 /vol8/home/hnyy_lc/biomni_gate/out/smoke-7373154.err
```

**`7373154` 是与仓内 commit 字节完全一致的运行**，sha256 前后相同（`e2a3194c…`）。
**以 `7373154` 作为 `GATES.json#tianhe-yhbatch-chain.slurmJobId`。**两个 job id（`7373151`
探测、`7373154` 定稿字节）都保留在本文，避免「只留一个好看的」式取证。

两条 banner 都过一遍严格解析器（`scripts/parse-yhbatch-job-id.py`）：

```
$ echo "Submitted batch job 7373154" | python3 scripts/parse-yhbatch-job-id.py
7373154                            # exit 0

$ echo "sbatch: error: Invalid partition name specified" | python3 scripts/parse-yhbatch-job-id.py
                                   # stdout 空, exit 2
E_YHBATCH_ID_UNPARSEABLE: no 'Submitted batch job <id>' banner and no labeled JOBID in submit output: 'sbatch: error: Invalid partition name specified'
```

→ 成功路径印 id、失败路径**印错误码且 stdout 为空**（下游 `$( )` 不会拿到空串当 id）。

## 6. 其它可能藏 GPU 的角落（逐一排除）

| 检查项 | 命令 | 结果 |
|---|---|---|
| 环境模块系统（CUDA 通常由此提供） | `type module` | `bash: type: module: not found` → **无 Lmod/Tcl modules**，不存在 `module avail cuda` |
| 登录环境是否偷偷 load CUDA | `grep -n -iE "module\|cuda" ~/.bashrc` | 无输出 |
| 站点软件目录是否有 cuda/gpu/nvidia | `ls /vol8/appsoftware \| grep -iE "cuda\|gpu\|nvidia"` | 无输出 |
| 是否存在独立的 `gpu` 分区 | `srun -p gpu -N1 true` | `srun: error: invalid partition specified: gpu` / `Unable to allocate resources: Invalid partition name specified` |
| 是否存在未枚举的集群 | `scontrol show cluster` | `invalid entity:cluster for keyword:show`（该 Slurm 版本无多集群概念，等价于单集群） |
| 控制器是否有多套 | `scontrol ping` | 只有 `mn0`(UP) / `mn1`(DOWN backup)，无第二个集群控制器 |

> 说明：`module avail | grep -i cuda` 在 §原始探测中也执行过，因 `module` 命令不存在而必然无输出；
> 这里直接给出 `type module` 的失败证据，比「空输出」更强（空输出无法区分「命令不存在」与
> 「命令存在但无匹配」——这正是 ACCEPTANCE §2 规则 10「判据失效 ≠ 判据不通过」要避免的坑）。

## 7. 附：本账号存储配额（与门相关，非阻塞）

```
$ lfs quota -h -u hnyy_lc /vol8
Disk quotas for usr hnyy_lc (uid 2046):
     Filesystem    used   quota   limit   grace   files   quota   limit   grace
          /vol8  349.9G    900G   1000G       - 1399657       0       0       -
uid 2046 is using default file quota setting
```

→ 可用 ≈ 550G，足够承载权重落盘；**存储不是 GPU 门的 blocker**。

## 8. 对 GATES.json 的影响

| gate | 状态 | 依据 |
|---|---|---|
| `tianhe-yhbatch-chain` | **已首绿**，`slurmJobId="7373154"`（字节与 commit 一致） | §5.1 |
| `tianhe-gpu-first-run` | **未首绿**，`firstGreenPending=true`，`lastGreenAt=null`，`slurmJobId=null` | §0–§6 |

GPU 门的 `blocker` 值为 **`blocked-by-cluster-no-gpu`**。
（**不是** `blocked-by-account`：本账号已在 §5 证明可提交、可完成作业，缺的是 GPU 资源本身。）

按 ACCEPTANCE §3.5 判定五条第 5 款，M3 允许该门停在 `lastGreenAt=null / firstGreenPending=true`，
对应工具进入 `blocked-on-credential`（第二种状态）；**M5/DoD 前必须换到真有 GPU 的执行侧重跑**，
在此之前不得声称任何 GPU 工具「已复刻」或「已证明」。

`probe` 在无 GPU 时输出**精确等于** `E_GPU_UNAVAILABLE:tianhe`，见
`deploy/biomni-gate/tianhe/probe-gpu.sh`。

## 9. 复跑命令（可离线重放本节）

```bash
# 全部只读，不占资源；建议每条都套 timeout（登录节点偶发无输出）
timeout 60 ssh csns-th 'sinfo -a -o "%P|%G|%D|%t"'
timeout 60 ssh csns-th 'scontrol show config | grep -i gres'
timeout 60 ssh csns-th 'scontrol show node | grep -c "Gres=(null)"'
timeout 60 ssh csns-th 'srun -p gpu -N1 true'
```

判定口径：只要 §2/§3 出现任一非 `(null)` 的 GRES 行，本结论即作废，必须重跑 §4 与 §5 重新定级。
