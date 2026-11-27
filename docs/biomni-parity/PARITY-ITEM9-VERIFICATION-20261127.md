# 对齐报告第 ⑨ 项 · 逐项补验（2026-11-27）

- 基线：`origin/main = c8a6f5db`（分支 `wave/item9-20261127`，独立工作树 `E:/Temp/bioagent-item9`）
- 原则：**代码存在 ≠ 验收通过**。每一项都要有一个能在 Node 里重跑、且断言了具体值的证据；不能测的明确写"只能线上/人工"。
- 新增测试：`tests/item9-skills.test.ts`、`tests/item9-pricing.test.ts`、`tests/item9-connectors.test.ts`、`tests/item9-privacy.test.ts`、`tests/item9-resume.test.ts`
- 本轮真实跑数：**34 tests / 34 pass / 0 fail**（5 个文件一次跑完）；既有续传测试旁证 **44 pass / 0 fail**；`tsc --noEmit` 退出码 0、0 行输出；`eslint` 0 error 0 warning。

## 总表

| # | 项目 | 判定 | 证据（测试名 + 关键断言值 / `file:line`） | 缺口（一句话） |
|---|---|---|---|---|
| 1 | 技能检索 | **已验证可用** | `tests/item9-skills.test.ts`（7 例）：目录条数 `== BIOAGENT_SKILLS.filter(enabled).length`；逐条 id/name(大写)/trim 命中；未知 `null`；路由 `GET /experimental/skills` 200 且 `data.length` 相等；`POST .../messages` 未知 skill → 404 `skill_not_found` 且消息数不变；101 条 `detailId` 全部 `getSkillMarkdown()` 非空。实现：`src/lib/api-keys/skills.ts:37,54`、`src/lib/biomni/skills-index.ts:15`、`src/app/api/v1/experimental/messages/route.ts:119`（见下） | 路由顶部注释仍写"this deployment has none, the list is empty"，与 #750 后的行为相反（`src/app/api/v1/experimental/skills/route.ts:9-13`） |
| 2 | 定价页披露 | **已验证可用（源码级）** / 渲染只能线上 | `tests/item9-pricing.test.ts`（5 例）：`price: "¥0"`、`price: "¥100"`、`¥1,000/席位/年`、`学术价格：¥50/月`、`每日额度为 Free 的 10 倍`、`LLM 与算力共用每日预算`、`日额度用完不会自动转为预付扣款`（中英各一条）。常量对账：`PRO_PRICE_FEN.monthly=10000`、`annual=100000`、`academicMonthlyPriceFen=5000`、`PRO_FREE_DAILY_USAGE_POINT_RATIO=10`、`excludedFunding` 含 `workspace-prepaid-wallet`。实现：`src/app/pricing/page.tsx:36-81,83-128,192-202`、`src/lib/billing/subscription-policy.ts:20-40,42,45` | 年付月均价存在 1 分口径差（页面 ¥83.34 vs 助手函数 ¥83.33）；`plan-cards.tsx:6-7` 导入了两个助手函数却没用（详见 §2） |
| 3 | 连接器 | **部分** | `tests/item9-connectors.test.ts`（12 例）：3 云存储 + 2 MCP 目录；默认 `connected=false`；`http://example.com`、URL 内嵌凭证、`ftp://`、`javascript:` 全部 400 `invalid_connector`；`https` 与 `http://localhost` 接受；同名 409；跨用户 PATCH/DELETE 404；**把 `globalThis.fetch` 换成抛错函数后 `PATCH {connected:true}` 仍 200**（证明没有外连）。实现：`src/lib/settings/connectors.ts:68,145-196`、`src/lib/settings/catalog.ts:2-19`、`src/lib/agent/biomni/mcp-security.ts:37` | 只有注册表：无 OAuth 握手、无凭证校验、无连通性预检，agent 侧不消费（全仓 `connectorState`/`customConnector` 除自身外无命中）；`connected` 是自述布尔；`PATCH {connected:false}` 不会关闭 `enabled`（`:178-181`） |
| 4 | 隐私 | **部分**（页面/条款/注销申请：已验证可用；自助删除、数据导出、偏好生效：未落地） | `tests/item9-privacy.test.ts`（8 例）：`src/app/privacy/page.tsx` 覆盖 9 个小节；`/privacy`→`/account/delete`→`/terms` 互链且页脚/注册页可达；注销 API 缺 `"注销"` 确认 → 400 且不落工单；成功 → `feedback(category=account_deletion, status=pending)`，重复提交同一 `requestId`；`improveExperience` 落库/读回/默认 true。实现：`src/app/privacy/page.tsx`、`src/app/terms/page.tsx`、`src/app/account/delete/page.tsx`、`src/app/api/account/deletion-request/route.ts:5,23,44`、`src/lib/settings/privacy.ts:5-31`、`src/lib/legal/terms.ts:24` | 注销只是**待处理工单**，没有自助删除执行；没有数据导出（PIPL 可携带权）；`improveExperience` 除设置页外无任何服务端消费方（开关空转）；`/privacy`、`/terms` 未进 `src/app/sitemap.ts:4-13` |
| 5 | 长任务恢复 | **已验证可用（服务端）** / 真实断网只能线上 | `tests/item9-resume.test.ts`（2 例）：250 条事件跨 100/页边界，读到第 40 帧断开，再带 `Last-Event-ID=40` 重连 → 合并后 250 条 seq 严格等于 `1..250`、无重复、终态 `completed` 只出现一次；对照快照：`AgentRunEvent` 数、`AgentRun` 行（含 `updatedAt`）、`Job` 数、额度预留/窗口数、钱包余额全部不变。实现：`src/app/api/agent-runs/[id]/events/route.ts:17-33,82-106`、`src/lib/agent/runtime/event-stream.ts:8-30,73` | 浏览器/代理层真实断流（TCP reset、移动网络切换）只能在线上验；本项不覆盖跨进程崩溃后的"任务继续跑"（那是调度层，不是流层） |

> 表中 `src/app/api/v1/experimental/messages/route.ts:119` 的完整路径是
> `src/app/api/v1/experimental/tasks/[id]/messages/route.ts:119`。

## 1) 技能检索

### 实现位置与它实际做的事

- `src/lib/biomni/skills-index.ts:15` —— `BIOAGENT_SKILLS` 是唯一数据源；本提交下 **101 条全部 `enabled:true`**、每条都有 `detailId`。`getBioAgentSkillMeta` 在 `:948`。
- `src/lib/api-keys/skills.ts:37` —— `deploymentSkills()` 过滤 `enabled` 后投影成契约形状；`:54-60` 的 `resolveDeploymentSkill` 先 `trim().toLowerCase()`，再同时比 `id` 与 `name`，未知返回 `null`（不是抛错）。
- `src/app/api/v1/experimental/skills/route.ts:21` —— `GET` 返回 `skillList(deploymentSkills())`，不是空列表。
- `src/app/api/v1/experimental/tasks/[id]/messages/route.ts:119-121` —— `POST` 的消息体 `skill` 解析失败直接 `404 skill_not_found`，**不创建消息**（校验在 `message.create` 之前）。
- 引擎侧真加载：`src/lib/agent/scientific-dialogue.ts:63-72` 的 `attachedSkillContext` 用 `BIOAGENT_SKILLS.find(id|name)` 拿 `detailId`，再 `getSkillMarkdown(detailId)`（`src/lib/biomni/skills-content.ts:33`）把正文拼进本轮 prompt，24k 字符截断。

### 验了什么（`tests/item9-skills.test.ts`）

1. `目录条数由数据源决定，且 id 唯一` —— `listed.length === enabledRows.length`（**不写死 101**），id 去重后数量不变。
2. `每一条都能按 id 命中，且 name 大小写不敏感命中` —— 对全部 101 条循环断言 `resolve(id).id === id`、`resolve(name.toUpperCase()).id === id`、`resolve("  id  ").id === id`；4 种未知输入（乱码/空串/空白/null/undefined）都是 `null`。
3. `禁用行不会出现在目录里，也不会被解析` —— 当前无禁用行，用例对将来的禁用行同样成立。
4. `每个目录条目都能加载到非空 SKILL.md 正文` —— 101 条 `getSkillMarkdown(detailId).trim().length > 0`，计数相等。
5. `引擎把 slug 解析成 SKILL.md 并放进本轮上下文` —— `attachedSkillContext([id])` 含 `### Attached Skill: <id>` 且含正文前 80 字；未知 slug 只给 `No local skill body is available` 的显式缺失说明。
6. `列表接口返回完整目录` —— 真路由 + 临时 sqlite：200、`type=list`、`has_more=false`、id 集合与数据源完全一致。
7. `未知 skill 被 404 skill_not_found 拒绝，且不落消息` —— 404 + `error.code=skill_not_found` + `Message` 行数前后相等。

### 没验到什么 / 为什么

- 没有对**生产环境** `https://bioagent.cloud/api/v1/experimental/skills` 发真实 HTTP 请求（需要线上 API key 与计费额度），只能线上验。仓内路由级测试已经把鉴权之后的逻辑跑通。
- 没验"模型是否真的理解了 SKILL.md"——那是模型行为，不可断言。

### 顺带核到的旧断言

全仓 `tests/*.ts` 里没有"技能目录为空"的断言；唯一残留是路由文件顶部注释（`route.ts:9-13`）仍描述旧行为："This deployment has none, so the list is empty"。这是**注释过期**，不影响运行，属产品代码，本轮不改（见 §6）。

## 2) 定价页披露

### 实现位置

- `src/app/pricing/page.tsx:36-81`（中文三档）、`:83-128`（英文三档）、`:192-202`（"独立预付额度"小节）。
- 数值来源：`src/lib/billing/subscription-policy.ts:20-40`（Free `0` / Pro `10000` 分/月、`100000` 分/年、学术 `5000` 分/月）；`:45` 的 `PRO_FREE_DAILY_USAGE_POINT_RATIO = 10`；`:42` 的 `excludedFunding: ["workspace-prepaid-wallet", "flat-price-sku"]`。
- 实际行为佐证：`src/lib/organizations/usage.ts:162-164` 超日额度直接抛 `organization_daily_limit`（429），**没有**回落到钱包扣款；`subscription-policy.ts:10-14` 注释写明 "requests over the allowance queue instead of silently switching to the prepaid wallet"。

### 验了什么（`tests/item9-pricing.test.ts`）

- 页面同时有中英两套档位，档位名 `免费/Pro/团队` 与 `Free/Team` 都在。
- 价格字面量与计费常量逐项对齐（见总表），不是"页面写了就算"，而是"页面写的和计费常量的数字一致"。
- "Pro = 10x Free" 在页面文案与常量比值两侧同时成立。
- 关键语义中英各一条：`日额度用完不会自动转为预付扣款` / `Daily quota exhaustion does not trigger an automatic prepaid purchase`，且常量侧 `excludedFunding` 把预付钱包排除。
- 记录一处口径差（测试断言当前事实，不判失败）：页面写 `¥83.34/席位/月`，而 `annualMonthlyEquivalentFen(100000) = 8333`（¥83.33）。`src/lib/billing/subscription-policy.ts:61` 用 `Math.round`，页面与 `pro-checkout.tsx:138`、`plan-cards.tsx:32` 都是硬编码字符串。差 1 分，不影响下单金额（下单走 `PRO_PRICE_FEN.annual = 100000`）。

### 没验到什么 / 为什么

- 没有在浏览器里渲染 `/pricing` 验证可见性、布局、i18n 切换。页面是 async server component（依赖 Next 运行时与 locale 存储），在 Node 里硬跑渲染只会测框架。**只能线上/人工**：打开 `https://bioagent.cloud/pricing`，确认两个小节都可见。
- 没有验支付链路（下单金额、发票）——属于计费，不在本项"披露"判据内。

### 顺带记录

- `src/components/workbench/biomni/plan-cards.tsx:6-7` 导入了 `annualMonthlyEquivalentFen`、`formatCnyFen` 但文件内无使用（`:32` 硬编码 `¥83.34`）。ESLint 对该文件未报错（可能未纳入 lint 范围），属未使用导入。

## 3) 连接器

### 先确认它是什么

它是**设置页的连接器注册表**，不是可用的外部连接：

- 内置目录只有两类：云存储（Google Drive / Dropbox / Box，`catalog.ts:2-6`）与 MCP 服务（GitHub / Linear，`catalog.ts:8-19`）。
- 另有"自定义 MCP connector"：用户填 `serverUrl` + `authMode(oauth|token)`，只做 URL 安全校验（`connectors.ts:68` → `mcp-security.ts:37`：https 任意、http 仅回环、URL 内嵌凭证拒绝）。
- 状态只有 `enabled / connected / accountLabel` 三个布尔/字符串（`:147-193`），落 `ConnectorState`。

### 验了什么（`tests/item9-connectors.test.ts`）

- 目录与默认值正确；未知 key 404 `connector_not_found`；内置项删除 400 `builtin_connector`。
- URL 策略**真的拒绝**：非回环 http、内嵌凭证、`ftp:`、`javascript:`、空串 → 400 `invalid_connector`；https 与 `http://localhost` 接受。
- **"连接"没有握手**：把 `globalThis.fetch` 替换成"调用即抛错"的函数后，`PATCH /api/settings/connectors/github {connected:true}` 仍返回 200 并读回 `connected=true`、`enabled=true`、`accountLabel`；出站调用计数为 0。
- 按用户隔离：B 看不到 A 的自定义连接器，PATCH/DELETE 均 404。
- 记录现状：`PATCH {connected:false}` 只清 `connected`，**不清 `enabled`**（`connectors.ts:180-181` 只有 `if (enabledInput === false) connected = false` 与 `if (connected) enabled = true`，没有反向）；显式 `enabled:false` 才会连带断开。

### 没验到什么 / 为什么

- 没有验"连上 GitHub/Linear 后能调用其工具"——因为**不存在**这条链路：全仓 `connectorState` / `customConnector` 除 `src/lib/settings/*` 自身外无任何消费方，agent 侧也没有 MCP 客户端去读这些行。这是"没有能力"，不是"没测"。
- 因此判定 **部分**：CRUD、安全策略、隔离是可用的；"连接器"作为产品承诺的核心（授权、连通、被 agent 使用）未落地。仓内既有文档也这么写：`docs/biomni-parity/ROUTE-COVERAGE-20261125.md:149,204`（"只有启用/连接状态布尔，无 OAuth 握手"）、`PAGE-AUDIT-20261106-v2.md:55`。

## 4) 隐私

### 先纠正上一轮的结论

上一轮 grep `src/app` 未命中 `privacy` 是**假阴性**：`src/app/privacy/page.tsx`（6.2 KB）与 `src/app/terms/page.tsx`（7.8 KB）都存在，且页脚 `src/components/layout/public-site.tsx:94`、注册页 `src/app/register/page.tsx:140`、登录壳 `src/components/auth/auth-shell.tsx:36`、账户注销页都链到它们。

### 实现位置

- 政策正文：`src/app/privacy/page.tsx` —— 9 个小节（适用范围 / 收集的信息 / 使用目的 / 存储与保留 / 共享与委托处理 / 安全措施 / 你的权利 / 未成年人 / 更新与联系），明确写"存储于中华人民共和国境内"、"不出售个人信息"、"账户注销后删除或匿名化"。
- 条款正文与版本：`src/app/terms/page.tsx`；版本唯一来源 `src/lib/legal/terms.ts:24`（`CURRENT_TERMS_VERSION = "2026-10-30"`），接受记录 API `src/app/api/users/me/tos/route.ts:45,61`。
- 注销入口：`src/app/account/delete/page.tsx` → `POST /api/account/deletion-request`（`route.ts:5,23,44`）。
- 隐私偏好：`/api/settings/privacy`（GET/PUT）+ `src/lib/settings/privacy.ts:5-31`。

### 验了什么（`tests/item9-privacy.test.ts`）

- 三个路由文件存在；政策页含全部 9 个小节标题。
- `privacy → account/delete → terms` 互链，且页脚/注册页有公众入口。
- 注销 API：确认词必须是 `"注销"`，否则 400 且不落工单；成功后 `feedback(category=account_deletion, status=pending)`；重复提交返回同一 `requestId`（`duplicate=true`）。
- 隐私偏好：默认 `true`、写入 `false` 后读回 `false`、非布尔 400。

### 没验到什么 / 为什么 —— 以及如实记录的缺口

1. **没有自助删除执行**。`account_deletion` 工单除了创建处，全仓无消费方（测试里用源码扫描断言 `hits == []`）；`src/lib` 内也没有 `user.delete`/匿名化执行路径。也就是说"申请"能提交，"删除"靠人工。判定上：**页面与申请路径 = 已验证可用；删除执行 = 未落地**。
2. **没有数据导出**。`src/app/api` 下无 export / download-my-data 路由（测试断言），PIPL 的"查阅、复制、可携带"缺一条可操作路径。
3. **`improveExperience` 开关空转**。偏好能存能读，但除设置页/设置 API 外没有任何服务端代码读它（测试断言消费方为空）。用户关了"改进体验"，当前没有任何数据流程会因此改变。
4. 法务页未进 `src/app/sitemap.ts:4-13`（不阻塞，但搜索引擎不会收录）。
5. 政策正文本身是否满足法务要求，**只能人工/法务审**——本轮只验"页面结构与关键声明存在"，不对法律文本质量背书，也不新增任何法务文案。

## 5) 长任务恢复

### 实现位置

- 唯一事件流路由：`src/app/api/agent-runs/[id]/events/route.ts`（全仓只有这一个 `text/event-stream`）。契约在 `:17-33`：帧 `id` 就是持久化 `AgentRunEvent.seq`，重连用 `Last-Event-ID`（或 `?after=`），只发 `seq > cursor`。
- 游标推进：`:88-101` —— 只有帧被有界缓冲区接收后才 `cursor = event.seq`；超大帧返回 `false` 时不推进，重连会从同一游标再遇到它，不会静默丢。
- 终态排空：`:104-106` —— 只有"本页不足一页"且 run 终态时才关闭，跨页不会提前断。
- 调参：`src/lib/agent/runtime/event-stream.ts:8-30`（页大小 100、连接上限 25s、缓冲 100 帧）。

### 验了什么（`tests/item9-resume.test.ts`）

- 种 250 条事件（>100/页，含每 7 条一个相同时间戳），读到第 40 帧后 `cancel()` 断开；带 `Last-Event-ID=40` 重连读完。
- 合并结果：250 条，seq 集合大小 250（无重复），数组严格等于 `1..250`（无缺口），最后一帧 `completed`，`completed` 只出现一次。
- 副作用为零（前后快照对比）：`AgentRunEvent` 行数、`AgentRun` 行（含 `status` 与 `updatedAt`）、`Job` 数、`OrganizationUsageReservation` 数、`OrganizationUsageWindow` 数、`UserWallet` 余额全部不变。
- 另一例：`Last-Event-ID=200` 只回放 `201..250`，游标之前的帧绝不重发。
- 旁证（未改动既有文件，只复跑）：`tests/agent-events-resume.test.ts` + `tests/run-timeline-client.test.ts` 共 **44 pass / 0 fail**，覆盖单次续传、同时间戳恰好一次、慢读背压、客户端 gap 报错而不跳游标。

### 没验到什么 / 为什么

- **真实网络中断**（TCP reset、Wi-Fi 切换、代理 60s 超时、浏览器 EventSource 重连策略）只能线上验；本项是进程内真 `ReadableStream` + 真 sqlite，能覆盖"应用层断开/重连/不丢不重"，覆盖不了链路层。
- "任务在服务端继续跑并最终完成"属于调度层（谁在推进 run），本项只验"读端能续上、读不产生副作用"。服务端不是"客户端重拉全量"——游标是 `seq` 增量查询（`route.ts:82-86`），这点已被第 2 例直接钉住。

## 6) 本轮发现但未修（只记录，避免与并行线冲突）

| # | 位置 | 现象 | 影响 |
|---|---|---|---|
| F1 | `src/app/api/v1/experimental/skills/route.ts:9-13` | 注释仍写 "this deployment has none, the list is empty" | 误导后来者；运行时行为已是完整目录 |
| F2 | `src/lib/billing/subscription-policy.ts:61` vs `src/app/pricing/page.tsx:75,122`、`pro-checkout.tsx:138`、`plan-cards.tsx:32` | 年付月均价 ¥83.33 vs ¥83.34 | 展示差 1 分；下单金额不受影响 |
| F3 | `src/components/workbench/biomni/plan-cards.tsx:6-7` | 导入的 `annualMonthlyEquivalentFen`、`formatCnyFen` 未使用 | 死导入 |
| F4 | `src/lib/settings/connectors.ts:178-181` | `PATCH {connected:false}` 不清 `enabled` | 断开后仍显示"已启用"，语义不一致 |
| F5 | `src/app/api/account/deletion-request/route.ts` | 注销申请落 `feedback(pending)` 后无任何消费方 | 用户以为已申请删除，实际靠人工巡捡 |
| F6 | `src/lib/settings/privacy.ts:5-31` | `improveExperience` 无服务端消费方 | 隐私开关是空转的 |
| F7 | `src/app/api` 全域 | 无数据导出路由 | PIPL 查阅/复制/可携带权缺可操作路径 |
| F8 | `src/app/sitemap.ts:4-13` | `/privacy`、`/terms` 未收录 | 法务页不被搜索引擎收录 |

## 7) 本轮未取证（逐条 + 已尝试的命令）

| 未取证项 | 为什么没取证 | 已尝试 |
|---|---|---|
| 生产 `GET /api/v1/experimental/skills` 的真实 HTTP 响应 | 需要线上 API key 与预付额度；本工作树禁网/无凭据 | 仅在仓内用真路由 + 临时 sqlite 跑（`tests/item9-skills.test.ts`） |
| `/pricing` 浏览器渲染与中英切换 | 需要 Next 运行时与浏览器 | `readFileSync` 源码断言（`tests/item9-pricing.test.ts`）；未启动 dev server |
| GitHub/Linear 真实 OAuth 连接 | 代码里不存在该链路 | 全仓 `grep -rn "connectorState\|customConnector" src/`，除 `src/lib/settings/*` 外 0 命中 |
| 账户"实际删除"与数据导出 | 代码里不存在执行路径 | `grep -rn "user.delete\|anonymizeUser" src/lib`；`tests/item9-privacy.test.ts` 的缺席断言 |
| 法务文本合规性 | 属法务评审 | 只做结构断言，不评价文本 |
| 真实断网下的 EventSource 重连 | 需要浏览器/网络环境 | 进程内真 `ReadableStream` 断开重连（`tests/item9-resume.test.ts`）+ 复跑既有 44 例 |
| 跨进程崩溃后任务是否续跑 | 属调度/worker 层，不在本项流层判据 | 只验读端续传与零副作用 |

## 8) 交付清单与真实输出

新增文件：

- `tests/item9-skills.test.ts`
- `tests/item9-pricing.test.ts`
- `tests/item9-connectors.test.ts`
- `tests/item9-privacy.test.ts`
- `tests/item9-resume.test.ts`
- `docs/biomni-parity/PARITY-ITEM9-VERIFICATION-20261127.md`（本文件）

未改动：`src/**`、既有 `tests/**`、`docs/biomni-parity/route-coverage.json`、`.github/workflows/*.yml`、`scripts/check-reviewed-ci-coverage.mjs`。

真实命令与输出：

```text
$ node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 \
    tests/item9-skills.test.ts tests/item9-pricing.test.ts tests/item9-connectors.test.ts \
    tests/item9-privacy.test.ts tests/item9-resume.test.ts
# tests 34
# suites 10
# pass 34
# fail 0
# cancelled 0
# skipped 0
```

```text
$ node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 \
    tests/agent-events-resume.test.ts tests/run-timeline-client.test.ts
# tests 44
# pass 44
# fail 0
```

```text
$ node node_modules/typescript/bin/tsc --noEmit
tsc exit=0
(0 行输出)
```

```text
$ node node_modules/eslint/bin/eslint.js tests/item9-*.test.ts
(0 error / 0 warning)
```

## 9) 结论

- 技能检索、定价页披露、长任务断点续传：**有可重跑的证据支撑"可用"**（各自测试文件的断言值见总表）。
- 连接器、隐私：**部分**——注册表/页面/申请入口是真的，但"连接"与"删除/导出/偏好生效"没有落地；这两项不应在对外材料里写成"已具备"。
- 所有"只能线上"的结论都已在 §7 单列，未用"应该可以"之类的措辞替代。
