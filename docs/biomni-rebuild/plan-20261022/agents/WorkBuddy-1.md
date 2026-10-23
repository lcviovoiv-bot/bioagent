# WorkBuddy-1 / WB-DIALOGUE-09R：恢复并发与跨轮卡片清理修正

2026-10-23 / V3.3。46号独立复审退修，取代本owner此前新包；未收到申领回执不记running。

base `8f0e530e4775bbda51b16663d8687f3605187065`；原PR #230，分支 `workbuddy/bioagent-dialogue-recovery-20261023`。

1. 暂停V3.1真实UI新包，先在230冻结head8f0e530e4775bbda51b16663d8687f3605187065追加最小修正；不同时写UI。

2. null-plan绑定CAS loser必须重新读取数据库，只接受同user+同conversation已成功绑定；foreign/missing/跨会话仍失败。用真实并发retry负例验证两方返回相同submitted结果，不重复模型/计划/账单。

3. 恢复旧卡A不得supersede后来正常turn新建的pending卡B。清理范围由持久assistant结果的可信generation/边界决定，不能按当前所有pending扫除；同时间戳需稳定tie-break，不只时间近似。

4. 分别复现新卡B在A持久结果之后产生、双retry争抢未绑定plan、清理/CAS前后故障。保留所有owner/project/card/submission/hash绑定与JSON/SSE/GET一致性。未明副作用保持processing。

## 独占文件

- `src/lib/agent/clarification-recovery.ts`
- `src/lib/agent/clarification-state.ts`
- `tests/clarification-recovery.test.ts`
- `tests/chat-clarification-api.test.ts`
- `docs/biomni-rebuild/evidence/review-v30-20261023/workbuddy-1/`

先回执worktree绝对路径/完整base/文件锁。你不是独自在仓库，不覆盖他人；一身份只写一包。不自动下载依赖/运行时/浏览器，不操作生产/HPC/资金/付费模型。Prisma必须私有，临时DB保留sentinel。适用本地检查通过可自动push，所有提交加[skip ci]，回执完整SHA/命令/退出码/未验项；合main由主控串行自动处理。不得自行修改15/42台账；缺共享文件权限报告主控，不越锁。
