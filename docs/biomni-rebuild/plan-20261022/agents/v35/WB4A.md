V3.6 主控更新（2026-10-24）：本包已独立复审并合入 main，不要重复实施。

集成代码基线 `47a3fddc0f9975cdddfd307bff68a2fdf88e17e4`，参见[本轮收口与放行](../../52_四包后继放行与收口.md)。以下 V3.5 原始范围与验收约束继续有效；其中旧基线/排队状态仅为历史。

# WB4A / WorkBuddy-4：研究运行页报告ZIP事件接线

V3.5 / 2026-10-23。状态只在15号登记。

基线main `67553d5183a18710f713d6b20aea49c08f604c03`。本包排队：依赖 WB5A；主控集成并重签完整SHA后才能开始写入。

建议分支 `workbuddy/bioagent-v35-wb4a-20261023`；目标main。

## 目标与范围

ResearchRunPane 报告/ZIP 入口与事件组件接线

现有入口：src/app/workbench/research/page.tsx 挂载 src/components/workbench/ResearchRunPane.tsx。报告 API src/app/api/agent-runs/[id]/report/route.ts 支持 ?format=html；ZIP archive API src/app/api/agent-runs/[id]/artifacts/archive/route.ts 已实现（244）。事件组件由 WB5A 提供。

WB5A依赖尚未集成时只读规划，不写入；本包必须从主控重签的含WB5A SHA开始，禁止自行追latest。接入后必须删除本页旧SSE订阅/解析/重连路径，保持唯一订阅。报告使用已有HTML/JSON API，ZIP使用已合#244路由，沿既有请求合同选择产物，服务端错误如400/403/409/413可见。run切换/权限撤销/卸载丢弃旧响应并释放objectURL；下载失败不能显示成功。禁止改服务端route。

## 唯一允许修改的文件

- `src/components/workbench/ResearchRunPane.tsx`
- `tests/research-run-pane-downloads.test.tsx`
- `docs/biomni-rebuild/evidence/v35-20261023/WB4A/`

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

- `node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/research-run-pane-downloads.test.tsx tests/agent-artifact-archive.test.ts tests/agent-run-report.test.ts`
- `node node_modules/typescript/bin/tsc --noEmit --incremental false`

浏览器/React生命周期验收：优先复用已交付browser-evidence.mjs和本机浏览器；必要时按用户授权在独立测试目录安装固定版本Playwright/React测试依赖，记录最终可重复的启动与目标脚本命令。不得只交SSR截图或纯函数断言。外发发送器/付费LLM禁用，模型响应如为stub须注明。
