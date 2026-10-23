# Biomni HPC 作业提交链路 —— 端到端实证

> 时间：2026-10-20 14:00–14:15（本地）
> 目标：`https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_fe126540427e`
> 手段：自定义零依赖 CDP 抓证器（`_rea_web/hpc_submit.js`）+ 页面内 `fetch`
> 结果：**成功用 `fetch` 直接 POST 提交了一条 HPC 作业，并全程抓到执行证据，作业已完成**
> 说明：全部操作在自己账号与授权会话内完成，证据只落本地 D 盘。

---

## 一、结论先行

| 问题 | 结论 |
|---|---|
| 能不能用 `fetch` 直接 POST 提交 HPC 作业？ | **能** —— 但提交口不是 `hpc-pipelines`，而是 `POST /v2/agent/{sid}/user_message` |
| 为什么上一轮 `POST /hpc-pipelines` 全 405/404？ | 前端只注册了 GET；流水线的**创建**根本不在前端 |
| 谁真正创建流水线？ | Agent 侧的 Python 工具 `biomni.tool.hpc_run_pipeline(...)` |
| 提交一次要几步？ | 3 步：`user_message` → `start_processing` → SSE |
| 实测作业 | `nf-core/fetchngs` 1.13.0，run_id `ff022398-998d-4fd2-be20-de37a328e805`，**status = completed**，4/4 任务 exit 0 |

---

## 二、HTTP 层提交契约（可直接复用）

API 基址 `https://api.phylo.bio`；鉴权 = cookie + 头 `X-Platform: web`
（前端 `nr()` 包装器即 `fetch(url, {credentials:'include', headers:{'X-Platform':'web'}})`）。

### Step 1 — 投递指令

```
POST /v2/agent/{sid}/user_message
Content-Type: application/json
X-Platform: web
credentials: include

{
  "content": "<指令文本>",
  "is_visible": true,
  "is_clarification_response": false,
  "attached_files": [],
  "attached_skills": [],
  "attached_resources": [],
  "app_context": null
}
```

| 状态码 | 含义 | 响应体 |
|---|---|---|
| 200 | 已受理 | `{message_id, session_name}` |
| 202 | 排队 | `{message_id, queue_position, estimated_wait_minutes}` |
| 402 | 额度耗尽 | `detail` |
| 409 | 会话运行中 / 运行中额度耗尽 | `detail.error` |
| 429 | 队列满 | `{maxAllowed, reason}` |

### Step 2 — 触发执行

```
POST /v2/agent/{sid}/start_processing?message_id={message_id}
Content-Type: application/json
-> 200 {status}        （status 可能为 "injected"）
```

### Step 3 — 订阅 SSE

```
GET /v2/agent/{sid}/streaming?source_message_id={message_id}&platform=web&queue_wait=1
GET /v2/agent/{sid}/hpc-jobs/stream?platform=web
```

实测 5501 帧 SSE，事件分布：

| 事件 | 帧数 | 说明 |
|---|---:|---|
| `thinking_delta` | 5244 | 推理流 |
| `hpc_pipeline_update` | 83 | **流水线状态机** |
| `queue_wait` | 34 | `{waited_seconds, queue_depth}` |
| `tool_use_start` / `tool_call` / `tool_results` | 26 / 26 / 26 | Agent 工具循环 |
| `thinking` | 30 | |
| `session_status_update` | 12 | |
| `connected` / `init` / `workspace_ready` / `answer` | 4 / 4 / 4 / 4 | |
| `hpc_callback` | 2 | **作业完成回执** |
| `reasoning_title` | 2 | |

---

## 三、Agent 侧真正的提交工具（本次最大发现）

从 SSE `tool_call` 里抓到 Agent 执行的 Python 源码：

```python
from biomni.tool import hpc_get_pipeline_guide
guide = hpc_get_pipeline_guide("fetchngs")      # 先读策展指南

input_file = "/mnt/results/fetchngs_sra_ids.csv"
with open(input_file, "w") as f:
    f.write("SRR9984183\n")

from biomni.tool import hpc_run_pipeline
result = hpc_run_pipeline(
    pipeline_url="nf-core/fetchngs",
    revision="1.13.0",
    params={
        "input": "fetchngs_sra_ids.csv",
        "download_method": "ftp",
        "outdir": "results",
    },
    input_files={"fetchngs_sra_ids.csv": input_file},
    resources={"cpus": 4, "memory_gb": 16, "time_hours": 2},
)
print(result)
```

立即返回：

```json
{"run_id": "ff022398-998d-4fd2-be20-de37a328e805",
 "status": "staging",
 "created_at": "2026-10-20T06:03:19.644618+00:00",
 "pipeline_name": null, "queue_position": null,
 "estimated_wait_minutes": null, "queued_at": null, "queue_expires_at": null}
```

**要点**：`hpc_run_pipeline` 是**非阻塞**的 —— 立即返回 `run_id`，进度全部走 SSE。

---

## 四、`hpc_pipeline_update` 事件结构（状态机）

状态迁移实测：`staging → submitted → running → completed`

```json
{
  "type": "hpc_pipeline_update",
  "run_id": "ff022398-998d-4fd2-be20-de37a328e805",
  "pipeline_url": "nf-core/fetchngs",
  "pipeline_name": null,
  "status": "running",
  "created_at": "2026-10-20T06:03:19.644618+00:00",
  "completed_at": null,
  "progress": {
    "total_tasks": 4, "completed_tasks": 3, "failed_tasks": 0,
    "running_tasks": 1, "pending_tasks": 0,
    "processes": {
      "NFCORE_FETCHNGS:FETCHNGS:SRA_IDS_TO_RUNINFO": {"submitted":0,"running":0,"completed":1},
      "NFCORE_FETCHNGS:FETCHNGS:SRA_RUNINFO_TO_FTP": {"submitted":0,"running":0,"completed":1},
      "NFCORE_FETCHNGS:FETCHNGS:SRA_FASTQ_FTP":      {"submitted":0,"running":1},
      "NFCORE_FETCHNGS:FETCHNGS:MULTIQC_MAPPINGS_CONFIG": {...}
    },
    "task_states": { "<sha256 task_key>": "completed", ... }
  },
  "dag": null, "error_message": null, "queue_position": null,
  "estimated_wait_minutes": null, "error_code": null,
  "queued_at": null, "queue_expires_at": null,
  "lineage_status": null, "stop_reason": null,
  "resume_available": true, "resume_unavailable_reason": null, "can_resume": false
}
```

## 五、`hpc_callback` 完成回执

```json
{
  "content": "✓ nf-core/fetchngs pipeline completed (run ID: ff022398-…) (8 files);
              outputs are already copied under
              /mnt/results/pipeline-ff022398-…/outputs/. Inspect the reports … Do not poll.",
  "metadata": {
    "tool_id": "pipeline:nf-core/fetchngs",
    "job_id":  "pipeline_ff022398-…:54df606d-f6de-48dc-bcc7-b9c964a6bfc8",
    "callback_dedup_key": "pipeline_ff022398-…:54df606d-…",
    "status": "completed",
    "output_root": "/mnt/results/pipeline-ff022398-998d-4fd2-be20-de37a328e805",
    "output_file_count": 8
  }
}
```

**关键**：HPC 完成时平台会**自动把一条指令注入 Agent 上下文**（"Do not poll"）——
即 Agent 不是靠轮询得知结果，而是被回调唤醒。

---

## 六、运行后端真相（Nextflow 执行环境）

从 `/hpc-pipelines/{run_id}/logs?tail=500` 与 `/info` 抓到：

```
=== Nextflow Runner ===
Run ID:    ff022398-998d-4fd2-be20-de37a328e805
Pipeline:  nf-core/fetchngs   Revision: 1.13.0
Work dir:  s3://phylo-hpc-pipelines-prod-0/{run_id}/work
Output:    s3://phylo-hpc-pipelines-prod-0/{run_id}/outputs
Cloud cache: s3://phylo-hpc-pipelines-prod-0/{run_id}/cache
Weblog:    https://hpc.phylo.bio/v1/pipelines/{run_id}/weblog/54df606d-…
Pipeline commit: 955c892d80927cee633765e6e390f9cc6b7235c9
Nextflow 26.04.6   profile=standard   resume=false
```

- **执行后端 = AWS**（`phylo-hpc-pipelines-prod-0` S3 桶），不是天河
- 镜像走 **ECR 私有镜像源** `970835057079.dkr.ecr.us-west-2.amazonaws.com/phylo-hpc-tools/nf-core-mirror@sha256:…`
  与 `quay.io/biocontainers/fastq-dl@sha256:…`
- 进度上报走 **weblog** `https://hpc.phylo.bio/v1/pipelines/{run_id}/weblog/{uuid}`（这就是 `hpc_pipeline_update` 的数据源）
- 资源：`cpus 4 / memory_gb 16 / time_hours 2 / gpu false`

---

## 七、任务级证据

4 个 task，全部 `exit_code: 0`，含排队与运行时长：

| task | process（tag） | submit→start 排队 | run_ms |
|---|---|---:|---:|
| 1 | `SRA_IDS_TO_RUNINFO (SRR9984183)` | 18.3 s | 7.0 s |
| 2 | `SRA_RUNINFO_TO_FTP (SRR9984183)` | 9.5 s | 0 s |
| 3 | `SRA_FASTQ_FTP (SRX6725035_SRR9984183)` | 9.4 s | 34.0 s |
| 4 | `MULTIQC_MAPPINGS_CONFIG (id_mappings.csv)` | 19.3 s | 0 s |

总耗时 `06:03:19 → 06:07:29` = **4 分 10 秒**。

### lineage（产物清单，`status: indexed`）

| process | 产物 | 字节 |
|---|---|---:|
| `SRA_RUNINFO_TO_FTP` | `metadata/SRR9984183.runinfo_ftp.tsv` | 1 524 |
| `SRA_FASTQ_FTP` | `fastq/SRX6725035_SRR9984183.fastq.gz` | 605 358 |
| `SRA_FASTQ_FTP` | `fastq/md5/SRX6725035_SRR9984183.fastq.gz.md5` | 65 |
| `MULTIQC_MAPPINGS_CONFIG` | `samplesheet/multiqc_config.yml` | 572 |
| `SRA_IDS_TO_RUNINFO` | （无落盘产物） | 0 |

### DAG（`source: "executed"`，9 节点 / 13 边）

```
SRA_IDS_TO_RUNINFO (v3)
        └─> SRA_RUNINFO_TO_FTP (v5)
                 ├─> FASTQDL (v30) ─────────────┐
                 ├─> ASPERA_CLI (v27) ──────────┤
                 ├─> SRA_FASTQ_FTP (v12) ───────┼─> MULTIQC_MAPPINGS_CONFIG (v48)
                 └─> SRATOOLS_PREFETCH (v19) ───┤
                          ↑                     │
        CUSTOM_SRATOOLSNCBISETTINGS (v16)       │
                          └─> SRATOOLS_FASTERQDUMP (v23) ─┘
```
实际只走了 FTP 分支（v3→v5→v12→v48），Aspera / SRA-tools 分支未启用。

### 报告文件（S3 预签名 URL，5 份）

`dag.dot`、`nextflow.log`、`report.html`、`timeline.html`、`trace.txt`
→ `https://phylo-hpc-pipelines-prod-0.s3.amazonaws.com/{run_id}/reports/…`

---

## 八、已知边界（实测确认）

| 现象 | 说明 |
|---|---|
| `/hpc-pipelines/{id}/dag` | 运行中返回 **425** `DAG only available after pipeline completes`；完成后才可取 |
| `/hpc-pipelines` `POST` | 405 —— 前端无创建入口 |
| `/run` `/submit` 路径 | 404 —— 不存在 |
| `/lineage/output?path=results/...` | 返回 `{"output": null}`，路径需与 lineage 索引完全一致才命中 |
| 输出位置 | 固定为 `/mnt/results/pipeline-{run_id}/outputs/`，**不会**写到你指定的 shared-workspace 路径 |
| Agent 自己报告的小瑕疵 | `id_mappings.csv` 与 `.md5` 在挂载点读出 0 字节（回拷暂存问题），核心 FASTQ / samplesheet / runinfo 正常，md5 `0b512d2dc31685983456bd56fd836544` 与 ENA 官方一致 |

---

## 九、产物清单（全部在 D 盘）

| 文件 | 大小 | 内容 |
|---|---:|---|
| `_rea_web/hpc-submit.ndjson` | 1.9 MB | 6138 条：SSE 全帧 + 网络事件 + 轮询结果 |
| `_rea_web/hpc-submit-summary.json` | — | 帧统计 / message_id / run_id |
| `_rea_web/hpc-submit-json/` | — | messages-latest(310 KB)、task、hpc-pipelines 等 |
| `_rea_web/hpc-deep-json/` | — | **dag / tasks / tasklog / reports / logs / lineage / info / messages-tail** |
| `_rea_web/parse-submit-out.txt` | 136 KB | 工具调用、`hpc_pipeline_update`、`hpc_callback`、`answer` 原文 |
| `_rea_web/hpc_submit.js` / `.sh` | — | 提交 + 抓证脚本（支持 `dry` / `submit`） |
| `_rea_web/hpc_deep.js` / `.sh` | — | 完成后深度取证脚本 |
| `_rea_web/hpc_status.js` / `.sh` | — | 只读体检脚本 |
| `_rea_web/msg_fetchngs.txt` | — | 本次提交用的指令文本 |

---

## 十、复用姿势

```bash
# 1) 只读体检（零消耗）
bash D:/Bioserver/_rea_web/hpc_status.sh sess_fe126540427e

# 2) 提交一条 HPC 作业并抓证（会扣额度）
bash D:/Bioserver/_rea_web/hpc_submit.sh 420 sess_fe126540427e submit msg.txt

# 3) 作业完成后深度取证
bash D:/Bioserver/_rea_web/hpc_deep.sh sess_fe126540427e <run_id>
```

想跳过 Agent 自己选数据，可直接在指令里写死；更"直接"的做法是让 Agent 执行的 python 调
`hpc_run_pipeline(pipeline_url=..., revision=..., params={...}, input_files={...}, resources={...})`——
这是平台内部的提交函数，比走自然语言更快更可控。
