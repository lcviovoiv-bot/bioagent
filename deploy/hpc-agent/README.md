# BioGenius 超算出站 Agent

该 Agent 运行在超算登录节点，不监听任何端口。它通过 HTTPS 主动连接云端：

1. 使用 Agent Token 拉取允许的任务。
2. 只接受本地配置的 pipeline allowlist。
3. 从 `hpc:///` 路径链接输入，不把大文件经过云端 API 转发。
4. 使用本地固定脚本提交 `yhbatch`。
5. 查询 `yhqueue/yhacct`，回传 `queued/running/completed/failed/cancelled`。

Agent **不会执行云端传来的任意 Shell**。云端只传 pipeline ID，脚本路径由超算本地配置决定。

## 固定流水线执行边界

该 Agent 适用于运维已审查并安装的固定流水线。`BIOGENIUS_AGENT_PIPELINES`
只开放所需 pipeline；本机 `script_map` 决定实际脚本。claim 中的 `script`
仅可省略、为空或与本机配置完全一致；任何其他值均在写入任务状态和提交调度前拒绝。
控制面的 pull-agent claim 不再发送顶层 `script`，以便不同安装路径均由本机映射决定；
SSH 适配器仍使用它自己的脚本 pin。旧控制面若仍回传路径，须与本机映射完全一致。
本机脚本及依赖应由运维固定版本并保护权限，输入只能作为数据处理。

资源字段必须是 JSON 整数：`cpus` 为 1 至 `BIOGENIUS_MAX_CPUS`，`memMb`
为 512 至 `BIOGENIUS_MAX_MEM_MB`，`timeSec` 为 60 至 `BIOGENIUS_MAX_TIME_SEC`。
省略时分别使用 1、512、60；非法或超过本机上限的请求直接拒绝，不静默截断批准预算。
提交时除脚本位置参数和白名单环境外，还显式传递 `yhbatch -t <wallclock> --mem <MB>`。
这些是调度资源请求；站点使用 `task/affinity` 且没有 cgroup 资源约束时，不能据此
宣称已实现进程树的聚合内存硬限制或任意生成代码的隔离。

此路径不开放 `biogenius-v1` 任意 A1、生成的 Shell/Nextflow 或用户指定脚本。
完整 A1 的隔离门禁保持独立；没有所需隔离能力时继续拒绝执行。
现有 `bulk-rnaseq-v1` 演示 runner 不能替代冻结的 DESeq2 科学验收。
本说明不修改生产适配器选择，也不自动启用或部署任何服务。

## 配置

复制 `biogenius-agent.env.example` 到超算侧的受保护目录，例如 `/etc/biogenius-agent.env`，设置：

```text
BIOGENIUS_CLOUD_URL=https://your-control-plane.example
BIOGENIUS_AGENT_ID=tianhe-main
BIOGENIUS_AGENT_TOKEN=由云端管理员生成的随机长令牌
BIOGENIUS_AGENT_PIPELINES=bulk-rnaseq-fastq-v1
BIOGENIUS_HPC_ACCOUNT=你的天河账号
BIOGENIUS_SCRIPT_BULK_RNASEQ_FASTQ_V1=/opt/biogenius/pipelines/submit_rna_seq.yhbatch.sh
# 结果回传：小文件直传的严格上限（须与云端 BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES 一致）
BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES=8388608
# 大文件（超过直传上限）发布到的共享存储目录，云端可见（NFS 挂载）。
# 未配置时大文件会导致任务判定失败，而不是虚假完成。
# BIOGENIUS_SHARED_ARTIFACT_ROOT=/mnt/shared/biogenius-artifacts
# 恢复用的持久状态目录（已提交的调度 ID / 计时基线 / 已取消集合）。
# 默认 <BIOGENIUS_SCRATCH_ROOT>/agent-state。
# BIOGENIUS_AGENT_STATE_DIR=/scratch/zhisheng/agent-state
```

云端任务的默认队列应设置为超算中心实际批准的队列，例如 `ft_test`；不要使用
目录中的通用 `normal` 占位值。

Token 不要写入 Git，不要放在任务参数中，不要打印到日志。

## 运行前检查

先跑前置环境检查（确认 yhbatch、singularity/apptainer、SIF、参考基因组、
FASTQ 可读性、scratch 可写性）：

```bash
chmod +x check_tianhe_env.sh
CONTAINER_SIF=/home/bio_platform/images/rnaseq_pipeline_v1.0.sif \
REF_DIR=/public/ref_genomes/mm10 \
R1=/data/xxx/sample_R1.fastq.gz \
R2=/data/xxx/sample_R2.fastq.gz \
./check_tianhe_env.sh
```

手工兜底：

```bash
python3 -m py_compile biogenius_hpc_agent.py
test -x "$(command -v yhbatch)"
yhi
test -f /opt/biogenius/pipelines/submit_rna_seq.yhbatch.sh
```

确认本地输入路径、参考基因组、SIF 镜像和队列已由超算中心批准后，再启动服务。

## 真实 yhbatch 提交的参数传递

Agent 提交时通过**位置参数**把资源参数传给作业脚本（不依赖
`yhbatch` 是否 export 环境变量），同时用 `--export` 白名单双保险：

```text
$1=job id  $2=user id  $3=cpus  $4=mem(MB)  $5=wallclock
$6=queue   $7=scratch dir  $8=SIF  $9=REF_DIR
```

对应的 `submit_rna_seq.yhbatch.sh` 已支持这些位置参数兜底。若超算上
通过 `biogenius-agent.env` 设置了 `CONTAINER_SIF`/`REF_DIR`，Agent 提交
的作业环境会自动带上；未设置时使用模板默认路径。

真实验证的小样本提交：云端用 `BIOGENIUS_SEED_FASTQ_R1/R2` 指向超算上
真实 FASTQ（`hpc:///` 形式）造一条 queued 作业，Agent 以
`BIOGENIUS_AGENT_DRY_RUN=0` 运行即可真实调用 `yhbatch`；任务状态通过
`yhqueue`/`yhacct` 轮询回传。

## systemd 用户服务

如果登录节点允许用户 systemd：

```bash
mkdir -p ~/.config/systemd/user
cp biogenius-agent.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now biogenius-agent
systemctl --user status biogenius-agent
```

若登录节点不提供 user systemd，不要用 `nohup` 长期运行；应使用中心批准的作业/服务方式或 tmux 作为临时测试。

## 没有域名和 ECS 时的本地联调

云端控制平面可以先运行在本机：

```bash
cp .env.example .env
# .env:
# BIOGENIUS_AGENT_ID=tianhe-main
# BIOGENIUS_AGENT_TOKEN=<随机长令牌>
# BIOGENIUS_AGENT_PIPELINES=bulk-rnaseq-fastq-v1
# BIOGENIUS_HPC_DEFAULT_QUEUE=ft_test
npm install
npx prisma generate
npm run dev
```

若 Agent 也在本机，将 `BIOGENIUS_CLOUD_URL` 设为
`http://127.0.0.1:43127` 即可。若 Agent 在超算登录节点、控制平面在本机，
可在本机建立临时反向 SSH 隧道：

```bash
ssh -NT -o ExitOnForwardFailure=yes \
  -R 43127:127.0.0.1:43127 bioserver
```

然后在超算 Agent 上使用 `BIOGENIUS_CLOUD_URL=http://127.0.0.1:43127`。
这只适合联调，不是生产公网方案；SSH 会话断开后通道也会断。

当前 Agent 回传的是调度状态、日志尾部和输出文件的 **manifest-first** 清单
（路径 + sizeBytes + sha256）。小文件（不超过
`BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES`，默认 8 MiB）以带 sha256 校验的
base64 直传；更大的文件发布到 `BIOGENIUS_SHARED_ARTIFACT_ROOT` 共享存储并以
`share://<agentId>/<jobId>/<relpath>` 引用回传，绝不把 FASTQ/BAM/h5ad 通过
控制平面内存转发。任一文件未能送达（超限且无共享存储、校验失败、云端未受理
引用）都会让 Agent 回传 `failed`，而不是虚假的 `completed`。

## 重启恢复（防重复 yhbatch）

云端在首次 claim 时写入不可变的 `startedAt`，并在 claim 载荷里返回该作业已经
提交的调度外部 ID（`yh-...`）与 `resume=true`；Agent 重启后会继续轮询已提交的
调度作业，而不会再次 `yhbatch`。为覆盖「yhbatch 成功但 running 回调尚未到达
云端」的崩溃窗口，Agent 在本地状态目录持久化已提交的外部 ID，重启后据此恢复。
Agent 的每次状态回调都携带 `dryRun` / `executionMode` 标记；云端把
`dry_run` 终态视为**不计费**完成（结算 0），并写入结构化事件日志
（云端 `data/hpc-agent-events.ndjson`，可用 `BIOGENIUS_AGENT_EVENT_LOG` 覆盖）。

## 无 yhbatch 环境的 dry-run 联调

在还没有超算账号权限或只想验证协议时，可让 Agent 工作在
`BIOGENIUS_AGENT_DRY_RUN=1`：不调用 `yhbatch`/`yhqueue`/`yhacct`，
不校验 `/data,/scratch` 输入路径，模拟 `PD → R → CD` 状态回传，
并产生假外部 ID `yh-900000`。适合本机跑通
「claim → 队列/流程白名单 → 状态回传 → 结账 → 租约释放」全链路。

```bash
export BIOGENIUS_CLOUD_URL=http://127.0.0.1:43127
export BIOGENIUS_AGENT_ID=tianhe-main
export BIOGENIUS_AGENT_TOKEN=<云端 .env 中同一个令牌>
export BIOGENIUS_AGENT_PIPELINES=bulk-rnaseq-fastq-v1
export BIOGENIUS_AGENT_DRY_RUN=1
export BIOGENIUS_AGENT_POLL_SECONDS=1
python3 biogenius_hpc_agent.py
```

云端先造一条可领取的作业（参考仓库根目录 `scripts/seed-hpc-agent-job.ts`），
`/api/agents/claim` 返回该作业后 Agent 会自动推进。任何情况下都不要把
`BIOGENIUS_AGENT_DRY_RUN=1` 用于真实超算提交。

## 结果文件回传

Agent 在作业完成后会把 `<scratch>/<userId>/<jobId>/out/` 下的文件通过
`/api/agents/jobs/:id/upload` 回传到云端，云端写入对应的本地作业目录，
用户随后可通过 `/api/jobs/:id/download` 下载 `delivery.tgz`。

新的 manifest-first 协议：

- 请求体包含完整 `manifest`（path/sizeBytes/sha256/可选 ref）。
- ≤ 直传上限的文件放在 `files`（contentBase64 + 必填 sha256，服务端校验哈希
  和大小，超限或哈希不符进入 `failed`）。
- 更大的文件发布到共享存储并放在 `references`（`share://` 或 `hpc://` 引用），
  云端只登记引用，不做内存转发。
- 响应含 `written` / `referenced` / `failed` / `manifestComplete`；manifest 中
  任何条目既未写入也未登记引用即视为部分送达，Agent 据此把任务回传 `failed`。

旧版 Agent（仅 `files`，无 manifest/references）仍然可用：直传仍受同样的大小
与 sha256 校验约束，响应仍包含 `written` / `failed`。云端若未返回 `referenced`
字段且 Agent 发送了引用，Agent 会判定协议不兼容并失败，而不是虚假完成。

云端需确保：

- `HPC_ADAPTER=hpc-agent`
- `BIOGENIUS_PUBLIC_URL` 是 Agent 可达的公网地址（生产不能用 `http://127.0.0.1:43127`）
- `BIOGENIUS_AGENT_TOKEN` 与 Agent 侧一致
- `BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES` 与 Agent 侧一致
- 下载侧解析 `share://` 引用时映射到共享存储根目录（NFS 挂载路径）
