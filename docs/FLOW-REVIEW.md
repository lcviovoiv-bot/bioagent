# 智生云算（BioGenius）端到端逻辑审计

> 历史审计。正文记录 2026-09-14 的代码基线 `f3814bf`。文中状态、风险及「当前」描述均对应当时的记录。

> **历史审计**（基线 `f3814bf`）。当前 `main` 全系统深潜见 [`BIOGENIUS-DEEP-DIVE.md`](./BIOGENIUS-DEEP-DIVE.md)。下文多条 P0（鉴权、ops 裸奔、静默 demo 矩阵、天河 throw、scRNA→Bulk）已被后续 PR 修复，请勿当现状清单。

- **审计对象**：仓库根产品（`src/`、`prisma/`、`pipelines/`、`tests/`），基线 `main` @ `f3814bf`（含已合并的 PR #2 `upstream/` 快照）。
- **不在范围内**：`upstream/`（BioMaster / Biomni 第三方只读快照，产品运行时不 import）。
- **方法**：按真实函数追踪「入口 → 对话起草 → 确认冻结 → 调度 → 看门狗 / 结算」，对照 schema、测试与开放 PR。不臆造未实现行为。
- **结论（给产品负责人）**：首期主路径是通的——未确认不冻结、确认后预冻结、完成「多退少补」、欠费熔断不把可用余额清零。但鉴权是演示级、关闭品类主要靠目录白名单而非对话拒绝、Plot「沙箱」只有日志文案、适配器状态在进程内存里，生产化前有若干高优先级正确性/安全债。

---

## 1. 主路径（确认后才扣费）

```mermaid
sequenceDiagram
  autonumber
  actor U as 用户浏览器
  participant WB as Workbench
  participant Auth as /api/auth/*
  participant Chat as /api/chat
  participant ZS as runZhisheng
  participant PlanAPI as /api/plans/:id/confirm
  participant Jobs as confirmAndSubmit
  participant W as freezeForJob / ledger
  participant HPC as HpcAdapter (local|mock)
  participant Sync as syncJob + tickWatchdog

  U->>WB: 打开 /
  WB->>Auth: GET /api/auth/me (X-User-Id + X-Auth-Token)
  alt 无会话
    Auth-->>WB: 401
    WB->>U: 跳转 /login
    U->>Auth: POST /api/auth/login
    Auth-->>U: { user, token } → localStorage
  end
  U->>Chat: 「帮我做 bulk RNA-seq」
  Chat->>ZS: runZhisheng({ query, userId })
  Note over ZS: 可选 DeepSeek 只填回复文案<br/>正则决定是否 createDraftPlan
  ZS-->>WB: 计划卡片（status=draft，estimateFen）
  Note over W: 此时钱包不变
  U->>WB: 上传 counts/metadata（可选）
  U->>PlanAPI: 确认并提交
  PlanAPI->>Jobs: confirmAndSubmit(planId, userId)
  Jobs->>Jobs: 建 Job(queued) + stageInputs
  Jobs->>W: freezeForJob（余额不足 → 402）
  W-->>Jobs: TaskBill(running) + ledger freeze
  Jobs->>HPC: adapter.submit
  Jobs-->>WB: Job(running)，计划 confirmed
  loop 右侧栏 2.5s
    WB->>Sync: GET /api/jobs + GET /api/jobs/:id
    Sync->>HPC: status(externalId)
    alt 完成
      Sync->>W: settleBill（多退少补）
    else 累计 ≥ 冻结额
      Sync->>W: forfeitBill（不把 available 置 0）
    else 失败/取消
      Sync->>W: settleBill(compute+token 或仅 token)
    end
  end
```

状态机（Job.status，见 `src/lib/hpc/types.ts`）：

```mermaid
flowchart LR
  queued --> running
  running --> staging_out
  running --> needs_review
  running --> paused_forfeit
  running --> failed
  running --> cancelled
  staging_out --> needs_review
  needs_review --> completed
  queued --> failed
```

`needs_review` 在 `syncJob` 里是完成瞬间的短暂态：先写成 `needs_review` 再结算，最后写成 `completed`。工作台轮询通常只能看到 `queued` → `running` → `completed` / `failed` / `paused_forfeit` / `cancelled`。

---

## 2. 分阶段模块地图

| 阶段 | 谁拥有 | 关键符号 | 备注 |
| --- | --- | --- | --- |
| 页面壳 | `src/app/page.tsx` → `Workbench` | 三栏：智生 / 计划 / 任务 | 无 Next middleware；登录靠客户端 `GET /api/auth/me` |
| 注册 | `src/app/register/page.tsx` → `POST /api/auth/register` | `hashPassword` | 新用户钱包 **50 积分**（5000 分），**不写 ledger** |
| 登录 | `src/app/login/page.tsx` → `POST /api/auth/login` | `verifyPassword` + `issueToken` | 预填演示号 |
| 会话落到 API | `src/lib/client-auth.ts` `authHeaders` | `X-User-Id` / `X-Auth-Token` | 存在 `localStorage`（`zs_userId` / `zs_token`） |
| 身份解析 | `src/lib/auth.ts` `resolveUserId` | 头 / `?userId=` / 默认演示用户 | 绝大多数 API **缺会话会落到 `user-demo`** |
| 对话 | `ChatPane` → `POST /api/chat` → `runZhisheng` | 正则选流程 | LLM 不负责选 pipeline |
| 起草计划 | `createDraftPlan` | `AnalysisPlan.status=draft` | 只写估价，不冻钱 |
| 上传 | `PlanPane` → `POST /api/files` | ≤50MB，tsv/csv/txt/图 | 落到 `blobs/{userId}/{projectId}/in/` |
| 确认提交 | `POST /api/plans/[id]/confirm` | `confirmAndSubmit` | **唯一**正常冻钱入口 |
| 冻结 / 结算 / 熔断 | `src/lib/billing/wallet.ts` | `freezeForJob` / `settleBill` / `forfeitBill` | 每次必须插 `WalletLedger` |
| 看门狗 | `src/lib/billing/watchdog.ts` `tickWatchdog` | 累计 ≥ 冻结额 → `paused_forfeit` | `GET /api/jobs` 会扫 **全部** 运行中任务 |
| 适配器 | `getAdapter` | `local`（默认）/ `mock` / `tianhe-yh`（抛错） | 状态存在 **进程内 Map** |
| Plot | `src/lib/plot/run.ts` `runPlot` | 出 SVG | **无**真实禁网/超时；日志写 `sandbox=no-network timeout=120s` |
| Bulk RNA-Seq | `runBulkRnaseqLocal` + `runDeseqLike` | counts 直入 | 跳过 FASTQ/HISAT2 |
| 天河模板 | `pipelines/submit_rna_seq.yhbatch.sh` | `yhbatch` 注释 | **运行时从未调用** |
| 钱包页 | `/wallet` → `GET/POST /api/wallet` | 同一 `UserWallet` + `WalletLedger` | POST 是「演示充值」，无支付通道 |
| 运维页 | `/ops` → `GET /api/ops` | 全站任务 + 流水 | **无鉴权** |
| 交付 | `GET /api/jobs/[id]/download` | `tar` 打包 `out/` | `<a href>` **不带** 会话头 |
| 种子 | `prisma/seed.ts` | 林研 / 200 积分 / admin | 演示号写在源码常量里 |

数据模型（钱与任务）在 `prisma/schema.prisma`：`User`–`UserWallet`–`WalletLedger`（注释要求 append-only）、`AnalysisPlan`、`Job`、`TaskBill`（1:1 Job）。

---

## 3. 鉴权 / 会话

### 3.1 注册

`POST /api/auth/register`（`src/app/api/auth/register/route.ts`）：

1. 大陆 11 位手机号、密码 ≥ 6。
2. 手机号唯一，否则 409。
3. `newId("user")` + `hashPassword`（scrypt，盐写在哈希串里）。
4. 同时创建：钱包 `availableFen: 5000`、项目「默认项目」。
5. 返回 `publicUser` + `issueToken(user.id)`；前端 `saveSession`。

**缺口**：初始 50 积分没有 `WalletLedger` 行，与 schema 注释「Never update available/frozen without a row here」不一致。`AdminUser` 会在 seed 里写入，注册流程不用它。

### 3.2 登录与演示账号

- 演示：`DEMO_USER_ID = "user-demo"`，手机 `13800138000`，密码 `demo1234`（`src/lib/auth.ts` + `prisma/seed.ts`）。钱包 **20000 分 = 200 积分**，并写一条 `kind=recharge` 流水。
- `POST /api/auth/login`：按手机号查找，`verifyPassword` 失败则 401。
- 登录页把演示号预填在输入框里。

工作台 `Workbench.loadMe` 调用 `GET /api/auth/me`，这是少数使用 `resolveUserId(req, { fallbackDemo: false })` 的接口：没带头则 401 → 跳转 `/login`。因此 **UI 会逼登录，API 大多不会**。

### 3.3 身份如何到达 API

```
localStorage zs_userId / zs_token
        ↓ authHeaders()
X-User-Id  +  X-Auth-Token
        ↓ resolveUserId()
候选 = Header 或 ?userId=
        ↓
若带了 token：必须等于 issueToken(userId)
若没带 token：tokenMatches 直接 true
        ↓
库里有这个 User → 用该 id；否则（默认）退回 user-demo
```

`issueToken` 是 `sha256("zs:" + userId)` 的前 32 位十六进制，**不是**随机会话、无过期、不落库。知道 `userId` 就能算出 token。

`tokenMatches`：`if (!token) return true`——只传 `X-User-Id`（或 `?userId=`）即可冒充该用户（只要该 id 存在）。

除 `/api/auth/me` 外，`resolveUserId` 默认 `fallbackDemo !== false`，无头请求变成演示用户。影响：未登录可聊、可确认、可冻 **演示钱包**；`POST /api/wallet` 也可给演示账户加积分。

产品根 **没有** `middleware.ts`（`upstream/` 里的不算）。

---

## 4. 工作台：对话 → 计划卡 → 文件 → 确认

三栏均在 `src/components/workbench/`。

1. **左 · 智生**（`ChatPane`）  
   `POST /api/chat` `{ query, conversationId }`。快捷句：Bulk RNA-Seq / 火山图 / 查积分。计划卡点击把 `plan.id` 交给中间栏。

2. **中 · 文件与计划**（`PlanPane`）  
   `GET /api/projects` 取当前用户**最早一个**项目（`ensureProject`）的文件与最近 10 条计划。上传 `FormData` → `POST /api/files`。确认：`POST /api/plans/:id/confirm`。已 `confirmed` 的按钮禁用。文案写明人源 WGS 不承接、未确认不扣费。

3. **右 · 任务账单**（`JobsPane`）  
   每 2.5s：`GET /api/jobs`（内部 `tickWatchdog()`）再 `GET /api/jobs/:id`（`syncJob`，真正结算）。展示冻结/实结、日志；完成态给下载链；运行态有 **「模拟欠费熔断（测试）」**，会 `PATCH` `forceAccruedFen`。

对话本身 **不改钱包**（除非已有 `TaskBill.status=running`，见 §5.3 Token）。计划卡片上的 `estimateFen` 只是展示。

---

## 5. Agent 路由：意图 → AnalysisPlan / pipeline

**主分支现状：正则为主，LLM 为辅文案。** 入口 `runZhisheng`（`src/lib/agent/engine.ts`）。

```mermaid
flowchart TD
  Q[用户 query] --> LLM{DEEPSEEK_API_KEY?}
  LLM -->|有| DS[callDeepseek：只生成 reply + tokenFen]
  LLM -->|无 / 失败| Empty[reply 空，tokenFen 默认 8]
  DS --> RE{正则 if/else}
  Empty --> RE
  RE -->|积分|钱包|余额| W[wallet 卡，不建计划]
  RE -->|画图|火山|pca|plot| P[createDraftPlan plot-agent-v1]
  RE -->|rna|转录组|差异|deseq|bulk| R[createDraftPlan bulk-rnaseq-v1]
  RE -->|流程|pipeline|能做什么|服务| C[目录卡含 COMING_SOON]
  RE -->|其它| H[帮助 + 仅开放 PIPELINES]
```

要点（以 **main 代码** 为准，不是 PR #4）：

| 项 | 实际行为 |
| --- | --- |
| 谁选 pipeline | **正则**。DeepSeek system prompt 禁止编造价格、禁止声称已提交；它 **不能** 创建计划。 |
| 默认样本 | Bulk 写死 `sampleCount: 6`，`species: mouse`，treat/ctrl。Plot 按 pca/柱/火山猜 `kind`。 |
| 未匹配 | 不建计划，不扣费。 |
| 「单细胞 RNA」 | `/rna/` 会命中 **Bulk RNA-Seq**（关闭品类未先拒绝）。 |
| 「人类全基因组 / WGS」 | 不匹配 plot/rna → 帮助语；**没有** `refuse` 卡。 |
| Token | 无 LLM 时每句仍 `tokenFen = 8`。有运行中账单则 `addTokenFen`。 |

`POST /api/plans` 可绕过对话直接 `createDraftPlan`。`getPipeline` 只认 `plot-agent-v1` | `bulk-rnaseq-v1`，其它 id（`wgs-v1` 等）抛 `unknown pipeline` → 400。这是关闭品类的 **硬闸**，对话层不是。

---

## 6. 计费：估价 → 冻结 → Token → 看门狗 / 熔断 / 结算

单位：`1 积分 = ¥1 = 100 分`。核时展示价 `FEN_PER_CORE_HOUR = 5`（¥0.05）。缓冲 `ESTIMATE_BUFFER = 1.3`。见 `src/lib/money.ts`。

### 6.1 估价（确认前，只读）

`estimateFrozenFen`：

```
max(ceil(coreHourFen(cpus, timeSec) * 1.3), coreHourFen(cpus, timeSec))
  + tokenEstimateFen + pipelinePriceFen
```

因 1.3>1，`max` 的第二项恒不占优。

目录价（`pipelinePriceFen`）：

- Plot：`PLOT_PRICE_FEN = 40` / 次  
- Bulk：`BULK_RNASEQ_PER_SAMPLE_FEN = 600` × `max(1, sampleCount)`

起草与冻结都传 `tokenEstimateFen: 15`。

**数值例子（默认参数）**

| 流程 | 算法价 | 核时（缓冲后） | Token 预估 | 冻结 |
| --- | --- | --- | --- | --- |
| Plot（1 核 × 120s） | 40 | 2 | 15 | **57 分 ≈ 0.57 积分** |
| Bulk（6 样本，4 核 × 600s） | 3600 | 6 | 15 | **3621 分 ≈ 36.21 积分** |

演示 200 积分、新用户 50 积分都够跑默认 Bulk。工作台「未确认不会扣费」与代码一致：`createDraftPlan` 只 INSERT `AnalysisPlan`。

### 6.2 冻结（确认时）

`confirmAndSubmit` → `freezeForJob`（同一 Prisma 事务）：

1. 读钱包；`availableFen < frozenFen` → `InsufficientBalanceError`。  
2. `available -= frozen`，`frozen += frozen`。  
3. 建 `TaskBill`（`estimateFen`/`frozenFen`，`status=running`）。  
4. `WalletLedger.kind = "freeze"`。

API：`POST /api/plans/[id]/confirm` 捕获该错误 → **HTTP 402** + `needFen` / `availableFen`。`confirmAndSubmit` 在 freeze 失败时把已建 Job 标 `failed` 再抛出——**此时无账单**（Job 建在 freeze 之前）。

### 6.3 Token 累加

`addTokenFen` 只 `increment` `TaskBill.tokenFen`，**不**动钱包、不写流水。来源：

- 对话：若存在最新 `status=running` 的账单，把本轮 `tokenFen` 加上（无 LLM 也是 8）。  
- 结算时 `actualFen` 含 `job.bill.tokenFen`。

因此：**确认前聊天不收费；确认后聊天会抬高该任务实结。** 预估只有 15 分，多句对话或大 LLM usage 会走「少补」（从可用余额再扣）。

### 6.4 看门狗 / 熔断

`tickWatchdog`（`GET /api/jobs` 无 id 调用，扫所有 `queued|running|staging_out`）：

- 用适配器 `status()` 取 `elapsedSec`；失败则用 `startedAt` 墙钟。  
- `accruedFen = coreHourFen(cpus, elapsed) + tokenFen`，或测试字段 `forceAccruedFen + tokenFen`。  
- **累计 ≥ `bill.frozenFen`**：`adapter.cancel` → Job `paused_forfeit` → `forfeitBill`。  
- 适配器 `completed/failed/cancelled` 只记入返回值，**这里不结算**（交给 `syncJob`）。

`forfeitBill`：从冻结里扣 `min(actual, frozen)`，剩余解冻回 **available**；注释与实现都是 **绝不把 available 置 0**。溢出部分 **不**从 available 再扣（与 `settleBill` 不同）。测例：`tests/billing.test.ts`。

生产 UI 的「模拟欠费熔断」走 `PATCH /api/jobs/:id` 写 `forceAccruedFen` 再 `tickWatchdog(id)`。该 PATCH **未校验 Job 归属**（`update({ where: { id } })`）。

### 6.5 结算（多退少补）

`syncJob` 在适配器 `completed` 时：

```
computeFen = coreHourFen(cpus, elapsedSec)
actualFen  = compute + tokenFen + pipelinePriceFen(pipeline, sampleCount)
settleBill({ actualFen })
```

`settleBill`：

- 已 `settled`：幂等返回。  
- `charge = min(actual, frozen)`，`refund = frozen - charge` 回 available。  
- `overflow = actual - frozen`，再从 available 扣 `min(overflow, available)`（少补）。  
- 若 overflow 仍大于 available，**差额被静默丢掉**（`actualFen` 仍写成全额）。  
- 流水 `kind=settle`。

失败/取消：`actualFen = compute + token`（**不含**流程价）。用户取消（`cancelJob`）：只结 `tokenFen`。

### 6.6 余额不足 / 未付

| 场景 | 行为 |
| --- | --- |
| 确认时 available < 估价 | 402，钱包不动；Job 行变为 `failed` 且无 TaskBill |
| 跑着把 Token/核时堆过冻结额 | 看门狗熔断，解冻剩余，available 不清零 |
| 完成时实结 > 冻结 | 从 available 再扣，扣到 0 为止，不记欠款 |
| 钱包页「演示充值」 | `POST /api/wallet` 任意 `amountFen`，ledger `recharge`，无支付、无上限 |
| 无真实支付 | main **没有** 微信/支付宝；那是开放 PR #6 |

### 6.7 钱相关不变量（代码意图 vs 现状）

| 不变量 | 状态 |
| --- | --- |
| 未确认计划不冻、不结 | **成立**（对话只 draft） |
| 冻结与结算都写 ledger | **freeze/settle/forfeit/recharge 成立**；注册赠送、seed 重复跑会破 |
| Ledger append-only | **无 update/delete API**；靠约定 |
| 整数分 | **成立**（`Math.round` / `Math.ceil`） |
| 熔断不清零 available | **成立**（`forfeitBill` + 看门狗在冻结帽处跳闸，见 `de7eaf6`） |
| 确认幂等 | **弱**：`status=confirmed` 才短路；confirmed 写在 `adapter.submit` **之后**，双击可冻两次 |
| 先确认再调度 | **基本成立**；但 Job 行在 freeze 前已插入 |

---

## 7. 任务生命周期：Plot vs Bulk；mock vs local

### 7.1 提交顺序（`confirmAndSubmit`）

1. 校验计划属于该用户。  
2. 已 confirmed → 返回已有 Job。  
3. 建工作目录 `blobs/{user}/{project}/{job}/in|out`。  
4. `stageInputs`。  
5. INSERT Job `queued`，`adapter = HPC_ADAPTER || "local"`。  
6. `freezeForJob`。  
7. `getAdapter().submit`。  
8. 计划 → `confirmed`，Job → `running` + `externalId` + `startedAt`。

第 6 成功、第 7 抛错：钱已冻、计划仍是 draft、Job 停在 queued——**确认可再点，再冻一笔**（高优先级）。

### 7.2 输入暂存（`stageInputs`）

拷贝该项目 `kind=input` 且文件名含 `count` 或后缀 tsv/csv 的文件。名字含 `meta` → `metadata.tsv`，否则 Plot 用 `table.tsv`、其它用 `counts.tsv`。多文件会互相覆盖。拷贝数为 0 时 **静默改用** `data/demo/counts.tsv` + `metadata.tsv`（Plot 优先 `deg.tsv`）。用户可能以为在跑自己的数据。

### 7.3 适配器

| 适配器 | 选择 | 行为 |
| --- | --- | --- |
| `local` | 默认 | `LocalRunnerAdapter`：`submit` 后 `void this.run()`。Plot → `runPlot`；Bulk → `runBulkRnaseqLocal`；其它 → `unsupported pipeline`。状态在模块级 `Map`。 |
| `mock` | `HPC_ADAPTER=mock` | 不跑分析；Plot 约 1s、其它约 4s 报 completed。`syncJob` 在 mock 完成时 **补跑** 本地 Plot/Bulk 当夹具。 |
| `tianhe-yh` | 同名 | `getAdapter` **直接 throw**（「首期未启用」）。脚本只是人工模板。 |

**进程重启后 Map 清空**：`status()` 返回 `failed` / `unknown job`，`syncJob` 会按失败结算。不适合多进程/Serverless。

`cancel`：只把内存 `cancelled=true`。local 的 `run()` 几乎只在开头检查该标志，跑到一半取消不会杀计算。

### 7.4 Plot vs Bulk

- **Plot**：读 `in/table.tsv`，火山/柱/「PCA 替代（样本均值柱状图）」，写 `out/{kind}.svg`。main **没有** fetch 拦截、路径沙箱、120s 超时——这些只在开放 PR #4 的 `runPlotInSandbox`。  
- **Bulk**：跳过 QC/比对；`parseCounts` + `parseMeta` + size-factor/t 检验/BH（演示，不是 DESeq2）。每组 <2 样本抛错。产出 `deg.tsv`、`volcano.svg`、`report.md`（报告里再次声明不接人源 WGS）。

完成：`indexOutputs` 把 `out/` 登记为 `ProjectFile`（size 恒 0）。下载：`tar -czf delivery.tgz out`。

工作台 `<a href=/api/jobs/:id/download>` **不带** `X-User-Id`，服务端落到 `user-demo`，注册用户的包会 404。同页「模拟熔断」则用了 `authHeaders()`。

---

## 8. 关闭品类：人源 WGS / 单细胞

目录（`src/lib/pipelines/catalog.ts` `COMING_SOON`）：`scrna-seq-v1`、`wgs-v1`。运维页灰显「即将上线」。

**main 上真实闸门**

| 点 | 能否拦住提交 | 说明 |
| --- | --- | --- |
| `getPipeline` / `pipelinePriceFen` | **能** | 未知 id 抛错；确认与 `POST /api/plans` 都走这里 |
| `LocalRunnerAdapter` | **能**（第二道） | 非 plot/bulk → failed |
| `runZhisheng` 正则 | **不能可靠拒绝** | 无 WGS/scRNA 分支；「单细胞 RNA」会起草 Bulk |
| DeepSeek 提示 | 仅文案 | 仍可能谈 WGS；不建计划 |
| 计划栏 disclaimer | 仅文案 | 不拦 API |
| `yhbatch` 的 hg38 | 未接入 | 不构成执行面 |

结论：关闭品类靠 **pipeline 白名单 + local 适配器**，不靠对话策略。用开放 id 提交永远可以；用关闭 id 走 API 会 400/任务失败，**不会**冻到 WGS 价（根本没有定价函数）。对话可能把 scRNA 错配成 Bulk 并在用户确认后冻 Bulk 的钱、跑 counts 演示——产品语义错误，计费仍按 Bulk。

---

## 9. 钱包 / 运维与同一本账

- **钱包页** `GET /api/wallet`：当前用户的 `UserWallet` + 最近 50 条 `WalletLedger` + 20 条 `TaskBill`（UI 只渲染流水）。`POST` 演示充值 100 积分（10000 分）走同一 `recharge()`。  
- **运维页** `GET /api/ops`：**不过** `resolveUserId`，返回全站 PIPELINES、COMING_SOON、最近 50 Job（含 `user.phone`）、40 条流水。与用户钱包是同一 `WalletLedger` 表，只是全局窗口、无角色校验。seed 的 `admin` / `admin123` **没有**登录路由。

---

## 10. 开放 PR 会不会改核心流

对照 **main @ f3814bf**。#2 已合并。

| PR | 相对 main | 对「对话→确认→冻结→结算」 |
| --- | --- | --- |
| **#2** vendor `upstream/` | 已合入 | **无**。产品不 import `upstream/`。 |
| **#1** BioGenius 品牌 + `vendor/biogenius` 网关 | 开放 | **有，且削弱关闭品类。** 新增 `biogenius-v1` 与 `classifyZhishengQuery`：`单细胞\|wgs\|全基因组` → 调 Python Plan Agent 并起草可确认计划；`COMING_SOON` 几乎清空。冻钱仍在确认后。人源 WGS 仅当「人源.*WGS」才 `coming_soon`。 |
| **#3** TB 登记 + CLI + 体检（基于 #1） | 开放 | **数据面有，账本无。** `hpc://` / `biogenius sync` / 表型体检；对话多 `data_qa`。确认冻结未改。scRNA/WGS 仍可能进 BioGenius 规划。 |
| **#4** 检索 / Know-How / 失败修订 / 真沙箱 | 开放（基于 main） | **Agent 层有，账本无。** `matchClosedOffering` **先拒绝** WGS/scRNA；检索选流程，正则兜底；失败只出新 draft。`runPlotInSandbox` 才有禁网+超时。`runZhisheng` 仍不在修订时建 TaskBill。 |
| **#5** 浅色主题 | 开放 | **无。** 主题 token / 设置 Sheet。 |
| #6 / #7（未点名） | 开放 | #6 钱包支付通道（改充值，不改冻结）。#7 大文件分片（改上传，不改结算）。#5 内容已被 #6 声明吸收。 |

**审计基线仍是 main 的正则 Agent + 本地/Mock HPC。** 合 #1/#3 会把「关闭品类」从硬拒绝变成「可以规划、确认后执行 vendor 网关」。合 #4 会补上 main 缺失的对话拒绝与 Plot 边界。

---

## 11. 风险 / 缺陷 / 死路

严重度：P0 资金或越权；P1 错误分析/任务丢失；P2 演示可接受、上线前要改。

### P0

1. **演示级鉴权可冒充任意用户**  
   `tokenMatches` 空 token 为真；token 由 userId 哈希；`?userId=` 同样生效。`src/lib/auth.ts` `resolveUserId` / `issueToken`。

2. **API 默认身份 = 演示用户**  
   除 `/api/auth/me` 外缺头即 `user-demo`。可消耗演示余额、给演示钱包充值。

3. **运维接口裸奔**  
   `GET /api/ops` 泄漏手机号、任务、流水。`src/app/api/ops/route.ts`。

4. **确认非原子 → 双冻**  
   `confirmed` 写在 `adapter.submit` 之后；并发确认两个 Job、两笔 freeze。`confirmAndSubmit`。

5. **submit 失败留下冻结**  
   freeze 成功、`adapter.submit` 抛错：计划仍 draft，无解冻。用户再点确认再冻一次。

6. **生产测试钩子可熔断任意 Job**  
   `PATCH /api/jobs/:id` 按 id 写 `forceAccruedFen`，不校验归属；工作台对所有人显示「模拟欠费熔断」。

### P1

7. **适配器状态只在内存**  
   重启/多实例 → `unknown job` → 按失败结算。`src/lib/hpc/local.ts`、`mock.ts`。

8. **Plot 沙箱是文案**  
   `runPlot` 在 Node 进程写 SVG；日志声称 `sandbox=no-network timeout=120s`。真沙箱在 PR #4。

9. **scRNA 对话会起草 Bulk**  
   `/rna/` 先于关闭品类；用户确认后按 Bulk 计费并跑 counts 演示。

10. **无文件仍跑 demo 矩阵**  
    `stageInputs` 拷贝数为 0 时静默用小鼠 demo。

11. **注册用户下载 404**  
    交付 `<a href>` 不带会话头 → 身份变成 demo。

12. **演示用户可读他人 blob**  
    `GET /api/files/[...path]`：`userId === "user-demo"` 跳过路径前缀校验。

13. **完成结算可能超过冻结且不记欠款**  
    对话 Token 无帽；`settleBill` 从 available 扣到 0 后丢差额。看门狗的累计 **不含** 流程价，Bulk 很难靠看门狗拦住 Token 溢出（冻结额被 3600 分流程价撑得很大，accrued 却只有核时+token）。

14. **失败任务结算不含流程价、取消几乎只收 token**  
    可能合理，但未在产品文案中写清；与成功路径不对称。

### P2

15. 注册赠送 50 积分无流水；`AdminUser` 死数据。  
16. 无 LLM 时每句仍准备 8 分 token（有 running 账单才会加上）。  
17. `estimateFrozenFen` 的 `max(buffered, wallCap)` 冗余。  
18. `Job.forceAccruedFen`、工作台熔断按钮不应出现在非测试环境。  
19. 天河路径是死代码（选 `tianhe-yh` 直接抛错）。  
20. `indexOutputs` 的 `size: 0`；PCA 不是 PCA。  
21. 钱包充值无支付、无上限、无风控。  
22. `ChatPane` 不拉历史；刷新丢失对话（库里有 `Message`）。  
23. seed 的 admin 密码与演示密码写在源码（文档已公开演示号；admin 未使用但仍敏感）。  
24. SQLite + 单进程假设：与「云算」部署模型冲突。

---

## 12. 建议下一刀（只列项，本审计不改代码）

1. `resolveUserId` 一律 `fallbackDemo: false`；空 token 失败；token 改为随机、可吊销、带 TTL；去掉 `?userId=`。  
2. `confirmAndSubmit` 单事务：冻钱 + 标记 confirmed **早于** submit；失败补偿 `forfeitBill`/`settleBill(0)`；用 `status` 或唯一约束防双提交。  
3. 对话层显式拒绝 WGS / scRNA（可摘 PR #4 `policy.ts`），且拒绝优先于 `/rna/`。  
4. 删除或用 `NODE_ENV` 关掉 `forceAccruedFen` PATCH 与「模拟欠费熔断」。  
5. `/api/ops` 鉴权；演示用户不要跨前缀读 blob。  
6. 下载接口用 cookie 或短时签名 URL；`<a href>` 才能工作。  
7. 适配器状态落库（或至少 externalId 可从磁盘恢复）；local 取消要能打断。  
8. 注册/赠送写 ledger；充值走真实支付（PR #6 方向）并封死任意 POST 加款。  
9. Plot 走 PR #4 沙箱；不要在日志里假装已经禁网。  
10. Token：确认前 0；确认后计入预估帽或单独冻结，避免少补把 available 打到 0 还不记账。

---

## 附录 A. 测试覆盖（main）

`npm test` → `tsx --test tests/billing.test.ts`：

- `estimateFrozenFen` 为整数且含流程价 + 缓冲  
- 余额不足 freeze 抛错且钱包不变  
- `forfeitBill` 不清零 leftover，且有 freeze/forfeit 流水  
- `accruedFen` 的 `forceAccruedFen` 钩子  

**没有** 测：鉴权、确认幂等、submit 失败补偿、关闭品类、适配器重启、对话正则。PR #4 才加 `tests/agent-eval.test.ts` / `tests/sandbox.test.ts`。

## 附录 B. 环境变量（不含密钥值）

`.env.example`：`DATABASE_URL`（SQLite 文件）、`HPC_ADAPTER`（`local`|`mock`）、`DEEPSEEK_API_KEY` / `BASE_URL` / `MODEL`。空 KEY 则整段 LLM 跳过，产品仍可用。
