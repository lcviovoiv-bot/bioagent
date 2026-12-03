# 上游增量总账（2026-11-20 全量穷尽）

> 第三份，接 `INCREMENT-20261120.md`（上午）与 `INCREMENT-20261120-B.md`（下午第一轮）。
> 本轮目标：把「增量」这个词穷尽掉——不是抽样，是逐 id、逐页、逐字段地对着基线算差。
> 全部只读。账号此刻仍在跑任务（41 个会话，最新 16:51 CST），因此没有建会话、没有写任何远端业务数据。

## 0. 增量总览：九个面，十一个实际变化点

| # | 面 | 基线 | 今天 | 变化 | 证据级 |
|---|---|---|---|---|---|
| 1 | 公开 API（v1） | 11-07 `openapi.json` | sha256 同 | **0** | A 字节级 |
| 2 | 文档站 | 11-07 52 页 | 52 页 | **+1 页 / 7 页改写** | A 全文 diff |
| 3 | 内部 API（v2） | 文档 238 条模式 | 114 条实测路径 | **+16 族** | A 代码静态 |
| 4 | 部署配置 `__app_config__` | 未知 | 19 个 features 门 | **首次拿全** | A 服务端注入 |
| 5 | 运行时 flags | 10-20 26 条 | 28 条 | **+6 / −4 / 2 值变** | A id 级 |
| 6 | Capabilities | 10-20 81 条 | 84 条 | **+3 / 1 重绑** | A id 级 |
| 7 | Skills（系统） | 10-20 90 条 | 100 条 | **+11 药化 / 3 改名 / 1 删** | A id+名 双算 |
| 8 | 模型档 | 10-20 3 档 | 4 档 | **+Adaptive，Max 换到 OpenAI** | A id 级 |
| 9 | 编排层 | 未见 | swarm + child task + fork + A3 | **全新面** | B 代码静态 |

证据级说明：A = 字节级/API 实测差值；B = 前端代码静态反解（未跑通运行时）；C = 文档声明未验证。**本报告没有 C 级结论冒充 A 级**。

## 1. 主机与部署：两个纠正

| 上午的判定 | 实际 | 影响 |
|---|---|---|
| `docs.phylo.bio` 不可达 → 记为边界 | 文档站在 **`docs.biomni.phylo.bio`**（Mintlify，52 页，`llms-full.txt` 157,814 B） | 上午「内容面无增删」只对营销站成立 |
| 应用域只有 `biomni.phylo.bio` | **`app.phylo.bio` 301 → `biomni.phylo.bio`** | 别名，不是新实例 |

主机名来源仍是 `__app_config__.docsUrl`。文档站 `docsConfig` 里 `navbar.primary.href` 也指向 `app.phylo.bio`，两处一致。

`llms-full.txt` 里新出现一条横幅：「This file is very large and may be truncated」。这是 Mintlify 侧加的，不是产品变化；但它解释了为什么逐页 HTML 仍然必须留档。

## 2. 公开 API：字节级零变化

```
11-07  docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json
今天   docs.biomni.phylo.bio/api-reference/openapi.json
sha256 c5314405639623f3797e1cc798e10f0...（两者相同，107,496 B）
```

17 paths / 24 operations / 38 schemas，`paths`、schemas 集合、每字段与 enum、`required` 全同。13 天一个字节没动。

结论不是「没增量」，而是**上游把公开 API 当承诺冻结了，新能力一律先上内部 v2 面**。判断「哪些是我们必须对齐的对外契约」，答案只有这 24 个操作。

文档写死的数值（我们已经全部对上，除了两条，见 §11）：

| 端点类 | 限额 | 我方 |
|---|---|---|
| task 创建 / 发消息 / review | 60/min | ✅ |
| cancel（task 与 message）/ 删 task | 120/min | ✅ |
| project 建改删 | 60/min | ✅ |
| files 三步上传 | 300/min | ✅ |
| **GET results** | **60/min** | ❌ 走 read=600 |
| file content / result download | 300/min | ✅ |
| 其余 GET | 600/min | ✅ |

并发 10 个任务、`429` + `too_many_running_tasks`、错误信封五类、`retry-after` —— 全部一致。缺的是三个响应头 `phylo-ratelimit-requests-{limit,remaining,reset}`。

## 3. 内部 v2 面：114 条路径，16 条新族，已饱和

本轮把 chunk 覆盖从 4 个页面（`/new`、`/skills`、`/pipelines`、`/projects`）扩到 **task 页**（再抓 67 个 chunk、5.8 MB）。合并后：

```text
app chunks   56 个 / 4.1 MB  → 107 条路径
task chunks  67 个 / 5.8 MB  → 114 条路径
合并去重                          114 条
```

task 页只多出 7 条，且 7 条全部在文档历史集合里（`/v2/feedback`、`/v2/feedback/experience`、`/v2/feedback/session/{id}`、`/v2/surveys/product-nps*` 等）。**这说明内部 v2 面已经基本抓全了**——再加一个页面几乎不产生新路径。

16 条新族（历史文档 238 条模式 + MANIFEST 1758 行都没有）：license ×3、dictation ×1、product-analytics ×2、public-platform-notice ×1、agent/files ×2、files ×4（folder-contents / folders/download / project-uploads / apps preview）、admin/team-profiles ×1、users/me/default-org ×1、users/organizations/{org}/users ×1。契约表见 `INCREMENT-20261120-B.md` §3。

匿名侧新增实测（本轮）：

| 请求 | 结果 | 读法 |
|---|---|---|
| `POST /v2/feedback` | 401 | 存在，需会话 |
| `GET /v2/feedback/session/{id}` | 401 | 存在 |
| `POST /v2/feedback/experience` | **405** | 存在但方法不是 POST（GET/PUT） |
| `GET /v2/surveys/product-nps` | 404 | 路径要带后缀，不是裸路径 |
| `GET /v2/redoc` `/v2/openapi.json` `/v2/docs` | 404 | 内部 API **不暴露 schema** |

`/v2/redoc` 是假阳性（GTEx 外链），已剔除。

## 4. 部署级配置：19 个门（首次拿全）

`__app_config__` 是服务端注入的 JSON，匿名可读。它与 28 个运行时 flag 是**两层**，混用会得出错误结论。

| 类 | 字段 | 值 |
|---|---|---|
| 部署形态 | `enterpriseDeployment` | `false`（saas） |
| | `enterpriseMemberManagementMode` | `idp_managed` |
| | `sessionDetailSource` | `clickhouse` |
| 运维 | `maintenance` | `{mode:false, message, endTime}` |
| 外部 | `sentry.dsn` / `pylonAppId` | 公开 DSN / 客服组件 |
| 特性（19） | `enableProductAnalytics` `enableApps` `enableCloudStorage` `enableMcpConnectors` `enableCustomModelProfiles` `enableOrgSwitcher` `enableAutoMode` `enableAnnualBilling` `useHpcPipelines` | `true` |
| | `enableEnterpriseExternalIntegrations` `enableCronJobs` `enableCustomerBucketsUi` `enableCustomerBucketUploads` `enableDevRawTokenUsage` `enableGeneralSubagents` `enableAiDisclaimer` `enableEuAiActControls` `showSubagentTrace` | `false` |
| | `showModelSelector` | `null` |

`maintenance` 是个我们完全没有的面对：在线维护开关，带文案与结束时间。

## 5. 运行时 flags：26 → 28

对照 10-20 的 `rea-20261020/03_证据数据/api-pull-json/v2_flags.json`：

**新增 6 条**：`agent-swarm`、`cross-task-references`、`dictation`、`is_a3_agent_enabled`、`multiplayer-chat`、`team-creation-revamp`
**删除 4 条**：`enable-review-cache-fork`、`example-experiment`、`example-feature`、`literature-title-matching-v2`
（其中两条是 `example-*` 占位——上游自己清理了占位脏数据）

**值变化 2 条**：

| flag | 10-20 | 今天 |
|---|---|---|
| `compute-utilization-billing` | `false` / default_fallback | **`true`** / evaluated |
| `enable-html-decks` | `false` / default_fallback | **`true`** / configured |

`compute-utilization-billing` 开、`compute-utilization-collection` 仍 `false` —— 计费侧开了、采集侧没开，是灰度的典型形态。

新增的 6 条里 5 条指向新功能（swarm / dictation / 多人协作 / A3 / 团队创建改版），只有 `cross-task-references` 是老的补登记。**`dictation` 与 `agent-swarm` 都是 `false`，但代码已完整发货**——判「有没有这个功能」不能只看端点。

## 6. Capabilities：81 → 84，三条把 nf-core 流水线做成能力

| id | 名称 | 学科 | isNew |
|---|---|---|---|
| `bulk-rnaseq-nextflow-pipeline` | Bulk RNA-seq pipeline | Transcriptomics | true |
| `single-cell-rnaseq-nextflow-pipeline` | Single-cell RNA-seq pipeline | Transcriptomics | true |
| `sarek-variant-calling-nextflow-pipeline` | Variant calling pipeline | Genomics & Genetics | true |

三条都 `skillId: null`（不挂技能，直接给 prompt），对应目录里的 `rnaseq 3.27.0` / `scrnaseq 4.2.0` / `sarek 3.10.0`。**流水线目录本身没变**（10 条、revision 全同 10-20），变的是「把它变成第一类能力」这一层。

另一处绑定变化：`preclinical-literature-review` 的 `skillId` 从 `literature-preclinical` 改成 `literature-review`（旧的被删，见下节）。

`isNew` 从 22 条变 25 条（多出的正是这三条），`isEnterprise` 仍然 0 条。

## 7. Skills：系统 90 → 100，11 条药物化学新套件

这是本轮分量最大的一条。按 id 与名称双算：

```text
id   新增 11 / 删除 1   → 90 + 11 - 1 = 100
名称 新增 14 / 消失 4   → 14 - 3(改名) = 11 个真新
```

**11 条全新（全部药物化学/化学信息学，没有一条是别的领域）**：

| 技能 | 干什么 |
|---|---|
| `med-chem-filters` | PAINS / Brenk / NIH / ChEMBL 警报集筛分子 |
| `r-group-decomposition` | 同系列拆共享母核 + R1/R2… |
| `free-wilson-analysis` | 在 R 基上做 Free-Wilson 加性贡献回归 |
| `matched-molecular-pairs` | MMP 分析：转化、多属性权衡、活性悬崖 |
| `scaffold-and-ring-systems-analysis` | Bemis-Murcko / 通用骨架频次 |
| `molecule-clustering` | Butina / 层次 / HDBSCAN / k-means / BitBIRCH 化学空间 |
| `small-molecule-featurization` | Morgan/ECFP、RDKit/Mordred 描述符 |
| `library-design-enumeration` | 酸+胺组合枚举成筛选库（RDKit 酰胺缩合 + 类药性 + 多样性） |
| `positional-analog-scanning` | 取代基逐位扫描 / 芳环 C–H 换氮 |
| `synthesizability-and-building-block-scoring` | SAscore + BRICS/RECAP + 建库砌块匹配 |
| `biomol-structure-prep` | 蛋白/配体结构准备（MD/FEP/docking、Boltz/RFdiffusion 靶点） |

**3 条改名**（同 id）：`nextflow-from-analysis|hpc-validate|module-author` → `pipeline-from-analysis|hpc-validate|module-author`。
**1 条删除**：`literature-preclinical`（其 capability 重绑到 `literature-review`）。

**这条增量与 11-18 新增的 `/features/chemical-structures` 文档页是同一件事的两面**：11 条技能 + 分子编辑器 + 结果文件里改分子。这是本轮唯一一个「文档 + 技能 + UI 三处对齐」的完整功能垂直。

时间戳不可用于定创建日：100 条系统技能的 `updated_at` 全是今日，其中 81 条集中在 01:09Z 批量刷新（同步副作用）。两批（01:09 与 02:02）只能说明同步分了两轮，不能说明上线时间。

## 8. 模型档：3 → 4，Max 档换了模型族

| profile | 10-20 | 今天 |
|---|---|---|
| standard | open_source | open_source |
| fast | open_source | open_source |
| premium（Max） | **open_source** | **openai** |
| adaptive | — | **新增**（open_source） |

配合 flag 一起看就对上了：`max-profile-model = gpt-6.1-sol-high`、`standard-profile-model = fireworks/glm-5p3-flash-high` —— 模型路由上限是用 flag 下发的，不是配置表。

自定义模型清单（10 个）：`gpt-6.2-astra`、`gpt-6-astra`、`gpt-6.2-sol`、`gpt-6.1-sol`、`fireworks/kimi-k3`、`claude-opus-5-5`、`claude-sonnet-5-5`、`claude-haiku-5-5`、`fireworks/glm-5p3`、`fireworks/glm-5p3-flash`。

## 9. 编排层：swarm + child task + fork + A3 —— 本轮最深的一层

上午只看到 flag 名，这一轮把实现挖出来了。它由四块组成，互相咬合：

### 9.1 计划 DSL：`swarm` 块

前端有一份完整的 zod 定义（module 46293），agent 在 plan 模式里可以输出一个 `swarm` 块：

```js
swarm = {
  tasks: [{
    name: string,                       // 节点名
    kind: "task" | "step" | "decision", // 默认 task
    role?, note?, output?, stage?,
    builds_on: [string | {name,label}] | [],   // 依赖
    under?: string,                     // 嵌套在哪个 task 下
    count: int 1..1000 = 1,             // 该节点要起几个 agent
    next: [string | {name,when}] | []   // 分支
  }],
  repeat_if?: string
}
```

配套三个纯函数：
- 图构造：`starts`（谁启动谁）、`uses`（依赖）、`branch`（条件分支），根节点标记 `__plan_root__`
- 计数：`under` 嵌套**递归相乘**（父 3 × 子 4 = 12）
- 总 agent 数：只累加 `kind === "task"` 的节点

这是一套「可被静态求值的多 agent 计划」，不是自由文本。

### 9.2 工具与协议：child task

系统提示会追加：

> Use child tasks (`manage_biomnis`) to help with this work. If it is very complex and highly parallel (about 10 or more agents), plan the swarm first (plan mode, ending with a `swarm` block); otherwise just start them.

预设提示还有一条：「Run this as an agent swarm: start agents for the parts of the work that can run in parallel, then combine their results.」

会话对象上新增了这些字段来承载层级：
`parent_session_id`、`child_count` / `active_child_count`、`descendant_count` / `active_descendant_count`、`waiting_on_agents`、`agent_swarm`、`awaiting_input`。

端点：
- `GET /v2/agent/{session}/children?limit&skip` —— "tasks started by session"
- `GET /v2/agent/{session}/forks`
- `POST /v2/agent/{session}/fork` body `{cut_message_id, idempotency_key, source, session_name?, initial_message?}`，错误码封闭集 `invalid_cut|source_changed|not_yet_supported|forbidden`
- `POST /v2/know-how/skills/{id}/fork`（复制技能）

UI 侧：`swarm-mode-toggle` 开关、侧栏子任务折叠与进度（`project-sidebar-task-children-count`，title 是「done/total」）、子任务不可单独归档（提示 "Archive the parent task instead."）、子任务有 `exclude_children=true` 的列表查询参数。

### 9.3 运行时选择：A2 / A3

```js
{a2: "A2", a3_direct: "A3 DIRECT", a3_code: "A3 CODE"}

a2        → {}                                        // 默认，不带字段
a3_direct → {agent_runtime:"a3", tool_mode:"direct"}
a3_code   → {agent_runtime:"a3", tool_mode:"code"}
```

**A3 有两种工具模式：direct 与 code。** 加上 flag `is_a3_agent_enabled = false`（关着）与 `enable-gpt-apply-patch = true`，可以读成：上游已经有第三代运行时，工具执行分「直接调用」与「写代码执行」两条路，当前未对普通用户开。

对我们最要紧的一点：我们镜像的是 A1 内核。**上游已经有 A2（默认）/ A3（双模式）两代在跑**，这解释了为什么「同步上游」不能只对 A1 那一层做。

### 9.4 swarm 的计费暗示

`swarmModeCreditsNote`：「这可能会消耗更多积分，建议用于复杂、有挑战性或可并行化的工作。」`swarmModeBeta`：「测试版」。UI 明确提示集群可扩到**数百个 agent**。

## 10. UI 面：后台 27 条路由 + 1175 条中文词条

**后台路由表**（从 bundle 反解，非猜测）：

```text
/admin/{dashboard, dashboard/legacy, users, capabilities, skills, changelogs, apps,
        model-routing, llm-metrics, prompt-debug, tool-calls, query-analytics,
        evaluations, insights, reports, queue, compactions, credits, coupons,
        invitations, notifications, integrations, shared-drives, billing-usage,
        organization-plans, enterprise-orgs, enterprise-signal, bms-signal}
/settings/admin
```

`/admin/dashboard` 对当前账号直接重定向回 `/new`（无权限），所以后台页面本身没抓到；但路由名与 7 组 `/v2/admin/*` 配置门对得上。`/admin/enterprise-orgs`、`/admin/enterprise-signal` 两条证实企业版由 Phylo 侧人工运营。

**中文 i18n 字典**：页面 HTML 里内嵌了转义 JSON，抽出来 **1,175 条**（`i18n-zh-20261120.json`）。它是完整的 UI 词汇表，也是判「功能是否发货」的最硬证据：

| 文档声明的功能 | 代码/词条证据 | 判定 |
|---|---|---|
| Hand off（原 Transfer） | task 页实渲染 `aria-label="Hand off chat access"` + 可见文案 `Hand off`，图标 arrow-right-left，未共享时 disabled | **已发货**（文案写死英文，未走 i18n，所以中文词条里查不到） |
| Draw molecule | chat chunk 命中 2 次 | **已发货** |
| 结果文件里改分子 | 化学 chunk 命中 `Edit molecule`×4、`Add molecule`×3、`Keep values`、`Add as new`、`Undo` | **已发货** |
| Suggested results | 实现名是 **publication proposal**：`publication_proposal` 字段 + `Project results` 文案 + 发布对话框（选目标文件夹） | **已发货，但换了名字** |
| Private / Shared 任务 | 词条 `privateTasks=私有`、`sharedTasks=共享`、`taskVisibilityTabs=共享或私有任务`、`shareWithProject=与项目共享`、`makePrivate=设为私有`、`newTaskVisibility=谁可以查看新任务` | **已发货** |
| Box 云盘 | `"box"` ×3、`dropbox` ×14、`google_drive` ×8 | **已发货** |
| My files in Biomni | 英文原文命中 3 次 | **已发货** |

顺手捞到的、文档里没写的：账单词条里有整套 **银行转账/ACH** 文案（「等待银行处理」「银行正在划转款项…2 到 4 个工作日」「Stripe 安全处理」），而 `enable-ach-checkout = false` —— 文案先上、开关后开。

**账单 API 换了挂载点**：前端现在打的是 `api.phylo.bio/billing/*`（**不带 `/v2`**）：`/billing/balance`、`/billing/subscription`、`/billing/payment-method`、`/billing/prepaid-credits`、`/billing/billing-details`，都带 `?org_id=`。历史记录里是 `/v2/billing/*`。匿名侧两边都 401、无法判定是别名还是迁移，只能记录「前端已切到根挂载」。

一个采集坑顺便记下：首次抓账单页时 `payment-method` 与 `prepaid-credits` 返回 **404**，复采同一对端点返回 **200** —— 是首屏并发时的瞬时竞态，**不能当「端点下线」读**。这条与上午 S3 那条同属一类：单次 404 不足以定性，必须复采。

`/settings/admin` 会重定向回 `/settings`（当前账号虽是组织管理员，也没有独立的组织管理页），所以组织管理面只能从 `/admin/*` 那 27 条路由名反推。

## 11. 我方 parity 缺口（三条，都可直接落）

| # | 项 | 文档/上游 | 我方 | 影响 |
|---|---|---|---|---|
| 1 | `phylo-ratelimit-requests-{limit,remaining,reset}` | 每个响应都带 | 全仓无 | 客户端无法平滑退避，只能靠 429 硬撞 |
| 2 | `GET /tasks/{id}/results` | 60/min（唯一「读但按写算」） | 走 `read` = 600/min | 限流口径差 10 倍 |
| 3 | `MessageStatusAck.status` 含 `backgrounded` | 三值 `cancelling\|cancelled\|backgrounded` | 只有 cancelling/cancelled | 后台化消息无法回告 |

已经对上的：五档限流数值、并发 10、错误信封五类 + `param`、`429` 语义 + `retry-after`、`payment_required`、`too_many_running_tasks`、`platform` 字段（`files.ts` 写死 `"api"`）。

## 12. 挖到边界了：还剩什么、以及为什么挖不动

| 面 | 状态 | 为什么现在挖不动 | 解除条件 |
|---|---|---|---|
| S3 应用包 403 | 仍不可定性 | 桶禁 ListBucket，「删对象」与「撤公开读」同返回 `AccessDenied`；bundle URL 只在建 App 会话时由服务端下发，`/v2/apps/available` 只给 slug | 账号空闲时建一个 App 会话读 `preview` 的 `download_url`，事后删除。**当前账号 16:51 还在跑任务，不做** |
| `/admin/*` 页面 | 只拿到 27 条路由名 | 会员账号访问 `/admin/dashboard` 直接重定向 `/new`，admin chunk 不加载 | 超管账号，或只读快照 |
| App iframe（OOPIF）内部 | 未进 | 需要建 App 会话才有 blob iframe | 同上 |
| 企业版真实语义 | 只有 `state=not_required` | saas 实例不存在 license | 企业实例 |
| CLI / MCP 客户端面 | 未覆盖 | 本轮只做 Web | 单独一轮，走 MCP 协议探测 |
| 文档 C 级声明 | 已全部落到 A/B 级 | 文档每条功能都找到代码或词条证据 | — |

**能挖的已经挖完了。** 再往里只有三类东西：需要写权限的（建会话）、需要特权的（超管）、需要另一种部署形态的（企业实例）。这三类都不是「继续挖」能解决的，是「换条件」才能解决的。

## 13. 证据

```text
E:/biomni-dive-20261120/
  reports/INCREMENT-20261120-C-MASTER.md        本文件
  reports/INCREMENT-20261120-B.md               下午第一轮（文档/公开 API/16 新族）
  snapshots/20261120/api/
    app-config-20261120.json                    19 个 features 门
    auth-20261120.json                          24 端点原始响应（28 flags 全量）
    sessions-1620.json                          41 个会话（证明账号活跃，未写）
  snapshots/20261120/docs/                      52 页 HTML + txt + llms-full + openapi + doc-text-diff
  snapshots/20261120/marketing/                 15 页营销 HTML
  snapshots/20261120/frontend/
    app/ (56 chunk, 4.1 MB) + task/ (67 chunk, 5.8 MB)
    inventory-all-20261120.json                 114 条路径 + 方法 + 出处
  snapshots/20261120/ui2/
    new|settings|task|admin|files .html/.txt/.net.json
    i18n-zh-20261120.json                       1,175 条中文词条
    i18n-zh-task.json
  scripts/capture2.mjs                          带 Network 记录的页面采集
基线
  docs/biomni-rebuild/biomni-full-audit-20261107/    openapi.json / llms-full / sitemap
  docs/biomni-rebuild/rea-20261020/03_证据数据/api-pull-json/   flags / caps / skills / pipelines / apps / model-profiles
```
