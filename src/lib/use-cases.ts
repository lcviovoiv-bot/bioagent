/**
 * Published use-case catalog. Twenty real research sessions were captured on
 * 2026-12-02; this file keeps only the catalogue metadata. Session transcripts
 * and delivered files are NOT committed — /research/cases renders summaries,
 * counts and method notes so a reader can judge what each run proves without
 * downloading 1.6 GB of artifacts.
 *
 * English title/summary are the canonical strings; titleZh/summaryZh are the
 * reviewed Chinese pair. Scale numbers (messages / toolCalls / artifacts.count)
 * come from the capture manifest and are pinned by tests/use-cases-catalog.test.ts.
 *
 * Tool identifiers are the ones actually invoked in each replay. The capture
 * platform prefixes its own resource-lookup tool with the upstream project
 * name; that prefix is dropped here so public copy never carries the vendor
 * mark. Nothing else about the tool set is rewritten.
 */

import type { Locale } from "@/lib/i18n/messages";

export type UseCaseDomain =
  | "transcriptomics"
  | "single-cell"
  | "spatial-transcriptomics"
  | "statistical-genetics"
  | "genomics"
  | "regulatory-genomics"
  | "proteomics"
  | "structural-biology"
  | "protein-design"
  | "drug-discovery"
  | "microbiome"
  | "clinical-data"
  | "clinical-trials";

export type UseCaseArtifacts = {
  /** Number of delivered files in the capture set. */
  count: number;
  /** Distinct file extensions, ordered by frequency. */
  kinds: string[];
};

export type UseCase = {
  slug: string;
  /** English canonical title. */
  title: string;
  /** Reviewed Chinese title. */
  titleZh: string;
  /** English canonical summary. */
  summary: string;
  /** Reviewed Chinese summary. */
  summaryZh: string;
  domain: UseCaseDomain;
  /** Tool names actually invoked in the session, at most eight. */
  tools: string[];
  artifacts: UseCaseArtifacts;
  /** Message count from the capture manifest. */
  messages: number;
  /** Tool-call count from the capture manifest. */
  toolCalls: number;
  /** Three to five Chinese statements about what the run demonstrates. */
  highlights: string[];
  /** Chinese method note: input, steps, output. 80–140 characters. */
  method: string;
};

/**
 * Where the catalogue came from. `cases`, `messages` and `files` are read from
 * MANIFEST.json counts (use_cases / replay_messages / result_files);
 * `toolCalls` is the aggregate recorded in the same capture report (1,372).
 */
export const USE_CASE_SOURCE = {
  manifest: "E:/rea-20261202/use-cases/MANIFEST.json",
  collectedAt: "2026-12-02",
  cases: 20,
  messages: 2778,
  toolCalls: 1372,
  files: 418,
} as const;

export const USE_CASE_DOMAINS: { id: UseCaseDomain; en: string; zh: string }[] = [
  { id: "transcriptomics", en: "Transcriptomics", zh: "转录组" },
  { id: "single-cell", en: "Single-cell", zh: "单细胞" },
  { id: "spatial-transcriptomics", en: "Spatial transcriptomics", zh: "空间转录组" },
  { id: "statistical-genetics", en: "Statistical genetics", zh: "统计遗传" },
  { id: "genomics", en: "Genomics", zh: "基因组" },
  { id: "regulatory-genomics", en: "Regulatory genomics", zh: "调控基因组" },
  { id: "proteomics", en: "Proteomics", zh: "蛋白质组" },
  { id: "structural-biology", en: "Structural biology", zh: "结构生物学" },
  { id: "protein-design", en: "Protein design", zh: "蛋白设计" },
  { id: "drug-discovery", en: "Drug discovery", zh: "药物发现" },
  { id: "microbiome", en: "Microbiome", zh: "微生物组" },
  { id: "clinical-data", en: "Clinical data", zh: "临床数据" },
  { id: "clinical-trials", en: "Clinical trials", zh: "临床试验" },
];

export const USE_CASES: UseCase[] = [
  {
    slug: "deseq2-rna-seq-analysis",
    title: "DESeq2 RNA-seq Analysis",
    titleZh: "DESeq2 转录组差异表达分析",
    summary:
      "Differential expression on 143 human liver biopsies with DESeq2, from raw counts through pathway enrichment to a typeset PDF report.",
    summaryZh:
      "对 143 例人肝活检原始计数做 DESeq2 差异表达，从标准化、通路富集一路做到排版好的 PDF 报告。",
    domain: "transcriptomics",
    tools: ["ExecuteCode", "Read", "PlanWrite", "ResourcesLookup", "WebFetch", "Bash", "WebSearch", "ExitPlanMode"],
    artifacts: { count: 21, kinds: ["png", "csv", "rds", "pdf", "ipynb"] },
    messages: 106,
    toolCalls: 52,
    highlights: [
      "从原始计数到标准化、差异检验、通路富集，整条链路跑通。",
      "差异结果与富集表全部落成 CSV，每个基因都能回查。",
      "产出图文报告 PDF，方法、结果与结论分段呈现。",
      "中间 R 对象保留，换阈值或重绘图不用从头再算。",
    ],
    method:
      "输入是 MASH 与正常肝组织的原始计数矩阵。智能体先核验样本分组，用 DESeq2 做标准化与差异检验，再对上下调基因做 GO 与 KEGG 富集，最后把表格和图汇编成 PDF 报告。",
  },
  {
    slug: "survival-analysis",
    title: "Survival Analysis",
    titleZh: "乳腺癌生存分析与风险分层",
    summary:
      "Cox models and Kaplan–Meier curves on breast cancer clinical data, with proportional-hazards checks and a PDF report.",
    summaryZh:
      "在乳腺癌临床数据上做 Cox 回归与 Kaplan–Meier 曲线，检验比例风险假设并输出 PDF 报告。",
    domain: "clinical-data",
    tools: ["Read", "ExecuteCode", "PlanWrite", "ResourcesLookup", "Bash", "AskUserQuestion", "ExitPlanMode"],
    artifacts: { count: 21, kinds: ["svg", "png", "csv", "pdf", "md", "rds", "ipynb"] },
    messages: 63,
    toolCalls: 32,
    highlights: [
      "按预后因素分层画出多组生存曲线，风险组差异直观可比。",
      "Cox 系数与比例风险检验单独成表，假设是否成立有据可查。",
      "图表同时给 PNG 与 SVG，报告与二次排版都能直接用。",
    ],
    method:
      "输入是带随访时间与结局的乳腺癌临床表。智能体先清洗协变量、做单因素筛查，再拟合多因素 Cox 模型并检验比例风险假设，绘制生存曲线与森林图，最后汇总成 PDF。",
  },
  {
    slug: "binder-design",
    title: "Binder Design",
    titleZh: "PCSK9 结合蛋白设计与优化",
    summary:
      "RFDiffusion backbones plus ProteinMPNN sequences for a PCSK9 binder, ranked by predicted affinity and interface contacts.",
    summaryZh:
      "用 RFDiffusion 生成骨架、ProteinMPNN 优化序列，再按预测亲和力与界面接触排序 PCSK9 结合蛋白候选。",
    domain: "protein-design",
    tools: ["ExecuteCode", "Read", "PlanWrite", "ResourcesLookup", "WebFetch", "Bash", "AskUserQuestion", "LiteratureSearch"],
    artifacts: { count: 62, kinds: ["pdb", "trb", "fa", "png", "pdf", "csv", "ipynb"] },
    messages: 170,
    toolCalls: 75,
    highlights: [
      "从骨架生成到序列设计再到打分排序，蛋白设计主流程完整走通。",
      "33 个 PDB 与 11 个 trb 轨迹文件保留，候选结构可逐个复查。",
      "排序表给出前三个候选序列及其预测指标，结论可追溯。",
      "报告里的长度与界面接触数直接取自结构文件，不是估计值。",
    ],
    method:
      "输入是 PCSK9 催化域结构与设计约束。智能体先用 RFDiffusion 采样骨架，再用 ProteinMPNN 为每个骨架设计序列，计算界面接触与预测亲和力后排序，最后输出候选序列表与 PDF 报告。",
  },
  {
    slug: "primer-design",
    title: "Primer Design",
    titleZh: "Cas13 蛋白序列核验与克隆引物设计",
    summary:
      "ORF verification, HEPN domain detection and homology checks on a putative Cas13 protein, ending in cloning primers.",
    summaryZh:
      "对一条候选 Cas13 蛋白做 ORF 核验、HEPN 结构域识别与同源比对，最后给出克隆引物。",
    domain: "genomics",
    tools: ["ExecuteCode", "ResourcesLookup", "PlanWrite", "WebSearch", "WebFetch", "Bash", "Read", "ExitPlanMode"],
    artifacts: { count: 2, kinds: ["json", "ipynb"] },
    messages: 113,
    toolCalls: 57,
    highlights: [
      "3,153 bp 开放阅读框被判为干净单 ORF，无内部终止密码子。",
      "HEPN 结构域与同源比对分开核验，不只凭序列相似下结论。",
      "交付结构化 JSON，四步结论各自带字段，便于二次核对。",
    ],
    method:
      "输入是一条候选 Cas13 的核酸与蛋白序列。智能体先定位起始与终止密码子核验 ORF，再扫描 HEPN 结构域、做同源比对，据此设计克隆引物，并把四步结果写入结构化 JSON。",
  },
  {
    slug: "gene-regulatory-network-analysis",
    title: "Gene Regulatory Network Analysis",
    titleZh: "胶质母细胞瘤基因调控网络推断",
    summary:
      "pySCENIC regulon inference on malignant glioblastoma cells, with AUCell activity scoring and subtype comparison.",
    summaryZh:
      "在胶质母细胞瘤恶性细胞上用 pySCENIC 推断调控子，计算 AUCell 活性并比较亚型差异。",
    domain: "regulatory-genomics",
    tools: ["ExecuteCode", "Bash", "Read", "PlanWrite", "ResourcesLookup", "AskUserQuestion", "ExitPlanMode"],
    artifacts: { count: 15, kinds: ["png", "csv", "h5ad", "pdf", "ipynb"] },
    messages: 273,
    toolCalls: 136,
    highlights: [
      "7,991 个恶性细胞、60 位供体的调控网络一次推断完成。",
      "调控子活性按亚型汇总，差异调控子单独成表。",
      "中间 h5ad 保留，换分辨率或换亚型标签可复用。",
      "TF—靶基因邻接表输出前 1000 条，网络可直接重绘。",
    ],
    method:
      "输入为胶质母细胞瘤单细胞表达矩阵与细胞类型注释。智能体先筛恶性细胞并选高变基因，用 pySCENIC 推断调控子，再用 AUCell 打分，按亚型比较活性差异，最后出图并汇编 PDF。",
  },
  {
    slug: "polygenic-risk-score-analysis",
    title: "Polygenic Risk Score Analysis",
    titleZh: "心血管代谢性状多基因风险评分",
    summary:
      "PGS Catalog scoring for cardiometabolic traits on 1000 Genomes samples, with distribution and correlation dashboards.",
    summaryZh:
      "基于 PGS Catalog 在 1000 Genomes 样本上计算心血管代谢性状评分，并输出分布与相关性面板。",
    domain: "statistical-genetics",
    tools: ["ExecuteCode", "Read", "Bash", "PlanWrite", "Edit", "ResourcesLookup", "ExitPlanMode", "ToolSearch"],
    artifacts: { count: 39, kinds: ["svg", "png", "csv", "pdf", "rds", "txt", "ipynb"] },
    messages: 95,
    toolCalls: 49,
    highlights: [
      "多个心血管代谢性状的评分一次算完，样本层面可直接比较。",
      "评分分布、性状相关矩阵与人群热图成套输出。",
      "每张图同时给位图与矢量图，报告排版不糊。",
    ],
    method:
      "输入是 1000 Genomes 示例基因型与 PGS Catalog 权重。智能体先对齐变异标识与效应等位基因，逐性状计算加权评分，再做标准化与相关性分析，最后生成面板图与报告文本。",
  },
  {
    slug: "fine-mapping-analysis",
    title: "Fine-mapping Analysis",
    titleZh: "PROX1 位点 2 型糖尿病精细定位",
    summary:
      "SuSiE fine-mapping of the PROX1 type 2 diabetes locus, with credible sets annotated against eQTL and regulatory tracks.",
    summaryZh:
      "用 SuSiE 对 PROX1 的 2 型糖尿病位点做精细定位，并把可信集与 eQTL、调控注释对齐。",
    domain: "statistical-genetics",
    tools: ["ExecuteCode", "Bash", "WebSearch", "Read", "PlanWrite", "AskUserQuestion", "ResourcesLookup", "ExitPlanMode"],
    artifacts: { count: 8, kinds: ["png", "csv", "md", "ipynb"] },
    messages: 216,
    toolCalls: 108,
    highlights: [
      "95% 可信集收敛到单个变异 rs340874，后验概率接近 1。",
      "可信集成员逐个标注 eQTL 与调控证据，机制讨论有依据。",
      "ELBO 收敛曲线一并输出，迭代是否稳定可自查。",
    ],
    method:
      "输入是 PROX1 区域的 GWAS 汇总统计与 LD 参考。智能体先做区域关联与 LD 矩阵，运行 SuSiE 得到可信集，再叠加 GTEx eQTL 与 ENCODE 调控注释，最后输出定位报告与图。",
  },
  {
    slug: "binding-affinity-ml-model-building",
    title: "Binding Affinity ML Model Building",
    titleZh: "PCSK9 结合亲和力图神经网络建模",
    summary:
      "A GNN trained on ChEMBL PCSK9 inhibitors to predict binding affinity, with chemical-space views of novel scaffolds.",
    summaryZh:
      "用 ChEMBL 的 PCSK9 抑制剂训练图神经网络预测结合亲和力，并用化学空间图展示新骨架。",
    domain: "drug-discovery",
    tools: ["ExecuteCode", "PlanWrite", "Read", "EnvDetail", "TraceReview"],
    artifacts: { count: 6, kinds: ["png", "svg", "ipynb"] },
    messages: 70,
    toolCalls: 34,
    highlights: [
      "654 个化合物经活性筛选与去重后进入训练集。",
      "模型评估曲线与化学空间 UMAP 一起给出，不只看单一指标。",
      "新骨架以网格图呈现，便于人工挑下一轮验证对象。",
    ],
    method:
      "输入是 ChEMBL 中 PCSK9 相关靶点的活性记录。智能体先清洗与去重化合物、统一活性单位，再构建分子图训练 GNN，做交叉验证评估，最后用化学空间图筛出新骨架。",
  },
  {
    slug: "biomarker-panel-design",
    title: "Biomarker Panel Design",
    titleZh: "治疗反应生物标志物组合筛选",
    summary:
      "LASSO feature selection on GSE95640 expression data to build a treatment-response panel, with cross-validated AUC.",
    summaryZh:
      "在 GSE95640 表达数据上用 LASSO 筛选特征，构建治疗反应标志物组合并给出交叉验证 AUC。",
    domain: "clinical-data",
    tools: ["ExecuteCode", "Read", "PlanWrite", "Bash", "WebFetch", "WebSearch", "AskUserQuestion", "ExitPlanMode"],
    artifacts: { count: 28, kinds: ["png", "csv", "svg", "rds", "pdf", "tex", "md", "html", "rmd", "ipynb"] },
    messages: 157,
    toolCalls: 79,
    highlights: [
      "542 例样本进入建模，LASSO 在交叉验证内选特征，避免泄漏。",
      "特征稳定性与系数方向单独成表，组合不是一次抽签的结果。",
      "校准曲线与 AUC 分布一并给出，区分度与校准度都看。",
      "报告源码含 Rmd 与 TeX，排版可原样重跑。",
    ],
    method:
      "输入是 GSE95640 的表达矩阵与治疗反应标签。智能体先做质控与批次检查，在交叉验证框架内用 LASSO 选特征并拟合模型，评估 AUC 与校准度，最后输出组合表、图表与 PDF。",
  },
  {
    slug: "variant-annotation",
    title: "Variant Annotation",
    titleZh: "心血管代谢变异功能注释",
    summary:
      "VEP-based annotation of a cardiometabolic VCF, covering consequence types, pathogenicity scores and gene burden.",
    summaryZh:
      "用 VEP 注释心血管代谢 VCF，覆盖变异后果类型、致病性打分与基因负荷。",
    domain: "genomics",
    tools: ["ExecuteCode", "Read", "Bash", "PlanWrite", "WebSearch", "ResourcesLookup", "ExitPlanMode"],
    artifacts: { count: 8, kinds: ["png", "pdf", "ipynb"] },
    messages: 137,
    toolCalls: 71,
    highlights: [
      "每条变异拿到后果类型、影响等级与临床意义三类注释。",
      "致病性打分与等位基因频率分布分开作图，异常值易定位。",
      "按基因聚合的负荷图指出承担多数变异的少数基因。",
    ],
    method:
      "输入是一份心血管代谢相关的 VCF。智能体先校验参考基因组与变异格式，调用 VEP 注释后果与临床意义，再按基因与影响类别聚合统计，最后出图并写 PDF 报告。",
  },
  {
    slug: "mendelian-randomization",
    title: "Mendelian Randomization",
    titleZh: "LDL 胆固醇与冠心病的孟德尔随机化",
    summary:
      "Two-sample MR testing whether LDL cholesterol causally affects coronary heart disease, with sensitivity analyses.",
    summaryZh:
      "用两样本孟德尔随机化检验 LDL 胆固醇对冠心病是否有因果效应，并做多项敏感性分析。",
    domain: "statistical-genetics",
    tools: ["ExecuteCode", "Read", "PlanWrite", "Bash", "AskUserQuestion", "Edit", "TraceReview", "Write"],
    artifacts: { count: 18, kinds: ["csv", "svg", "png", "md", "pdf", "ipynb"] },
    messages: 103,
    toolCalls: 48,
    highlights: [
      "工具变量经协调与去除回文位点后再进入估计。",
      "异质性、多效性与留一法结果分别成表，稳健性可判断。",
      "散点、漏斗与森林图成套输出，方向与效应量一目了然。",
    ],
    method:
      "输入是 LDL 与冠心病的 GWAS 汇总统计。智能体先选工具变量并与结局数据协调，用 IVW、加权中位数等方法估计因果效应，再做异质性与留一法检验，最后出图与报告。",
  },
  {
    slug: "pseudotime-trajectory-analysis",
    title: "Pseudotime Trajectory Analysis",
    titleZh: "CAR-T 转录状态与拟时序轨迹",
    summary:
      "Pseudotime and PAGA on CAR-T infusion scRNA-seq to map T-cell differentiation states linked to durable response.",
    summaryZh:
      "在 CAR-T 回输产品单细胞数据上做拟时序与 PAGA，刻画与持久缓解相关的 T 细胞分化状态。",
    domain: "single-cell",
    tools: ["Bash", "ExecuteCode", "Read", "WebFetch", "Write", "PlanWrite", "WebSearch", "ResourcesLookup"],
    artifacts: { count: 21, kinds: ["png", "csv", "pdf", "ipynb"] },
    messages: 232,
    toolCalls: 116,
    highlights: [
      "30,399 个细胞、13 位患者的状态图谱一次构建完成。",
      "拟时序把缓解组与复发组的分化路径画在同一张图上。",
      "PAGA 图给出簇间连接强度，轨迹不是只靠降维目测。",
      "标记基因与差异表落盘，细胞类型判定可回查。",
    ],
    method:
      "输入是 GSE197215 的 CAR-T 单细胞表达数据。智能体先质控、聚类并注释细胞类型，再构建 PAGA 与扩散拟时序，比较缓解组与复发组的分化路径，最后输出图表与 PDF 报告。",
  },
  {
    slug: "clinical-trial-landscaping",
    title: "Clinical Trial Landscaping",
    titleZh: "IBD 临床试验格局扫描",
    summary:
      "A live ClinicalTrials.gov scan of the IBD trial landscape, broken down by phase, sponsor and mechanism.",
    summaryZh:
      "实时扫描 ClinicalTrials.gov 的 IBD 试验格局，按分期、申办方与作用机制拆分。",
    domain: "clinical-trials",
    tools: ["Bash", "ExecuteCode", "Read", "PlanWrite", "ExitPlanMode", "Write"],
    artifacts: { count: 8, kinds: ["csv", "png", "pdf", "ipynb"] },
    messages: 73,
    toolCalls: 35,
    highlights: [
      "931 项在研 IBD 试验、434 家申办方一次拉齐。",
      "试验按分期、申办方与机制分别汇总，格局能横向比较。",
      "原始筛选结果与过滤后结果都保留，口径可复查。",
    ],
    method:
      "输入是研究者给出的疾病范围。智能体通过 ClinicalTrials.gov 接口分页拉取在研试验，按要求过滤适应症与状态，再按分期、申办方和机制聚合，最后出图并写 PDF 报告。",
  },
  {
    slug: "proteomics-differential-expression-analysis",
    title: "Proteomics Differential Expression Analysis",
    titleZh: "蛋白质组差异表达与通路富集",
    summary:
      "limma + DEqMS differential protein expression with ORA and GSEA enrichment, exported as a multi-format report.",
    summaryZh:
      "用 limma 与 DEqMS 做蛋白质组差异表达，配合 ORA 与 GSEA 富集，输出多格式报告。",
    domain: "proteomics",
    tools: ["ExecuteCode", "Read", "Bash", "PlanWrite", "ExitPlanMode", "ResourcesLookup", "AskUserQuestion"],
    artifacts: { count: 40, kinds: ["svg", "png", "csv", "rds", "md", "pdf", "log", "tex", "rmd", "ipynb"] },
    messages: 218,
    toolCalls: 110,
    highlights: [
      "差异蛋白按 limma 与 DEqMS 两套模型交叉验证。",
      "上下调方向分别做 ORA，另跑 GSEA 补足阈值外信号。",
      "报告同时给 PDF、Markdown 与 TeX 源码，可重新排版。",
      "分析日志留档，版本与报错信息可追溯。",
    ],
    method:
      "输入是质谱定量得到的蛋白强度矩阵与分组。智能体先做缺失值处理与归一化，用 limma 与 DEqMS 检验差异，再分别做 ORA 与 GSEA 富集，最后生成图表与多格式报告。",
  },
  {
    slug: "scrna-seq-cell-annotation",
    title: "scRNA-seq Cell Annotation",
    titleZh: "单细胞 RNA-seq 细胞类型注释",
    summary:
      "Scanpy QC-to-annotation on cardiometabolic scRNA-seq, with clustering resolution sweeps and marker-based labels.",
    summaryZh:
      "用 Scanpy 对心血管代谢单细胞数据从质控做到注释，含聚类分辨率扫描与标记基因判定。",
    domain: "single-cell",
    tools: ["ExecuteCode", "Read", "PlanWrite", "AskUserQuestion", "Bash", "ExitPlanMode"],
    artifacts: { count: 23, kinds: ["png", "csv", "pdf", "h5ad", "ipynb"] },
    messages: 125,
    toolCalls: 59,
    highlights: [
      "2,622 个细胞通过质控保留，比例与阈值都写进报告。",
      "多个聚类分辨率并排比较，注释不是只挑一个结果。",
      "每种细胞类型给出标记基因热图与点图，判定有依据。",
    ],
    method:
      "输入是心血管代谢样本的单细胞计数矩阵。智能体先做质控与归一化，选高变基因做降维与聚类，再扫描多个分辨率，并用标记基因逐类注释细胞类型，最后出图并写 PDF 报告。",
  },
  {
    slug: "spatial-transcriptomics-analysis",
    title: "Spatial Transcriptomics Analysis",
    titleZh: "心脏空间转录组分析",
    summary:
      "Visium analysis of a Kuppe 2022 cardiac sample: spatially variable genes, tissue domains and neighborhood enrichment.",
    summaryZh:
      "对 Kuppe 2022 心脏 Visium 样本做空间可变基因、组织域与邻域富集分析。",
    domain: "spatial-transcriptomics",
    tools: ["ExecuteCode", "Read", "Bash", "PlanWrite", "AskUserQuestion", "ResourcesLookup", "WebSearch", "WebFetch"],
    artifacts: { count: 31, kinds: ["png", "svg", "csv", "jpg", "h5ad", "pdf", "txt", "ipynb"] },
    messages: 173,
    toolCalls: 84,
    highlights: [
      "空间可变基因用 Moran's I 排序，不是只看表达高低。",
      "组织域与邻域富集一起给出，空间结构有定量描述。",
      "质控图与聚类结果成套输出，切片质量可先判断。",
    ],
    method:
      "输入是心脏 Visium 切片的表达矩阵与坐标。智能体先做质控与归一化，识别空间可变基因，聚类得到组织域，再计算邻域富集与共现关系，最后出图并汇编 PDF 报告。",
  },
  {
    slug: "protein-structure-prediction",
    title: "Protein Structure Prediction",
    titleZh: "B2M 蛋白结构预测",
    summary:
      "AlphaFold 2 prediction for human B2M with per-residue pLDDT and ranked model structures.",
    summaryZh:
      "用 AlphaFold 2 预测人 B2M 结构，给出逐残基 pLDDT 与排序后的模型结构。",
    domain: "structural-biology",
    tools: ["ExecuteCode", "Bash", "EnvDetail", "DatabaseQuery", "Write", "Read"],
    artifacts: { count: 12, kinds: ["pdb", "csv", "json", "svg", "png", "ipynb"] },
    messages: 79,
    toolCalls: 37,
    highlights: [
      "119 个残基平均 pLDDT 94.4，属于高置信预测。",
      "五个排序模型全部保留，不只看排名第一的那个。",
      "逐残基置信度曲线单独成图，低置信区段一眼可见。",
    ],
    method:
      "输入是 B2M 的规范序列。智能体先从公共库取序列、准备 AlphaFold 运行环境，完成预测后解析排序与 pLDDT，绘制逐残基置信度图，并保留全部候选结构。",
  },
  {
    slug: "gene-co-expression-network-analysis",
    title: "Gene Co-expression Network Analysis",
    titleZh: "基因共表达网络与模块识别",
    summary:
      "WGCNA on a cardiometabolic liver microarray set to find modules, trait associations and hub genes.",
    summaryZh:
      "在心血管代谢肝组织芯片数据上跑 WGCNA，识别模块、性状关联与枢纽基因。",
    domain: "transcriptomics",
    tools: ["Bash", "ExecuteCode", "Read", "PlanWrite", "AskUserQuestion", "Write", "ExitPlanMode", "WebSearch"],
    artifacts: { count: 12, kinds: ["png", "csv", "pdf", "tex", "ipynb"] },
    messages: 165,
    toolCalls: 81,
    highlights: [
      "软阈值按尺度独立性挑选，不拍脑袋定 power。",
      "模块与性状的相关系数矩阵成表，关联强弱可排序。",
      "枢纽基因按模块内连接度排序，候选清单可直接用。",
    ],
    method:
      "输入是心血管代谢肝组织的表达矩阵与性状表。智能体先做样本与基因过滤，按尺度独立性挑选软阈值构建邻接矩阵，划分并合并模块，再计算模块—性状相关与枢纽基因，最后出图写报告。",
  },
  {
    slug: "cell-cell-communication-analysis",
    title: "Cell-cell Communication Analysis",
    titleZh: "细胞间通讯与信号网络分析",
    summary:
      "CellChat ligand–receptor analysis on scRNA-seq to compare signaling networks between cell types.",
    summaryZh:
      "用 CellChat 在单细胞数据上分析配体—受体互作，比较不同细胞类型的信号网络。",
    domain: "single-cell",
    tools: ["ExecuteCode", "Read", "Bash", "PlanWrite", "ResourcesLookup"],
    artifacts: { count: 23, kinds: ["svg", "png", "csv", "pdf", "rds", "ipynb"] },
    messages: 154,
    toolCalls: 81,
    highlights: [
      "配体—受体互作按细胞类型汇总，通讯强度可比较。",
      "聚合与分簇两套弦图都出，整体与局部能对照。",
      "六张交互表落成 CSV，行数与图上的边数对得上。",
    ],
    method:
      "输入是带细胞类型标签的单细胞表达矩阵。智能体先整理配体与受体数据库，计算互作概率与显著性，再按细胞类型聚合并比较信号通路，最后输出弦图、气泡图与 PDF 报告。",
  },
  {
    slug: "microbiome-analysis",
    title: "Microbiome Analysis",
    titleZh: "IBD 肠道菌群差异与功能推断",
    summary:
      "16S analysis of IBD versus healthy controls: differential taxa, predicted function and metabolite–immunity links.",
    summaryZh:
      "对 IBD 与健康对照的 16S 数据做差异菌属、功能预测与代谢物—免疫关联推断。",
    domain: "microbiome",
    tools: ["ExecuteCode", "PlanWrite", "Bash", "Read", "EnvDetail"],
    artifacts: { count: 20, kinds: ["svg", "png", "csv", "md", "ipynb"] },
    messages: 56,
    toolCalls: 28,
    highlights: [
      "20 个菌属中 15 个在 IBD 与对照间显著差异。",
      "α/β 多样性、差异丰度与功能注释分三层展开。",
      "代谢物—免疫关联以网络图呈现，假设可追到具体菌属。",
    ],
    method:
      "输入是 IBD 患者与健康对照的 16S 丰度表。智能体先算 α 与 β 多样性，做差异丰度检验，再用功能注释推断通路，最后关联短链脂肪酸与致病菌，输出图表与报告。",
  },
];

export function findUseCase(slug: string): UseCase | undefined {
  return USE_CASES.find((item) => item.slug === slug);
}

export function useCaseTitle(item: UseCase, lang: Locale): string {
  return lang === "zh" && item.titleZh ? item.titleZh : item.title;
}

export function useCaseSummary(item: UseCase, lang: Locale): string {
  return lang === "zh" && item.summaryZh ? item.summaryZh : item.summary;
}

export function domainLabel(domain: UseCaseDomain, lang: Locale): string {
  const entry = USE_CASE_DOMAINS.find((item) => item.id === domain);
  if (!entry) return domain;
  return lang === "zh" ? entry.zh : entry.en;
}
