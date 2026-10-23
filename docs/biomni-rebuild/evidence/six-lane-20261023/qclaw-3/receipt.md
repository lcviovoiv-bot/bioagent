# Qclaw-3 / QC-UI-03 交付回执 — 登录与全局视觉迁移

日期：2026-10-23（Asia/Shanghai）。owner 编号：Qclaw-3。任务ID：QC-UI-03（六线并行第 3 条 Qclaw 线）。

## 申领信息

- owner: Qclaw-3
- 任务ID: QC-UI-03
- 实际工作树: `D:\Bioserver\agent-worktrees\qclaw-3`
- branch: `qclaw/bioagent-theme-auth-native-20261023`
- base SHA: `b69a4dd559109f7a1a5df003be5e6f631fbed7f1`（与任务书一致）
- PR base: `codex/bioagent-dialogue-foundation-20261023`
- 申领依据：15_主控审查与派工.json 六线 dispatch（QC-UI-03 state=assigned_awaiting_ack）+ 33 总令 + agents/Qclaw-3.md
- 环境缺口：`tsc --noEmit` 全项目报 10 个 Prisma client 未再生成（`organizationAuditEvent` 缺失）的预存错误，
  全部位于 `src/app/api/organizations/**`、`src/lib/organizations/scoped-audit.ts`，与本包文件无关；未运行隐式下载修复。

## 改动文件（严格在独占清单内）

| 文件 | 变更 |
| --- | --- |
| `src/components/auth/login-panel.tsx` | 移除 HeroUI，改用 `@/components/ui/{button,input,card}`；行为保持：双登录方式切换（radiogroup）、`showSmsRow = mode === "sms"`、`/api/auth/login`、`saveSession`、embedded 模式；新增密码可见性切换（aria-pressed） |
| `src/app/forgot-password/page.tsx` | 同上；保留 60s 冷却、两次密码一致性校验、`/api/auth/password-reset`、sandbox 验证码回显 |
| `src/app/globals.css` | 移除 `@import "@heroui/styles"`；移除 HeroUI 专属兜底 `.typography--color-muted`、`--field-placeholder`；保留 Codex 浅色三表面 `#FFFFFF / #F9FCFC / #EEF5F5` 与全部 shadcn token |
| `tests/auth-native-ui.test.tsx` | 新增：15 条断言（3 组正例 + HeroUI 残留负例 + `text-muted` 可读性负例） |
| `docs/biomni-rebuild/evidence/six-lane-20261023/qclaw-3/` | 本目录 |

## 命令与退出码

- `node node_modules/tsx/dist/cli.mjs --test tests/auth-native-ui.test.tsx` → exit 0，15 pass / 0 fail（test-run.txt）
- `node node_modules/typescript/bin/tsc --noEmit --incremental false` → exit 1，10 个错误全部为预存 Prisma client 缺失（见上），本包三个源文件 + 新测试文件 0 错误（tsc-project.log，`grep login-panel|forgot-password|auth-native-ui` 无命中）
- 渲染验证：`next dev --webpack`（端口 43200）+ headless Chrome CDP 截图

## 视觉证据（本目录 PNG）

| 截图 | 视口 | 结论 |
| --- | --- | --- |
| login-desktop.png | 1440×1000 | 卡片居中、品牌绿主按钮、tab 切换、显示/隐藏密码可见 |
| login-mobile-390.png | 390×844（CDP 模拟） | 无横向溢出，表单完整 |
| forgot-desktop.png | 1440×1000 | 四字段 + 冷却按钮 + 底部安全提示完整 |
| forgot-mobile-390.png | 390×844（CDP 模拟） | 无溢出，链接/按钮可读 |

对比度：正文/标签用 `--muted-foreground`（#686e73，白底 ≈5.6:1）；主按钮白字 on `--primary`（#059467）；
占位符 `text-muted-foreground`；全站未再出现 `text-muted`（表面色当文字色）的用法。聚焦态：`focus-visible:ring` 保留。

## 契约与依赖声明（交主控）

1. **本包移除了全局 `@import "@heroui/styles"`**。其余 7 个仍 import `@heroui/react` 的文件（ChatPane/JobsPane/PipelineCatalog/PlanPane/PlanSummaryList/Workbench/WorkflowPipeline）在**单测本分支时**将失去 HeroUI 基础样式 —— 需三条 UI 线全部合并后再集成（33 总令第 4 条既定顺序）。
2. `tests/heroui-login.test.ts` 与 `tests/heroui-adopt-wave.test.ts` 会因本包变红（它们断言 HeroUI 导入存在）——按 33 总令由**主控集中迁移**，我未触碰。
3. 未改：package/lockfile、auth 服务、品牌常量、admin 组件、Workbench/ChatPane、workflow、公共 JS 组件。
4. 未下载字体/依赖；品牌字体维持系统 fallback（`-apple-system` 栈）。

## 未验证 / blocked

- 真实移动设备（iOS/Android）触控行为未验证 —— 仅 CDP 模拟 390×844。
- 旧 HeroUI 框架绑定测试迁移后的全量 `npm test` 由主控集成时执行（package.json 属主控）。
- 生产构建（`next build`）未在本包运行：环境缺 DATABASE_URL 且 prisma client 未生成，属主控集成步骤。
