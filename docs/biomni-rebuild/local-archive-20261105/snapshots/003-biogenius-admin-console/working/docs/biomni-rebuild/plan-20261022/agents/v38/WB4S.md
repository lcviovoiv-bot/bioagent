# WB4S — Go 账本冻结与结算交错

状态 assigned_awaiting_ack；不代表已运行。owner WorkBuddy-4。

代码 base `b5118bf22402eb82382bdf1f4c67acb96df94956`；分支 `workbuddy/bioagent-v38-wb4s-20261024`；PR base main。

目标：在现有 insert-first 和请求指纹基础上验证并修复真实事务并发交错，保留原有 plan-confirm 财务语义。

独占文件（禁止整目录扩大）：

- `control/internal/billing/`
- `control/internal/jobs/job_test.go`
- `tests/go-ledger-contract/`
- `docs/biomni-rebuild/evidence/v38-20261024/WB4S/`

验收：

- 独占临时 PostgreSQL：并发首次冻结、重放与 settle/forfeit 交错、跨 owner、同金额不同请求、断连接回包丢失。断言钱包金额守恒与 bill/ledger 精确行数。
- 不得将 FreezeAmount 一律改 insert-first：它与 plan_confirms 行锁及错误状态提交语义不同，必须证明无 ghost bill。
- 所有旧/新数据库变量显式指向同一新建实例，缺配置拒绝或明确 skip，禁止默认本地开发库回退；失败也关闭自己创建的 cluster。

最终集成门禁：无前置包。可以在冻结契约上并行开发；集成验收须主控发布包含前置包的新 SHA，不准自行拼装兄弟分支后宣布完成。

共同规则：申领需回执 owner/绝对 worktree/分支/完整 base SHA/独占文件；不覆盖其他 agent 改动。先读 60/62 源码优先总令及 SOURCE.lock。194 官方源文件已逐项核对，不重复搬源码。依赖可按用户授权安装，禁止隐式下载大型模型/数据。仅隔离本地测试，禁止真实 SSH/HPC、生产库、付费模型和外部通知。commit 包含 [skip ci]；允许 push/开 PR，主控精确 SHA 复审后串行合 main。不得提交账号、密码、cookie、数据库或凭据。failed/blocked/pending 必须保留；fixture 不等于真实 A1 或科学结果。

V3.9 增量：以本任务新 base 为准，复用已合 #271/#273。官方工具目录224项、退火原协议和提案入口已接入，不重复写 catalog/planner。官方 A1 内的 ToolRetriever 负责实际工具选择，禁止另写关键词路由冒充它。当前仍等真实申领回执，不能从任务书推断已运行。
