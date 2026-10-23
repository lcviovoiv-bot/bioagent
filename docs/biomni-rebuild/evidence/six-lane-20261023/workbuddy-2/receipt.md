# WorkBuddy-2 申领回执 — WB-ADMIN-02

- owner：WorkBuddy-2
- 任务ID：WB-ADMIN-02（canonical T30 / T33 / T34 / T38，包 W12）
- 实际绝对工作树：`D:/Bioserver/agent-worktrees/workbuddy-2`
- branch：`workbuddy/bioagent-admin-data-20261023`
- base SHA：`b69a4dd559109f7a1a5df003be5e6f631fbed7f1`
- head SHA：本回执所在提交（`git rev-parse HEAD`；PR 描述里写出字面 SHA）
- PR base branch：`codex/bioagent-dialogue-foundation-20261023`
- 主控登记来源：`docs/biomni-rebuild/plan-20261022/15_主控审查与派工.json` → dispatches[WB-ADMIN-02]

## 精确文件清单（全部在 15 号登记的独占范围内）

修改：

1. `src/lib/ops/biomni/console-types.ts`（+14）
2. `src/lib/ops/biomni/catalog.ts`（+48 / -29）
3. `src/lib/ops/biomni/console-data.ts`（+102 / -34）
4. `src/app/api/ops/biomni/console/route.ts`（+17 / -2）

新增：

5. `tests/biomni-admin-data-integrity.test.ts`
6. `docs/biomni-rebuild/evidence/six-lane-20261023/workbuddy-2/matrix.json`（由 catalog 生成的证据）
7. `docs/biomni-rebuild/evidence/six-lane-20261023/workbuddy-2/matrix.md`（同一份矩阵的可读版）
8. `docs/biomni-rebuild/evidence/six-lane-20261023/workbuddy-2/receipt.md`（本文件）
9. `docs/biomni-rebuild/evidence/six-lane-20261023/workbuddy-2/verification.md`

未触碰：admin UI（`src/components/admin/**`）、console 导航（`admin-navigation.ts`）、`src/lib/auth.ts`、`prisma/schema.prisma`、其他 `src/app/api/ops/**` 路由、`package.json`/lockfile、CI workflow、计划台账。

## 开工前只读核查结论

- `b69a4dd` 上 `tests/bioagent-admin-console.test.ts` 6/6 通过、`tests/bioagent-admin-navigation.test.ts` 通过；本轮在其上增量，不回退他人修改。
- 起点分支里的 `console-data.ts` 已有真实 Prisma 查询（非静态数据），因此本包不做重写，只做「口径收口 + 安全投影 + 负例」。
- 依赖：`node_modules` 通过目录联接复用同机已有安装（未联网、未安装、未改 lockfile）。

## 交付要点

1. **28 入口交付矩阵**：`catalog.ts` 增加 `permission` / `readWrite` / `writeRoute` / `missingModel` 四个强类型字段；`matrix.json` 由 catalog 生成，测试逐字段比对，防止矩阵与代码漂移。
2. **修正自相矛盾条目**：`notifications` 从 `partial` 改 `blocked`（平台无用户通知模型，OpsAudit 不能代替送达）；`invitations` 撤掉它实际不存在的 console 读路由；`users` 补上它真实使用的 console 路由。
3. **指标口径与聚合范围**：分面计量从「全表」改为「与列表同范围」（保留搜索、排除状态筛选）；`credits`/`billing-usage`/`organization-plans` 里被查出却丢掉的金额合计现在按整数分暴露；空账本返回 0 而不是 null；`dailyLimitFen=null` 显式标为「未设上限（≠无限钱包）」，与 0 分开。
4. **分页稳定性**：分组行改为按键升序，避免 `groupBy` 顺序不稳定导致翻页重复/漏行。
5. **详情定位字段**：`billing-usage` 补账单 `id`、`credits` 补流水 `id`、`tool-calls` 补已取出却被丢弃的 `endedAt`。
6. **入口级拒绝语义**：`q`/`status` 超长或含控制字符直接 400 `invalid_console_query`，不再静默截断后按截断串计数。

## 需要主控裁定（不自行扩目录）

- `notifications` 若要真正可用，需要 `NotificationTemplate` + `Delivery` 模型与投递审计；`llm-metrics` 需要 `LlmCallEvent`；`compactions`/`coupons`/`invitations`/`shared-drives` 同理。这些都属于 schema 与迁移，归主控，本包只登记缺失模型名。
- `organization-plans` 缺 `OrganizationPlan`（订阅/试用档位与生效来源），当前只能读 `OrganizationEntitlement`；矩阵已标注，未用 entitlement 冒充订阅档位。
