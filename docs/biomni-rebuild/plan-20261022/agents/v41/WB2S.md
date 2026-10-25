# WB2S / V4.1 — 真实浏览器闭环与执行阻塞呈现

owner WorkBuddy-2；优先级P1；仅任务书已签发，等待真实申领。

继续分支 `workbuddy/bioagent-v38-wb2s-20261024`；起点 `1fc06dd00b57f82047781e94dfe63446038875a1`；原PR #281。不重置现有分支。

先读 [总令](../../66_V41八包续派启动令.md)、[天河实测](../../64_天河计算节点实测与门禁.md) 与仓库research.md。

## 本轮要做

1. 复用当前页面与runtime-client，不重写已经交付的409/503归一化。先在本地/隔离应用和独占库跑真实浏览器：登录、草稿、明确批准、取消、重载、断线续传与会话切换。

2. 执行边界未放行时，先证明页面正确显示blocked/unknown且没有假终态、重复冻结或迟到响应串run。fixture协议测试单列，不能替代真实A1。

3. 产出可在主控签发组合SHA复跑的浏览器命令及trace、run/job对应关系；真实执行和报告下载段等待1/5，不私自拼兄弟分支或提交生产任务。

## 验收

页面实际启动并有trace/断言；批准与知识问答分离，取消/续传与身份关联正确；最终A1及下载证据须绑定签发组合SHA。

最终依赖：WB1S, WB5S。

## 独占写入

- `src/components/workbench/biomni/BiomniWorkbench.tsx`
- `src/components/workbench/ResearchRunPane.tsx`
- `src/lib/agent/runtime-client.ts`
- `tests/browser/v38-runtime-ui/`
- `tests/runtime-workbench-flow.test.tsx`
- `docs/biomni-rebuild/evidence/v41-20261025/WB2S/`

## 共同执行规则

- 本轮是原包续做，任务ID保留；不要把历史编号相同的CI守卫任务当成本包。继续原PR和分支，不重做已完成子交付。
- 先回执任务ID、owner、绝对worktree、实际分支、完整40位起点SHA、独占文件与计划命令。未收到不登记running。你不是独占代码库，不回滚/清理/覆盖其他人的改动；现有worktree脏时报告并使用独立副本。
- 完整起点SHA是各自候选head，不是main已签收；兄弟包未合前只做本包独立准备。正式组合只用主控签发SHA；PR282为草稿证据，不作为所有兄弟代码已合的依据。
- 天河仅写入 `~/v41-validation/WB2S/<run-uuid>/` 的自有目录；历史t22-smoke/biomni-e1数据与主控v40测试目录只读。不得覆盖其他包目录或清理共享环境。
- 用户已授权天河隔离测试和安装缺失任务依赖；优先复用已有环境，用户空间安装需记录官方来源、版本与hash，不更新无关软件。只提交自有Slurm job；不得改生产HPC agent、systemd、RAID/LVM、网络/DNS/VPN、生产队列或生产库。
- DeepSeek私有配置与临时SSH通道已验证认证；凭据不入仓库/日志/回执。不运行付费推理、未知自动模型/大数据下载；完整A1调用需另有明确有限测试预算与主控执行授权。
- SOURCE.lock与vendor/upstream、schema/auth/store、其他包和主控台账禁止改动。跨包接口先给主控最小diff，不自行扩权。只有main agent编辑research.md和主控状态。
- 代码提交含[skip ci]，允许push原PR；外部执行者不自行merge main。保留所有失败/skip/blocked/负例，不把fixture、GET模型列表、直接hook或Windows结果改名为真实Linux A1/科学通过。
- 回执须含实际完整head、命令与exit code、环境/依赖、jobid/节点、日志/产物hash、未通过门禁与清理结果。独占日志目录见下。
