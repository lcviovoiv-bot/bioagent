> **45号覆盖发布规则：本地检查通过后可自动push任务分支，提交加[skip ci]；合main由主控审查后串行自动执行。**

# WorkBuddy-4 / WB-ZIP-08：真实产物ZIP总体预算收口

2026-10-23 / V3.1。状态 assigned_awaiting_ack；未收到回执不记running。

patch-start：`42ca86f4e38fd08a06f0ebb0f271e7e88f09ff5f`；分支 `workbuddy/bioagent-artifact-archive-main-20261023`；目标 `main`。来源候选 #225：`0007049e31602f94b88a6e20cab17a2e11db2aff`。候选只代表已交付，不代表已验收或已合main。

## 任务与验收

1. 账务232冻结交主控审查，不再并行写。新分支从main精确SHA开始，只移植225这三份实现/测试文件；不merge旧对话基线。核对当前artifact读取合同，缺依赖报告主控，不拷贝runtime store/billing或schema。

2. 修已登记的ZIP元数据无界预算：数量、文件名/额外字段/central directory、聚合字节和读取并发均有上限，在分配和读字节前拒绝。仅单文件上限不等于归档总预算。保持有效ZIP和合法空/零字节语义。

3. owner/project/run/revision由服务器校验；路径名拒绝zip-slip、绝对路径、重复/冲突文件名；必须验证实际产物bytes/hash，不凭metadata宣称verified。

4. 覆盖大量零字节/微小文件与超长名称、临界/越界、损坏hash、跨owner、取消/客户端断开；确认错误/预算超限不读越界文件、不留下长连接/文件句柄。

5. 使用已有ZIP实现和已安装工具，不新增压缩依赖。交新PR草稿正文；旧225由主控确认替代后处理，不自行关闭。

## 独占写入文件

- `src/app/api/agent-runs/[id]/artifacts/archive/route.ts`
- `src/lib/agent/runtime/artifact-archive.ts`
- `tests/agent-artifact-archive.test.ts`
- `docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-4/`

## 执行与回执

先回执 owner/task/worktree绝对路径/branch/完整base SHA/文件锁。你不是独自在仓库，禁止reset、clean或覆盖他人改动。一个身份同一时间只写一包；前包已冻结，主控要求退修时先暂停后继包，由主控决定锁迁移。不得自行更新15号或执行配置。

只用已经安装的工具，禁止自动下载依赖/字体/浏览器；不操作生产数据库、真实资金、付费模型、HPC或外部账号。Prisma生成目录必须私有，DATABASE_URL必须绝对临时路径并保留继承库sentinel。遵守仓库AGENTS和相关Next文档。

本地运行适用agent-guards命令，记录精确命令/退出码/运行环境和未验项，不冒充云端CI通过。提交信息包含 `[skip ci]`；禁止自动push/合main。交完整SHA、差异清单、原始证据和未验项，由主控决定推送/开PR/合并。缺前提可做只读核实和测试设计，不伪造交付。
