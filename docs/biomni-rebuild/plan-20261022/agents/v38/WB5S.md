# WB5S — 对话计划到官方 A1 运行时接线

状态 assigned_awaiting_ack；不代表已运行。owner WorkBuddy-5。

代码 base `ed69b479b2dee221a89ad72c3563339f1bdc5dbf`；分支 `workbuddy/bioagent-v38-wb5s-20261024`；PR base main。

目标：消除 routed Biomni tool 只落旧 draft 的断层，复用现有 run/approval/RPC 形成同一批准快照执行链。

独占文件（禁止整目录扩大）：

- `src/lib/agent/engine.ts`
- `src/lib/agent/biomni/registry.ts`
- `src/lib/agent/runtime/session-executor.ts`
- `src/lib/agent/runtime/isolated-session.ts`
- `src/lib/agent/runtime/reference-mounts.ts`
- `src/app/api/agent-runs/route.ts`
- `services/biomni-worker/adapter.ts`
- `services/biomni-worker/worker.ts`
- `tests/approved-a1-proposal-flow.test.ts`
- `docs/biomni-rebuild/evidence/v38-20261024/WB5S/`

验收：

- 沿 engine.dispatchAgentTool → routed registry → 计划/run 建立 → 明确批准 → worker → 既有官方 A1 RPC；不再另造 planner/retriever/executor。
- 知识问答/检查/补信息阶段不得创建运行、冻结或调度；完整参数只创建待批准计划，批准绑定 user/project/run/revision/inputHash，执行不得换参数。
- 保留科学输入、不可用工具、真实只读挂载、来源锁、Linux/计数/进程树门禁。非空引用没有真实 mount 证明仍拒绝，不能靠 helper 字段或 execution:a1 绕过。
- 最小 API 契约保持现有接口，不擅自改 schema/store/auth；如必须变更由主控签发。真实来源缺失如实记录，不将反编译前端当成后台完整源码。

最终集成门禁：WB1S。可以在冻结契约上并行开发；集成验收须主控发布包含前置包的新 SHA，不准自行拼装兄弟分支后宣布完成。

共同规则：申领需回执 owner/绝对 worktree/分支/完整 base SHA/独占文件；不覆盖其他 agent 改动。先读 56/58 总令及 SOURCE.lock。194 官方源文件已逐项核对，不重复搬源码。依赖可按用户授权安装，禁止隐式下载大型模型/数据。仅隔离本地测试，禁止真实 SSH/HPC、生产库、付费模型和外部通知。commit 包含 [skip ci]；允许 push/开 PR，主控精确 SHA 复审后串行合 main。不得提交账号、密码、cookie、数据库或凭据。failed/blocked/pending 必须保留；fixture 不等于真实 A1 或科学结果。
