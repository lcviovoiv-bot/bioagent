V3.6 正式放行（2026-10-24）：前置均已独立复审并合 main，可从以下精确 SHA 申领。本包尚未收到新的申领回执。

集成代码基线 `47a3fddc0f9975cdddfd307bff68a2fdf88e17e4`，参见[本轮收口与放行](../../52_四包后继放行与收口.md)。以下 V3.5 原始范围与验收约束继续有效；其中旧基线/排队状态仅为历史。

# WB2B / WorkBuddy-2：清除HeroUI及统一Codex浅色

V3.5 / 2026-10-23。状态只在15号登记。

基线main `67553d5183a18710f713d6b20aea49c08f604c03`。本包排队：依赖 WB2A；主控集成并重签完整SHA后才能开始写入。

建议分支 `workbuddy/bioagent-v35-wb2b-20261023`；目标main。

## 目标与范围

清除剩余 HeroUI 依赖与可达 UI/主题修复

现有入口：package.json 有 @heroui/react 与 @heroui/styles。除 WB2A 的 auth 文件外，HeroUI 调用位于 src/components/workbench/WorkflowPipeline.tsx、Workbench.tsx、PlanSummaryList.tsx、PlanPane.tsx、PipelineCatalog.tsx、JobsPane.tsx、ChatPane.tsx；主题位于 src/app/globals.css。

开工前必须包含已合 WB2A，并由主控给新SHA。先查路由/import图：七个旧 workbench 组件若确实无生产调用，可删除死代码并同步既有测试；若仍可达，迁移到既有原生控件，禁止再次造一套旧视觉。auth文件只读。替换旧HeroUI断言，移除包、样式入口和无用依赖；选择仓库真实使用的lock策略，不制造双lock漂移。前后台背景以用户截图Codex浅色分区为参照，中心白、侧栏近白蓝灰，使用统一token，避免整页强行同色。完整build+静态import扫描+可达页面浏览器，不能只靠grep断言迁移完成。

## 唯一允许修改的文件

- `src/app/globals.css`
- `package.json`
- `package-lock.json`
- `pnpm-lock.yaml`
- `tests/heroui-login.test.ts`
- `tests/heroui-adopt-wave.test.ts`
- `tests/heroui-removal.test.ts`
- `tests/workbench-native-ui.test.tsx`
- `src/components/workbench/ChatPane.tsx`
- `src/components/workbench/Workbench.tsx`
- `src/components/workbench/WorkflowPipeline.tsx`
- `src/components/workbench/PlanSummaryList.tsx`
- `src/components/workbench/PlanPane.tsx`
- `src/components/workbench/PipelineCatalog.tsx`
- `src/components/workbench/JobsPane.tsx`
- `docs/biomni-rebuild/evidence/v35-20261023/WB2B/`

其他文件均只读；发现必须跨界的真实缺陷，提交最小复现给主控，不擅自扩域。

## 验收与证据

目标组件/接口回归、真实本地浏览器桌面/390宽、切会话/撤权/错误负例；UI涉及生产构建。截图/网络证据绑定完整head，隐藏测试cookie。

## 通用执行与交付门禁

你不是独自在仓库：只改本包精确allowlist，不reset/clean或覆盖他人改动。先回执owner、task、绝对worktree路径、分支、40位base SHA及文件锁；发布任务不等于已申领。每个身份同时只写一个包，A完成且主控审查合并、释放锁并重签完整base后才启动B。跨包前置未到时可登记阻塞，不自行放开。

用户2026-10-23明确允许安装任务必要依赖。优先现有工具；记录包名/版本/用途/lock变化。除WB2B外不得改共享package/lock，可在各自外部临时目录安装测试工具，不污染他人node_modules；Prisma生成目录私有。不得更新Codex、OS、生产服务或购买付费服务。浏览器/开发测试依赖可按需安装。

临时DATABASE_URL必须在任何app/db/auth/route导入之前设置，再动态import；继承的sentinel库字节和目录不可变。禁止真实生产/HPC提交、实际资金、付费模型、外部邮件/短信发送。只读生产检查也不是本轮所需，不主动连接。不存在的真实输入/环境/能力保持unverified或blocked。

交付单包PR：完整base/head、git diff --name-status、实际命令/退出码、负例、测试数量/skip原因和未验事项；commit含[skip ci]，本地适用检查通过后自动push本人分支并开PR。由主控精确复审和组合通过后串行自动合main，不需再申请用户许可。不得自行合并，或冒称全量agent-guards/云CI/真实浏览器/真实科学运行通过。结构台账仅主控写15号。

## 最低检查命令

新增测试文件由本包实现后再执行；下列是要求，不是已通过声明。私有Prisma client与隔离DATABASE_URL须先准备好。

- `node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/heroui-removal.test.ts tests/heroui-login.test.ts tests/heroui-adopt-wave.test.ts`
- `npm run build`
- `node node_modules/typescript/bin/tsc --noEmit --incremental false`

浏览器/React生命周期验收：优先复用已交付browser-evidence.mjs和本机浏览器；必要时按用户授权在独立测试目录安装固定版本Playwright/React测试依赖，记录最终可重复的启动与目标脚本命令。不得只交SSR截图或纯函数断言。外发发送器/付费LLM禁用，模型响应如为stub须注明。
