# WB2 / WB-ADMIN-04R — 收口证据（workbuddy-2）

## 交付范围

本次修复包拆成两个提交，按依赖顺序串行交付，父修正为子提交的祖先：

| 包 | 分支 | base SHA | head SHA | 说明 |
| --- | --- | --- | --- | --- |
| 父 #228（数组元素 guard） | `workbuddy/bioagent-admin-data-20261023` | `6b601c357999bd5b444d5a70811449605507eacb` | `5c4d0f7d59f178791597d2cecb071e7bf3b912df` | `isConsoleData` 校验 columns/rows/metrics 的**元素结构** |
| 子 #235（参考库详情接线） | `workbuddy/bioagent-reference-admin-ui-20261023` | `fede5627d193da11ab9364daf918bd0bac4a8987` | `6dd5be7be54e10093e4cf2dd250b8f68975700b1` | `AdminConsole` resources 早退 + 8 字段脱敏详情接线 |

父修正祖先校验：`git merge-base --is-ancestor 5c4d0f7d59f178791597d2cecb071e7bf3b912df HEAD`（在 `wt-wb2` 内）返回 `YES`。

## 工作目录

- 父 worktree：`E:\workbuddy\biogenius\wt-wb2-parent`
- 子 worktree：`E:\workbuddy\biogenius\wt-wb2`

## 父 #228 修正内容

`src/components/admin/admin-console.tsx` 的 `isConsoleData` 从“只验顶层数组”加强为逐个元素结构校验：

- 每个 column 必须是 record、key 为非空字符串、label 为字符串、format 在 `COLUMN_FORMATS` 白名单内；
- 每个 row 必须是 record；
- 每个 metric 必须是 record、label 为字符串、value 为 number 或 null、format 在 `METRIC_FORMATS` 白名单内、可选 hint 为字符串；
- 保留合法 null 语义：`value.section` 允许缺失/非字符串（仍按 `typeof value.section !== "string"` 处理，不强制 nonEmptyString），缺失 window 仍显示“未知”，统计口径/CSV 行为不变。

## 子 #235 修正内容

### 1. 稳定路由与 hooks 规则（`admin-console.tsx`）

`AdminConsole` 拆成无 hooks 的薄路由 wrapper + 含全部 hooks 的 `AdminSectionConsole` 子组件：

- wrapper 在 `section === "resources"` 时 `<ReferenceConsole />` 早退，其余 section 渲染 `AdminSectionConsole`；
- 所有 hooks（useState/useEffect/useRef/useCallback）下移到 `AdminSectionConsole`，客户端在 `/admin/resources` 与普通 section 间切换不会改变 wrapper 的 hooks 序列，消除条件 hooks 违规。

### 2. 真实详情接线（`reference-console.tsx`）

- 列表 `/api/ops/references` 与详情 `/api/ops/references/:id?version=&manifestSha256=` 均真实请求；
- 详情响应按 8 字段脱敏投影校验：`{ manifest: { manifestSha256, resourceId, version, family, validation: { state }, license: { status }, fileCount, totalBytes }, admin }`；
- 不再读取/期望原始 `source` / `index` / `runtime` / `compatibleTools` / 主机路径 / 归属范围；
- 列表元素运行期 guard：`id`/`family` 为字符串、`usageClues` 为字符串数组、`versions` 为数组、可选 `version`/`manifestSha256` 为合法字符串；
- 详情 guard：64-hex `manifestSha256`、非空 `resourceId`/`version`/`family`、非负整数 `fileCount`、非负 `totalBytes`、`validation.state` 字符串、`license.status` ∈ {approved, restricted, unverified}、`admin` 字符串；
- 资源无固定版本/hash 时诚实显示“未核验”，不伪造“安装/已验证”动作，不捏造详情；
- SSR 下 effect 不执行，初始渲染仅有标题 + loading 骨架。

## 测试结果

### 父 worktree（`wt-wb2-parent`）

命令：

```bash
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/admin-metric-window.test.tsx
```

退出码：`0`；通过 `12` / 失败 `0`。

关键负例：`rejects null/primitive/bad-key elements inside columns, rows and metrics` —— columns 内含 null/原始值/坏 key、rows 内含非 record、metrics 内含坏 format 均 fail-closed。

### 子 worktree（`wt-wb2`）

命令：

```bash
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/admin-metric-window.test.tsx tests/reference-console.test.tsx
```

退出码：`0`；通过 `19` / 失败 `0`。

类型检查：

```bash
npx tsc --noEmit
```

退出码：`0`。

关键负例：

- 详情缺 `admin`、非字符串 `admin`、非 64-hex `manifestSha256`、负/非整数 `fileCount`、负 `totalBytes`、未知 `license.status`、非 record `validation`、空 `version` 均 fail-closed；
- 列表元素为 null、空 `id`、非字符串 `family`、非字符串 `usageClues` 均 fail-closed；
- `DetailView` 脱敏渲染仅含 8 字段，`s3://`、`/mnt/fsx`、`SECRET-PROJECT-999`、`SECRET-OWNER-777`、`non-commercial research` 均不出现。

## 未验证项

- 无浏览器交互验证：未在真实浏览器中点击“查看详情”观察网络面板与最终 DOM，交互通过性不作结论；
- SSR 侧仅验证 `renderToStaticMarkup` 不执行 effect（无真实详情 fetch），未做 Next.js 生产构建的端到端 SSR 冒烟；
- 详情端点 `/api/ops/references/:id` 的真实后端返回未在本机运行，8 字段投影契约依据 PR #224 的 `projectReferenceManifest` 安全投影与路由 `{ manifest, admin }` 推断，未做活接口回归。
