# hpc-scheduler

自研 HPC/GPU 调度层：**只做上游没有的五件事**，其余一律调用现成程序。

依据 `E:/bioagent-gap-20261130/investigations/INV-05.md` §4.7：上游 tree 里 `hpc` 只有 0 命中
（`LAYER-A-DIFF.md` §3.5），调度这件事没有可继承的实现；而 66 个 `hpcToolId` 绝大多数是标准
命令行程序，**算法不许重写**。所以边界画在这里：

```
提交 submit → 排队 queue → 状态机 state → 产物回收 results → 配额计量 metering
```

这条线以上的东西（镜像、参数、参考库）都是别人的程序，本目录只用 `ToolContainer` 描述怎么起它。

## 五个部件

| 文件 | 职责 | 对外接口 |
| --- | --- | --- |
| `src/types.ts` | 契约：`JobSpec`、`ExecutionBackend`、`ToolContainer` | `BACKEND_IDS` |
| `src/backends.ts` | 5 个执行后端 + `docker run` argv / k8s manifest 生成 | `createMockBackend`、`dockerRunArgv`、`k8sJobManifest` |
| `src/queue.ts` | 配额感知的 FIFO 队列（装不下的**跳过**，不堵队头） | `JobQueue` |
| `src/tools.ts` | Batch 1 四个 GPU 工具的容器描述 + 参数白名单 | `BATCH1_GPU_TOOLS`、`toolContainer`、`buildArgv` |
| `src/runner.ts` | 把五件事串起来：`submit` / `tick` / `cancel` | `HpcRunner` |
| `src/metering.ts` | GPU-秒 / CPU-秒 / 峰值显存；**不定价** | `meterTotals` |

## 后端

| id | 选择条件 | 说明 |
| --- | --- | --- |
| `mock` | 永远可用 | 验收模式：`status()` 每次轮询推进一步，产物真的走 `/mnt/results/` 归一化 |
| `docker-gpu` | `HPC_DOCKER_HOST` | 单机 GPU，`docker run --gpus` |
| `k8s-gpu` | `HPC_K8S_CONTEXT` / `KUBECONFIG` | 弹性集群，生成 Job manifest |
| `modal` | `MODAL_TOKEN_ID` | 无服务器 GPU，HTTP 提交 |
| `elastic-cloud-gpu` | `HPC_CLOUD_GPU_ENDPOINT` | 通用弹性云 GPU（HTTP） |

`HPC_GPU_BACKEND` 可强制指定。选择顺序按上表，**mock 永远排最后**——配了真后端的部署不会
悄悄掉回验收模式。`src/lib/capabilities/runtime.ts` 与这里的 `BACKEND_IDS` 由测试断言相等。

## 配额

`1 机 / 1 核 / 16 GB`（INV-05 §1.7，上游默认值），可用 `HPC_QUOTA_*` 抬高，非法值回落默认而不是
变成"无限"。注意在这个配额下一个账号**同时只能跑一个作业**：第二个作业在准入阶段就被 409 拒掉，
不会进队列——这是 `queue.ts` 里"装不下就跳过"那条规则的另一面。

## 验收

```bash
# 控制面端到端（无需 GPU、无需网络），四个 Batch-1 工具各跑一遍
node node_modules/tsx/dist/cli.mjs services/hpc-scheduler/acceptance/mock-acceptance.ts

# 打印调度器真实会执行的 docker 命令（不要手写，否则测的不是同一条路径）
node node_modules/tsx/dist/cli.mjs services/hpc-scheduler/acceptance/print-run.ts

# 实机：拉镜像 + 探 GPU + 探 /mnt/results/ 可写
HPC_GPU_HOST=ssh://gpu-1 services/hpc-scheduler/acceptance/real-gpu-smoke.sh --run
```

`real-gpu-smoke.sh --full` 才会跑工具自己的默认运行；默认不跑——AlphaFold 的库有 2.5 TB，
一个会偷偷下载 2.5 TB 的冒烟测试没人会跑第二次。

## 诚实的限制

- **镜像 tag 未经本工作流验证**（`tools.ts` 里 `imageVerified: false` 的注释即为此）。上线前由 ops
  用 `HPC_IMAGE_BOLTZ2` / `HPC_IMAGE_CHAI1` / `HPC_IMAGE_ALPHAFOLD2` / `HPC_IMAGE_OPENMM` 钉摘要。
- **计量不定价**。GPU-秒的价格是商业决定，INV-05 里没有任何证据支持一个具体数字，所以默认费率 0，
  只有显式配置 `HPC_GPU_FEN_PER_HOUR` 才出金额。
- **持久化走 `Job` 表**（`src/lib/hpc/prisma-store.ts`，manifest 存在 `workflowMetaJson`）。
  该表没有 `cancelRequestedAt` 之类的列，schema 也不归本工作流改，因此这些字段在 manifest 里；
  真表结构草案见 `prisma/migrations-draft/A10.prisma.snippet`。
- 队列是**进程内**的。多副本部署时每个副本各有一份队列，跨副本公平性未实现；`tick()` 因此只推进
  本会话的作业，避免一个副本改另一个副本的状态。
