# WorkBuddy-5 / WB-SSE-10R：修SSE死等期限、单帧预算及重复交付

2026-10-23 / V3.4。assigned_awaiting_ack，不因任务发布记为running。

第一阶段base `1ae13e1c2c89a2e3b5171a0ed8b7d55f5883780d`；分支 `workbuddy/bioagent-run-events-main-20261023`；原/关联PR #245。本轮交付 #245 head `1ae13e1c2c89a2e3b5171a0ed8b7d55f5883780d` 已登记待复审，不能替代本包前置。WB3代码修正目标main，证据243保持纯文档；WB1/2子PR保留现有堆叠base直到主控放行。

## 任务与验收

1. 本轮P1优先：先修245 head1ae13e1c。233数据库读取前预算退修仍登记待办，暂不同时写报告分支；SSE通过主控复审后才切回233。

2. 25秒期限须能主动abort并唤醒阻塞buffer.push/take，不能只在循环入口比较时间；客户端不读取/队列满/DB查询未返回也应及时释放连接、timer、监听与轮询。补可控时钟或真实短期限慢读测试。

3. 空缓冲不能无条件接受超大frame。单帧字节限额及序列化/入队前总体预算须落实；超限事件的拒绝/关闭/续传语义明确，不能静默跳过持久事件并推进cursor。

4. push先入队又直接resolve等待taker而未移出队列，导致同帧重复。修队列与交付计数，只交一次，并补先等待take再push、连续等待、close/abort与预算归零负例。

5. 保留鉴权/run cursor绑定、Last-Event-ID/同时间戳顺序、断开重连最后真实交付ID。测试真正ReadableStream慢读与断开，无需改worker/store/前端stream-client。

## 独占文件

- `src/app/api/agent-runs/[id]/events/route.ts`
- `src/lib/agent/runtime/event-stream.ts`
- `tests/agent-events-resume.test.ts`
- `docs/biomni-rebuild/evidence/v31-repair-20261023/workbuddy-5/`

## 执行规则

先回执owner/task/绝对worktree路径/完整base SHA/分支/文件锁。你不是独自在仓库，不reset/clean覆盖他人，不强推他人提交。一个身份同时只写一阶段；跨PR按任务书检查点串行，不能把互不相关修正混一个PR。已交付head冻结，开始修正时明确patch-start；不得追逐远端latest。

只用已安装工具，不自动下载依赖、字体、浏览器、运行时。遵守仓库AGENTS及相关Next文档；不改生产数据库/HPC/真实资金/付费模型。Prisma生成目录私有，临时DATABASE_URL先于动态import绑定，保留sentinel哈希与目录对照。

本地实际运行适用检查后可自动push本人任务分支，提交信息含[skip ci]；合main由主控精确复审/组合通过后串行自动处理，不需再次申请用户确认。不冒充云端CI通过，不把SSR/mock/合成数据视为真实浏览器/科学/生产验收。交付完整head、文件清单、命令/退出码、原始证据及未验项。15号与42配置由主控唯一写入。

## 阶段及底层能力边界

245通过后，必须由主控重新签发233完整patch-start和report三文件独占锁，才可切回233；本任务不授权写report文件。deadline要求HTTP流及其timer/waiter在上限内释放，不能因为数据库Promise未返回而挂住流。若现有Prisma底层查询没有取消能力，明确记录该未取消查询的边界并忽略迟到结果，不声称SQL已取消，不越锁改runtime/engine。
