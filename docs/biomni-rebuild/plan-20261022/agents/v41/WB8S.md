# WB8S / V4.1 — 官方工具批准路径与真实输出验收

owner WorkBuddy-8；优先级P1；仅任务书已签发，等待真实申领。

继续分支 `workbuddy/bioagent-v39-wb8s-20261025`；起点 `8ab9774948708e9c0a9295788914916913501f39`；原PR #277。不重置现有分支。

先读 [总令](../../66_V41八包续派启动令.md)、[天河实测](../../64_天河计算节点实测与门禁.md) 与仓库research.md。

## 本轮要做

1. 继续PR277，不再写TS PCR近似算法、固定酶表或固定富集库清单。按locked原函数比较cut offset/overhang、环形、多命中、非法酶、PCR错配/多产物与资源预算。优先在天河现有环境运行纯函数对照，不调用模型伪造科学值。

2. 明确pcr_simple的执行路径：现有reviewed计划入口仅find_restriction_sites，PCR另有官方A1 routed路径。因此reviewed child不可达不等于PCR所有路径不可达；报告准确状态。

3. 主控本轮不自动扩大reviewed白名单。若要独立reviewed PCR，先交最小跨包协议/摘要/批准/输入校验diff建议；当前仅允许实现与验证自己文件，不改plans route、engine或summary。

4. 若沿A1 routed路径，真实执行仍等WB1/WB5及组合SHA；富集库联网失败保留unavailable，catalog只读查询不当ToolRetriever。

## 验收

官方原函数实际输出/依赖版本/hash/输入与返回值可复核；路径与批准门禁说明清楚，不以目录存在或只含工具名当执行通过。

本轮来源/纯函数准备可独立阶段交付；完整包最终依赖：WB1S, WB5S。阶段交付不解除WB6S最终门禁。

## 独占写入

- `src/lib/agent/biomni/registry.ts`
- `services/biomni-worker/reviewed_tool.py`
- `services/biomni-worker/reviewed-adapter.ts`
- `tests/agent-biomni-tools.test.ts`
- `tests/official-compute-source.test.ts`
- `tests/test_official_compute_source.py`
- `docs/biomni-rebuild/evidence/v41-20261025/WB8S/`

## 共同执行规则

- 本轮是原包续做，任务ID保留；不要把历史编号相同的CI守卫任务当成本包。继续原PR和分支，不重做已完成子交付。
- 先回执任务ID、owner、绝对worktree、实际分支、完整40位起点SHA、独占文件与计划命令。未收到不登记running。你不是独占代码库，不回滚/清理/覆盖其他人的改动；现有worktree脏时报告并使用独立副本。
- 完整起点SHA是各自候选head，不是main已签收；兄弟包未合前只做本包独立准备。正式组合只用主控签发SHA；PR282为草稿证据，不作为所有兄弟代码已合的依据。
- 天河仅写入 `~/v41-validation/WB8S/<run-uuid>/` 的自有目录；历史t22-smoke/biomni-e1数据与主控v40测试目录只读。不得覆盖其他包目录或清理共享环境。
- 用户已授权天河隔离测试和安装缺失任务依赖；优先复用已有环境，用户空间安装需记录官方来源、版本与hash，不更新无关软件。只提交自有Slurm job；不得改生产HPC agent、systemd、RAID/LVM、网络/DNS/VPN、生产队列或生产库。
- DeepSeek私有配置与临时SSH通道已验证认证；凭据不入仓库/日志/回执。不运行付费推理、未知自动模型/大数据下载；完整A1调用需另有明确有限测试预算与主控执行授权。
- SOURCE.lock与vendor/upstream、schema/auth/store、其他包和主控台账禁止改动。跨包接口先给主控最小diff，不自行扩权。只有main agent编辑research.md和主控状态。
- 代码提交含[skip ci]，允许push原PR；外部执行者不自行merge main。保留所有失败/skip/blocked/负例，不把fixture、GET模型列表、直接hook或Windows结果改名为真实Linux A1/科学通过。
- 回执须含实际完整head、命令与exit code、环境/依赖、jobid/节点、日志/产物hash、未通过门禁与清理结果。独占日志目录见下。
