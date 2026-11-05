# WB5S — 对话计划到官方 A1 运行时接线

状态 assigned_awaiting_ack；不代表已运行。owner WorkBuddy-5。

代码 base `b5118bf22402eb82382bdf1f4c67acb96df94956`；分支 `workbuddy/bioagent-v38-wb5s-20261024`；PR base main。

目标：主控 #271 已交付对话/工具 A1 proposal 与明确批准桥。只继续批准输入 staging 与真实隔离 worker 接线，不重复 engine/registry/API proposal 工作。

独占文件（禁止整目录扩大）：

- `src/lib/agent/runtime/session-executor.ts`
- `src/lib/agent/runtime/isolated-session.ts`
- `src/lib/agent/runtime/reference-mounts.ts`
- `services/biomni-worker/adapter.ts`
- `services/biomni-worker/worker.ts`
- `docs/biomni-rebuild/evidence/v38-20261024/WB5S/`

验收：

- 沿 engine.dispatchAgentTool → routed registry → 计划/run 建立 → 明确批准 → worker → 既有官方 A1 RPC；不再另造 planner/retriever/executor。
- 知识问答/检查/补信息阶段不得创建运行、冻结或调度；完整参数只创建待批准计划，批准绑定 user/project/run/revision/inputHash，执行不得换参数。
- 保留科学输入、不可用工具、真实只读挂载、来源锁、Linux/计数/进程树门禁。非空引用没有真实 mount 证明仍拒绝，不能靠 helper 字段或 execution:a1 绕过。
- 最小 API 契约保持现有接口，不擅自改 schema/store/auth；如必须变更由主控签发。真实来源缺失如实记录，不将反编译前端当成后台完整源码。

最终集成门禁：WB1S。可以在冻结契约上并行开发；集成验收须主控发布包含前置包的新 SHA，不准自行拼装兄弟分支后宣布完成。

共同规则：申领需回执 owner/绝对 worktree/分支/完整 base SHA/独占文件；不覆盖其他 agent 改动。先读 60/62 源码优先总令及 SOURCE.lock。194 官方源文件已逐项核对，不重复搬源码。依赖可按用户授权安装，禁止隐式下载大型模型/数据。仅隔离本地测试，禁止真实 SSH/HPC、生产库、付费模型和外部通知。commit 包含 [skip ci]；允许 push/开 PR，主控精确 SHA 复审后串行合 main。不得提交账号、密码、cookie、数据库或凭据。failed/blocked/pending 必须保留；fixture 不等于真实 A1 或科学结果。

主控增量收口：#271 已合入。禁止修改 engine.ts、registry.ts、a1-proposal.ts、chat-confirm.ts、批准/锁定 route 或重做 approved-a1-proposal-flow 测试。新增独占测试 `tests/approved-a1-input-staging.test.ts`。

剩余验收：从批准快照中的 inputFileIds 出发，服务端绑定 owner/project/run/revision/hash，以真实字节 staging 到隔离 A1 的项目私有目录；读取前后复核大小/hash，拒绝跨 owner、符号/硬链接替换、超预算、缺失和重复 ID。A1 所见文件必须匹配批准内容，不得只把文件名写进 prompt 当已挂载。沿现有 RPC 接线，不新增另一个 executor。没有真实 Linux/挂载证明时标 blocked；保留参考库非空引用 fail-closed。接口若必须扩展，先交最小协议 diff 给主控签发，不得偷偷放宽旧协议。

V3.9 增量：以本任务新 base 为准，复用已合 #271/#273。官方工具目录224项、退火原协议和提案入口已接入，不重复写 catalog/planner。官方 A1 内的 ToolRetriever 负责实际工具选择，禁止另写关键词路由冒充它。当前仍等真实申领回执，不能从任务书推断已运行。
