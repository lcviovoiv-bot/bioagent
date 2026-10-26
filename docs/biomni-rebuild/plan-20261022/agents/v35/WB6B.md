V3.6 主控更新（2026-10-24）：本包已独立复审并合入 main，不要重复实施。

集成代码基线 `47a3fddc0f9975cdddfd307bff68a2fdf88e17e4`，参见[本轮收口与放行](../../52_四包后继放行与收口.md)。以下 V3.5 原始范围与验收约束继续有效；其中旧基线/排队状态仅为历史。

# WB6B / WorkBuddy-6：天河smoke提交未知与生命周期

V3.5 / 2026-10-23。状态只在15号登记。

基线main `67553d5183a18710f713d6b20aea49c08f604c03`。本包排队：依赖 WB6A；主控集成并重签完整SHA后才能开始写入。

建议分支 `workbuddy/bioagent-v35-wb6b-20261023`；目标main。

## 目标与范围

Tianhe smoke 提交语义 / 生命周期，本地 fake SSH

现有入口：scripts/tianhe-yh-smoke.ts 默认 probe；TIANHE_SMOKE_SUBMIT=1 分支会调用 yhbatch，注释目前称 dry submit，并在 /tmp 写脚本。scripts/tianhe-yh-smoke.sh 用 npx tsx。tests/hpc-smoke.test.ts 是另一组 stub 测试，不覆盖此 Tianhe 脚本。

只针对tianhe-yh-smoke.ts这一路径。旧scripts/hpc-smoke/smoke_success.sh终态/bytes/hash/persist已在main，不重复返工。默认probe不yhbatch；显式submit不能叫dry；保存本地唯一run状态，提交成功但SSH回包丢失→submission_unknown，禁止自动重投；明确失败非0，jobid须校验。用fake SSH验证脚本创建/调度读取时序与清理，不能yhbatch刚返回便删除尚未spool的脚本；无法证明安全删除则保留可追溯路径说明。shell包装用明确已安装tsx入口。严禁真实HPC_HOST、实际ssh别名、调度提交和密钥读取。

## 唯一允许修改的文件

- `scripts/tianhe-yh-smoke.ts`
- `scripts/tianhe-yh-smoke.sh`
- `tests/tianhe-yh-smoke.test.ts`
- `tests/fixtures/v35-tianhe-smoke/`
- `docs/biomni-rebuild/evidence/v35-20261023/WB6B/`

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

- `node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/tianhe-yh-smoke.test.ts`
- `node node_modules/typescript/bin/tsc --noEmit --incremental false`
