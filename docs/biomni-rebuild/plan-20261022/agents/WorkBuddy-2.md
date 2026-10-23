> **45号覆盖发布规则：本地检查通过后可自动push任务分支，提交加[skip ci]；合main由主控审查后串行自动执行。**

# WorkBuddy-2 / WB-ADMIN-BROWSER-08：后台真实浏览器与参考库交互验收

2026-10-23 / V3.1。状态 assigned_awaiting_ack；未收到回执不记running。

patch-start：`aaff016baff4d5f0ace137db5740e8735a246c2d`；分支 `workbuddy/bioagent-admin-browser-20261023`；目标 `workbuddy/bioagent-reference-admin-ui-20261023`。来源候选 #235：`aaff016baff4d5f0ace137db5740e8735a246c2d`。候选只代表已交付，不代表已验收或已合main。

## 任务与验收

1. 前一包父228与子235源实现已交付，本包只补真正尚缺的浏览器验收及由此复现的最小UI缺陷，不重新实现形状守卫/8字段投影。先证明父5c4d0f7d59f178791597d2cecb071e7bf3b912df为子祖先；不符则回报。

2. 在普通入口→resources→普通入口间反复导航，实际执行effects，检查hook顺序、网络请求、显式version/hash详情可达、刷新后状态、错误与无数据。不能把SSR截图当详情fetch执行。

3. 桌面与390宽覆盖搜索、分页、CSV、统计window语义、dailyLimitFen=null；账户失效/403/乱序/切入口时清除旧私有数据与detail，不让旧请求回填。

4. 用本地隔离fixture与真实API响应8字段合同联调；仅模拟网络的测试明确标为mock。不得恢复source.uri/ownerScope/hostDirectory等敏感字段，不碰后端28入口权限或schema。

5. 提供准确浏览器、版本、入口、动作、截图路径和console/network结果；浏览器缺失则登记阻塞，不自动安装。若无缺陷只交证据，不为了凑提交修改业务源码。

## 独占写入文件

- `src/components/admin/admin-console.tsx`
- `src/components/admin/reference-console.tsx`
- `src/lib/ops/biomni/admin-navigation.ts`
- `src/components/admin/admin-shell.tsx`
- `tests/admin-metric-window.test.tsx`
- `tests/reference-console.test.tsx`
- `docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-2/`

## 执行与回执

先回执 owner/task/worktree绝对路径/branch/完整base SHA/文件锁。你不是独自在仓库，禁止reset、clean或覆盖他人改动。一个身份同一时间只写一包；前包已冻结，主控要求退修时先暂停后继包，由主控决定锁迁移。不得自行更新15号或执行配置。

只用已经安装的工具，禁止自动下载依赖/字体/浏览器；不操作生产数据库、真实资金、付费模型、HPC或外部账号。Prisma生成目录必须私有，DATABASE_URL必须绝对临时路径并保留继承库sentinel。遵守仓库AGENTS和相关Next文档。

本地运行适用agent-guards命令，记录精确命令/退出码/运行环境和未验项，不冒充云端CI通过。提交信息包含 `[skip ci]`；禁止自动push/合main。交完整SHA、差异清单、原始证据和未验项，由主控决定推送/开PR/合并。缺前提可做只读核实和测试设计，不伪造交付。

## 补充硬性启动条件

冻结 #235 head aaff016baff4d5f0ace137db5740e8735a246c2d供复审。改用新子分支 workbuddy/bioagent-admin-browser-20261023，目标 workbuddy/bioagent-reference-admin-ui-20261023；不得覆盖原 #235 待审head。先验收冻结版本，缺陷修正在子分支，前后证据分别保留。
