# WB3S — TS 账务并发与冻结镜像恢复

状态 assigned_awaiting_ack；不代表已运行。owner WorkBuddy-3。

代码 base `b5118bf22402eb82382bdf1f4c67acb96df94956`；分支 `workbuddy/bioagent-v38-wb3s-20261024`；PR base main。

目标：修复已发现的本地镜像唯一冲突补偿释放风险，并贯通 response-loss 后同一财务身份的恢复。

独占文件（禁止整目录扩大）：

- `src/lib/agent/runtime/billing.ts`
- `src/lib/billing/plan-confirm-freeze.ts`
- `tests/go-authoritative-caller-matrix.test.ts`
- `tests/agent-runtime-billing.test.ts`
- `tests/agent-runtime-reconcile.test.ts`
- `docs/biomni-rebuild/evidence/v38-20261024/WB3S/`

验收：

- 两个调用先后取得同一远端 bill 后，本地唯一冲突必须验证 owner/job/authority/canonical input 并复用镜像；不得释放另一调用已使用的冻结。
- 样本数、单价、CPU/内存/时间、org、owner、project、run、plan 变更都拒绝；包括已有 bill 快捷返回。旧无 fingerprint 记录明确 fail closed。
- 未知远端结果不可猜测失败、退款或重投；测试不得删除 Job 造恢复，不得改 production db.ts 偷换连接。与 WB4S 最终真实 Go HTTP 组合验收。

最终集成门禁：WB4S。可以在冻结契约上并行开发；集成验收须主控发布包含前置包的新 SHA，不准自行拼装兄弟分支后宣布完成。

共同规则：申领需回执 owner/绝对 worktree/分支/完整 base SHA/独占文件；不覆盖其他 agent 改动。先读 60/62 源码优先总令及 SOURCE.lock。194 官方源文件已逐项核对，不重复搬源码。依赖可按用户授权安装，禁止隐式下载大型模型/数据。仅隔离本地测试，禁止真实 SSH/HPC、生产库、付费模型和外部通知。commit 包含 [skip ci]；允许 push/开 PR，主控精确 SHA 复审后串行合 main。不得提交账号、密码、cookie、数据库或凭据。failed/blocked/pending 必须保留；fixture 不等于真实 A1 或科学结果。

V3.9 增量：以本任务新 base 为准，复用已合 #271/#273。官方工具目录224项、退火原协议和提案入口已接入，不重复写 catalog/planner。官方 A1 内的 ToolRetriever 负责实际工具选择，禁止另写关键词路由冒充它。当前仍等真实申领回执，不能从任务书推断已运行。
