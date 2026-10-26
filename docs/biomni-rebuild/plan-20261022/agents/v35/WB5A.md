V3.6 主控更新（2026-10-24）：本包已独立复审并合入 main，不要重复实施。

集成代码基线 `47a3fddc0f9975cdddfd307bff68a2fdf88e17e4`，参见[本轮收口与放行](../../52_四包后继放行与收口.md)。以下 V3.5 原始范围与验收约束继续有效；其中旧基线/排队状态仅为历史。

# WB5A / WorkBuddy-5：有界SSE客户端与事件时间线

V3.5 / 2026-10-23。状态只在15号登记。

基线main `67553d5183a18710f713d6b20aea49c08f604c03`。可回执申领后开始。

建议分支 `workbuddy/bioagent-v35-wb5a-20261023`；目标main。

## 目标与范围

SSE 客户端 hook 和 run timeline

现有入口：SSE 后端 src/app/api/agent-runs/[id]/events/route.ts 已完成（245）；ResearchRunPane.tsx 内有旧 cursor/parser/reconnect 与事件列表。

给WB4冻结导出API和cursor、after/Last-Event-ID、终态/unknown语义。读取当前#245协议，unknown是否继续订阅必须遵从服务端；不能擅自将其等同完成/失败。客户端frame字节、事件条数/内存、重试次数/退避均设界；大型/坏帧停止并给稳定错误，不跳游标掩盖丢失。run A晚响应到B、重复帧、乱序、断网重连、卸载定时器、403清空、1000+事件有界，至少hook挂载/卸载真实测试，纯parser不能代表React生命周期通过。ResearchRunPane归WB4独占。

## 唯一允许修改的文件

- `src/lib/agent/use-run-events.ts`
- `src/lib/agent/run-event-client.ts`
- `src/components/workbench/RunTimeline.tsx`
- `tests/run-timeline-client.test.ts`
- `docs/biomni-rebuild/evidence/v35-20261023/WB5A/`

其他文件均只读；发现必须跨界的真实缺陷，提交最小复现给主控，不擅自扩域。

## 验收与证据

运行allowlist目标测试及原调用链回归，保存精确命令/退出码和负例日志；检查UI hook、网络/账务或外部命令边界时，不能用纯函数测试冒充真实caller。

## 通用执行与交付门禁

你不是独自在仓库：只改本包精确allowlist，不reset/clean或覆盖他人改动。先回执owner、task、绝对worktree路径、分支、40位base SHA及文件锁；发布任务不等于已申领。每个身份同时只写一个包，A完成且主控审查合并、释放锁并重签完整base后才启动B。跨包前置未到时可登记阻塞，不自行放开。

用户2026-10-23明确允许安装任务必要依赖。优先现有工具；记录包名/版本/用途/lock变化。除WB2B外不得改共享package/lock，可在各自外部临时目录安装测试工具，不污染他人node_modules；Prisma生成目录私有。不得更新Codex、OS、生产服务或购买付费服务。浏览器/开发测试依赖可按需安装。

临时DATABASE_URL必须在任何app/db/auth/route导入之前设置，再动态import；继承的sentinel库字节和目录不可变。禁止真实生产/HPC提交、实际资金、付费模型、外部邮件/短信发送。只读生产检查也不是本轮所需，不主动连接。不存在的真实输入/环境/能力保持unverified或blocked。

交付单包PR：完整base/head、git diff --name-status、实际命令/退出码、负例、测试数量/skip原因和未验事项；commit含[skip ci]，本地适用检查通过后自动push本人分支并开PR。由主控精确复审和组合通过后串行自动合main，不需再申请用户许可。不得自行合并，或冒称全量agent-guards/云CI/真实浏览器/真实科学运行通过。结构台账仅主控写15号。

## 最低检查命令

新增测试文件由本包实现后再执行；下列是要求，不是已通过声明。私有Prisma client与隔离DATABASE_URL须先准备好。

- `node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/run-timeline-client.test.ts tests/agent-events-resume.test.ts`
- `node node_modules/typescript/bin/tsc --noEmit --incremental false`

浏览器/React生命周期验收：优先复用已交付browser-evidence.mjs和本机浏览器；必要时按用户授权在独立测试目录安装固定版本Playwright/React测试依赖，记录最终可重复的启动与目标脚本命令。不得只交SSR截图或纯函数断言。外发发送器/付费LLM禁用，模型响应如为stub须注明。
