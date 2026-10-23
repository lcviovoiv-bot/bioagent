> **45号覆盖发布规则：本地检查通过后可自动push任务分支，提交加[skip ci]；合main由主控审查后串行自动执行。**

# WorkBuddy-3 / WB-COMBINATION-08：组织审计与账务候选组合验证

2026-10-23 / V3.1。状态 assigned_awaiting_ack；未收到回执不记running。

patch-start：`42ca86f4e38fd08a06f0ebb0f271e7e88f09ff5f`；分支 `workbuddy/bioagent-combination-evidence-20261023`；目标 `main`。来源候选 #238：`f728565f74f7da5641c16d7aa300c4e22412d82f`。候选只代表已交付，不代表已验收或已合main。

## 任务与验收

1. 本包为验证包，仅可提交证据。冻结231=689260dec55ad6c17fa395c27c844e624dea78a4、238=f728565f74f7da5641c16d7aa300c4e22412d82f、232=8316a37e4a513b0f906068c8191fea9b191467fd；从main精确SHA创建临时验证工作树，以明确提交范围组合候选。不得改他人分支或擅自消解生产源码冲突。

2. 不要把旧212全分支合到main。检查232是否完整覆盖主控baa059653f4565a610752bb2ce6c05032ad2d967的完整SQL/逐连接校验，以及夹具顺序排空和手机号唯一性；独立提交语义相同可以接受，不要求SHA成为祖先。

3. 在私有Prisma生成目录和临时SQLite上复跑既有组织隔离、授权矩阵、真实approval/billing链、资源迁移与tsc；记录组合提交顺序、精确树SHA、命令/退出码/继承库sentinel。不得复制共享node_modules里Prisma生成产物后写共享目录。

4. 重点查跨包问题：scoped API角色/审计失败、revocation、钱包/组织预留只释放一次、unknown状态与DDL fail-closed；不复制新增一套87项同义测试。不人为手写最终状态令用例通过。

5. 有冲突就报告路径、两侧SHA和最小建议；验证树中不修改生产源掩盖冲突。结论按通过/失败/未验分项，不能将组合绿等同生产或全部改造完成。

## 独占写入文件

- `docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-3/`

## 执行与回执

先回执 owner/task/worktree绝对路径/branch/完整base SHA/文件锁。你不是独自在仓库，禁止reset、clean或覆盖他人改动。一个身份同一时间只写一包；前包已冻结，主控要求退修时先暂停后继包，由主控决定锁迁移。不得自行更新15号或执行配置。

只用已经安装的工具，禁止自动下载依赖/字体/浏览器；不操作生产数据库、真实资金、付费模型、HPC或外部账号。Prisma生成目录必须私有，DATABASE_URL必须绝对临时路径并保留继承库sentinel。遵守仓库AGENTS和相关Next文档。

本地运行适用agent-guards命令，记录精确命令/退出码/运行环境和未验项，不冒充云端CI通过。提交信息包含 `[skip ci]`；禁止自动push/合main。交完整SHA、差异清单、原始证据和未验项，由主控决定推送/开PR/合并。缺前提可做只读核实和测试设计，不伪造交付。

## 补充硬性启动条件

精确组合顺序：从 main 42ca86f4e38fd08a06f0ebb0f271e7e88f09ff5f 创建临时验证分支；git merge --no-ff f728565f74f7da5641c16d7aa300c4e22412d82f（已含231父包）；无冲突才 merge --no-ff 8316a37e4a513b0f906068c8191fea9b191467fd。两次本地合并提交均加[skip ci]。冲突立即停止并交主控裁定，不自行解生产代码冲突。证据提交分支另从main精确SHA建立，仅放证据；临时组合树不推送。
