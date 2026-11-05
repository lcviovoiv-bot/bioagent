# 运行证据核对与还原结论

基线614f223784f3dc48daa777192fe4237ca8aca1b7。2026-11-05核对，所有历史运行状态均是归档记录，不代表本轮实时生产检查。

1. 公开A1/retrieval：公开入口导出A1；retriever是LLM提示词选择。第16轮向量检索、第33轮主Agent定位不得采信。托管后端未取得完整源代码。
2. 目标平台HPC：11/3 rnaseq报告记80tasks/38process/59containers/472files，报告链四端点在7run全200；早期空reports不是接口缺失。原始大产物有部分仅引用另一机器绝对路径，未逐字节重验，报告声称与本轮原始验证分开。
3. 本产品执行：11/4 STATUS的pcr_simple provenance=reviewed-upstream-function-child，支持固定工具真实执行，不足以称完整A1生产验收。与VERIFIED-EXECUTION的restriction-site链也不混用。
4. R-006/R-007：真实A1/R有run、3模型响应、2执行块、4产物与一次冻结结算；x86环境独立R baseline与候选结果相同。原ARM对照5个LFC、13679个padj超预设容差，失败保留。该证据仅锁定环境和单任务。
5. R-008：WSL和cloudLinux各41例，通过真实私有SQLite/HTTP与synthetic provider/rates；不是生产模型账单和应用wallet闭环。
6. 11/3 wire-v2：Slurm7283206成功，145文件manifest匹配，6例Linux fake Docker wire通过；没有实际Docker daemon，不证明生产Docker授权、隔离、整树清理与恢复。
7. 264行矩阵混合工具和产品行为；16full仍可能参数/限制不同。不可计算完整还原率；126missing并非绝大多数必需GPU，有许多公开REST薄封装。
8. 2,204模块与74页为11/4订正；51是平台pipeline引用的模块子集，不是缺失的私有模块。目录/文档/容器声明/实际run provenance分别记录。
9. Deck普通HTML上传/PPTX解析不等于官方player、编辑器、重排与导出；需要本产品实现或合法获得依赖。
10. GPU提交仅pending后取消；具备create_job权限不等于实际GPU推理。MCP从“被废弃”到SMCP核心的修正在#93，不能按#92删除功能。
11. #77显示Gibson占位、GoldenGate部分占位、部分引物静默None；恢复源代码本身也可能恢复缺陷。执行计划要记录“忠实复现行为”和“修复科学功能”的版本差异。
12. 11/5引用更新为[@N]草稿→格式器→编号Markdown→PDF。归档技能文本不能证明phylo-cite实现源码存在；拟建本产品格式器需独立验证。

来源入口：docs/biomni-rebuild/research.md；docs/biomni-parity/STATUS-20261104.md；PARITY-MATRIX.md；docs/biomni-rebuild/production-plan-20261030/next/wire-v2-20261103/；rea-20261103/01_报告/；reverse-20261028/。

独立advisor复核结论：公开版本可重建；托管平台可按固定行为合同逐项重建，全域等价尚不可证明。资源缺口不能推出永久不可实现，旧“明确不复刻”应重新列入当前充分还原目标。文件hash只证明来源完整性，不能证明语义审读或功能正确。

## 11/4 Deck与SSE的新增订正（主控全文复核）

11/4的14份新增面报告已全文读取：早期“没有Deck产物/只有connected”被同日后续报告更新为真实3页Deck、341864字节PPTX、392767字节packed HTML、上传packed预览成功，以及2次完整session_status_update。官方Download文件报告含window.PhyloDeck/player版本，故不能继续以“始终缺官方bundle”作为目标平台观察边界。当前本仓是否已归档此packed文件的实际bytes与使用许可，仍须核对；报告指向另一机器C:/Users/LC/Desktop路径。本产品PPTX文本解析仍不等于viewer/player。编辑Save/Comment/Present全屏操作、PDF/SVG编辑仍无完整交互证据；官方截图有编辑器，而当前任务viewer无入口。Packed文件预览与任务Deck tab是不同入口，不能以一个入口无按钮断言全站无按钮。

11/4 Memory GET/PUT/恢复有实测；Session SSE通过改标题再恢复触发2个完整快照。Cron/Analytics 404只能记该账号/路径观察，不能证明功能永远不存在。raw HTML200为SPA shell，不证明admin数据可读。11/5两技能引用格式正文确有变化，与11/4仅updated_at刷新不同。

## 上游函数语义审查发现（advisor，只读）

- genetics.bayesian_finemapping_with_deep_vi：CPU torch.FloatTensor及现场新建小网络，不要求GPU或预训练权重，历史矩阵强依赖说法错误。torch.bernoulli离散采样的梯度路径与credible-set取cumsum<=阈值而未包含越阈项，需要独立科学验证。
- genetics.simulate_demographic_history：constant默认路径重复add_population('pop0')；sawtooth路径循环变量time遮蔽模块后又time.time，需分支回归。
- genetics.analyze_protein_phylogeny：默认fasttree却仅实现iqtree分支；失败时写固定protein1..4占位树，禁止作为真实分析成功产物发布。
- molecular_biology.digest_sequence：Biopython cut坐标直接用于Python切片，有坐标体系差异风险，应以已知片段手算与上游库坐标规范验证。
- Golden Gate SapI路径仍硬编码4nt overhang；PCR对alignment strand方向处理不足。上述均是静态代码发现，本轮未跑实验。

实施含义：复制原代码只能称来源一致。需分别记录原行为重现与修正后的科学工具版本，修复前不将占位或未经验证的算法结果标validated。每个缺陷建立明确输入、期望、负面结果与修复版本，禁止在同名“full”中隐去。

## 11/3补充三报告：源码全集、交叉映射和目录审计

主控读取固定SHA三篇全文。#51记115 process别名/80模块，观测36模块约45%，将MAKE_TRANSCRIPTS_FASTA订正为rsem/preparereference别名；#49人工映射32/34订正33/34。关键限制：原始rnaseq_run_api.json报告明确“已不在本地”，映射依赖人工整理；名称全部命中不能证明平台未改私有实现，也不能证明镜像等价。“平台就是原版没有额外步骤”须降为观察名字与上游声明相符。

#50目录审计用2088+123=2211历史TSV与上游master比较；11/4更新为2204，不能混合。缺失新增模块和保留旧名不唯一决定快照时间或同步算法，可能是选择性策展、分支pin、抓取缺漏；“早于10/13”和“增量追加不清理”只能作待证假设。该文未逐行比container和同名实现；目录不是可运行集合。

实施补充：为rnaseq 3.27.0完整pin建立别名→module→task→container→参数→I/O映射；baseline只覆盖实际观察分支，余下STAR/RSEM/UMI/rRNA等按独立验收扩展，不能把一个HISAT2+salmon run当全pipeline通过。静态DAG、include模块全集、任务trace分别保留。

## 原始附件可达性实查（本轮）

对报告所引以下路径做只读Get-Item未找到：D:/Bioserver/_rea_web/rnaseq_run_api.json、rnaseq_files.json、D:/Bioserver/_rea_web/artifacts/20261104/deck/airway_rnaseq_summary.deck.html、C:/Users/LC/Desktop/airway_rnaseq_summary.deck.html。这不证明其他机器或归档副本不存在；本机当前无法据此逐字节复验。报告正文与源码级后续报告均保留，其运行数字暂按归档主张引用。执行P01必须先定位授权归档副本、校验hash和来源，再把报告声称升级为本轮可核验证据。
