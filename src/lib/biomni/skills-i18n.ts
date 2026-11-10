/**
 * 技能页中文文案 —— 简介与分类的中文映射。
 *
 * 上游 skills-index.ts 由抓取页还原，description / category 均为英文原文；
 * 本文件只做「展示层」翻译，不改动 id、name 与抓取数据本身，便于随上游更新重建。
 */

export const CATEGORY_ZH: Record<string, string> = {
  "Data Analysis": "数据分析",
  "Data Discovery": "数据发现",
  "Drug Discovery": "药物发现",
  Epigenomics: "表观基因组学",
  "Experimental Design": "实验设计",
  "Functional Analysis": "功能分析",
  "Functional Genomics": "功能基因组学",
  General: "通用",
  "Genomics & Genetics": "基因组与遗传学",
  Integration: "多组学整合",
  Literature: "文献",
  "Molecular Design": "分子设计",
  "Multi-omics": "多组学",
  "Proteomics & Metabolomics": "蛋白质组与代谢组",
  Transcriptomics: "转录组学",
};

/** 技能简介中文版，键为 skills-index.ts 里的 id。 */
export const SKILL_DESC_ZH: Record<string, string> = {
  "bulk-omics-clustering":
    "用于对 bulk 转录组、蛋白质组或代谢组矩阵的样本或特征做聚类，识别由数据驱动的分组与模式。",
  "clinicaltrials-landscape":
    "通过 ClinicalTrials.gov API v2 按疾病、研究目的、干预类型、试验分期、状态或申办方，圈定一组边界清晰的注册试验记录并绘制全景，覆盖范围可审计留痕。不用于穷尽式的靶点开发、资产或企业管线盘点。",
  "flow-cytometry-analysis":
    "用于流式、质谱、CyTOF 或光谱细胞术 FCS 文件的自动化分析。覆盖采集与溢漏质控、补偿、arcsinh/logicle 变换、宽松的门控（含对照信息）、FlowSOM/CATALYST 聚类、免疫表型注释、跨样本定量、人工门控对账与 diffcyt 差异丰度分析。",
  "literature-preclinical":
    "用于聚焦「靶点—疾病」配对的临床前证据文献综述。抽取体外实验与细胞系、体内模型类型、剂量/给药途径、疗效、PK/PD 与毒性终点，评估跨模型一致性与 IND 申报缺口，输出带引用的叙述与证据表。",
  "proteomics-diff-exp":
    "用于质谱蛋白质组数据的差异蛋白丰度检验，采用 limma 与 DEqMS，含 PSM 感知的方差估计。",
  "rnaseq-fastq-to-counts":
    "用于把 bulk RNA-seq 原始 FASTQ 或 SRA/ENA/GEO 编号转成可直接做差异表达的基因计数矩阵，支持 STAR 或 Salmon/tximport。覆盖 reads 质控、参考索引构建、链特异性判断、单样本与合并计数，可在本地或 HPC 执行。",
  "tissue-expression-specificity":
    "用于判断人源靶点在哪些组织表达，并评估基于表达量的在靶安全性。整合 GTEx 与 Human Protein Atlas 组织谱，排序高基线器官，计算组织特异性/tau 与跨图谱一致性，标注重要器官风险；接受基因符号、Ensembl ID 或 UniProt 编号。",
  "adme-ml-modeling":
    "用于基于有标注的检测表，审计、训练、评估、保存并应用单终点小分子体外 ADME 监督模型。覆盖溶解度、渗透性、清除率、结合、转运体、CYP、hERG 或 BBB 等终点；含防泄漏的时间/骨架切分评估、截尾值处理、校准不确定度、适用域判定与模型包打分。",
  "antibody-developability-humanization":
    "用于评估或人源化已有的 mAb、IgG、Fv、scFv、VHH 或纳米抗体序列。覆盖序列风险位点与可开发性、MHC-II/HLA-DR 免疫原性、CDR 移植到人源胚系、框架回复突变与人源化程度评分。",
  "binder-antibody-design":
    "用于针对某个靶点（给定 PDB 结构或 UniProt ID）设计全新的蛋白/多肽结合物、mini-binder、抗体、纳米抗体、scFv 或 VHH。覆盖 RFdiffusion/RFantibody 骨架生成、ProteinMPNN 序列设计、共折叠验证、界面打分、表位命中率与候选排序。",
  "binding-affinity-ml-model":
    "用于基于 ChEMBL 的 IC50、Ki 或 Kd 数据训练并如实基准测试靶点特异的小分子亲和力/活性模型，含 QSAR、指纹、GNN 或 DeepPurpose 等方法；随后对外部化合物做筛选或重定位，寻找新的靶点活性骨架，并做骨架切分与适用域检验。",
  "bulk-rnaseq-counts-to-de-deseq2":
    "用于对 bulk RNA-seq 原始基因计数矩阵运行 DESeq2 差异表达，含标准化、对比设计与差异结果导出。",
  "cancer-cohort-genomics":
    "用于统计基因在各癌种或队列中的突变、扩增、缺失或合并体细胞变异频率。覆盖 cBioPortal、TCGA、MSK-IMPACT，支持泛癌比较、突变热点、等位基因分布与跨队列配对分析。",
  "cell-cell-communication":
    "用于从 scRNA-seq 数据推断并可视化配体—受体信号与细胞间通讯网络，采用 CellChat v2。",
  "cell-surface-antigen-discovery":
    "用于发现并排序肿瘤选择性、抗体可及的细胞表面抗原，服务于 ADC、CAR-T、双抗/T 细胞衔接器或放射性配体项目。整合单细胞肿瘤表达、表面拓扑、正常组织 HPA 安全性、可成药性与已知抗原对照。",
  "cell-therapy-car-design":
    "用于端到端的 scFv 型 CAR 设计，并结合对 T 细胞中混合型功能缺失 CRISPR-KO 增殖/适应性筛选的再分析。覆盖 MAGeCK 命中提名、DepMap 核查、第二代 CAR 架构、密码子优化 ORF，以及基于已验证 scFv 的慢病毒 GenBank 构件。",
  "cell-therapy-qc-scorecard":
    "用于对 CAR-T、CAR-NK、iPSC 衍生或原代细胞等细胞治疗产品做 scRNA-seq 批次质控、放行检测或批次比对。按身份/纯度、残余多能性、脱靶谱系、成熟度与技术质量打分，给出绿/黄/红结论。",
  "chembl-hit-series-sar-docking":
    "对任一蛋白靶点已知的 ChEMBL 命中做分诊：按活性与效率打分，聚类成化学系列，在系列内做 SAR（MCS、R 基团），用 Vina 对代表配体做对接，输出 PDF 报告与可交互 HTML 数据附录。起点是实验测定的 ChEMBL 生物活性，而非化合物库，也不做检测干扰筛查。触发场景：命中分诊、命中扩展、筛选命中、化学系列、SAR、基于靶点的分诊。",
  "chip-atlas-diff-analysis":
    "用于分组比较 ChIP-seq、ATAC-seq、DNase-seq 或亚硫酸氢盐测序实验，并通过 ChIP-Atlas 识别差异峰区或差异甲基化区域。",
  "chip-atlas-peak-enrichment":
    "用于检验给定基因组区域在 ChIP-Atlas 公共 ChIP-seq 峰集上的富集情况。",
  "chip-atlas-target-genes":
    "用于从公共 ChIP-seq 实验中，检索 ChIP-Atlas 为某转录因子预计算的靶基因。",
  "clinical-trial-design-simulation":
    "用于对两臂确证性临床试验做样本量估算、把握度计算、模拟或方案比较，终点支持生存、二分类或连续型。支持固定与适应性设计、期中监测、无效性、富集、样本量再估算，并验证把握度、I 类错误/FWER、时长与期望样本量。",
  "clinical-variant-allelic-series":
    "用于构建基因层面的临床等位基因系列，或按变异/残基划分的可操作性图谱。整合 ClinVar 与 CIViC，回答哪些突变致病、可干预或可成药，输出突变全景、棒棒糖图、证据等级与治疗矩阵。",
  "coexpression-network":
    "用于从 RNA-seq 数据构建基因共表达网络，识别模块、模块—性状关系与枢纽基因。",
  "consensus-disease-signature":
    "用于从多个 bulk RNA-seq 或芯片队列中推导跨研究一致的疾病表达特征。结合队列级差异表达与随机效应元分析、方向一致性检验、对照组敏感性检查、通路富集，输出核心上调/下调基因集。",
  "deconvolution-bulk-rnaseq":
    "用于借助带注释的单细胞参考，估计 bulk RNA-seq 中的细胞类型占比，并检验组间或时间点间的组成差异。支持 BayesPrism、DWLS，可选 MuSiC/Bisque，并给跨方法一致性。",
  "direction-of-effect-concordance":
    "用于判断某个治疗靶点应被抑制还是激活。整合人类遗传学、CRISPR/功能筛选、药物机制与小鼠表型，给出「激活 vs 抑制」的共识结论及置信度与矛盾标记；适用于激动剂/拮抗剂、LoF 保护/有害、靶点方向性等问题。",
  "disease-progression-longitudinal":
    "用于从纵向多组学或重复测量组学数据重建疾病进展轨迹、时间状态与患者异质性。",
  "drug-bioactivity-chembl":
    "用于从 ChEMBL 刻画化合物的活性、结合亲和力与靶点选择性，或为某靶点排序化合物。接受化合物名、ChEMBL ID 或 SMILES；覆盖 IC50/Ki/Kd 检测数据整理、在靶与脱靶活性、选择性窗口与靶点家族谱。",
  "drug-repurposing-indication-expansion":
    "用于借助 LINCS L1000/Connectivity Map（CMap）逆转疾病表达特征，为已上市或临床阶段药物提名新适应症。可从疾病名、上调/下调基因或差异表出发，侧重适应症扩展、Repurposing Hub 注释、对照设置与带临床注释的候选排序。",
  "drug-seq-analysis":
    "用于按化合物与剂量解析的差异表达（对照为匹配溶剂），含 FDR 控制与必备的溶剂—溶剂零假设对比。适用于 DRUG-seq 或板式 bulk RNA-seq 化合物筛选（counts+platemap 或带条形码 FASTQ）：逐孔质控、化合物/剂量差异表达、含 MoA 聚类的扰动特征、剂量反应/tPOD、通路与 TF 活性。不适用于单细胞或 Perturb-seq；此处孔即样本，不是细胞。",
  "elastic-net-biomarker-panel":
    "用于以弹性网或纯 LASSO 逻辑回归挑选精简的预测性生物标志物组合，含嵌套交叉验证、稳定性选择与独立队列验证。",
  "evidence-synthesis-meta-analysis":
    "用于跨研究或试验系统性合并效应量。支持连续、二分类与时间—事件终点，提供随机效应元分析、森林图、异质性/I²、PRISMA 式证据综述，并可上传效应量表。",
  "experimental-design-statistics":
    "用于设计基因组学或组学实验，含把握度与样本量计算、批次与协变量规划、重复设置与多重检验校正。",
  "fine-mapping-susie":
    "用于以 SuSiE 对单个 GWAS 位点做精细定位，识别可能的因果变异并计算 PIP 与 95% 可信集。要求血统匹配的 LD，内置 LD 不匹配诊断，接受 GWAS 汇总统计或编号，并用 GTEx/eQTL Catalogue 的 eQTL 与 ENCODE cCRE 注释变异。",
  "functional-enrichment-from-degs":
    "用于对差异表达结果运行 clusterProfiler 功能富集，含过表征分析与 GSEA，结果与图表可导出。",
  "generative-molecule-design":
    "用于面向靶点的目标导向小分子从头生成、先导生成或骨架跃迁。以图生成方法运行，目标可配置活性、成药性、可合成性、新颖性与可制造性，并给出逆合成路线；活性可用 oracle、QSAR 代理或对接评估。",
  "genetic-constraint-gating":
    "用于按 gnomAD 功能缺失约束对基因列表分诊，解读靶点安全性或敲除耐受性。检索 LOEUF、pLI、观测/期望比、LoF Z 与错义约束；解析别名；标注 LoF 不耐受、单倍剂量不足或剂量敏感基因，并提示对治疗模式的影响。",
  "genetic-variant-annotation":
    "用于为 VCF 变异注释基因与功能后果、临床意义、人群证据与致病性预测。",
  "grn-pyscenic":
    "用于从 scRNA-seq 数据推断转录因子基因调控网络与细胞水平 regulon 活性，采用 pySCENIC。",
  "immune-repertoire-airr":
    "用于分析 10x V(D)J、immunoSEQ、MiXCR 或 AIRR-C 数据的 TCR-seq / BCR-seq 免疫组库。覆盖克隆型、克隆扩增、多样性、CDR3 共享/公共克隆、V/J 使用、稀疏化曲线与组库重叠，适用于单细胞或 bulk AIRR 数据。",
  "knowledge-graph-target-reasoning":
    "用于通过多跳生物医学知识图谱推理发现并排序疾病治疗靶点。以 PrimeKG 网络传播/RWR 为主，可选合并 TxGNN 的药靶证据，返回带可解释证据路径的排序基因/蛋白；适用于疾病靶点提名或基于网络的优先级排序。",
  "large-scale-virtual-screening":
    "用于基于结构的对接或化合物库虚拟筛选，采用 AutoDock Vina。覆盖受体/库准备、天然配体再对接、命中排序、骨架聚类、前瞻性筛选，以及 actives-vs-decoys 基准（ROC-AUC、EF、BEDROC）。",
  "ligand-binding-mode-analysis":
    "用于分析配体在蛋白—配体共晶中的结合方式，可用 PDB ID、上传的 PDB/CIF，或经 RCSB 解析的靶点—配体对。识别口袋残基、重原子接触、氢键、离子/疏水/π/卤键相互作用，并用 PLIP 或几何回退给出置信等级。",
  "literature-deep-review":
    "用于需要精确引文、稳定句/图定位、主张—证据表、矛盾核查或可核对图片证据的审计级生物医学综述。检索全文，独立核验锚点与复用许可，交付 Markdown、机器可读证据与已核验 PDF；不适用于普通叙述性概览。",
  "literature-review":
    "用于任何需要跨多篇论文查找并综合证据的科学或生物医学问题，包括通用文献综述、关键论文检索、前沿进展总结与任意主题的证据综合。检索同行评议记录，以检索到的摘要或开放全文为依据，输出带引用叙述、结构化证据表与 PDF 报告。",
  "long-read-assembly":
    "对明确选定的长读长数据用生产级组装器做从头组装，或评估提供的草图；若生产级组装器/抛光工具不可用，则输出如实的计划命令并停在外部工具环节，不做替代。",
  "long-read-structural-variants":
    "对用户选定的 ONT 或 PacBio 长读长比对 BAM，用 Sniffles2 加 cuteSV 检出并规范化结构变异（或对比明确选定的第二套 callset），校验 BAM/参考一致性，报告描述性计数、长度分布与调用器一致性。不用于真值集基准、临床解读、reads 质控/碱基识别、组装、异构体定量、甲基化或 SNV/indel 检出。",
  "mendelian-randomization-twosamplemr":
    "用于基于 GWAS 汇总统计与遗传工具变量，以两样本孟德尔随机化检验暴露与结局的因果关系。",
  "methods-landscape-review":
    "用于比较计算方法、工具、算法或分析路线，并依据已发表基准给出选型建议。产出对比矩阵、性能记分卡、基准目录与分场景指引；也支持带引用核验的叙述性科学证据综合与证据表。",
  "microbiome-analysis":
    "用于基于已处理 ASV/OTU 特征表的双组 16S rRNA 扩增子分析。覆盖 α/β 多样性、ANCOM-BC2/ALDEx2/MaAsLin2 共识差异丰度、PICRUSt2 功能预测，以及短链脂肪酸、胆汁酸或色氨酸代谢能力的推断。",
  "microplate-layout-design":
    "用于设计随机化且均衡的微孔板布局，含对照、重复、边缘效应缓解与协变量感知的孔位分配。",
  "molecular-property-admet":
    "用于预测并比较基于 SMILES 的小分子理化性质、成药性与 ADMET。覆盖 Lipinski/Veber/QED、PAINS 与毒性基团警示、CYP 抑制、hERG、AMES、DILI、化合物标准化与命中分诊。",
  "multi-omics-integration":
    "用于以 MOFA+ 整合两个及以上组学层，识别共享与视角特异的潜在因子，分解方差并解释跨组学驱动因素。",
  "off-target-safety-pharmacology":
    "用于对给定小分子（名称、SMILES、InChIKey 或 ChEMBL ID）预测并基准测试脱靶或二次药理风险。构建 Bowes 式安全panel，联合正交预测器与 ADMET，区分目标靶点与脱靶，并按已测 ChEMBL 数据的充分性约束验证结论。",
  "omics-dataset-retrieval":
    "用于在 GEO、SRA、ArrayExpress、CELLxGENE 等库中查找、下载、编目并做相关性审计的公共组学数据集。也适用于整理数据图谱或组建跨研究组学队列，即使用户未指明具体数据集或数据库。",
  "open-targets":
    "通过 Open Targets Platform 检索并按总体关联度排序疾病相关靶点；在可配置预算内分页拉取有界证据记录，区分数据源与数据类型语义并标注完整性；生成含确定性图表的规范 PDF 报告与 GenerateImage 信息图。适用于用 Open Targets Platform GraphQL API 做疾病治疗靶点优先级排序。",
  "pcr-primer-design":
    "用于为 PCR、qPCR、TaqMan 检测、基因分型、克隆或测序应用设计并验证引物或探针。",
  "pharmacovigilance-ae-signal-detection":
    "用于从 FDA FAERS/OpenFDA 检出药物、类别或靶点的上市后不良事件信号。计算 ROR、PRR、卡方与 FDR 失衡性，映射 MedDRA 分类，过滤报告伪影，并与 FDA 标签警示对比；适用于药物警戒、副作用、已标注 vs 未标注事件等问题。",
  "phylo-create-skill":
    "用于创建或修订可复用的 BioAgent 技能，包括灵活的科学工作流与严格按文件输入执行的分析。",
  "pipeline-from-analysis":
    "用于把本次分析、笔记本或 BioAgent 会话转成可复现、可重跑的 Nextflow 流水线（含 nf-core 风格）。读取会话轨迹，把步骤映射到 nf-core 组件或本地模块，在方案审批处暂停，组装可移植流水线，在 BioAgent HPC 上验证，并如实报告输出一致性。",
  "pipeline-hpc-validate":
    "用于在交付前于 BioAgent HPC 验证 Nextflow 流水线仓库：本地预检（打包规则、平台自有的配置键、配置分层）、一次 hpcrunpipeline 运行与受限调试，以及与某次会话输出的如实一致性报告。由 pipeline-from-analysis 调用，也可用于任意自定义流水线仓库。",
  "pipeline-module-author":
    "用于按 nf-core 规范向 Nextflow 仓库添加一个流水线步骤：从离线索引引入 nf-core 模块或子工作流（GitHub → 随包快照 → 仅容器回退），或按 nf-core 约定脚手架化并 lint 一个包装会话代码的本地模块；同时把工具命令参数拆分为结构化输入、模块已设置的参数与 ext.args。由 pipeline-from-analysis 调用。",
  "pkpd-pharmacometrics":
    "用于基于 NONMEM 风格的浓度—时间数据，以 nlmixr2/rxode2 拟合群体 PK 或 PK/PD 模型。覆盖房室吸收/清除模型、Emax/效应室/间接反应、协变量、VPC、多剂量模拟、暴露—反应，以及由有来源靶点窗口约束的方法学剂量选择。",
  "polygenic-risk-score-prs-catalog":
    "用于按 PGS Catalog 权重计算一个或多个性状的多基因风险评分，含等位基因对齐与人群水平评分比较。",
  "pooled-crispr-screens":
    "用于分析以单细胞 RNA-seq 为读出（如 Perturb-seq 或 CROP-seq）的混合型 CRISPR 筛选，把 guide 与转录表型关联起来。",
  "protein-structure-prediction":
    "用于由序列、FASTA、基因名或 UniProt 编号，以 AlphaFold2、Boltz-2、Chai-1 或 ESMCFold2 预测蛋白或复合物三维结构。返回 PDB/CIF、逐残基 pLDDT、pTM、置信区间与 UniProt 结构域摘要，并支持明确要求的跨方法比较。",
  "rare-disease-case-prioritization":
    "用于针对单个病例对既有的罕见病—基因假设做优先级排序，运行确定性的、失败即拦断的证据门控级联，为每个假设标注明确证据状态，含矛盾点、缺失证据代码、弃权说明、来源追溯与可选的再分析差异。",
  "real-world-evidence":
    "用于在结构化 EHR 或理赔数据上运行可配置的真实世界证据队列研究。覆盖基于诊断编码的队列构建、Table 1、治疗模式、Kaplan-Meier/地标生存、受 EPV 约束的 Cox 模型，以及从 MIMIC-IV 适配到其他疾病或数据集。",
  "scaffold-and-ring-systems-analysis":
    "用于在小分子数据集（SMILES 的 CSV/TSV/SMI）中找出骨架或环系并统计出现频次。骨架分析覆盖完整核心框架：Bemis-Murcko、通用 Bemis-Murcko 或常见核心片段；环系分析覆盖稠合或螺环环集、通用环系或单个环。返回频次排序表、逐分子归属与结构网格图。不用于匹配分子对、R 基团 SAR、聚类或性质预测。",
  "scatac-multiome-analysis":
    "用于 scATAC-seq、snATAC-seq 或 10x Multiome 染色质可及性数据（fragments 或 Cell Ranger ATAC/ARC 输出）：fragments 优先的质控、LSI 聚类、MACS3 峰重召回、基因活性与差异可及性。对配对的 RNA+ATAC Multiome，额外提供配对与基因组一致性门控、带模态权重的 WNN 联合嵌入、整合指标与含重复的差异丰度分析。非配对/对角 RNA+ATAC 或 CITE-seq 会转到多模态整合技能。",
  "scrna-disease-drug-discovery":
    "用于面向疾病的端到端 scRNA-seq 分析，整合细胞状态、差异表达与人类遗传学证据来排序治疗靶点。",
  "scrna-trajectory-inference":
    "用于从 scRNA-seq 推断分化或疾病轨迹，含伪时间、分支结构、RNA velocity、终末状态与细胞命运概率。",
  "scrnaseq-scanpy-core-analysis":
    "用于用 Python 的 Scanpy 完成 scRNA-seq 全流程分析，从原始计数与质控，到标准化、整合、聚类、标记基因检测、细胞类型注释与可视化。",
  "scrnaseq-seurat-core-analysis":
    "用于用 R 的 Seurat 完成 scRNA-seq 全流程分析，从原始计数与质控，到标准化、整合、聚类、标记基因检测、细胞类型注释与可视化。",
  "sgrna-design":
    "用于为敲除、CRISPRi 或 CRISPRa 查找或设计 CRISPR guide RNA，支持 SpCas9、SaCas9 或 Cas12a。优先采用实验验证过的 Addgene/文献 guide，其次为 CRISPick 与基于规则的设计，覆盖人、小鼠、大鼠等物种的阵列式或混合型筛选。",
  "signature-response-enrichment":
    "用于检验治疗失败的患者是否保留了更高的特定基因特征活性。对治疗中各时间点做 GSVA 相对基线的变化，在终点比较应答者与非应答者，并在独立 bulk 转录组队列中检验方向性重复。",
  "signature-reversal-lincs":
    "当需要把一个上调/下调基因特征、差异表达结果或 GEO/CREEDS 特征拿到 LINCS L1000/Connectivity Map（CMap）中查询、以寻找能逆转或模拟它的小分子时使用。覆盖连接性评分、可重复性、阳性对照与 MOA/靶点/临床分期注释；接受自定义特征，也包含未上市化合物。",
  "single-cell-census-query":
    "用于在 CZ CELLxGENE Census 中查询一组基因在各类细胞中的表达，或基于公开单细胞图谱做供体水平的伪 bulk 疾病 vs 对照差异表达。为某组织中的基因产出细胞类型表达与病例对照证据。",
  "single-cell-multimodal-integration":
    "整合配对 CITE-seq（RNA + 抗体衍生标签），含模态特异的质控、dsb 或 CLR 的 ADT 标准化、Seurat WNN、可选 totalVI、聚类、注释与含重复的差异丰度。配对的 RNA+ATAC 请转到 scatac-multiome-analysis；不受支持的非配对或嵌合设计会直接停止。",
  "spatial-transcriptomics":
    "由显式清单与文件特征判别 Visium 或 Xenium，输入含糊时停止。运行保留的 Visium spot 质控、聚类与空间可变基因流程；为 Xenium 增加转录本与阴性对照质控及分割评估；跨平台共用生态位、SVG、含重复的差异表达与假设级细胞通讯。适用于端到端分析 10x Visium 或 Xenium 空间转录组。",
  "survival-analysis-clinical":
    "用于临床时间—事件分析，含 Kaplan-Meier 曲线、log-rank 检验、Cox 比例风险回归、协变量与风险分层。",
  "target-tractability-druggability":
    "用于评估人源靶点是否可成药以及哪种治疗模式最可行。整合 Open Targets 可成药性、已知药物、DepMap 必需性、安全性、结构口袋检测，以及小分子、抗体或降解剂的证据；适用于可成药口袋或模式选择类问题。",
  "targeted-degrader-design":
    "用于为某蛋白设计并计算分诊异双功能 PROTAC 或靶向降解剂。覆盖 CRBN/VHL E3 选择、弹头与出口向量、连接子枚举、RDKit 组装、bRo5/ADMET 打分、对接、候选排序与可选的 ternary 复合物建模。",
  "upstream-regulator-analysis":
    "用于通过把差异表达基因与 ChIP-Atlas 结合证据整合，识别驱动 RNA-seq 差异表达模式的转录因子与上游调控因子。",
  "variant-calling-from-sequencing":
    "用于从 FASTQ、BAM/CRAM 或调用器 VCF 中检出并基准测试 WES/WGS 及短读长/长读长的胚系 SNV/indel。覆盖 GATK/DeepVariant、VCF 规范化、调用器一致性、GIAB/hap.py 准确性、覆盖度、Ti/Tv 与 dbSNP 质控。",
  "virtual-cell-perturbation":
    "用于预测或基准测试单细胞对 CRISPR、CRISPRi 或 CRISPRa 扰动的转录响应。在 Perturb-seq/GEARS 格式数据上评估 scGPT、GEARS、scFoundation 或 CellFlow 等虚拟细胞模型，含未见扰动的泛化与留出差异表达指标。",
  "gwas-to-function-twas":
    "用于通过全转录组关联研究（TWAS）把 GWAS 位点连接到候选因果基因与治疗靶点。",
  "med-chem-filters":
    "用于对一组小分子（SMILES、CSV/TSV、Excel .xlsx、SDF 或 InChI）应用药物化学过滤器：assay-interference 警示（PAINS）、反应性与毒性结构警示（Brenk、NIH、ChEMBL 警示集）、NIBR 严重度、Lilly MedChem 扣分、类药性规则（Ro5、Veber、lead-like、CNS 等）与化学合理性检查，基于 RDKit FilterCatalog 与 datamol-io/medchem。先解读数据集并询问要应用哪些过滤器、以及采用拒绝（严格通过/不通过）、打分（扣分、严重度）还是专家规则集共识（可配置的一致性启发式），再执行过滤；用户授权时只应用共识结果。返回带全部分数的通过/未通过数据集，以及 md 与 html 报告。不用于数据集清洗（请用 molecular-dataset-qc）或 ADMET 性质预测（请用 molecular-property-admet）。",
  "biomol-structure-prep":
    "为蛋白或蛋白-配体结构（PDB ID 或上传 PDB/mmCIF）做模拟前处理：去除缓冲液与体相水，保留辅因子、金属、糖链与共价配体，补全缺失残基与原子，按指定 pH 分配质子化态，输出清洗后的 PDB、mol2/SDF 以及准备报告。不用于从序列预测结构、对接本身或力场参数化。",
  "free-wilson-analysis":
    "对同一母核的小分子系列做 Free-Wilson 分析（单一活性终点）：在 R 基拆分的基础上用岭回归拟合并加性贡献，做交叉验证，标出数据无法支撑的预测，指出需要补测的化合物，并给出未测 R 基组合的推荐顺序。不用于 MMP、骨架普查或一般描述符 QSAR。",
  "library-design-enumeration":
    "用酸与胺砌块枚举组合库、生成筛选板：RDKit 酰胺缩合、类药性（Lipinski/Veber）、PAINS 与毒性基团筛查、多样性聚类、与 Broad Hub 的新颖性比对，并输出 PDF 报告。适用于组合库枚举、基于反应的虚拟合成、按类药性与结构警示做初筛。",
  "matched-molecular-pairs":
    "在小分子活性系列中分析匹配分子对（MMP），量化可支持的结构改造、多性质权衡、活性悬崖与上下文依赖效应。支持用户 CSV/TSV 数据或指定 ChEMBL 靶点，报告支持度与 bootstrap 不确定性，并给出可验证的类似物假设。不用于 QSAR 训练、全新设计、逆合成或独立 ADMET 预测。",
  "molecule-clustering":
    "把小分子数据集（对话里的 SMILES、CSV/TSV/SMI、SDF、MOL）按结构或性质聚类并映射化学空间：在 Morgan 指纹、RDKit 描述符或 CheMeleon 嵌入上运行 Butina、层次聚类、HDBSCAN、k-means 或 BitBIRCH，并用 MDS、UMAP、t-SNE、TMAP、PCA 降维。返回聚类归属、代表分子与可交互 HTML 总览。不用于骨架计数、MMP、模型训练或虚拟筛选。",
  "positional-analog-scanning":
    "通过把取代基移动到各个含氢位置、把芳环 C–H 换成氮、或在标记的骨架连接点上装饰，批量生成类似物候选；先给出可调的默认扫描方案与位点预览，再导出去重的类似物 SMILES CSV/SDF 和可交互 HTML 汇总。用于位置类似物枚举，不用于活性预测或逆合成。",
  "r-group-decomposition":
    "把同一母核的小分子系列（SMILES 的 CSV/TSV/SMI，可带活性列）拆成公共母核与 R 基（R1、R2…）。必要时先用 molecular-dataset-qc 清洗，采用用户指定母核或自动挑选，输出 R 基表、逐个高亮 R 基的结构网格，以及 R 基对的 SAR 热图。不用于骨架频次统计、MMP 或活性预测。",
  "regvelo":
    "通过 BioAgent HPC 的 RegVelo 工具运行调控 RNA velocity、细胞命运、转录因子扰动与马尔可夫模拟分析，使用随包工作流脚本、预训练的小鼠与斑马鱼模型、示例数据与教程。适用于 RegVelo、调控 RNA velocity、免重训的预训练模型、基因调控先验（prior-GRN）整合、CellRank 命运概率、in silico TF 敲除与扰动筛选。",
  "small-molecule-featurization":
    "把一批小分子（对话里的 SMILES、CSV/TSV、SDF、MOL、MOL2）转成机器学习或相似性分析用的特征向量：Morgan/ECFP 指纹、RDKit 或 Mordred 描述符、预训练基础模型嵌入（默认 CheMeleon，可选 MiniMol、MoLFormer）。先用 molecular-dataset-qc 清洗，输出对齐的 Parquet 特征、方法说明与可交互 HTML 报告。不用于训练模型、性质预测或虚拟筛选。",
  "synthesizability-and-building-block-scoring":
    "按与路线无关的可构建性给一组小分子排序：RDKit SAscore、可解释的复杂度描述符、BRICS/RECAP 片段，以及与带日期砌块目录的精确或近似匹配。分别报告可得性、结构复杂度与不受支持的片段，并解释每一项扣分。用于可合成性或砌块初筛，不用于逆合成、路线设计、收率预测或全新设计。",
  "tusoai":
    "在具备所需 API key、且改动范围可控时，用 TusoAI 外部 API 做快速多轮迭代的方法开发。覆盖评估器保真、可持久检查点、可恢复的多机搜索、历史复盘与失败恢复。",
  "tusoskill":
    "用 BioAgent 原生的「基准优先」迭代做计算方法开发，适合大范围重构、GPU 密集、目标不清晰或没有外部 API key 的场景。覆盖过拟合检查、可持久状态、多轮评估与可复现的方法打包。",

};

/** 取中文简介；没有译文时回落到原英文，避免出现空白卡片。 */
export function skillDescZh(id: string, fallback: string): string {
  return SKILL_DESC_ZH[id] ?? fallback;
}

/** Product display only: preserve upstream IDs, routes and captured source. */
export function skillDisplayName(id: string, fallback: string): string {
  return id === "phylo-create-skill" ? "bioagent-create-skill" : fallback;
}

/** 取中文分类名；未知分类原样返回。 */
export function categoryZh(category: string): string {
  return CATEGORY_ZH[category] ?? category;
}

/** 上游 "Last updated 2026年10月21日" -> "更新于 2026年10月21日"。 */
export function updatedZh(label: string): string {
  return label.replace(/^Last updated\s*/i, "更新于 ");
}
