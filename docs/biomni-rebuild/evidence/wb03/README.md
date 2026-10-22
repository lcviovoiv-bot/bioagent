# WB-03a 证据：额度预留与真实账本一致性

本目录记录 WB-03a（真实组织预留/关闭与原 Job/TaskBill 贯通）实现证据，不修改主控 plan 元数据。

## 交付内容

- `src/lib/organizations/usage.ts` — 补并发 version CAS 冲突重试（`organization_policy_changed_retry` 纳入 `retryTransaction`）。
- 新增 `tests/organization-billing-integration.test.ts` — 真实临时 DB + 实际迁移的 7 个集成用例。
- `entitlements.ts` / `entitlement-idempotency.ts` 本轮无缺口，未改动。

## 变更点（usage.ts）

`retryTransaction` 的 retry 条件从「仅 Prisma P2002/P2034/P2028」扩展为「同时重试 `organization_policy_changed_retry`」：

- 并发 reserve 时，`organizationEntitlement` 的 version CAS（乐观锁）被打败 → 抛 `organization_policy_changed_retry`；
- 此前该错误不重试，直接抛给调用方，导致「两个并发 reserve 一个成功一个永久失败」；
- 现在重试整个事务（重新读 policy 新 version、重新检查限制），并发请求都能成功且不超 daily/concurrency/CPU/memory。

其余不变量保持：一次批准/Job 只预留一次（jobId 幂等）、跨期关闭释放原窗口、null dailyLimit 不等于未知余额、quota 不碰钱包（不是第二钱包）。

## 测试命令与结果

```
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/organization-billing-integration.test.ts
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/organization-usage.test.ts
```

- organization-billing-integration：**7/7** 通过
- organization-usage（原回归）：**6/6** 通过

覆盖：重复 reserve 幂等、改变 estimate/user/org 拒绝、并发 version CAS 重试（3 个并发都成功）、跨日 DST 关闭释放原窗口、两个组织隔离（daily+concurrency 不泄漏）、重复 close 幂等 + 已结算不得复活、TaskBill 与 reservation 逐行对齐（freeze/settle mirror reserve/close）、usagePeriod DST 正确。

## 类型检查

```
node node_modules/typescript/bin/tsc --noEmit -p <临时tsconfig含 usage.ts + 集成测试>
```

exit 0。临时 tsconfig 已删除，不提交。

## 边界（未做，属后续）

- 未改 `billing/wallet.ts`、`runtime/billing/store`、审批 API、schema/迁移、共享 CI（主控独占）。
- coupon/Go 权威缺实际 schema 或隔离服务：本轮未接，登记为剩余子项；WB-03 真实 Go 资金测试仍需隔离真实服务（mock 登录不算钱包验证）。
