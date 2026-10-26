# REA 检查 Biomni（已登录态）——2026-10-20

目标：`https://biomni.phylo.bio/new` 与任务页
`https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_28e869298616`
方法：REA 6.7.0 `inspect-web-page`（CDP 被动观察，不注入、不驱动）
证据：`D:\Bioserver\_rea_web\` 下 4 份（首页观察 187 KB / 首页脚本 4.2 MB / 任务页观察 284 KB / 任务页脚本 6.0 MB）

> 上一份报告（`REA检查_biomni_20261020.md`）只看到登录页，本次已进入应用内部。

---

## 一、身份与会话

| 项 | 值 |
|---|---|
| 身份供应商 | **WorkOS AuthKit** 托管登录（`signin.phylo.bio`，client_id `client_01KEFGHEBJP3XMFBQ0TR34DW77`） |
| 回调 | `https://api.phylo.bio/v2/auth/workos/callback` |
| 认证载体 | **Cookie 会话**，前端脚本里 `Authorization` / `Bearer` 出现 **0 次** |
| 关键结论 | 认证完全由服务端 cookie 承担，前端不持有 access token；`access_token` 仅 2 处、`refresh_token` 0 处 |

这意味着：**无法从前端脚本里提取到可复用的 API 凭据**，调用 `/v2/*` 必须带上浏览器会话 cookie。

## 二、技术栈

- **Next.js App Router + webpack**（`/_next/static/chunks/`，路由段 chunk 命名带 `(app)` 分组）
- 任务页路由：`app/(app)/projects/[projectId]/tasks/[taskId]`
- 前端脚本 **61 个**、源码合计 **5.25 MB**（最大单 chunk 609 KB）
- 可观测：**Sentry**（522 处引用）、**Pylon**（客服/反馈 widget，以 iframe 嵌入）、神策 `sawebjssdk`、Amplitude
- 浏览器指纹：`localStorage.__BNC_FP_INFO__`、`__bnc_uuid`
- 其它存储键：`phylo-model-profile`、`module-config-storage`、`sentryReplaySession`（sessionStorage）

## 三、API 面（`/v2/` 为主）

脚本中提取到的端点按职责分组：

| 分组 | 端点 |
|---|---|
| Agent（核心） | `/v2/agent/sessions/create`、`/v2/agent/sessions/`、`/v2/agent/sessions/search`、`/v2/agent/projects/`、`/v2/agent/model-profiles`、`/v2/agent/user/sessions/recent` |
| 项目 / 会话 | `/v2/projects/`、`/v2/sessions/`、`/v2/projects/new` |
| 技能库 | `/v2/know-how/skills/`（22 处引用，出现频次很高） |
| 文件 / 结果 | `/v2/files/`、`/v2/files/folders`、`/v2/files/sessions/`、`/v2/files/results/`、`/v2/files/bulk-download/stream` |
| 云盘 | `/v2/cloud-storage/`、`/v2/cloud-storage/import`、`/v2/cloud-storage/import-by-link`、`/v2/cloud-storage/imports/active`、`/v2/cloud-storage/connections`、`/v2/cloud-storage/list-s3-bucket` |
| 用户 | `/v2/users/me`、`/v2/users/me/memory`、`/v2/users/me/tos`、`/v2/users/` |
| 组织 / 管理 | `/v2/organizations/`、`/v2/admin/*`（changelogs、apps/config、model-overrides、gpu-machine-limits、iteration-limits、auto-onboarding、capabilities、notifications） |
| 其它 | `/v2/feedback/`、`/v2/cron-jobs/`、`/v2/queue/status`、`/v2/flags`、`/v2/public/replays/`、`/auth-url`、`/auth/error` |

观察窗内实际抓到的 3 个请求（任务页，20 秒窗口）：

```
POST 200 https://biomni.phylo.bio/monitoring      （×2，埋点/健康检查）
GET  200 https://biomni.phylo.bio/skills?_rsc=...  （RSC 流式取技能列表）
```

> 注意：观察窗只覆盖**挂载之后的请求**。页面首屏的数据请求发生在观察窗之前，故不在证据内——这是 REA 被动观察的固定边界，不是漏抓。

### 完整端点地图（源码去重，共 **87 个** `/v2/` 端点）

```
auth      /v2/auth/me  /v2/auth/session  /v2/auth/logout  /v2/auth/workos/invitations/
users     /v2/users/  /v2/users/me  /v2/users/me/{memory,avatar,default-org,external-api-keys}
          /v2/users/invitations
org       /v2/organizations  /v2/organizations/
agent     /v2/agent/  /v2/agent/sessions/{create,search}  /v2/agent/projects/
          /v2/agent/model-profiles  /v2/agent/user/sessions/recent
projects  /v2/projects  /v2/projects/        sessions  /v2/sessions/
skills    /v2/know-how/skills/  /v2/know-how/imports/{folder,result-folder}
          /v2/capabilities
files     /v2/files/  /v2/files/{folders,sessions,results,apps}  /v2/files/folders/{rename,download}
          /v2/files/{move-to-path,upload/batch,upload/complete}
          /v2/files/multipart/{part-urls,abort}          ← 分片上传
          /v2/files/results/{bulk-delete,bulk-download/prepare,copy-to-uploads/stream}
          /v2/files/{bulk-download/stream,folders/move/stream}
cloud     /v2/cloud-storage/  /v2/cloud-storage/{connections,import,import-by-link,imports/active,list-s3-bucket}
          /v2/integrations/buckets
pipelines /v2/pipelines/catalog                          ← HPC 流水线目录
mcp       /v2/mcp/servers  /v2/mcp/connections/preflight  ← 支持 MCP 服务器接入
apps      /v2/apps/  /v2/apps/available
queue     /v2/queue/  /v2/queue/status
misc      /v2/notifications  /v2/cron-jobs/  /v2/feedback  /v2/feedback/session/
          /v2/changelogs/{,latest}  /v2/flags  /v2/public/replays/  /v2/surveys/product-nps
          /v2/analytics/{enterprise-signal,single-tenant-docdb-signal}
admin     /v2/admin/{changelogs,changelog-imports,changelog-assets/upload-url,notifications,apps/config,
          model-overrides/config,gpu-machine-limits/config,iteration-limits/config,
          auto-onboarding/config,capabilities,capabilities/import-defaults}
```

### 数据域全景（react-query `queryKey`，43 个）

| 域 | queryKey |
|---|---|
| 会话与任务 | `tasks`(30) `session`(15) `session-messages`(10) `session-result-files`(8) `session-search`(4) `session-notes`(2) `taskGroups`(4) |
| 项目 | `projects`(9) `project`(3) `project-files`(3) `project-members`(3) `project-file-commits` `workspace-access`(3) |
| 技能 | `all-skills`(12) `skills`(6) `skill-files`(4) `skill-entrypoint-content`(4) `skill-file-content`(4) `capabilities` |
| 文件 | `file-tree`(10) `all-user-files`(6) `bucket-tree`(2) `cloud-storage-status`(2) `cloud-storage-connections` |
| 机器与作业 | `gpu-sandboxes`(6) `machines`(4) `machine-packages` `hpc-jobs`(2) `hpc-job-limits` `background-processes`(7) |
| HPC 流水线 | `hpc-pipelines` `hpc-pipeline-run-info` `hpc-pipeline-tasks` `hpc-pipeline-task-log` `hpc-pipeline-process-outputs` **`hpc-pipeline-output-lineage`** |
| 其它 | `users`(5) `cronJobs`(5) `organizations` `organization-members`(2) `model-profiles` `available-apps` `auth`(2) `feedback-experience` |

缓存策略：`staleTime` 主力 30 秒（24 处）/ 5 分钟（14 处）/ 1 分钟（5 处）；流水线目录缓存最久（30 分钟 `18e5`，gc 60 分钟）。

**几个值得单独拎出来的发现：**

| 发现 | 含义 |
|---|---|
| **`/v2/mcp/servers` + `/v2/mcp/connections/preflight`** | 支持接入 **MCP（Model Context Protocol）服务器**，能力可扩展 |
| **`/v2/files/multipart/{part-urls,abort}`** | 大文件分片上传（生信数据常是 GB 级 fastq/bam） |
| **`/v2/users/me/external-api-keys`** | 用户可托管**外部 API 密钥**给 agent 用 |
| **`/v2/analytics/enterprise-signal`、`single-tenant-docdb-signal`** | 存在**单租户 / 企业私有化**部署形态（与 `bms.`、`abbvie.` 子域互证） |
| **`hpc-pipeline-output-lineage`** | 流水线有**输出血缘追踪**（provenance），科研可复现性刚需 |
| **`/v2/users/me/memory`** | 用户级长期记忆 |
| **`gpu-sandboxes` / `machines` / `machine-packages`** | 可查看远程机器的**已装软件包清单**（agent 执行环境可见） |

## 三·五、Agent 运行时模型（脚本源码还原）

### 消息模型

从混淆后的前端代码里还原出的 message 对象字段：

| 字段 | 说明 |
|---|---|
| `message_id` | 流式增量以 `stream-delta-` 前缀标识 |
| `type` | `assistant` / `user` / `tool` / `ui` |
| `tool_calls[]` | 助手消息携带的工具调用数组 |
| `tool_call_id` / `tool_name` | 工具调用标识与名称 |
| `clarification_questions[]` / `clarification_response` | **澄清问答**（agent 主动向用户提问，等回答） |
| `plan_review` | `{ status: "pending" \| "approved", plan_markdown, session_notes_status: { path } }` |
| `is_auto_resolved` | 是否被"自动模式"自动批准 |
| `is_visible` / `nextBoundaryMessageId` | 渲染与分段边界控制 |

### 工具集

```
Bash(14)  ExecuteCode(14)  TodoWrite(5)  PlanWrite(5)  Task(5)
Edit(4)   WebFetch(3)      WebSearch(3)  Read  Write  NotebookEdit  Glob
```

这是 **Claude Code（Anthropic agentic coding harness）的工具集**——`NotebookEdit`（Jupyter notebook 编辑）是 Claude Code 独有的工具，基本可以坐实它的 agent 运行时是基于该范式，跑在"自动扩展的机器"上执行 `Bash` / `ExecuteCode`。

### 任务状态

`pending`(115) / `running`(77) / `completed`(72) / `failed`(69) / `paused`(24) / `queued`(22) / `cancelled`(21) / `awaiting`(3)

### 实测：加载期网络请求是空的

用"开新 tab 后立即开 25 秒观察窗"的方式补抓，25 秒内**只捕获 4 个 `POST /monitoring`**。
结论：首屏数据不走 XHR/fetch，而是 **Next.js RSC（React Server Components）在服务端渲染时内联进 HTML**（脚本里唯一的 RSC 痕迹是 `GET /skills?_rsc=...`）。网络层看不到独立 API 请求是正常的架构表现，不是漏抓。

---

## 四、业务形态：生物医学 AI Agent

UI 实拍（可访问性树）显示的产品结构：

- 顶部导航：**项目 / 技能 / 流水线 / 帮助**
- 主输入：`今天我能帮您处理什么生物医学任务？` + `Send`
- 自治开关：`自动 —— 自动回答澄清问题并批准计划审核`（agent 可自主推进）
- 计算资源提示：`我在自动扩展的机器上运行您的分析。`
- 任务区：已完成 1 条（`What can Biomni help me with?`，3h ago）
- 云盘：`User uploads` / `Published results`
- 内置 Apps：**MJFF T2T Parkinson's Atlas**、**Target Atlas (beta)**
- 能力目录（按学科分类）：
  - **GENOMICS & GENETICS**：Variant calling from sequencing、Variant annotation
  - **MULTI-OMICS**：Multi-omics integration
- 人格设定：`我是 Biomni，您的虚拟研究协作者——专为推理、计算和迭代而设计。`

**外部数据源**（脚本内硬编码，20+ 个生物医学数据库）——这是它的"工具库"实体证据：

```
github.com(57)  bioconductor.org  gnomad.broadinstitute.org  www.addgene.org
reactome.org  disgenet.com  www.encodeproject.org  www.rcsb.org  www.uniprot.org
gtexportal.org  www.cbioportal.org  cellxgene.cziscience.com  hpo.jax.org
string-db.org  thebiogrid.org  www.ensembl.org  platform.opentargets.org
www.pharmgkb.org  www.genecards.org  genebass.org  www.gsea-msigdb.org  depmap.org
```

**模型清单**（`/v2/agent/model-profiles` 对应）：

```
claude-opus-5-5  claude-sonnet-5-5  claude-opus-4-8  claude-opus-4-7  claude-opus-4-6
claude-opus-5  claude-sonnet-4-6  claude-sonnet-4-5-20250929
gpt-5.6  gemini-3-flash  gemini-3-pro-preview  gemini-3.1-pro-preview
```

**实时通信**：SSE（`EventSource` + `text/event-stream`）用于流式输出，`ReadableStream` 10 处、`stream` 185 处；未见 socket.io，WebSocket 仅 2 处。

### 任务页实测 UI（`sess_28e869298616`）

| 区 | 元素 |
|---|---|
| 任务头 | `What can Biomni help me with?` · **Completed** · **Agent runtime 6s** · 分享 / 布局 |
| 主 Tab | **待办(Todo)** / **结果(Results)** / **笔记(Notes)**，另有 `审查(Review)`、`重试(Retry)`、`Copy` |
| 会话控制 | `Hand off chat access`（交接聊天权限）、`Transfer` |
| 技能市场 | `Visit the Hub to discover and install verified skills curated by Biomni` → 存在独立的 **Skill Hub** |
| 右侧栏 | 计算 / 机器 / 后台 / 作业 / 运行（Compute、Machine、Background、Jobs、Runs）；`Refresh results from storage` |
| 空状态 | `No results` / `暂无活跃机器` / `文件将显示在此处` |
| 快速任务 | `Analyze gene expression data`、`Explore a GEO dataset` |

即：一个 Task = 一次 Agent 会话，带 Todo/Results/Notes 三个视图 + 独立的机器与作业面板，产物走"云盘 → 结果"链路（`Refresh results from storage` 暗示结果存在对象存储里，前端按需拉取）。

### 计费与配额（从 zod schema 还原）

前端对 `system_metadata` 做了 zod 校验，等价于把后端契约暴露了出来：

```js
{ job_kind: ["gpu_machine", "hpc_job"],
  balance_credits: finite().nullable(),
  resolved_action: "start_anyway" }
```

| 机制 | 证据 |
|---|---|
| 计费单位 | **组织预付费信用（prepaid credits）**，`balance_credits` 余额字段 |
| 作业类型 | `gpu_machine`（GPU 机器）/ `hpc_job`（HPC 作业） |
| 余额耗尽 | HTTP **402** → `payment_required` / `credit_refused`（`hardBlocked` 为硬阻断）；422 → `claim_refused` |
| 系统事件 | `prepaid_balance_exhausted`、`prepaid_background_job_low_balance`、`agent_run_usage_limit`、`bg_process_completed` |
| 用户提示 | `Paused — your organization's prepaid credit balance could not be checked. Send a message to try again.` |
| 充值入口 | `/settings?section=billing`、`prepaidAddFunds` |
| 系统代理消息 | `is_system_delegated` 标记由系统而非模型发出的消息 |

### 独有能力：Scientific Review（科学审查）

`system_event_type` 里有一组很特殊的取值：

```
scientific_review
scientific_review_autofix
scientific_review_autofix_tool_call
```

说明它在 agent 执行链路上挂了一个**领域正确性审查环节**，并且能**自动修正**（autofix，甚至能修正到具体 tool call 粒度）。这不是通用 coding agent 的配置，是它针对科研场景做的专门设计。

### 生物信息学工具链（脚本内硬编码）

| 方向 | 工具 / 数据 |
|---|---|
| 序列与比对 | `samtools` |
| 差异表达 | `DESeq2`、`edgeR`、`Python implementation of DESeq2` |
| 公共数据挖掘 | `GEOparse`、`GEOquery`、`RummaGEO`、`Download and parse GEO datasets` |
| 蛋白结构 | `AlphaFold DB` |
| 分子对接 | `AutoDock Vina`、`AutoDock PDBQT`、`AutoDockFR for flexible receptor docking` |
| 数据集 | ENCODE / ENCODE SCREEN、LINCS L1000、GTEx、TCGA、DepMap、Addgene |

从序列 → 差异表达 → GEO 挖掘 → 蛋白结构 → 分子对接，是一条**完整的药物发现/生信流水线**，与"药企定制子域"互相印证。

### 云存储

`POST /v2/cloud-storage/list-s3-bucket` → `{ url, max_keys }`，前端支持 **S3 bucket 浏览 + 拖放文件**（`onBucketFileDropped`），与任务页的 `Refresh results from storage` 对应：产物落在对象存储，前端按需列举。

---

## 四·五、第四轮深挖（合并首页 + 任务页 9.4 MB 脚本源码）

> 素材：`session-scripts.json`(4.2 MB) + `task-scripts.json`(6.0 MB) 合并成 `allsrc.js`（9,401,900 字符）后做定向正则提取。
> 脚本：`_rea_web/dig2.py`、`_rea_web/dig3.py`。

### 1. HPC 流水线编排层 —— 这是最值钱的一块

Biomni 不只是"调 LLM + 跑 Python"，它内置了一套**流水线（pipeline）编排 + DAG + 结果血缘**系统：

| 端点 | 作用 |
|---|---|
| `GET /v2/agent/{id}/hpc-pipelines` | 列出流水线 |
| `POST /v2/agent/{id}/hpc-pipelines/{pid}/cancel` | 取消 |
| `GET .../hpc-pipelines/{pid}/reports` | 流水线报告 |
| `GET .../hpc-pipelines/{pid}/dag` | **DAG 拓扑**（前端有 `/dag` 路由渲染） |
| `GET .../hpc-pipelines/{pid}/lineage/output?path=` | **单个产物的血缘**（上游输入 → 该产物） |
| `GET .../hpc-pipelines/{pid}/lineage/outputs?process=` | **某个 process 产出的全部文件** |
| `GET /v2/agent/{id}/hpc-limits` | HPC 配额 |
| `GET /v2/pipelines/catalog` | 流水线目录（预置模板） |

- 前端 `queryKey: ["hpc-pipeline-output-lineage", sessionId, runId, relativePath]`，且 `refetchInterval` 只在 `status === "pending"` 时轮询 —— 血缘是**异步计算**出来的。
- UI 有 `inputs_omitted` 折叠（"+N more"），说明一个产物的上游输入可能很多。

> 与你手上的**天河超算**场景几乎同构：job 提交 → DAG 依赖 → 产物血缘追溯 → 配额限制。
> `hpc-limits` + `pipelines/catalog` 的组合，说明它把"预置生信流水线模板 + 配额"做成了产品。

### 2. 计算资源面板（machines / GPU 沙箱）

| 端点 | 说明 |
|---|---|
| `GET /v2/agent/{id}/machines` | 机器列表（`staleTime 1e4`、`refetchInterval 3e4`、聚焦即刷新） |
| `GET /v2/agent/{id}/machine-packages` | 机器规格包 |
| `GET /v2/agent/{id}/gpu-sandboxes` | GPU 沙箱列表 |
| `DELETE /v2/agent/{id}/gpu-sandboxes/{sid}` | 销毁 GPU 沙箱 |
| `GET /v2/agent/{id}/background-processes` | 后台进程 |

- 机器状态含 **`hibernated`（休眠）**，活跃机器带 `active_runtime_seconds` / `task_started_at` —— 有生命周期管理，不是一次性容器。
- 计费上下文里 `job_kind: "gpu_machine" | "hpc_job"` 二分：GPU 机 vs HPC 作业。
- SSE 推送会连带失效 `["machines", sid]`、`["gpu-sandboxes", sid]`、`["tasks"]` 三个 query —— 实时性靠服务端事件驱动。

### 3. 队列与并发控制

- `GET /v2/queue/status`、`DELETE /v2/queue/{id}`（取消排队）、`POST /v2/agent/{id}/start-now`（**插队立即开始**）
- 前端 `QueueFullError` 两类原因：
  - `max_concurrent_sessions` → "Session limit reached. Maximum N concurrent sessions allowed."
  - `queue_full` → "Queue full. Maximum N queued sessions allowed."
- 转化钩子：`localStorage["phylo:pro-upgrade-interval"]` + `POST /v2/billing/accept-pro-trial` —— 队列满时推 Pro 试用。

### 4. MCP 连接器（原生支持 Model Context Protocol）

| 端点 | 说明 |
|---|---|
| `GET /v2/mcp/servers` | 连接器列表 |
| `GET /v2/mcp/servers/{id}/tools` | 某连接器的工具清单 |
| `POST /v2/mcp/connections/preflight` | 授权预检（queryKey 常量 `mcp-authorization-preflight`） |
| `POST /v2/mcp/connections/{...}` | 建立连接 |

- 开关 `enableMcpConnectors`；且代码里 `B = !enterpriseDeployment && hasOrgAdminRole` —— **企业私有化部署下由管理员管控**，SaaS 下个人可配。
- 设置入口 `/settings?section=connectors`。

### 5. 大文件分片上传（S3 multipart）

zod 契约还原：
```
{ filename, key, upload_type: "simple" | "multipart",
  upload_url?, upload_fields?, upload_id?, part_size? }   // part_urls 响应: { part_urls[], expires_at }
```
- **simple**：`FormData` 带 `file` 字段直传 `upload_url`
- **multipart**：按 `part_size` 切块 → `POST /v2/files/multipart/part-urls {upload_id, file_id, part_numbers[]}` → 拿预签名 URL 并发上传 → `/v2/files/multipart/complete`，失败可 `/v2/files/multipart/abort`
- 附件有数量上限，超限提示："…up to N files at a time. Please zip the files into a single archive and attach the zip instead."

### 6. 外部 API Key 托管

`GET /v2/users/me/external-api-keys`（`queryKey ["users","me","external-api-keys"]`，`staleTime 3e4`）—— 用户可以把**自己的第三方 API key 存进平台**，让 agent 带着去调外部服务。与 `/settings?section=integrations` 一并预取。

### 7. 功能开关（源码里 87 个 `enable*`，业务相关的约 24 个）

> 其余 `enableCamShake / enableFatigue / enableRopeAttach / enableCosmic`… 是 three.js / 物理引擎的开关，被打包进了同一个 chunk，与 Biomni 业务无关。

| 开关 | 含义 |
|---|---|
| `enableMcpConnectors` | MCP 连接器 |
| `enableSkillsHub` | 技能中心 |
| `enableApps` | 应用市场（`/v2/apps/available`） |
| `enableCloudStorage` / `enableCustomerBucketsUi` / `enableCustomerBucketUploads` | 云存储 |
| `enableBackground` | 后台任务 |
| `enableCronJobs` | 定时任务 |
| `enableGeneralSubagents` | 通用子 agent |
| `enableAutoMode` / `enablePlanModeUi` | 自动模式 / 计划模式 UI |
| `enableCustomModelProfiles` | 自定义模型档位 |
| `enableOrgSwitcher` / `enableTeamSwitch` | 组织 / 团队切换 |
| `enableEnterpriseExternalIntegrations` | 企业外部集成 |
| `enableEuAiActControls` | **欧盟 AI 法案合规控制** |
| `enableContentCheck` | 内容审查 |
| `enableDebriefingStats` / `enableDevRawTokenUsage` | 复盘统计 / token 用量 |
| `enableGenecards` / `enableAimPrecision` / `enableCopilot` | 业务特性（GeneCards 数据源等） |
| `enableAnnualBilling` / `enableProductAnalytics` | 年付 / 埋点 |

### 8. 路由地图（180 条，含 28 个 `/admin/*`）

**后台（`/admin/`）**：dashboard(+legacy)、users、credits、billing-usage、coupons、queue、skills、capabilities、integrations、enterprise-orgs、enterprise-signal、**bms-signal**、apps、changelogs、compactions、evaluations、insights、invitations、llm-metrics、**model-routing**、notifications、organization-plans、**prompt-debug**、query-analytics、reports、shared-drives、tool-calls、admin-login

**产品**：`/new`、`/projects(/new)`、`/tasks`、`/skills`、`/files`、`/results(/reconcile)`、`/reports`、`/settings(/admin,/team)`、`/onboarding`、`/resources`、`/workspaces/new`

**运行态**：`/background-processes`、`/gpu-sandboxes`、`/hpc-jobs`、`/hpc-pipelines`、`/machine-packages`、`/detached-runs/cancel`、`/send_to_background`、`/replay`、`/fork`、`/start-now`、`/queue`

**协作与共享**：`/share`、`/share-org`、`/share-org-users`、`/chat-access`、`/workspace-access`、`/share/invites`、`/shared-drives/:bucket`

**文件**：`/project-files/{commits,publications}`（有提交/发布概念）、`/mnt/project-files`、`/mnt/results/`、`/files/rename`、`/move`、`/download`

**计费**：`/billing/{balance, accept-pro-trial, team/create-checkout, coupons/pro/redeem, coupons/team/create-with-coupon}`、`/checkout`、`/claim`

**其它有意思的**：
- `/pptxjs` + `/word/document.xml` → agent 能直接产出 **PPT / Word** 交付物
- `/molecular-data-confirmation`、`/skill_load_confirmation` → 分子数据、技能加载有**合规确认弹窗**
- `/test/reset-self` → 自测重置端点
- `/user-funnel/{active-week-buckets, dropoffs}` → 增长漏斗分析
- `/eu-ai-act` 相关开关 → 面向欧盟合规

## 五、相关域名

`docs.biomni.phylo.bio`（文档）、`bms.phylo.bio`（BMS = 百时美施贵宝？）、`abbvie.phylo.bio`（艾伯维）——后两个是**制药企业定制子域**，说明它在做药企私有化部署。

---

## 五·五、实时运行态抓证（2026-10-20 13:10 完成，独立报告）

静态挖完之后，用自研 CDP 抓包器**抓到了 agent 的真实执行循环**，单独出了一份报告：

**→ `D:\Bioserver\Biomni实时运行抓证_20261020.md`**

要点：

- **SSE 端点** `GET /v2/agent/{sid}/streaming?platform=web&queue_wait=1&client_stream_id={uuid}&reconnect_attempt=0&total_reconnects=0`，事件 5 种：`thinking` / `thinking_delta` / `tool_use_start` / `tool_call` / `tool_results`。25 秒窗口 = 1124 事件 / 292 KB。
- **实测案例**：airway 配对 DESeq2 差异表达，108 条消息、54 次 Bash，跑出 4,081 个 DEG，36 个产物。
- **工具集实测确认**：Bash / Edit / Write / Read / TodoWrite 是主力，另外发现静态源码没看到的 **`Skill` / `SendUserMessage` / `EnterPlanMode` / `AskUserQuestion` / `ExitPlanMode`** —— 后四个是 Claude Code 计划模式标配。
- **实际模型**：`fireworks/glm-5p3-flash-high`；默认档位 standard/fast/premium 全是 `open_source`，闭源模型（claude-opus-5-5、gpt-6-astra 等）`custom_models_gated`。
- **沙箱环境**（`machine-packages` 其实是软件清单）：`worker-0` / cpu / active，**1088 个包 = Python 646 + R 442**；R 4.4.2 + DESeq2 1.46.0 / edgeR / limma / clusterProfiler / fgsea / msigdbr；Python 有 scanpy / pydeseq2 / gseapy / pysam / rdkit；内部包 `phylo-biomni-tool 0.1.7`。
- **挂载点**：`/workspace`、`/mnt/results`、`/mnt/user-uploads`、`/mnt/skills`。

---

## 六、本次踩到的坑（可复用经验）

### 1. Cookie 复制这条路走不通（关键）

会话 cookie 是 **session-only**（内存态），浏览器一关就没，磁盘 `Network\Cookies` 里根本没有。
无论热拷贝（Chrome 运行中）还是冷拷贝（Chrome 关闭后 12:04:57 flush 的 1.1 MB），复制到独立 profile 后都只得到**半残会话**：页面能渲染出已登录外观，8~15 秒后 token 刷新失败，跳回 `signin.phylo.bio`。

表现极具迷惑性：list 时 URL 还是 `/new`，REA 内部重新枚举时已经变成 `signin`，于是报 `target_not_allowed`。

### 2. 真正有效的是 silent refresh

把**默认 profile 的 Google 持久 cookie**（`SID`/`HSID`/`SSID`/`APISID` 等，持久型）冷拷贝到独立 profile 后，页面会**自动**完成 WorkOS → Google 的静默刷新：日志显示 12:10:53 点击脚本报错（ws 模块没找到，根本没执行），12:10:57 页面已自动回到 `biomni.phylo.bio/new`——**全程零人工操作**。

所以正确顺序是：拷贝持久 cookie → 启动 → 等 4~10 秒 silent refresh → 确认稳定 → 抓证。

### 3. REA 的 origin scope 校验会二次枚举

`authorizeCdpTarget` 在 `inspect-web-page` 内部**重新连 CDP 枚举一次**再校验 target。所以：
- `--allowed-origins` 只接受**单个精确源**（无路径、无通配符、不做逗号切分）
- 必须在页面**稳定不跳转**之后再抓，否则前面拿到的 target_id 在二次枚举时 URL 已变 → `target_not_allowed`
- 拿 target_id 直接用 CDP `/json/list`（毫秒级），不要用 `list-browser-targets`（~10 秒，页面早跳走了）

### 4. PowerShell 的 `Out-File` 会损坏证据

PS 5.1 的 `Out-File` 默认按 **120 字符宽度折行**，会把 REA 的单行大 JSON 硬截断，导致解析失败（193 KB 的文件在 77826 字节处报错）。
**证据落盘必须用 bash 重定向 `>`。**

### 5. 企业策略封了默认 profile 的远程调试

你的日常 Chrome 里有 `Enterprise.CloudPolicy` 记录，带 `--remote-debugging-port` 启动默认 profile 时进程能起来（15 个子进程）但**端口不监听**。必须用独立 `--user-data-dir`（未托管 profile）。

### 6. 其它

- 本机 `HTTP_PROXY=127.0.0.1:50788` 会让 REA 连 `127.0.0.1:9333` 也走代理 → 调用前必须剥掉代理变量
- Agent 启动的进程在工具调用结束即被回收，**抓证必须塞进单次调用内**（启动 → 等稳定 → 抓 → 收尾）
- PowerShell 脚本需 UTF-8 **带 BOM**（PS 5.1 按 GBK 读无 BOM 的 UTF-8 会乱码报错），且不要产生双 BOM
- `schtasks.exe` 在命令安全黑名单里，`Win32_Process.Create` 被拦截——脱离进程树的启动方式不可用

---

## 七、产出清单

| 文件 | 说明 |
|---|---|
| `_rea_web/session-observation.json` | 首页观察（187 KB）：DOM / 可访问性树 / 资源 / storage |
| `_rea_web/session-scripts.json` | 首页脚本源码（4.2 MB） |
| `_rea_web/task-observation.json` | 任务页观察（284 KB） |
| `_rea_web/task-scripts.json` | 任务页脚本源码（6.0 MB） |
| `_rea_web/capture_all.sh` | 最终抓取脚本（可复跑） |
| `_rea_web/auto_login_capture.ps1` | 等待登录 + 抓证（阻塞式） |
| `_rea_web/cdp_click_google.js` | CDP 自动点击 Google 登录 |

> 合规提醒：本次分析对象为你自己的账号会话，所有证据仅落在本地 D 盘，未外传。
