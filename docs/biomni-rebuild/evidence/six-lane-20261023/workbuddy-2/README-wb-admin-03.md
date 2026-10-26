# WB-ADMIN-03 证据：window / 口径 / null 语义真正渲染到 UI 并联调

分支 `workbuddy/bioagent-admin-data-20261023`，在 patch_start `0062c11bca3bbfab508e423855334e13882619c3` 上追加提交（继续 PR #223，未推送、未建新 PR、未合并）。

## 改动文件清单（严格文件锁内）

- `src/lib/ops/biomni/console-types.ts` — `ConsoleWindow` 增加 `timezone: string`（UTC）。
- `src/lib/ops/biomni/console-data.ts` — `NO_WINDOW` / `ALL_TIME_WINDOW` / dashboard 的 `utc-day-range` 窗口补 `timezone: "UTC"`。
- `src/components/admin/admin-console.tsx` — 本轮主改动：真正渲染 window、null 语义、整数分/元、CSV 范围说明、响应形状校验。
- `tests/admin-metric-window.test.tsx` — 新增 11 条：window 渲染、null 语义、整数分/元、CSV 语义、响应形状守卫。
- `docs/biomni-rebuild/evidence/six-lane-20261023/workbuddy-2/README-wb-admin-03.md` — 本文件。

未改动：`catalog.ts`、`route.ts`、`admin-navigation.ts`、`admin-management-forms.tsx`、auth、schema、九类缺模型功能、其他 ops 路由。两个既有 API 测试套件本轮未改（仅复用验证）。

## 1. window 渲染前 / 后

### 修复前

`admin-console.tsx` 从不读取后端已返回的 `data.window`。页面只显示可用性圆点、生成时间、指标卡片、表格与分页，**时间区间 / 时区 / 口径定义完全不可见**；趋势图副标题硬编码「近 {days} 天 · 按 UTC 日期统计」，未从后端窗口读取，卡片与趋势的计数范围没有在同一处明确区分。

### 修复后

- 新增 `WindowPanel` 组件，把 `ConsoleWindow.label / timezone / definition` 渲染为「时间区间 / 时区 / 口径定义」三栏，放在可用性栏下方、指标卡上方。
- `Trend` 副标题改用 `window.kind === "utc-day-range" ? window.label : 回退文案`，并在底部注明「趋势仅统计该窗口内新增任务，上方卡片为全量累计」，明确区分「趋势的近 N 个 UTC 日」与「卡片全量累计」。
- 旧响应缺 `window` 时显示「时间区间：未知 / 时区：未知 / 口径定义：旧响应未返回窗口定义…不默认按日窗口展示」，**不默认为日窗口**。
- 后端 `ConsoleWindow` 补 `timezone` 字段（"UTC"），使「时区」可显式可见而非仅存在于文案。

## 2. 口径与 null 语义接 UI

- 日限额 null：`display(null, "money", "dailyLimitFen")` 由「不设上限」改为「未设日上限」（≠无限钱包、≠0）。
- 钱保持整数分输入、元展示：`amount()` / `formatMetricValue()` 仍以整数分入参，除以 100 后以元展示；后端与 API 不变量不变。
- 空账本 0 与「统计不可用 null」不合并：`formatMetricValue(null) === "—"`，`formatMetricValue(0, "money")` 为元金额「0.00」；指标卡 null 的兜底 hint 明确为「统计不可用（无持久化数据源）」。
- CSV 导出：新增 `buildPageCsv`，在表头前附带「统计口径 / 时区 / 口径定义 / 数据来源 / 更新时间 / 记录总数 / 列值约定」范围说明块；金额列由整数分换算为元以匹配「（元）」列头；null 保持空值与 0 区分；表头前继续中和电子表格公式；未列入 columns 的行字段（如 URI）不会导出。既有的白名单投影保证无内部 URI/机密正文。

## 3. 安全与权限（保留，未回退）

- 平台 super 门禁：`route.ts` 的 `requireSuperAdmin` 不变；撤权后下一次请求即 403（既有两套 API 测试覆盖）。
- 撤权后清空数据：UI `onUnauthorized` 继续 `setData(null)/setSelected(null)/setHasAccess(false)`。
- 搜索/分页/分面相同过滤范围：`console-data.ts` 既有实现不变（分面保留搜索、排除状态筛选）。
- 响应形状校验：新增 `isConsoleData` 运行时守卫，`fetch` 成功后先校验 body 是完整 `ConsoleData`（section/title/availability/columns/rows/metrics 与 `window.kind ∈ {utc-day-range, all-time}`），错误信封或畸形响应一律抛错进入错误态，**不伪装成可用列表**；缺 window 的旧响应容忍并在 UI 显示「未知」。

## 4. 测试命令与退出码 / 测试数

环境：Windows / Node 22，仓库自带 `node_modules`（未安装依赖），隔离临时 SQLite，未连生产库。

| # | 命令 | 退出码 | 测试数 / 结果 |
|---|---|---|---|
| 1 | `node node_modules/typescript/bin/tsc --noEmit --incremental false` | 0 | 全项目类型检查，无错误 |
| 2 | `node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/bioagent-admin-console.test.ts tests/biomni-admin-data-integrity.test.ts` | 0 | 21 tests / 21 pass / 0 fail（8 + 13，两个真实 API 套件） |
| 3 | `node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/admin-metric-window.test.tsx` | 0 | 11 tests / 11 pass / 0 fail |
| 4 | `node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/bioagent-admin-navigation.test.ts` | 0 | 2 tests / 2 pass / 0 fail（回归） |
| 5 | `python scripts/check-admin-console-isolation.py` | 0 | `inherited_database_unchanged: true, test_exit_code: 0` |

新增 `tests/admin-metric-window.test.tsx` 覆盖：window 渲染（时间区间/时区/定义、缺 window 显示未知）、null 语义（未设日上限、0 与 null 不合并）、整数分/元展示、CSV 语义（范围说明、金额分→元、null 不落 0、不泄露未列字段、公式中和）、响应形状守卫（错误信封/畸形 window/畸形列表拒绝、缺 window 容忍）。

## 5. 未验证项（如实保留）

1. **未做真实浏览器验收**：本轮用 `react-dom/server` 的 `renderToStaticMarkup` 对 `WindowPanel` 做静态渲染断言 + 纯函数单测，未在浏览器中真实点击交互验证 window/null/搜索/撤权的视觉呈现。这不代表「真实生产数据已验」。
2. 未连生产库：所有 API 数字来自隔离临时 SQLite 合成记录，只证明查询/投影/渲染逻辑，不证明生产数据一致性。
3. 未跑全量 `tests/*.test.ts`：只跑本包新增与直接回归的相关文件；其余测试归属主控/其他实例。
4. 未验证真实 Go 钱包、Linux OS 隔离、科研数值正确性、上游私有旧版页面复刻。
5. `queue` 的 `status` 仍接受任意字符串（未知状态返回 0 行），沿用既有设计，未加硬编码状态白名单（`Job.status` 为自由字符串列，状态集合由 `src/lib/plan/status.ts` 维护）。

## 6. 结论

IS_PASS: YES。全项目 `tsc` 通过，两个真实 API 套件 21/21 通过，新增 window/null/元/CSV/守卫 11/11 通过，导航回归与哨兵隔离均通过。window 已真正渲染到 `admin-console.tsx`，口径与 null 语义已接 UI，安全门禁与过滤范围未回退。
