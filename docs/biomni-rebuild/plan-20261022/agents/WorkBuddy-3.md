# WorkBuddy-3 / WB-COMBINATION-10R：更新旧组合结论并复验矩阵数据库隔离

2026-10-23 / V3.4。assigned_awaiting_ack，不因任务发布记为running。

第一阶段base `ed056cc961ba94f975a2489fcceba8eac9dce804`；分支 `workbuddy/bioagent-organization-matrix-isolation-20261023`；关联证据PR #243（代码修复PR尚未创建，不能向243混代码）。本轮交付 #243 head `00b3d42335645966f1bed3d1d9e5851c5d575eae` 已登记待复审，不能替代本包前置。WB3代码修正目标main，证据243保持纯文档；WB1/2子PR保留现有堆叠base直到主控放行。

## 任务与验收

1. 243为00b3d423纯证据包。历史失败结论保留并标明当时232=8316a37e；不得继续把它当当前main事实。当前已合232 headfb6e4867d1f74021953b92df93e5fc6a754bb81b，238 headf728565f74f7da5641c16d7aa300c4e22412d82f；693c956e合后tree9a9c6398e476de687279c1a82550ae83d2eaa248经独立验证。

2. 新复验基线固定main ed056cc961ba94f975a2489fcceba8eac9dce804（后续若main移动先回执新精确SHA，不能只写main/latest）。四项源码覆盖已由主控确认，不重做SQL门禁或账务功能。只更新243证据的时间、输入heads、source状态与已/未实跑范围。

3. 针对243报告的授权矩阵继承DATABASE_URL失败，先用合成sentinel临时库复验当前main：在导入前设置绝对临时URL，断言继承DB字节/目录不变。此项是新隔离疑点验证，不重复主控已完成的普通50项回归；若无法复现诚实记当前范围通过。

4. 确实复现才在另一个main基线小分支修本矩阵test的导入/URL隔离及明确新harness，禁止改生产auth/usage/审计/schema来迁就测试。纯证据243不得混入test源码；代码修正单独PR并由主控合，再更新243证据。分阶段一身份只写一任务。

## 独占文件

- `tests/organization-authorization-matrix.test.ts`
- `scripts/check-organization-matrix-isolation.py`
- `docs/biomni-rebuild/evidence/v31-repair-20261023/workbuddy-3/`
- `docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-3/`

## 执行规则

先回执owner/task/绝对worktree路径/完整base SHA/分支/文件锁。你不是独自在仓库，不reset/clean覆盖他人，不强推他人提交。一个身份同时只写一阶段；跨PR按任务书检查点串行，不能把互不相关修正混一个PR。已交付head冻结，开始修正时明确patch-start；不得追逐远端latest。

只用已安装工具，不自动下载依赖、字体、浏览器、运行时。遵守仓库AGENTS及相关Next文档；不改生产数据库/HPC/真实资金/付费模型。Prisma生成目录私有，临时DATABASE_URL先于动态import绑定，保留sentinel哈希与目录对照。

本地实际运行适用检查后可自动push本人任务分支，提交信息含[skip ci]；合main由主控精确复审/组合通过后串行自动处理，不需再次申请用户确认。不冒充云端CI通过，不把SSR/mock/合成数据视为真实浏览器/科学/生产验收。交付完整head、文件清单、命令/退出码、原始证据及未验项。15号与42配置由主控唯一写入。

## 隔离证明责任边界

外部harness创建合成sentinel库A，将DATABASE_URL=A原样传给矩阵子进程；由被测矩阵自身创建测试库B，并在导入Prisma及生产单例前切换到B。harness不得替矩阵预先设置B来掩盖缺陷。断言A文件字节和目录均不变、矩阵本身通过；确有失败才在新main测试修正分支处理，证据243只接文档。
