# WP7 证据审计与首批落地（2026-11-09）

对应 #496 §5 WP7（D2：Biomni 独有功能全部纳入）。本文件只记录**能指到文件/行/数据的东西**：没有证据的一律写 `none`，不把"入口存在"当成"功能已实现"。

## 0. 口径

- 开关清单以 `docs/biomni-rebuild/biomni-deep-audit-20261108/data/flags-35.csv`（35 行）为准，分组：billing 1 / capability 16 / compliance 2 / enterprise 6 / observability 5 / ops 5。
- 公开 API 以 `docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json` 为准：**17 条路径 / 24 个操作**（`/experimental/tasks*`、`/experimental/files*`、`/experimental/skills*`、`/projects*`）。
- 状态：`implemented`（代码可运行且被调用）、`ui-only`（只有入口/开关，无行为）、`none`（没有代码）。

## 1. 十二个子项

| 子项 | 开关 | 现有代码 | 状态 | 缺口 | 第一步 PR |
|---|---|---|---|---|---|
| WP7-a 自定义模型档 / 模型选择器 | `ENABLE_CUSTOM_MODEL_PROFILES`、`SHOW_MODEL_SELECTOR` | **本轮新增**：`ModelProfile` 模型 + `src/lib/agent/biomni/model-profile.ts`（按能力矩阵校验）+ `/api/settings/model-profiles` | `implemented`（档位存储/校验/默认切换 + standard/fast/max 选择器接线，PR #534/#535） | 没有选择器 UI；`ChatView` 未按档位路由模型 | 下一步：选择器 UI + 把选中的档传进 agent 路由 |
| WP7-b 公开 API v1 | `API_URL` | **本轮新增**：`ApiKey` 模型 + `src/lib/api-keys/*`（生成/哈希/常量时间比较/限流）+ `GET /api/v1/experimental/tasks` + 密钥管理 API | `partial`（19/24 操作） | 其余 23 个操作、并发上限、`payment_required` 错误契约未做；`status` 目前恒为 `completed`（会话表无运行状态） | 按 openapi 逐条补端点；先补 tasks 的创建/取消/消息 |
| WP7-c MCP 连接器 | `MCP_CONNECTORS` | 设置层已有：`src/lib/settings/connectors.ts`（`CustomConnector` = 远程 HTTP MCP，`MCP_SERVERS` 内置目录、启用状态入库）；**本轮新增** `src/lib/agent/biomni/mcp-security.ts`（统一 URL 策略 + stdio 白名单解析）并被设置层复用；**B6-11 追加**：`services/biomni-worker/mcp_http_config.py`（运维侧远程 HTTP MCP 校验）+ `mcp_http_client.py`（Streamable HTTP 加载并复用上游注册形状），stdio 仍走 `mcp_config.py` 白名单 | `implemented`（设置 + 安全策略 + 内核 stdio add_mcp 加载 PR #532 + 内核远程 HTTP 加载 B6-11） | stdio 按策略默认禁用；远程 HTTP 路径只从运维 JSON+主机白名单加载（用户不可达）；OAuth 动态注册与真实远程 MCP 端到端联调未做 | 已完成内核侧两条加载路径；E2E 联调需运维启用（见 `docs/biomni-rebuild/REMOTE-HTTP-MCP-20261110.md`） |
| WP7-d 子代理 / 子代理 trace | `GENERAL_SUBAGENTS`、`SHOW_SUBAGENT_TRACE` | 设置开关已有；**本轮新增** `SubagentTask` 模型、`src/lib/agent/subagent.ts` 契约、`/api/agent-runs/[id]/subagents` 与 `/api/subagents/[id]`（含嵌套 trace 读取） | `implemented`（契约 + 存储 + 读取 + 执行器 + 真实 runner；runner 由 env 开启，见 `### g`） | 真实 runner 需 operator 开 `BIOGENIUS_SUBAGENT_RUNNER=default`（默认 fail-closed）；没有嵌套 trace 的 UI | 下一步：嵌套 trace 渲染 |
| WP7-e Auto Mode | `AUTO_MODE` | **本轮接线完成**：`src/lib/runtime/auto-mode.ts`（`resolveAutoStart`）、两个 chat 路由、`ChatTurnBody.autoStart`、Composer 开关按 `capabilities.autoMode` 显隐 | `implemented`（UI → 请求 → 引擎 `autoStart`） | 引擎侧 `autoStart` 行为沿用既有实现；未做新的执行策略 | 已完成 |
| WP7-f 定时任务 | `CRON_JOBS` | **本轮新增**：`ScheduledTask` 模型 + 评审 SQL、`src/lib/workflow/scheduled-task.ts`（校验/下次到期/失败停用）、`/api/scheduled-tasks` CRUD | `implemented`（定义 + CRUD + 执行器/timer/租约；默认 dry-run，PR #536） | 执行器未接：没有"到点触发一次 agent 运行"的脚本/timer，也没有 UI | 下一步：systemd timer + `scripts/run-scheduled-tasks.ts`（按 budget 与失败策略调度） |
| WP7-g 分子绘制 | `DRAW_MOLECULE` | **本轮新增** `src/lib/runtime/molecule-input.ts` + Composer 的 SMILES 入口（`shell.tsx`，按 `drawMolecule` 开关显示） | `implemented`（输入 + 提示词块；无图形编辑器） | 没有结构式渲染/编辑（Ketcher 等第三方编辑器未引入） | 已完成第一步；若需要画布编辑，再评估 Ketcher（Apache-2.0）许可与包体积后懒加载引入 |
| WP7-h AI 标识与合规 | `AI_DISCLAIMER`、`EU_AI_ACT_CONTROLS` | **本轮完成**：`Message.aiDisclosure`（加性迁移）、`src/lib/agent/ai-disclosure.ts`、assistant 写入标记、消息徽标 | `implemented`（逐条 AI 标识） | EU AI Act 其余控件（不同语言/地区提示、导出声明）未做 | 已完成第一步 |
| WP7-i 维护公告 | `MAINTENANCE_MODE/MESSAGE/END_TIME` | `src/lib/runtime/maintenance.ts`、`maintenance-view.ts`、`maintenance-banner.tsx`（挂在根 layout）、`maintenance-gate.ts`（写操作 gate）、`src/app/api/health/route.ts` | `implemented`（配置 + 端点 + 横幅 + 写操作 gate） | 无 | 已完成 |
| WP7-j 企业功能 | `ORG_SWITCHER`、`ENTERPRISE_*`、`CUSTOMER_BUCKETS*` | 组织模型/API 已有；**本轮新增** active organization 契约（cookie + `/api/organizations/active` + 团队面板选择即生效） | `implemented`（切换器 + 当前组织状态） | "当前组织"尚未用于跨功能数据过滤（项目/任务/账单仍按用户）；企业上传提示与客户存储桶未做 | 下一步：把 active org 接入各数据查询的 where 条件 |
| WP7-k 其他能力开关 | `ENABLE_APPS`、`ENABLE_CLOUD_STORAGE`、`USE_HPC_PIPELINES`、`SESSION_DETAIL_SOURCE`、`DOCS_URL` | `src/lib/runtime/capabilities.ts`（注册表）+ 5 个入口已接线（见 §3.4） | `implemented`（可配置且被执行） | 无（写操作 gate 属 WP7-i 维护模式的下一步） | 已完成 |
| WP7-l 观测 | `PRODUCT_ANALYTICS`、`DEV_RAW_TOKEN_USAGE`、`SENTRY_DSN`、`PYLON_APP_ID`、`METICULOUS_RECORDING_TOKEN` | **本轮新增** `src/lib/runtime/analytics.ts`（内部事件总线）+ 5 个写 gate 的拒绝事件 | `implemented`（内部总线） | 第三方 provider（Sentry/Pylon/Meticulous）与 raw token 用量页面未接 | 已完成内部总线；下一步接错误上报 sink 与内部 token 用量视图 |

## 2. WP7-c 的安全偏离（必须登记）

上游 `A1.add_mcp(config_path)` 读取 YAML 并用 `StdioServerParameters` 在**本机起子进程**。在多租户下让用户指定任意本地命令 = 远程代码执行，所以 BioAgent 不允许自由 stdio：

- 只允许平台预审过的 stdio server（命令与参数来自服务端白名单，不来自用户输入）；
- 或只允许远程 HTTP MCP（凭据加密存储、按组织隔离）。

这条与上游不同，必须在 manifest 与 PR 里登记为 `divergent-security`，而不是当作 parity 缺口。

## 3. 本轮已实现

### 3.1 WP7-i 运行时维护配置

| 文件 | 内容 |
|---|---|
| `src/lib/runtime/maintenance.ts` | `readMaintenanceConfig(env)`：每次调用重新读取（不做构建期内联），支持 `MAINTENANCE_*` 与 Biomni 的 `NEXT_PUBLIC_MAINTENANCE_*` 两个名字；只有显式真值才开启；`endTime` 必须能 `Date.parse` 才回显；**任何畸形输入都不抛异常** |
| `src/app/api/health/route.ts` | `GET /api/health` 返回 `status` + `maintenance`，`cache-control: no-store`，`dynamic = "force-dynamic"` |
| `tests/maintenance-config.test.ts` | 6 个用例：默认关、真值白名单、message 去空白、endTime 校验、畸形输入不抛、`NEXT_PUBLIC_*` 回退且普通名优先 |

和 Biomni 的差异：Biomni 把这三个值编译进构建产物（改一次要重建）；BioAgent 改成运行期读取，运维改 env + 重启即可——这正是 #496 WP7-i 的要求（"做成运行时配置，不要像 Biomni 那样写死在构建里"）。

### 3.2 WP7-k 运行时能力注册表

`src/lib/runtime/capabilities.ts` 的 `readCapabilities(env)` 返回 `{ apps, cloudStorage, hpcPipelines, sessionDetailSource, docsUrl }`：

- 默认值 = 现状（全部开启、`sessionDetailSource: "a1"`、`docsUrl: "/docs"`），引入它不改变任何行为；
- 布尔值只认 `1/true/yes/on` 与 `0/false/no/off`，未知拼写保持默认（不会因笔误关掉功能）；
- `SESSION_DETAIL_SOURCE` 只接受 `a1` / `trace`；
- `DOCS_URL` 只接受站内路径或 `http(s)` URL，`javascript:` 之类直接回落默认；
- 同样的 `NEXT_PUBLIC_*` 名字作为回退，普通名优先；
- `GET /api/health` 现在同时返回 `maintenance` 与 `capabilities`；`tests/runtime-capabilities.test.ts` 覆盖 6 组情形。

消费方（Apps iframe、云盘入口、HPC 提交、任务详情来源、文档链接）还没切换到 registry —— 那是下一个 PR，需要各自补测试。

## 4. 未覆盖 / source-insufficient

- 这 35 个开关的**界面抓取证据**大多只有开关名（见 `docs/biomni-parity/FLAGS-35-MAP.md`，replicate 29 / n/a 1 / n/a-infra 5，其中 20 个 replicate 项没有实现）。没有截图的功能只能做到"入口与行为对齐"，PR 的 Not claimed 必须写明"无像素参照"。
- U1（付费账号）未决，写操作/运行中状态仍无参照；U2（模型策略）未决，影响 WP7-a 的档位设计。
### 3.3 维护横幅的渲染策略（本轮决策）

`process.env` 在静态渲染页会被**构建期内联**，所以"让根 layout 读 env"等于又回到 Biomni"改一次要重建"的行为。三个候选：

| 方案 | 结论 | 原因 |
|---|---|---|
| 根 layout `force-dynamic` | 不采用 | 营销/文档页会全部失去静态化与 CDN 缓存，代价远大于一个横幅 |
| middleware | 不采用 | 引入全站请求拦截层；要"只显示横幅"还得再回传 header，爆炸半径大 |
| **client 拉 `/api/health`** | **采用** | 横幅是非关键 UI，静态页也能生效；dev/build 都只读运行期 env；额外代价是每页一次小请求（`no-store`） |

实现：`src/components/runtime/maintenance-banner.tsx`（"use client"）在根 layout 挂载，挂载后 `fetch("/api/health", { cache: "no-store" })`；载荷形状做防御性解析；按 `sessionStorage` 记住"本条公告已关闭"（key 由 message+endTime 组成，换一条公告会重新出现）；`maintenance-view.ts` 放纯文案与 dismissal key，供测试直接覆盖。SSR 阶段渲染 `null`，无 hydration 噪声。
### 3.4 五个入口接入 `readCapabilities()`（本轮完成）

| 入口 | 接线点 | 开关关闭时 | 测试 |
|---|---|---|---|
| Apps iframe | `src/app/workbench/apps/[appId]/page.tsx` | `notFound()`（路由 404，不渲染 iframe） | tsc + `capabilityAllowed`/`capabilityDeniedBody` 单测 |
| 云盘（页面 + 上传） | `src/app/workbench/files/page.tsx`；`src/app/api/uploads/init/route.ts` | 页面 `notFound()`；上传接口 503 `{error:"capability_disabled",capability:"cloudStorage"}` | 同上 |
| HPC 提交 | `src/app/api/plans/[id]/confirm/route.ts` | 503 `{error:"capability_disabled",capability:"hpcPipelines"}`，在鉴权之后、任何冻结/提交动作之前 | 同上 |
| 任务详情来源 | `src/app/workbench/t/[id]/page.tsx`、`src/app/projects/[id]/tasks/[session]/page.tsx` → `ChatView` → `ChatSession`/`MessageRow`/`BiomniExecutorPanel` → `normalizeTraceMessage(message, source)` | `SESSION_DETAIL_SOURCE=trace` 优先 `traceEvents`；`a1` 优先旧 `a1Events`，缺失时自动回落 | `tests/runtime-consumers.test.ts` 的 `pickTraceEvents` 用例 |
| 文档链接 | `src/app/docs/[[...slug]]/page.tsx` → `DocsShell docsBase` → `docsHref()` | 链接指向 `DOCS_URL`（站内路径或 http(s)），非法值已由注册表回落 `/docs` | `tests/runtime-consumers.test.ts` 的 `docsHref` 用例 |

新增纯函数：`src/lib/runtime/capability-gate.ts`（`capabilityAllowed` / `capabilityDeniedBody`）、`src/lib/runtime/docs-href.ts`（`docsHref`）、`src/lib/agent/biomni/trace-source.ts`（`pickTraceEvents`）。它们不依赖 Next runtime，测试直接调用。
### 3.5 维护模式的写操作 gate（本轮完成）

开关打开时**只拒绝写，不拒绝读**（浏览历史、文档、账单仍可用）。统一返回 `503 {"error":"maintenance_mode"}`：

| 写入口 | 位置 |
|---|---|
| 聊天（JSON） | `src/app/api/chat/route.ts` 的 `POST` |
| 聊天（SSE） | `src/app/api/chat/stream/route.ts` 的 `POST` |
| 代理运行 | `src/app/api/agent-runs/route.ts` 的 `POST` |
| 上传初始化 | `src/app/api/uploads/init/route.ts` 的 `POST` |
| 计划批准/提交 | `src/app/api/plans/[id]/confirm/route.ts` 的 `POST` |

判断顺序：维护 gate 在最前（站点级），随后才是 capability gate（功能级）。`maintenanceActive()` 与 `maintenanceDeniedBody()` 在 `src/lib/runtime/maintenance-gate.ts`，纯函数、6 个用例覆盖（默认开写、真值拼写、非真值、`NEXT_PUBLIC_*` 回退、payload 形状、畸形环境不抛）。
### 3.6 内部事件总线（WP7-l 第一步）

`src/lib/runtime/analytics.ts`：

- `readAnalyticsConfig(env)`：`PRODUCT_ANALYTICS` / `NEXT_PUBLIC_ENABLE_PRODUCT_ANALYTICS` 主开关，`DEV_RAW_TOKEN_USAGE` / `NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE` 控制内部原始 token 用量视图；默认**关闭**，所以引入它不改变任何行为。
- `sanitizeAnalyticsProps()`：只保留标量；丢弃令牌/密钥/密码/授权/Cookie 类键（**丢弃而不是脱敏**）；字符串截断到 200 字符；最多 20 个属性。
- `recordAnalyticsEvent()`：开关打开时向 stdout 写一行 `{"kind":"analytics","name":…,"at":…,"props":…}`，永不抛异常；名字必须是简单标识符。
- `maintenance-http.ts` 的 `maintenanceBlocked(route)` 在拒绝写操作时记录 `maintenance.write_blocked`（带 route），5 个写入口共用，所以事件总线有真实消费方。

换 sink（Sentry / Pylon / 日志管道）时只改 `recordAnalyticsEvent`，调用点不动。
### 3.7 分子绘制入口（WP7-g 第一步）

不引入第三方化学编辑器，先把"可安全上线"的那一半做完：

- `src/lib/runtime/molecule-input.ts`：`sanitizeSmiles()`（trim、≤256 字符、只允许 SMILES 常用 ASCII 字符集；**拒绝而不是改写**非法输入）、`moleculePromptBlock()`（生成 `Molecule (SMILES):\n<smiles>\nPlease analyze this molecule.`）。
- Composer（`src/components/workbench/biomni/shell.tsx`）新增 `drawMolecule` 开关：关闭时按钮不渲染；打开后点烧瓶图标插入面板，输入 SMILES → 校验 → 生成提示词块追加到输入框，非法输入在面板内提示，不发送。
- capabilities 新增 `drawMolecule`（`DRAW_MOLECULE` / `NEXT_PUBLIC_ENABLE_DRAW_MOLECULE`，默认 **false**），两个任务页把它传给 `ChatView`。
- 测试：`tests/molecule-input.test.ts` 6 用例（合法、空、超长、非法字符、块格式、非法输入抛错）；`tests/runtime-capabilities.test.ts` 增加开关默认关/打开的用例。

未做：结构式渲染与画布编辑（需要第三方编辑器）；没有像素参照（Biomni 的该功能抓取证据只有开关名）。
### 3.8 Auto Mode 接线（WP7-e）

之前 `autoMode` 只是 Composer 的本地 state：开关能点，但从不发给服务端（`grep autoMode src/` 只有 UI 五处）。引擎其实早就支持 `autoStart`（`runZhisheng` 的入参，chat 路由用 `BIOGENIUS_CHAT_AUTO_START !== "0"` 作默认），只是 UI 没接。

本轮把链路补齐：

| 层 | 改动 |
|---|---|
| capabilities | 新增 `autoMode`（`AUTO_MODE` / `NEXT_PUBLIC_ENABLE_AUTO_MODE`，**默认 true** 与现有开关默认一致）；关闭时 UI 不显示开关、服务端忽略客户端值 |
| 客户端 | `ChatTurnBody` 增加 `autoStart?: boolean`；Composer 请求体带 `autoStart: autoMode`；开关可用性由任务页经 `ChatView → ChatSession → Composer` 传入 |
| 服务端 | 两个 chat 路由解析 `body.autoStart` 并用 `resolveAutoStart(requested, capability, envDefault)` 决定，替换原来的纯环境变量判断 |
| 纯逻辑 | `src/lib/runtime/auto-mode.ts`：`envAutoStartDefault()`、`resolveAutoStart()`（capability 关闭时忽略客户端值，防旧客户端越权开启） |
| 测试 | `tests/auto-mode.test.ts` 4 用例；`runtime-capabilities` 增加开关用例 |

注意：没有改变引擎的执行语义，只是让开关真正生效；`biomni` 门本身已经是"无审批直接执行"，Auto Mode 在非 biomni 路径上的作用是决定计划是否自动启动。
### 3.9 MCP 连接器的安全策略（WP7-c）

设置层其实已经支持**远程 HTTP MCP**：`prisma.CustomConnector`（name、serverUrl、authMode oauth/token、description）+ 内置 `MCP_SERVERS` 目录 + 每用户启用状态；`createCustomConnector` 在 `src/lib/settings/connectors.ts`。

本轮把散落的 URL 规则收成一个安全模块，并明确登记与上游的偏离：

- `src/lib/agent/biomni/mcp-security.ts`
  - `checkMcpServerUrl()`：只接受 `https`（任意主机）与 `http`（仅 loopback）；**拒绝 URL 内嵌凭据**（`user:pass@`），避免密钥进入数据库列；长度 ≤500、拒绝控制字符。
  - `parseStdioAllowlist()`：`MCP_STDIO_ALLOWLIST` 是运维侧 JSON 数组（≤20 条、命令名白名单），未配置即 **stdio 全部禁用**；JSON 损坏一律回落空列表（不放大权限）。
  - `MCP_SECURITY_POLICY`：`transports: ["http"]`、`stdio: "allowlist-only"`、`credentials: "rejected-in-url"`、`note: divergent-security`。
  - 该模块**不启动任何进程**，只做判定。
- `settings/connectors.ts` 的 `cleanServerUrl` 改为复用 `checkMcpServerUrl`，设置与 agent 不再各写一份规则（行为收紧：带凭据的 URL 现在会被拒绝）。
- 测试：`tests/mcp-security.test.ts` 8 用例。

需要用户决策的一半：**内核是否加载 MCP 工具**。上游 `A1.add_mcp(config_path)` 只支持本地 YAML + stdio 子进程，与本策略（禁 stdio）冲突；远程 HTTP MCP 上游没有入口。可选：①保持设置层可用、内核不加载；②由内核侧实现 HTTP MCP 客户端（自研，偏离上游）；③只放行预审 stdio（运维白名单）。在决策前不实现，避免引入 RCE 面。
### 3.10 组织切换器与"当前组织"状态（WP7-j 第一步）

组织列表与团队管理之前就有（`/api/organizations` + `OrganizationTeamPanel`），但选中的组织只影响面板自身，全站没有"当前组织"的概念。

- `src/lib/organizations/active-organization.ts`：cookie 契约（`bioagent_active_organization`，httpOnly、SameSite=Lax、30 天、生产 secure）、`normalizeOrganizationId()`（只接受 `[A-Za-z0-9_-]{1,64}`）、`chooseActiveOrganization()`（cookie 必须是**真实成员**才生效，否则回落到第一个组织；无组织返回 null）。
- `GET /api/organizations/active`：返回 `{ activeOrganizationId, organizations }`，每次重读成员关系，过期 cookie 不授予任何权限。
- `POST /api/organizations/active`：同源校验 + 成员校验（`Organization` 与 `OrganizationMember` 双 active，角色 owner/member）后写入 httpOnly cookie；非成员一律 403。
- `OrganizationTeamPanel`：切换组织时同时 POST active，并显示"已设为当前团队/失败"状态。
- 测试：`tests/active-organization.test.ts` 6 用例。

未做：跨功能数据过滤（项目、任务、账单仍按用户而不是当前组织），企业上传提示、客户自带存储桶（`CUSTOMER_BUCKETS*`）。
### 3.11 逐条 AI 标识（WP7-h）

- 数据层：`Message` 增 `aiDisclosure String @default("")`（加性列，空 = 无标识，历史行天然为 ''），通过既有 `ensure-sqlite-additive.sh` 流程上线；`prisma/sql/20261009_analysis_plan_species.sql` 与 `src/lib/sqlite-additive.ts` 的字符串**逐字节一致**（`.gitattributes` 已钉 LF；本地 CRLF 会让该断言失败，已修正）。
- 写入：assistant 消息落库时写 `ai-generated`（`engine.ts` 的 message.create）。
- 读取：`chat-message-view.ts` 的 `shapeMessage` 归一化后带出 `aiDisclosure`（非法/自由文本归一为无标识）。
- 展示：`MessageRow` 在 assistant 消息上显示 "AI 生成" 徽标（`data-ai-disclosure="true"`；`text-en.ts` 映射为 AI-generated）。
- 纯逻辑：`src/lib/agent/ai-disclosure.ts`（`normalizeAiDisclosure` / `shouldShowAiDisclosure` / `aiDisclosureLabel`），`tests/ai-disclosure.test.ts` 5 用例。
- 安全审查：涉及 `prisma/` 加性迁移，按仓库规矩需独立安全审查。

未做：EU AI Act 的其余控件（按地区/语言的额外提示、导出物声明）。迁移的本地验证：`keeps the SQL file identical` 与 `adds species…`、`adds the column through Prisma…` 全过；依赖 bash/长超时的 3 个用例在 Windows 本机本来就失败（main 上同样失败，属环境问题，CI 为准）。
### 3.12 定时任务的定义与守卫（WP7-f 第一步）

不做"内存里的假调度"，先把能落库、能校验、能被调度器复用的那层做完：

- 数据层：`ScheduledTask`（userId、conversationId、title、prompt、intervalMinutes、status、nextRunAt、lastRunAt、failureCount、budgetFen、createdAt、updatedAt；`@@index([status, nextRunAt])`、`@@index([userId])`）。新增表，生产由 `prisma db push` 创建（无数据丢失），另有评审用 `prisma/sql/20261109_scheduled_task.sql`（`CREATE TABLE IF NOT EXISTS` + 两个索引，可重复执行）。
- 纯逻辑 `src/lib/workflow/scheduled-task.ts`：
  - `validateScheduleInput()`：prompt 1–4000 字符且无控制字符；间隔 5 分钟–31 天（默认 1 天）；预算 0–¥500（0 = 用账户默认）；conversationId 只接受安全 id。
  - `nextRunAt()` / `isDue()`：到期 = `status=active` 且 `nextRunAt <= now`。
  - `afterRun()`：连续失败 5 次转 `disabled`，成功清零——避免坏 prompt 每个间隔烧一次预算。
- API：`GET/POST /api/scheduled-tasks`、`PATCH/DELETE /api/scheduled-tasks/[id]`（同源校验、只看自己的行、resume 时把下次到期重排）。
- 测试 `tests/scheduled-task.test.ts` 9 用例，其中一条把评审 SQL 应用到临时 SQLite：建表、默认值、两个索引、重复执行都验证。

未做：真正的执行器（systemd timer + `scripts/run-scheduled-tasks.ts`）与界面。执行器要用现有 agent 运行入口并受 budget 约束，属于下一步；在此之前到点的任务不会自动跑。
### 3.13 子代理契约与嵌套 trace 存储（WP7-d 第一步）

设置页早就有"通用子代理"开关（本地 state），但没有执行契约。本轮把可校验、可存储、可读取的一层做完：

- 数据层：新表 `SubagentTask`（userId、parentRunId、conversationId、seq、name、role、prompt、status、resultText、errorCode、traceJson、budgetFen、depth、时间戳；`@@index([parentRunId, seq])`、`@@index([userId, createdAt])`）。新表由 `db push` 创建，另附评审 SQL `prisma/sql/20261109_subagent_task.sql`（可重复执行）。
- 契约 `src/lib/agent/subagent.ts`：
  - 角色白名单 `researcher / reviewer / planner`；
  - 每个父 run 最多 8 个子任务；**只允许一层**（depth 必须为 1，禁止子代理再委派）；
  - 预算：0 = 继承，上限 ¥500，且不能超过父 run 剩余预算（调用方传 `remainingFen` 时校验）；
  - 嵌套 trace：`appendSubagentTrace()` 校验 kind/text/at 并裁到 200 步，`parseSubagentTrace()` 对坏 JSON/异物一律回空；状态迁移表显式（queued→running→done/error/cancelled，error/cancelled 可重回 queued）。
- API：`GET/POST /api/agent-runs/[id]/subagents`（校验父 run 归属、子任务上限、同源）、`GET /api/subagents/[id]`（单条 + 嵌套 trace）。
- 测试 `tests/subagent.test.ts` 10 用例，含把评审 SQL 应用到临时 SQLite（建表/默认值/索引/幂等）。

未做：**执行器**（没有东西真的运行子代理；新任务停在 `queued`）与子代理 trace 的前端渲染。两者都需要接现有 agent 运行入口与预算结算，属下一步。
### 3.14 公开 API v1：密钥与第一个端点（WP7-b 第一步）

- **数据层**：新表 `ApiKey`（userId、name、prefix、keyHash、scopes、lastUsedAt、revokedAt；`keyHash` 唯一索引 + `(userId, createdAt)` + `prefix` 索引）。只存 **SHA-256 哈希**，明文只在创建时返回一次；另附评审 SQL `prisma/sql/20261109_api_key.sql`（可重复执行）。
- **密钥逻辑** `src/lib/api-keys/key.ts`：`bra_` + 32 字符 base64url；`hashApiKey()`；`parseBearerKey()`（严格 `Bearer` + 标记 + 字符集）；`safeHashEquals()` 常量时间比较；作用域白名单只有 `tasks:read`；每用户最多 5 个活跃 key。
- **认证** `src/lib/api-keys/auth.ts`：按非机密 prefix 查候选 → 常量时间比较哈希；已吊销的 key 与未知 key 一样回 401（不泄露 prefix 是否存在）；`lastUsedAt` 尽力更新、失败不影响请求。
- **限流** `src/lib/api-keys/rate-limit.ts`：进程内固定窗口（默认 120 次/分钟），单机实现，多实例需换共享存储。
- **端点** `GET /api/v1/experimental/tasks`：对齐 openapi 契约（`project_id` 必填、`limit` 1–100 默认 20、`before_id`/`after_id` 游标）；响应 `{type:"list", data:[{id,type:"task",created_at,status,project_id,title,platform}], has_more, first_id, last_id}`；错误码 `invalid_api_key`(401) / `insufficient_scope`(403) / `rate_limited`(429) / `invalid_project_id`(400) / `project_not_found`(404)。
- **密钥管理**：`GET/POST /api/settings/api-keys`、`DELETE /api/settings/api-keys/[id]`（同源校验、owner 过滤、吊销幂等）。
- 测试 `tests/api-key.test.ts` 7 用例，含把评审 SQL 应用到临时 SQLite（默认值/唯一索引/幂等）。

未做：其余 23 个 openapi 操作；并发上限（10）与 `payment_required` 错误体；`status` 恒为 `completed` 是因为 `Conversation` 没有运行状态（真实执行状态在 `AgentRun`）。
### 3.15 自定义模型档（WP7-a 第一步）

`model-route.ts` 早就有 provider 能力矩阵，但没有"存下来的档位"。本轮把可校验的一层做完：

- **数据层**：新表 `ModelProfile`（userId、name、source、model、baseUrl、temperature、maxTokens、isDefault；`@@unique([userId, name])`、`@@index([userId])`）。新表由 `db push` 创建，另附评审 SQL `prisma/sql/20261109_model_profile.sql`（`CREATE TABLE IF NOT EXISTS`，可重复执行）。
- **校验** `src/lib/agent/biomni/model-profile.ts`
  - `source` 必须是上游八种之一；`name`/`model` 有长度与控制字符约束；
  - `baseUrl` 复用"已存储 URL"策略：https 任意、http 仅 loopback、**拒绝内嵌凭据**；`Custom` 必须给 baseUrl；
  - `maxTokens` 只在 provider 能力矩阵支持时才允许非零（例如 Ollama 直接拒绝）——不乐观放行；
  - `resolveModelProfile()`：请求 id → 默认档 → 第一个，保证确定性。
- **API**：`GET/POST /api/settings/model-profiles`、`PATCH/DELETE /api/settings/model-profiles/[id]`（同源、owner、每用户最多 10 个；创建首个自动设默认；设置默认时清旧默认；删除默认档时晋升最旧的剩余档）。
- **测试** `tests/model-profile.test.ts` 8 用例，含评审 SQL 应用到临时 SQLite（默认值/唯一约束/幂等）。

未做：**选择器 UI**（设置页里还没有这个面板）与**按档位路由**（`ChatView` 仍用现有模型选择）。两者是下一步，需要前端改动。
### 3.16 公开 API 读操作补齐（WP7-b 第二步）

在已合并的密钥体系（PR #522）之上补读操作，全部走同一个限流器（按 key 计，而非按路由）：

- `GET /api/v1/experimental/tasks/{task_id}`：任务详情，`status` 报 `idle`（会话表没有运行状态，不编造 completed）。
- `GET /api/v1/experimental/tasks/{task_id}/messages`：消息列表，最旧优先，`limit` 1–100（默认 20），`before_id`/`after_id` 游标；响应 `MessageList` 契约。
- `GET /api/v1/experimental/tasks/{task_id}/messages/{message_id}`：单条消息；未知角色归一为 `system`。
- `src/lib/api-keys/public-view.ts`：契约视图（Task/Message/MessageList），含 AI 标识对象（`is_ai_generated`/`generator:"bioagent"`/`model_ids:null`）。
- `src/lib/api-keys/limit.ts`：所有公开路由共享一个 120/min 限流器。
- 测试 `tests/public-view.test.ts` 5 用例。

至此公开 API 读侧 4/24 操作；写操作（创建/取消任务）仍需 `tasks:write` 作用域，属下一步。
### 3.17 公开 API 写操作（WP7-b 第三步）

- 作用域：`API_KEY_SCOPES` 增加 `tasks:write`（新 key 默认同时具备 `tasks:read tasks:write`；旧 key 仍只有读权限，写端点会 403）。
- `POST /api/v1/experimental/tasks`：按 `CreateTaskRequest` 契约创建会话（`project_id` 必填、`title` ≤200 字符、`initial_messages` ≤20 条且只接受 user 消息、`model` 只接受 standard/fast/max、三个布尔开关；未知字段一律拒绝）。初始消息落库为普通 user 消息。
- `DELETE /api/v1/experimental/tasks/{task_id}`：删除本人会话（消息级联删除），返回 `{type:"task_deleted", id}`；别人的任务回 404 而不是 403，不泄露存在性。
- 列表端点改为复用 `taskView`，与详情一致地报告 `status:"idle"`（此前列表错误地报 `completed`）。
- 校验逻辑独立成 `src/lib/api-keys/task-input.ts`，测试 `tests/task-input.test.ts` 5 用例。

公开 API 至此 6/24 操作（读 4 + 写 2）。
### 3.18 公开 API 发送消息与取消任务（WP7-b 第四步）

- `POST /api/v1/experimental/tasks/{task_id}/messages`：`SendMessageRequest` 契约。`content` 支持字符串或文本块数组；`file_ids`/`skill` 属于契约但本部署尚不能兑现，**明确 400 `unsupported_field`** 而不是静默丢弃；只追加 user 消息，不在这里启动模型回合（回复仍走产品自己的 chat 路由）。返回 `SendMessageResult`（task + user_message，assistant_message 为 null）。
- `POST /api/v1/experimental/tasks/{task_id}/cancel`：`TaskStatusAck`。会话没有运行状态行，所以取消记录为 `context.cancelled=true`；之后 task 视图报 `cancelled`。重复取消幂等。
- `taskView()` 现在读取 `context.cancelled`（`taskCancelledFromContext`），列表/详情/发送消息三处一致。
- 已取消的任务再发消息会 409 `task_cancelled`。
- 测试：`tests/public-view.test.ts` 新增取消上下文、发送消息输入、SendMessageResult 共 3 组用例。

公开 API 至此 8/24 操作（读 4 + 写 4）。
### 3.19 公开 API 结果文件与消息级取消（WP7-b 第五步）

- `GET /api/v1/experimental/tasks/{task_id}/results`：把 assistant payload 里的 `artifacts` 投影成 `ResultList`（`ResultFile` 契约）；`result_id` 用 `<messageId>:<index>` 稳定派生，`limit` 1–100（默认 20），按消息从新到旧。
- `GET /api/v1/experimental/tasks/{task_id}/results/{result_id}/download`：`ResultDownload`；返回产品自身的 `/api/files/...` href。**公网 API 还不签发签名 URL**，该链接仍需要 web 会话，文档与 PR 里都写明了这一点，不假装可用。
- `POST /api/v1/experimental/tasks/{task_id}/messages/{message_id}/cancel`：`MessageStatusAck`；消息没有独立运行记录，取消记在 payload 的 `cancelled:true`，重复取消幂等。
- AI 标识（WP7-h）延续到结果文件：带 `aiDisclosure` 的消息，其 `ResultFile.ai_disclosure` 也带 `is_ai_generated`/`generator`/`task_id`。
- 测试 `tests/public-results.test.ts` 5 用例（result id 往返、artifact 投影、AI 标识、坏 payload、列表游标）。

公开 API 至此 11/24 操作（读 6 + 写 5）。
### 3.20 公开 API 文件列表与详情（WP7-b 第六步）

BioAgent 没有独立的"上传文件"表：项目输入数据在 `Dataset`（按 project 归属）和 `DatasetObject`（name/uri/kind/sizeBytes）里。公开 API 的 `File` 就投影自 `DatasetObject`：

- `id` = DatasetObject.id；`filename` = name；`size_bytes` = sizeBytes（BigInt → 安全 number）；`purpose` = `input`（输出是 result files）；`project_id` = 所属 Dataset.projectId；`task_id` = null。
- `GET /api/v1/experimental/files?project_id=`：`FileList`，最新优先，`limit` 1–100（默认 20），`before_id`/`after_id` 游标。
- `GET /api/v1/experimental/files/{file_id}`：单个 `File`，仅限本人 Dataset。
- 刻意不做的：`POST /files`（上传 intent）与 `/files/{id}/content`（下载）——两者需要真正的对象存储签名 URL，本部署不签发，所以**不提供假端点**；PR 与文档都写明原因。
- 测试 `tests/public-files.test.ts` 4 用例（BigInt 钳制、投影、游标、limit 边界）。

公开 API 至此 13/24 操作（读 8 + 写 5）。
### 3.21 公开 API skills 端点 + 写操作纳入维护门禁（WP7-b 第七步）

- `GET /api/v1/experimental/skills`：按 `SkillList` 契约返回**本部署的真实目录——空列表**。BioAgent 没有 skill 目录（pipeline 是 SKU，不是可运行 skill），所以不塞管道名冒充；`deploymentSkills()` 是唯一目录入口，将来有目录时只改这一处。`SendMessageRequest.skill` 仍按 `unsupported_field` 拒绝，与空目录自洽。
- **维护门禁一致性**：公开 API 的 5 个写操作（创建任务、删除任务、发消息、消息级取消、任务取消）现在与产品内写路由一致——维护模式下返回 503 `maintenance_mode`，并记录 `maintenance.write_blocked` 事件；读端点（列表/详情/文件/结果）不受影响。
- 测试：`tests/public-skills.test.ts` 2 用例；维护门禁本身已有 `tests/maintenance-gate.test.ts`。

公开 API 至此 14/24 操作（读 9 + 写 5）。
### 3.22 公开 API projects 端点（WP7-b 第八步）

`openapi.json` 共 24 个操作：19 个 `/experimental/*` + 5 个 `/projects`。此前只做了 experimental 的 14 个，本轮补上全部 5 个 projects 端点：

- `GET /api/v1/projects`：`ProjectList`，最新优先，`limit` 1–100（默认 20），`before_id`/`after_id` 游标。
- `POST /api/v1/projects`：`CreateProjectRequest`（title 1–128、description ≤1024、未知字段拒绝）。
- `GET /api/v1/projects/{project_id}`：`Project`。
- `PUT /api/v1/projects/{project_id}`：`UpdateProjectRequest`（两字段都可选、至少一个；description 传 null 即清空）。
- `DELETE /api/v1/projects/{project_id}`：`ProjectDeleted`；**project 下仍有 plan 或 job 时返回 409 `project_not_empty`**（这些子表不是级联删除，避免静默孤儿数据），Dataset 随 project 级联删除。
- 数据层：`Project` 新增 `description TEXT NOT NULL DEFAULT ''`（加性迁移，与 `ADDITIVE_SQLITE_SQL` 逐字节一致、LF）；`updated_at` 契约允许 null，Project 没有该列，所以如实返回 null。
- 作用域：`API_KEY_SCOPES` 增加 `projects:read`/`projects:write`（新 key 四个作用域；旧 key 对 projects 端点 403）。
- 写操作全部过维护门禁（503 `maintenance_mode`）。
- 测试 `tests/public-projects.test.ts` 5 用例（视图、列表游标、创建校验、更新校验、limit 边界）。

公开 API 至此 **19/24** 操作；剩余 5 个是 files 上传 intent/分片/finalize/content（需要对象存储签名 URL）与 tasks review（需要真实评审执行）。

### 3.23 三档模型 tier 选择器接线（WP7-a 第二步）

§3.15 结尾登记的两项"未做"（选择器 UI、按档位路由）本轮补齐。要点：这是**部署级 tier 枚举 → 模型名映射**，与 §3.15 的 `ModelProfile`（用户自存、落库、设置页管理）是两层，不互相替代、不改 `ModelProfile` 表。

- **纯逻辑** `src/lib/agent/biomni/model-tier.ts`：`MODEL_TIERS = ["standard","fast","max"]`（与公开 API `CreateTaskRequest.model` 同一枚举）；`normalizeModelTier()`（缺省/非法 → `standard`，宽容侧用）；`validateModelTier()`（缺省 → `standard`，其它非法值返回错误，HTTP 侧用）；`resolveTierModel(tier, env)` 每档读 `BIOAGENT_MODEL_STANDARD` / `BIOAGENT_MODEL_FAST` / `BIOAGENT_MODEL_MAX`，未配置（含空串/纯空白）时回落**引擎现有默认模型**并标记 `source:"default"`。默认模型优先级镜像 `resolveLlmConfig()`（BIOMNI_* → LLM_* → DEEPSEEK_* → `config/biomni-llm-profile.json`），测试与真实 resolver 逐项对拍防漂移。
- **UI**：`overlays.tsx` 的 `ModelPicker` 从两档（standard/max）改为三档，保留抓取菜单的勾选态、分隔线、自定义（锁定）与用量行；`standard`/`max` label 复用既有词条 `composer.modelStandard`/`composer.modelMax`，`fast` 用上游英文短名 "Fast"；`data-model-tier` 供选择器测试/审计定位。`BiomniWorkbench.tsx` 的 `modelTier` 状态（默认 `standard`）同时用于输入卡按钮文案与请求体。
- **请求体**：`src/lib/agent/stream-client.ts` 的 `ChatTurnBody` 增加 `modelTier?: ModelTier`；`streamZhisheng` 调用与澄清提交都带上当前档位。
- **服务端**：`/api/chat` 与 `/api/chat/stream` 都严格校验 `modelTier`——缺省等价 `standard`，非法值 400（`invalid modelTier`），不会静默降级；校验后的 tier 透传给 `runZhisheng` / `runClarificationTurn`。
- **引擎**：`engine.ts` 只在唯一模型选择点（`resolveLlmConfig()` 之后）生效——仅当该档有 env 覆盖时替换 `config.model`，provider / endpoint / credential / 超时与输出上限全部沿用原配置；未配置任何 tier env 时配置原样返回，因此 `standard` 与接线前行为完全一致。`dialogueModelSnapshot()` 在覆盖之后生成，持久化的审计快照记录的是 tier 实际选中的模型名。
- **测试**：`tests/model-tier.test.ts` 11 用例（三档枚举/默认值、严格与宽容校验、per-tier env 覆盖、缺省回落、空值与 trim、非法 tier 归一、`defaultEngineModel` 与 `resolveLlmConfig` 对拍、snapshot 取到 tier 模型、只读 env 不被修改）。

未做 / 边界：选择器沿用现有显示条件（输入卡模型按钮原本常显；`src/lib/runtime/capabilities.ts` 不在本轮写作用域，若需按 capabilities 隐藏需单开一步加开关）；新档位文案与 hint 未进 `src/lib/i18n/messages.ts`（写作用域外，`fast` 用英文短名规避）；`/api/settings/model-profiles` 的自定义档仍未接入聊天路由（本轮做的是部署级 tier，不是用户档选择）；不做真实模型调用/E2E。`src/lib/api-keys/task-input.ts` 里同名的 `MODEL_TIERS` 暂未与 `model-tier.ts` 合并成单一常量（该文件不在写作用域），下一步可去重。

## 4. WP7-f 执行器上线（租约 + runner + timer + 预算映射，2026-11-09 第二批）

第一批（PR #520，`61863f8d2`）只落了 `ScheduledTask` 定义、校验与 CRUD；本节记录第二步：真正"到点触发一次运"的执行器。默认仍是 **dry-run**，`BIOGENIUS_SCHEDULER_ENABLED=1` 才执行。

### 4.1 数据层：可空租约列（加性迁移）

- `prisma/schema.prisma`：`ScheduledTask` 新增 `leaseToken String?`、`leaseUntil DateTime?`。
- `prisma/sql/20261009_analysis_plan_species.sql` 与 `src/lib/sqlite-additive.ts:ADDITIVE_SQLITE_SQL` 逐字节一致地新增两条 **可空** 列 DDL（LF，`.gitattributes` 已钉）：
  - `ALTER TABLE "ScheduledTask" ADD COLUMN "leaseToken" TEXT;`
  - `ALTER TABLE "ScheduledTask" ADD COLUMN "leaseUntil" DATETIME;`
- 为什么是可空、且没有 `NOT NULL DEFAULT ''`：`ADD COLUMN` 的常量默认值形式只适用于非空文本列；租约本来就是"未租用 = NULL"。旧库行因此读作 NULL，claim 谓词把 NULL 当"未租用"。
- 为什么 DATETIME 兼容：实测 Prisma SQLite 把 `DateTime` 存成 **integer 毫秒**（`typeof(leaseUntil)='integer'`，见 `tests/scheduled-task-executor.test.ts`），`DATETIME` 亲和性不影响 Prisma 读写；旧库补列后真实 Prisma 写入/读回、claim 过滤都已用真实 SQLite 文件验证。
- 解析器从"只接受 `TEXT NOT NULL DEFAULT ''`"扩展为"`TEXT NOT NULL DEFAULT ''` 或裸 `TEXT`/`DATETIME`（可空）"，仍拒绝任何非 ADD COLUMN 语句；`deploy/tencent-cloud/ensure-sqlite-additive.sh` 的白名单同步扩展。
- `prisma/sql/20261109_scheduled_task.sql`（SQL-only 建表产物）也补了同名列，保证新库/纯 SQL 路径一致；`prisma generate` 本轮只跑了一次（共享 `node_modules`，已告知 Lead）。

### 4.2 纯函数（`src/lib/workflow/scheduled-task.ts` 追加，可单测）

| 函数 | 语义 |
|---|---|
| `canClaim(task, now)` | `status=active` ∧ `nextRunAt<=now` ∧（`leaseUntil` 为 NULL 或已过期）；有活租约永远不抢 |
| `isLeaseExpired(leaseUntil, now)` | NULL → true；恰好等于 now 仍算活租约 |
| `leaseDeadline(now, ms)` | 默认 60s，非法/过大收敛到 60s / 15min |
| `selectDueCandidates(tasks, now, limit)` | 只选可 claim 的到期任务，`nextRunAt` 最旧优先，默认 20、上限 100 |
| `scheduledRunIdempotencyKey(taskId, nextRunAt)` | `scheduled-task:<taskId>:<ISO>`，同一 occurrence 只入队一次 |
| `scheduledRunInputHash(task, nextRunAt)` | sha256(taskId,userId,prompt,occurrence)，prompt 变了就是新输入 |
| `budgetJsonFromFen(fen)` | `{"maxCostFen":fen}`；非法/超上限回落 0（账号默认），不猜其他限额 |
| `afterRun`（第一批已有） | 连续第 5 次失败转 `disabled`，成功清零 |

### 4.3 多实例执行器（`src/lib/workflow/scheduled-task-runner.ts` + `scripts/run-scheduled-tasks.ts`）

- 一次 tick：`findDueScheduledTasks`（只读）→ 对每个任务 `claimScheduledTask`（**单条条件 UPDATE**：`where id+status=active+nextRunAt<=now+OR(leaseUntil=NULL, leaseUntil<now)`，`count===1` 才执行）→ `enqueueScheduledTurn` → `finishScheduledTask`（推进 `lastRunAt/nextRunAt`、套 `afterRun`、释放租约）。
- 释放只清自己的 token（`where leaseToken=ours`）；进程崩溃时租约到期后可被下一实例接管，不会永久卡死。
- 批次默认 ≤20；`BIOGENIUS_SCHEDULER_BATCH_SIZE`（1..100）、`BIOGENIUS_SCHEDULER_LEASE_MS`（1min..15min）可调。
- `BIOGENIUS_SCHEDULER_ENABLED !== "1"` → dry-run：只读取并打印 `would-run task=...`，**零写库**（测试断言 task/lease/AgentRun/Conversation 均未变）。
- 失败隔离：单任务失败只走 `afterRun` + 释放租约，不影响同 tick 其他任务；失败也推进 `nextRunAt`，避免热循环。

### 4.4 入队契约与消费方结论（重要，未做项）

调研结论：仓库里 **存在** AgentRun 消费方 —— `scripts/agent-run-worker.ts` → `services/biomni-worker/worker.ts::workOneAgentRun`（另有 `chat-autostart` 只在对话内同步批准）。但该消费方的真实契约要求 `approvedPlanRevisionId` + `AgentPlanRevision(status=approved)` + 锁定 `AnalysisPlan` + 资金/策略快照；一条"存下来的 prompt"无法凭空满足，缺 revision 时 worker 会 `failPreStart("approved_revision_missing")`（fail closed，不扣费）。

因此本轮按"无 scheduled chat turn 消费方"的 fallback 实现，并如实标注：

- `enqueueScheduledTurn` 在一个事务里创建：`Conversation`（复用任务已绑定的会话/项目，否则用用户最近项目，再否则建一个空的"定时任务"项目——因为 `AgentRun.projectId` 是 NOT NULL）→ 一条 `role=user` 的 `Message`（`content=prompt`，payload 记录 taskId/occurrence/budgetFen）→ `AgentRun(status=queued, engineVersion="scheduled-task-v1", planId=null, approvedPlanRevisionId=null, idempotencyKey/inputHash/budgetJson 如上)` → `AgentRunEvent(type="scheduled_task_enqueued", payload.consumer="scheduled-chat-turn-pending")` 作为交接点。
- 该 run 目前**没有**能把 prompt 变成 plan 的消费者；现有 worker 会把它当普通 queued run 领取并在 pre-start 以 `approved_revision_missing` 失败（不扣费、不执行）。所以生产上保持 `BIOGENIUS_SCHEDULER_ENABLED=0`（dry-run）直到接入方落地；接入需要二者之一：
  1. 新增 scheduled-turn 消费方：读取 `agentRunEvent="scheduled_task_enqueued"` → 走 chat engine 草拟/锁定/批准计划（会触发真实模型费用，需要预算授权）；或
  2. runner 直接调用 chat 引擎（同一请求内 draft/lock/approve）——本任务明确"不要直接驱动扣费"，故未做。
- 入队本身不冻结、不扣费、不写钱包账本；`budgetFen` 只作为 run 的 `budgetJson.maxCostFen` 交给后续消费方。

### 4.5 部署产物（`deploy/tencent-cloud/`）

- `biogenius-scheduled-tasks.service`：`Type=oneshot`、`User=__APP_USER__`、`EnvironmentFile=__APP_ROOT__/biogenius.env`、`ExecStart=/usr/bin/npx tsx scripts/run-scheduled-tasks.ts`、`TimeoutStartSec=120`，带 `NoNewPrivileges/PrivateTmp/ProtectSystem=full/ProtectHome=read-only/ReadWritePaths=__APP_ROOT__`。
- `biogenius-scheduled-tasks.timer`：`OnBootSec=90`、`OnUnitActiveSec=60`、`AccuracySec=5s`、`Persistent=false`（停机后不补跑，避免一个 tick 涌入多个错过周期）。
- `biogenius-scheduled-tasks.env.example`：三个开关的默认值与含义（默认 `ENABLED=0` 即 dry-run）。
- 安装（生产需人工确认，脚本未自动 enable）：
  ```bash
  sed "s#__APP_DIR__#/opt/biogenius/app#g; s#__APP_USER__#biogenius#g; s#__APP_ROOT__#/opt/biogenius#g" \
    deploy/tencent-cloud/biogenius-scheduled-tasks.service > /etc/systemd/system/biogenius-scheduled-tasks.service
  cp deploy/tencent-cloud/biogenius-scheduled-tasks.timer /etc/systemd/system/
  systemctl daemon-reload && systemctl enable --now biogenius-scheduled-tasks.timer
  journalctl -u biogenius-scheduled-tasks -f   # 先看 dry-run 输出
  ```

### 4.6 测试

`tests/scheduled-task-executor.test.ts`（21 例；真实 SQLite + 真实 Prisma，不 mock 数据库）：

- 加性迁移：旧表去列 → SQL 补 nullable `leaseToken/leaseUntil` → Prisma 真实写入/读回 DateTime、raw `typeof='integer'`；SQL 文件与常量逐字节一致；非加性 DDL 被拒；shell 脚本在 Git Bash 可用时验证（本机 Windows 无 Git Bash 时 skip，Linux CI 会真跑）。
- 纯函数：claim 条件/过期、批次排序与上限、budget 映射、idempotencyKey/inputHash 确定性、租约收敛。
- dry-run 零写库；并发 claim 只成一个；活租约不被抢；过期可重抢。
- 入队：Conversation+Message+queued AgentRun、预算映射、事件交接、复用会话/项目、同 occurrence 幂等；两次 tick 只一次入队；两个并发 tick 只产生一个 run。
- 失败策略：连续 5 次失败 → `disabled` 且不再被调度；成功清零；会话绑定丢失时 fail closed 且计数。

### 4.7 未做 / 后续

- 没有 UI（CRUD 已在 `/api/scheduled-tasks`，任务列表/开关界面未做）。
- 没有 scheduled-turn 消费方（见 4.4）；生产保持 dry-run。
- 未在真实生产机启用 timer（未部署、未重启任何服务）。
## 27. 四项 owner 决策的执行结果（2026-11-10，PR #532 / #533 / #534+#535 / #536）

四个待决策项已按 owner 指令落地，各自独立 PR、测试通过并合并到 `main`。

### c MCP 内核加载（PR #532，按上游 `A1.add_mcp` 配置）

- `services/biomni-worker/mcp_config.py`：`BIOGENIUS_A1_MCP_CONFIG`（上游同构 YAML，`mcp_servers` 映射、`command` 为 list）+ `MCP_STDIO_ALLOWLIST`（JSON 数组）双闸门；文件/结构/白名单任一不合法 → 拒绝整份文档；未设置即不加载。
- `a1_kernel_adapter.py`：A1 构造后校验通过才调用上游 `agent.add_mcp(config_path=...)`；失败只记录到回合结果 `mcp` 字段，不影响回合。
- `deploy/a1-kernel/`：env 示例 + `mcp_servers.example.yaml`（默认全 disabled，需 operator 显式 allowlist+enable）。
- **RCE 面已文档化**：operator-only 配置、等同上游 stdio、运行身份等同 `a1-kernel.service`；PR 标注 Security review required。
- 测试：`py -B -S services/biomni-worker/test_mcp_config.py` → 25 tests（23 通过 + 2 个真实 PyYAML 用例在无 PyYAML 环境 skip）；既有 kernel 回归 8/8、7/7 通过。
- 已知限制：每回合新建 A1 会重新 spawn MCP server 做 `list_tools`（无 discovery 超时），以 MAX_SERVERS=8 约束，后续可缓存/加超时。

### d 子代理执行器（PR #533）

- `src/lib/agent/subagent-executor.ts`：queued→running CAS、注入式 `SubagentRunner`、父 run 剩余预算校验、逐步 `appendSubagentTrace`、done/error 终态、Prisma repository 懒加载（单测不连 DB）。
- `PATCH /api/subagents/[id]`：session user + 同源 + 子任务/父 run 双 owner 过滤，返回 `{task, trace}`。
- 调研结论：复用聊天引擎会引入未计费的模型成本并污染用户会话；worker 入队需要已审批 plan/funding，AgentRun 无 parentRunId → 新造计费/入队路径。因此执行器默认 **fail-closed**：未注入已评审 runner 时 PATCH 返回 503 `runner_unavailable`，子任务保持 queued，零模型/网络调用。
- 测试：`tests/subagent-executor.test.ts` 18 用例全过；`tests/subagent.test.ts` 10/10 无回归。
- 未做（已由 `### g` 补上真实 runner；以下为当日状态）：真实 turn runner 接线（需 owner/安全评审选择执行路径与成本归属）、trace 前端渲染、开关到执行器的运行时联动。

### a 模型 tier 选择器（PR #534 代码 + #535 文档）

- `src/lib/agent/biomni/model-tier.ts`：`MODEL_TIERS=["standard","fast","max"]`、`normalizeModelTier`（缺省/非法→standard）、`validateModelTier`（HTTP 严格校验）、`resolveTierModel`（`BIOAGENT_MODEL_STANDARD/FAST/MAX`，未配置回落引擎默认模型）、`defaultEngineModel`（镜像 `resolveLlmConfig` 优先级）。
- `/api/chat`、`/api/chat/stream`：缺省=standard，非法 400；校验后透传引擎。
- `engine.ts`：唯一模型选择点按 tier 替换 `config.model`（provider/endpoint/凭据/超时/输出上限不变），`dialogueModelSnapshot` 记录实际模型。
- UI：ModelPicker 三档（standard/Fast/Max），SSE 与澄清请求体都带 `modelTier`。
- 测试：`tests/model-tier.test.ts` 11 用例 + model-route/model-profile 共 43/43。
- 未做：`ModelProfile`（自定义 provider 档）与聊天路由的合并、capabilities 门控、新档位文案进 i18n。

### f 定时任务执行器（PR #536）

> 注：本节是第二批评审时的记录；其中的 `queued` 载体、`consumer:"scheduled-chat-turn-pending"` 交接点与“未做消费方”结论已被 **§5（第三批）** 取代：载体改为 `waiting_for_approval`，消费方已接入（`BIOGENIUS_SCHEDULER_CONSUMER=engine`）。


- `scheduled-task.leaseToken/leaseUntil`（加性迁移，解析器扩展为也接受可空 TEXT/DATETIME，仍拒绝非 ADD COLUMN）；`prisma/sql` 与 `ADDITIVE_SQLITE_SQL` 逐字节一致（LF）。
- `scheduled-task-runner.ts`：单条条件 UPDATE 原子 claim（active + due + 租约过期才抢），count===1 才执行；事务内建 Conversation + user Message + `AgentRun(queued, engineVersion=scheduled-task-v1, idempotencyKey=<task>:<occurrence>, budgetJson={"maxCostFen":n})`；完成后更新 lastRunAt/nextRunAt、afterRun 失败策略、只释放自己的租约；不冻结/不扣费/不写钱包。
- `scripts/run-scheduled-tasks.ts`：一次 tick；`BIOGENIUS_SCHEDULER_ENABLED !== "1"` 时 dry-run 零写库；批次/租期 env 可配。
- `deploy/tencent-cloud/`：systemd `.service`（oneshot、硬化选项）+ `.timer`（60s）+ env 示例（默认 ENABLED=0）。
- 消费方结论：AgentRun 消费方存在（`scripts/agent-run-worker.ts` → `worker.ts::workOneAgentRun`），但真实契约要求 approved revision + 资金快照；存储的 prompt 无法满足，会 fail-closed。因此事件 payload 记 `consumer:"scheduled-chat-turn-pending"` 作为交接点，生产保持 dry-run。
- 测试：`tests/scheduled-task-executor.test.ts` 21 例 + 既有 9 例；端到端脚本在临时 SQLite 上 dry-run 与 ENABLED=1 各验证一次（queued AgentRun、账本零写入、租约释放）。
- 未做：scheduled-chat-turn 消费方（读取事件→draft/lock/approve 或 runner 直接驱动 chat 引擎）、定时任务 UI、部署/timer 未启用。

### g 子代理真实 runner：真实模型调用 + 既有 token 计费（本次 PR）

`### d` 的执行器当时默认 fail-closed，没有真实运行。本次把「真实子运行 + 花费」接上，且**不新造计费语义**。

- **计费通道（复用，不新建）**：
  - 模型调用走 `src/lib/agent/llm-client.ts` 的 `chatCompletion()`（与对话同一个 provider/endpoint/凭据 profile）；模型名走 `src/lib/agent/biomni/model-tier.ts` 的 `resolveTierModel()`，tier 缺省 `standard`。
  - 记账走 `engine.ts:1230-1235` 的既有 chat 通道：`SubagentTask.conversationId → Conversation.jobId → TaskBill(status=running) → addTokenFen(billId, tokenFen)`。成本 = `tokenFenFromUsage(totalTokens)`（`src/lib/agent/llm.ts:20`：1 fen / 200 tokens，最少 1）。**没有新钱包/账本表，也没有 AgentRun 资金冻结**。
  - 记账目标在模型调用**之前**解析；父会话没有 running bill（没有 chat job 或账单已关）时直接 `billing_unavailable`，不产生未记账花费。
- **有界单轮**：system = 角色（researcher/reviewer/planner）+ 父运行 id + 父任务上下文摘要（父 run 的 plan `pipelineId/status/params`，≤600 字符）；user = `SubagentTask.prompt`（截到契约上限 4000）。`max_tokens = budgetFen × 200 − prompt UTF-8 字节数`（UTF-8 字节是 BPE token 的保守上界），再受 operator 上限 `BIOGENIUS_SUBAGENT_MAX_OUTPUT_TOKENS`（默认 1024，夹在 16–4096）约束；不足以放下 prompt + 16 个输出 token 时在调用前返回 `budget_too_small`。
- **预算守卫**：`budgetFen` 来自执行器（0 已在执行器侧按父 run 剩余预算解析成实际值）；实际 `tokenFen > budgetFen` 时，已发生的用量**照样记账**，然后返回 `budget_exceeded`（不当作成功）；成功只返回 `text`。
- **结构化失败码**（写入 `SubagentTask.errorCode`，经执行器/嵌套 trace 落库）：`budget_exhausted`、`budget_too_small`、`llm_config_<code>`（如 `missing_api_key`）、`llm_request_<code>`（如 `request_timeout`/`provider_rejected`）、`billing_unavailable`、`billing_record_failed`、`budget_exceeded`、`empty_result`。网络/超时/配置异常全部被 runner 捕获，不会抛到路由。
- **启用方式（operator 控制）**：`BIOGENIUS_SUBAGENT_RUNNER=default` 才安装真实 runner；未设置或其它值 → 执行器保持 fail-closed（PATCH 返回 503 `runner_unavailable`，子任务保持 `queued`）。相关 env：
  - `BIOGENIUS_SUBAGENT_RUNNER=default`（唯一开关，缺省关闭）
  - `BIOGENIUS_SUBAGENT_MODEL_TIER=standard|fast|max`（缺省 standard；非法值回退 standard）
  - `BIOGENIUS_SUBAGENT_MAX_OUTPUT_TOKENS`（缺省 1024，范围 16–4096）
  - 生产示例（`.env`，不改 deploy/）：`BIOGENIUS_SUBAGENT_RUNNER=default`、`BIOGENIUS_SUBAGENT_MODEL_TIER=standard`、`BIOGENIUS_SUBAGENT_MAX_OUTPUT_TOKENS=1024`；LLM 凭据沿用现有 `BIOMNI_*` / `LLM_*` / `DEEPSEEK_*` profile。
- **触发面**：仍只有 `PATCH /api/subagents/[id]`（session user + 同源 + 子任务/父 run 双 owner 过滤），没有新增匿名入口；预算上限 `MAX_BUDGET_FEN=¥500` 与父 run 剩余预算由执行器继续校验。runner 解析在 `runSubagentTask()` 内完成（显式注入 → `configureSubagentRunner()` → env 开关），PATCH 路由本身无需改动。
- **测试**：`tests/subagent-runner-default.test.ts` 15 用例（成功+记账、max_tokens 受预算/上限夹紧、tier/回退、超预算记账后报错、网络/超时结构化失败、配置缺失、预算 0、预算过小、无账单、记账失败、空答案仍记账、prompt 截断、env 开关、无凭据 fail-closed）；全部注入 fake LLM/billing，不发起真实网络调用、不产生费用。
- **风险/未做**：①「UTF-8 字节 ≥ token 数」是保守上界假设，若未来换非字节级 tokenizer 需复核；②记账依赖父会话存在 running `TaskBill`，没有 chat job 的子任务会 `billing_unavailable`（设计上拒绝未记账花费）；③没有流式输出与工具调用（有界单轮）；④嵌套 trace 前端渲染仍未做；⑤启用完全由 operator env 控制，默认关闭。

## 5. WP7-f 真实消费方接入（scheduled-chat-turn，2026-11-09 第三批）

本节取代上文 §4.4 与「未做：scheduled-chat-turn 消费方」的结论：第二批评审后，事件交接点现在有真实消费者。仍未部署、仍未在生产启用。

### 5.1 消费方契约（`src/lib/workflow/scheduled-chat-turn.ts`）

- 载体 run 生命周期：`waiting_for_approval`（待消费；`scripts/agent-run-worker.ts` 不领取该状态）→ `running`（消费方 CAS 抢占，带 `workerLeaseToken`/`workerLeaseUntil`）→ `completed`（回合真实跑完）或 `failed`（回合失败/预算拒绝/结果未知）。第二批评审时插入的是 `queued` 载体，本批改为 `waiting_for_approval`，避免普通 worker 抢先把它按 `approved_revision_missing` 失败。
- 证据是 append-only 事件（`AgentRunEvent`，现有契约）：
  - `scheduled_task_enqueued`（第二步写入，payload.consumer 由 `scheduled-chat-turn-pending` 改为 **`scheduled-chat-turn-engine`**）；
  - `scheduled_task_turn_started`（抢占成功后、调引擎前写，崩溃恢复用）；
  - `scheduled_task_consumed`（成功；payload 含 `engineRunId`、`conversationId`、`budgetFen`、`budgetCapFen`、`durationMs`、`replyChars`）；
  - `scheduled_task_turn_failed`（失败；payload 含 `code`、`message`(≤200 字)、`budgetFen`、`budgetCapFen`、`durationMs`）。
- 幂等：候选只取 `engineVersion="scheduled-task-v1" && planId=null` 且状态为 `waiting_for_approval` 或租约过期的 `running`；已存在 consumed/failed 事件的载体直接跳过；抢占用单条 `updateMany(status=waiting_for_approval → running)`，`count===1` 才执行。并发两个消费实例只会有一个跑。
- 崩溃恢复：有 `turn_started` 事件但租约过期的载体**不重跑**（避免二次扣费），记 `scheduled_turn_outcome_unknown` 失败并 `afterRun` 计数，交运维从事件链核对。
- 失败计数归消费方：成功 `afterRun(current,false)` 清零；失败/未知 `afterRun(current,true)` 计数，第 5 次把任务置 `disabled`。执行器的入队成功不再清零失败计数（入队≠回合成功），见 `finishScheduledTask(..., resetFailureCount)`。

### 5.2 引擎入口与计费通道调研结论

- 真实回合走 **`runZhisheng`**（`src/lib/agent/engine.ts`）——与 `POST /api/chat` 完全同一入口，不新造调度/计费语义：`query`、`userId`、`conversationId`（用载体 run 上第二步创建的会话）、`billingRequest`（计费权威所在）、`autoStart=true`（Biomni 式起草即开始）。
- `/api/chat` 的会话/项目规则由引擎自己保证：`conversationId` 属于该用户时复用，取会话 `projectId`；无项目时 `ensureProject(userId)`；载体 run 已经带 `conversationId`+`projectId`，所以不需要在这里另建项目/会话。
- 计费通道（未改动）：`autoStart` → `startChatPlan` → `confirmA1ChatPlan` → `POST /api/agent-runs`（建 run + revision，预算 `maxCostFen=runtimeCostCeiling(plan)`）→ `POST /api/agent-runs/[id]/plans/[revision]/approve` → `fundApprovedRuntime`（frozen 门=钱包冻结；biomni 门=usage 账单）→ worker 执行 → 终态按 usage/冻结账本结算。会话级 token 记账 `addTokenFen` 只在 `Conversation.jobId` 绑定运行中账单时累加，同样走既有实现。
- 调度进程没有浏览器会话：消费方用**现有登录机制** `createUserSession(userId)` 铸一个短时会话（durable `Session` 行 + 签名 token，与登录/登出同一套），作为该回合的 `billingRequest`，回合结束立即 `revokeUserSessionToken` 撤销。它不是新凭证类型、不能跨回合复用，失败也会在 finally 撤销。
- **门控差异（重要）**：biomni 门下 A1 运行以 usage 账单入账、不调用 Go `/v1/wallet/freeze`，所以该请求足够完成 funding；frozen 门下 `freezeForPlanConfirm` 仍要 Go 会话 cookie（`/v1/wallet/freeze`），调度进程没有该 cookie → 会在 funding 处 401 失败（不扣费、不会半冻）。因此真实联动要求 `BIOGENIUS_A1_GATE=biomni`；frozen 模式保持既有的“无服务级 funding 通道”限制，本 PR 不新造。
- 预算映射（`scheduledTurnBudgetCap` / `withScheduledTurnBudgetCap`）：task `budgetFen`（0=账号默认）映射到既有回合级上限 `BIOGENIUS_A1_TURN_COST_LIMIT_FEN`（`src/lib/agent/runtime/biomni-cost-guard.ts`），取值 `min(部署上限, budgetFen)`，**只会收紧不会放宽**；仅在该消费进程的单次回合期间设置并恢复（调度进程一次性、串行执行、不服务 HTTP）。超限由既有 funding guard 抛 `a1_turn_cost_limit_exceeded`/`payment_required`，引擎把它写进回复；消费方检测到“已起草计划但没有 run”且回复含预算文案时记 `scheduled_budget_exceeded` 失败（预算拒绝=失败并计数）。
- 注意：真实回合会产生真实模型费用（这是“真实联动”的目的）；测试全部注入 fake runner，从不调用默认 runner。

### 5.3 启用步骤（仍未部署）

1. `biogenius.env` 保持 `BIOGENIUS_SCHEDULER_ENABLED=0` 先看 dry-run；
2. 设置 `BIOGENIUS_A1_GATE=biomni`（真实 funding 需要；WP2 默认值翻转另议）；
3. 设置 `BIOGENIUS_SCHEDULER_CONSUMER=engine`（缺省=`pending`，保持第二批评审的交接点行为不变）；
4. 用 `BIOGENIUS_SCHEDULER_CONSUMER_BATCH=1`（1..5）先单条观察 `scheduled_task_turn_started/consumed` 事件与任务卡；
5. 再 `BIOGENIUS_SCHEDULER_ENABLED=1` 打开 timer；回滚 = 把 `CONSUMER` 退回 `pending` 或 `ENABLED=0`（载体 run 仍是 `waiting_for_approval`，不会被普通 worker 领走）。
6. 若需保留第二批评审的旧载体（`status=queued`）：消费方不处理它们，普通 worker 仍会以 `approved_revision_missing` 失败；生产从未部署过第二批评审，无存量。

### 5.4 失败处理与测试

- 失败路径：候选任务缺失/会话缺失 → 跳过（不改状态，等运维）；`turn_started` 后失败 → `failed` + 事件 + 任务计数；`turn_started` 后崩溃 → `scheduled_turn_outcome_unknown`（不重跑）；预算拒绝 → `scheduled_budget_exceeded`；引擎其它错误 → `scheduled_turn_failed`（message 截断 200 字）。
- 测试 `tests/scheduled-chat-turn.test.ts`（12 例，真实 SQLite，全部 fake runner）：预算映射上界/只收紧、env 只在回合内生效并恢复、只认本 engineVersion、dry-run 零写库、成功消费与事件链、成功清零失败计数、重复消费幂等、并发消费只跑一次、预算拒绝写失败、连续 5 次引擎失败禁用、崩溃未知结果不重跑、任务被删时跳过。`tests/scheduled-task-executor.test.ts` 同步更新载体状态与失败计数语义（32 例）。
- 未做/风险：frozen 门无服务级 funding 通道（需 owner 决定是否新增 service token 计费通道）；消费方默认单条串行，长回合可能跨多个 timer tick，靠 15min 租约与 `outcome_unknown` 兜底；`createUserSession` 每回合铸/撤会话会在 `Session` 表留已撤销行（与登录/登出同量级，运维可清理）；定时任务 UI 仍无；未部署、未启用 timer。

## 28. 远程 HTTP MCP（B6-11，2026-11-10，用户已批准）

用户 2026-11-10 批准"内核连接远程 HTTP MCP"（方案 §5 O5 / `WP7-BLOCKED-RESEARCH-20261109.md` §5 的选项②），本条从"需用户决定"转为已实现。设计、配置契约、错误码与运维步骤见 `docs/biomni-rebuild/REMOTE-HTTP-MCP-20261110.md`；本节只记落地位置与边界。

- **上游缺口**：`A1.add_mcp()`（`upstream/biomni/biomni/agent/a1.py:358`）只支持本地 stdio 子进程；托管产品的 MCP 连接器是远程 HTTP。本实现是对齐托管产品的自建能力，**未改 `upstream/`**，stdio 路径（`mcp_config.py` + `MCP_STDIO_ALLOWLIST`，默认全禁）不变。
- **新增模块**（`services/biomni-worker/`）：
  - `mcp_http_config.py`：纯策略。`BIOGENIUS_A1_MCP_HTTP_CONFIG`（root-only JSON 路径）+ `MCP_HTTP_HOST_ALLOWLIST`（JSON 精确主机白名单）。不设 config = 关闭；文件/形状/URL/主机/header/超时任一不合法 → **整份文档拒绝**；URL 只允许 https（不接受明文 http，含 loopback）、拒绝内嵌凭据与 fragment、主机必须逐字命中白名单、header 值只能是 `${ENV_VAR}` 引用（拒绝明文密钥）、`enabled:false` 条目同样校验、超时 1–120s（默认 30）、服务器 ≤8。
  - `mcp_http_client.py`：MCP Streamable HTTP 连接（`mcp` 懒加载），把每个工具注册成上游同形 schema（`mcp_http_servers.<name>` 命名空间、`tool_registry.register_tool`、`module2api`、`_custom_functions`、`_custom_tools`、最后 `configure()`）。单服务器失败只跳过该服务器，回合继续（fail-closed for MCP, not for turn）；审计写 `state["audit"]`（server/host/outcome/tools/error），**不含 header 值、URL 凭据或环境变量值**。
  - `a1_kernel_adapter.py`：`_apply_mcp_http_to_agent()` 接线，回合结果新增 `mcpHttp` 字段（`KernelTurnResult.to_dict()`）。
  - `a1_kernel_server.py`：启动日志新增 `"mcpHttp": plan.to_dict()`（与既有 `mcp`/`extensions` 同形）。
  - `test_mcp_http.py`：33 例（策略 + 注入式 fake transport，无网络、无 `mcp` 包、无费用）。
- **用户不可达**：回合契约 `validate_turn_request` 只保留 6 个字段，HTTP MCP 的 URL/headers 无法从请求进入（测试断言）。
- **偏离登记**：远程工具在**内核进程内**注册（与上游 stdio 工具同级，工具返回内容会进模型上下文），消除的是"内核机器执行任意命令"的面，不是"远程服务返回恶意内容"的面；manifest flags 仍为 `partial`（设置层 + 内核两种加载路径已实现，真实远程 MCP 端到端联调未做）。
- **未做**：真实远程 MCP 端到端联调、OAuth 动态客户端注册（当前 header 走环境变量注入，对应 `CustomConnector.authMode=token`）、生产部署（由运维按文档 §5 启用）。

