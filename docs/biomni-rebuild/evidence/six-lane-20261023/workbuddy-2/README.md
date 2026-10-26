# WB-ADMIN-02 证据：管理后台真实查询、范围与指标口径收口

本目录记录 WB-ADMIN-02（BioAgent 管理后台真实查询与口径收口）的实现证据。分支 `workbuddy/bioagent-admin-data-20261023`，base `b69a4dd559109f7a1a5df003be5e6f631fbed7f1`。

## 交付内容

- `src/lib/ops/biomni/console-data.ts` — 修复 `organization-plans` 搜索口径（组织名+ID）、null 日额度语义说明。
- `tests/bioagent-admin-console.test.ts` — 新增 organization-plans 名称搜索/null 语义、搜索字段与显示列对齐用例。
- `tests/biomni-admin-data-integrity.test.ts` — 新增：畸形分页入口拒绝、权限拒绝/撤权即时生效、白名单元数据投影。
- 未改动 `catalog.ts`、`console-types.ts`、`route.ts`（分页边界校验已存在，见下）、schema/auth/CI/其他 ops 路由。

## 缺陷与修复

### 1. organization-plans 搜索口径缺陷（已修复）

- **修复前**：`where = query.q ? { organizationId: { contains: query.q } } : {}`。界面展示的是 join 后的组织**名称**（`organization` 列），用户按组织名称搜索无法命中。
- **修复后**：先按 `q` 查询 `db.organization`（`OR: [{ id: contains }, { name: contains }]`）得到 organizationId 列表，再用 `organizationId: { in: [...] }` 过滤 entitlements；`q` 为空时不过滤。组织名称与原始 ID 均可命中。

### 2. null 日额度语义（已修复）

- **修复前**：`dailyLimitFen = null` 直接透传到 rows，无任何说明，客户端可能渲染为 0（误导为"额度已用尽"）。
- **修复后**：rows 仍保留 `null`（不转成 0），并在 `organization-plans` 的 `notice` 中说明："日额度（元）为 null 表示该组织未设日额度上限（不等同于额度为 0 或已用尽）。"

### 3. 各 section 搜索字段与显示字段一致性盘点（无新增缺陷）

- `users`（搜 id/nickname/orgName ↔ 显示 id/nickname/organization）：一致。
- `tool-calls`（搜 toolName/runId ↔ 显示含 toolName/runId）：一致。
- `queue`（搜 id/pipelineId ↔ 显示 id/pipeline）：一致。
- `enterprise-orgs`（搜 id/name/slug ↔ 显示含 name/slug）：一致。
- `credits`（搜 userId/kind ↔ 显示含 userId/kind）：一致。
- `billing-usage`（搜 jobId ↔ 显示 jobId）：一致。
- `reports`（搜 id/runId/mediaType ↔ 显示含这些）：一致。
- `skills`/`capabilities`/`integrations`：`matches()` 全字段匹配覆盖全部文本显示字段（name/category；name/module/kind；module），`enabled`/`parameters`/计数列走 status 筛选或派生，非文本搜索字段，口径一致。
- `changelogs`/`model-routing`：搜索覆盖 `namespace`/`key`，但 `key` 属敏感配置键，列表**故意**不展示（源码注释 "keys and configuration values omitted"）。这是有意的安全设计（管理员可凭已知 key 检索其变更历史，但 key 不回显），不作为缺陷修复。

### 4. 分页 total 语义（确认正确，未改）

skills/capabilities/integrations 用内存 `page()`（alreadyPaged=false），`total = filtered.length`（过滤后全量），rows 用 `slice(skip, skip+take)`；DB 各 section 用 `alreadyPaged=true` 且 `total = count(where)`。均未把 total 误写成 take 后的长度。

### 5. dashboard 时间边界（确认正确，未改）

`today.setUTCHours(0,0,0,0)` 后 `new Date(today.getTime() - (days-i-1)*86400000)` 为 UTC 正确逻辑；测试已验证 `series.at(-1).label === today.toISOString().slice(0,10)`。

### 6. 白名单元数据投影（确认无遗漏）

各 section 的 `select` 只选白名单字段：省略 phone/department/passwordHash（users）、lease token/logTail（queue）、argsDigest/resultJson（tool-calls）、note（credits）、beforeJson/afterJson/reason/key/requestId（changelogs/model-routing）、uri/name/metadataJson（reports）。无任何 section 读取 prompt、消息/对话正文、模型参数正文或内部存储 URI。新增通用断言：每个 section 的 row 键必须 ⊆ 其 columns 声明的键。

### 7. 分页参数入口校验（已存在，未改）

`route.ts` 的 `boundedInteger` 已实现 take∈[1,100]、skip∈[0,100000]、days∈[1,31]；非纯数字（含负数、小数）一律拒绝。本轮仅补测试覆盖（负数 take/skip、超大 take/skip、小数、非数字、days 越界）。

## 测试命令与结果

```
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/bioagent-admin-console.test.ts
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/biomni-admin-data-integrity.test.ts
node node_modules/typescript/bin/tsc --noEmit --incremental false
```

- `bioagent-admin-console`：**8/8** 通过，退出码 0。
- `biomni-admin-data-integrity`：**3/3** 通过，退出码 0。
- `tsc --noEmit --incremental false`：退出码 0。

覆盖要点：organization-plans 按名称命中（修复前失败、修复后通过）、null dailyLimitFen 保留 null 且 notice 说明、搜索字段↔显示列对齐、畸形分页 400、匿名 401/用户与 admin 403/撤权后下一次请求 403、row 键 ⊆ 白名单列、各敏感 marker 不泄露。

## 类型检查

```
node node_modules/typescript/bin/tsc --noEmit --incremental false
```

exit 0。

## 未验证项 / 边界

- 未验证真实 Go 钱包、Linux OS 隔离、参考库实际挂载、科研数值正确性。
- 未修改 admin UI/console 导航/auth/schema/CI/package.json/其他 ops 路由，未做任何写操作或新增路由。
- 未推送、未建 PR、未合并（按启动令，仅本地提交，由主理人统一推送）。
- `changelogs`/`model-routing` 的"按 key 搜索但 key 不回显"为既有安全设计，保留并记录，不视为缺陷。

---

## 合并说明：更完整的一包重放到本目录首个提交之上

上面各节记录的是本目录首个提交 `595e0b8`（organization-plans 按组织名搜索 + null 额度说明）。之后同角色实例交来更完整的一包，已重放到 `595e0b8` 之上合成为一个提交，本目录因此同时保存两轮证据。合并保留首个提交的全部实现与两条 console 测试，未回退其改动，也未强推改写远端历史。

合并后的实际范围（据此修正上文「未改动 catalog.ts/console-types.ts/route.ts」与「未推送」两处过时描述）：

- `catalog.ts`：28 入口补 `permission` / `readWrite` / `writeRoute` / `missingModel`；修正 `notifications`（partial→blocked）、`invitations`（撤掉实际不存在的读路由）、`users`（补上真实使用的 console 路由）。
- `console-types.ts`：新增 `ConsoleWindow`，每个入口声明计数窗口与口径定义。
- `console-data.ts`：在保留本目录首个提交的 organization-plans 名称搜索与 null notice 前提下，追加分面范围与列表同源、整数分金额合计、空账本记 0、`dailyLimitScope` 列、分组行稳定排序、`tool-calls` 的 `endedAt` 与空工具名回落，并删除不可达的 notifications 分支。
- `route.ts`：`q`/`status` 超长或含控制字符返回 400 `invalid_console_query`，不再静默截断。
- `matrix.json` / `matrix.md`：由 catalog 生成的 28 入口交付矩阵，测试逐字段比对。
- 分支已推送到 origin（`595e0b8` 早于本次已在远端，本次是其后的追加），PR 待建。

合并后实测（本机隔离临时 SQLite）：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `tsc -p <4 个源文件的收窄配置>` | 0 | 无类型错误 |
| `tests/bioagent-admin-console.test.ts` | 0 | 8/8 通过（含首个提交的 2 条） |
| `tests/biomni-admin-data-integrity.test.ts` | 0 | 13/13 通过 |
