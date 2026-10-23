# WB-ADMIN-02 验证证据

环境：Windows / Node 22（仓库自带 `node_modules`，未安装新依赖），隔离临时 SQLite（`mkdtemp` + `prisma db push`），未连生产库、未跑真实调度。

## 命令与退出码

| # | 命令 | 退出码 | 结果 |
|---|---|---|---|
| 1 | `node node_modules/typescript/bin/tsc -p tsconfig.wb2-check.json` | 0 | 仅对 4 个改动源文件及其依赖图做类型检查，无错误（临时 tsconfig 用后删除，见备注） |
| 2 | `node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/bioagent-admin-console.test.ts` | 0 | 8 tests / 8 pass / 0 fail（6 条基线 + 2 条来自 `595e0b8`） |
| 3 | `node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/biomni-admin-data-integrity.test.ts` | 0 | 13 tests / 13 pass / 0 fail，约 71 s |

重放到远端既有提交 `595e0b8` 之后重跑：三条命令同上，退出码均为 0（8/8、13/13、tsc 0）。合并过程中的两次失败都留了记录并已修：分面指标最初忽略筛选（断言 500 vs 全局 800）、共享测试库下固定 `total=2` 会随其他用例漂移（改为与 `TaskBill` 权威聚合比对）。

备注：`tsconfig.wb2-check.json` 只是 `extends ./tsconfig.json` 并把 `include` 收窄到本包 4 个源文件的临时校验配置，未入库。仓库 `tsconfig.json` 本身 `exclude: ["tests"]`，测试文件由 `tsx` 直接执行、不进入项目类型检查，这是基线既有约定，本包未改。

## 负例（每条都对应一个已修的真实缺陷）

| 缺陷 | 负例断言 | 结果 |
|---|---|---|
| 分面计量忽略筛选，列表过滤后指标仍是全表数 | `credits?q=<userA>` 时 `grant 金额` 必须是 500，`metric` JSON 里不得出现全局 800 | 通过 |
| `credits`/`billing-usage` 查出金额合计却从不展示 | 断言 `grant 金额`、`settled 实扣` 存在、`format=money`、值为整数 | 通过 |
| 空账本 `_sum` 为 null，被前端显示成「—（未知）」 | 清空 `TaskBill` 后 `已实际扣款` 必须是 `0` 且不等于 `null` | 通过 |
| `dailyLimitFen=null` 与 `0` 无法区分 | null 行必须是「未设日额度上限（≠无限钱包）」，0 行必须是「已设日额度上限」，且两者不相等 | 通过 |
| `groupBy` 顺序不稳定，翻页会重复/漏行 | `query-analytics` 的 `rows.kind` 必须升序；`credits` 的金额分面标签必须升序 | 通过 |
| `tool-calls` 取了 `endedAt` 又丢掉；`split(".")[0] ?? "tool"` 永不为真 | 断言 `endedAt` 到达客户端、空工具名回落为 `module="tool"` | 通过 |
| 超长 `q`/`status` 被静默 `slice` 截断后仍按截断串计数 | 121 字符 `q`、41 字符 `status`、含 NUL / 内嵌换行 / US 控制符 → 400 `invalid_console_query`；恰好 120 字符与仅尾部换行 → 200 | 通过 |
| 分页越界被强制转换而非拒绝 | `take=0/101/-1/1e3`、`skip=100001/1.5`、`days=0/32` → 400 `invalid_console_paging` | 通过 |
| 行对象可能带出白名单外的字段 | 28 个 section 的每个 row 键必须 ⊆ 该 section 的 `columns[].key`；9 个敏感 marker（租约令牌/日志/错误正文/账本备注/产物名/URI/元数据/参数/结果）在响应中不得出现 | 通过 |
| 撤权后仍有入口可用 | 把 super 降为 admin 后，28 个 section 逐个必须 403；恢复后 dashboard 必须 200 | 通过 |
| 数据字段泄漏 | `tool-calls` 响应不得含 `argsDigest`/`resultJson`/错误正文；`credits` 不得含 ledger note；`reports` 不得含 URI/名称/manifest | 通过（本包新增断言 + 原包既有断言） |
| 统计口径不可追溯 | 28 个 section 都必须返回非空 `window.label`/`window.definition`；`utc-day-range` 必须带 `days` 且与 `series.length` 一致 | 通过 |
| 交付矩阵与代码漂移 | `matrix.json` 必须与 `getBioAgentAdminCatalog()` 深度相等；blocked/planned 必须空 `api` 且有 `missingModel`；read 入口必须含自己的 console 路由 | 通过 |

## 未验证项（如实保留）

1. 未跑全项目 `tsc -p tsconfig.json`：基线上存在与本包无关的预存类型问题（历史 UI 依赖），本包只对改动文件及其依赖图取证。
2. 未跑全量 `tests/*.test.ts`：只跑了本包新增与直接回归的两个文件。其余测试归属主控/其他实例。
3. 未做真实浏览器验收：`window` 字段是新增的只读元数据，`admin-console.tsx` 目前不渲染它（UI 归主控），因此「页面上能看见口径说明」没有浏览器证据，只有 API 级证据。
4. 未用生产或组织真实数据核对：所有数字来自隔离临时库的合成记录，只能证明查询与投影逻辑，不证明生产数据一致性。
5. `queue` 的 `status` 筛选仍接受任意字符串（未知状态返回 0 行）：未加枚举白名单，因为 `Job.status` 是自由字符串列且状态集合由 `src/lib/plan/status.ts` 维护，加硬编码白名单会与真实状态机脱钩。
