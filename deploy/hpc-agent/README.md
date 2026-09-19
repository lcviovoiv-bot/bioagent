# BioGenius 超算出站 Agent

该 Agent 运行在超算登录节点，不监听任何端口。它通过 HTTPS 主动连接云端：

1. 使用 Agent Token 拉取允许的任务。
2. 只接受本地配置的 pipeline allowlist。
3. 从 `hpc:///` 路径链接输入，不把大文件经过云端 API 转发。
4. 使用本地固定脚本提交 `yhbatch`。
5. 查询 `yhqueue/yhacct`，回传 `queued/running/completed/failed/cancelled`。

Agent **不会执行云端传来的任意 Shell**。云端只传 pipeline ID，脚本路径由超算本地配置决定。

## 配置

复制 `biogenius-agent.env.example` 到超算侧的受保护目录，例如 `/etc/biogenius-agent.env`，设置：

```text
BIOGENIUS_CLOUD_URL=https://your-control-plane.example
BIOGENIUS_AGENT_ID=tianhe-main
BIOGENIUS_AGENT_TOKEN=由云端管理员生成的随机长令牌
BIOGENIUS_AGENT_PIPELINES=bulk-rnaseq-fastq-v1
BIOGENIUS_HPC_ACCOUNT=你的天河账号
BIOGENIUS_SCRIPT_BULK_RNASEQ_FASTQ_V1=/opt/biogenius/pipelines/submit_rna_seq.yhbatch.sh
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

当前 Agent 回传的是调度状态、日志尾部和输出文件 SHA-256 清单。
大结果文件的 OSS/S3 直传和签名 URL 需要在接入云端对象存储后再启用，
不会把 FASTQ/BAM/h5ad 通过控制平面内存转发。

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

当前实现采用 base64 JSON 小文件上传，适合表格、报告和小图；
FASTQ/BAM/h5ad 等大文件应使用共享存储或对象存储直传，避免通过控制平面内存转发。

云端需确保：

- `HPC_ADAPTER=hpc-agent`
- `BIOGENIUS_PUBLIC_URL` 是 Agent 可达的公网地址（生产不能用 `http://127.0.0.1:43127`）
- `BIOGENIUS_AGENT_TOKEN` 与 Agent 侧一致
