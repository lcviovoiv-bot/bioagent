# 复验：43 状态 capture × 生产 VERSION `70f674e9`（2026-11-08 21:00 CST）

对照基线：`site-click-tour-20261108/`（43 状态、19 URL）；生产：`https://bioagent.cloud`。

## 1. 生产身份与证据

- `GET https://bioagent.cloud/api/about` → `{"version":"70f674e9","buildId":"KKUj1NHclvmNwV79pIovd","node":"v22.23.3"}`；严格 worktree `HEAD = 70f674e9`，**生产即该提交源码**，源码检查 = 生产检查。

- 匿名可取的 SSR 证据：`GET /login`（200）与 `GET /files?view=published`（200）的 HTML 已包含下列新功能标记（见 2）。

- 本轮新增提交（`ddb7b0cb..70f674e9`）：`06896239` files published + previewFile；`9cff006d` atlas 恒渲染 bundle iframe；`bdeddaa2` 删除 capture 中不存在的路由；`70f674e9` login 改短信登录；`f5f8a3f1` 上一轮 43 状态报告。

## 2. 五项重点确认

| # | 重点 | 结论 | 证据 | 残留差异 |
|---|---|---|---|---|
| 1 | `/files?view=published` | ✅ 已上线 | 生产 SSR HTML 含 `PublishedResultsView`：`Published results` + 计数 0 + `Versioned results shared across every task in this project.` + 刷新图标 + `Drive/Timeline` 页签 + `Search published results` + 表头 `Name ↑ Size Last modified Actions` + 空态 `No published results yet` / `Select Session Results from a task and publish them to this project.`，与 capture 034 逐项一致 | ① 应用内没有入口链接（`src` 无任何 `view=published` 链接；侧栏 `Published results` tab 只切换侧栏列表，不跳转）→ 只能手输 URL；② 数据恒为 0（组件只收 `loading`，无发布结果 API/数据源）；③ 刷新按钮无 onClick；`Timeline` 页签内容与 Drive 空态相同；表头不可排序 |
| 2 | `/files?previewFile=…` | ✅ 已上线 | `FilesView` 用 `useSearchParams()` 读 `previewFile`，文件加载完成后按 `name === 参数` 或 `relPath.endsWith('/'+参数)` 自动 `setPreview`；预览 UI（`Loading table preview...` / 表格冻结表头 / `Full Screen` / 关闭）与 capture 030/031/033 一致 | ① 忽略 `path` 参数；② 未命中文件时无提示（静默不打开）；③ 默认预览宽 520px（capture 约 735px，可拖拽调整） |
| 3 | `/login` 短信页 | ✅ 已上线 | 生产 `/login` HTML：`登录 BioAgent` + `使用手机号继续，验证码即登录凭证` + `手机号` 输入框 + `使用账号密码登录` 回退 + `还没有账户？注册`；源码 `login-panel.tsx`：手机号 → 6 位验证码两步、`/api/auth/sms`、60s 重发冷却、沙箱环境显示验证码；`/login/phone` 同面板、`/login/password` 密码登录 | 43 状态基线与 Biomni 登录均无此页参照（Biomni 为邮箱/OAuth）；短信登录是产品适配（已知）。`auth-shell` backdrop 仍是内联 SVG（本次提交只删了两组植物线稿），并非 Biomni 位图；建议 1440/390 视觉 smoke |
| 4 | 任务顶栏 skill chip | ◐ 部分上线 | `Topbar` 有 `skill` 渲染（`shell.tsx` 492-496）；`/workbench/t/[id]?skill=` 由 `page.tsx` 读 `searchParams.skill` 传入；`/new` 选技能启动任务时会带 `?skill=`（`NewTaskView` push） | ① 规范路由 `/projects/[id]/tasks/[session]` 不接收 skill 参数；② 侧栏/任务列表打开的任务不带 `?skill=` → 无 chip；③ 会话不持久化 skill（刷新/换入口丢失）。即 chip 只覆盖“刚从 /new 带技能发起”的路径 |
| 5 | 停止按钮 | ✅ 已实现 | `shell.tsx` composer：`sending` 时按钮变 `Pause` 图标、`aria-label="Stop"`、`onClick={onStop}`；`BiomniWorkbench` `onStop={() => streamRef.current?.abort()}` → `streamZhisheng` `onAbort: () => finish()` → `setSending(false)` 并重载权威消息 | capture 无「停止」状态可对照；需浏览器实测：点停止后 SSE 终止、无 error 气泡、取消语义不落为失败回答（P2 验证项） |

## 3. 相对上一轮 43 状态报告的增删

### 已修复

- **P0-1 `/files?view=published`**：已上线，视觉与 capture 034 一致。

- **P0-2 `/files?previewFile`**：已上线深链自动预览。

- **P2 `/files` 面包屑 `快速任务` → `Quick Tasks`**：已修复。

- 新增能力：短信登录页；`AtlasView` 恒定渲染抓取 bundle iframe（`9cff006d`，更贴近 capture 011-013 的 app 画面）。

### 路由映射更新（`bdeddaa2`）

- 删除 `/tasks/[id]`、`/account`、`/jobs/[id]`、`/embed/atlas`、`/embed/mjff`、部分 whats-new 等 capture 中不存在的路由；上一轮报告里 `/tasks/[id]` 的映射作废。

- 43 状态任务页现映射：`/projects/[id]/tasks/[session]`（主）+ `/workbench/t/[id]`（别名）；两侧都指向 `ChatView`。

### 仍开放（本轮未变化，按原报告优先级）

- **P0** 任务页内嵌 App 面板（capture 011-013）仍缺失：`BiomniWorkbench` 无 app 面板/iframe，`AtlasView` 只用于独立 `/workbench/apps/[appId]`。

- **P0** 设置 `Billing details` 块 + `Update billing details` 仍缺失（`settings-panels.tsx` 未变）。

- **P1** `/new` 模型选择器仍为静态按钮；`pipelineName/Revision/Url` 深链元数据仍被忽略；`/projects/[id]` 仍用 `NewTaskView appsCollapsed`（APPS/CAPABILITIES 组合与 capture 相反）。

- **P1** `/files` 的 `Type ▾`、`New folder`、行 `⋮`、网格视图仍为占位（本轮 FilesView 只新增 published/preview/面包屑）。

- **P1** `/projects/[id]/tasks` 的 `Last active` 仍为绝对时间、无排序；`/pipelines` 仍为左导航布局、无加载态。

- **P1** 任务页仍缺 `后续问题` 建议块与两条空态提示；右栏仍默认四区全开（capture 默认 待办/结果 开、计算/笔记 折叠）。


## 4. 新增差异与优先级

**P0（阻塞 1:1 验收）**

1. 任务页内嵌 App 面板（011-013）：把 `/workbench/apps/[appId]` 的 `AtlasView`/bundle iframe + `AppPanelChrome` 接进 `ChatView` 右栏，支持 tab/关闭/桥接；这是五项复验之外仍未动的 P0。

2. 设置 `Billing details` 块 + `Update billing details`：`BillingPanel` 已有姓名/邮箱 state，仅需渲染 + 弹窗（capture 014/015）。

**P1（本轮新发现/未闭环）**

3. `published` 视图缺应用内入口与数据：给侧栏 `Published results` tab 增加跳转 `/files?view=published`（或页内 tab），并接发布结果数据源；否则功能“存在但用户到不了/永远为空”。

4. skill chip 覆盖：`/projects/[id]/tasks/[session]` 也读 `?skill=`；任务列表链接带上会话 skill；或从消息/会话元数据恢复 skill，避免只在“新建即带技能”时出现。

5. `/files` 控件占位（Type/New folder/行 ⋮/网格渲染）；`/new` 模型下拉 + pipeline 深链；`/projects/[id]` 组合修正（沿用上轮 P1）。

**P2（细节/验证项）**

6. published 视图：刷新按钮、Timeline 内容、表头排序；`previewFile` 未命中提示与 `path` 兼容；预览默认宽度对齐 capture。

7. 停止按钮/短信登录做浏览器 smoke（停止后无错误气泡；登录两步+重发冷却；1440/390 视觉）。

8. 文案本地化差异（capture 英文 vs 默认 zh：settings/skills/workspaces/new 等）与 `加入Slack` 置灰等沿用上轮 P2。


## 5. 复现命令与限制

```powershell
# 生产身份与 SSR 证据（无需登录）
Invoke-RestMethod https://bioagent.cloud/api/about
(Invoke-WebRequest https://bioagent.cloud/login -UseBasicParsing).Content | Select-String '登录 BioAgent|使用手机号继续|验证码即登录凭证'
(Invoke-WebRequest 'https://bioagent.cloud/files?view=published' -UseBasicParsing).Content | Select-String 'Versioned results|Search published results|No published results yet'
```

- 需登录的页面（/files 预览交互、任务顶栏 chip、停止按钮、任务内 App 面板）无法匿名 SSR 复验；本轮用「生产版本号 = 严格 HEAD 提交」+ 源码证据判定，交互项标为浏览器 smoke 待办。

- 未改代码；本文件仅为复验记录。

