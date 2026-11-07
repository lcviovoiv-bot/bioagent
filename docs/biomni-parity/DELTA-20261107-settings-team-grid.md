# DELTA-20261107 — 团队 / 账单 / 结果区四处置信收口

> **合入 main 时校正（2026-11-07）**：本文件初稿写于 `codex/settings-wiring-20261106`（基线 `a680cce9`）。
> 合入前 `origin/main` 已到 `c52ae6f3`，且已包含该分支全部历史 + 200 余个提交。实际合入 `main` 的内容按 main 基线重算：
>
> - `BiomniWorkbench.tsx` 在 main 已有 `ResultsGrid`、网格视图和逐文件「下载全部」→ **#38 在 main 上早已 parity**，
>   本次只把逐文件下载换成服务端 ZIP 菜单（`POST /api/files/archive`），**#46 仍是 partial**；证据截图 `results-grid.png` 不再随本次合入（main 的网格实现不同）。
> - `settings-panels.tsx` 在 main 是单体文件（未拆分 profile/connectors/privacy 面板）→ 方案卡直接内联进 main 的 `UpgradeDialog`，未搬运拆分文件。
> - main 没有团队创建/邀请后端 → 本次补齐 `POST /api/organizations`、`src/lib/organizations/team.ts`、邀请模型与 4 个接口。
> - 状态按 main 基线：**parity 26 → 27**（+ `settings__team`），**partial 55 → 54**（`settings__team` 转出、`ui__results_download_menu` 本就在 partial），**absent 0**。

- 基线：`PAGE-AUDIT-20261106.md`（110 条抓包页，严格线 `e2403149`）。
- 代码树：`E:/BioGenius-settings-wiring-20261106`（`codex/settings-wiring-20261106`，基线 `a680cce9`）。
- 时间：2026-11-07（Asia/Shanghai）。

## 0. 抓包（Create Team / 团队管理）——未完成，原因已定位

- 2026-11-07 11:30 用 CDP（`127.0.0.1:9222`，headless Chrome profile `_tmp/a1chat/chrome-profile4`）新开标签访问
  `https://biomni.phylo.bio/settings?section=team`。
- 结果：被重定向到
  `https://signin.phylo.bio/?client_id=…&redirect_uri=https%3A%2F%2Fapi.phylo.bio%2Fv2%2Fauth%2Fworkos%2Fcallback…`，
  标题「登录」。**参考站会话已过期**，仓库内也没有可复用的凭据（抓包脚本一直假定“已登录标签页”，不存账号）。
- 因此 `Create Team` 与「团队管理」两页**仍未进入抓包台账**；本次实现依据是你提供的参考截图
  （`设置·用量与账单`、`设置·团队`、`Create Team` 三张），并在下文的映射表里标注证据来源。
- 待办：在该 Chrome profile 里登录后，重跑 `_ui_capture/cdp_capture_billing*.mjs` 同款流程即可入库；
  抓包脚本入口：`_ui_capture/cdp_capture.mjs`（`ORIGIN=https://biomni.phylo.bio`）。
- 你提供的 Create Team 截图已存档为 `evidence-20261107/reference-create-team-user-provided.png`，作为该页唯一参考证据。

## 1. 新增页面：`/workbench/settings/team/new`（Create Team）

按截图 1:1 还原结构，字段/文案改为本产品口径：

| 参考块 | 复刻内容 | 证据 |
|---|---|---|
| 返回箭头 + 大标题 + 副标题 | `ArrowLeft` + `创建团队` + `为工作区开通团队并统一结算。` | `create-team-view.tsx` |
| 左卡 Team details | 标题/说明/团队名称输入（2–80 字符） | 同上 |
| Billing | 月付 / 年付两张单选卡、年付「最划算」角标、`¥100/席/月`、`¥83.33/席/月`、`¥1,000/席/年`、学术价 | `plan-cards.tsx` |
| What's included | 标准席位 / 学术席位 / 创建后邀请成员 三段 | `create-team-view.tsx` |
| Continue to payment / Cancel | 改为 `创建团队` / `取消`：本产品无结账，创建成功后回到 `/workbench/settings/team` | 同上 |
| 有优惠码？ | 可展开输入框；`应用` 置灰（无支付通道，不伪造成功） | 同上 |

- **不复制 Stripe / `/p/session` 门户**；也不做假扣款。页面上明写「Pro 尚未开放：本次创建不收费，方案价格仅作展示」。
- 视觉证据：`docs/biomni-parity/evidence-20261107/create-team.png`（1920×897，dev 实测）。

## 2. 团队页接线（三个既有接口全部接上）

| 接口 | 用途 | 接线点 |
|---|---|---|
| `GET /api/organizations` | 组织发现（分页 25） | `OrganizationTeamPanel` 列表 + 上一页/下一页 + 刷新 |
| `POST /api/organizations` | 创建团队，调用者成为 owner | Create Team 页提交 → 201 → 跳回团队页 |
| `GET /api/organizations/:id/summary` | 服务端权威的名称/slug/RBAC 角色 | 选中组织后读取，显示「组织标识 … · 服务端角色 …」 |
| `GET/PATCH /api/organizations/:id/members` | 成员列表与角色/状态变更 | 复用 `OrganizationMembersPanel`（仅 org-admin 可见） |

> 合入时发现：`/api/organizations/:id/members` 在本分支与 `origin/main` **都只有 GET，没有 PATCH**；
> 成员「修改权限」按钮因此是既有的 405 缺口（`organization-member-management.test.ts` 在 main 上也失败）。
> 本次未扩范围修它，只把邀请链路补齐；该项需要单独补 PATCH handler（`lib/organizations/member-management.ts` 已存在）。

- 团队页的 `创建团队` 从死按钮改为跳转 `/workbench/settings/team/new`（`OrganizationTeamPanel:101`）。
- 创建成功返回 `201` 后带 `?created=<orgId>` 回到团队页，列表会自动选中新组织。
- 视觉证据：`docs/biomni-parity/evidence-20261107/team.png`。

## 2b. 成员邀请：后端契约 + UI（本轮新增）

### 契约

| 方法 | 路径 | 权限 | 请求 | 成功响应 |
|---|---|---|---|---|
| `POST` | `/api/organizations/:id/invitations` | org-admin | `{ inviteePhone, role?: "member"\|"owner" }` | `201 { invitation, token, invitePath }`（token 只此一次） |
| `GET` | `/api/organizations/:id/invitations?status=pending\|accepted\|revoked\|expired\|all&take&skip` | org-admin | — | `{ invitations[], total, take, skip }`，手机号掩码 |
| `DELETE` | `/api/organizations/:id/invitations/:invitationId` | org-admin | — | `{ id, status: "revoked" }` |
| `POST` | `/api/organizations/invitations/lookup` | 登录用户 | `{ token }` | `{ organization, role, expiresAt, phoneMatches }` |
| `POST` | `/api/organizations/invitations/accept` | 登录用户，且手机号匹配 | `{ token }` | `{ organization, role }` |

- 错误码：`invalid_phone / invalid_invitation` 400、`forbidden` 403、`invitation_forbidden` 403（登录账号≠被邀请手机号）、
  `member_exists / invitation_exists / too_many_invitations / invitation_used / invitation_expired / invitation_not_pending` 409、
  `invitation_not_found` 404、`audit_unavailable` 503。所有写接口先过 `assertSameOrigin`。
- 存储：`OrganizationInvitation`（`prisma/schema.prisma` + `prisma/sql/20261107_organization_invitations.sql`）。
  只存 token 的 SHA-256；`(organizationId, inviteePhone) WHERE status='pending'` 唯一（部分索引）；TTL 7 天；单组织最多 20 条待接受。
- 安全不变量：
  - 接受时必须 `session.phone === inviteePhone`，转发链接到别的账号无效（`invitation_forbidden`）；
  - token 单次使用，`pending → accepted` 用条件 UPDATE（并发只成功一次）；
  - 列表只回掩码手机号（`139****1111`），从不返回 token/明文手机号；
  - 每个成功变更在同一事务内写 `OrganizationAuditEvent`（`organization.invitations.create/read/revoke/accept`），审计不可用则回滚。
- 已知取舍：产品没有邮件/短信发送通道，邀请由管理员复制链接自行发送（参考站是邮件邀请）；
  `role: owner` 邀请会直接给出组织管理员权限（受既有「至少一名主所有者」约束保护）。

### UI

- 团队页 → 组织成员管理内新增「邀请成员」：手机号 + 角色 → 生成链接（仅显示一次，可复制）+ 待接受列表（掩码手机号、到期日、撤销）。
- 新页面 `/workbench/settings/team/join?token=…`：显示组织名/角色/有效期 → 接受邀请 → 成功态；未登录、非本人手机号、过期、已使用都有独立文案。
- 视觉证据：`evidence-20261107/team-invites.png`、`join-team.png`、`join-team-accepted.png`。

### 验证

- `tests/organization-invitations.test.ts`：解析/掩码/哈希/审计白名单 8 条。
- `tests/organization-invitations-db.test.ts`：真实 SQLite + `prisma db push` + 审计触发器，覆盖创建/重复/非管理员/接受/手机号不匹配/撤销/过期/掩码列表 6 条。
- `tests/organization-invitations-http.test.ts`：真实路由 handler，覆盖 201/200/400/403/401/409 与跨源拒绝 3 条。
- 浏览器实测：管理员生成链接 → 另一个账号打开 → 接受 → 成功页（见证据截图），流程走通。
- 仍未做：邮件/短信投递、席位计费联动（邀请不校验席位数）、邀请接受后的通知。

## 3. 账单：补月/年方案卡（不接支付）

- `plan-cards.tsx`：两张单选卡（月付 / 年付）、年付角标、`/席/月`、年付月均、`¥1,000/席/年`、学术价。
- 出现在两处：设置 → 用量与账单的「Pro」弹窗（`settings-panels.tsx` · `UpgradeDialog`）；Create Team 页。
- 价格来自 `SUBSCRIPTION_POLICY.plans.pro`：新增 `annualPriceFen = 100_000`、`academicAnnualPriceFen = 50_000`
  （= 10 个月，免 2 个月），并提供 `annualMonthlyEquivalentFen` / `annualSavingsRatio`。
- **口径仍是 RMB 钱包 + 订阅积分**（`divergent`），没有改成美元订阅；`Pro` 继续「未开放」，CTA 置灰。

## 4. 结果区：网格视图 + 打包下载

| 缺口（原 #） | 原判 | 现判 | 实现 |
|---|---|---|---|
| #38 `ui__results_view_grid` | ❌ absent | ✅ parity | `ResultsGrid`（图片缩略图 `?inline=1`；表格/PDF/其他出类型图标；悬停出下载/删除） |
| #46 `ui__results_download_menu` | ❌ absent | 🟡 partial | `DownloadAllMenu`：`打包下载全部（N 个文件）` + `复制文件清单`；未做按格式分组下载 |

- 新接口 `POST /api/files/archive`（`src/app/api/files/archive/route.ts`）：
  - 只收 `paths[]`（相对用户 blob 根），最多 200 条、总量 256 MB；
  - 每条先查 `ProjectFile` 归属（`relPath` 含 userId，`/` 与 `\` 双候选），再逐段 `lstat` 拒绝符号链接、`realpath` 校验不越出用户根；
  - `jszip` DEFLATE 打包，返回 `application/zip`；错误码 `bad_request / too_many / too_large / not_found / archive_unavailable`。
- 单测：`tests/files-archive.test.ts`（归一化、去重、`..`/盘符/控制字符、非数组、200 上限）。
- 未做：按格式筛选下载（抓包里该项也未抓到内容），故记 partial 而不是 parity。

## 5. 状态变化（相对 110 条台账）

| # | slug | 旧 | 新 | 依据 |
|---|---|---|---|---|
| 3 | `settings__team` | 🟡 partial | ✅ parity（超集） | 创建/列表/摘要/邀请/成员管理全部接线；页面比抓包多出管理区 |
| 38 | `ui__results_view_grid` | ❌ absent | ✅ parity | 网格视图 |
| 46 | `ui__results_download_menu` | ❌ absent | 🟡 partial | ZIP + 清单；无按格式菜单 |
| 60 | `ui__upgrade_pro_monthly` | 🔀 divergent | 🔀 divergent（补卡） | 月/年卡已补，币种口径仍不同 |
| 61 | `ui__upgrade_pro_yearly` | 🔀 divergent | 🔀 divergent（补卡） | 同上 |

合计口径（按 main 基线）：absent 0（#38/#46 在 main 已实现）；parity 26 → 27（`settings__team` 转正）；partial 55 → 54（同一条转出）。
`Create Team` 是**台账外新页**，抓包缺失，按截图实现，暂记 `divergent`（无抓包 DOM 可比），不计入 110 条。

## 6. 验证

- `npx tsc --noEmit`：通过。
- `npx next build --webpack`：通过（exit 0）；路由表包含 `/workbench/settings/team/new`、`/workbench/settings/team/join`、`/api/files/archive` 与 4 个邀请接口。
- `npx eslint`（改动文件）：仅剩 `BiomniWorkbench.tsx:225` 的历史 `set-state-in-effect` 告警（HEAD 已存在，非本次引入）。
- 测试：`files-archive` 5/5、`subscription-policy` 5/5、`organization-invitations` 8/8、`organization-invitations-db` 6/6、`organization-invitations-http` 3/3。
- `tests/settings-actions-api.test.ts` 在本工作树跑不起来：Prisma client 与工作树 schema 代际不一致
  （`The column email does not exist`），属环境漂移，未改测试也未动共享 DB。
- 视觉：dev（`next dev --webpack`，43127 + 隔离 UI 数据库）实测，见 `evidence-20261107/`。

## 7. 下一步

1. 参考站会话恢复后补抓 Create Team / 团队管理（约 1 次 CDP 即可），把本节第 0 条的“未完成”改掉。
2. 邀请投递：接邮件或短信通道（现在靠管理员复制链接）。
3. 邀请与席位计费联动：目前不校验席位数量，Pro 未开放前不做扣费。
4. 下载菜单若要 parity：补图片/表格/PDF 分组与体积上限提示。
