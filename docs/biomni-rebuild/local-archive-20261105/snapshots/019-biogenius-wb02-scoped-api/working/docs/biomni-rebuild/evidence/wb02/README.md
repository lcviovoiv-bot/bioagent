# WB-02a 证据：组织级真实读取与鉴权

本目录记录 WB-02a（组织自助 summary/members 读取接口）的实现证据，不修改主控 plan 元数据。

## 交付内容

- `src/lib/organizations/scoped-access.ts` — 服务端 DB 成员关系 → RBAC 角色接线（owner→org-admin、member→member，非法 role fail-closed）。
- `src/app/api/organizations/[organizationId]/summary/route.ts` — 组织摘要（member 可读，白名单字段）。
- `src/app/api/organizations/[organizationId]/members/route.ts` — 成员列表（仅 owner 可读，分页 + 白名单字段）。
- `tests/organization-scoped-api.test.ts` — 真实临时 DB + 真实会话的 10 个正反例。

## 角色映射（服务端唯一来源，不信任请求输入）下一步已放行：

- **WB-02b：优先接真实审计 logger**，写入两个组织接口的成功、拒绝与故障事件。
- **WB-03a：权限前置已解除**，可从同一基线另建分支推进真实额度与原账本一致性；两包分开提交 PR。

准确文件归属、接口约定、幂等规则和测试要求见\[下一包启动令\](D:/Bioserver/biogenius-org-audit-foundation/docs/biomni-rebuild/plan-20261022/24_WB02b与WB03启动令.md)。

本地定向回归 **51 项通过**、迁移 **10 项通过**，完整 TypeScript 检查通过。下一步已放行：

- **WB-02b：优先接真实审计 logger**，写入两个组织接口的成功、拒绝与故障事件。
- **WB-03a：权限前置已解除**，可从同一基线另建分支推进真实额度与原账本一致性；两包分开提交 PR。

准确文件归属、接口约定、幂等规则和测试要求见\[下一包启动令\](D:/Bioserver/biogenius-org-audit-foundation/docs/biomni-rebuild/plan-20261022/24_WB02b与WB03启动令.md)。

本地定向回归 **51 项通过**、迁移 **10 项通过**，完整 TypeScript 检查通过。

| DB role          | RBAC role   | 说明                                         |
| ---------------- | ----------- | ------------------------------------------ |
| `owner`          | `org-admin` | 可读成员列表                                     |
| `member`         | `member`    | 可读摘要，读成员列表 403                             |
| 其他（如 `hacker`）   | 拒绝          | fail-closed，`invalid_membership_role`      |
| `platform-admin` | —           | 只来自 `requireSuperAdmin` super 会话，绝不从组织成员推导 |

## 鉴权来源

- 当前登录用户：`requireUserId(req)`（`zs_session` cookie / bearer token，服务端签名验证）。
- 成员关系：`usage.requireOrganizationMember`（查 active 组织 + active 成员，非成员/非 active 抛 `organization_access_denied`）。
- 请求 body/query 里的 `role`/`org` 一律不作为授权事实。

## 白名单字段

- summary：`organization.{id,name,slug}` + `membership.{role}`（RBAC 角色）。不返回 ownerUserId / 全局用户 / 财务 / 任务 / 令牌 / 跨组织统计。
- members：每条 `{userId, role, status}`。不返回电话、邮箱、session、凭据。查询/count/分页均带同一 `organizationId` 约束。

## 测试命令与结果

```
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/organization-scoped-api.test.ts
```

结果：`# tests 10 / # pass 10 / # fail 0`（exit 0）。

覆盖：

1. 匿名 summary/members → 401
2. owner/member 读本组织 summary → 200，仅白名单字段
3. 跨 org ID 猜测 → 403，不泄露是否存在（不存在 org 同 403）
4. member 读成员列表 → 403
5. owner 读成员列表 → 200，分页 + count 只含本 org
6. 撤权成员（status=revoked）+ 有效会话 → 403
7. inactive 组织 → 403
8. 非法 membership.role → 403
9. 客户端传 role/org 不能提权 → 403
10. 五个全局 super 接口对普通用户仍 403（回归）

## 类型检查

```
node node_modules/typescript/bin/tsc --noEmit -p <临时tsconfig仅含本包4文件>
```

exit 0（无类型错误）。临时 tsconfig 已删除，不提交。

## 边界（本包未做，属 WB-02b/后续）

- 不修改 `prisma/schema.prisma`、增量迁移、`auth.ts` 全局权限、五个 ops route、运行审批 API、runtime store/billing/adapter、共享 workflow。
- 不写入 `OpsAudit`（`OpsAudit.adminUserId` 有 AdminUser 外键，普通组织用户不能伪造为平台 AdminUser；审计持久模型与增量迁移由主控负责，属 WB-02b）。
- 不做邀请/角色变更/额度/优惠券兑换/全局配置发布。
