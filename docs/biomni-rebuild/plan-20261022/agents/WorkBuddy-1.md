# WorkBuddy-1 / WB-DIALOGUE-10R：先修恢复父包，再同步真实工作台

2026-10-23 / V3.4。assigned_awaiting_ack，不因任务发布记为running。

第一阶段base `8f0e530e4775bbda51b16663d8687f3605187065`；分支 `workbuddy/bioagent-dialogue-recovery-20261023`；原/关联PR #230。本轮交付 #241 head `8727902a2ff92bd6dc6a94897abde325ddea605a` 已登记待复审，不能替代本包前置。WB3代码修正目标main，证据243保持纯文档；WB1/2子PR保留现有堆叠base直到主控放行。

## 任务与验收

1. 原230仍为8f0e530e，V3.0两项退修未交付。先在230原分支修null-plan绑定CAS：loser回读实际row，只接受同owner+同conversation的成功winner；外用户/跨会话仍拒绝。并发恢复只能调用一次模型/起草/账务。

2. 修旧卡恢复的跨轮清理：结果持久化后新turn生成的pending卡不能被旧recovery supersede；使用持久generation/精确cardIDs/稳定序，不靠模糊时间。补同时间戳、CAS前后故障和新卡B仍可回答的实际入口负例。

3. 父补丁完整SHA交主控复审后才同步到241（8727902a），顺序写同一任务，禁止并行两分支。保留241已做真实ChatView接线，不重做UI；按新父SHA复验GET/JSON提交、切会话/重载/乱序/重复提交与桌面/390浏览器。

4. 禁止改auth/schema/共享clarification-contract/旧Qclaw组件或stream-client。两个检查点分别交完整base/head/命令/证据，不以UI提交显示成功替代父恢复完整性。

## 独占文件

- `src/lib/agent/clarification-recovery.ts`
- `src/lib/agent/clarification-state.ts`
- `tests/clarification-recovery.test.ts`
- `tests/chat-clarification-api.test.ts`
- `src/components/workbench/biomni/BiomniWorkbench.tsx`
- `tests/biomni-active-clarification.test.tsx`
- `docs/biomni-rebuild/evidence/v31-repair-20261023/workbuddy-1/`

## 执行规则

先回执owner/task/绝对worktree路径/完整base SHA/分支/文件锁。你不是独自在仓库，不reset/clean覆盖他人，不强推他人提交。一个身份同时只写一阶段；跨PR按任务书检查点串行，不能把互不相关修正混一个PR。已交付head冻结，开始修正时明确patch-start；不得追逐远端latest。

只用已安装工具，不自动下载依赖、字体、浏览器、运行时。遵守仓库AGENTS及相关Next文档；不改生产数据库/HPC/真实资金/付费模型。Prisma生成目录私有，临时DATABASE_URL先于动态import绑定，保留sentinel哈希与目录对照。

本地实际运行适用检查后可自动push本人任务分支，提交信息含[skip ci]；合main由主控精确复审/组合通过后串行自动处理，不需再次申请用户确认。不冒充云端CI通过，不把SSR/mock/合成数据视为真实浏览器/科学/生产验收。交付完整head、文件清单、命令/退出码、原始证据及未验项。15号与42配置由主控唯一写入。
