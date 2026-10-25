# WB3S / V4.1 — TS真实Go调用链与恢复矩阵

owner WorkBuddy-3；优先级P0；仅任务书已签发，等待真实申领。

继续分支 `workbuddy/bioagent-v38-wb3s-20261024`；起点 `032cfa3835159429a00f706037d4f3dc0018d17a`；原PR #275。不重置现有分支。

先读 [总令](../../66_V41八包续派启动令.md)、[天河实测](../../64_天河计算节点实测与门禁.md) 与仓库research.md。

## 本轮要做

1. 主控已验证Go全包与真实HTTP契约，避免把现有fake HTTP wallet或Go契约当TS调用链。新增一个真实调用callControl/账务入口的测试，连接WB4提供的独占临时PG和真实biogeniusd。

2. 按owner/org/project/run/plan/job/authority、样本数、单价、CPU/内存/时间预算逐项变化验证拒绝复用；覆盖已有bill快捷返回与旧无fingerprint记录，不以金额相同认定输入一致。

3. 覆盖唯一冲突不误解冻、冻结回包丢失后同job同幂等身份恢复、写入失败/重启恢复、重复终结与一笔异常不阻塞其余恢复。不得删除原Job重建来伪造恢复。

4. 测试模块加载前绑定独占DB变量；保留sentinel库不变断言。先独立完成测试/改动，真实组合等主控签发的WB3/WB4局部SHA或新继任SHA；5d54b1e仅是现有两头局部测试基线，不是八包最终base。

## 验收

真实TS→HTTP→Go→临时PG链路实际运行、无skip，逐项负例及恢复断言通过且集群已清理；保留fake与real证据边界。

最终依赖：WB4S。

## 独占写入

- `src/lib/agent/runtime/billing.ts`
- `src/lib/billing/plan-confirm-freeze.ts`
- `tests/go-authoritative-caller-matrix.test.ts`
- `tests/agent-runtime-billing.test.ts`
- `tests/agent-runtime-reconcile.test.ts`
- `tests/real-go-authoritative-caller.test.ts`
- `docs/biomni-rebuild/evidence/v41-20261025/WB3S/`

## 共同执行规则

- 本轮是原包续做，任务ID保留；不要把历史编号相同的CI守卫任务当成本包。继续原PR和分支，不重做已完成子交付。
- 先回执任务ID、owner、绝对worktree、实际分支、完整40位起点SHA、独占文件与计划命令。未收到不登记running。你不是独占代码库，不回滚/清理/覆盖其他人的改动；现有worktree脏时报告并使用独立副本。
- 完整起点SHA是各自候选head，不是main已签收；兄弟包未合前只做本包独立准备。正式组合只用主控签发SHA；PR282为草稿证据，不作为所有兄弟代码已合的依据。
- 天河仅写入 `~/v41-validation/WB3S/<run-uuid>/` 的自有目录；历史t22-smoke/biomni-e1数据与主控v40测试目录只读。不得覆盖其他包目录或清理共享环境。
- 用户已授权天河隔离测试和安装缺失任务依赖；优先复用已有环境，用户空间安装需记录官方来源、版本与hash，不更新无关软件。只提交自有Slurm job；不得改生产HPC agent、systemd、RAID/LVM、网络/DNS/VPN、生产队列或生产库。
- DeepSeek私有配置与临时SSH通道已验证认证；凭据不入仓库/日志/回执。不运行付费推理、未知自动模型/大数据下载；完整A1调用需另有明确有限测试预算与主控执行授权。
- SOURCE.lock与vendor/upstream、schema/auth/store、其他包和主控台账禁止改动。跨包接口先给主控最小diff，不自行扩权。只有main agent编辑research.md和主控状态。
- 代码提交含[skip ci]，允许push原PR；外部执行者不自行merge main。保留所有失败/skip/blocked/负例，不把fixture、GET模型列表、直接hook或Windows结果改名为真实Linux A1/科学通过。
- 回执须含实际完整head、命令与exit code、环境/依赖、jobid/节点、日志/产物hash、未通过门禁与清理结果。独占日志目录见下。
