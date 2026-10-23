> **45号覆盖发布规则：本地检查通过后可自动push任务分支，提交加[skip ci]；合main由主控审查后串行自动执行。**

# WorkBuddy-5 / WB-SSE-08：持久事件SSE寿命与背压收口

2026-10-23 / V3.1。状态 assigned_awaiting_ack；未收到回执不记running。

patch-start：`42ca86f4e38fd08a06f0ebb0f271e7e88f09ff5f`；分支 `workbuddy/bioagent-run-events-main-20261023`；目标 `main`。来源候选 #227：`9f206d789772f6f1a1f7bca0ba3d8a4848aa71f2`。候选只代表已交付，不代表已验收或已合main。

## 任务与验收

1. 报告233冻结交主控审查；新分支从main精确SHA开始，只移植227这三份实现/测试。不得merge旧对话基线，不改runtime store/worker或Qclaw stream-client。

2. 恢复有界连接寿命和轮询/心跳、批大小、缓冲字节/事件数上限；按desiredSize/消费进度施加背压，禁止慢消费者引起无界enqueue/全量查询或busy loop。

3. 续传以持久事件游标为准，验证Last-Event-ID/query cursor格式和run归属；同时间戳多事件不得漏重。断线时不得把未交付事件推进为已确认；重连可从最后实际消费ID恢复。

4. 鉴权前不泄露事件；断开、超时、终态和权限失效均清理timer/abort监听/轮询。既有会话授权语义不擅自扩权。心跳不伪装业务进展。

5. 本地真实ReadableStream慢读、断开重连、追加事件、持久重启和预算边界验证；记录从客户端可见的事件顺序/ID，不只测纯函数。交新PR草稿，旧227由主控决定替代。

## 独占写入文件

- `src/app/api/agent-runs/[id]/events/route.ts`
- `src/lib/agent/runtime/event-stream.ts`
- `tests/agent-events-resume.test.ts`
- `docs/biomni-rebuild/evidence/wave6-20261023/workbuddy-5/`

## 执行与回执

先回执 owner/task/worktree绝对路径/branch/完整base SHA/文件锁。你不是独自在仓库，禁止reset、clean或覆盖他人改动。一个身份同一时间只写一包；前包已冻结，主控要求退修时先暂停后继包，由主控决定锁迁移。不得自行更新15号或执行配置。

只用已经安装的工具，禁止自动下载依赖/字体/浏览器；不操作生产数据库、真实资金、付费模型、HPC或外部账号。Prisma生成目录必须私有，DATABASE_URL必须绝对临时路径并保留继承库sentinel。遵守仓库AGENTS和相关Next文档。

本地运行适用agent-guards命令，记录精确命令/退出码/运行环境和未验项，不冒充云端CI通过。提交信息包含 `[skip ci]`；禁止自动push/合main。交完整SHA、差异清单、原始证据和未验项，由主控决定推送/开PR/合并。缺前提可做只读核实和测试设计，不伪造交付。
