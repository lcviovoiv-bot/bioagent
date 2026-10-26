# WB7S / V4.1 — Airway来源追溯与同口径比对

owner WorkBuddy-7；优先级P0；仅任务书已签发，等待真实申领。

继续分支 `workbuddy/bioagent-v39-wb7s-20261025`；起点 `7491120c044f2678a92652e67c3bc01f35cf0972`；原PR #279。不重置现有分支。

先读 [总令](../../66_V41八包续派启动令.md)、[天河实测](../../64_天河计算节点实测与门禁.md) 与仓库research.md。

## 本轮要做

1. 独立R baseline已真实跑通，不再报缺R/数据，不重复拟合来追求790或1018。复用主控更正后的报告（#282）和既有63677x8输入；冻结目标64102及数值容差不变。

2. 追溯airway.RData下载/导出/包release版本与许可/采集时间，核对原始hash及完整gene索引；环境未安装airway包且对象metadata为空。新装airway只能提供新的来源证据，不能证明旧RData版本，更不能替换冻结输入。

3. 找回旧deseq2_results.csv的生成脚本、输入hash、基因过滤和Wald/shrinkage口径。差异只作为待证假说；不能因99.8%方向符合就宣称生物学结论一致或数值等价。

4. 提交候选A1与独立R同输入/同版本逐基因比较清单（NA、方向、LFC/padj容差、显著集合、绘图点映射）。实际候选运行等WB1/2/5和新签发集成SHA，不改research ledger。

## 验收

来源与完整基因索引可追溯，差异原因有原始记录支持；未解释维度或超容差必须保留inconclusive，只有完整A1候选比较才能提请科研验收。

本轮来源/纯函数准备可独立阶段交付；完整包最终依赖：WB1S, WB2S, WB5S。阶段交付不解除WB6S最终门禁。

## 独占写入

- `scripts/biomni-audit/airway-scientific-acceptance.py`
- `tests/test_airway_scientific_acceptance.py`
- `docs/biomni-rebuild/evidence/v41-20261025/WB7S/`

## 共同执行规则

- 本轮是原包续做，任务ID保留；不要把历史编号相同的CI守卫任务当成本包。继续原PR和分支，不重做已完成子交付。
- 先回执任务ID、owner、绝对worktree、实际分支、完整40位起点SHA、独占文件与计划命令。未收到不登记running。你不是独占代码库，不回滚/清理/覆盖其他人的改动；现有worktree脏时报告并使用独立副本。
- 完整起点SHA是各自候选head，不是main已签收；兄弟包未合前只做本包独立准备。正式组合只用主控签发SHA；PR282为草稿证据，不作为所有兄弟代码已合的依据。
- 天河仅写入 `~/v41-validation/WB7S/<run-uuid>/` 的自有目录；历史t22-smoke/biomni-e1数据与主控v40测试目录只读。不得覆盖其他包目录或清理共享环境。
- 用户已授权天河隔离测试和安装缺失任务依赖；优先复用已有环境，用户空间安装需记录官方来源、版本与hash，不更新无关软件。只提交自有Slurm job；不得改生产HPC agent、systemd、RAID/LVM、网络/DNS/VPN、生产队列或生产库。
- DeepSeek私有配置与临时SSH通道已验证认证；凭据不入仓库/日志/回执。不运行付费推理、未知自动模型/大数据下载；完整A1调用需另有明确有限测试预算与主控执行授权。
- SOURCE.lock与vendor/upstream、schema/auth/store、其他包和主控台账禁止改动。跨包接口先给主控最小diff，不自行扩权。只有main agent编辑research.md和主控状态。
- 代码提交含[skip ci]，允许push原PR；外部执行者不自行merge main。保留所有失败/skip/blocked/负例，不把fixture、GET模型列表、直接hook或Windows结果改名为真实Linux A1/科学通过。
- 回执须含实际完整head、命令与exit code、环境/依赖、jobid/节点、日志/产物hash、未通过门禁与清理结果。独占日志目录见下。
