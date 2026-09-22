# 智生云算技术栈审计与 Go 重写计划

- **地位**：现状审计 + 迁移提案。本文不改产品运行时代码，也不宣布已经用 Go 替换任何服务。
- **基线**：`main` @ `6309727`（`feat(agent): let 智生 read the user's uploaded data, and lock threads per user`）。版本取自根目录 `package.json` / `package-lock.json` 的**已解析版本**、`integrations/biogenius/requirements.txt`、`prisma/schema.prisma`、`scripts/biogenius-gateway.sh`。`package.json` 里的 `^` 范围只作对照。
- **范围**：仓库根产品（`src/`、`prisma/`、`cli/`、`scripts/`、`integrations/biogenius/`、`deploy/`、`vendor/biogenius` 的运行时引用、`upstream/` 的索引用途）。`upstream/biomaster/BioMaster/` 自带的 monorepo **不是**智生云算控制面。
- **方法**：按入口追到函数。复杂轨道结算以 `src/lib/hpc/jobs.ts` 的 `syncJob` / `finalizeTerminalJob` 为准，不以旧文档为准。

产品包名 `zhisheng-yun-suan`，版本 `0.1.0`。工作台端口 **43127**，BioGenius 网关端口 **43128**。

---

## Part A — 现状（as-is）

### A.0 架构

浏览器只打 Next。确认后的短路径作业由 Next 进程里的适配器执行；复杂轨道（`biogenius-v1`，或带 `chainSteps` 的编排 hub）由 Next 调本机 Python 网关。天河登录节点上的 agent **只出站拉取**，不在登录节点监听端口。分析镜像（scanpy / R）与控制面分开，compose 不负责把 Next 或网关拉起来。

```mermaid
flowchart LR
  subgraph browser [Browser]
    UI["Next.js UI :43127"]
  end

  subgraph next [Next.js process]
    API["App Router /api/*"]
    Prisma["Prisma 5 + SQLite file"]
    Adapters["HpcAdapter\nlocal | mock | tianhe-yh | hpc-agent | biogenius"]
    Worker["biogenius-worker.ts\npoll syncJob"]
  end

  subgraph py [Python sidecar]
    GW["uvicorn gateway:app :43128"]
    Agents["vendor BioGenius\nPlan / Execute / Debug / Check"]
    Chroma["Chroma on disk"]
    Mem["JOBS dict in memory"]
  end

  subgraph side [Side processes]
    CLI["cli/biogenius.ts\ncli/ai-ops.ts"]
    HPC["deploy/hpc-agent\npull HTTPS + yhbatch"]
    Img["deploy/sc-spatial-tme\nsc-base / sc-r / spatial-r / ngs-cli"]
  end

  UI --> API
  CLI --> API
  API --> Prisma
  API --> Adapters
  Worker --> API
  Adapters -->|"X-BioGenius-Gateway-Token"| GW
  GW --> Agents
  Agents --> Chroma
  GW --> Mem
  HPC -->|"claim / status / upload"| API
  HPC --> Img
```

### A.1 前端

| 项 | 已解析版本 | 出处 |
| --- | --- | --- |
| Next.js | **16.3.4**（`package.json` 钉死，非 `^`） | App Router，源码在 `src/app/` |
| React / React DOM | **19.2.8** | |
| TypeScript | **5.9.3** | `tsconfig.json`：`jsx: react-jsx`，`strict` |
| Tailwind CSS | **4.3.3** | `@tailwindcss/postcss`，`postcss.config.mjs`，无 `tailwind.config.js` |
| HeroUI | `@heroui/react` **3.2.5**、`@heroui/styles` **3.2.5** | 登录 / 工作台外壳 |
| shadcn CLI | **4.21.0** | `components.json`：`style: base-nova`，`rsc: true`，图标 `lucide` |
| Base UI | `@base-ui/react` **1.8.0** | `src/components/ui/*` 的 button / dialog / tabs / input |
| 其它 UI | `lucide-react` 1.41.0、`next-themes` 0.4.6、`sonner` 2.0.8、`class-variance-authority` 0.7.1、`tailwind-merge` 3.6.0、`react-aria-components` 1.21.1、`react-markdown` 10.1.0 | |
| 校验 | `zod` **4.5.4** | |
| ESLint | 9.39.5 + `eslint-config-next` 16.3.4 | |

端口与绑定：

- `npm run dev` / `npm start`：`next dev|start --port 43127 --hostname 0.0.0.0`
- `next.config.ts`：`allowedDevOrigins` 含 `127.0.0.1` 与 `localhost`；`serverExternalPackages` 含 `unpdf`、`xlsx`、`mammoth`
- 产品树里**没有** `src/middleware.ts`。登录靠页面里 `GET /api/auth/me`，未登录再转到 `/login`

页面（`src/app`）：

| 路由 | 作用 |
| --- | --- |
| `/` | `Workbench`：左对话、中计划与文件、右任务 |
| `/login`、`/register` | 手机号 + 密码；短信按 `SMS_REQUIRED` |
| `/wallet`、`/invoices` | 充值沙箱、发票申请 |
| `/jobs/[id]` | 单任务 |
| `/ops` 及 customers / invoices / ledgers / jobs / reviews | 运维；独立管理员会话 |

工作台对话（`src/lib/agent/engine.ts`，基线已含 memory 与 data tools）：

- 路由与是否起草计划仍是规则 / retrieve / `decomposeQuery`，不是让模型自由选 SKU
- 文案走 DeepSeek 兼容的 `POST {DEEPSEEK_BASE_URL}/chat/completions`（默认 `https://api.deepseek.com`，模型 `deepseek-chat`）
- 同一会话回放最多 12 条、总预算 6000 字（`src/lib/agent/history.ts`）
- 只读工具 `list_uploaded_files`、`read_uploaded_table`（`src/lib/agent/data-tools.ts`）：只能读当前用户 `ProjectFile`，前缀最多 256 KiB
- 数据体检摘要另走 Vercel AI SDK：`generateText`（`ai` **7.0.93**）+ `createOpenAI`（`@ai-sdk/openai` **4.0.60**），基址同样指到 DeepSeek（`src/lib/data/summarize.ts`）
- 主对话路径**没有**用 AI SDK，依赖在 lockfile 里是因为体检摘要和 `upstream/biomaster` 快照

### A.2 Next 里的后端

Next 同时是 UI 和全部业务 API。没有独立的 Node 业务服务。

#### API 路由（`src/app/api/**/route.ts`，60 个）

| 组 | 路径 |
| --- | --- |
| 会话 | `/api/auth/login` `register` `logout` `me` `sms` |
| 计划 / 任务 | `/api/plans`、`/api/plans/[id]/confirm`、`/api/jobs`、`/api/jobs/[id]`、`download`、`postmortem` |
| 对话 | `/api/chat`、`/api/chat/stream` |
| 文件 | `/api/files`、`/api/files/[id]`、`/api/files/[...path]`、`/api/files/inspect`、`/api/uploads/init`、`/api/uploads/[id]/parts/[n]`、`/api/uploads/[id]/complete`、`/api/object-store/put` |
| 数据 | `/api/projects`、`/api/datasets`、`/api/datasets/[id]` |
| 钱包 / 支付 / 发票 | `/api/wallet`、`/api/payments`、`/api/payments/[id]/complete`、`/api/payments/notify/[channel]`、`/api/invoices` 与 profiles / requests |
| 运维 | `/api/ops` 登录与 jobs / customers / invoices / ledgers；`/api/ops/ai/*`（propose / review / apply） |
| HPC agent | `/api/agents/claim`、`/api/agents/jobs/[id]/status`、`upload`、`/api/agents/metrics` |
| 目录索引 | `/api/bioskills`、`/api/openclaw-coverage` |

目录价格不经过独立 REST。69 个 live SKU 在进程内：`CORE_PIPELINES`（`catalog.ts`）+ `UPSTREAM_PROJECTS` + `INDEPENDENT_PROJECTS`。`COMING_SOON` 为空数组。成熟度：`demo`（plot、bulk counts）、`local-fastq`、`hybrid`、`stub`。生产默认拒绝未接线的 stub/hybrid（`productionComputeWired` 只放行 demo、local-fastq、`biogenius-v1`）。

#### Prisma 5.22.0 + SQLite

- `datasource db { provider = "sqlite"; url = env("DATABASE_URL") }`
- 默认 `DATABASE_URL="file:./dev.db"`（相对 `prisma/`，gitignore）
- 客户端：`src/lib/db.ts` 单例 `PrismaClient`；开发环境挂在 `globalThis`
- 迁移方式是 `prisma db push`，仓库里没有 `prisma/migrations/`
- 测试各自一个 sqlite 文件（`prisma/*.db`），`npm test` 强制 `--test-concurrency=1`

钱与任务相关模型：`User`、`Session`、`SmsChallenge`、`UserWallet`（`availableFen` / `frozenFen`）、`WalletLedger`（要求追加写）、`TaskBill`（与 `Job` 1:1）、`RechargeOrder`、`PaymentOrder`、`Invoice*`、`AnalysisPlan`、`Job`（含 `workerLease*` 与 `agentLease*`）、`Dataset` / `DatasetObject`、`UploadSession`、`ParamTune`。金额单位是 **fen**，`1 积分 = 100 fen`（`src/lib/money.ts`）。核时 `FEN_PER_CORE_HOUR = 5`。

#### 会话

实现在 `src/lib/auth.ts`：

| 通道 | 存储 | TTL |
| --- | --- | --- |
| 用户 | cookie `zs_session`（HttpOnly, SameSite=Lax）**以及** `localStorage` 的 `zs_token`，请求头 `X-Auth-Token` / `Authorization: Bearer` | 7 天 |
| 用户 id 头 | `X-User-Id` 必须与 session 行一致，否则拒绝 | |
| 运维浏览器 | cookie `zs_ops` | 12 小时 |
| AI-ops CLI | 头 `x-ops-cli-token`，表 `OpsSession` | 2 小时 |

口令是 scrypt（`salt:hash`）。session 只存 SHA-256。`requireUserId` **不会**在空 token 时落到 `user-demo`。演示号 `13800138000` / `demo1234` 走正常登录，seed 用 `recharge(20000)` 写成 200 积分。注册赠送仍是直接 `availableFen: 5000`，**不写** `WalletLedger`。

运维变更是 propose → approve → apply（`OpsChangeRequest`），敏感动作要 reason 和 approval token。

#### 计费

`src/lib/billing/wallet.ts`：

- `freezeForJob`：`updateMany` 要求 `availableFen >= need`，再写 `TaskBill(status=running)` 和 ledger `kind=freeze`
- `settleBill`：`charge = min(actualFen, frozenFen)`，剩余解冻回 available。溢出**不再**从 available 扣。已 `settled` 则幂等返回
- `forfeitBill`：同样只动冻结额，不把 available 打成 0
- `POST /api/wallet` 返回 **410**。入账走支付单（微信 / 支付宝 / 企微 / 云闪付）。默认 `PAYMENT_SANDBOX=1`、`LIVE_PAYMENTS=0`，沙箱 HMAC notify 可以入账

冻结额 = 流程价 + 缓冲核时 + token 估价（确认时 token 估价 15 fen）。看门狗 `tickWatchdog` 的累计是核时 + `tokenFen`，**不含流程价**。

`GET /api/jobs` 会 `tickWatchdog()` **不带 userId**，一次列表请求会扫全站 `queued|running|staging_out`。

#### 复杂轨道结算（核对结论）

`usesStepOrchestration`（`src/lib/workflow/stages.ts`）为真的 SKU：`biogenius-v1`、`ngs-analysis-v1`、`spatial-agent-v1`、`st-agent-v1`、`tme-immune-v1`。

适配器选择（`confirmAndSubmit`）：

- `biogenius-v1`，或「编排 hub **且** `params.chainSteps` 非空」→ 适配器强制 `biogenius`，走 `advanceBiogeniusOrchestration`（`/confirm` → 逐步 `/execute-step` `/debug` `/check`）
- 目录里点选上述 hub **但没有** `chainSteps` → 走 `HPC_ADAPTER`（默认 `local`）的短路径 stub，不进网关
- `scrna-seq-v1` 即使 params 里有 `chainSteps` 也不进网关（`usesStepOrchestration` 为假）
- 环境变量 `BIOGENIUS_AGENT_PIPELINES` 命中 → `hpc-agent`

**旧缺口**（2026-09-18 深潜记录，当时 `syncJob` 在 `advanceBiogeniusOrchestration` 之后直接 return）：复杂轨道把 Job 标成 `completed` / `failed` 后不调用 `settleBill`，冻结停在 `frozenFen`。

**当前 `main`：这条主路径已经接上结算。** `705b813` 增加 `finalizeTerminalJob`。`syncJob` 在两类时机调用它：

1. 读到 Job 已是 `completed|failed|paused_forfeit|cancelled` 且账单仍是 `running`
2. 编排分支抢到 `workerLease`、推进一阶段之后，状态变为 `completed|failed|cancelled`

`finalizeTerminalJob` 对完成态计 `核时 + tokenFen + pipelinePriceFen`，对失败/取消计 `核时 + tokenFen`，然后 `settleBill`。短路径（local / mock / tianhe / 非编排 biogenius adapter）在 `adapter.status` 终态处另行 `settleBill`。

因此：**不能再把「复杂轨道完成永不结算」写成当前缺陷。** 仍要在 P1 当成回归硬条件，因为现有 `tests/biogenius-demo-flow.test.ts` 只断言 `status===completed`，**不断言** `TaskBill.status===settled`。

残留窗口（P1 要收口，不是「终态永不结算」）：

1. `advanceBiogeniusOrchestration` / `failJob` 自己不碰钱包，只靠随后的 `syncJob`。
2. `confirmAndSubmit` 在编排返回后**无条件**把 Job 写成 `status=running`。若确认过程中单步已经跑到终态，这次 UPDATE 会把它盖回 `running`，结算推迟到下一次 `syncJob`（右栏轮询或 `biogenius-worker`）。进程若停在这两步之间，冻结要等下次拉状态。
3. 租约没抢到时编排分支直接 return，不结算。这是对的：当时还不是终态。
4. 网关 `JOBS` 在内存里。网关重启后逐步状态丢、PLAN 文件还在盘上，Next 侧 Job 可能停在 `running`。看门狗只在「核时+token ≥ 冻结额」时熔断，而冻结额含流程价，`biogenius-v1` 默认约 **867 fen**（流程价 800 + 缓冲核时 52 + token 15），熔断很慢。取消只结 `tokenFen`。

短路径与 README 的差别：README 写「多退少补」。实现是多退，**少补已关闭**（溢出不扣 available）。Go 迁移要复制这个实现，不要按 README 的「少补」做。

### A.3 Python BioGenius 网关

| 项 | 版本 / 事实 |
| --- | --- |
| 启动 | `npm run biogenius:gateway` → `scripts/biogenius-gateway.sh` |
| 进程 | `python -m uvicorn gateway:app`，模块 `integrations/biogenius/gateway.py` |
| 绑定 | 默认 `127.0.0.1:43128`（`BIOGENIUS_GATEWAY_HOST` / `BIOGENIUS_GATEWAY_PORT`） |
| FastAPI / Starlette / uvicorn | requirements 钉 `fastapi==0.115.11`、`uvicorn==0.34.0`（脚本安装的是 `integrations/biogenius/requirements.txt`：`fastapi>=0.115.0`、`uvicorn>=0.34.0`，其余关键库钉死） |
| LangChain | `langchain==0.3.20`、`langchain-core==0.3.45`、`langchain-openai==0.3.8`、`langchain-community==0.3.19`、`langchain-chroma==0.2.2` |
| LangGraph | `langgraph==0.3.11`、`langgraph-checkpoint-sqlite==2.0.6`（`vendor/biogenius/agents/ToolAgent.py` import `SqliteSaver`） |
| Chroma | `chromadb==0.6.3`。网关注入 `HashingEmbeddings`，避免走 embedding API。目录 `vendor/biogenius/chroma_db*`（gitignore） |
| OpenAI SDK | `openai==1.66.3` |
| Pydantic | `pydantic==2.10.6` |
| 其它运行时 | `numpy==1.26.4`、`matplotlib==3.10.1`（在 vendor 全量 pin 里；集成 requirements 用下界） |

`vendor/biogenius/requirements.txt` 是上游论文环境的**全量 pin**（含 PySide6 6.8.2）。网关脚本**不**安装这份文件，只安装 `integrations/biogenius/requirements.txt`。venv 位置：`vendor/biogenius/.venv`。缺 `python3-venv` 时脚本直接退出。

鉴权：除 `GET /health` 外，每个路径（含 `/docs`）都要头 `X-BioGenius-Gateway-Token`，与 `BIOGENIUS_GATEWAY_TOKEN` 常量时间比较。token 为空则网关拒绝启动；Next 客户端（`src/lib/biogenius/client.ts`）在非 `BIOGENIUS_GATEWAY_TEST_MODE=1` 时拒绝调用。`workDir` 必须落在 `BIOGENIUS_WORK_DIR_ROOTS` 下。

HTTP 面（`gateway.py`，FastAPI `version="0.2.0"`）：

| 方法 | 路径 | 谁调用 |
| --- | --- | --- |
| GET | `/health` | 探活，无 token |
| POST | `/plan` | 对话起草；确认时若还没有 taskId。有 `chainSteps` 则模板 PLAN，不调 LLM |
| POST | `/confirm` | 编排第一步 |
| POST | `/execute-step` | 当前步 Execute |
| POST | `/debug` | Debug |
| POST | `/check` | Check；失败则禁止 REPORT |
| POST | `/execute` | `biogeniusAdapter.submit` 的融合路径；主路径逐步编排不走它 |
| GET | `/jobs/{task_id}` | 状态 |
| POST | `/jobs/{task_id}/stop` | 取消（只改内存） |

任务表是模块级 `JOBS: dict`，配 `threading.Lock`。PLAN / 步骤 JSON 落在 `vendor/biogenius/output/`。

LLM 执行面：`vendor/biogenius/agents/BioGenius.py` 在 EXECUTE 路径把模型给出的 shell 写成 `.sh`，再 `subprocess.run(["bash", shell_script_path])`。这是本机 bash，不是容器，也不是天河。无 key 时 `useDemoData` 走 Class-1 模板（`plot-agent-v1` + `enrichment-v1`），不调 LLM。

网关是常驻进程。README 写明不能放上 Vercel Serverless。Next 用 `BIOGENIUS_GATEWAY`（默认 `http://127.0.0.1:43128`）。

### A.4 CLI、worker、HPC 适配器

CLI 都是 `tsx` **4.23.13** 直接跑 TypeScript，没有单独打包：

| 脚本 | 文件 | 行为 |
| --- | --- | --- |
| `npm run biogenius` | `cli/biogenius.ts` | 登录后把 token 写到 `~/.biogenius/config.json`。子命令：dataset create / register-path、`sync` 流式 PUT。默认 API `http://127.0.0.1:43127` |
| `npm run ai-ops` | `cli/ai-ops.ts` | 超管 propose → review → apply。token 在 `~/.biogenius/ops.json`（mode 0600） |
| `npm run biogenius:worker` | `scripts/biogenius-worker.ts` | 每 `BIOGENIUS_WORKER_POLL_MS`（默认 5000）拉 `adapter=biogenius` 且 `queued\|running` 的 Job，默认 `BATCH_SIZE=1`，调 `syncJob` |
| `npm run bioskills:index` | `scripts/build-bioskills-index.ts` | 扫 bioskills 树写 `data/bioskills-index.json` |
| `npm run tianhe:smoke` | `scripts/tianhe-yh-smoke.ts` | 现场冒烟；真正 `yhbatch` 要 `TIANHE_SMOKE_SUBMIT=1` |

`getAdapter`（`src/lib/hpc/adapter.ts`）五选一，默认 `HPC_ADAPTER=local`：

| 名 | 实现 | 状态放哪 |
| --- | --- | --- |
| `local` | `src/lib/hpc/local.ts`。Plot / Bulk counts / FASTQ QC-lite / 其余 `runPipelineStub` | 进程内 `Map` + `Job.adapterStatus` 快照。重启后若快照仍是 `running`，`status()` 改报 **failed**（文案写明不是天河） |
| `mock` | `src/lib/hpc/mock.ts` | 同样是内存 `Map` + 快照。短延时后 completed，`syncJob` 再补跑夹具 |
| `biogenius` | `src/lib/hpc/biogenius.ts` | 转发网关。编排主路径多数时候不经过 `adapter.submit`，而走 `advanceBiogeniusOrchestration` |
| `tianhe-yh` | `src/lib/hpc/tianhe.ts` + `his.ts` + `gateway.ts` | 用 `child_process` 调系统 `ssh` / `scp`。有口令时依赖 `sshpass` 或 `SSH_ASKPASS`。HIS 未配齐抛 `HisAccountNotProvisionedError`；探测失败抛 `HisGatewayNotConnectedError`。**不发明 `yh-` id**。`.env.example` 禁止在 Vercel 上设 `HPC_ADAPTER=tianhe-yh` |
| `hpc-agent` | `src/lib/hpc/agent.ts` | `submit` 只写 `externalId=agent-{jobId}` 并保持 `queued`。真正的 `yhbatch` 在登录节点上的 `deploy/hpc-agent/biogenius_hpc_agent.py`：只出站 HTTPS claim / status / upload，不监听端口。dry-run 完成 `settleBill(0)` |

队列白名单、`MAX_RUNNING_PER_USER`（天河更紧）、scratch 默认 `/vol8/home/...` 见 `src/lib/hpc/his.ts` 与 `.env.example`。

`deploy/sc-spatial-tme/docker-compose.yml` 是分析环境（`sc-base`、`sc-r`、`spatial-r`、`ngs-cli`，可选 profile `biomni` / `gpu`），**不是**控制面镜像。仓库根没有 Next 或网关的 Dockerfile。

### A.5 Vendor / upstream：运行时还是索引

| 树 | 角色 |
| --- | --- |
| `integrations/biogenius/` | **产品运行时**。网关、门禁 `gates.py`、`step_runner.py`、`delivery.py`、`hash_embeddings.py` |
| `vendor/biogenius/` | **产品运行时依赖的上游智能体**。网关 `sys.path` 插入此目录并 `import agents.BioGenius`。RAG、PLAN JSON、bash 执行都在这里。论文环境 pin 与 PySide GUI **不是**网关启动所装的集合 |
| `upstream/biomni/` | **索引 / 对照**。`src/lib/pipelines/upstream-map.ts` 登记约 224 条 `biomni-tool`，领域顺序对齐 `upstream/biomni/biomni/utils.py`。Next 与网关都不 import 这个包。`pyproject.toml`：`requires-python >=3.11`，依赖声明只有 pydantic / langchain / python-dotenv |
| `upstream/biomaster/` | **索引 / SOP 快照**。约 185 条 `biomaster-skill`。`src/lib/pipelines/bioskills.ts` 把 `upstream/biomaster/.opencode/bioskills` 当检索树，记录上 `executable: false`、`role: "index"`，执行必须落到绑定的 `pipelineId`。其中的 BioMaster（Next/Bun/Effect）应用不参与智生进程 |
| `data/demo/biomni/` | 演示输入片段，`useDemoData` 时拷进 job 的 `in/` |

### A.6 长处、债务、运行风险

**已经成立、Go 迁移要原样保住的行为**

- 未确认不冻结；确认用 CAS 把计划从 `draft` 推到 `confirming`
- 冻结用条件更新，避免并发把 available 扣成负数
- 账本追加写；结算与熔断都不把 available 清零；溢出不从 available 补扣
- 用户 API 缺 session 即 401；运维会话与用户会话分开；网关除 `/health` 外 fail-closed
- 天河与 HPC agent 不伪造集群 id；dry-run 不计费；交付缺 `REPORT.md` / `MANIFEST.tsv`（stub/hybrid）不能当成功结算
- 生产默认不卖未接线 SKU
- 编排用 `workerLeaseUntil` 串行一阶段，worker 崩溃后租约过期可续

**债务（按控制面迁移的相关性）**

| 风险 | 现在的样子 | 迁移时怎么对待 |
| --- | --- | --- |
| SQLite 单文件 | 控制面、测试、LangGraph checkpoint 都是本地文件。`db push` 无迁移史 | P0 演示可继续；多进程 worker 上线前换 Postgres |
| 适配器内存 `Map` | `local` / `mock` 的 runner 活在 Next 进程里，重启把 running 打成 failed | Go worker 用持久化状态机，不要把「重启即失败」再写进新默认值，除非显式兼容旧语义并加测试 |
| 网关 `JOBS` dict | 重启丢 confirm / 步骤内存态 | P0–P4 **不**把这份字典搬进 Go。续跑仍以磁盘 PLAN + Next/Go 侧 `workflowMetaJson` 为准，并在计划里单列「网关重启」用例 |
| LLM shell | vendor agent `subprocess.run(["bash", ...])` | 保持在 Python sidecar。Go 不复制这段执行器 |
| 复杂轨道结算窗口 | 主路径已接 `finalizeTerminalJob`；确认后的状态覆盖、以及网关重启导致的长期 `running`，仍可能让冻结多停一轮 | P1 出口：终态账单必须 `settled`，并有回归测试 |
| 看门狗扫全站 | 每个用户的 `GET /api/jobs` 都推动**所有**用户的运行中任务，并对每个 externalId 调 `adapter.status` | Go 里改成独立 poller + 租约，列表接口只读 |
| 双通道 token | HttpOnly cookie 之外，`localStorage` 里的 `zs_token` 会放进 `X-Auth-Token` | P1 继续接受两种凭证以便 UI 不改；新会话以 cookie 为主，文档标明 localStorage 可被 XSS 读走 |
| 注册赠送无流水 | `availableFen: 5000` 直接写入 | 迁钱包时补一条 ledger，或明确这是赠送例外并在对账里单列 |
| README「少补」过时 | 代码不扣 available 溢出 | 以 `settleBill` 为准写 OpenAPI 例子 |
| 无控制面镜像 | 上线步骤是 npm + 一条 bash + 可选分析 compose | Go 的交付物是单个静态二进制，用来补这个洞，而不是先给 Next 写 Dockerfile |
| 目录在 TypeScript 常量里 | 69 SKU 的价格、成熟度、交付文件名没有独立 API | P0 用快照 JSON 做读 API，禁止在 Go 里手抄一份会漂的价目 |

---

## Part B — Go 重写计划（提案）

### B.1 不在第一天替换的东西

第一天的目标是把**控制面**从 Next 进程里拆出去：会话、钱包、目录读、作业编排、HPC 适配器。浏览器仍是现在的 Next 工作台。Plan / Execute / Debug / Check 仍是 `uvicorn` sidecar。

明确不在本计划的实施范围内：用 Go 重写 React 工作台、用 Go 重写 LangChain agent、把 Chroma 换成 Go 向量库、把 `deploy/sc-spatial-tme` 的 R/Python 镜像改写成 Go。

### B.2 为什么控制面用 Go

- **作业轮询是长期并发，不是请求-响应。** 今天推进编排靠右栏约 2.5s 的 `GET /api/jobs`（还会扫全站）加上默认 batch=1 的 `biogenius-worker`。Go 可以用一组受 `workerLease` 约束的 goroutine 做 poller，列表 API 不再承担调度。
- **现场控制面要单文件部署。** 天河侧现在是「Next 持有 SSH 子进程」或「登录节点上的 Python pull agent」。控制面做成一个静态二进制后，现场机器不必装 Node、Prisma engine 和 `node_modules`。SSH 用 `golang.org/x/crypto/ssh`，不再依赖系统 `ssh` 与 `sshpass`。登录节点上的 agent **继续只出站**，不在登录节点上开 gRPC 端口。
- **钱与状态需要一个写者。** SQLite 加 Prisma 在单进程演示里够用。多个 poller 同时 `settleBill` 时，Postgres 的行锁与 `SERIALIZABLE`（或明确的 `SELECT … FOR UPDATE`）比多进程抢一个 sqlite 文件清楚。费用上，常驻的小二进制比「为了 poller 而一直开着 `next start`」更适合自管 VM。
- **边界已经在 TypeScript 里画好了。** `HpcAdapter`、`freezeForJob` / `settleBill` / `forfeitBill`、网关 HTTP 都是窄接口。Go 先做这些窄接口的第二个实现，用现有 `tests/*.test.ts` 当对照，而不是重写智生的句子和检索。

Go 工具链以落地当周的稳定版为准（2026-09 这一档是 1.25/1.26）。`go.mod` 钉 `toolchain`。不要为了「Go 更快」去重写 LLM 循环。

### B.3 目标形状

```mermaid
flowchart LR
  UI["Next.js 工作台\n:43127 保持"]
  Go["biogeniusd\n单二进制"]
  PG["Postgres\nP0 演示可用 SQLite"]
  Py["Python 网关\n:43128 保持"]
  Agent["登录节点 pull agent\nHTTPS"]

  UI -->|"HTTP JSON\ncookie / X-Auth-Token"| Go
  Go --> PG
  Go -->|"现有网关协议\nX-BioGenius-Gateway-Token"| Py
  Agent -->|"/api/agents/*"| Go
```

一个模块、一个二进制 `biogeniusd`，用子命令区分进程角色，避免第一天就拆成四个要一起升级的服务：

| 子命令 | 职责 |
| --- | --- |
| `biogeniusd serve` | 对 UI / CLI 的 HTTP API（鉴权、目录、钱包、计划、作业、agent 入站） |
| `biogeniusd worker` | 编排 poller、local/mock 执行、tianhe **stub**（P2）。与 `serve` 可以是同一进程里的 goroutine；多副本时靠租约，不靠「谁先扫到」 |
| `biogeniusd migrate` | schema |

进程内用 Go interface，不在 `serve` 与 `worker` 之间先上 gRPC。浏览器和现有 CLI 已经是 JSON。**对外契约用 HTTP + OpenAPI 3**，由 `oapi-codegen`（或等价生成器）生成服务端 stub 与 TypeScript 客户端。等 HPC worker 真的要跑在另一台机器上时，再把 `internal/hpc` 的接口抽成 gRPC；天河登录节点仍走今天的 pull HTTPS，不改成入站 RPC。

Python sidecar 的 URL、token 头、路径保持不变。Go 的 `internal/biogeniusclient` 是现在 `src/lib/biogenius/client.ts` 的移植，不是新协议。

数据：

- 目标库是 Postgres（`pgx`）。状态字段继续用字符串，与 Prisma 的 SQLite 文本列对齐，避免第一天引入一套只存在于 Go 的 enum 迁移。
- `paramsJson`、`workflowMetaJson`、`receivedJson` 继续是 JSON 文本，Go 侧用 `encoding/json` 对现有结构体。
- **P0 演示**允许 `modernc.org/sqlite` 打开同一个 `file:` 库做只读健康检查与后续对账。P0 **不**把 69 个 SKU 放进数据库。P1 起钱包写入只进 Postgres；双写期 Next 仍是权威，直到对账通过。

### B.4 建议的仓库布局

Go 模块放在 `control/`，避免在 Next 根上放 `go.mod`（Prisma、`npm test`、网关脚本的工作目录保持不变）。

```text
control/
  go.mod                          # module github.com/lcviovoiv-bot/BioGenius/control
  cmd/biogeniusd/main.go          # serve | worker | migrate
  api/openapi.yaml
  internal/auth/                  # scrypt、session 哈希、cookie / bearer
  internal/billing/               # freeze、settle、forfeit、ledger
  internal/catalog/               # 由快照加载的 SKU 读模型
  internal/hpc/                   # local、mock、tianhe stub、agent 入站
  internal/biogeniusclient/       # 调 :43128
  internal/httpapi/               # OpenAPI handlers
  internal/store/                 # pgx；P0 的 sqlite 只读驱动
  testdata/pipelines.golden.json  # 从 TS PIPELINES 导出的价目与成熟度
```

Next 在 P3 之前继续拥有 `/api/*`。切换时用环境变量 `BIOGENIUS_CONTROL_PLANE=next|go`（Next Route Handler 里按前缀 `fetch` 到 Go），一次只切一组路径。不在 Next 前面先加一层未经验证的反向代理作为唯一方案：Route Handler 转发能让现有 cookie 与测试端口保持 43127。

### B.5 分阶段

每一阶段的退出条件都是可执行的检查。未达到退出条件就不把该阶段的流量切到 Go。

#### P0 — 骨架、健康检查、目录读对等

**范围**

- `control/` 模块、`biogeniusd serve`、`GET /healthz`、`GET /readyz`
- `GET /v1/catalog/pipelines` 与 `GET /v1/catalog/pipelines/{id}`：返回 id、name、`priceFen`、`priceMode`、默认 cpu/mem/time、`pipelineMaturity`、`productionComputeWired`、`requiredOutputs`
- 数据来自 `testdata/pipelines.golden.json`。用一次性 `tsx` 脚本从 `PIPELINES` 与 `pipelineMaturity` 导出；脚本放在 `control/tools/`，不改 `src/` 的运行路径
- 可选：`modernc.org/sqlite` 对 `DATABASE_URL` 做只读 `SELECT 1`

**仍留在 TS / Python**

- 全部页面与 `/api/*` 行为
- 网关、worker、CLI、适配器、钱包写入

**风险**

- 手抄价目会和 `pipelinePriceFen` 分叉。所以黄金文件必须由 TS 导出，Go 测试只做字节级或结构化比较。
- 目录今天没有 REST。对等的对象是常量，不是某个已有 URL。

**测试**

- `go test ./internal/catalog/...` 对黄金文件
- 改价目的 PR 必须同时更新黄金文件；CI 里导出再 diff
- 现有 `npm test` 保持全绿（本阶段不改 TS 行为）

**退出**

- 二进制在空环境下 `serve` 能回答 health
- 69 个 id 与 TS 导出一致，含 `biogenius-v1` 的 800 fen、`plot-agent-v1` 的 40 fen、`bulk-rnaseq-v1` 的按样本价
- 没有任何写库、没有任何对 `:43128` 的调用

**回滚**

- 不接流量。删掉进程即可。Next 无配置依赖。

#### P1 — 会话 + 钱包冻结/结算对等（含复杂轨道）

**范围**

- `internal/auth`：scrypt 校验、SHA-256 session、cookie `zs_session` / `zs_ops`、`X-Auth-Token`、`x-ops-cli-token`。语义对齐 `resolveUserId` / `requireUserId`（无 demo 回落）
- `internal/billing`：`freezeForJob`、`settleBill`、`forfeitBill`、`rechargeInTx` 的同一不变量
- 复杂轨道收口：编排终态**必须**走与 `finalizeTerminalJob` 相同的公式；确认路径禁止把已终态的 Job 无条件写回 `running`（这是相对现状的修复，要单独测试，不能悄悄改变短路径）
- 注册赠送：要么补 ledger `kind=grant`，要么在对账报告里把「无流水的 5000 fen」列成已知例外。选定一种写进 OpenAPI，不要两种并存
- Postgres schema 覆盖 `User`、`Session`、`UserWallet`、`WalletLedger`、`TaskBill`、`Job`、`AnalysisPlan`。可用 `pgloader` 或一次性 SQL 从 sqlite 导入演示库

**仍留在 TS / Python**

- 工作台仍调 Next `/api/*`。Go 钱包可以先做影子对账：Next 提交事务后，测试工具把同一输入打到 Go，比较 ledger
- 网关与 agent 协议不动
- 支付渠道验签仍在 Next，直到 P3。P1 只保证「入账函数」与 `rechargeInTx` 一致，不搬商户证书

**风险**

- 双写会双扣。P1 **禁止**对同一 `billId` 线上双写。影子对账只读复制，或在测试库重放。
- `charge = min(actual, frozen)` 与 README「少补」不一致。测试夹具以代码为准：溢出 5000 fen 时 `actualFen` 仍等于 `frozenFen`（见 `tests/billing.test.ts`）。
- 复杂轨道若只移植 `advanceBiogeniusOrchestration` 而忘了 `finalizeTerminalJob`，会把已修好的漏结算重新引进来。

**测试**

- 把 `tests/billing.test.ts` 的三条不变量移植为 Go table test：余额不足不扣款、熔断不清零 available、溢出不扣 available
- 新增一条**现在 TS 套件没有**的回归，并在切流前先在 TS 侧补上（允许的唯一产品改动，且应单独 PR）：`biogenius-v1` 或带 `chainSteps` 的 hub 在 `syncJob` 看到 `completed` 后，`TaskBill.status=settled` 且该账单的冻结额已从 `frozenFen` 释放
- 失败路径：交付缺文件、`failJob`、用户取消，账单都不得停留在 `running`
- 会话：错误 token 401；`X-User-Id` 与 session 不一致 401；过期与 `revokedAt` 拒绝

**退出**

- 影子重放 `tests/billing.test.ts` 与新的复杂轨道用例，ledger 行的 `kind`、`amountFen`、`availableAfterFen`、`frozenAfterFen` 一致
- Go 服务不持有 SSH 密钥、不调用网关执行器

**回滚**

- 特征旗标默认 `next`。Go 库即使已导入数据，只要没有流量，回滚就是停 `biogeniusd`。导入库保留作只读对账，不删除，以免下次影子测试没有基线。

#### P2 — 作业提交与状态同步（local / mock；tianhe 为 stub）

**范围**

- `POST /v1/jobs` 等价于 `confirmAndSubmit` 里「适配器 submit」那一支：`local`、`mock`
- `GET /v1/jobs/{id}` 等价于 `syncJob` 的短路径：跑完、验收 `requiredOutputs`、再结算（调用 P1 的 billing）
- `worker` 子命令替代「用 GET 列表驱动看门狗」。看门狗只处理自己租约内的 Job，累计公式仍不含流程价
- `tianhe-yh`：只实现 `buildYhbatchSpec` 的纯函数与错误类型（未开通 / 未接通）。**不**在 P2 打开真实 SSH。真实 SSH 要等 P2 的 stub 测试（拒绝伪造 `yh-`）在 CI 里稳定，再单开变更
- `hpc-agent` 入站（claim / status / upload）可以留在 Next，直到 P3。P2 的 Go worker 不代替登录节点上的 Python agent

**仍留在 TS / Python**

- 编排型 `biogenius` Job 仍由现有 `biogenius-worker.ts` 调 Next `syncJob`，Next 再调 Python。避免两个 poller 抢同一 `workerLease`。若 Go worker 已运行，它的查询必须排除 `adapter=biogenius` 且 `workflowMeta.orchestration=true` 的行
- 工作台轮询 URL 不变

**风险**

- `local` 重启即失败是现状。Go 若改成续跑，会让 `tests/adapter-persist.test.ts` 的预期失效。P2 默认**保持**重启失败，用注释和测试钉死；续跑作为后续开关。
- mock 在 `syncJob` 里补写产物。Go 要复用同一验收规则，否则会把空 `out/` 结算成成功。

**测试**

- 对照 `tests/jobs-flow.test.ts`、`tests/adapter.test.ts`、`tests/delivery.test.ts`：plot / bulk 演示能完成并结算；缺 `REPORT.md` 的 stub 以失败结算
- tianhe：未设置 HIS 环境时错误类型是 `HisAccountNotProvisionedError` 的等价物，响应体里没有 `yh-` 前缀
- 并发：两个 worker 进程对同一 Job，只有一个进入 `submit`

**退出**

- 在测试库上，`HPC_ADAPTER=local|mock` 的短路径作业端到端只经过 Go worker + P1 billing，账单终态与 Next 对照运行一致
- 编排作业的 poller 仍只有 TS worker 一个

**回滚**

- `HPC_ADAPTER` 与 worker 进程切回 `npm run biogenius:worker` 和 Next。Go worker 停止后，未完成的 local `Map` 本来就不能跨进程恢复；已写入 Postgres/SQLite 的 `adapterStatus` 仍可被 Next 的 `loadAdapterSnapshot` 读到，前提是 P2 写的列与 Prisma 字段同名。

#### P3 — 用 Go 接住 Next 的 API

**范围**

按前缀切，每一前缀独立旗标，顺序建议：

1. `GET /api/auth/me`、登录/登出（写 cookie 的域名与 `Path=/` 保持能被 `:43127` 页面带上）
2. `GET/POST /api/plans`、`POST /api/plans/[id]/confirm`、`GET /api/jobs`、`GET /api/jobs/[id]`
3. `/api/wallet`、`/api/payments`、`/api/invoices`
4. `/api/agents/*`（pull agent 的基址改到 Go 的公网 HTTPS；`BIOGENIUS_PUBLIC_URL` 不能是 `127.0.0.1` 这一约束照旧）
5. 上传与对象存储最后切：分片与 50GB 上限在 `src/lib/uploads/strategy.ts`，Go 不要把大文件读进内存

Next Route Handler 变为薄转发：校验旗标、复制 cookie 与 `X-Auth-Token`、把状态码与 JSON 原样返回。页面组件仍 fetch `/api/...`（相对 43127）。

编排确认仍由 Go `serve` 调用 Python `:43128`，推进仍是单一 poller（此时可以把 `biogenius-worker.ts` 换成 `biogeniusd worker`，并停掉 TS worker）。

**仍留在 TS / Python**

- React 工作台、`runZhisheng` 的检索与起草可以仍在 Next **服务器动作或保留的** `/api/chat`。聊天草稿不碰钱包。若聊天仍在 Next，Next 需要读 Go 的会话（转发 `GET /api/auth/me`）或短期共享同一 Postgres 的 `Session` 表。推荐后者在 P3 聊天仍留 Next 时使用：两个进程读同一 `Session`，写计划仍只在一侧。
- Python 网关进程不动

**风险**

- cookie `Secure` 与端口不一致会导致「API 已切、页面永远 401」。退出条件里要有浏览器登录，不只是 `curl`。
- 两个 poller 同时 `advance` 会打乱 `currentStep`。切编排 worker 的同一变更里关掉 `npm run biogenius:worker`。
- 支付 notify URL 若仍指向 Next，而钱包写入已经只在 Go，会出现「验签在 A、入账在 B」。这一前缀整组移动，不拆开。

**测试**

- 现有 `tests/*.test.ts` 继续打 Next 端口；旗标打开时这些测试就是 Go 的契约测试
- 增加一条：旗标关闭时，同一用例仍打到 TS 实现并通过（证明回滚路径还在）
- agent：`tests/hpc-agent-routes.test.ts` 的 dry-run 结算 0、缺 manifest 则失败并结算

**退出**

- 旗标全开时，`npm test` 通过（允许测试里的 DB 指向 Postgres）
- 工作台手工路径：登录 → 起草 plot → 确认 → 右栏看到结算后的余额
- 复杂轨道 demo（网关 + `useDemoData`）完成后账单 `settled`

**回滚**

- 按前缀把旗标拨回 `next`。数据已在 Postgres 时，Next 必须已经能读 Postgres（P3 切流前先让 Prisma `provider` 切到 Postgres 并跑通 `npm test`），否则回滚会面对两个库。这是 P3 的前置，不是可选项。

#### P4 — 可选：用 Go 重写 CLI；Python agent 继续 sidecar

**范围**

- `biogeniusd cli login|dataset|sync` 与 `biogeniusd ops`，行为对齐 `cli/biogenius.ts`、`cli/ai-ops.ts`（配置路径仍是 `~/.biogenius/*.json`，权限 0600）
- `npm run biogenius` 可以改成调用该二进制，但保留 tsx CLI 一个版本，直到子命令帮助文本与退出码一致
- Python 网关继续用 HTTP。Go 不链接 CPython

**仍留在 TS / Python**

- 工作台
- `integrations/biogenius` 与 `vendor/biogenius` 智能体
- 登录节点上的 `biogenius_hpc_agent.py`（它不经过用户 CLI）

**风险**

- CLI 若改配置格式，已登录的现场机器会全部掉线。P4 读写现有 JSON。

**测试**

- 对同一测试服务器，tsx CLI 与 Go CLI 各做 login + register-path，比较 `Dataset` / `DatasetObject` 行
- token 不出现在进程参数列表的测试（口令走 stdin 或环境变量，而不是 `ps` 里的 argv）

**退出**

- `sync` 大文件不经过 Next 内存（与现在「CLI 直传对象存储」一致）
- README 的三条示例命令在 Go CLI 下可运行

**回滚**

- npm script 指回 `tsx cli/biogenius.ts`。配置文件未被改格式，所以旧 CLI 仍能读。

#### P5 — 评估：编排要不要离开 Python

这是评估，不是实施承诺。默认结论应写进评审记录：**继续把 Python 当 sidecar**，除非下面的门槛同时满足。

保留 Python 的理由（以当前代码为准）：

- PLAN/EXECUTE/DEBUG/CHECK 的提示词、JSON 修复、Chroma 集合、`subprocess` bash 都在 `vendor/biogenius/agents/*.py`，并且与论文实现绑在一起
- 网关已经是窄 HTTP。Go 侧客户端稳定之后，换执行器不影响钱包
- Chroma 0.6 与 `HashingEmbeddings` 是检索质量问题，换 Go 向量库不会自动变好

只有在同时出现这些情况时才单独立项用 Go 重写编排：

- 需要在同进程里对 bash 步骤做 cgroup/超时/网络命名空间，而 Python sidecar 做不到
- LangChain 0.3 这条依赖链的维护成本高于重写「模板 PLAN + 本地步骤」的 Class-1 路径
- Class-1 / 模板链（无 LLM）已经在 Go 里有与 `step_runner.py` 一致的黄金输出

即使立项，LLM bash 路径也应先包一层现有 HTTP，而不是在 Go 里再实现一个 `subprocess bash`。

**退出（评估本身）**

- 一页决策：继续 sidecar，或只把 Class-1 模板执行移进 Go。决策不包含「重写 Chroma」除非有单独的检索质量证据

**回滚**

- 无运行时变更，故无回滚动作

### B.6 跨阶段约定

| 主题 | 约定 |
| --- | --- |
| 契约 | `control/api/openapi.yaml` 是 UI 与 Go 之间的唯一新契约。Python 网关的 JSON 字段保持 `gateway.py` 的现状，不用 OpenAPI 重命名 `task_id` / `confirmToken` |
| 幂等 | `settleBill` / `forfeitBill` 对已终态账单直接返回。Go 用事务加 `TaskBill.status` 条件更新，重复 poll 不得写第二条 `kind=settle` |
| 观测 | `serve` 与 `worker` 打结构化日志：`jobId`、`billId`、`adapter`、阶段。不打印网关 token、SSH 口令、session 原文 |
| 密钥 | HIS 密钥只出现在将来真正执行 SSH 的那个子命令的环境里。`serve` 的部署清单里没有 `HPC_SSH_KEY` |
| 测试数据 | 演示用户与 200 积分只存在于 seed。Go 测试用临时库，不连 `prisma/dev.db` |
| 产品 TS 改动 | 本文件落地时为零。P1 允许一个单独 PR 给复杂轨道补 `settled` 断言；P3 前允许 Prisma 切 Postgres。除此之外不借迁移改 UI |

### B.7 建议的实施顺序（依赖，不是工期）

1. P0 黄金目录 + health（无流量）
2. 补上复杂轨道 `settled` 的 TS 回归（锁住现状，避免 Go 移植时无从对照）
3. P1 影子对账通过后再谈切钱包
4. Prisma 指向 Postgres，`npm test` 全绿
5. P2 local/mock worker
6. P3 按前缀切 API，最后才停 TS `biogenius-worker`
7. P4 CLI 可选
8. P5 只出决策，不自动开工

在 P3 完成之前，仓库同时跑得起今天的 `npm run dev` 与 `npm run biogenius:gateway`。Go 二进制是加出来的进程，不是替换后的唯一进程。
