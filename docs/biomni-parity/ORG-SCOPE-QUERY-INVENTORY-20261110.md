# B6-3 组织数据过滤：查询清单（2026-11-10）

任务：`docs/biomni-1to1-next-phase-20261109.md` §4 B6-3 —— 项目、任务、账单查询的
`where` 条件加入 **active organization**，并补越权测试。方案要求在动代码前先列清单，
再按风险分批实现（`先列清单再分 PR`）。

本文件就是这份清单：每一条“应当按当前组织过滤”的读取路径都记录 **文件:行、函数、
查询的表、现有 where、是否有 organization 键**。清单按可行性分三组：

- **A. 已有 organization 键，可以立即过滤**（本 PR batch 1 实现）；
- **B. 只有 userId 键，缺 organizationId 列**（本 PR 不改 schema，只登记需要的字段）；
- **C. 已经按组织隔离或属于平台超管面**（无需改动，列出以免重复排查）。

> 代码基线：`ba0e5cbcd`。行号以该提交为准。此清单只统计**用户面读取**；平台超管
> （`/api/ops/**`）本就要跨组织，不在此列。

## 结论（先看这一段）

1. 现有 schema 里，`Project`、`Dataset`、`ProjectFile`、`AnalysisPlan`、`Job`、
   `AgentRun`、`Conversation`、`TaskBill`、`WalletLedger`、`InvoiceRequest`、
   `ScheduledTask` **都没有 `organizationId` 列**。其中 Job 只在
   `workflowMetaJson.organizationId`（自由文本 JSON，无索引）里可能带组织，属于
   结算元数据，不能当查询键使用（见 `src/lib/hpc/jobs.ts:793`、
   `src/lib/agent/runtime/terminal-billing.ts:25-28`）。
2. 因此“项目/任务/账单列表按当前组织过滤”**无法在不改 `prisma/schema.prisma` 的
   前提下诚实实现**；按任务约定，本 PR 只登记需要的字段（见下表 C），不改 schema。
3. 真正带 `organizationId` 键、且属于“账单/用量”风险面的是
   `OrganizationUsageWindow`、`OrganizationUsageReservation`、`OrganizationEntitlement`
   以及 `NotificationDelivery.organizationId`。本 PR batch 1 就把 **active org 读取
   用量/账单** 接上（新增 `GET /api/organizations/active/usage`），并把现有
   **组织通知投递** 的 where 收敛到 active org；配套两组织越权测试。

## A. 已有 organization 键 —— 本 PR 已按 active org 过滤（batch 1）

| # | 文件:行 | 函数 | 表 / 查询 | 原 where | batch 1 的过滤 |
|---|---|---|---|---|---|
| A1 | `src/app/api/organizations/active/usage/route.ts`（本 PR 新增） | `GET` | `OrganizationUsageWindow.findMany` | 无（此前不存在读取入口） | `where: { organizationId: activeOrganizationId }` |
| A2 | 同上 | `GET` | `OrganizationUsageReservation.findMany` / `aggregate` | 无 | `where: { organizationId: activeOrganizationId }`；member 再加 `userId` |
| A3 | 同上 | `GET` | `OrganizationEntitlement.findUnique` | 无 | `where: { organizationId: activeOrganizationId }`（仅 org-admin 返回） |
| A4 | `src/lib/notifications/service.ts:173-200`（本 PR 修改） | `listNotifications` | `NotificationDelivery.findMany` | `OR: [{organizationId: null}, {organizationId in 全部有效成员组织}]` | 选中 active org 且用户为其有效成员时收敛为 `[{organizationId: null}, {organizationId: activeOrganizationId}]` |
| A5 | `src/app/api/notifications/route.ts:17`（本 PR 修改） | `GET` | 调用 A4 | 无 active org 概念 | 从 httpOnly cookie 解析并经 DB 成员关系校验后传入 A4 |

“active org”来源：`src/lib/organizations/active-organization.ts` 的
`ACTIVE_ORGANIZATION_COOKIE`（`POST /api/organizations/active` 写入，httpOnly）。
本 PR 新增 `src/lib/organizations/active-organization-server.ts` 在服务端重新解析并
用 DB 成员关系校验；cookie 只是“选择”，不是授权事实，伪造/过期的取值一律当作
“未选择”（fail-closed，绝不因为 cookie 而放宽可见范围）。

## B. 缺 organizationId 列 —— 未实现的清单（需要 schema 字段）

以下查询现在只按 `userId`（或 `projectId`）过滤：同一用户的个人数据不会跨用户泄漏，
但**无法按“当前组织”区分**，因为行上没有任何组织归属。要求实现 B6-3 的
“where 条件加入 active org”，必须先有列（本 PR 不改 schema）。

| # | 文件:行 | 函数 | 表 / 查询 | 现有 where | 需要的字段 |
|---|---|---|---|---|---|
| B1 | `src/app/api/projects/route.ts:12` | `GET` | `Project.findMany` | `{ userId }` | `Project.organizationId` |
| B2 | `src/app/api/projects/route.ts:22` | `GET` | `ProjectFile.findMany` | `{ projectId }` | 经由已 scoped 的 `Project` 过滤（无需新列） |
| B3 | `src/app/api/projects/route.ts:28` | `GET` | `Dataset.findMany` | `{ projectId }` | 同上 |
| B4 | `src/app/api/projects/route.ts:34` | `GET` | `AnalysisPlan.findMany` | `{ projectId }` | 同上（或冗余 `AnalysisPlan.organizationId`） |
| B5 | `src/app/api/projects/[id]/route.ts:23,46` | `PATCH` / `DELETE` | `Project.findUnique` + owner 判定 | `{ id }` + `project.userId === userId` | `Project.organizationId` + 组织成员判定 |
| B6 | `src/app/api/projects/[id]/route.ts:51` | `DELETE` | `Job.findMany` | `{ projectId }` | 随 B1 |
| B7 | `src/app/api/jobs/route.ts:17,33` | `GET` | `Job.findMany` | `{ userId }` | `Job.organizationId` |
| B8 | `src/app/api/runs/route.ts:37,53` | `GET` | `Job.findMany` / `AgentRun.findMany` | `{ userId }` / `{ userId, projectId }` | `Job.organizationId`、`AgentRun.organizationId` |
| B9 | `src/app/api/agent-runs/route.ts:32`（及 29 游标校验） | `GET` | `AgentRun.findMany` | `{ userId, projectId? }` | `AgentRun.organizationId` |
| B10 | `src/app/api/plans/route.ts:12` | `GET` | `AnalysisPlan.findMany` | `{ userId }` | `AnalysisPlan.organizationId` |
| B11 | `src/app/api/scheduled-tasks/route.ts:46` | `GET` | `ScheduledTask.findMany` | `{ userId }` | `ScheduledTask.organizationId` |
| B12 | `src/app/api/conversations/[id]/route.ts:62` | `GET` | `Job.findMany` | `{ conversationId }` + owner 校验 | `Conversation.organizationId` / `Job.organizationId` |
| B13 | `src/app/api/wallet/route.ts:42-48` | `GET` | `UserWallet.findUnique`、`WalletLedger.findMany`、`TaskBill.findMany` | `{ userId }` | `TaskBill.organizationId`；组织预付额度已经由 A1-A3 覆盖，`WalletLedger` 是个人钱包账本 |
| B14 | `src/lib/billing/invoice.ts:59-71`（经 `src/app/api/invoices/route.ts:9`） | `listInvoiceDashboard` | `InvoiceProfile` / `RechargeOrder` / `InvoiceRequest.findMany` | `{ userId }` | `InvoiceRequest.organizationId`（开票主体） |
| B15 | `src/app/api/invoices/requests/route.ts`（写路径，`submitInvoiceRequest`） | `POST` | 同上 + `RechargeOrder` 归属校验 | `{ userId }` | 随 B14 |
| B16 | `src/lib/hpc/jobs.ts` 的 `ensureProject(userId)` | 创建 | `Project` | 归属 `userId` | `Project.organizationId`（创建时写入 active org） |

需要的 schema 变更（**本 PR 未改**，供后续 PR 参考）：

- `Project.organizationId String?` + `@@index([organizationId, createdAt])`；
  `Dataset` / `ProjectFile` / `AnalysisPlan` / `Job` 可经 `projectId` 联表过滤，
  不必各自加列；若要按组织直接查询 `Job`/`TaskBill`，加
  `Job.organizationId String?` + `@@index([organizationId, createdAt])`、
  `TaskBill.organizationId String?`（从 `Job` 冗余，回填历史行只能回填
  `workflowMetaJson.organizationId` 明确存在的行，其余必须留空而不是猜测）。
- `AgentRun.organizationId String?`、`Conversation.organizationId String?`、
  `ScheduledTask.organizationId String?`、`InvoiceRequest.organizationId String?`。
- 回填/迁移必须可空、additive、可回滚；历史行的组织归属无法从现有数据可靠推导
  （`workflowMetaJson` 只在组织结算的 Job 上出现），**不得按“用户唯一组织”批量回填**，
  否则会把个人数据错误归到组织。

## C. 已按组织隔离 / 平台超管面（无需改动）

| # | 文件:行 | 查询 | 现状 |
|---|---|---|---|
| C1 | `src/app/api/organizations/[organizationId]/summary/route.ts:52` | 组织摘要 | `resolveOrganizationAccess` → 403，不泄漏存在性 |
| C2 | `src/app/api/organizations/[organizationId]/members/route.ts:85,91` | 成员列表 / count | 同一 `organizationId` 约束，member 403 |
| C3 | `src/lib/organizations/invitations.ts:208-215,258` | 邀请列表/撤销 | raw SQL 全部带 `"organizationId"` |
| C4 | `src/app/api/organizations/active/route.ts:21-27` | 组织列表 | 只返回本人 active 成员关系 |
| C5 | `src/lib/organizations/usage.ts:88-200` | 组织额度 reserve/close | `organizationId` + active 成员校验（写路径已有） |
| C6 | `src/app/api/ops/biomni/**`、`src/app/api/ops/**` | 平台后台 | super 门禁，跨组织是产品意图 |
| C7 | `src/lib/notifications/service.ts:207-246` | 通知已读 | 组织行先校验成员关系才允许标记 |

## D. 本 PR（B6-3 batch 1）实际改动的文件

- 新增 `src/lib/organizations/active-organization-server.ts`（active org 服务端解析）。
- 新增 `src/app/api/organizations/active/usage/route.ts`（A1-A3）。
- 修改 `src/lib/notifications/service.ts` + `src/app/api/notifications/route.ts`（A4-A5）。
- 修改 `src/lib/organizations/scoped-audit.ts`：审计 action 白名单加
  `organization.usage.read`（沿用既有 audit 写的 fail-closed 语义）。
- 新增 `tests/organization-active-scope.test.ts`：两组织/两用户隔离 + 负例。
- 本文件。

## E. 明确未做（Not claimed）

- B1-B16 全部未实现：缺 schema 字段，本 PR 不改 `prisma/schema.prisma`。
- 未做组织维度的历史数据回填。
- 未新增按组织过滤的 UI（用量视图只提供服务端读取；后台 UI 属于后续任务）。
- 未修改任何平台超管跨组织入口的行为。
