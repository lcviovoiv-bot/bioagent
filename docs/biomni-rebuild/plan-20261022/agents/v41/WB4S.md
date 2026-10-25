# WB4S / V4.1 — 天河Linux账本与临时PG运行器

owner WorkBuddy-4；优先级P0；仅任务书已签发，等待真实申领。

继续分支 `workbuddy/bioagent-v38-wb4s-20261024`；起点 `50524cdbdceb7ee527796677e38ca9d22e5711e3`；原PR #278。不重置现有分支。

先读 [总令](../../66_V41八包续派启动令.md)、[天河实测](../../64_天河计算节点实测与门禁.md) 与仓库research.md。

## 本轮要做

1. 复用已通过的Windows Go/HTTP契约，不重写账本/FreezeAmount。盘点天河ARM64现有Go、PostgreSQL、编译依赖；已授权安装真正缺少的任务依赖，但只用官方来源/校验哈希和用户独占目录，不sudo、不启动共享服务。

2. 准备Linux独占临时PostgreSQL运行入口：临时端口、库、数据目录与测试变量全部绑定同一自有实例；运行前拒绝生产/开发URL，启动失败和测试失败均清理并证明停服。不能直接运行只识别.exe的Windows launcher。

3. 把Go全包和真实HTTP契约上传天河ft_test作业执行，记录工具版本/源码SHA/安装来源hash/jobid/exit/skip。先返回上传清单和运行命令，避免复制凭据或整个现有数据库。

4. 向主控/WB3交付真实biogeniusd测试启动约定（端口、seed session和随机服务token均不入日志）。只通过主控协调，不修改WB3测试与TS文件。

## 验收

天河独占临时PG+真实Go测试与HTTP契约无skip通过、失败清理可证明；未跑Linux不得把Windows结果改名为Linux。

最终依赖：可独立交付；不代表全八包最终验收。

## 独占写入

- `control/internal/billing/`
- `control/internal/jobs/job_test.go`
- `tests/go-ledger-contract/`
- `docs/biomni-rebuild/evidence/v41-20261025/WB4S/`

## 共同执行规则

- 本轮是原包续做，任务ID保留；不要把历史编号相同的CI守卫任务当成本包。继续原PR和分支，不重做已完成子交付。
- 先回执任务ID、owner、绝对worktree、实际分支、完整40位起点SHA、独占文件与计划命令。未收到不登记running。你不是独占代码库，不回滚/清理/覆盖其他人的改动；现有worktree脏时报告并使用独立副本。
- 完整起点SHA是各自候选head，不是main已签收；兄弟包未合前只做本包独立准备。正式组合只用主控签发SHA；PR282为草稿证据，不作为所有兄弟代码已合的依据。
- 天河仅写入 `~/v41-validation/WB4S/<run-uuid>/` 的自有目录；历史t22-smoke/biomni-e1数据与主控v40测试目录只读。不得覆盖其他包目录或清理共享环境。
- 用户已授权天河隔离测试和安装缺失任务依赖；优先复用已有环境，用户空间安装需记录官方来源、版本与hash，不更新无关软件。只提交自有Slurm job；不得改生产HPC agent、systemd、RAID/LVM、网络/DNS/VPN、生产队列或生产库。
- DeepSeek私有配置与临时SSH通道已验证认证；凭据不入仓库/日志/回执。不运行付费推理、未知自动模型/大数据下载；完整A1调用需另有明确有限测试预算与主控执行授权。
- SOURCE.lock与vendor/upstream、schema/auth/store、其他包和主控台账禁止改动。跨包接口先给主控最小diff，不自行扩权。只有main agent编辑research.md和主控状态。
- 代码提交含[skip ci]，允许push原PR；外部执行者不自行merge main。保留所有失败/skip/blocked/负例，不把fixture、GET模型列表、直接hook或Windows结果改名为真实Linux A1/科学通过。
- 回执须含实际完整head、命令与exit code、环境/依赖、jobid/节点、日志/产物hash、未通过门禁与清理结果。独占日志目录见下。
