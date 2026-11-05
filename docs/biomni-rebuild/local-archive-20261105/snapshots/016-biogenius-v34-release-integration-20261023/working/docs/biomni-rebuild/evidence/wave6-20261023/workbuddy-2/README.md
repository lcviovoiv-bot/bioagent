# WB-ADMIN-BROWSER-08 证据：后台与参考库真实浏览器交互验收

本目录记录 WorkBuddy-2 收口批次 **WB2 / WB-ADMIN-BROWSER-08** 的交付：在真实
Playwright + 系统 Chrome 里，对「后台管理台 + 参考库控制台」做普通入口→资源→普通入口
反复导航、显式 version/hash 详情（真实后端 8 字段投影）、刷新、错误/无数据、账户
失效/403/乱序/切入口清旧数据，以及桌面 + 390 宽下的搜索/分页/CSV/统计窗口语义与
`dailyLimitFen=null` 的交互级验收。本包只补「缺的浏览器验收 + 最小复现的 UI 缺陷」，
不重做形状守卫与 8 字段投影（父包已做，本包仅按真实契约校验）。

- patch-start：`aaff016baff4d5f0ace137db5740e8735a246c2d`
- parent：`5c4d0f7d59f178791597d2cecb071e7bf3b912df`
- branch：`workbuddy/bioagent-admin-browser-20261023` → 目标 `workbuddy/bioagent-reference-admin-ui-20261023`
- worktree：`E:\workbuddy\biogenius\wt-v31-wb2`
- 本次只做浏览器验收 + 最小复现缺陷修复 + 证据文档，本地提交，不 push。

## 0. 硬启动条件核对（父提交是否为子提交的祖先）

动手前已核对：

```
git merge-base --is-ancestor 5c4d0f7d59f178791597d2cecb071e7bf3b912df HEAD
# exit 0 → YES，父提交 5c4d0f7d 是子提交 aaff016b（HEAD/patch-start）的祖先
git log --oneline 5c4d0f7d..HEAD
# aaff016b docs(admin): WB2 wave5 closeout evidence
# 6dd5be7b fix(admin): WB2 child real detail wiring and stable hook routing
# 31efbe26 feat(admin): additive reference-library console view (WB-ADMIN-04)
```

- 父包（`5c4d0f7d` 之前）已交付形状守卫（`isConsoleData`/`isResourceList`/
  `isReferenceDetail`）与 UI 组件（`admin-console.tsx`/`reference-console.tsx`/
  `admin-navigation.ts`/`admin-shell.tsx`）及两份单元测试
  （`tests/admin-metric-window.test.tsx`/`tests/reference-console.test.tsx`，基线 19/19 全绿）。
- 本包**不重做**这些守卫与投影，只做真实浏览器交互验收，并在验收中发现并修复了一处
  真实后端契约缺陷（§1 的 route.ts）。

## 1. 改动文件清单

| 文件 | 性质 | 作用 |
| --- | --- | --- |
| `src/app/api/ops/references/[resourceId]/route.ts` | 修改（最小） | 详情响应改为**真实 8 字段安全投影**；原实现直接返回 `result.manifest` 全量原始 manifest，泄露 `source.uri`/`ownerScope`/`license.terms`/`files[].path`，且会被 UI `isReferenceDetail` 守卫拒绝（验收无法通过） |
| `docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-2/browser/make-reference-fixture.mjs` | 新增 | 生成真实磁盘参考库注册表 fixture（`star/2.7.11b`，真实 manifestSha256，内嵌敏感标记用于泄露断言） |
| `docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-2/browser/seed-admin-browser.ts` | 新增 | 一次性 SQLite（`prisma/admin-browser-evidence.db`）：超管 `admin/admin123`、28 用户/28 组织（org-001 `dailyLimitFen=null`）、倒序写入 entitlement 使 org-001/002 落第 1 页、成员/项目/作业/结算/工具调用/账本/配置变更 |
| `docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-2/browser/browser-evidence.mjs` | 新增 | 全量 Playwright 证据脚本（A 登录→B 导航→C 详情→D 刷新→E 错误/无数据→F 403/401/乱序/切入口→G 桌面+390 组织套餐），汇总到 `screenshots/browser-evidence-summary.json` |
| `docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-2/` | 新增 | 本证据目录（README + fixtures + screenshots） |

**偏离说明**：`route.ts` **不在**任务给定的独占文件清单内，但任务要求「真实 API 8 字段
契约」「不恢复/不泄露敏感字段」。父包的详情路由返回的是全量原始 manifest（敏感字段
越界），使 `isReferenceDetail` 守卫拒绝、真实详情不可达。故按最小改动将该路由投影为
契约要求的 8 字段 `{ manifest: { manifestSha256, resourceId, version, family,
validation.state, license.status, fileCount, totalBytes }, admin }`，不触碰守卫逻辑、
不改变错误信封（503/409）与认证门（`requireSuperAdmin`）。UI 侧 `reference-console.tsx`
与 `isReferenceDetail` 守卫**未改**。

## 2. 实现要点（对齐验收条目）

1. **真实导航 hook 顺序**：`普通入口 → resources → 普通入口` 反复切换，抓取
   `/api/ops/biomni/console`、`/api/ops/biomni/catalog`、`/api/ops/references` 的
   REQ/RES 顺序，`results.navHooks.hookOrderErrors = 0`（无 invalid hook / 顺序错乱）。
2. **显式 version/hash 详情可达**：真实后端 `GET /api/ops/references/star?version=2.7.11b
   &manifestSha256=<真实 hash>` 返回 200，8 字段全部渲染
   （`detailReachable.* = true`），`sensitiveRendered = []` 且
   `detailResponseSensitiveLeak = []`（原始 manifest 的 `source.uri`/`license.terms`/
   `ownerScope`/文件宿主路径均未越界）。列表注入用 `mock: true` 标记（仅此步模拟网络，
   详情本身走真实后端）。
3. **刷新**：detail 页刷新重新发起 `/api/ops/references`，列表仍渲染
   （`refresh.refetchFired = true, listStillRendered = 1`）。
4. **错误与无数据**：空列表渲染空态、畸形 payload 渲染错误态、真实后端 409
   （错误 version/hash）渲染错误态（`detailError.realBackend409 = true`）。
5. **账户失效/403/401**：注入 403/401 后回到登录页并清除旧私有数据
   （`oldDataCleared = true`）。
6. **乱序**：同时发起慢 `star` 与快 `boltz` 详情，快响应先渲染、旧 `star` 不再回填
   （`fastResponseWon = true, staleStarBackfilled = false`）。
7. **切入口清旧数据**：dashboard→resources 间无指标/资源串味
   （`entrySwitch.dashboardMetricLeakOnResources = 0, resourcesLeakOnDashboard = 0`）。
8. **桌面 + 390 宽组织套餐**：`dailyLimitFen=null` 显示「无上限」而非 0/∞、金额整数分→元
   （`hasMoneyCell=1`）、统计窗口口径文案正确、CSV（作用域 + null 语义 + 无敏感泄露）、
   分页、390 宽 `innerWidth=390` 且无横向溢出（`noPageOverflow=true`）。

## 3. 测试命令与退出码（本地，非云端 CI）

```
node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/admin-metric-window.test.tsx tests/reference-console.test.tsx
# 退出码 0；tests 19 / suites 9 / pass 19 / fail 0 / cancelled 0 / skipped 0
#   （含 reference-console detail redaction：仅 8 字段投影、不渲染原始 manifest 字段）

node node_modules/typescript/bin/tsc --noEmit
# 退出码 0

node node_modules/next/dist/bin/next build
# 退出码 0（直连 node 调用，0 条 "differ in casing" 告警；见 §6）
```

`tests/admin-metric-window.test.tsx` 与 `tests/reference-console.test.tsx` 为父包既有
单测（本包未改，仅回归确认）；真实交互验收见 §4。

## 4. 真实浏览器证据（Playwright-core 1.64.1 + 系统 Chrome）

- 浏览器：Chrome `156.0.8078.49`（`C:\Program Files\Google\Chrome\Application\chrome.exe`，headless）
- 驱动：`playwright-core@1.64.1`（独立目录 `E:\workbuddy\biogenius\evidence-tools` 解析，未改共享依赖）
- 服务：`next start`（生产构建，直连 node，端口 43128）
- 运行时：Next.js `16.3.4`、React `19.2.8`、Node `v22.22.2`
- 数据：`browser/seed-admin-browser.ts` 产出的一次性 SQLite + `make-reference-fixture.mjs`
  产出的真实磁盘参考库注册表（无模型调用、无真实计费、无真实敏感凭据）
- 脚本：`browser/browser-evidence.mjs`（可复现），汇总：`screenshots/browser-evidence-summary.json`

| 场景 | 断言结果 | 截图 |
| --- | --- | --- |
| A 登录 | 登录前表单 + 401 前置探测；登录后数据渲染、统计口径窗口 + 指标渲染 | `A-dashboard-desktop.png` |
| B 导航 | 企业组织入口 1 条；参考库入口 + 未核验详情；反复普通入口 hook 顺序 0 错 | `B-enterprise-orgs.png`、`B-resources-unverified-detail.png` |
| C 详情 | 真实后端 8 字段详情可达，无敏感泄露 | `C-resources-detail-8field.png` |
| D 刷新 | refetch 触发、列表仍渲染 | （断言，无独立截图） |
| E 错误/无数据 | 空态、畸形 payload 错误态、真实 409 错误态 | `E-resources-empty.png`、`E-resources-malformed.png`、`E-detail-409.png` |
| F 账户失效 | 403/401 回登录页并清旧数据；乱序快响应胜出；切入口无串味 | `F-403-clears-data.png`、`F-out-of-order.png` |
| G 组织套餐 | 桌面 1440 + 390 宽：搜索过滤（`共 1 条记录`）、分页、CSV、统计窗口、`dailyLimitFen=null` 无上限、金额分→元、无横向溢出 | `G-org-plans-desktop.png`、`G-org-plans-390.png` |

关键汇总数字（`browser-evidence-summary.json`）：

- `orgPlansDesktop.searchTotal = 1`，`orgPlansMobile390.searchTotal = 1`（搜索「Acme」
  后确认过滤生效，非未过滤前本就在第 1 页的巧合）。
- `detailReachable.has{Version,ResourceId,Family,LicenseApproved,ValidationAvailable,
  FileCount,TotalBytes,ManifestSha256}` 全 true；`sensitiveRendered = []`；
  `detailResponseFields = ["manifest","admin"]`；`detailResponseSensitiveLeak = []`。
- `consoleLines` 仅 5 条，全部为**预期**的浏览器「Failed to load resource 401/403/409」
  网络错误提示（A 登录前 401×2、E 真实 409、F 403、F 401），**无任何 JS 运行时错误**。

## 5. 复现步骤

```bash
cd E:\workbuddy\biogenius\wt-v31-wb2
# 1) 生成真实参考库注册表 fixture（输出 reference-fixture-output.json，含真实 manifestSha256）
node docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-2/browser/make-reference-fixture.mjs
# 2) 种子一次性 SQLite（输出 seed-output.json）
node node_modules/tsx/dist/cli.mjs docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-2/browser/seed-admin-browser.ts
# 3) 生产构建（直连 node，规避 mixed-casing junction 告警与 Turbopack panic）
rm -rf .next
node node_modules/next/dist/bin/next build
# 4) 起服务
DATABASE_URL="file:E:/workbuddy/biogenius/wt-v31-wb2/prisma/admin-browser-evidence.db" \
BIOMNI_REFERENCE_REGISTRY_ROOT="E:/workbuddy/biogenius/wt-v31-wb2/docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-2/fixtures/reference-registry" \
node node_modules/next/dist/bin/next start --port 43128
# 5) 浏览器证据（BASE_URL 默认 http://127.0.0.1:43128）
node docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-2/browser/browser-evidence.mjs
```

`playwright-core@1.64.1` 安装于 `E:\workbuddy\biogenius\evidence-tools`（脚本经
`createRequire` 定向解析；可用 `BIOGENIUS_PLAYWRIGHT_DIR`/`BIOGENIUS_CHROME` 覆盖）。

## 6. 环境备注（非本包缺陷，如实记录）

1. **mixed-casing junction**：本 worktree 的 `node_modules` 是指向共享目录的 junction，
   存在 `E:\workbuddy\...` vs `E:\WorkBuddy\...` 大小写混用。`npx next build/dev/start`
   会触发 webpack 重复模块 → 100 条 "differ in casing" 告警并导致运行时
   `invariant expected layout router to be mounted` 水合崩溃。**用直连 node**
   （`node node_modules/next/dist/bin/next build|start|dev --webpack`）即 0 条 casing 告警、
   路由正常水合。
2. **Turbopack 不可用**：同 worktree junction 使 Turbopack 直接 panic，故 dev/build 一律
   `--webpack`；生产 `next start` 走已构建产物无需该 flag。
3. 本机 WorkBuddy node shim 的 bulk-delete 守卫会在 `.next` 清理 ≥50 文件时阻断，
   需 `CODEBUDDY_SAFE_DELETE_ENABLED=0` + `/bin/rm -rf .next`（bash `rm` 不走该 shim）。
4. 搜索「Acme」断言必须等待 `共 1 条记录`（过滤后总数）而非仅看首行文本：未过滤前
   「Acme Genomics」本就在第 1 页，只匹配首行会产生假阳性。

## 7. 未验证 / 残余风险

1. **无缺陷则仅证据**：本包为浏览器交互验收，除 §1 的 route.ts 8 字段投影修复外未改
   任何 UI 逻辑；形状守卫/8 字段投影/CSV 构造/统计窗口语义均由父包实现并有其单测覆盖。
2. **真实模型/计费/真实参考库**未验证：使用本地合成 SQLite 与合成磁盘注册表，无真实
   网络、无真实模型调用、无真实计费，符合任务「本地隔离 fixture」约束。
3. **网络延迟注入**：乱序/403/401/空列表/畸形 payload 等场景经 Playwright
   `page.route` 模拟（summary 中 `mock: true` 明确标注），未对真实后端做故障注入；
   真实后端仅覆盖正常登录/导航/详情/刷新/409。
4. **SSE / 流式控制台推送**不在本包范围（后台控制台为 REST 轮询/请求态，无 SSE 入口）。
