# WB1S — 官方 A1 工具预算与进程生命周期

状态 assigned_awaiting_ack；不代表已运行。owner WorkBuddy-1。

代码 base `b5118bf22402eb82382bdf1f4c67acb96df94956`；分支 `workbuddy/bioagent-v38-wb1s-20261024`；PR base main。

目标：直接调用锁定 upstream/biomni 的 A1，补齐真实工具调用计数、预算终止与进程树回收证明，禁止复制另一套 A1。

独占文件（禁止整目录扩大）：

- `services/biomni-worker/a1_executor.py`
- `services/biomni-worker/rpc_server.py`
- `services/biomni-worker/test_rpc.py`
- `tests/test_a1_execution_limits.py`
- `docs/biomni-rebuild/evidence/v38-20261024/WB1S/`

验收：

- 先列出 SOURCE.lock 版本中 A1/工具执行真实入口及行号；仅在可拦截每次真实调用且有子进程退出证据时改变能力支持声明。
- 预算 0/1/N、异常、超时、取消、子孙进程存活均有反例；工具数来自执行 hook，不接受调用方自报。
- 缺 Linux/隔离 UID/网络策略/依赖/密钥时返回精确 blocked；不得将 fixture A1 或 Windows 结果签成真实隔离执行通过。不得真实调用付费模型。

最终集成门禁：无前置包。可以在冻结契约上并行开发；集成验收须主控发布包含前置包的新 SHA，不准自行拼装兄弟分支后宣布完成。

共同规则：申领需回执 owner/绝对 worktree/分支/完整 base SHA/独占文件；不覆盖其他 agent 改动。先读 60/62 源码优先总令及 SOURCE.lock。194 官方源文件已逐项核对，不重复搬源码。依赖可按用户授权安装，禁止隐式下载大型模型/数据。仅隔离本地测试，禁止真实 SSH/HPC、生产库、付费模型和外部通知。commit 包含 [skip ci]；允许 push/开 PR，主控精确 SHA 复审后串行合 main。不得提交账号、密码、cookie、数据库或凭据。failed/blocked/pending 必须保留；fixture 不等于真实 A1 或科学结果。

V3.9 增量：以本任务新 base 为准，复用已合 #271/#273。官方工具目录224项、退火原协议和提案入口已接入，不重复写 catalog/planner。官方 A1 内的 ToolRetriever 负责实际工具选择，禁止另写关键词路由冒充它。当前仍等真实申领回执，不能从任务书推断已运行。
