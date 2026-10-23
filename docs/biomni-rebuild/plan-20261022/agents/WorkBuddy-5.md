# WorkBuddy-5 / WB-REPORT-09R：报告数据库读取前总体预算

2026-10-23 / V3.3。46号独立复审退修，取代本owner此前新包；未收到申领回执不记running。

base `1aa058e70c9571c9ea0188f4f16f15805557ccd9`；原PR #233，分支 `workbuddy/bioagent-run-report-20261023`。

1. 暂停V3.1 SSE包，先在233head1aa058e70c9571c9ea0188f4f16f15805557ccd9补最小预算修正，不混SSE源码。

2. 现有事件/metadata字符限额在Prisma findMany返回后检查，不能限制DB传输和内存。应在读取大列之前进行DB端长度/预算裁定或有界投影与逐条获取；不可依赖未合入的store写入限制。

3. 合成8MiB单事件和超大artifact metadata验证：当maxEventPayloadChars很小时，不应先materialize完整大字符串；记录查询投影/读取字节和实际省略原因。不能仅断言最终报告payloadOversize。

4. 保留origin白名单、owner/project/run/revision/hash关系和已有总量截断游标/捕获时间语义。预算拒绝或省略不能谎称完整/verified，不改store/schema/worker。

## 独占文件

- `src/lib/agent/runtime/run-report.ts`
- `src/app/api/agent-runs/[id]/report/route.ts`
- `tests/agent-run-report.test.ts`
- `docs/biomni-rebuild/evidence/review-v30-20261023/workbuddy-5/`

先回执worktree绝对路径/完整base/文件锁。你不是独自在仓库，不覆盖他人；一身份只写一包。不自动下载依赖/运行时/浏览器，不操作生产/HPC/资金/付费模型。Prisma必须私有，临时DB保留sentinel。适用本地检查通过可自动push，所有提交加[skip ci]，回执完整SHA/命令/退出码/未验项；合main由主控串行自动处理。不得自行修改15/42台账；缺共享文件权限报告主控，不越锁。
