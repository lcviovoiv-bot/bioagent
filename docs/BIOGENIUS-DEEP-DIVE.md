# 智生云算（BioGenius）全系统深潜

> 历史审计。正文记录 2026-09-17 的代码基线 `06ac5ee`，用于追溯当时的实现和结论。当前产品行为请查对应源码与部署记录。

- **基线**：仓库 `main` @ `06ac5ee`（`fix(biogenius): plan before confirm for biogenius-v1 demo (#49)`）。
- **方法**：对照 `README.md`、`docs/FLOW-REVIEW.md`、`docs/layer-role.md`、`docs/chain-decomposition.md`，再按真实函数追踪代码（含目录/UI、CLI/vendor、网关、编排旅程、鉴权与账本五条并行核对）。未实现的行为不写成已上线。
- **范围**：产品运行时 = 仓库根 `src/`、`prisma/`、`pipelines/`、`cli/`、`integrations/biogenius/`、`vendor/biogenius/`。`upstream/` 是只读快照；产品 **不** 把 Biomni / BioMaster 当运行时 import（唯一例外：`src/lib/pipelines/bioskills.ts` 读 `upstream/biomaster/.opencode/bioskills/*/SKILL.md` 做检索索引）。
- **本文不是**：改前端、去掉积分冻结、把 upstream 整树当运行时。只描述现状。

---

## 0. 执行摘要（TL;DR）

智生云算是一套 **Next.js 工作台 + SQLite 账本 + FastAPI BioGenius 网关** 的演示/首期产品：用户登录后与「智生」对话或点选目录，起草 `AnalysisPlan`（draft，不冻钱），确认后预冻结积分并提交作业。真正能跑出非占位结果的路径很少——**Plot Agent、Bulk RNA-Seq counts 演示、可选的本地 FASTQ QC-lite**；其余约 48 个 SKU 走 `runPipelineStub` 写占位表。复杂课题（ChIP / scRNA / Hi-C / 多 Skill 链）走 **`biogenius-v1` 或带 `chainSteps` 的编排 hub**，经 `integrations/biogenius/gateway.py` 做 Plan → Confirm → Execute → Debug → Check。无 LLM key 时，`useDemoData` 可走 Class-1 模板 PLAN（两步本地 stub）；生产路径仍要 `DEEPSEEK_API_KEY` / `LLM_API_KEY`。

**今天已经成立的产品承诺**

- 未确认不冻结；确认后 `freezeForJob`；**适配器 submit 失败**会 `settleBill(0)` 解冻并退回 draft。
- **复杂轨道例外**：`advanceBiogeniusOrchestration` 把 Job 标 `completed` / `failed` 后 **不调用** `settleBill`；`syncJob` 对该路径提前返回。积分会一直停在 `frozenFen`，除非用户取消（只结 token）或看门狗在仍 `running` 时熔断。
- 人源 WGS/WES 在对话层与 `assertPipelineSubmittable` 双闸。
- 鉴权已从「可伪造的 userId 哈希」改成 **不透明 Session + HttpOnly cookie**；用户 API 一律 `requireUserId`（无 demo 回落）；`/ops` 要独立管理员会话。
- 工作台 `:43127`，网关 `:43128`；演示号 `13800138000` / `demo1234`（林研，200 积分）。

**今天仍不要对外当「已生产化超算云」卖的事实**

- 69 个 live SKU 里，成熟度 `demo` 仅 2 个、`local-fastq` 1 个、`hybrid` 18 个（多数仍缺 conda/sc-base）、`stub` 48 个。`COMING_SOON` 数组是 **空的**。
- 短路径结算：`charge = min(actual, frozen)`，溢出 **不从 available 再扣**（README「多退少补」的少补已关掉）。复杂轨道完成/失败目前甚至不到结算函数。
- 网关 `JOBS` 字典、LLM 生成 bash 后 `subprocess.run`，都是进程内/本机 shell，不是天河隔离。
- 天河 `tianhe-yh` 适配器已接线 `yhbatch`，但缺 HIS 凭证或探测失败时 **拒绝伪造 `yh-` id**，不会假装已上超算。
- SQLite + 单机 blobs；网关不能跑在 Vercel Serverless。

---

## 1. 产品概述

### 1.1 它是什么

品牌字符串在 `src/lib/brand.ts`：中文名 **智生云算**，英文 **BioGenius**，口号「智生：AI 智能体驱动的生信分析平台」。`package.json` 的 npm 名仍是 `zhisheng-yun-suan`。

产品叙事（README）：用户与智生对话、上传数据、确认分析计划后，积分预冻结并调度计算。首期 Local/Mock；天河新一代 `yhbatch` 模板在 `pipelines/submit_rna_seq.yhbatch.sh`。

### 1.2 README 宣称 vs 代码现实

| README 说法 | 代码现实（`main` @ `06ac5ee`） |
| --- | --- |
| 打开 http://127.0.0.1:43127 | `npm run dev` → `next dev --port 43127`。成立。 |
| 演示登录 `13800138000` / `demo1234`，林研，200 积分 | `DEMO_USER_ID=user-demo`；seed 调 `recharge(20000 fen)`。成立。 |
| 左对话 · 中文件与计划 · 右任务账单 | `Workbench` 三栏。成立。工作台入口模式固定为 `orchestrate`（分析），探索/目录 picker 已从 UI 拿掉，API 仍识别三种 mode。 |
| 钱包 `/wallet`（微信/支付宝/企微/云闪付沙箱） | 通道目录与沙箱 HMAC 入账已实现；`LIVE_PAYMENTS=0` 时不调真实商户 SDK。`POST /api/wallet` 演示加款已 **410 移除**。 |
| 开票 `/invoices` · 运维 `/ops` | 有；开票靠运维手工回填号码（税控是 stub）。`/ops` 现需 `admin` / `admin123` 独立会话。 |
| 网关 `npm run biogenius:gateway`（`:43128`） | `scripts/biogenius-gateway.sh` → uvicorn `gateway:app`。成立。缺 `python3-venv` 会起不来 → 前端 `fetch failed`。 |
| ChIP / 单细胞 / Hi-C 走 Plan Agent | 对话 `classifyZhishengQuery === "biogenius"` 会调网关 `/plan` 并起草 `biogenius-v1`。成立。 |
| `biogenius-v1` 确认前必须 `/plan`；`useDemoData` 用 Class-1 模板 | `confirmAndSubmit` 在无 `taskId` 时总会 `biogeniusPlan`；demo 写入 `plot-agent-v1` + `enrichment-v1` 两步。成立。 |
| 未确认不扣费；完成后按核时 + Token **多退少补** | 未确认不扣费成立。**仅 local/mock/tianhe 的 `syncJob` 适配器终态**会 `settleBill`：`charge = min(actual, frozen)`，溢出不扣 available。`biogenius` 逐步编排完成/失败 **不结算**（冻结残留）。README「少补」已过时。 |
| 欠费熔断不会把可用余额清零 | `forfeitBill` + watchdog 在冻结帽处跳闸。成立。 |
| 充值写 `RechargeOrder`，可申请增值税发票 | 支付入账与 seed 充值都建 `RechargeOrder`。注册赠送 50 积分 **不写** ledger / RechargeOrder。 |
| Plot Agent、Bulk RNA-Seq 与路线图目录全部可提交（占位交付） | 目录 69 个均可 `createDraftPlan`（人源 WGS/WES 除外）。「占位交付」对 stub SKU 属实。 |
| 1 积分 = 100 fen | `FEN_PER_CREDIT = 100`；产品文案按 1 积分 = ¥1。成立。 |
| 网页 ≤50MB 直传；50MB–5GB 分片；>5GB 对象存储 | `src/lib/uploads/strategy.ts` 与 README 一致；上限 50GB。 |
| CLI `register-path` / `sync` | `cli/biogenius.ts` 存在。成立。 |
| 天河模板见 yhbatch 脚本 | `pipelines/submit_rna_seq.yhbatch.sh` 文件头仍写「首期不自动提交；接口预留 ≠ 已对接」，但 `TianheYhAdapter.submit` 在 HIS 探测成功时会真的 `yhbatch`。未配置则 `HisAccountNotProvisionedError`，**不伪造 `yh-` id**。 |

### 1.3 端口与演示账号

| 服务 | 默认 | 入口 |
| --- | --- | --- |
| Next 工作台 | `43127` | `BIOGENIUS_PUBLIC_URL` / CLI `--api` |
| BioGenius 网关 | `43128` | `BIOGENIUS_GATEWAY`（默认 `http://127.0.0.1:43128`） |
| 演示用户 | `user-demo` | 手机 `13800138000`，密码 `demo1234`；沙箱登录 **免短信** |
| 演示管理员 | `admin` / `admin123` | 仅 `/ops`，cookie `zs_ops`，用户会话不能当运维 |

---

## 2. 分层地图

```text
┌─────────────────────────────────────────────────────────────────┐
│  浏览器  src/app + src/components/workbench                     │
│  /  /login /register /wallet /invoices /ops /jobs/[id]          │
└────────────────────────────┬────────────────────────────────────┘
                             │ cookie zs_session + X-User-Id/X-Auth-Token
┌────────────────────────────▼────────────────────────────────────┐
│  Next.js 16 App Router  src/app/api/*                           │
│  产品壳：对话 / 计划 / 作业 / 钱包 / 支付 / 开票 / 上传 / 数据集 │
└──┬───────────────┬──────────────────┬─────────────┬─────────────┘
   │               │                  │             │
   ▼               ▼                  ▼             ▼
 Prisma/SQLite    HPC adapters      FastAPI       Object store
 prisma/          local|mock|       gateway.py    blobs/ 或 S3/COS/OSS
                  tianhe-yh|        :43128
                  biogenius
                                  vendor/biogenius/agents
                                  Plan / TASK / Debug / Check
```

| 层 | 路径 | 运行时角色 |
| --- | --- | --- |
| 产品壳 | `src/` | Next 16.3 + React 19。无根 `middleware.ts`。页面鉴权靠客户端 `GET /api/auth/me`。 |
| 数据模型 | `prisma/schema.prisma` | SQLite。User / Session / Wallet / Ledger / RechargeOrder / Invoice* / Project / Dataset / UploadSession / AnalysisPlan / Job / TaskBill / PaymentOrder / Admin*。 |
| Agent 引擎 | `src/lib/agent/` | `runZhisheng`：分类、检索、链式分解、Know-How、修订。LLM **只填回复文案**，不创建计划。 |
| 目录 | `src/lib/pipelines/` | 69 个 SKU；Biomni 22 学科桶分组；layerRole / gpuTier / externalDeps。 |
| 作业 | `src/lib/hpc/` | `confirmAndSubmit`、`syncJob`、适配器、天河 HIS、编排推进。 |
| 账本 | `src/lib/billing/` + `src/lib/money.ts` | 分（fen）整数；冻结 / 结算 / 熔断 / 开票规则。 |
| BioGenius 客户端 | `src/lib/biogenius/client.ts` | 调网关 HTTP。 |
| 网关 | `integrations/biogenius/` | FastAPI：`/plan` `/confirm` `/execute-step` `/debug` `/check` `/execute` `/jobs`。`gates.py` 硬门。`step_runner.py` Class-1 stub vs LLM。 |
| Agent 内核 | `vendor/biogenius/` | 论文实现的多智能体；网关 `sys.path` 插入后 `from agents.BioGenius import BioGenius`。MIT 代码 / CC BY-NC 数据。 |
| CLI | `cli/biogenius.ts` | login / dataset create·list·register-path / sync。 |
| 流水线脚本 | `pipelines/` | `run_rna_seq.local.sh`、`submit_rna_seq.yhbatch.sh`（人工/天河模板）。 |
| Upstream 快照 | `upstream/biomni`、`upstream/biomaster` | 只读参考。Bioskills 185 份 SKILL.md 被索引，不执行。 |
| 部署旁路 | `deploy/sc-spatial-tme/` | 兄弟 compose（sc-base / sc-r / spatial-r / env-biomni / ngs-cli）。产品默认不把这些 env 拉起来。 |

`vendor/biogenius` 与 `upstream/` 的边界：产品 **运行** 前者（经 Python 网关），**检索/对照** 后者。不要把 `upstream/biomaster/BioMaster/` 巨树当成智生 UI。

---

## 3. 端到端用户旅程

### 3.1 序列（当前 main）

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户
  participant WB as Workbench
  participant API as Next /api
  participant ZS as runZhisheng
  participant GW as Gateway :43128
  participant W as freeze/settle
  participant HPC as Adapter

  U->>WB: GET /
  WB->>API: GET /api/auth/me（cookie / X-Auth-Token）
  alt 无会话
    API-->>WB: 401
    WB->>U: /login
    U->>API: POST /api/auth/login
    API-->>U: token + Set-Cookie zs_session
  end
  U->>API: POST /api/chat
  API->>ZS: runZhisheng
  alt classify coming_soon（人源 WGS/WES / 96核）
    ZS-->>WB: 拒绝文案，不建计划
  else 链式分解命中模板
    ZS->>API: createDraftPlan（primarySku + chainSteps）
  else classify biogenius
    ZS->>GW: POST /plan
    GW-->>ZS: taskId + PLAN.json
    ZS->>API: createDraftPlan biogenius-v1
  else retrieve 命中 SKU
    ZS->>API: createDraftPlan(catalog SKU)
  end
  Note over W: draft 阶段钱包不变
  U->>API: POST /api/plans/:id/confirm { useDemoData? }
  API->>API: status draft→confirming（CAS）
  API->>W: freezeForJob
  alt biogenius-v1 或 chainSteps+编排 hub
    API->>GW: /plan（若尚无 taskId）→ /confirm → 逐步 /execute-step /debug /check
  else 其它 SKU
    API->>HPC: local | mock | tianhe-yh submit
  end
  loop 右栏 2.5s
    WB->>API: GET /api/jobs + GET /api/jobs/:id
    API->>API: tickWatchdog + syncJob / advanceBiogeniusOrchestration
    alt 短路径完成（local/mock/tianhe）
      API->>W: settleBill（多退；溢出不扣 available）
    else 复杂轨道完成/失败
      Note over W: 不调用 settleBill，冻结残留
    else 累计 ≥ 冻结且仍 running
      API->>W: forfeitBill（不清零 available）
    end
  end
```

### 3.2 状态机

计划（`src/lib/plan/status.ts` + 实际写入）：

```text
draft → confirming → confirmed
                 ↘（submit 失败）draft
check 失败（biogenius）→ 计划退回 draft + workflowStage=revise_draft
```

作业（`src/lib/hpc/types.ts`）：

```text
queued → running → needs_review（瞬间）→ completed
                 → failed | cancelled | paused_forfeit
                 → staging_out（类型保留；天河 stageOut 时使用）
```

`needs_review` 只在 `syncJob` 完成瞬间写入再立刻改 `completed`，轮询通常看不到。schema 注释里的 `planning | orchestrating` 是预留，确认路径主要写 `queued/running` + `workflowStage`。

### 3.3 Catalog SKU 轨道 vs `biogenius-v1` 复杂轨道

这是理解本仓库最重要的分叉。

| | **目录 / retrieve 短路径** | **复杂轨道（网关编排）** |
| --- | --- | --- |
| 如何进入 | 中间栏点选；对话 retrieve；`POST /api/plans` | 对话命中 `classify === "biogenius"`；或 `decomposeQuery` 产出 `chainSteps` 且 primary 为编排 hub |
| `pipelineId` | 任意 live SKU（人源 WGS/WES 除外） | 通常 `biogenius-v1`，或 `tme-immune-v1` / `spatial-agent-v1` / `st-agent-v1` / `ngs-analysis-v1`（后四者需 **带 chainSteps**） |
| 适配器 | `HPC_ADAPTER`（默认 `local`） | 强制 `biogenius` |
| 确认时 | `adapter.submit` 一次跑完 | 无 `taskId` 先 `POST /plan`，再 `advanceBiogeniusOrchestration`：`/confirm` → 逐步 execute/debug/check |
| 计算诚实度 | plot/bulk 真跑演示算法；fastq 有条件；其余 stub 占位文件 | 有 LLM：vendor 智能体写 bash 并 `subprocess.run`；无 LLM 且 demo：Class-1 stub JSON |
| 失败 | Job `failed`，`settleBill(compute+token)`（不含流程价） | Job `failed` + 计划 `revise_draft`，可「根据日志修订」再确认；**不解冻** |
| 结算 | 适配器终态走 `settleBill`；溢出不扣 available | `advanceBiogeniusOrchestration` 终态 **不** `settleBill`；冻结可残留（见 §7.2） |

**容易踩的坑（已用代码核实）**

1. 目录里点 `tme-immune-v1` **没有** `chainSteps` → `chainOrchestration` 为假 → 走 **local stub**，不进网关。
2. 对话「肺癌空间单细胞微环境」→ 模板 `lung-cancer-tme-demo`，`primarySku=tme-immune-v1` **带 chainSteps** → 走网关。
3. 模板 `scrna-only` 的 `primarySku=scrna-seq-v1`，而 `usesStepOrchestration("scrna-seq-v1") === false` → 即使有 `chainSteps` 也 **不** 进网关，确认后 local stub。
4. 对话「单细胞 RNA」在 `runZhisheng` 里：先链式分解（orchestrate 模式默认倾向 chain）。若只落到 classify `biogenius`（分解未成链），则起草 `biogenius-v1` 而 **不是** Bulk。FLOW-REVIEW 里「scRNA 会起草 Bulk」已经 **过时**。

`usesStepOrchestration`（`src/lib/workflow/stages.ts`）白名单：

`biogenius-v1` | `ngs-analysis-v1` | `spatial-agent-v1` | `st-agent-v1` | `tme-immune-v1`

`confirmAndSubmit` 只有 `(pipelineId === "biogenius-v1") || (chainSteps.length && usesStepOrchestration(pipelineId))` 才切到网关。

---

## 4. 对话引擎：意图如何变成草案

入口：`POST /api/chat` → `runZhisheng`（`src/lib/agent/engine.ts`）。

处理顺序（同一 query 只走一条主分支）：

1. 可选 DeepSeek：只生成 `reply` + `tokenFen`（约 `ceil(tokens/200)`）。System prompt 禁止声称已提交/已扣费，禁止把 scRNA 当成 Bulk，禁止起草人源 WGS。
2. 积分/钱包 → wallet 卡。
3. 数据体检 → 读项目表格，`profileTableFile` + 可选 LLM 摘要。
4. `mode === "catalog"` 或「流程/目录」→ 目录卡。
5. `classifyZhishengQuery === "coming_soon"` → `HUMAN_GENETICS_REFUSAL`（人源 WGS/WES、96 核）。
6. 「根据日志修订」→ `diagnoseFailure` 出新 draft。
7. `retrieveMetaIntent === "catalog"` → 目录卡。
8. `mode === "explore"` → **不自动草稿**，只给 `upgrade_draft` CTA。
9. 否则（工作台默认 `orchestrate`）：
   - `decomposeQuery` 多域 → 链式 draft（模板 PLAN 写入 params，**此时尚未调网关**；确认时才 `/plan`）。
   - orchestrate 且非 biogenius → retrieve 单 SKU draft。
   - `classify === "biogenius"` → **立即** `biogeniusPlan`（网关要 LLM，除非以后带了 chainSteps）。
   - 否则 retrieve；再否则帮助 + 目录。

`classifyZhishengQuery`（`src/lib/agent/classify.ts`）优先级：wallet → 96核/人源WGS/WES `coming_soon` → plot → **biogenius**（单细胞/ChIP/Hi-C/空间转录/nanopore/宏基因/methyl/…）→ rnaseq → catalog → help。人源 WGS 在 biogenius 分支之前就被截住。带「小鼠」的 WGS 不走 coming_soon，可能进 biogenius。

Token：确认前聊天不入账；若当前 conversation 绑了 `jobId` 且该 Job 有 `TaskBill.status=running`，才 `addTokenFen`（只加账单字段，不动钱包）。无 LLM 时默认 `tokenFen=8`。

Know-How：`searchKnowHow` 给 citations 卡，加性的，不选 pipeline。

---

## 5. BioGenius 复杂轨道（网关 + vendor agents）

### 5.1 Next 客户端 ↔ 网关

`src/lib/biogenius/client.ts`，基址 `BIOGENIUS_GATEWAY` 默认 `http://127.0.0.1:43128`。

| HTTP | 何时调用 | 要点 |
| --- | --- | --- |
| `GET /health` | `biogeniusHealth` | `{ ok, llm, agents, endpoints }` |
| `POST /plan` | 对话 biogenius 起草；以及确认时若 params 无 `taskId` | body：`goal, files, taskId?, chainTemplateId?, chainSteps?`。有 `chainSteps` → **模板 PLAN，不调 LLM**。否则 `BioGenius.execute_PLAN`（必须有 API key）。超时 180s。 |
| `POST /confirm` | `advanceBiogeniusOrchestration` 第一步 | 硬门：PLAN 文件必须存在且 `gates.plan=passed`。 |
| `POST /execute-step` | 编排每步 | Class-1 stub 或 LLM `run_execute_step`。超时 300s。 |
| `POST /debug` | 该步 execute 已 passed | 同上。 |
| `POST /check` | debug passed | 失败 → HTTP 403 + `revise_draft` + 禁止 REPORT.md。 |
| `POST /execute` | `biogeniusAdapter.submit`（legacy 熔断路径） | 要求已 confirm；后台线程跑融合 TASK+DEBUG+CHECK。当前主路径是逐步 orchestration，不走这条，除非有人直接 `adapter.submit`。 |
| `GET /jobs/{id}` | 状态 / 编排推进前同步 | 内存 `JOBS` + 磁盘 `vendor/biogenius/output/{id}_PLAN.json`。 |
| `POST /jobs/{id}/stop` | cancel | 只改内存 status。 |

### 5.2 `gates.py` 硬门

阶段序：`plan → confirm → execute → debug → check`（另有 `revise_draft`、`completed`）。

- `/confirm`：PLAN 未过 → 403。
- 任一步 execute/debug/check：必须 `confirmed`。
- debug 前该步 execute 必须 passed；check 前 debug 必须 passed。
- check 失败：`checkFailed` + `reportBlocked`，stage=`revise_draft`，禁止再跑下一步和写 `REPORT.md`。
- `/execute` **禁止**用 goal 自动补 PLAN（「auto-plan from goal forbidden」）。这就是 PR #49 修的「确认前必须 /plan」。

Next 侧镜像：`src/lib/workflow/stages.ts`（`assertCanConfirm` / `assertCanAdvancePhase`）。

### 5.3 `step_runner.py`：Class-1 vs LLM SKU

`LLM_REQUIRED_SKUS`：

`biogenius-v1`、`spatial-agent-v1`、`st-agent-v1`、`tme-immune-v1`、`tooluniverse-bus-v1`、`sc-cellagent-v1`、`sc-foundation-v1`

步骤的 `tools` 字段若命中上述 SKU（或 biomni / spatialagent / stagent 等子串）→ `make_manager`（空 key 直接 RuntimeError）。否则 `run_class1_local_step`：写一份 `stats: true` 的 DEBUG JSON，文案明确 **local-stub-no-llm，不是生产生信**。

Demo 模板（`src/lib/biogenius/demo-plan.ts`）故意用 `plot-agent-v1` + `enrichment-v1`，避开 LLM_REQUIRED_SKUS，所以 `useDemoData=true` 无 key 也能过门。

`useDemoData` 还有：跳过 `assertExternalDepsConfigured`（否则 `biogenius-v1` 的 `api_key` 依赖会挡住确认）。

### 5.4 Vendor agents 实际做什么

`vendor/biogenius/agents/BioGenius.py`（论文多智能体；网关注入 `HashingEmbeddings` 以免调用 embedding API）：

- **PLAN**：Chroma 检索 `vectorstore.similarity_search(goal)` → few-shot `PLAN_agent` → `Json_Format_Agent` 修 JSON → 写 `PLAN.json`（步骤含 description / tools / 输入输出文件名）。
- **TASK / EXECUTE**：逐步读 PLAN；检索工具知识；LLM 产出 `shell`；写成 `.sh`；**`subprocess.run(["bash", script])`**。`_orchestration_stop_after=="execute"` 时只写脚本不执行，返回。
- **DEBUG**：把 stdout/stderr 交给 `DEBUG_agent`，得到 `{ stats, analyze, shell, output_filename }`。stats 为假则重试（`Repeat` 默认 2）。
- **CHECK**：`CheckAgent.check_output_files`：期望文件是否存在且非空；不行再扫目录 + LLM 判断哪些像产出。

`ToolAgent.py` 的 `Json_Format_Agent` 是二次 LLM 修 JSON，不是独立「工具执行器」。`Knowledge.py` 含 PDF/OCR/URL 抽取，网关默认路径不一定走到。Chroma 目录：`vendor/biogenius/chroma_db_zhisheng`。

**诚实边界**：这是「LLM 写 bash + 本机执行」，不是容器/天河/无网络沙箱。`ShellTool` 仍在 vendor 依赖里。网关用 hashing 向量，RAG 质量弱于原文 OpenAI embeddings。

### 5.5 编排推进

`src/lib/hpc/orchestration.ts` `advanceBiogeniusOrchestration`：每次 `syncJob` / 确认成功后推 **一个 phase**（先 confirm，再当前步 execute→debug→check，再 `currentStep+1`）。右栏 2.5s 轮询因此会把长链逐步啃完。任一步失败：Job `failed`，计划回到 `draft` + `revise_draft`。

Gateway 的 `JOBS` 是 **进程内 dict**。网关重启后 confirm 态丢失（PLAN 文件还在磁盘）。Next 的 Job 行在 SQLite，两边可能不一致。

`advanceBiogeniusOrchestration` 在全部步骤通过时只把 Job/Plan 标 `completed`，**不** `settleBill`；`failJob` / catch 标 `failed` 同样不解冻。随后 `syncJob` 见终态直接 return。对照：`cancelJob` 会 `settleBill(tokenFen)`。这是复杂轨道相对短路径的账本缺口。

### 5.6 与 `docs/chain-decomposition.md` 的缺口

文档已写明、代码仍在的缺口：

- `/execute-step` **没有**按 `parentSku → delegateSku` 把 `spatial-agent-v1` 步委派给 `st-agent-v1` runner。`hubHierarchyParams` 只往计划 params 写 `gatewayDelegateNote` 给 UI。
- 缺 env 时保持 stub / needs_env，不伪造天河——与 `run_class1_local_step` 和 local stub 一致。

---

## 6. 确认、冻结、调度、结算

### 6.1 `confirmAndSubmit` 顺序（已相对 FLOW-REVIEW 加固）

1. 计划必须属于该用户。
2. `confirmed|confirming` 且已有 Job → 返回已有 Job（弱幂等）。
3. CAS：`updateMany status=draft → confirming`。并发第二下拿不到行：30s 内报「正在提交」，超时则退回 draft。
4. `assertPipelineSubmittable`；非 demo 时 `assertExternalDepsConfigured`。
5. 选适配器；检查 `MAX_RUNNING_PER_USER`（天河默认 1，其它 2）。
6. 建 `in/` `out/`；`stageInputs`（无文件且未勾选演示 → `MissingInputError`，**不再静默用小鼠矩阵**）。
7. INSERT Job `queued`。
8. `freezeForJob`（失败：Job→failed，计划退 draft，无账单）。
9. 网关轨道：必要时 `/plan`，然后 `advanceBiogeniusOrchestration`；短路径：`adapter.submit`（天河先 `stageIn`）。
10. **适配器 submit 抛错**：`settleBill(actualFen=0)` 解冻，计划退 draft。编排路径在 `/plan` 或第一步就抛错时走这条。
11. 计划 `confirmed`，Job `running`，落盘 adapter snapshot。之后短路径靠 `syncJob` 结算；复杂轨道靠轮询 `advanceBiogeniusOrchestration`，**终态不解冻**（见 §7.2）。

### 6.2 适配器

| 名 | 选择 | 行为 |
| --- | --- | --- |
| `local` | 默认 `HPC_ADAPTER` | Plot → `runPlotIsolated`（子进程 120s，失败回退进程内）；Bulk counts → `runBulkRnaseqLocal`（size-factor + t 检验，非 DESeq2）；FASTQ → `runBulkRnaseqFastqLocal`（无 fastp/HISAT2 且 `RNASEQ_LOCAL_LITE=1` 时 QC-lite）；其它 → `runPipelineStub`。内存 Map + `persistAdapterSnapshot`。进程重启时若仍 `running` → **标 failed**（明确「不是天河」）。 |
| `mock` | `HPC_ADAPTER=mock` | 短延时 completed；`syncJob` 再补跑 plot/bulk/stub 当夹具。 |
| `tianhe-yh` | 同名 | 真实路径：HIS 账号 + SSH key/密码 + `probe()` 成功才 `yhbatch`。否则 `HisAccountNotProvisionedError` / `HisGatewayNotConnectedError`，**不发明 yh- id**。队列白名单含 `ft_test` / `mt_test`。 |
| `biogenius` | 复杂轨道强制 | 见 §5。 |

### 6.3 输入暂存

`stageInputs` 拷贝项目 `input|counts|metadata|table|fastq` 以及 `DatasetObject`。拷贝数为 0：

- 未勾选 `useDemoData` → 400「未上传输入文件…」。
- 勾选 → 按 pipeline 拷贝 `data/demo/*` 或 `vendor/biogenius/data/demo-counts.tsv`，并写 `out/demo-note.txt`。

### 6.4 Plot「沙箱」

`runPlotIsolated`：tsx worker 子进程、`HOME/TMPDIR` 指到作业目录、120s SIGKILL。日志写明 **not a network sandbox, not Tianhe**。子进程失败则进程内 `runPlot`。比 FLOW-REVIEW 时期「只有文案」前进一步，仍不是禁网沙箱。

---

## 7. 计费与钱包

单位：`1 积分 = ¥1 = 100 fen`。`FEN_PER_CORE_HOUR = 5`（¥0.05/核时）。`ESTIMATE_BUFFER = 1.3`。

### 7.1 估价

```
frozen = max(ceil(coreHourFen * 1.3), coreHourFen) + tokenEstimateFen + pipelinePriceFen
```

起草与冻结都传 `tokenEstimateFen: 15`。

目录价：`per_sample` × sampleCount；`per_hour` × ceil(time/3600)；否则按次。特例常量：Plot 40 fen；Bulk 600 fen/样本；`biogenius-v1` 800 fen/次。

例子（默认参数）：

| 流程 | 流程价 | 核时 raw → 缓冲 | Token 预估 | 冻结 |
| --- | --- | --- | --- | --- |
| Plot 1 核 × 120s | 40 | 1 → `ceil(1×1.3)=2` | 15 | **57 fen ≈ 0.57 积分** |
| Bulk 6 样本，4 核 × 600s | 3600 | 4 → `ceil(4×1.3)=6` | 15 | **3621 fen ≈ 36.21 积分** |
| biogenius-v1 8 核 × 3600s | 800 | 40 → `ceil(40×1.3)=52` | 15 | **867 fen ≈ 8.67 积分** |

（`coreHourFen = ceil(cpus × seconds × 5 / 3600)`，再对缓冲做第二次 `ceil`。）

### 7.2 冻结 / 结算 / 熔断

- **freeze**：`updateMany available>=need` 再扣，防并发超扣；写 `TaskBill` + ledger `kind=freeze`。不足 → `InsufficientBalanceError` → HTTP 402。
- **settle**：`charge=min(actual,frozen)`，剩余解冻回 available。**不再从 available 扣 overflow**。`actualFen` 字段写成 `charge` 而非原始 actual。ledger 在 overflow 时 note 为「仅冻结核，溢出不扣可用」。
- **forfeit**：同样只从冻结扣 `min(actual,frozen)`，剩余回 available，**绝不把 available 置 0**。
- **watchdog**：`GET /api/jobs` 会扫 **全站** `queued|running|staging_out`（不限当前用户）。`accruedFen = 核时 + token`（或测试 `forceAccruedFen`），**不含流程价**。≥ frozen → cancel + `paused_forfeit` + forfeit。
- **Token**：只 increment `TaskBill.tokenFen`。确认后对话会抬高 accrued，可能触发熔断；完成结算时 token 计入 actual，但 overflow 不再打 available。

失败结算（**仅适配器路径**）：`compute + token`（不含流程价）。用户取消：只结 `tokenFen`。

**复杂轨道不到结算函数。** `syncJob` 在 `adapter==="biogenius"` 且（`biogenius-v1` 或 `chainSteps`）时调用 `advanceBiogeniusOrchestration` 后立刻 return，不会走到后面的 `completed → settleBill` / `failed → settleBill`。看门狗只扫 `queued|running|staging_out`，Job 一旦被标完成或失败，冻结不会被熔断清掉。用户点取消仍走 `cancelJob` → 只收 token。

### 7.3 充值 / 支付

- `POST /api/wallet` → **410**，文案指向钱包页支付通道。
- `POST /api/payments` 建 `PaymentOrder`；沙箱可用 HMAC notify 入账（`PAYMENT_SANDBOX=1`）。`LIVE_PAYMENTS=1` 且通道密钥配齐才走「像生产」的 qr/redirect hint；真实微信/支付宝 SDK 下单仍基本是计划文档，不是完整生产闭环。
- 入账走 `rechargeInTx`：加 available + ledger `recharge` + `RechargeOrder`。
- 通道：`wechat` / `alipay` / `wecom` / `unionpay`（云闪付一条通道覆盖卡种）。默认 notify secret 有开发兜底字符串 `biogenius-dev-pay-notify`。

### 7.4 开票

- 用户：发票抬头 `InvoiceProfile`；对 **已完成充值订单的剩余可开票金额** 提交 `InvoiceRequest`（`pending`）。
- 运维：`/ops` 手工填 `invoiceNumber` / URL，标记 `issued` 或 `rejected`。
- `tax-control.ts`：`ManualTaxControlProvider`，注释写明不对接诺诺/百望。
- 注册赠送 50 积分（5000 fen）**没有** RechargeOrder，故 **不能开票**。

### 7.5 不变量对照

| 不变量 | 现状 |
| --- | --- |
| 未确认不冻 | 成立 |
| freeze/settle/forfeit/recharge 写 ledger | 成立；注册赠送、ops_adjust 不建 RechargeOrder |
| 整数分 | 成立 |
| 熔断不清零 available | 成立 |
| 确认幂等 | 中等：CAS + confirming 窗口；confirmed 仍写在 submit **之后**，但 submit 失败会解冻 |
| README「多退少补」 | 短路径：**多退成立，少补已关**。复杂轨道：完成/失败都不结算 |
| 复杂轨道冻结必有终态解冻 | **不成立**（`orchestration.ts` 无 `settleBill`） |

---

## 8. 工作台 UI 与路由

### 8.1 三栏（`src/components/workbench/`）

- **左 · 智生对话** `ChatPane`：快捷句（肺癌空间单细胞 TME、BioGenius 规划 ChIP-seq、单细胞 RNA-Seq）。计划卡点击把 `plan.id` 交给中栏。目录卡可 `POST /api/plans`。不拉历史；刷新丢对话（`Message` 表有记录）。
- **中 · 文件与计划** `PlanPane`：`PipelineCatalog` 按 Biomni 22 域分组；`FileUploader`（拖拽/分片）；确认按钮文案「确认并批准进入逐步编排」；勾选「使用演示数据」；人源 WGS disclaimer；链式计划按 `chainGroups` 分组渲染；`WorkflowPipeline` 展示 plan/confirm/execute/debug/check。
- **右 · 任务账单** `JobsPane`：2.5s 轮询；冻结/实结；失败显示「修订并再确认」；完成给 `<a href=/api/jobs/:id/download>`。

顶栏：可用积分 → `/wallet`，开票，运维，主题设置，退出（清 localStorage + `POST /api/auth/logout`）。

工作台 mode：代码默认 `orchestrate`，UI **不再提供** 探索/目录切换（`Workbench.tsx` 注释：analysis-only）。

### 8.2 页面路由

| 路径 | 作用 |
| --- | --- |
| `/` | 工作台 |
| `/login` | 预填演示号；短信可选（演示号沙箱免验证码） |
| `/register` | 手机号 + 密码 + 短信；赠送 50 积分 |
| `/wallet` | 余额、流水、`PayPanel` |
| `/invoices` | 抬头 CRUD + 按充值订单申请 |
| `/ops` | 管理员总览：任务、开票申请、流水 |
| `/ops/customers`、`/ops/customers/[id]` | 客户、改资料、调账（`ops_adjust`）、订单 |
| `/jobs/[id]` | 单任务日志 + 下载 |

无 Next middleware；`/ops` 页面先 fetch `/api/ops`，401/403 则显示管理员登录表单。

### 8.3 API 路由（均需会话，除非另注）

用户：`/api/auth/{login,register,me,logout,sms}`、`/api/chat`、`/api/plans`、`/api/plans/[id]/confirm`、`/api/jobs`、`/api/jobs/[id]`（GET sync / DELETE cancel / PATCH **410**）、`/api/jobs/[id]/download`、`/api/files`、`/api/files/inspect`、`/api/files/[...path]`（路径首段必须等于 userId）、`/api/uploads/*`、`/api/datasets`、`/api/projects`、`/api/wallet`、`/api/payments*`、`/api/invoices*`、`/api/bioskills`、`/api/openclaw-coverage`、`/api/object-store/put`。

运维：`/api/ops/login|logout`、`/api/ops`、`/api/ops/jobs/[id]`（`forceAccruedFen`，生产默认 403）、`/api/ops/invoices/[id]`、`/api/ops/customers*`。

---

## 9. Pipelines 目录

`PIPELINES.length === 69`，`COMING_SOON === []`。构成：

- **CORE 28**（`catalog.ts`）：plot / biogenius / bulk / scrna / enrichment / plot-pro / chip / atac / mirna / bulk-fastq / spatial-tx / scatac / trajectory / cell-comm / tcr-bcr / wes / wgs / metagenome / hic / methylation / sandbox-96 / perturb / proteomics / structure / multiomics-grn / gwas / tumor-mut / longread。
- **UPSTREAM_PROJECTS 28**：按 Biomni 空桶补的文献/酶动力学/影像/…/`sc-annotation-v1`/`sc-batch-v1`。描述写明本地 stub，不提交天河。
- **INDEPENDENT_PROJECTS 13**：ngs hub、bulk-bridge、空间专家节点、注释三层、st/spatial agent、ToolUniverse bus、TME。对应 OpenClaw 39 槽的自有 SKU，**不** vendoring `openclaw-*` 文件。

`pipelineMaturity`：

| 成熟度 | 数量 | ID |
| ---: | ---: | --- |
| demo | 2 | `plot-agent-v1`、`bulk-rnaseq-v1` |
| local-fastq | 1 | `bulk-rnaseq-fastq-v1` |
| hybrid | 18 | `biogenius-v1`、`scrna-seq-v1`、`plot-pro-v1`、`spatial-tx-v1`、`sc-annotation-v1` + 13 个独立链 SKU |
| stub | 48 | 其余（含 WGS/WES/Hi-C/96核等） |

正交轴 `formalUseOfSku`（`src/lib/pipelines/formal-use.ts`，与成熟度不是同一集合）：

| formalUse | 数量 | 含义 |
| ---: | ---: | --- |
| ready | 10 | plot/bulk/fastq、ngs hub、空间邻域/统计/结构域/通讯/反卷积、`plot-pro-v1` |
| needs_env | 11 | `biogenius-v1`、scrna/spatial hubs、注释三层、TME、ToolUniverse、bulk-bridge 等（要 conda/API） |
| stub | 46 | 占位交付 |
| blocked | 2 | `wgs-v1`、`wes-v1`（人源默认不可提交） |

「hybrid」= 目录/编排已接线，**真计算仍要 sc-base 等 compose**；缺省 local 适配器仍调用 stub 或网关 Class-1。不要把 hybrid / ready 读成「已在天河跑通」。空间专家节点 formalUse=ready 仍然走 `runPipelineStub`。

合规：

- `assertPipelineSubmittable`：`wgs-v1`/`wes-v1` 且 `inferSpecies===human`（缺省 species 当 human）→ 拒绝。`ngs-analysis-v1` 人源 + assay 像 WES/WGS 同样拒绝。小鼠可过。
- 对话 `coming_soon` 与同一句拒绝文案。
- `sandbox-96` **可以提交**（stub + 按时计价），对话「96核」却被 classify 拒绝——对话与目录不完全对称。

layerRole / gpuTier / externalDeps：见 `docs/layer-role.md`，与 `analysis-chain.ts` 一致。确认门：SKU 带 `api_key` 且环境无 LLM key → 抛错（demo 勾选可跳过）。

---

## 10. 数据面：上传、数据集、CLI

- 直传 `POST /api/files`（≤50MB，扩展名白名单含 fastq/bam/h5ad 等）。
- 分片 `POST /api/uploads/init` → parts → complete。
- 对象存储：`OBJECT_STORE=local` 落 `blobs/object-store/`；s3/cos/oss 签名直传。CLI `sync` 流式 PUT，不经 Next 内存。
- Dataset：`external_path`（`hpc:///...` 只登记 URI，不搬字节）、`object`、`web`。确认时 `datasetFileSpecs` 并入 params.files。
- CLI：`login` 把 token 写 `~/.biogenius/config.json`；`dataset create|list|register-path`；`sync <dir> --dataset`。

---

## 11. 安全 / 运维风险（相对 FLOW-REVIEW 的更新）

FLOW-REVIEW 基线是 `f3814bf`，多条 P0 已在后续 PR 修复。下面以 **今天** 为准。

### 仍尖锐

1. **复杂轨道冻结残留**：编排完成或 Check 失败后积分停在 `frozenFen`，账单保持 `running`。这是账本正确性缺口，不是文案问题。
2. **LLM 生成 bash 在网关机器执行**（`BioGenius.execute_TASK` → `subprocess.run`）。复杂轨道等于把模型输出当 shell。无租户隔离、无 seccomp。演示可接受，多租户生产不可。
3. **网关无鉴权**。谁能打到 `:43128` 谁就能 `/plan` `/execute`。默认绑 `0.0.0.0`。
4. **网关 JOBS 纯内存** + SQLite 单文件：多进程 / Serverless / 重启都会丢编排态。
5. **`GET /api/jobs` 的 watchdog 扫全站运行中任务**。任意登录用户轮询都会推进/熔断别人的作业（副作用，不一定是读越权）。
6. **演示账号写在源码与 README**；管理员 `admin123` 同样硬编码。Session TTL：用户 7 天，运维 12 小时，可吊销。
7. **支付沙箱**：默认 secret 有代码内兜底 `biogenius-dev-pay-notify`；`LIVE_PAYMENTS=0` 时 HMAC 可入账。充值上下限 100–5_000_000 fen。银联 live 验签路径仍偏沙箱 HMAC，不是完整银联证书验签。
8. **注册赠送无流水**；ops 调账写 `ops_adjust` 但不开发票。
9. **下载 `<a href>` 依赖 HttpOnly cookie**。只带 localStorage、不带 cookie 的纯 header 客户端会 401。Cookie 路径下这比旧的「落到 user-demo」安全。
10. **SMS**：默认 sandbox，演示号登录免码；`SMS_DEBUG=1` 会把验证码打到日志。
11. **Plot/Bulk 仍在 Node 进程算**（plot 有子进程，明确不是网络沙箱）。不是 HPC。
12. **`forceAccruedFen` 仍在 schema**；用户 PATCH 已 410，运维 PATCH 在 production 默认关，`OPS_TEST_HOOKS=1` 可开。
13. **Confirm 在 submit 成功后才标 confirmed**：CAS 降低了双冻概率，极端崩溃窗口仍在（freeze 已成功、进程在标 confirmed 前死掉 → 钱冻着、计划可能停在 confirming，30s 后可退回 draft 但需核对账单）。
14. **公开读接口**：`GET /api/bioskills`、`GET /api/openclaw-coverage` 无需会话（只读目录/覆盖率）。

### 已明显好转（相对 FLOW-REVIEW）

- `issueToken` 不再是 `sha256("zs:"+userId)`；不透明随机 token，只存哈希。
- 空 token / `?userId=` 不再冒充；`fallbackDemo` 默认关；API 用 `requireUserId`。
- `/api/ops` 要管理员 cookie。
- 演示用户读任意 blob 的后门已删（路径前缀必须等于 userId）。
- 无文件不再静默小鼠矩阵。
- submit 失败会 `settleBill(0)`。
- 用户侧「模拟欠费熔断」按钮已移除。

产品根仍无 `middleware.ts`（`upstream/` 里的不算）。

---

## 12. 对比 Biomni / BioMaster（仅限本仓库证据）

**不把 upstream README 的营销句当成智生已实现能力。**

| | 本仓库怎么用 |
| --- | --- |
| **Biomni**（`upstream/biomni`，commit `400c1f36`） | 22 个 `read_module2api()` 学科桶 = 目录分组的 **唯一** 分类规则。`BIOMNI_TOOLS` 登记 **224** 个工具 id → 映射到产品 SKU。运行时 **不** import `biomni` Python 包，不默认拉 11GB data lake（`external-deps` 注释写明）。 |
| **BioMaster**（`upstream/biomaster`，`v2.0-alpha1` @ `6f98a63`） | **185** 条 bioskills：146 shipped 可检索 + 39 条 proprietary `openclaw-*` 只做 alias→SKU。产品 SKU **禁止** `openclaw-` 前缀。编排门（Plan/Confirm/Execute/Debug/Check）注释写「BioMaster L4」，是智生自己的 `gates.py` / `workflow/stages.ts`，不是把 BioMaster 进程嵌进来。 |
| **vendor/biogenius** | 独立论文多智能体（bioRxiv 10.1101/2025.01.23.634608，见 vendor README）。产品网关包一层 HTTP + 硬门 + Class-1 stub。Vendor README 宣称的「全自动 RNA-seq/ChIP/scRNA/Hi-C/交互 UI」是 **上游项目能力清单**，不等于智生 69 SKU 都已接通那些工具。 |

一句话：智生是 **自有工作台 + 账本 + 薄网关**，用 Biomni 的领域分类和 BioMaster 的技能索引来填目录/检索，用 vendored BioGenius 来跑「能写 shell 的 Plan/Execute」演示。不是 Biomni 托管版，也不是 BioMaster 发行版。

---

## 13. 架构图（目标/当前叠层，与代码对齐）

```mermaid
flowchart TB
  subgraph ui [工作台 UI :43127]
    Chat[ChatPane 智生]
    Plan[PlanPane 文件/计划]
    Jobs[JobsPane 任务账单]
    Wallet["/wallet /invoices"]
    Ops["/ops 管理员"]
  end

  subgraph next [Next 产品壳]
    Auth[Session cookie + requireUserId]
    Engine[runZhisheng]
    Confirm[confirmAndSubmit]
    Bill[freeze / settle / forfeit]
    Cat[PIPELINES 69 SKU]
  end

  subgraph data [SQLite + blobs]
    PR[(prisma/dev.db)]
    BL[blobs/]
  end

  subgraph hpc [适配器]
    Loc[local / mock]
    YH[tianhe-yh yhbatch]
    BG[biogenius adapter]
  end

  subgraph gw [FastAPI 网关 :43128]
    Gates[gates.py]
    SR[step_runner Class-1 or LLM]
    BA[vendor BioGenius agents]
  end

  subgraph ref [只读 / 旁路]
    UP[upstream Biomni + BioMaster]
    SK[bioskills SKILL.md 索引]
    DEP[deploy/sc-spatial-tme compose]
  end

  Chat --> Engine
  Plan --> Confirm
  Jobs --> Confirm
  Engine --> Cat
  Engine -->|biogenius 对话| gw
  Confirm --> Bill
  Confirm -->|短路径| Loc
  Confirm -->|HIS 已配置| YH
  Confirm -->|v1 或 chain hub| BG
  BG --> Gates
  Gates --> SR
  SR --> BA
  Bill --> PR
  Loc --> BL
  Engine --> SK
  SK --> UP
  Cat -.-> DEP
```

实线 = 运行时会走到。虚线 = 元数据/安装文档，默认进程不启动 compose。

---

## 14. 既有文档 vs 代码缺口

| 文档 | 相对 `06ac5ee` |
| --- | --- |
| `docs/FLOW-REVIEW.md` | 基线 `f3814bf`，**大量过时**：鉴权 P0、ops 裸奔、COMING_SOON 非空、天河 throw、静默 demo 矩阵、scRNA→Bulk、少补扣 available、开放 PR 表。主路径「确认才冻钱」仍对。新审计以本文为准。 |
| `docs/layer-role.md` | 与 `analysis-chain.ts` 基本一致（39 槽、layerRole、gpuTier、externalDeps、TME hub、deconv 分叉）。 |
| `docs/chain-decomposition.md` | 模板与 UI 分组已落地。Gateway parent→child delegate **仍未接线**（文档已承认）。 |
| `docs/bioskills-install.md` | 185 / 146 / 39 与测试一致。 |
| `README.md` | 端口、演示号、网关、确认前 /plan 正确。「多退少补」的少补、以及「Plot 沙箱」需按本文理解。 |
| Vendor / upstream README | 上游项目自己的能力与许可证；不是智生交付清单。 |

---

## 15. 测试覆盖（当前 `tests/`）

`npm test` → `tsx --test tests/*.test.ts`。

> 说明：仓库里**不再有** `tests/gateway-gates.test.py` / `tests/gateway-auth.test.py`。
> 这两个测试 import 的 `integrations/biogenius/{gates,gateway,gateway_auth,step_runner,local_analyze,hash_embeddings}.py`
> 从未入库，任何干净克隆上必然 `ModuleNotFoundError`，而没有任何 workflow 执行它们 —— 属于「永远红、无人看」的孤儿测试。
> 随着 `biogenius-gateway` 服务退役（发布时 `BIOGENIUS_RELEASE_RETIRE_LEGACY_GATEWAY=1`），一并移除。
> 若未来需要恢复 legacy 网关的测试，必须先把上述模块入库再补测试，不能只补测试文件。

包括但不限于：`billing`、`auth`、`catalog`、`classify`、`chain-decompose`、`retrieve-revise`、`workflow-gates`、`biogenius-client`、`biogenius-demo-flow`、`jobs-flow`、`adapter`、`adapter-persist`、`tianhe`、`payments`、`invoice`、`sms`、`uploads`、`datasets`、`object-store-fastq`、`files`、`plot-isolated`、`layer-role`、`formal-use`、`bioskills-install`、`ops-customers`、`knowhow`、`pipeline-flows`、`workbench-mode`、`deploy-install`、HeroUI 外观。

仍偏薄的地方：网关进程级 e2e（真 LLM）、天河 live yhbatch（有 smoke 脚本 `npm run tianhe:smoke`）、多租户并发冻钱、网关重启后编排恢复、**biogenius 编排完成/失败后的 settleBill**（当前测试未覆盖该缺口）。

---

## 附录 A. 环境变量（无密钥值）

见 `.env.example`：`DATABASE_URL`、`HPC_ADAPTER`、天河 HIS/SSH、`DEEPSEEK_*` / `LLM_API_KEY`、`BIOGENIUS_GATEWAY`、对象存储、上传、短信、`RNASEQ_LOCAL_LITE`、支付沙箱/`LIVE_PAYMENTS`。空 LLM key 时短路径产品仍可用；复杂轨道除 `useDemoData` 外会在确认或 `/plan` 失败。

## 附录 B. 种子与常量

- 演示用户钱包：首次 seed `recharge` 20000 fen。
- 新用户：`availableFen: 5000`，无 ledger。
- Session cookie：`zs_session`；运维：`zs_ops`。
- 前端仍把 token 写入 `localStorage`（`zs_userId` / `zs_token`），请求同时带 header；登录响应也 Set-Cookie。

## 附录 C. 给技术创始人 / 投资人工程师的读法

若要判断「这能不能卖给实验室」：把 **确认门 + 人源拒绝 + 短路径账本** 视为已成形的产品骨架（注意复杂轨道完成不解冻，见 §7.2）；把 **69 SKU 目录** 视为可点击的路线图，其中真正非 stub 的分析只有 Plot/Bulk（及有条件 FASTQ）；`formalUse=ready` 的空间专家节点仍是 stub runner。把 **BioGenius 网关** 视为可演示的多智能体编排，依赖 LLM 写 shell，不是合规隔离超算。天河是 **有凭证才提交、无凭证就失败** 的诚实适配器，不是假集群。下一步若做生产，优先：编排终态结算/解冻、网关鉴权与租户沙箱、编排状态落库、结算文案与代码对齐、把 hybrid SKU 接到真实 `deploy/sc-spatial-tme` env 而不是继续 stub 交付。
