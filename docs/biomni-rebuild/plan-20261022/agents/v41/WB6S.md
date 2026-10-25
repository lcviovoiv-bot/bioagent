# WB6S / V4.1 — 恢复既有runner与双平台证据接线

owner WorkBuddy-6；优先级P1；仅任务书已签发，等待真实申领。

继续分支 `workbuddy/bioagent-v38-wb6s-20261024`；起点 `88d5cf4d7eb0fee9986b3e63605c16534a668440`；原PR 无新候选，PR272启动器已合。不重置现有分支。

先读 [总令](../../66_V41八包续派启动令.md)、[天河实测](../../64_天河计算节点实测与门禁.md) 与仓库research.md。

## 本轮要做

1. 先定位原Windows runner所在机器与既有listener，不重复PR272已合的临时PG启动器。只恢复现有授权listener进程；不安装系统服务、新runner、云端fallback或修改主控机器网络。找不到机器/入口则精确blocked。

2. 当前runner offline；记录四workflow run id/head/event/job结果。将64号天河证据作为Linux外部作业证据，保留job/SHA/hash，不能冒充Windows workflow绿。

3. 可准备CI可复跑步骤与失败退出传播；最终全包绿等待主控发布七条前置集成SHA。当前main或局部组合通过只能登记其自身范围。

## 验收

既有runner恢复并产出真实workflow结果，最终四workflow绑定同一最终SHA；若平台仍离线，交付精确外部阻塞和可复跑命令，不签G0。

最终依赖：WB1S, WB2S, WB3S, WB4S, WB5S, WB7S, WB8S。

## 独占写入

- `.github/workflows/agent-guards.yml`
- `.github/workflows/ci.yml`
- `.github/workflows/public-brand.yml`
- `.github/workflows/sku-matrix.yml`
- `scripts/check-reviewed-ci-coverage.mjs`
- `tests/reviewed-ci-coverage.test.ts`
- `scripts/ci-owned-postgres.py`
- `tests/test_ci_owned_postgres.py`
- `scripts/ci-browser-owned-fixture.mjs`
- `docs/biomni-rebuild/evidence/v41-20261025/WB6S/`

## 共同执行规则

- 本轮是原包续做，任务ID保留；不要把历史编号相同的CI守卫任务当成本包。继续原PR和分支，不重做已完成子交付。
- 先回执任务ID、owner、绝对worktree、实际分支、完整40位起点SHA、独占文件与计划命令。未收到不登记running。你不是独占代码库，不回滚/清理/覆盖其他人的改动；现有worktree脏时报告并使用独立副本。
- 完整起点SHA是各自候选head，不是main已签收；兄弟包未合前只做本包独立准备。正式组合只用主控签发SHA；PR282为草稿证据，不作为所有兄弟代码已合的依据。
- 天河仅写入 `~/v41-validation/WB6S/<run-uuid>/` 的自有目录；历史t22-smoke/biomni-e1数据与主控v40测试目录只读。不得覆盖其他包目录或清理共享环境。
- 用户已授权天河隔离测试和安装缺失任务依赖；优先复用已有环境，用户空间安装需记录官方来源、版本与hash，不更新无关软件。只提交自有Slurm job；不得改生产HPC agent、systemd、RAID/LVM、网络/DNS/VPN、生产队列或生产库。
- DeepSeek私有配置与临时SSH通道已验证认证；凭据不入仓库/日志/回执。不运行付费推理、未知自动模型/大数据下载；完整A1调用需另有明确有限测试预算与主控执行授权。
- SOURCE.lock与vendor/upstream、schema/auth/store、其他包和主控台账禁止改动。跨包接口先给主控最小diff，不自行扩权。只有main agent编辑research.md和主控状态。
- 代码提交含[skip ci]，允许push原PR；外部执行者不自行merge main。保留所有失败/skip/blocked/负例，不把fixture、GET模型列表、直接hook或Windows结果改名为真实Linux A1/科学通过。
- 回执须含实际完整head、命令与exit code、环境/依赖、jobid/节点、日志/产物hash、未通过门禁与清理结果。独占日志目录见下。
