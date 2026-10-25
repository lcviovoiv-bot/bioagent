# WB5S / V4.1 — 批准输入私有staging与隔离挂载

owner WorkBuddy-5；优先级P1；仅任务书已签发，等待真实申领。

继续分支 `workbuddy/bioagent-v38-wb5s-20261024`；起点 `eddc7aad03a5a0bdc7a0f943d16acf7f064acf4d`；原PR #280。不重置现有分支。

先读 [总令](../../66_V41八包续派启动令.md)、[天河实测](../../64_天河计算节点实测与门禁.md) 与仓库research.md。

## 本轮要做

1. 继续PR280已有非空输入fail-closed接线，不重复engine/registry/批准proposal工作。先给出用户/project/run/revision/inputHash绑定的staging最小协议，接WB1批准的隔离边界。

2. 在独占天河作业以真实counts/metadata小型授权输入验证复制前后字节数/SHA、只读输入与私有可写输出；引用既有大参考库不复制原始全库。

3. 测试跨owner、重复input ID、符号/硬链接、检查后替换、越界路径、大小预算、取消/超时清理和旧revision拒绝。无边界或无主控签发组合SHA继续blocked，不放宽allowlist。

## 验收

真实staging数据对应批准快照，负例全部拒绝，隔离内输入不能改写、输出不逃逸；最终执行等WB1与签发组合SHA。

最终依赖：WB1S。

## 独占写入

- `src/lib/agent/runtime/session-executor.ts`
- `src/lib/agent/runtime/isolated-session.ts`
- `src/lib/agent/runtime/reference-mounts.ts`
- `services/biomni-worker/adapter.ts`
- `services/biomni-worker/worker.ts`
- `tests/approved-a1-input-staging.test.ts`
- `docs/biomni-rebuild/evidence/v41-20261025/WB5S/`

## 共同执行规则

- 本轮是原包续做，任务ID保留；不要把历史编号相同的CI守卫任务当成本包。继续原PR和分支，不重做已完成子交付。
- 先回执任务ID、owner、绝对worktree、实际分支、完整40位起点SHA、独占文件与计划命令。未收到不登记running。你不是独占代码库，不回滚/清理/覆盖其他人的改动；现有worktree脏时报告并使用独立副本。
- 完整起点SHA是各自候选head，不是main已签收；兄弟包未合前只做本包独立准备。正式组合只用主控签发SHA；PR282为草稿证据，不作为所有兄弟代码已合的依据。
- 天河仅写入 `~/v41-validation/WB5S/<run-uuid>/` 的自有目录；历史t22-smoke/biomni-e1数据与主控v40测试目录只读。不得覆盖其他包目录或清理共享环境。
- 用户已授权天河隔离测试和安装缺失任务依赖；优先复用已有环境，用户空间安装需记录官方来源、版本与hash，不更新无关软件。只提交自有Slurm job；不得改生产HPC agent、systemd、RAID/LVM、网络/DNS/VPN、生产队列或生产库。
- DeepSeek私有配置与临时SSH通道已验证认证；凭据不入仓库/日志/回执。不运行付费推理、未知自动模型/大数据下载；完整A1调用需另有明确有限测试预算与主控执行授权。
- SOURCE.lock与vendor/upstream、schema/auth/store、其他包和主控台账禁止改动。跨包接口先给主控最小diff，不自行扩权。只有main agent编辑research.md和主控状态。
- 代码提交含[skip ci]，允许push原PR；外部执行者不自行merge main。保留所有失败/skip/blocked/负例，不把fixture、GET模型列表、直接hook或Windows结果改名为真实Linux A1/科学通过。
- 回执须含实际完整head、命令与exit code、环境/依赖、jobid/节点、日志/产物hash、未通过门禁与清理结果。独占日志目录见下。
