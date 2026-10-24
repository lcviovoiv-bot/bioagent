# WB4R / WorkBuddy-4：真实Go冻结重放幂等与HTTP合同

2026-10-24，V3.7。状态只在15号登记；本包已派发，尚未收到新申领回执。完整base `1c169b02faf1ed63d18edb52eb51e2d6c22c6ea7`，目标main，分支 `workbuddy/bioagent-v37-wb4r-20261024`。新建PR，不向旧包叠层。

## 具体工作与反例

新建独立分支，从本轮完整main SHA开始；不能修改 WB3R 的TS或fake。

最小真实缺陷：FreezeForJob→FreezeAmount先动wallet再INSERT task_bills(job_id UNIQUE)，首次commit后响应丢失，再以同jobId冻结会在重复INSERT时报错并回滚本次事务，不能返回原票据补mirror。请实现并发安全且身份/金额绑定的重放：相同job+user+immutable request返回原bill，不重复钱包/ledger；不同owner、额度或不可变参数拒绝。不要在锁外先查再写造成竞态，不吞所有数据库错误当幂等。已settled/forfeit的重放语义要明确且不可再冻结。

使用真实Go HTTP handler和真实隔离临时PostgreSQL（仅明确新建的测试实例/库），覆盖首个响应丢失后重试、并发相同请求、冲突请求、认证拒绝和rollback；精确断言余额、frozen、bill/ledger数量。生产连接串/已有库不能用于测试。不增加实际充值/扣费，不连真实控制面。

已有Go/DB工具可用则执行；缺少本地隔离Postgres时先记录准确阻塞和已跑的纯测试，提交可审代码，但不得把SQL mock当真实事务证据，不安装系统服务或启动生产实例。任何schema变更必须最小方案交主控，不擅改control/internal/db/db.go。task_bills现已有job_id UNIQUE，优先利用现有约束。

真实冻结handler需要用户session，内部close需要service认证；不要用万能测试cookie代替。交付给WB3R准确200/409/错误响应合同，主控合入后再启动跨包组合。

## 独占文件

- `control/internal/billing/wallet.go`
- `control/internal/billing/handler.go`
- `control/internal/billing/errors.go`
- `control/internal/billing/wallet_test.go`
- `control/internal/billing/service_auth_test.go`
- `control/internal/billing/freeze_replay_test.go`
- `docs/biomni-rebuild/evidence/v37-20261024/WB4R/`

其他文件只读；越界先报主控最小复现，不改共享台账、别人源码或生产配置。你不是独自在仓库，不reset/clean、不覆盖他人提交。主控负责集成、复审和串行合main。

## 开始、交付和授权

先回执owner/包ID、绝对worktree、分支、完整base SHA和文件锁。原PR从本轮head追加，先fetch精确ref再merge main；若head已变化暂停核对，不force推。存在堆叠时列出父依赖，主控未验收的父包不能冒充已合。跨包组合须等integration_gates完成及主控重签SHA；本包范围内准备和缺陷修复可并行。

用户允许任务必要依赖，优先已装工具；记录版本和安装目录。仅WB2R可改package/lock，其余用隔离外部工具目录。禁止更新OS/Codex、系统服务、生产数据库、真实天河/SSH/真实资金/外部短信/付费模型。测试先隔离env与临时DB，再加载应用；禁止accept-data-loss与npx隐式下载。

本地验证后可push并开/更新PR；所有commit、merge标题含[skip ci]。只有WB6R按说明在已合main触发本机workflow，禁止cloud分钟消耗。不得自行merge，主控逐包精确head复审后自动合main。交付附完整SHA、文件清单、命令/退出码、负例、未验项；证据必须绑定真实内容，不能只写工作目录父head。
