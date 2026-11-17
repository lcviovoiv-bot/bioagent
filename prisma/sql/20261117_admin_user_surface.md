# 20261117 — 治理面与自助面持久化

## 背景

parity 账本（`E:/biomni/reverse-engineering/parity/MANIFEST-20261117.json`）里
`api.private` 有 37 条端点此前判为 `missing`，理由一致写成：

> 我方无 admin 面路由：src/app/api 下 120 个 route.ts 无 admin 段；运营能力集中在
> `/api/ops/**`，资源与上游 admin 子面不对应。

本次把这 37 条落地：**23 条 `/v2/admin/*`** + **14 条 `/v2/users/*`**。
判定从 `missing` 升到 `partial`（不是 `full`），因为形态差异仍在（见 §4）。

## 1. 数据模型（13 张新表 + User.email）

| 表 | 承载的上游资源 |
|---|---|
| `ChangelogEntry` / `ChangelogImport` | `/admin/changelogs`、`/admin/changelog-imports` |
| `SkillPublicationRequest` | `/admin/skills/publication-requests`、`/admin/skills/user-created` |
| `UserPreference` | `/users/me/preferences`、`/users/me/default-org` |
| `UserPersonalization` | `/users/me/personalization` |
| `UserOnboarding` | `/users/me/onboarding`、`/onboarding-info` |
| `UserEmailChange` | `/users/me/email/change-request`、`/change-confirm` |
| `UserExternalApiKey` | `/users/me/external-api-keys` |
| `UserTosAcceptance` | `/users/me/tos` |
| `UserMemoryNote` | `/users/me/memory` |
| `OrganizationInvitation` | `/users/invitations`（定向邀请） |
| `InvitationCode` / `InvitationCodeRedemption` | `/users/invitation-codes/consume` |

`User` 增列 `email String @default("")` + `@@index([email])`。注册仍是手机号+短信，
邮箱是可选绑定——`/users/me/email/*` 三个端点靠它判断"是否已绑定"。

**为什么不加不可变触发器**：这张清单里没有任何签名收据或账本，全是可编辑的业务文档。
幂等由应用层事务 + CAS 保证（邀请码 `usedCount` 条件自增、TOS `(userId,version)` 唯一、
邀请 token 唯一），而不是 DDL 级不可变。

## 2. 应用方式

```bash
# 开发/测试库（等价于 prisma/schema.prisma 的当前形状）
npx prisma db push

# 手工 DDL（与 db push 生成的列集合逐表比对一致，已用 pragma_table_info 校验）
sqlite3 prisma/dev.db < prisma/sql/20261117_admin_user_surface.sql
```

回滚：13 张表全部是新增对象，`DROP TABLE` 即可，不触碰既有数据；`User.email` 是
带默认值的增列，回滚需 `ALTER TABLE User DROP COLUMN email`（SQLite ≥ 3.35）。

## 3. 鉴权口径

| 面 | 只读 | 写入 |
|---|---|---|
| `/api/admin/*` | `requireSuperAdmin`（browser super cookie / ops CLI / super ops session） | `requireSuperAdminCredential` + 事务内 `reauthorizeSuperAdmin` + `OpsAudit` 同事务 |
| `/api/users/*` | `requireUserId`（`zs_session` / `x-auth-token`） | 同上，业务事务内完成 |

只读审计失败**不阻断读**（治理面读不应因审计盘写失败整体 5xx）；写入审计与业务同事务，
审计失败即整体回滚。

## 4. 诚实边界（为什么是 partial 不是 full）

| 端点 | 差异 |
|---|---|
| `/admin/capabilities` | 84 条是**上游契约 id 集**，不是我们的能力验收数；每条给 `matchedSkillId` / `matchKind`，未匹配不编造名字 |
| `/admin/notifications` | 只有 `in_app` 通道；不产出邮件/短信送达率 |
| `/admin/skills/sync-metadata` | 只同步**本地索引摘要**（`scope: "local-index"`），不连上游技能仓 |
| `/admin/skills/system/import-folder` | 必须配置 `BIOGENIUS_SKILL_IMPORT_ROOTS`，未配置即 409；只登记来源与文件清单，不搬文件 |
| `/admin/changelog-imports` | `sourceKind: "url"` 明确 409（SSRF），只接受已解析条目 |
| `/users/me/email/change-request` | 无邮件通道时生产环境 501，非生产把 token 交回调用方 |
| `/users/me/onboarding/suggest-tasks` | 取自本地 `PIPELINES`，不做个性化排序（没有历史执行证据） |
| `/users/invitations` | `received` 依赖账号已绑邮箱；无通道时如实标 `delivered: false` |

三档计数（`src/lib/admin/surface/catalog.ts` 可复算，测试已锁定）：

| 面 | 完整实现 | 只读面 | 形态差异 | 合计 |
|---|---:|---:|---:|---:|
| admin | 11 | 8 | 4 | 23 |
| users | 11 | 0 | 3 | 14 |

## 5. 验证

```bash
NODE_ENV=test BIOGENIUS_TEST_MODE=1 npx tsx --import ./scripts/test-env.ts \
  --test --test-concurrency=1 tests/admin-user-surface.test.ts
```

21 条用例，覆盖：未授权 401 / 普通用户 403、配置默认值与 `unknownFields`、
能力对账（契约 84 ≠ 已实现 84）、能力默认开关干跑与幂等、更新日志草稿/发布/列表不带正文、
导入 url 拒绝、同步摘要幂等、导入根目录拒绝与穿越拒绝、通知不编造邮件送达、
偏好校验与版本递增、默认组织成员校验、个性化合并与超长拒绝、引导游标幂等与 restart、
邮箱改绑 pending 唯一/确认/重放、TOS 幂等、API key 明文只回一次与吊销失效、
记忆归属隔离、邀请码幂等与不超发、定向邀请权限与重复。
