# WB7S — 真实 Airway 科学验收与独立 R 基线

owner WorkBuddy-7；状态 assigned_awaiting_ack。

base `b5118bf22402eb82382bdf1f4c67acb96df94956`；分支 `workbuddy/bioagent-v39-wb7s-20261025`；PR base main。

独占文件：

- `scripts/biomni-audit/airway-scientific-acceptance.py`
- `tests/test_airway_scientific_acceptance.py`
- `docs/biomni-rebuild/evidence/v39-20261025/WB7S/`

目标：用真实合法 Airway 输入完成官方 A1 到统计表/火山图/QC/报告/下载的有限科学闭环，与独立 R 基线核对。先读 ../.. 下60/62以及项目 research.md；已有 airway-freeze.ts 是冻结标准，禁止为出显著结果调整阈值。

1. 准备阶段可独立做：盘点已安装 R/Bioconductor、官方 source lock/工具入口、合法数据源版本/许可/采集时间/hash。读取真实 counts+metadata 并核实样本身份、配对、整数非负、基因重复/缺失、矩阵维度；本任务未验证实际来源前始终 source_unverified。缺输入明确 input_missing，不能合成 counts 后签成功。
2. 冻结：64102基因/8样本/4配对来自既有验收目标，须核验实际数据版本；设计 ~ cell + dex，untrt为参考，trt_vs_untrt；DESeq2，apeglm shrinkage，rlog；padj<0.05且abs(shrunken log2FC)>1；LFC绝对容差1e-6、padj1e-12。不强制显著基因数或PCA分组分离。版本差异超容差时记录失败/解释，禁止静默放宽。
3. 独立 R 脚本为baseline，候选沿官方A1现有链路执行，比较完整gene索引/NA/对比方向/数值/显著集合及图中点数，不只比文件存在。固定输入与版本，零调参网格；该数据不是临床泛化验证集。图/表/manifest真实字节和sha可追溯。
4. A1环境、收费模型授权或Linux缺失，保留准备产物并阻塞实际执行；不越权SSH/调度或用fixture补完。可交源码驱动harness，但真实科学验收不得签成pass。

最终组合门禁 WB1S/WB2S/WB5S，由主控签新集成base后再做端到端验收。只返回实测和负例给主控写research ledger；不要编辑主控ledger。

申领需返回 owner、绝对 worktree、实际分支、完整40位 base SHA、独占文件列表；未回执不登记 running。每实例一个写任务，不覆盖其他 agent。允许必要依赖安装，先盘点已装环境；禁止隐式大型模型/参考库下载、付费模型、真实 SSH/HPC/生产执行和外部通知。commit 包含 [skip ci]；可 push/开 PR，主控精确 SHA 复审后串行合 main。不得提交密码、token、cookie、私有数据库或敏感原始样本。测试 fixture、源码投影和浏览器 suitability 均不能代替真实 A1/科学结果。失败和 blocked 必须保留。

不得改 SOURCE.lock、vendor/upstream、schema/auth/store、主控台账或其他包文件。如必须扩展跨包协议，先提交最小接口 diff 给主控裁定，不自行复制/放宽。工具源码以锁定文件 hash 和原函数为准，不因前端反编译可得就宣称商业后台服务实现可得。
