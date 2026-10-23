# WorkBuddy-4 / WB-ZIP-10R：修ZIP manifest字段预算漏算

2026-10-23 / V3.4。assigned_awaiting_ack，不因任务发布记为running。

第一阶段base `451dcb788ad8e6c860d582f90f3a6d0c7aeb2cc8`；分支 `workbuddy/bioagent-artifact-archive-main-20261023`；原/关联PR #244。本轮交付 #244 head `451dcb788ad8e6c860d582f90f3a6d0c7aeb2cc8` 已登记待复审，不能替代本包前置。WB3代码修正目标main，证据243保持纯文档；WB1/2子PR保留现有堆叠base直到主控放行。

## 任务与验收

1. 继续244 head451dcb78原分支，保留已有数量/central directory/bytes预算，不重做ZIP。确认反例：第一阶段只计名称和固定开销，却将无界mediaType加入manifest，使32KiB预留不成立。

2. 在读任何产物bytes前，对所有写入manifest的动态字段做类型/UTF-8字节限额与聚合预算，不能只限制JS字符数或单字段。对可变worker metadata采用实际投影，不能依赖TS类型断言。

3. 补超长mediaType、多字节Unicode、多条小文件累计越界、预算临界负例；用storage read计数证明拒绝先于字节读取，并用真实ZIP解析证明允许范围内有效、hash/owner/run/revision不变。

4. 资源预算与实际文件名/manifest序列化一致；不新增压缩依赖、不改runtime storage/worker/schema/报告233，不为测试调用真实产物或生产目录。

## 独占文件

- `src/app/api/agent-runs/[id]/artifacts/archive/route.ts`
- `src/lib/agent/runtime/artifact-archive.ts`
- `tests/agent-artifact-archive.test.ts`
- `docs/biomni-rebuild/evidence/v31-repair-20261023/workbuddy-4/`

## 执行规则

先回执owner/task/绝对worktree路径/完整base SHA/分支/文件锁。你不是独自在仓库，不reset/clean覆盖他人，不强推他人提交。一个身份同时只写一阶段；跨PR按任务书检查点串行，不能把互不相关修正混一个PR。已交付head冻结，开始修正时明确patch-start；不得追逐远端latest。

只用已安装工具，不自动下载依赖、字体、浏览器、运行时。遵守仓库AGENTS及相关Next文档；不改生产数据库/HPC/真实资金/付费模型。Prisma生成目录私有，临时DATABASE_URL先于动态import绑定，保留sentinel哈希与目录对照。

本地实际运行适用检查后可自动push本人任务分支，提交信息含[skip ci]；合main由主控精确复审/组合通过后串行自动处理，不需再次申请用户确认。不冒充云端CI通过，不把SSR/mock/合成数据视为真实浏览器/科学/生产验收。交付完整head、文件清单、命令/退出码、原始证据及未验项。15号与42配置由主控唯一写入。
