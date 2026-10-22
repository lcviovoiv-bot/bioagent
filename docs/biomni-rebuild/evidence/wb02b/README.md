# WB-02b 证据：组织审计真实 logger 接线

本目录记录 WB-02b（两个组织自助接口的真实审计写入）实现证据，不修改主控 plan 元数据。

## 交付内容

- `src/lib/organizations/scoped-audit.ts` — 审计写入接线（action 白名单、outcome 枚举、detail 白名单、规范 payloadHash、create-only + 幂等）。
- `src/app/api/organizations/[organizationId]/summary/route.ts` — 成功/拒绝/故障均写审计。
- `src/app/api/organizations/[organizationId]/members/route.ts` — 同上，success 带 take/skip/count。
- `tests/organization-audit-logger.test.ts` — 14 个审计 logger 测试。
- `tests/organization-scoped-api.test.ts` — 补应用审计迁移（`apply-biomni-schema.py --apply`），其余 11 用例保持。

## 固定语义（与启动令一致）

- **action 白名单**：`organization.summary.read`、`organization.members.read`。
- **outcome 枚举**：`success` / `denied` / `error`。
- **identity**：来自 `requireLinkedUser`；成功角色取本次 DB 成员关系（`owner→org-admin`、`member→member`），拒绝事件 role=成员角色（身份可信但权限不足）或 `unverified`（身份不可信）。
- **requestId / eventKey**：`randomUUID()` 服务端生成，客户端不能指定既有 eventKey。
- **detail 白名单**：`take/skip/count/errorCode`（受控 errorCode 白名单）；未知 key、raw body/header/cookie/连接串/任意 Error.message/stack 一律丢弃。
- **payloadHash**：规范 JSON（固定数组顺序：organizationId/eventKey/actorKind/actorId/actorRole/action/resourceType/resourceId/outcome/requestId + 规范化 detail 对象）的 SHA256。
- **create-only + 幂等**：只 create，不 upsert/REPLACE/skipDuplicates；create 失败（触发器 abort 非 P2002）后按 `(organizationId,eventKey)` 回查，逐项 payload + hash 一致才幂等，不同即冲突（原行不变），回查不到即 storage failure。
- **成功响应前先持久 success 事件**，审计不可用返回 503（不返回已审计的 200）；拒绝写 denied（审计失败不升级权限，仍 403）；匿名 401 不写事件。

## 测试命令与结果

```
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/organization-audit-logger.test.ts
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/organization-scoped-api.test.ts
```

- organization-audit-logger：**14/14** 通过
- organization-scoped-api：**11/11** 通过

覆盖：写入 created=true、同 key 同 payload 幂等一行、同 key 不同 payload 冲突且原 hash 不变、并发重试一行、detail 白名单丢弃未知 key/非法 errorCode、payloadHash 固定且随字段变化、迁移缺失拒绝（db push only）、UPDATE/DELETE/REPLACE 触发器拒绝、summary/members 成功/拒绝对应真实 audit 行（actor 角色来自 DB）、匿名不写事件、detail 不含敏感内容。

## 类型检查

```
node node_modules/typescript/bin/tsc --noEmit -p <临时tsconfig含本包5文件>
```

exit 0。临时 tsconfig 已删除，不提交。

## 边界（未做，属后续）

- 未改 `audit-schema.ts` / Prisma schema / SQL / 迁移脚本 / workflow / 运行审批 / 账务核心（主控独占）。
- 组织审计持久模型 + 增量迁移由主控提供（本包只接线写入）。
- WB-03a 额度/账本在另一分支独立提交。
