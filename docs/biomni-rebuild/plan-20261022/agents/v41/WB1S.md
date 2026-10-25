# WB1S / V4.1 — 计算节点隔离与整树回收

owner WorkBuddy-1；优先级P0；仅任务书已签发，等待真实申领。

继续分支 `workbuddy/bioagent-v38-wb1s-20261024`；起点 `d7d7da96e548d96a4ba76328164ace0afc2b93c5`；原PR #276。不重置现有分支。

先读 [总令](../../66_V41八包续派启动令.md)、[天河实测](../../64_天河计算节点实测与门禁.md) 与仓库research.md。

## 本轮要做

1. 先读64号与现有天河结果；沿用43通过/1跳过的Python测试、SOURCE.lock校验与直接预算hook证据；无相关改动不重复运行，修改执行器后运行受影响回归。读取Slurm实际配置：proctrack/linuxproc、task/affinity；这些不是task/cgroup，不能据Slurm存在就认定资源隔离已实现。

2. 在独占ft_test作业评估PID/user/mount namespace、受限只读源与可写工作目录及每run资源边界。PID namespace方案可提出，但必须同时满足原资源/网络/权限合同；提交最小接口方案，不能自行替换systemd策略标签或放宽preflight。

3. 设计正常结束、超时、取消与setsid双重fork四场景；通过带starttime的自有PID记录核验子孙退出，防PID复用误判。只取消自己的job；测试子孙设置有限自退出，并在finally清理，不能遗留进程。

4. 交付实际node/jobid、资源限制生效证据、前后进程状态和失败结果。若无可用的run级CPU/内存/整树控制，提交精确缺口与管理员最小配置需求，不开root/系统服务、不置能力flag为True。

## 验收

四生命周期场景的真实Linux证据齐全；只有既有隔离合同全部被证明且经主控复审，才允许提出开启能力flag。否则blocked是合格证据交付。

最终依赖：可独立交付；不代表全八包最终验收。

## 独占写入

- `services/biomni-worker/a1_executor.py`
- `services/biomni-worker/rpc_server.py`
- `services/biomni-worker/test_rpc.py`
- `tests/test_a1_execution_limits.py`
- `docs/biomni-rebuild/evidence/v41-20261025/WB1S/`

## 共同执行规则

- 本轮是原包续做，任务ID保留；不要把历史编号相同的CI守卫任务当成本包。继续原PR和分支，不重做已完成子交付。
- 先回执任务ID、owner、绝对worktree、实际分支、完整40位起点SHA、独占文件与计划命令。未收到不登记running。你不是独占代码库，不回滚/清理/覆盖其他人的改动；现有worktree脏时报告并使用独立副本。
- 完整起点SHA是各自候选head，不是main已签收；兄弟包未合前只做本包独立准备。正式组合只用主控签发SHA；PR282为草稿证据，不作为所有兄弟代码已合的依据。
- 天河仅写入 `~/v41-validation/WB1S/<run-uuid>/` 的自有目录；历史t22-smoke/biomni-e1数据与主控v40测试目录只读。不得覆盖其他包目录或清理共享环境。
- 用户已授权天河隔离测试和安装缺失任务依赖；优先复用已有环境，用户空间安装需记录官方来源、版本与hash，不更新无关软件。只提交自有Slurm job；不得改生产HPC agent、systemd、RAID/LVM、网络/DNS/VPN、生产队列或生产库。
- DeepSeek私有配置与临时SSH通道已验证认证；凭据不入仓库/日志/回执。不运行付费推理、未知自动模型/大数据下载；完整A1调用需另有明确有限测试预算与主控执行授权。
- SOURCE.lock与vendor/upstream、schema/auth/store、其他包和主控台账禁止改动。跨包接口先给主控最小diff，不自行扩权。只有main agent编辑research.md和主控状态。
- 代码提交含[skip ci]，允许push原PR；外部执行者不自行merge main。保留所有失败/skip/blocked/负例，不把fixture、GET模型列表、直接hook或Windows结果改名为真实Linux A1/科学通过。
- 回执须含实际完整head、命令与exit code、环境/依赖、jobid/节点、日志/产物hash、未通过门禁与清理结果。独占日志目录见下。
