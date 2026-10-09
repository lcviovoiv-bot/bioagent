# 三平台生信分析项目清单（投资人可读）

> 只根据仓库代码与官方文档整理，**不发明能力**。BioGenius 条目带产品成熟度与 `formalUse`；Biomni / BioMaster 写的是上游工具或技能本身，不等于智生云算已经能按同样深度交付。
>
> 基线：本仓库目录代码（`src/lib/pipelines/`）+ vendored `upstream/biomni`、`upstream/biomaster`。控制面与计费以 [`control/README.md`](../control/README.md) 和根 [`README.md`](../README.md) 为准。本清单只列分析项目。

## 怎么读这份清单

| 平台 | 单位 | 数量（本仓库能核对到的） | 对实验室意味着什么 |
| --- | --- | ---: | --- |
| **智生云算 BioGenius** | 可点选的分析 SKU | 69（`COMING_SOON` 为空） | 产品目录。全目录可走确认→运行→下载：Plot / Bulk / FASTQ / BioGenius 为一级路径，其余 SKU 走真实 runner 或本地数据驱动分析。人源 WGS/WES 已呼叫 VCF 只汇总；FASTQ/BAM 在天河做 BWA-MEM、samtools 与 GATK。`productionComputeWired` 对已注册目录为 true。 |
| **Biomni**（Stanford snap-stanford/Biomni，Apache 2.0） | `read_module2api()` 学科工具 | 224 个函数，22 个学科桶 | 通用生物医学 AI 智能体的工具表。智生**运行时不 import** `biomni` Python 包，也不默认下载约 11GB data lake。 |
| **BioMaster**（ai4nucleome/BioMaster 快照） | bioskills + 3 条种子路由 | 185 条技能（146 可检索 + 39 条 `openclaw-*` 专有槽）；3 条 `pipeline_routes` | SOP/索引知识。智生只检索 `SKILL.md`，**不把技能当独立可执行产品**。 |

**成熟度（仅 BioGenius）**

- `demo`：本地演示分析，非超算。
- `local-fastq`：本地 FASTQ 路径（或 QC-lite），不声称天河 yhbatch。
- `hybrid`：目录/编排已接线；缺省走本地数据驱动；完整 Scanpy/RCTD 通常还要 `deploy/sc-spatial-tme` 的 conda 环境。
- `stub`：产品形态仍标 stub，但执行已接本地数据驱动 runner（非固定常量占位）。

**formalUse（与成熟度正交，见 `src/lib/pipelines/formal-use.ts`）**

- `ready`：确认→运行→下载可完成（本地数据驱动或演示路径；不要读成「已在天河跑通」）。
- `needs_env`：完整科学栈需要 conda / GPU / API Key / 模型下载 / 外部库（lite 路径仍可交付）。
- `stub`：仅 OpenClaw 覆盖表仍用；目录 SKU 不再标 stub。
- `blocked`：目录 SKU 不再使用。提交门禁改由 runner 失败关闭。

人源 WGS/WES：可以提交。已呼叫 VCF 只汇总。FASTQ/BAM 在天河跑 BWA-MEM、samtools 和 GATK；工具或参考缺失时作业失败，不返回占位位点。formalUse 仍是 `ready`。`sandbox-96` 的 formalUse 是 `needs_env`。

---

## 一、智生云算（BioGenius）

来源：`src/lib/pipelines/catalog.ts`（CORE 28）+ `upstream-projects.ts`（28）+ `independent-projects.ts`（13）。意图路由见 `intents.ts`。成熟度见 `pipelineMaturity`；formalUse 见 `formalUseOfSku`。

### 1.1 数量核对

| 取值 | 数量 |
| --- | ---: |
| demo（演示） | 2 |
| local-fastq（本地 FASTQ） | 1 |
| hybrid（混合编排） | 18 |
| stub（产品形态；执行已接本地数据驱动） | 48 |

| 取值 | 数量 |
| --- | ---: |
| ready（可运行 / 本地数据驱动） | 56 |
| needs_env（完整栈需环境；lite 可交付） | 11 |
| stub（占位） | 0（目录 SKU） |
| blocked（不可提交） | 2 |

构成：核心 28 + 上游补齐 28 + 独立链 13 = **69**。独立链对应 OpenClaw 能力槽的自有 SKU，**不** vendoring `openclaw-*` 文件。

### 1.2 按 Biomni 22 学科分组的产品 SKU

分组规则与 `BIOMNI_DOMAINS` / `read_module2api()` 一致，不另造智生学科桶。空桶不展示。

#### 文献（literature）· 1 项

- **文献检索** / Literature search（`literature-search-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 文献 · 上游补齐 28
  - 例：按关键词去 PubMed / arXiv / Scholar 找论文并抓补充材料；本地 stub，不提交天河。

#### 生物化学（biochemistry）· 2 项

- **蛋白质组学** / Proteomics（`proteomics-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 生物化学 · 核心 28
  - 例：质谱搜库后比较蛋白质多少；占位 SKU，DVP 硬件链未部署时仅作映射。
- **酶动力学 / 生化光谱** / Enzyme kinetics / biochemical spectroscopy（`enzyme-kinetics-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 生物化学 · 上游补齐 28
  - 例：从酶反应、ITC 或圆二色谱数据里算出结合和结构特征；本地 stub。

#### 生物成像（bioimaging）· 1 项

- **生物影像分割配准** / Bioimage segmentation and registration（`bioimaging-seg-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 生物成像 · 上游补齐 28
  - 例：在医学影像里把肿瘤或器官勾出来，并和其他片子对齐（nnU-Net / 配准占位）。

#### 生物工程（bioengineering）· 1 项

- **生物工程 / CRISPR 编辑实验** / Bioengineering / CRISPR editing experiments（`bioengineering-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 生物工程 · 上游补齐 28
  - 例：覆盖 CRISPR-Cas9 编辑、钙成像、细胞迁移与全细胞 ODE 等条目；混合编排占位。

#### 生物物理（biophysics）· 2 项

- **结构查询 / 分子对接** / Structure query / docking（`structure-query-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 生物物理 · 核心 28
  - 例：查蛋白三维结构或试药物分子能不能对上口袋；当前为占位。
- **蛋白设计** / Protein design（`protein-design-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 生物物理 · 上游补齐 28
  - 例：LigandMPNN / BindCraft 风格设计蛋白；BioMaster 目录参考，未拷专有技能，混合占位。

#### 糖工程（glycoengineering）· 1 项

- **糖基化工程** / Glycoengineering（`glycoengineering-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 糖工程 · 上游补齐 28
  - 例：在蛋白序列上找可能被加上糖链的位点；本地 stub。

#### 肿瘤生物学（cancer_biology）· 4 项

- **肿瘤突变解读套餐** / Tumor mutation interpretation pack（`tumor-mut-pack-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 肿瘤生物学 · 核心 28
  - 例：给体细胞突变加注释并提示可能相关的药；当前为占位。
- **肿瘤 CNV / NMF** / Tumor CNV / NMF（`cancer-cnv-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 肿瘤生物学 · 上游补齐 28
  - 例：看肿瘤拷贝数、纯度倍性和表达模块；混合编排占位。
- **inferCNV 肿瘤克隆** / inferCNV tumor clones（`infercnv-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 肿瘤生物学 · 上游补齐 28
  - 例：从单细胞表达推断拷贝数，分辨肿瘤细胞克隆；混合编排占位。
- **肿瘤微环境免疫刻画** / TME immune profiling（`tme-immune-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **needs_env（需环境）** · 肿瘤生物学 · 独立链 13
  - 例：串联 bulk 免疫组成、单细胞和空间分布，做热/冷/排斥一类分类占位（Phase 6 最后装）。

#### 细胞生物学（cell_biology）· 3 项

- **细胞通讯** / Cell–cell communication（`cell-comm-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 细胞生物学 · 核心 28
  - 例：看哪类细胞在对另一类细胞发「配体–受体」信号（CellChat 风格占位）。
- **流式 / FACS 表型** / Flow cytometry / FACS phenotyping（`flow-cyto-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 细胞生物学 · 上游补齐 28
  - 例：用流式数据给细胞分型或做分选、看细胞周期；本地 stub。
- **空间邻近细胞通讯** / Spatial neighborhood communication（`spatial-comm-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **ready（可运行）** · 细胞生物学 · 独立链 13
  - 例：结合配体–受体和空间邻居（COMMOT 风格）看谁在对旁边的细胞说话。

#### 分子生物学（molecular_biology）· 2 项

- **分子克隆 / 引物 / sgRNA** / Molecular cloning / primers / sgRNA（`molbio-clone-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 分子生物学 · 上游补齐 28
  - 例：设计引物、看质粒酶切位点或 Golden Gate 组装；本地 stub。
- **无细胞表达** / Cell-free transcription/translation（`cell-free-tx-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 分子生物学 · 上游补齐 28
  - 例：无细胞转录/翻译体系相关占位；本地 stub。

#### 遗传学（genetics）· 8 项

- **WES 重测序** / Whole-exome sequencing（`wes-v1`）
  - 成熟度 **server** · formalUse **ready（可运行）** · 遗传学 · 核心 28
  - 例：已呼叫外显子 VCF 做汇总，有靶区时算 on-target。FASTQ/BAM 在天河做 BWA-MEM 与 GATK，并用 BED 统计 on-target。
- **WGS 重测序** / Whole-genome sequencing（`wgs-v1`）
  - 成熟度 **server** · formalUse **ready（可运行）** · 遗传学 · 核心 28
  - 例：已呼叫全基因组 VCF 汇总 SNV、indel 与 Ti/Tv。FASTQ/BAM 在天河做 BWA-MEM、samtools 与 GATK HaplotypeCaller。
- **RRBS/WGBS** / RRBS/WGBS methylation（`methylation-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 遗传学 · 核心 28
  - 例：看基因组哪些位点被甲基化、两组有何差异；比对模板预留，当前为占位。
- **Perturb-seq / CRISPR 筛选** / Perturb-seq / CRISPR screen（`perturb-seq-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 遗传学 · 核心 28
  - 例：看敲掉某个基因后，单细胞表型怎么变；细胞级定量模板预留，当前为占位。
- **GWAS 关联分析** / GWAS association（`gwas-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 遗传学 · 核心 28
  - 例：在很多人的基因组里扫描哪段 DNA 和疾病相关；当前为占位。
- **CRISPR 编辑结局分析** / CRISPR editing outcome analysis（`crispr-edit-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 遗传学 · 上游补齐 28
  - 例：看 Cas9 切完后突变类型和效率（不是 Perturb-seq 筛选）；本地 stub。
- **转录因子结合 / motif** / TF binding / motif（`tf-motif-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 遗传学 · 上游补齐 28
  - 例：在 DNA 序列里找转录因子结合位点或做 HOMER motif 富集；本地 stub。
- **遗传度剖分** / Heritability partitioning（`heritability-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 遗传学 · 上游补齐 28
  - 例：把疾病遗传度拆到不同功能区段或细胞类型；本地 stub。

#### 基因组学（genomics）· 26 项

- **Bulk RNA-Seq 标准分析** / Bulk RNA-seq standard analysis（`bulk-rnaseq-v1`）
  - 成熟度 **demo（演示）** · formalUse **ready（可运行）** · 基因组学 · 核心 28
  - 例：已经有 counts 矩阵时，比较用药组和对照组哪些基因表达变了；演示会跳过 FASTQ 质控和比对。
- **单细胞 RNA-Seq 标准** / Single-cell RNA-seq standard（`scrna-seq-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **needs_env（需环境）** · 基因组学 · 核心 28
  - 例：把 10x 单细胞表做成质控和分群计划；真计算要 sc-base，缺省仍是占位适配器。
- **GO/KEGG/Reactome 富集** / GO/KEGG/Reactome enrichment（`enrichment-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 基因组学 · 核心 28
  - 例：拿到一串差异基因后，看它们主要富集在哪些通路；当前是占位表和简图。
- **ChIP-Seq / CUT&Tag** / ChIP-seq / CUT&Tag（`chipseq-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 基因组学 · 核心 28
  - 例：看转录因子或组蛋白标记结合在基因组哪些位置；代码写明 peak 调用占位，FASTQ 比对仅模板预留。
- **ATAC-Seq (bulk)** / Bulk ATAC-seq（`atac-bulk-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 基因组学 · 核心 28
  - 例：看染色质哪些区域是开放的；peak / 开放染色质为占位，比对与峰调用模板预留。
- **小 RNA / miRNA-Seq** / Small RNA / miRNA-seq（`mirna-seq-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 基因组学 · 核心 28
  - 例：定量样本里的微小 RNA 并比较差异；短读比对模板预留，当前为占位。
- **Bulk RNA-Seq 全流程 FASTQ** / Bulk RNA-seq FASTQ pipeline（`bulk-rnaseq-fastq-v1`）
  - 成熟度 **local-fastq（本地 FASTQ）** · formalUse **ready（可运行）** · 基因组学 · 核心 28
  - 例：从原始测序 FASTQ 做质控、比对、计数（fastp → HISAT2 → featureCounts 或 QC-lite）；无超算凭证时走本地路径，不声称天河。
- **空间转录组** / Spatial transcriptomics（`spatial-tx-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **needs_env（需环境）** · 基因组学 · 核心 28
  - 例：分析组织切片上每个位置的基因表达（Visium / Stereo-seq 混合编排）；真计算要 sc-base。
- **scATAC / Multiome** / scATAC / Multiome（`scatac-multiome-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 基因组学 · 核心 28
  - 例：单细胞同时看染色质开放和基因表达；细胞级峰调用为占位。
- **轨迹 / RNA velocity** / Trajectory / RNA velocity（`trajectory-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 基因组学 · 核心 28
  - 例：推断细胞如何从一种状态变成另一种（拟时序）；可接单细胞上游，当前为占位。
- **Hi-C** / Hi-C（`hic-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 基因组学 · 核心 28
  - 例：看 DNA 在三维空间里哪些区段经常碰到一起；接触矩阵为占位。
- **长读长组装与结构变异** / Long-read assembly and structural variants（`longread-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 基因组学 · 核心 28
  - 例：用 ONT / PacBio 长读拼基因组并找大段结构变异；当前为占位。
- **增强子-基因连接** / Enhancer–gene linking（`enhancer-gene-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 基因组学 · 上游补齐 28
  - 例：猜测远端增强子调控哪个基因；混合编排占位。
- **染色质状态分割** / Chromatin-state segmentation（`chromatin-state-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 基因组学 · 上游补齐 28
  - 例：把基因组切成启动子、增强子等染色质状态；混合编排占位。
- **单细胞参考注释** / Single-cell reference annotation（`sc-annotation-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **needs_env（需环境）** · 基因组学 · 上游补齐 28
  - 例：用 CellTypist / SingleR / Azimuth / scPred 给细胞贴类型；首次需联网下载模型，不与 CellAgent/foundation 混装。
- **单细胞批次整合** / Single-cell batch integration（`sc-batch-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 基因组学 · 上游补齐 28
  - 例：把不同批次的单细胞数据对齐（Harmony / scVI 占位）。
- **NGS 分析编排** / NGS analysis orchestration（`ngs-analysis-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **ready（可运行）** · 基因组学 · 独立链 13
  - 例：下一代测序总入口：峰表、ATAC、miRNA、甲基化，以及已呼叫 VCF 的 WGS/WES。FASTQ 的 BWA/GATK 不在这个入口里跑。
- **Bulk → 单细胞 / 轨迹桥接** / Bulk-to-single-cell / trajectory bridge（`bulk-bridge-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **needs_env（需环境）** · 基因组学 · 独立链 13
  - 例：只有组织混合 RNA-seq 时，估计各类细胞比例，或插值发育轨迹（deconv | trajblend）；要 sc-base，签名矩阵可能要外部库。
- **空间邻域图** / Spatial neighborhood graph（`spatial-neighbors-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **ready（可运行）** · 基因组学 · 独立链 13
  - 例：在切片上给每个点找邻居（kNN / Delaunay / 半径），好做后续空间统计。
- **空间自相关统计** / Spatial autocorrelation statistics（`spatial-stats-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **ready（可运行）** · 基因组学 · 独立链 13
  - 例：算 Moran / Geary 一类指标，看某个基因是不是在组织里成团出现。
- **空间组织结构域** / Spatial tissue domains（`spatial-domains-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **ready（可运行）** · 基因组学 · 独立链 13
  - 例：按表达和邻域把切片划成解剖区域；接在空间统计之后。
- **空间反卷积 / 图谱映射** / Spatial deconvolution / atlas mapping（`spatial-deconv-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **ready（可运行）** · 基因组学 · 独立链 13
  - 例：一个 Visium 点里混了多种细胞时，用 RCTD / SPOTlight 估计组成，或把单细胞图谱贴回切片（spatial-r，不与 sc-base 混装）。
- **CellAgent 注释层** / CellAgent annotation layer（`sc-cellagent-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **needs_env（需环境）** · 基因组学 · 独立链 13
  - 例：用语言模型辅助给细胞起名，和 CellTypist 参考层分开安装（env-biomni）。
- **单细胞基础模型注释** / Single-cell foundation-model annotation（`sc-foundation-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **needs_env（需环境）** · 基因组学 · 独立链 13
  - 例：用 scFoundation / scGPT 做零样本注释边界；建议 GPU，权重未捆绑，不与 CellTypist 混装。
- **空间转录组工作流智能体** / Spatial transcriptomics workflow agent（`st-agent-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **needs_env（需环境）** · 基因组学 · 独立链 13
  - 例：按固定顺序调用空间专家（可选反卷积）的 ST 工作流入口，不是假说层（env-biomni）。
- **空间组学智能体** / Spatial-omics agent（`spatial-agent-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **needs_env（需环境）** · 基因组学 · 独立链 13
  - 例：按 io→预处理→邻域→统计→结构域→可视化/通讯 编排专家，并合成组织假说（env-biomni）。

#### 免疫学（immunology）· 2 项

- **TCR/BCR 组库** / TCR/BCR repertoire（`tcr-bcr-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 免疫学 · 核心 28
  - 例：统计免疫细胞克隆型有多丰富；目录为占位，外部依赖含数据库配置。
- **免疫学表型分析** / Immunology phenotyping assays（`immunology-assay-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 免疫学 · 上游补齐 28
  - 例：分析 CFSE 增殖、细胞因子、EBV 抗体或免疫组化；本地 stub。

#### 微生物学（microbiology）· 2 项

- **宏基因组** / Metagenomics（`metagenome-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 微生物学 · 核心 28
  - 例：看样本里有哪些微生物、它们可能在干什么；组装模板预留，当前为占位。
- **细菌基因组 / 菌落定量** / Bacterial genome / colony quantification（`bacterial-genome-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 微生物学 · 上游补齐 28
  - 例：注释细菌基因组、数菌落、看生长曲线或生物膜；本地 stub。

#### 病理学（pathology）· 1 项

- **病理影像定量** / Pathology image quantification（`pathology-image-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 病理学 · 上游补齐 28
  - 例：从病理切片、microCT 或神经纤维影像里定量结构；本地 stub。

#### 药理学（pharmacology）· 1 项

- **ADMET / 药物安全查询** / ADMET / drug-safety lookup（`pharmacology-admet-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 药理学 · 上游补齐 28
  - 例：预测化合物吸收排泄毒性，或查 FDA/药物相互作用；不含 NC 数据湖，本地 stub。

#### 生理学（physiology）· 1 项

- **生理信号 / 影像生理** / Physiology signals / imaging physiology（`physiology-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 生理学 · 上游补齐 28
  - 例：分析血压、昼夜节律、ADC、纤毛摆动或斑块定量；本地 stub。

#### 合成生物学（synthetic_biology）· 1 项

- **合成生物学回路** / Synthetic biology circuits（`synbio-circuit-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 合成生物学 · 上游补齐 28
  - 例：做密码子优化、基因回路或条形码测序、写 SBML；混合编排占位。

#### 系统生物学（systems_biology）· 2 项

- **多组学调控网络** / Multi-omics gene regulatory network（`multiomics-grn-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 系统生物学 · 核心 28
  - 例：把多种组学拼成基因调控网络；当前为占位。
- **通量平衡 / 代谢网络** / Flux-balance / metabolic networks（`fba-metabolic-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 系统生物学 · 上游补齐 28
  - 例：用 FBA 或信号网络模拟代谢被扰动后怎么走；混合编排占位。

#### 辅助工具（support_tools）· 4 项

- **Plot Agent 科研画图** / Plot Agent (scientific plotting)（`plot-agent-v1`）
  - 成熟度 **demo（演示）** · formalUse **ready（可运行）** · 辅助工具 · 核心 28
  - 例：把一张差异基因表画成火山图，马上看到哪些基因显著上调或下调。
- **BioGenius 多智能体分析** / BioGenius multi-agent analysis（`biogenius-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **needs_env（需环境）** · 辅助工具 · 核心 28
  - 例：用对话说「帮我规划 ChIP-seq / 单细胞 / Hi-C」，系统先出计划再逐步执行（需 LLM 与 env-biomni）。
- **发表级图版扩展** / Publication-grade figure pack（`plot-pro-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **ready（可运行）** · 辅助工具 · 核心 28
  - 例：在普通火山图/PCA 之外，补组图、配色和图注；目录已接线，不是天河全流程。
- **ToolUniverse 工具总线** / ToolUniverse tool bus（`tooluniverse-bus-v1`）
  - 成熟度 **hybrid（混合编排）** · formalUse **needs_env（需环境）** · 辅助工具 · 独立链 13
  - 例：把请求转给工具总线，不是 Scanpy 替代；优先级低于原子 QC/聚类/IO 节点。

#### 数据库（database）· 1 项

- **生物医学数据库查询** / Biomedical database query（`database-query-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 数据库 · 上游补齐 28
  - 例：向 UniProt / GEO / ClinVar / KEGG 等发查询；不用 NC 数据湖，本地 stub。

#### 实验自动化（lab_automation）· 2 项

- **96 核交互沙箱** / 96-core interactive sandbox（`sandbox-96`）
  - 成熟度 **stub（占位）** · formalUse **needs_env（需环境）** · 实验自动化 · 核心 28
  - 例：可以提交。缺交互队列或按时计费时失败（needs_env）。天河该队列空闲不足 96 核、作业未运行或网关未接通时失败（needs_feature）。只有调度器把 96 核分到运行中才有会话，并按占用时间计费。
- **液体工作站脚本** / Liquid-handler scripting（`lab-liquid-handler-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 实验自动化 · 上游补齐 28
  - 例：校验 PyLabRobot 文档与移液脚本（不是租 96 核）；本地 stub。

#### 实验方案（protocols）· 1 项

- **实验方案检索** / Protocol lookup（`protocols-lookup-v1`）
  - 成熟度 **stub（占位）** · formalUse **stub（占位）** · 实验方案 · 上游补齐 28
  - 例：在本地 Thermo / Addgene 方案库里搜实验步骤；本地 stub。

## 二、Biomni（Stanford 通用生物医学智能体）

来源：vendored `upstream/biomni/biomni/tool/tool_description/<domain>.py` 的 `description` 列表，与 `biomni/utils.py` 的 `read_module2api()` 22 个领域顺序一致。登记表 `BIOMNI_TOOLS`（`src/lib/pipelines/upstream-map.ts`）共 **224** 个工具 id。公开项目：<https://github.com/snap-stanford/Biomni>；README 示例包括 CRISPR 筛选规划、scRNA-seq 注释、ADMET 预测。许可：Biomni 本体 Apache 2.0，但集成的数据库/软件可能另有限制（见上游 README）。

### 2.1 按学科的工具数

| 学科 | 工具数 |
| --- | ---: |
| 文献（`literature`） | 8 |
| 生物化学（`biochemistry`） | 6 |
| 生物成像（`bioimaging`） | 10 |
| 生物工程（`bioengineering`） | 7 |
| 生物物理（`biophysics`） | 3 |
| 糖工程（`glycoengineering`） | 3 |
| 肿瘤生物学（`cancer_biology`） | 6 |
| 细胞生物学（`cell_biology`） | 5 |
| 分子生物学（`molecular_biology`） | 18 |
| 遗传学（`genetics`） | 9 |
| 基因组学（`genomics`） | 19 |
| 免疫学（`immunology`） | 10 |
| 微生物学（`microbiology`） | 12 |
| 病理学（`pathology`） | 7 |
| 药理学（`pharmacology`） | 25 |
| 生理学（`physiology`） | 11 |
| 合成生物学（`synthetic_biology`） | 8 |
| 系统生物学（`systems_biology`） | 7 |
| 辅助工具（`support_tools`） | 3 |
| 数据库（`database`） | 40 |
| 实验自动化（`lab_automation`） | 3 |
| 实验方案（`protocols`） | 4 |
| **合计** | **224** |

### 2.2 工具清单（中英文名 + 小白举例）

举例严格依据该工具官方 `description` 改写成一句场景，不增加代码里没有的步骤。

#### 文献（literature）· 8 个工具

- **按 DOI 抓论文补充材料** / `fetch_supplementary_info_from_doi`
  - 文献 · 映射 SKU `literature-search-v1`
  - 例：知道论文 DOI，按官方描述把补充文件存到指定文件夹。
- **检索 arXiv** / `query_arxiv`
  - 文献 · 映射 SKU `literature-search-v1`
  - 例：输入「CRISPR screen T cell」，按官方描述从 arXiv 拉预印本列表。
- **检索 Google Scholar** / `query_scholar`
  - 文献 · 映射 SKU `literature-search-v1`
  - 例：输入课题关键词，按官方描述返回 Scholar 第一条结果。
- **检索 PubMed** / `query_pubmed`
  - 文献 · 映射 SKU `literature-search-v1`
  - 例：输入「黑色素瘤免疫治疗」，按官方描述从 PubMed 拉论文。
- **Google 网页搜索** / `search_google`
  - 文献 · 映射 SKU `literature-search-v1`
  - 例：用普通搜索词上网检索，按官方描述返回格式化结果。
- **抽取网页正文** / `extract_url_content`
  - 文献 · 映射 SKU `literature-search-v1`
  - 例：给一篇网页地址，按官方描述抽出正文（requests + BeautifulSoup）。
- **抽取 PDF 文本** / `extract_pdf_content`
  - 文献 · 映射 SKU `literature-search-v1`
  - 例：给一份 PDF，按官方描述抽出文字。
- **多轮高级网络检索** / `advanced_web_search_claude`
  - 文献 · 映射 SKU `literature-search-v1`
  - 例：让专用检索智能体多轮搜索并收集引用，按官方描述汇总资料。

#### 生物化学（biochemistry）· 6 个工具

- **圆二色谱分析** / `analyze_circular_dichroism_spectra`
  - 生物化学 · 映射 SKU `enzyme-kinetics-v1`
  - 例：拿 CD 光谱看蛋白二级结构和热稳定性。
- **RNA 二级结构特征** / `analyze_rna_secondary_structure_features`
  - 生物化学 · 映射 SKU `enzyme-kinetics-v1`
  - 例：给 RNA 二级结构，按官方描述算出一组数值特征。
- **蛋白酶动力学** / `analyze_protease_kinetics`
  - 生物化学 · 映射 SKU `enzyme-kinetics-v1`
  - 例：荧光肽切割数据拟合米氏方程，得到关键动力学参数。
- **酶动力学实验分析** / `analyze_enzyme_kinetics_assay`
  - 生物化学 · 映射 SKU `enzyme-kinetics-v1`
  - 例：体外酶活数据看调节剂剂量怎么影响反应。
- **ITC 结合热力学** / `analyze_itc_binding_thermodynamics`
  - 生物化学 · 映射 SKU `enzyme-kinetics-v1`
  - 例：等温滴定量热数据算出结合亲和力和热力学参数。
- **蛋白保守区分析** / `analyze_protein_conservation`
  - 生物化学 · 映射 SKU `proteomics-v1`
  - 例：多序列比对和系统发育，找出蛋白上保守的区段。

#### 生物成像（bioimaging）· 10 个工具

- **拆分 4D 影像模态** / `split_modalities`
  - 生物成像 · 映射 SKU `bioimaging-seg-v1`
  - 例：把 BRATS 的 4D NIfTI 拆成 FLAIR/T1/T1Gd/T2，供 nnU-Net 用。
- **准备 nnU-Net 输入** / `prepare_input_for_nnunet`
  - 生物成像 · 映射 SKU `bioimaging-seg-v1`
  - 例：自动识别 4D 或已拆分模态，整理成 nnU-Net 要的输入。
- **nnU-Net 影像分割** / `segment_with_nn_unet`
  - 生物成像 · 映射 SKU `bioimaging-seg-v1`
  - 例：用 nnU-Net 勾脑肿瘤或其他医学影像区域。
- **分割结果可视化** / `create_segmentation_visualization`
  - 生物成像 · 映射 SKU `bioimaging-seg-v1`
  - 例：用 nilearn 把分割叠在解剖图上保存。
- **刚性配准** / `quick_rigid_registration`
  - 生物成像 · 映射 SKU `bioimaging-seg-v1`
  - 例：两张医学影像只做平移旋转对齐，形状大小不变。
- **仿射配准** / `quick_affine_registration`
  - 生物成像 · 映射 SKU `bioimaging-seg-v1`
  - 例：两张片子对齐，允许平移、旋转、缩放和剪切。
- **形变配准** / `quick_deformable_registration`
  - 生物成像 · 映射 SKU `bioimaging-seg-v1`
  - 例：用 B 样条做局部非线性对齐。
- **批量配准到参考图** / `batch_register_images`
  - 生物成像 · 映射 SKU `bioimaging-seg-v1`
  - 例：把文件夹里多张医学影像都配到同一张参考图。
- **影像相似度指标** / `calculate_similarity_metrics`
  - 生物成像 · 映射 SKU `bioimaging-seg-v1`
  - 例：算互信息、均方误差或相关系数，看两张图有多像。
- **配准结果可视化** / `create_registration_visualization`
  - 生物成像 · 映射 SKU `bioimaging-seg-v1`
  - 例：生成对比图、差值图和指标图，检查配得对不对。

#### 生物工程（bioengineering）· 7 个工具

- **细胞迁移指标** / `analyze_cell_migration_metrics`
  - 生物工程 · 映射 SKU `bioengineering-v1`
  - 例：延时显微影像里算出细胞走了多远、多快。
- **模拟 CRISPR-Cas9 编辑** / `perform_crispr_cas9_genome_editing`
  - 生物工程 · 映射 SKU `bioengineering-v1`
  - 例：模拟设计 gRNA、递送和编辑过程（官方描述为模拟）。
- **钙成像分析** / `analyze_calcium_imaging_data`
  - 生物工程 · 映射 SKU `bioengineering-v1`
  - 例：从钙信号算出细胞数、事件率和信噪比等神经活动指标。
- **体外释药动力学** / `analyze_in_vitro_drug_release_kinetics`
  - 生物工程 · 映射 SKU `bioengineering-v1`
  - 例：看材料配方在体外把药放出来有多快。
- **肌纤维形态定量** / `analyze_myofiber_morphology`
  - 生物工程 · 映射 SKU `bioengineering-v1`
  - 例：组织切片显微图里量化肌纤维形状。
- **神经轨迹解码行为** / `decode_behavior_from_neural_trajectories`
  - 生物工程 · 映射 SKU `bioengineering-v1`
  - 例：用神经活动轨迹模型去解码行为变量。
- **全细胞 ODE 模拟** / `simulate_whole_cell_ode_model`
  - 生物工程 · 映射 SKU `bioengineering-v1`
  - 例：把全细胞模型当成微分方程组来模拟时间过程。

#### 生物物理（biophysics）· 3 个工具

- **预测蛋白无序区** / `predict_protein_disorder_regions`
  - 生物物理 · 映射 SKU `structure-query-v1`
  - 例：用 IUPred2A 标出序列里可能松散无结构的区段。
- **细胞形态与细胞骨架** / `analyze_cell_morphology_and_cytoskeleton`
  - 生物物理 · 映射 SKU `structure-query-v1`
  - 例：荧光显微图里量化细胞形状和骨架组织。
- **组织形变与流动** / `analyze_tissue_deformation_flow`
  - 生物物理 · 映射 SKU `structure-query-v1`
  - 例：显微影像序列里量化组织怎么变形、怎么流动。

#### 糖工程（glycoengineering）· 3 个工具

- **找 N-糖基化基序** / `find_n_glycosylation_motifs`
  - 糖工程 · 映射 SKU `glycoengineering-v1`
  - 例：在蛋白序列里扫描经典 N-X-S/T 位点（X 不是脯氨酸）。
- **预测 O-糖基化热点** / `predict_o_glycosylation_hotspots`
  - 糖工程 · 映射 SKU `glycoengineering-v1`
  - 例：按局部丝/苏氨酸密度做轻量热点预测（官方写明是基线，非 SOTA）。
- **列出糖工程资源** / `list_glycoengineering_resources`
  - 糖工程 · 映射 SKU `glycoengineering-v1`
  - 例：给出外部糖工程工具和链接清单（issue #198 参考）。

#### 肿瘤生物学（cancer_biology）· 6 个工具

- **肿瘤 DNA 损伤应答网络** / `analyze_ddr_network_in_cancer`
  - 肿瘤生物学 · 映射 SKU `cancer-cnv-v1`
  - 例：看癌症样本里 DDR 网络怎么被改、依赖哪些基因。
- **衰老与凋亡定量** / `analyze_cell_senescence_and_apoptosis`
  - 肿瘤生物学 · 映射 SKU `cancer-cnv-v1`
  - 例：流式数据里量化衰老细胞和凋亡细胞有多少。
- **体细胞突变检测注释** / `detect_and_annotate_somatic_mutations`
  - 肿瘤生物学 · 映射 SKU `tumor-mut-pack-v1`
  - 例：肿瘤对正常对照，用 Mutect2 等找体细胞突变并注释。
- **结构变异检测** / `detect_and_characterize_structural_variations`
  - 肿瘤生物学 · 映射 SKU `tumor-mut-pack-v1`
  - 例：用 LUMPY 找大段结构变异，再用 COSMIC/ClinVar 注释。
- **表达 NMF 分析** / `perform_gene_expression_nmf_analysis`
  - 肿瘤生物学 · 映射 SKU `cancer-cnv-v1`
  - 例：用 NMF 从表达矩阵抽出肿瘤亚型相关的元基因。
- **拷贝数 / 纯度 / 倍性** / `analyze_copy_number_purity_ploidy_and_focal_events`
  - 肿瘤生物学 · 映射 SKU `cancer-cnv-v1`
  - 例：CNVkit 流程看拷贝数、纯度倍性和局灶扩增缺失。

#### 细胞生物学（cell_biology）· 5 个工具

- **显微图像细胞周期定量** / `quantify_cell_cycle_phases_from_microscopy`
  - 细胞生物学 · 映射 SKU `flow-cyto-v1`
  - 例：钙荧光白染色显微图里估算各细胞周期时相比例。
- **运动性定量与分群** / `quantify_and_cluster_cell_motility`
  - 细胞生物学 · 映射 SKU `flow-cyto-v1`
  - 例：延时影像量化细胞怎么动，再按运动模式分群。
- **FACS 分选** / `perform_facs_cell_sorting`
  - 细胞生物学 · 映射 SKU `flow-cyto-v1`
  - 例：按荧光特征富集某一群细胞（官方描述为执行/模拟 FACS）。
- **流式免疫分型** / `analyze_flow_cytometry_immunophenotyping`
  - 细胞生物学 · 映射 SKU `flow-cyto-v1`
  - 例：按表面标记识别并定量特定免疫细胞群。
- **线粒体形态与膜电位** / `analyze_mitochondrial_morphology_and_potential`
  - 细胞生物学 · 映射 SKU `flow-cyto-v1`
  - 例：荧光显微图里量化线粒体形状和膜电位。

#### 分子生物学（molecular_biology）· 18 个工具

- **注释开放阅读框** / `annotate_open_reading_frames`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：在 DNA 正反链上用 Biopython 找出所有 ORF。
- **注释质粒** / `annotate_plasmid`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：用 pLannotate 命令行给一段 DNA 标出质粒元件。
- **获取基因编码序列** / `get_gene_coding_sequence`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：按基因名从 NCBI Entrez 拉 CDS。
- **获取质粒序列** / `get_plasmid_sequence`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：从 Addgene 或 NCBI 拉质粒序列。
- **短序列比对到长序列** / `align_sequences`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：把引物比对到模板上，允许一个错配，正反链都查。
- **简单 PCR 模拟** / `pcr_simple`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：给定引物和模板，模拟 PCR 会扩出什么。
- **酶切模拟** / `digest_sequence`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：模拟限制酶切开 DNA 后得到哪些片段。
- **查找酶切位点** / `find_restriction_sites`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：在序列上标出指定限制酶的切口。
- **查找常见限制酶位点** / `find_restriction_enzymes`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：扫描常见酶在这段 DNA 上的切割位置。
- **查找序列突变** / `find_sequence_mutations`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：把待测序列和参考序列一比，标出突变。
- **设计敲除 sgRNA** / `design_knockout_sgrna`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：在预计算文库里找针对某基因的优化敲除向导 RNA。
- **寡核苷酸退火方案** / `get_oligo_annealing_protocol`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：返回不带磷酸化的标准 oligo 退火步骤。
- **Golden Gate 组装方案** / `get_golden_gate_assembly_protocol`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：按插入片段数量和序列给出定制 Golden Gate 步骤。
- **细菌转化方案** / `get_bacterial_transformation_protocol`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：返回标准细菌转化实验步骤。
- **设计单条引物** / `design_primer`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：在给定序列窗口内设计一条引物。
- **设计验证引物** / `design_verification_primers`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：设计 Sanger 测序引物来验证质粒上某一段。
- **设计 Golden Gate 寡核苷酸** / `design_golden_gate_oligos`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：按骨架酶切位点设计带 Type IIS 粘端的互补 oligo。
- **模拟 Golden Gate 组装** / `golden_gate_assembly`
  - 分子生物学 · 映射 SKU `molbio-clone-v1`
  - 例：用骨架和片段序列预测最终构建体。

#### 遗传学（genetics）· 9 个工具

- **基因组坐标转换** / `liftover_coordinates`
  - 遗传学 · 映射 SKU `gwas-v1`
  - 例：把 hg19 位置转到 hg38（或反过来），并留下中间步骤。
- **贝叶斯精细定位** / `bayesian_finemapping_with_deep_vi`
  - 遗传学 · 映射 SKU `gwas-v1`
  - 例：用深度变分推断从 GWAS 摘要统计算出后验包含概率和可信集。
- **Cas9 突变结局分类** / `analyze_cas9_mutation_outcomes`
  - 遗传学 · 映射 SKU `crispr-edit-v1`
  - 例：把 Cas9 在靶点造成的突变分成不同类型。
- **CRISPR 编辑结果分析** / `analyze_crispr_genome_editing`
  - 遗传学 · 映射 SKU `crispr-edit-v1`
  - 例：对比编辑前后序列，看 CRISPR-Cas9 改了什么。
- **模拟群体历史** / `simulate_demographic_history`
  - 遗传学 · 映射 SKU `gwas-v1`
  - 例：用 msprime 按指定人口史模拟 DNA 序列。
- **识别转录因子结合位点** / `identify_transcription_factor_binding_sites`
  - 遗传学 · 映射 SKU `tf-motif-v1`
  - 例：在基因组序列里找某个转录因子的结合位点。
- **拟合基因组预测模型** / `fit_genomic_prediction_model`
  - 遗传学 · 映射 SKU `gwas-v1`
  - 例：用基因型和表型拟合线性混合模型做基因组预测。
- **PCR 与凝胶电泳** / `perform_pcr_and_gel_electrophoresis`
  - 遗传学 · 映射 SKU `crispr-edit-v1`
  - 例：扩增目标转基因并用琼脂糖胶可视化（官方描述为执行该实验流程）。
- **蛋白系统发育** / `analyze_protein_phylogeny`
  - 遗传学 · 映射 SKU `gwas-v1`
  - 例：比对蛋白序列、建树并可视化进化关系。

#### 基因组学（genomics）· 19 个工具

- **scRNA 细胞类型注释（LLM）** / `annotate_celltype_scRNA`
  - 基因组学 · 映射 SKU `sc-annotation-v1`
  - 例：Leiden 分群后，用差异基因和 LLM 给簇贴细胞类型。
- **Panhuman 细胞类型注释** / `annotate_celltype_with_panhumanpy`
  - 基因组学 · 映射 SKU `sc-annotation-v1`
  - 例：按 Panhuman Azimuth 神经网络工作流给单细胞贴类型。
- **scVI/scANVI 嵌入** / `create_scvi_embeddings_scRNA`
  - 基因组学 · 映射 SKU `sc-batch-v1`
  - 例：给单细胞数据算 scVI/scANVI 嵌入并写入 AnnData。
- **Harmony 批次整合嵌入** / `create_harmony_embeddings_scRNA`
  - 基因组学 · 映射 SKU `sc-batch-v1`
  - 例：用 Harmony 做批次整合，保存整合后的嵌入。
- **UCE 嵌入并映射参考** / `get_uce_embeddings_scRNA`
  - 基因组学 · 映射 SKU `sc-batch-v1`
  - 例：生成 UCE 嵌入并映射到参考数据集做细胞类型注释。
- **映射到 IMA 参考图谱** / `map_to_ima_interpret_scRNA`
  - 基因组学 · 映射 SKU `sc-annotation-v1`
  - 例：用 UCE 嵌入把细胞映射到 Integrated Megascale Atlas。
- **ARCHS4 基因表达查询** / `get_rna_seq_archs4`
  - 基因组学 · 映射 SKU `bulk-rnaseq-v1`
  - 例：给一个基因名，看哪些组织 TPM 最高。
- **列出支持的富集数据库** / `get_gene_set_enrichment_analysis_supported_database_list`
  - 基因组学 · 映射 SKU `enrichment-v1`
  - 例：查询基因集富集分析当前支持哪些数据库。
- **基因集富集分析** / `gene_set_enrichment_analysis`
  - 基因组学 · 映射 SKU `enrichment-v1`
  - 例：拿一串基因做通路富集，可选背景集和作图。
- **染色质相互作用** / `analyze_chromatin_interactions`
  - 基因组学 · 映射 SKU `hic-v1`
  - 例：从 Hi-C 找增强子-启动子互作和 TAD。
- **比较基因组与单倍型** / `analyze_comparative_genomics_and_haplotypes`
  - 基因组学 · 映射 SKU `chipseq-v1`
  - 例：多样本比对参考、找变异，看共享和特有单倍型。
- **MACS2 ChIP-seq 峰调用** / `perform_chipseq_peak_calling_with_macs2`
  - 基因组学 · 映射 SKU `chipseq-v1`
  - 例：用 MACS2 找出显著结合的基因组区域。
- **HOMER motif 富集** / `find_enriched_motifs_with_homer`
  - 基因组学 · 映射 SKU `tf-motif-v1`
  - 例：在一组基因组区域里用 HOMER 找富集的 DNA 基序。
- **基因组区域重叠** / `analyze_genomic_region_overlap`
  - 基因组学 · 映射 SKU `chipseq-v1`
  - 例：看两套或多套基因组区间有多少叠在一起。
- **无监督细胞类型迁移** / `unsupervised_celltype_transfer_between_scRNA_datasets`
  - 基因组学 · 映射 SKU `sc-annotation-v1`
  - 例：用 popV 把有注释的参考 scRNA 标签转到未注释数据集。
- **State（SE-600M）嵌入** / `generate_embeddings_with_state`
  - 基因组学 · 映射 SKU `sc-annotation-v1`
  - 例：从 Hugging Face 下载 SE-600M，给单细胞生成 State 嵌入。
- **跨物种基因 ID 转换** / `interspecies_gene_conversion`
  - 基因组学 · 映射 SKU `bulk-rnaseq-v1`
  - 例：用 BioMart 同源把一种生物的 Ensembl ID 转到另一种。
- **ESM 蛋白语言模型嵌入** / `generate_gene_embeddings_with_ESM_models`
  - 基因组学 · 映射 SKU `sc-annotation-v1`
  - 例：按 Ensembl 基因 ID 取蛋白序列，用 ESM 算平均嵌入。
- **Transcriptformer 嵌入** / `generate_transcriptformer_embeddings`
  - 基因组学 · 映射 SKU `sc-annotation-v1`
  - 例：下载检查点并为单细胞 AnnData 生成 Transcriptformer 嵌入。

#### 免疫学（immunology）· 10 个工具

- **ATAC-seq 差异开放** / `analyze_atac_seq_differential_accessibility`
  - 免疫学 · 映射 SKU `atac-bulk-v1`
  - 例：MACS2 峰调用后再做差异染色质可及性。
- **细菌生长曲线** / `analyze_bacterial_growth_curve`
  - 免疫学 · 映射 SKU `bacterial-genome-v1`
  - 例：从生长曲线算出倍增时间、生长速率和延滞期。
- **分离纯化免疫细胞** / `isolate_purify_immune_cells`
  - 免疫学 · 映射 SKU `immunology-assay-v1`
  - 例：模拟从组织里分离纯化免疫细胞（官方描述为模拟）。
- **估计细胞周期时相时长** / `estimate_cell_cycle_phase_durations`
  - 免疫学 · 映射 SKU `immunology-assay-v1`
  - 例：用双核苷脉冲标记数据和模型估计各时相持续时间。
- **流动条件下追踪免疫细胞** / `track_immune_cells_under_flow`
  - 免疫学 · 映射 SKU `immunology-assay-v1`
  - 例：在流动条件下追踪免疫细胞并分类行为。
- **CFSE 增殖分析** / `analyze_cfse_cell_proliferation`
  - 免疫学 · 映射 SKU `immunology-assay-v1`
  - 例：CFSE 标记样本里量化细胞分裂代数。
- **CD4 T 细胞细胞因子** / `analyze_cytokine_production_in_cd4_tcells`
  - 免疫学 · 映射 SKU `immunology-assay-v1`
  - 例：抗原刺激后看 CD4+ T 细胞产 IFN-γ、IL-17 的情况。
- **EBV 抗体滴度** / `analyze_ebv_antibody_titers`
  - 免疫学 · 映射 SKU `immunology-assay-v1`
  - 例：ELISA 数据量化血浆/血清里的 EBV 抗体。
- **中枢神经病灶组织学** / `analyze_cns_lesion_histology`
  - 免疫学 · 映射 SKU `immunology-assay-v1`
  - 例：CNS 病灶切片里定量免疫浸润、脱髓鞘和组织损伤。
- **免疫组化图像分析** / `analyze_immunohistochemistry_image`
  - 免疫学 · 映射 SKU `immunology-assay-v1`
  - 例：IHC 图里量化蛋白表达和空间分布。

#### 微生物学（microbiology）· 12 个工具

- **优化厌氧消化** / `optimize_anaerobic_digestion_process`
  - 微生物学 · 映射 SKU `bacterial-genome-v1`
  - 例：调工艺条件，尽量多产挥发性脂肪酸或甲烷。
- **砷形态 HPLC-ICP-MS** / `analyze_arsenic_speciation_hplc_icpms`
  - 微生物学 · 映射 SKU `bacterial-genome-v1`
  - 例：液相样品用 HPLC-ICP-MS 分析砷形态并写研究日志。
- **菌落计数** / `count_bacterial_colonies`
  - 微生物学 · 映射 SKU `bacterial-genome-v1`
  - 例：琼脂平板照片用计算机视觉数菌落。
- **细菌基因组注释** / `annotate_bacterial_genome`
  - 微生物学 · 映射 SKU `bacterial-genome-v1`
  - 例：用 Prokka 标注基因、蛋白和功能元件。
- **稀释涂布计 CFU** / `enumerate_bacterial_cfu_by_serial_dilution`
  - 微生物学 · 映射 SKU `bacterial-genome-v1`
  - 例：系列稀释和点滴平板算出 CFU/mL。
- **细菌生长动力学模型** / `model_bacterial_growth_dynamics`
  - 微生物学 · 映射 SKU `bacterial-genome-v1`
  - 例：用常微分方程模拟细菌数量随时间变化。
- **结晶紫生物膜生物量** / `quantify_biofilm_biomass_crystal_violet`
  - 微生物学 · 映射 SKU `bacterial-genome-v1`
  - 例：结晶紫染色数据量化生物膜生物量。
- **微生物细胞分割与形态** / `segment_and_analyze_microbial_cells`
  - 微生物学 · 映射 SKU `bacterial-genome-v1`
  - 例：荧光显微图自动分割细胞并量化形态。
- **深度学习细胞分割** / `segment_cells_with_deep_learning`
  - 微生物学 · 映射 SKU `bacterial-genome-v1`
  - 例：用 Cellpose/Omnipose 预训练模型分割荧光细胞。
- **广义 Lotka-Volterra 模拟** / `simulate_generalized_lotka_volterra_dynamics`
  - 微生物学 · 映射 SKU `bacterial-genome-v1`
  - 例：用 gLV 模型模拟微生物群落谁涨谁落。
- **预测 RNA 二级结构** / `predict_rna_secondary_structure`
  - 微生物学 · 映射 SKU `bacterial-genome-v1`
  - 例：用 ViennaRNA 预测 RNA 怎么折叠。
- **微生物种群随机模拟** / `simulate_microbial_population_dynamics`
  - 微生物学 · 映射 SKU `bacterial-genome-v1`
  - 例：用 Gillespie 算法做种群动态的随机模拟。

#### 病理学（pathology）· 7 个工具

- **主动脉直径与几何** / `analyze_aortic_diameter_and_geometry`
  - 病理学 · 映射 SKU `pathology-image-v1`
  - 例：心血管影像里量主动脉根部和升主动脉直径等几何参数。
- **ATP 发光实验** / `analyze_atp_luminescence_assay`
  - 病理学 · 映射 SKU `pathology-image-v1`
  - 例：发光法数据换算细胞内 ATP 浓度。
- **血栓组织学定量** / `analyze_thrombus_histology`
  - 病理学 · 映射 SKU `pathology-image-v1`
  - 例：H&E 血栓切片里定量新鲜、溶解、内皮化等成分。
- **Rhod-2 细胞内钙** / `analyze_intracellular_calcium_with_rhod2`
  - 病理学 · 映射 SKU `pathology-image-v1`
  - 例：显微图用 Rhod-2 指示定量细胞内钙。
- **角膜神经纤维定量** / `quantify_corneal_nerve_fibers`
  - 病理学 · 映射 SKU `pathology-image-v1`
  - 例：免疫荧光标记的角膜神经，量化体积/密度。
- **多路影像细胞分割定量** / `segment_and_quantify_cells_in_multiplexed_images`
  - 病理学 · 映射 SKU `pathology-image-v1`
  - 例：多通道组织图里分割细胞并定量各蛋白。
- **骨微 CT 形态计量** / `analyze_bone_microct_morphometry`
  - 病理学 · 映射 SKU `pathology-image-v1`
  - 例：三维 micro-CT 算骨密度、骨体积和骨小梁参数。

#### 药理学（pharmacology）· 25 个工具

- **DiffDock 分子对接** / `run_diffdock_with_smiles`
  - 药理学 · 映射 SKU `structure-query-v1`
  - 例：蛋白 PDB + 配体 SMILES，在 Docker 里跑 DiffDock。
- **AutoDock Vina 对接** / `docking_autodock_vina`
  - 药理学 · 映射 SKU `structure-query-v1`
  - 例：预测小分子和受体蛋白的结合亲和力。
- **AutoSite 结合口袋** / `run_autosite`
  - 药理学 · 映射 SKU `structure-query-v1`
  - 例：在 PDB 上跑 AutoSite，找出可能的结合位点。
- **TxGNN 药物重定位** / `retrieve_topk_repurposing_drugs_from_disease_txgnn`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：输入疾病，返回模型打分最高的若干候选老药。
- **预测 ADMET** / `predict_admet_properties`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：给一批化合物，用预训练模型预测吸收分布代谢排泄毒性。
- **一维序列预测结合亲和力** / `predict_binding_affinity_protein_1d_sequence`
  - 药理学 · 映射 SKU `structure-query-v1`
  - 例：只有蛋白序列和小分子时，用深度学习估结合强弱。
- **制剂加速稳定性** / `analyze_accelerated_stability_of_pharmaceutical_formulations`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：看加速贮存条件下制剂稳不稳。
- **三维成软骨聚集体方案** / `run_3d_chondrogenic_aggregate_assay`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：生成评估化合物对成软骨影响的 3D 培养方案。
- **VCOG-CTCAE 不良事件分级** / `grade_adverse_events_using_vcog_ctcae`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：按兽医 CTCAE 标准给动物实验不良事件分级。
- **标记抗体体内分布** / `analyze_radiolabeled_antibody_biodistribution`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：分析放射性标记抗体的生物分布和药代。
- **α 粒子放疗剂量估计** / `estimate_alpha_particle_radiotherapy_dosimetry`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：按 MIRD 估算肿瘤和正常器官的吸收剂量。
- **CYP2C19 代谢型 MWAS** / `perform_mwas_cyp2c19_metabolizer_status`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：甲基化组关联分析，找与 CYP2C19 代谢型相关的 CpG。
- **计算理化性质** / `calculate_physicochemical_properties`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：给候选分子算关键物理化学性质。
- **异种移植瘤抑制** / `analyze_xenograft_tumor_growth_inhibition`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：比较不同给药组移植瘤长得慢多少。
- **像素分布统计** / `analyze_pixel_distribution`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：蛋白印迹或电泳图的亮度、分位数等像素统计。
- **图像中找蛋白条带 ROI** / `find_roi_from_image`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：阈值斑点检测标出 Western 或电泳条带区域。
- **Western 印迹定量** / `analyze_western_blot`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：密度法定量相对蛋白表达。
- **查询药物相互作用** / `query_drug_interactions`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：在 DDInter 查两种药会不会相互作用、机制和严重程度。
- **检查联合用药安全** / `check_drug_combination_safety`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：对一组药做相互作用风险和临床建议评估。
- **分析相互作用机制** / `analyze_interaction_mechanisms`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：详细看两种药相互作用的机制和临床意义。
- **找不冲突的替代药** / `find_alternative_drugs_ddinter`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：在 DDInter 找不与禁忌药冲突的替代药物。
- **查询 FDA 不良事件** / `query_fda_adverse_events`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：从 OpenFDA 看某药的不良事件报告和信号。
- **获取 FDA 药品说明书** / `get_fda_drug_label_info`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：查适应证、禁忌、警告和用法用量。
- **检查 FDA 召回** / `check_fda_drug_recalls`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：看某药有没有召回或执法行动。
- **分析 FDA 安全信号** / `analyze_fda_safety_signals`
  - 药理学 · 映射 SKU `pharmacology-admet-v1`
  - 例：跨多种药比较 OpenFDA 不良事件模式。

#### 生理学（physiology）· 11 个工具

- **MRI 重建三维面部** / `reconstruct_3d_face_from_mri`
  - 生理学 · 映射 SKU `physiology-v1`
  - 例：头颈部 MRI 生成面部解剖三维模型。
- **听性脑干反应 P1** / `analyze_abr_waveform_p1_metrics`
  - 生理学 · 映射 SKU `physiology-v1`
  - 例：从 ABR 波形提取 P1 波幅和潜伏期。
- **纤毛摆动频率** / `analyze_ciliary_beat_frequency`
  - 生理学 · 映射 SKU `physiology-v1`
  - 例：高速显微视频用 FFT 算纤毛摆动频率。
- **蛋白共定位** / `analyze_protein_colocalization`
  - 生理学 · 映射 SKU `physiology-v1`
  - 例：两张荧光通道看两种蛋白是否叠在一起。
- **余弦节律分析** / `perform_cosinor_analysis`
  - 生理学 · 映射 SKU `physiology-v1`
  - 例：生理时间序列做 cosinor，刻画昼夜节律。
- **脑 ADC 图** / `calculate_brain_adc_map`
  - 生理学 · 映射 SKU `physiology-v1`
  - 例：扩散加权 MRI 用单指数模型算表观扩散系数图。
- **内溶酶体钙动态** / `analyze_endolysosomal_calcium_dynamics`
  - 生理学 · 映射 SKU `physiology-v1`
  - 例：用 ELGA/ELGA1 探针数据分析内溶酶体钙变化。
- **气相色谱脂肪酸组成** / `analyze_fatty_acid_composition_by_gc`
  - 生理学 · 映射 SKU `physiology-v1`
  - 例：组织样品气相色谱数据算出脂肪酸组成。
- **血流动力学** / `analyze_hemodynamic_data`
  - 生理学 · 映射 SKU `physiology-v1`
  - 例：从原始血压算出关键血流动力学参数。
- **甲状腺激素药代模拟** / `simulate_thyroid_hormone_pharmacokinetics`
  - 生理学 · 映射 SKU `physiology-v1`
  - 例：ODE 模型模拟激素在不同组织室的转运结合。
- **β 淀粉样斑块定量** / `quantify_amyloid_beta_plaques`
  - 生理学 · 映射 SKU `physiology-v1`
  - 例：图像检测并量化淀粉样斑块，返回分析日志。

#### 合成生物学（synthetic_biology）· 8 个工具

- **工程化细菌基因组递送** / `engineer_bacterial_genome_for_therapeutic_delivery`
  - 合成生物学 · 映射 SKU `synbio-circuit-v1`
  - 例：把治疗用遗传元件整合进细菌基因组用于递送。
- **细菌生长速率** / `analyze_bacterial_growth_rate`
  - 合成生物学 · 映射 SKU `synbio-circuit-v1`
  - 例：从 OD600 提取生长参数。
- **条形码测序分析** / `analyze_barcode_sequencing_data`
  - 合成生物学 · 映射 SKU `synbio-circuit-v1`
  - 例：从测序里提取、定量条形码并看谱系关系。
- **分岔图分析** / `analyze_bifurcation_diagram`
  - 合成生物学 · 映射 SKU `synbio-circuit-v1`
  - 例：对动力系统做分岔分析并画分岔图。
- **生成 SBML 生化网络** / `create_biochemical_network_sbml_model`
  - 合成生物学 · 映射 SKU `synbio-circuit-v1`
  - 例：把生化网络写成 SBML 数学模型。
- **异源表达密码子优化** / `optimize_codons_for_heterologous_expression`
  - 合成生物学 · 映射 SKU `synbio-circuit-v1`
  - 例：改 DNA/RNA 密码子，让它在另一种宿主里更好表达。
- **带生长反馈的基因回路模拟** / `simulate_gene_circuit_with_growth_feedback`
  - 合成生物学 · 映射 SKU `synbio-circuit-v1`
  - 例：模拟基因回路，同时考虑生长反馈。
- **鉴定 FAS 功能结构域** / `identify_fas_functional_domains`
  - 合成生物学 · 映射 SKU `synbio-circuit-v1`
  - 例：在脂肪酸合酶序列里标功能域并预测角色。

#### 系统生物学（systems_biology）· 7 个工具

- **通量平衡分析** / `perform_flux_balance_analysis`
  - 系统生物学 · 映射 SKU `fba-metabolic-v1`
  - 例：在基因组规模代谢网络上跑 FBA 并写研究日志。
- **蛋白二聚网络** / `model_protein_dimerization_network`
  - 系统生物学 · 映射 SKU `fba-metabolic-v1`
  - 例：建模二聚网络，求二聚体平衡浓度。
- **代谢网络扰动模拟** / `simulate_metabolic_network_perturbation`
  - 系统生物学 · 映射 SKU `fba-metabolic-v1`
  - 例：建动力学模型，看代谢网被扰动后怎么响应。
- **蛋白信号网络模拟** / `simulate_protein_signaling_network`
  - 系统生物学 · 映射 SKU `fba-metabolic-v1`
  - 例：用归一化 Hill 函数的 ODE 逻辑模型模拟信号通路。
- **比较蛋白结构** / `compare_protein_structures`
  - 系统生物学 · 映射 SKU `structure-query-v1`
  - 例：两套结构叠在一起，看构象差在哪。
- **肾素-血管紧张素系统动态** / `simulate_renin_angiotensin_system_dynamics`
  - 系统生物学 · 映射 SKU `fba-metabolic-v1`
  - 例：模拟 RAS 各组分浓度随时间变化。
- **ChatNT 序列问答** / `query_chatnt`
  - 系统生物学 · 映射 SKU `database-query-v1`
  - 例：针对 DNA 序列问功能和性质类问题（官方工具名 query_chatnt）。

#### 辅助工具（support_tools）· 3 个工具

- **运行 Python 命令** / `run_python_repl`
  - 辅助工具 · 映射 SKU `biogenius-v1`
  - 例：在笔记本环境执行一条 Python 并返回输出。
- **读取函数源码** / `read_function_source_code`
  - 辅助工具 · 映射 SKU `biogenius-v1`
  - 例：按完整模块路径把某个函数的源代码读出来。
- **从 Synapse 下载数据** / `download_synapse_data`
  - 辅助工具 · 映射 SKU `biogenius-v1`
  - 例：用实体 ID 下载文件/数据集/文件夹（需 SYNAPSE_AUTH_TOKEN）。

#### 数据库（database）· 40 个工具

- **查询 UniProt** / `query_uniprot`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：用自然语言或接口路径查蛋白注释和序列。
- **查询 AlphaFold 数据库** / `query_alphafold`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查蛋白结构预测或元数据，可选下载结构。
- **查询 InterPro** / `query_interpro`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查蛋白结构域和家族注释。
- **查询 RCSB PDB** / `query_pdb`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：用自然语言或结构化查询找三维结构。
- **按 PDB ID 取详细数据** / `query_pdb_identifiers`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：给一组 PDB 编号拉详情或下载文件。
- **查询 KEGG** / `query_kegg`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：把自然语言转成 KEGG API 查询通路或基因。
- **查询 STRING** / `query_stringdb`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查蛋白-蛋白相互作用网络。
- **查询 IUCN 红色名录** / `query_iucn`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查物种受威胁等级。
- **查询古生物学数据库** / `query_paleobiology`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查化石和古生物记录（PBDB）。
- **查询 JASPAR** / `query_jaspar`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查转录因子结合谱。
- **查询 WoRMS 海洋物种** / `query_worms`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查海洋物种学名和分类。
- **查询 cBioPortal** / `query_cbioportal`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查癌症基因组研究里的突变和临床数据。
- **查询 ClinVar** / `query_clinvar`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：把自然语言变成 ClinVar 检索，看变异临床意义。
- **查询 NCBI GEO** / `query_geo`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：按关键词或检索式找表达芯片/测序系列。
- **查询 dbSNP** / `query_dbsnp`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：按自然语言或检索式查常见变异。
- **查询 UCSC 基因组浏览器** / `query_ucsc`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查基因组注释轨道或坐标相关数据。
- **查询 Ensembl** / `query_ensembl`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查基因、转录本和同源。
- **查询 Open Targets** / `query_opentarget`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查靶点-疾病-药物证据。
- **查询 Monarch Initiative** / `query_monarch`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查表型、基因和疾病本体关联。
- **查询 OpenFDA** / `query_openfda`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查药品不良事件等 FDA 公开数据。
- **查询 GWAS Catalog** / `query_gwas_catalog`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查已发表的全基因组关联位点。
- **查询 gnomAD** / `query_gnomad`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：按基因符号查人群变异频率。
- **NCBI BLAST 鉴定序列** / `blast_sequence`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：把一段 DNA 或蛋白丢进 BLAST，看它最像什么。
- **查询 Reactome** / `query_reactome`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查通路，可选下载通路图。
- **查询 RegulomeDB** / `query_regulomedb`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查变异是否落在调控元件上。
- **查询 PRIDE 蛋白组库** / `query_pride`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：找公开的质谱蛋白质组数据集。
- **查询 Guide to PHARMACOLOGY** / `query_gtopdb`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查受体、配体和药理靶点。
- **查询 ReMap 调控元件** / `query_remap`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查转录因子结合和调控元件。
- **查询小鼠表型库 MPD** / `query_mpd`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查小鼠品系表型数据。
- **查询电镜数据库 EMDB** / `query_emdb`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查电子显微镜三维结构条目。
- **查询 Synapse** / `query_synapse`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：用自然语言或参数搜生物医学数据集（可带认证）。
- **查询 PubChem** / `query_pubchem`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查化合物结构和性质。
- **查询 ChEMBL** / `query_chembl`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：按 ChEMBL ID、SMILES 或名字查活性数据。
- **查询 UniChem** / `query_unichem`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：在化学标识符之间做交叉引用。
- **查询 ClinicalTrials.gov** / `query_clinicaltrials`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查登记的临床试验。
- **查询 DailyMed** / `query_dailymed`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查美国药品标签文本。
- **查询 QuickGO** / `query_quickgo`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：查基因本体 GO 条目。
- **查询 ENCODE 门户** / `query_encode`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：找功能基因组实验、文件和生物样品。
- **坐标交叠 SCREEN cCRE** / `region_to_ccre_screen`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：给基因组坐标，取出相交的 ENCODE SCREEN 候选顺式元件。
- **cCRE 邻近基因** / `get_genes_near_ccre`
  - 数据库 · 映射 SKU `database-query-v1`
  - 例：给一个 cCRE 登录号，返回距离最近的 k 个基因。

#### 实验自动化（lab_automation）· 3 个工具

- **测试 PyLabRobot 脚本** / `test_pylabrobot_script`
  - 实验自动化 · 映射 SKU `lab-liquid-handler-v1`
  - 例：把液体工作站脚本内容送进去做校验。
- **PyLabRobot 液体处理文档** / `get_pylabrobot_documentation_liquid`
  - 实验自动化 · 映射 SKU `lab-liquid-handler-v1`
  - 例：拉取教程里液体处理章节的文档。
- **PyLabRobot 材料处理文档** / `get_pylabrobot_documentation_material`
  - 实验自动化 · 映射 SKU `lab-liquid-handler-v1`
  - 例：拉取教程里材料处理章节的文档。

#### 实验方案（protocols）· 4 个工具

- **搜索 protocols.io** / `search_protocols`
  - 实验方案 · 映射 SKU `protocols-lookup-v1`
  - 例：用关键词搜公开实验方案。
- **获取方案详情** / `get_protocol_details`
  - 实验方案 · 映射 SKU `protocols-lookup-v1`
  - 例：按 protocols.io 的 ID 拉元数据。
- **列出本地方案文件** / `list_local_protocols`
  - 实验方案 · 映射 SKU `protocols-lookup-v1`
  - 例：列出 biomni 本地目录里来自 Addgene / Thermo 的方案文件名。
- **读取本地方案正文** / `read_local_protocol`
  - 实验方案 · 映射 SKU `protocols-lookup-v1`
  - 例：先列出文件名，再读某一份本地方案内容。

## 三、BioMaster（bioskills 工作流）

来源：vendored `upstream/biomaster/.opencode/bioskills/*/SKILL.md`（185）与 `upstream/biomaster/.opencode/runtime/biomaster/knowledge/seed_routes.py` 的 `DEFAULT_ROUTES`（3）。产品侧说明见 `docs/bioskills-install.md`：这是只读上游快照，不是 FI 全库 ~869 技能。Bioskills 在智生中的角色是 **index/retrieve**（`executable: false`），执行走绑定的 catalog SKU。

### 3.1 种子工作流路由（pipeline_routes）

规划必须先命中 SQLite `pipeline_routes`。本快照种子了 **3** 条：

- **RNA-seq 差异表达分析** / RNA-seq differential expression analysis（`bioinformatics_rnaseq_de`）
  - 例：已经有 counts 表或 FASTQ 时，规划 DESeq2 一类差异分析，产出差异基因表和质控图。
- **FASTQ 质量控制** / FASTQ quality control（`bioinformatics_fastq_qc`）
  - 例：先检查测序文件格式和读长质量，写出一份轻量 QC 报告。
- **肿瘤异质性与状态轨迹分析** / Tumor heterogeneity and state trajectory analysis（`tumor_scrnaseq_heterogeneity`）
  - 例：从肿瘤单细胞数据做质控、去双细胞、分群、inferCNV 找恶性细胞、Palantir 轨迹和 cNMF 共表达模块，最后出报告。

### 3.2 185 条 bioskills

登记：`BIOMASTER_SKILLS`。**146** shipped 可检索；**39** 条 `openclaw-*` 为 proprietary 目录槽（`shipped: false`），智生映射到自有 SKU，不拷贝专有技能正文到运行时 ID。
Pantheon 6 条的 `description` 在 SKILL.md 中是空占位 `|`，下列举例只反映名称与标签，不编造步骤。

| Biomni 学科桶 | 技能数 |
| --- | ---: |
| 文献（`literature`） | 1 |
| 生物化学（`biochemistry`） | 3 |
| 生物成像（`bioimaging`） | 2 |
| 生物物理（`biophysics`） | 2 |
| 肿瘤生物学（`cancer_biology`） | 9 |
| 细胞生物学（`cell_biology`） | 7 |
| 分子生物学（`molecular_biology`） | 1 |
| 遗传学（`genetics`） | 6 |
| 基因组学（`genomics`） | 114 |
| 免疫学（`immunology`） | 3 |
| 微生物学（`microbiology`） | 3 |
| 系统生物学（`systems_biology`） | 6 |
| 辅助工具（`support_tools`） | 20 |
| 数据库（`database`） | 8 |
| **合计** | **185** |

#### 文献（literature）· 1 条

- **生物稿件工作流** / workflow-bio-manuscript-pipeline（`workflow-bio-manuscript-pipeline`）
  - 文献 · 绑定 SKU `literature-search-v1` · shipped（可检索索引）
  - 例：从结构化研究输入生成投稿级策划包（提案、图、正文、报告），并按审稿风格迭代。

#### 生物化学（biochemistry）· 3 条

- **深部可视化蛋白组（专有槽）** / openclaw-deep-visual-proteomics-agent（`openclaw-deep-visual-proteomics-agent`）
  - 生物化学 · 绑定 SKU `proteomics-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为成像+激光显微切割+质谱的空间单细胞蛋白组；覆盖为 deferred，DVP 硬件链未部署。
- **空间蛋白组（专有槽）** / openclaw-spatial-proteomics（`openclaw-spatial-proteomics`）
  - 生物化学 · 绑定 SKU `proteomics-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为 CODEX/IMC/MIBI 分割与蛋白共定位；映射 `proteomics-v1`。
- **AlphaFold2 验证设计** / proteomics-alphafold（`proteomics-alphafold`）
  - 生物化学 · 绑定 SKU `proteomics-v1` · shipped（可检索索引）
  - 例：跑结构预测，看 pLDDT/pTM/ipTM/PAE 是否过阈值。

#### 生物成像（bioimaging）· 2 条

- **成像细胞分割** / bioskills-cell-segmentation（`bioskills-cell-segmentation`）
  - 生物成像 · 绑定 SKU `bioimaging-seg-v1` · shipped（可检索索引）
  - 例：从 IMC 图像用 Cellpose/Mesmer/steinbock 分割细胞，取出每个细胞的表达和坐标。
- **空间组织影像（专有槽）** / openclaw-image-analysis（`openclaw-image-analysis`）
  - 生物成像 · 绑定 SKU `bioimaging-seg-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为用 Squidpy 从空间转录组组织图抽特征和分割细胞核；映射 `bioimaging-seg-v1`。

#### 生物物理（biophysics）· 2 条

- **BindCraft 蛋白结合物设计** / biology-other-bindcraft（`biology-other-bindcraft`）
  - 生物物理 · 绑定 SKU `protein-design-v1` · shipped（可检索索引）
  - 例：用 BindCraft 的 AF2 hallucination 从头设计蛋白结合物，并报告每条设计的质控指标。
- **LigandMPNN 蛋白序列设计** / protein-design-ligandmpnn（`protein-design-ligandmpnn`）
  - 生物物理 · 绑定 SKU `protein-design-v1` · shipped（可检索索引）
  - 例：在小分子、金属、辅因子或核酸结合位点上做配体感知的序列设计。

#### 肿瘤生物学（cancer_biology）· 9 条

- **肿瘤研究域指南** / domain-guide-tumor（`domain-guide-tumor`）
  - 肿瘤生物学 · 绑定 SKU `infercnv-v1` · shipped（可检索索引）
  - 例：定义肿瘤研究模式，并路由到肿瘤 scRNA-seq 管线。
- **执行 cNMF** / exec-cnmf（`exec-cnmf`）
  - 肿瘤生物学 · 绑定 SKU `infercnv-v1` · shipped（可检索索引）
  - 例：跑 cNMF 共表达模块分析（执行步技能）。
- **执行 inferCNVpy** / exec-infercnvpy（`exec-infercnvpy`）
  - 肿瘤生物学 · 绑定 SKU `infercnv-v1` · shipped（可检索索引）
  - 例：跑 inferCNVpy 识别恶性细胞（执行步技能）。
- **肿瘤微环境免疫刻画（专有槽）** / openclaw-tme-immune-profiling-agent（`openclaw-tme-immune-profiling-agent`）
  - 肿瘤生物学 · 绑定 SKU `tme-immune-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为整合 bulk 反卷积、单细胞和空间做免疫治疗标志物；映射 `tme-immune-v1`。
- **肿瘤 scRNA 管线族** / pipeline-scrnaseq-tumor（`pipeline-scrnaseq-tumor`）
  - 肿瘤生物学 · 绑定 SKU `infercnv-v1` · shipped（可检索索引）
  - 例：定义肿瘤 scRNA-seq 管线家族和一期演示目标。
- **肿瘤异质性计划生成** / plan-scrnaseq-tumor-heterogeneity（`plan-scrnaseq-tumor-heterogeneity`）
  - 肿瘤生物学 · 绑定 SKU `infercnv-v1` · shipped（可检索索引）
  - 例：生成肿瘤 scRNA 异质性和轨迹分析的 PLAN.yaml。
- **肿瘤 scRNA 报告** / report-tumor-scrnaseq（`report-tumor-scrnaseq`）
  - 肿瘤生物学 · 绑定 SKU `infercnv-v1` · shipped（可检索索引）
  - 例：生成结构化的肿瘤单细胞分析报告。
- **校验 cNMF 输出** / verify-cnmf（`verify-cnmf`）
  - 肿瘤生物学 · 绑定 SKU `infercnv-v1` · shipped（可检索索引）
  - 例：检查 cNMF 模块结果是否齐全合格（校验步技能）。
- **校验 inferCNV 输出** / verify-infercnv（`verify-infercnv`）
  - 肿瘤生物学 · 绑定 SKU `infercnv-v1` · shipped（可检索索引）
  - 例：检查 inferCNVpy 结果和恶性细胞判定（校验步技能）。

#### 细胞生物学（cell_biology）· 7 条

- **细胞通讯工作流枢纽** / bioclaw-hub-cell-communication（`bioclaw-hub-cell-communication`）
  - 细胞生物学 · 绑定 SKU `cell-comm-v1` · shipped（可检索索引）
  - 例：在单细胞或空间数据里推断配体–受体通讯，汇总发送方/接收方并谨慎解读。
- **细胞通讯推断** / bioskills-cell-communication（`bioskills-cell-communication`）
  - 细胞生物学 · 绑定 SKU `cell-comm-v1` · shipped（可检索索引）
  - 例：用 CellChat、NicheNet、LIANA 从 scRNA 推断谁在对谁发信号。
- **流式双细胞/聚集体去除** / bioskills-flow-cytometry-doublet-detection（`bioskills-flow-cytometry-doublet-detection`）
  - 细胞生物学 · 绑定 SKU `flow-cyto-v1` · shipped（可检索索引）
  - 例：聚类前先用门控、回归或 CyTOF DNA 长度去掉双细胞和聚集体。
- **代谢物介导的细胞通讯** / bioskills-metabolite-communication（`bioskills-metabolite-communication`）
  - 细胞生物学 · 绑定 SKU `cell-comm-v1` · shipped（可检索索引）
  - 例：用 MeboCost 从酶表达预测代谢物分泌、从受体预测感知，推断代谢物通讯。
- **CellPhoneDB 通讯（专有槽）** / openclaw-single-cellphone-db（`openclaw-single-cellphone-db`）
  - 细胞生物学 · 绑定 SKU `cell-comm-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为在已注释单细胞上跑 CellPhoneDB v5 配体受体网络；映射 `cell-comm-v1`。
- **空间细胞通讯（专有槽）** / openclaw-spatial-communication（`openclaw-spatial-communication`）
  - 细胞生物学 · 绑定 SKU `spatial-comm-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为用 Squidpy 配体受体看空间通讯；映射 `spatial-comm-v1`。
- **CellChat 细胞通讯** / sciagent-cellchat-cell-communication（`sciagent-cellchat-cell-communication`）
  - 细胞生物学 · 绑定 SKU `cell-comm-v1` · shipped（可检索索引）
  - 例：从 Seurat/counts 建 CellChat，用 CellChatDB 推断并可视化通讯。

#### 分子生物学（molecular_biology）· 1 条

- **无细胞蛋白合成优化** / transcriptomics-cell-free-expression（`transcriptomics-cell-free-expression`）
  - 分子生物学 · 绑定 SKU `cell-free-tx-v1` · shipped（可检索索引）
  - 例：体系选择、模板设计、表达预测、二硫键和溶解度工程，用于体外蛋白合成。

#### 遗传学（genetics）· 6 条

- **组合 CRISPR 筛选** / bioskills-combinatorial-screens（`bioskills-combinatorial-screens`）
  - 遗传学 · 绑定 SKU `perturb-seq-v1` · shipped（可检索索引）
  - 例：分析成对敲除筛选，给基因对打合成致死/合成挽救分数。
- **CRISPR 筛选全流程** / bioskills-crispr-screen-pipeline（`bioskills-crispr-screen-pipeline`）
  - 遗传学 · 绑定 SKU `perturb-seq-v1` · shipped（可检索索引）
  - 例：从文库校验、向导计数、质控、拷贝数/批次校正到命中基因共识。
- **差异甲基化区域** / bioskills-dmr-detection（`bioskills-dmr-detection`）
  - 遗传学 · 绑定 SKU `methylation-v1` · shipped（可检索索引）
  - 例：从 WGBS 或甲基化芯片找出 DMR，再注释、可视化并导出。
- **遗传度剖分** / bioskills-heritability-partitioning（`bioskills-heritability-partitioning`）
  - 遗传学 · 绑定 SKU `heritability-v1` · shipped（可检索索引）
  - 例：用 LDSC / SumHer / HDL / HESS 把 SNP 遗传度拆到功能类、细胞类型或位点。
- **Perturb-seq 分析** / bioskills-perturb-seq（`bioskills-perturb-seq`）
  - 遗传学 · 绑定 SKU `perturb-seq-v1` · shipped（可检索索引）
  - 例：把 sgRNA 分配连到单细胞转录表型（pertpy / Mixscape）。
- **扰动筛选差异表达** / bioskills-perturb-seq-analysis（`bioskills-perturb-seq-analysis`）
  - 遗传学 · 绑定 SKU `perturb-seq-v1` · shipped（可检索索引）
  - 例：分配 sgRNA、用 Mixscape 过滤逃逸细胞，再按基因做差异表达并排名。

#### 基因组学（genomics）· 114 条

- **细胞类型注释（Bioclaw）** / bioclaw-cell-annotation（`bioclaw-cell-annotation`）
  - 基因组学 · 绑定 SKU `sc-annotation-v1` · shipped（可检索索引）
  - 例：用 CellTypist、标记基因复查和参考迁移，给单细胞贴上经过置信度筛选的类型。
- **Multiome / scATAC 工作流枢纽** / bioclaw-hub-multiome-scatac（`bioclaw-hub-multiome-scatac`）
  - 基因组学 · 绑定 SKU `scatac-multiome-v1` · shipped（可检索索引）
  - 例：把配对的 scRNA 和 scATAC 放在一起，做多模态潜空间和调控解读。
- **空间转录组工作流枢纽** / bioclaw-hub-spatial-transcriptomics（`bioclaw-hub-spatial-transcriptomics`）
  - 基因组学 · 绑定 SKU `spatial-tx-v1` · shipped（可检索索引）
  - 例：从空间数据预处理、结构域、反卷积、邻域分析一直做到可发表的空间图。
- **轨迹与谱系工作流枢纽** / bioclaw-hub-trajectory-lineage（`bioclaw-hub-trajectory-lineage`）
  - 基因组学 · 绑定 SKU `trajectory-v1` · shipped（可检索索引）
  - 例：做拟时序、谱系分支和状态转换，并保持嵌入与注释一致。
- **scRNA 预处理与聚类** / bioclaw-scrna-preprocessing-clustering（`bioclaw-scrna-preprocessing-clustering`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：用 Scanpy 做质控、过滤、归一化、高变基因、PCA、邻居、UMAP 和 Leiden，得到可分析的 AnnData。
- **图谱映射（scArches）** / bioskills-atlas-mapping（`bioskills-atlas-mapping`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：用 scArches 把新的 scRNA 数据映射到预训练图谱，得到共享嵌入和迁移来的细胞类型，而不必重训整个模型。
- **批次整合** / bioskills-batch-integration（`bioskills-batch-integration`）
  - 基因组学 · 绑定 SKU `sc-batch-v1` · shipped（可检索索引）
  - 例：用 Harmony / scVI / Seurat anchors / fastMNN 把多个批次对齐，尽量去掉批次效应、留下生物学差异。
- **单细胞双细胞检测** / bioskills-bioskills-single-cell-doublet-detection（`bioskills-bioskills-single-cell-doublet-detection`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：用 Scrublet、DoubletFinder 或 scDblFinder 找出并去掉粘在一起的双细胞。
- **参考模型细胞注释** / bioskills-cell-annotation（`bioskills-cell-annotation`）
  - 基因组学 · 绑定 SKU `sc-annotation-v1` · shipped（可检索索引）
  - 例：用 CellTypist / SingleR / Azimuth / scPred 给已预处理的单细胞自动贴类型，并做置信过滤和共识投票。
- **染色质状态分割** / bioskills-chromatin-state-segmentation（`bioskills-chromatin-state-segmentation`）
  - 基因组学 · 绑定 SKU `chromatin-state-v1` · shipped（可检索索引）
  - 例：把多种组蛋白 ChIP-seq 轨道用 ChromHMM 等切成启动子、增强子一类状态。
- **单细胞聚类** / bioskills-clustering（`bioskills-clustering`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：PCA → 邻居图 → Leiden/Louvain 分群 → UMAP，可选 PAGA。
- **流式/质谱细胞分群表型** / bioskills-clustering-phenotyping（`bioskills-clustering-phenotyping`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：在高维流式或 CyTOF 数据里自动发现细胞群，不必预先画门。
- **共可及性连接** / bioskills-co-accessibility（`bioskills-co-accessibility`）
  - 基因组学 · 绑定 SKU `chromatin-state-v1` · shipped（可检索索引）
  - 例：从 scATAC 推断峰-峰或峰-基因的顺式共开放，并用 Hi-C 做一致性核对。
- **共表达网络** / bioskills-coexpression-networks（`bioskills-coexpression-networks`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：用 WGCNA 一类方法找共调控模块、和表型相关的枢纽基因。
- **组织特异代谢模型** / bioskills-context-specific-models（`bioskills-context-specific-models`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：用转录组约束通用代谢模型（GIMME/iMAT 等），做成某组织/条件下的模型。
- **ATAC 深度学习** / bioskills-deep-learning-atac（`bioskills-deep-learning-atac`）
  - 基因组学 · 绑定 SKU `scatac-multiome-v1` · shipped（可检索索引）
  - 例：用 chromBPNet 等做 Tn5 偏倚校正、变异效应预测和从头 motif 发现。
- **降维发表图** / bioskills-dimensionality-reduction-plots（`bioskills-dimensionality-reduction-plots`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：按明确超参画出 PCA/t-SNE/UMAP/PHATE，并写清解读边界。
- **流式双细胞检测** / bioskills-doublet-detection（`bioskills-doublet-detection`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：在流式/CyTOF 里用散点门控或 DNA/事件长度等方法去掉双细胞。
- **增强子-基因连接** / bioskills-enhancer-gene-linking（`bioskills-enhancer-gene-linking`）
  - 基因组学 · 绑定 SKU `enhancer-gene-v1` · shipped（可检索索引）
  - 例：结合可及性、三维接触和序列特征，给「这个增强子管哪个基因」打分。
- **交互式成像注释** / bioskills-interactive-annotation（`bioskills-interactive-annotation`）
  - 基因组学 · 绑定 SKU `sc-annotation-v1` · shipped（可检索索引）
  - 例：在 napari 里对着 IMC 标记叠加手工注释，再 KNN 传播并验证。
- **谱系示踪** / bioskills-lineage-tracing（`bioskills-lineage-tracing`）
  - 基因组学 · 绑定 SKU `trajectory-v1` · shipped（可检索索引）
  - 例：用 CRISPR/慢病毒/线粒体条形码重建细胞家谱，看克隆动态和命运。
- **标记基因与手工注释** / bioskills-markers-annotation（`bioskills-markers-annotation`）
  - 基因组学 · 绑定 SKU `sc-annotation-v1` · shipped（可检索索引）
  - 例：找各簇差异标记、打基因集/细胞周期分，再手工给细胞类型命名。
- **Motif 可及性偏差** / bioskills-motif-deviation（`bioskills-motif-deviation`）
  - 基因组学 · 绑定 SKU `chromatin-state-v1` · shipped（可检索索引）
  - 例：用 chromVAR 算每个细胞/样本的转录因子 motif 可及性 z 分数。
- **多模态整合** / bioskills-multimodal-integration（`bioskills-multimodal-integration`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：CITE-seq 或 10X Multiome 用 WNN 或 MOFA 把 RNA 和蛋白/ATAC 合在一起。
- **10X Multiome 全流程** / bioskills-multiome-pipeline（`bioskills-multiome-pipeline`）
  - 基因组学 · 绑定 SKU `scatac-multiome-v1` · shipped（可检索索引）
  - 例：Seurat+Signac 加载配对 RNA/ATAC，做分模态质控、WNN、分群和标记。
- **表达归一化** / bioskills-normalization（`bioskills-normalization`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：过滤基因、估大小因子（RLE/TMM）、算 TPM、方差稳定，并处理单细胞归一化。
- **峰注释** / bioskills-peak-annotation（`bioskills-peak-annotation`）
  - 基因组学 · 绑定 SKU `chromatin-state-v1` · shipped（可检索索引）
  - 例：给 ChIP/ATAC 峰标注基因特征、ENCODE cCRE 类别和基因集富集。
- **IMC 细胞表型** / bioskills-phenotyping（`bioskills-phenotyping`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：按蛋白标记用 Leiden、手工门控或 SOM 给分割后的 IMC 细胞分型。
- **scRNA 预处理** / bioskills-preprocessing（`bioskills-preprocessing`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：质控指标、过滤、归一化、高变基因和缩放，覆盖 Scanpy 与 Seurat。
- **scATAC 分析** / bioskills-scatac-analysis（`bioskills-scatac-analysis`）
  - 基因组学 · 绑定 SKU `scatac-multiome-v1` · shipped（可检索索引）
  - 例：质控、LSI 降维、分群、峰调用和 motif 活性打分。
- **scRNA-seq 全流程** / bioskills-scrnaseq-pipeline（`bioskills-scrnaseq-pipeline`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：从 10X Cell Ranger counts 走到注释细胞类型，Seurat 与 scanpy 两条路径。
- **单细胞 ATAC / Multiome 处理** / bioskills-single-cell-atac（`bioskills-single-cell-atac`）
  - 基因组学 · 绑定 SKU `scatac-multiome-v1` · shipped（可检索索引）
  - 例：从 cellranger 输出做到分群注释和按簇峰，可选 Signac / ArchR / SnapATAC。
- **单细胞双细胞去除** / bioskills-single-cell-doublet-detection（`bioskills-single-cell-doublet-detection`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：Scrublet / DoubletFinder / scDblFinder 去双细胞。
- **单细胞可变剪接** / bioskills-single-cell-splicing（`bioskills-single-cell-splicing`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：接头定量、每细胞 PSI 和模态分类等可变剪接分析。
- **稀疏矩阵处理** / bioskills-sparse-handling（`bioskills-sparse-handling`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：用 scipy.sparse 和 AnnData 省内存地存、改、归一化大量为零的表达矩阵。
- **空间细胞互作（成像）** / bioskills-spatial-analysis（`bioskills-spatial-analysis`）
  - 基因组学 · 绑定 SKU `spatial-tx-v1` · shipped（可检索索引）
  - 例：IMC 数据用 squidpy 建邻域图，检验空间互作。
- **空间反卷积** / bioskills-spatial-deconvolution（`bioskills-spatial-deconvolution`）
  - 基因组学 · 绑定 SKU `spatial-tx-v1` · shipped（可检索索引）
  - 例：用注释好的 scRNA 参考估计每个空间点的细胞类型组成（cell2location 等）。
- **空间结构域** / bioskills-spatial-domains（`bioskills-spatial-domains`）
  - 基因组学 · 绑定 SKU `spatial-tx-v1` · shipped（可检索索引）
  - 例：结合表达和空间邻近划分组织区域，再细化、注释。
- **空间可视化** / bioskills-spatial-visualization（`bioskills-spatial-visualization`）
  - 基因组学 · 绑定 SKU `spatial-tx-v1` · shipped（可检索索引）
  - 例：在组织坐标上叠加基因表达、分群、质控和空间统计。
- **SRA/ENA 下载 FASTQ** / bioskills-sra-data（`bioskills-sra-data`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：按登录号下载并校验 FASTQ，处理单细胞技术读段和云端通道。
- **无抗体 RBP-RNA 分析** / bioskills-stamp-antibody-free（`bioskills-stamp-antibody-free`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：用 STAMP/TRIBE/DART-seq 一类去氨酶融合，不靠紫外交联或免疫沉淀来找 RBP 靶标。
- **轨迹推断** / bioskills-trajectory-inference（`bioskills-trajectory-inference`）
  - 基因组学 · 绑定 SKU `trajectory-v1` · shipped（可检索索引）
  - 例：用 Monocle3 / Slingshot / scVelo / PAGA / velocyto 给细胞排拟时序。
- **轨迹曲线建模** / bioskills-trajectory-modeling（`bioskills-trajectory-modeling`）
  - 基因组学 · 绑定 SKU `trajectory-v1` · shipped（可检索索引）
  - 例：用 GAM（mgcv/tradeSeq）拟合表达随时间的平滑曲线并检验条件差异。
- **UMI 去重定量** / bioskills-umi-processing（`bioskills-umi-processing`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：从 FASTQ 抽 UMI、比对、合并 PCR 重复，按基因/细胞计分子数。
- **nf-core/scrnaseq 封装** / clawbio-nfcore-scrnaseq-wrapper（`clawbio-nfcore-scrnaseq-wrapper`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：从原始 FASTQ 用 nf-core/scrnaseq 预处理到 .h5ad，带严格预检。
- **本地 scVI/scANVI 嵌入** / clawbio-scrna-embedding（`clawbio-scrna-embedding`）
  - 基因组学 · 绑定 SKU `sc-batch-v1` · shipped（可检索索引）
  - 例：从 counts 的 .h5ad 或 10x Matrix Market 做批次感知的潜空间嵌入。
- **本地 Scanpy 编排** / clawbio-scrna-orchestrator（`clawbio-scrna-orchestrator`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：本地跑质控、可选去双细胞、分群和标记发现。
- **scRNA-seq 学科约定** / discipline-scrnaseq（`discipline-scrnaseq`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：定义单细胞 RNA-seq 输入要求和通用分析惯例。
- **Bulk ATAC-seq** / epigenomics-atac-seq（`epigenomics-atac-seq`）
  - 基因组学 · 绑定 SKU `atac-bulk-v1` · shipped（可检索索引）
  - 例：质控门控、MACS3 峰调用、共识峰矩阵、差异可及性和 motif。
- **执行 Palantir** / exec-palantir（`exec-palantir`）
  - 基因组学 · 绑定 SKU `trajectory-v1` · shipped（可检索索引）
  - 例：跑 Palantir 状态轨迹分析（执行步技能）。
- **执行 Scanpy** / exec-scanpy（`exec-scanpy`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：跑 Scanpy 质控、预处理、分群和注释步骤（执行步技能）。
- **GraphST 空间聚类** / graphst-spatial-clustering（`graphst-spatial-clustering`）
  - 基因组学 · 绑定 SKU `spatial-tx-v1` · shipped（可检索索引）
  - 例：用 GraphST 图自监督对比学习，把空间转录组聚成空间结构域。
- **GreS 空间结构域** / gres-spatial-domain-identification（`gres-spatial-domain-identification`）
  - 基因组学 · 绑定 SKU `spatial-tx-v1` · shipped（可检索索引）
  - 例：用 GreS 把基因功能先验注入空间表示，识别空间结构域。
- **AnnData 数据结构** / kdense-anndata（`kdense-anndata`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：处理 .h5ad 以及和 scverse 生态对接的注释矩阵。
- **基因组区间机器学习** / kdense-geniml（`kdense-geniml`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：用 BED 区间做区域嵌入等机器学习任务。
- **Hugging Science 科研 ML** / kdense-hugging-science（`kdense-hugging-science`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：在生物等科学域做 AI/ML 时使用该技能（官方描述为科学域 AI/ML）。
- **Scanpy 标准流程** / kdense-scanpy（`kdense-scanpy`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：质控、归一化、PCA/UMAP、分群和差异表达。
- **scVelo RNA velocity** / kdense-scvelo（`kdense-scvelo`）
  - 基因组学 · 绑定 SKU `trajectory-v1` · shipped（可检索索引）
  - 例：从未剪接/已剪接 mRNA 估计细胞状态转换方向。
- **scvi-tools 生成模型** / kdense-scvi-tools（`kdense-scvi-tools`）
  - 基因组学 · 绑定 SKU `sc-batch-v1` · shipped（可检索索引）
  - 例：概率批次校正（scVI）、迁移学习和带不确定性的差异表达。
- **Bulk 组学聚类** / omicsclaw-bulk-omics-clustering（`omicsclaw-bulk-omics-clustering`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：对 bulk 转录组/蛋白组/代谢组的样本或特征做聚类。
- **纵向疾病进展轨迹** / omicsclaw-disease-progression-longitudinal（`omicsclaw-disease-progression-longitudinal`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：用患者多次组学数据重建疾病进展轨迹。
- **scRNA 轨迹推断** / omicsclaw-scrna-trajectory-inference（`omicsclaw-scrna-trajectory-inference`）
  - 基因组学 · 绑定 SKU `trajectory-v1` · shipped（可检索索引）
  - 例：推断分化轨迹、拟时序、RNA velocity 和命运概率。
- **Scanpy 核心 scRNA 分析** / omicsclaw-scrnaseq-scanpy-core-analysis（`omicsclaw-scrnaseq-scanpy-core-analysis`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：从原始数据用 Scanpy 做到细胞类型注释、分群和可视化。
- **Seurat 核心 scRNA 分析** / omicsclaw-scrnaseq-seurat-core-analysis（`omicsclaw-scrnaseq-seurat-core-analysis`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：从原始数据用 Seurat 做到细胞类型注释、分群和可视化。
- **单细胞多组学（专有槽）** / openclaw-bioinformatics-singlecell（`openclaw-bioinformatics-singlecell`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：SKILL.md 描述覆盖 scRNA / CITE / scATAC / TARGET-seq；智生仅作 alias→SKU，不执行专有正文。
- **Bulk 反卷积成单细胞（专有槽）** / openclaw-bulk-to-single-deconvolution（`openclaw-bulk-to-single-deconvolution`）
  - 基因组学 · 绑定 SKU `bulk-bridge-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为 Bulk2Single 估细胞比例并生成合成单细胞；映射 `bulk-bridge-v1`。
- **Bulk 轨迹插值（专有槽）** / openclaw-bulk-trajblend-interpolation（`openclaw-bulk-trajblend-interpolation`）
  - 基因组学 · 绑定 SKU `bulk-bridge-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为 BulkTrajBlend 用 bulk 生成中间细胞以延长发育轨迹；映射 `bulk-bridge-v1`。
- **scRNA 探索器（专有槽）** / openclaw-compbioagent-explorer（`openclaw-compbioagent-explorer`）
  - 基因组学 · 绑定 SKU `biogenius-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：SKILL.md 标题/描述为 scRNA-seq Explorer；覆盖状态为 stub，映射 `biogenius-v1`。
- **FASTQ 分析（专有槽）** / openclaw-fastq-analysis（`openclaw-fastq-analysis`）
  - 基因组学 · 绑定 SKU `bulk-rnaseq-fastq-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为下载 SRA、FASTQ 质控、STAR 比对和定量；映射 `bulk-rnaseq-fastq-v1`。
- **NGS 分析（专有槽）** / openclaw-ngs-analysis（`openclaw-ngs-analysis`）
  - 基因组学 · 绑定 SKU `ngs-analysis-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为 bulk/scRNA 预处理、变异检测和质控的 NGS 管线；映射 `ngs-analysis-v1`。
- **RNA velocity 智能体（专有槽）** / openclaw-rna-velocity-agent（`openclaw-rna-velocity-agent`）
  - 基因组学 · 绑定 SKU `trajectory-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为预测细胞状态转换和分化轨迹；映射 `trajectory-v1`。
- **单细胞基础模型智能体（专有槽）** / openclaw-scfoundation-model-agent（`openclaw-scfoundation-model-agent`）
  - 基因组学 · 绑定 SKU `sc-foundation-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为 scGPT/scBERT/Geneformer/scFoundation 等；映射 `sc-foundation-v1`。
- **scRNA MAD 质控（专有槽）** / openclaw-scrna-qc（`openclaw-scrna-qc`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为 MAD 质控过滤低质量细胞并写出过滤后 AnnData；映射 `scrna-seq-v1`。
- **多种注释工作流（专有槽）** / openclaw-single-annotation（`openclaw-single-annotation`）
  - 基因组学 · 绑定 SKU `sc-annotation-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述涵盖 SCSA、MetaTiME、CellVote 等注释；映射 `sc-annotation-v1`。
- **scRNA 质控（专有槽）** / openclaw-single-cell-rna-qc（`openclaw-single-cell-rna-qc`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为对 .h5ad/.h5 按 scverse 与 MAD 过滤做质控；映射 `scrna-seq-v1`。
- **单细胞聚类工作流（专有槽）** / openclaw-single-clustering（`openclaw-single-clustering`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为预处理、质控、多种聚类和 cNMF 等；映射 `scrna-seq-v1`。
- **下游分析清单（专有槽）** / openclaw-single-downstream-analysis（`openclaw-single-downstream-analysis`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为 AUCell、metacell DEG 等下游教程清单；覆盖为 stub。
- **多组学教程速查（专有槽）** / openclaw-single-multiomics（`openclaw-single-multiomics`）
  - 基因组学 · 绑定 SKU `scatac-multiome-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述涵盖 MOFA、GLUE、SIMBA、TOSICA、StaVIA；映射 `scatac-multiome-v1`。
- **单细胞预处理教程（专有槽）** / openclaw-single-preprocessing（`openclaw-single-preprocessing`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为质控 PBMC3k、归一化、HVG 和 PCA；映射 `scrna-seq-v1`。
- **单细胞到空间映射（专有槽）** / openclaw-single-to-spatial-mapping（`openclaw-single-to-spatial-mapping`）
  - 基因组学 · 绑定 SKU `spatial-deconv-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为把 scRNA 图谱贴到空间切片；映射 `spatial-deconv-v1`。
- **空间数据读取（专有槽）** / openclaw-spatial-data-io（`openclaw-spatial-data-io`）
  - 基因组学 · 绑定 SKU `spatial-tx-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为加载 Visium/Xenium/MERFISH 等；映射 `spatial-tx-v1`。
- **空间反卷积（专有槽）** / openclaw-spatial-deconvolution（`openclaw-spatial-deconvolution`）
  - 基因组学 · 绑定 SKU `spatial-deconv-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为 cell2location/RCTD/SPOTlight/Tangram 估组成；映射 `spatial-deconv-v1`。
- **空间结构域（专有槽）** / openclaw-spatial-domains（`openclaw-spatial-domains`）
  - 基因组学 · 绑定 SKU `spatial-domains-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为按表达和空间上下文分解剖区域；映射 `spatial-domains-v1`。
- **高分辨率空间平台（专有槽）** / openclaw-spatial-multiomics（`openclaw-spatial-multiomics`）
  - 基因组学 · 绑定 SKU `spatial-tx-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为 Slide-seq / Stereo-seq / Visium HD 等；映射 `spatial-tx-v1`。
- **空间邻域图（专有槽）** / openclaw-spatial-neighbors（`openclaw-spatial-neighbors`）
  - 基因组学 · 绑定 SKU `spatial-neighbors-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为 kNN / Delaunay / 半径邻域；映射 `spatial-neighbors-v1`。
- **空间预处理（专有槽）** / openclaw-spatial-preprocessing（`openclaw-spatial-preprocessing`）
  - 基因组学 · 绑定 SKU `spatial-tx-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为空间数据的质控、过滤、归一化和高变基因；映射 `spatial-tx-v1`。
- **空间统计（专有槽）** / openclaw-spatial-statistics（`openclaw-spatial-statistics`）
  - 基因组学 · 绑定 SKU `spatial-stats-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为 Moran / Geary / 共现 / 邻域富集；映射 `spatial-stats-v1`。
- **空间可视化（专有槽）** / openclaw-spatial-visualization（`openclaw-spatial-visualization`）
  - 基因组学 · 绑定 SKU `plot-pro-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为在组织图上叠表达和分群；映射 `plot-pro-v1`。
- **空间假说智能体（专有槽）** / openclaw-spatialagent（`openclaw-spatialagent`）
  - 基因组学 · 绑定 SKU `spatial-agent-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为解读空间转录组并提出机制假说；映射 `spatial-agent-v1`。
- **空间分析工作流智能体（专有槽）** / openclaw-stagent（`openclaw-stagent`）
  - 基因组学 · 绑定 SKU `st-agent-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：SKILL.md 写 Spatial analyst；产品映射 `st-agent-v1` 作为 ST 工作流入口。
- **ToolUniverse 单细胞总线（专有槽）** / openclaw-tooluniverse-single-cell（`openclaw-tooluniverse-single-cell`）
  - 基因组学 · 绑定 SKU `tooluniverse-bus-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为 scanpy/anndata 质控分群差异；产品映射为工具总线 SKU，不是 Scanpy 替代品。
- **ToolUniverse 空间总线（专有槽）** / openclaw-tooluniverse-spatial-transcriptomics（`openclaw-tooluniverse-spatial-transcriptomics`）
  - 基因组学 · 绑定 SKU `tooluniverse-bus-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为 Visium/MERFISH 等空间聚类与结构域；映射 `tooluniverse-bus-v1`。
- **通用单细胞注释器（专有槽）** / openclaw-universal-single-cell-annotator（`openclaw-universal-single-cell-annotator`）
  - 基因组学 · 绑定 SKU `sc-foundation-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：SKILL.md 仅写 Annotate scRNA-seq；映射 `sc-foundation-v1`，不扩写未记载步骤。
- **Pantheon Live View** / pantheon-live-view（`pantheon-live-view`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：SKILL.md 仅有标题 Pantheon Live View，description 为空占位 `|`，本文不补写能力。
- **Pantheon Omics** / pantheon-omics（`pantheon-omics`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：SKILL.md 仅有标题 Pantheon Omics，description 为空占位 `|`，本文不补写能力。
- **Pantheon OpenST** / pantheon-openst（`pantheon-openst`）
  - 基因组学 · 绑定 SKU `spatial-tx-v1` · shipped（可检索索引）
  - 例：SKILL.md 仅有标题与 source `pantheon/openst`，description 为空占位，本文不补写能力。
- **Pantheon 单细胞最佳实践** / pantheon-sc-best-practices（`pantheon-sc-best-practices`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：SKILL.md 仅有标题，description 为空占位 `|`，本文不补写能力。
- **Pantheon SCFM** / pantheon-scfm（`pantheon-scfm`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：SKILL.md 仅有标题 Pantheon SCFM，description 为空占位 `|`，本文不补写能力。
- **Pantheon Spatial** / pantheon-spatial（`pantheon-spatial`）
  - 基因组学 · 绑定 SKU `spatial-tx-v1` · shipped（可检索索引）
  - 例：SKILL.md 仅有标题 Pantheon Spatial 与 spatial 标签，description 为空占位，本文不补写能力。
- **KEGG 通路查询** / pathway-query-kegg（`pathway-query-kegg`）
  - 基因组学 · 绑定 SKU `enrichment-v1` · shipped（可检索索引）
  - 例：查代谢/信号通路、通路基因列表和基因-通路映射。
- **RefHiC 环与 TAD** / refhic-hic-loop-tad-annotation（`refhic-hic-loop-tad-annotation`）
  - 基因组学 · 绑定 SKU `sc-annotation-v1` · shipped（可检索索引）
  - 例：安装并运行 RefHiC，做参考面板引导的 loop 和 TAD 边界注释。
- **AnnData 数据结构** / sciagent-anndata-data-structure（`sciagent-anndata-data-structure`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：理解 X、obs/var、layers、嵌入和图，做 .h5ad/.zarr 读写与拼接。
- **CellTypist 注释** / sciagent-celltypist-cell-annotation（`sciagent-celltypist-cell-annotation`）
  - 基因组学 · 绑定 SKU `sc-annotation-v1` · shipped（可检索索引）
  - 例：用 45+ 预训练逻辑回归模型给归一化 AnnData 贴细胞类型。
- **Harmony 批次校正** / sciagent-harmony-batch-correction（`sciagent-harmony-batch-correction`）
  - 基因组学 · 绑定 SKU `sc-batch-v1` · shipped（可检索索引）
  - 例：PCA 之后、UMAP 之前校正批次，尽量保留生物学差异。
- **muon 多模态单细胞** / sciagent-muon-multiomics-singlecell（`sciagent-muon-multiomics-singlecell`）
  - 基因组学 · 绑定 SKU `scatac-multiome-v1` · shipped（可检索索引）
  - 例：用 MuData 同时放 RNA+ATAC 或 CITE-seq，做 WNN 联合嵌入。
- **popV 共识注释** / sciagent-popv-cell-annotation（`sciagent-popv-cell-annotation`）
  - 基因组学 · 绑定 SKU `sc-annotation-v1` · shipped（可检索索引）
  - 例：在有标签参考上跑 10 多种算法，多数投票把类型转到新数据。
- **Scanpy 端到端 scRNA** / sciagent-scanpy-scrna-seq（`sciagent-scanpy-scrna-seq`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：质控、归一化、降维、Leiden、标记基因、注释和导出，可选批次校正。
- **scvi-tools 模型** / sciagent-scvi-tools-single-cell（`sciagent-scvi-tools-single-cell`）
  - 基因组学 · 绑定 SKU `sc-batch-v1` · shipped（可检索索引）
  - 例：scVI 批次校正、scANVI 半监督注释、totalVI、scARCHES 迁移学习。
- **单细胞注释最佳实践** / sciagent-single-cell-annotation（`sciagent-single-cell-annotation`）
  - 基因组学 · 绑定 SKU `sc-annotation-v1` · shipped（可检索索引）
  - 例：在标记基因、参考迁移和自动分类之间做选择的实践说明。
- **注释决策框架** / sciagent-single-cell-annotation-guide（`sciagent-single-cell-annotation-guide`）
  - 基因组学 · 绑定 SKU `sc-annotation-v1` · shipped（可检索索引）
  - 例：三层策略——手工标记、CellTypist、popV 参考共识。
- **单细胞注释（标记+参考）** / single-cell-cell-annotation（`single-cell-cell-annotation`）
  - 基因组学 · 绑定 SKU `sc-annotation-v1` · shipped（可检索索引）
  - 例：CellTypist 参考迁移加标记复查，导出原始标签和精炼标签。
- **校验 scRNA 质控** / verify-scrna-qc（`verify-scrna-qc`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：检查质控产物和 AnnData 完整性（校验步技能）。
- **校验轨迹输出** / verify-trajectory（`verify-trajectory`）
  - 基因组学 · 绑定 SKU `trajectory-v1` · shipped（可检索索引）
  - 例：检查 Palantir 轨迹结果（校验步技能）。
- **单细胞图谱全流程** / zamushwani-single-cell-atlas（`zamushwani-single-cell-atlas`）
  - 基因组学 · 绑定 SKU `scrna-seq-v1` · shipped（可检索索引）
  - 例：从原始 counts 做到质控、整合、分群、注释、拟时序和细胞通讯等生物学解读。

#### 免疫学（immunology）· 3 条

- **scirpy 免疫受体** / bioskills-scirpy-analysis（`bioskills-scirpy-analysis`）
  - 免疫学 · 绑定 SKU `tcr-bcr-v1` · shipped（可检索索引）
  - 例：把单细胞 TCR/BCR 和基因表达放在一起看克隆型与细胞状态。
- **TCR/BCR 组库流程** / bioskills-tcr-pipeline（`bioskills-tcr-pipeline`）
  - 免疫学 · 绑定 SKU `tcr-bcr-v1` · shipped（可检索索引）
  - 例：从 FASTQ 走到克隆型多样性指标。
- **免疫组库分析（专有槽）** / openclaw-tooluniverse-immune-repertoire-analysis（`openclaw-tooluniverse-immune-repertoire-analysis`）
  - 免疫学 · 绑定 SKU `tcr-bcr-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为 TCR/BCR 克隆性、多样性、V(D)J 和 CDR3；映射 `tcr-bcr-v1`。

#### 微生物学（microbiology）· 3 条

- **宏基因组流程** / genomics-metagenomics（`genomics-metagenomics`）
  - 微生物学 · 绑定 SKU `metagenome-v1` · shipped（可检索索引）
  - 例：宿主去除后的质控、物种组成、功能谱、耐药随访和可重复队列分析。
- **宏基因组远程 BLAST** / metagenomics-blast-searches（`metagenomics-blast-searches`）
  - 微生物学 · 绑定 SKU `metagenome-v1` · shipped（可检索索引）
  - 例：经 Bio.Blast.NCBIWWW 选程序和库，对序列做远程 BLAST。
- **宏基因组计划生成** / plan-metagenomics（`plan-metagenomics`）
  - 微生物学 · 绑定 SKU `metagenome-v1` · shipped（可检索索引）
  - 例：用 R phyloseq 路线生成详细宏基因组分析的 PLAN.yaml。

#### 系统生物学（systems_biology）· 6 条

- **基因调控网络流程** / bioskills-grn-pipeline（`bioskills-grn-pipeline`）
  - 系统生物学 · 绑定 SKU `multiomics-grn-v1` · shipped（可检索索引）
  - 例：RNA-only 用 pySCENIC，Multiome 用 SCENIC+，再用 CellOracle 模拟转录因子扰动。
- **多组学增强子调控网络** / bioskills-multiomics-grn（`bioskills-multiomics-grn`）
  - 系统生物学 · 绑定 SKU `multiomics-grn-v1` · shipped（可检索索引）
  - 例：配对 scRNA+scATAC 用 SCENIC+ 建增强子驱动的 eRegulon（R 侧可选 FigR）。
- **pySCENIC 调控元** / bioskills-scenic-regulons（`bioskills-scenic-regulons`）
  - 系统生物学 · 绑定 SKU `multiomics-grn-v1` · shipped（可检索索引）
  - 例：GRNBoost2 → cisTarget → AUCell 三步推断转录因子调控元。
- **Arboreto 调控网络** / kdense-arboreto（`kdense-arboreto`）
  - 系统生物学 · 绑定 SKU `multiomics-grn-v1` · shipped（可检索索引）
  - 例：用 GRNBoost2 / GENIE3 从表达推断基因调控网络。
- **Arboreto 调控推断** / sciagent-arboreto-grn-inference（`sciagent-arboreto-grn-inference`）
  - 系统生物学 · 绑定 SKU `multiomics-grn-v1` · shipped（可检索索引）
  - 例：过滤转录因子后用 GRNBoost2/GENIE3 推断 TF-靶标重要性网络。
- **MOFA+ 多组学因子** / sciagent-mofaplus-multi-omics（`sciagent-mofaplus-multi-omics`）
  - 系统生物学 · 绑定 SKU `multiomics-grn-v1` · shipped（可检索索引）
  - 例：把 scRNA、ATAC、蛋白、甲基化等层分解成共同潜因子。

#### 辅助工具（support_tools）· 20 条

- **生物医学技能索引枢纽** / bioinformatics-general-bio-agent-skills-hub（`bioinformatics-general-bio-agent-skills-hub`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · shipped（可检索索引）
  - 例：在汇总自 20 个仓库、1676 条去重技能的索引里搜索并取出最匹配的 SKILL.md（这是路由/索引技能）。
- **BioMaster 总技能** / biomaster（`biomaster`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · shipped（可检索索引）
  - 例：把 BioMaster 作为一套技能驱动的生信助手加载起来。
- **bioSkills 安装器** / bioskills-bioskills-installer（`bioskills-bioskills-installer`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · shipped（可检索索引）
  - 例：把官方描述中的全套 bioSkills 合集装进 BioMaster 项目的技能库（元技能，不是一次分析）。
- **单细胞数据读写** / bioskills-data-io（`bioskills-data-io`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · shipped（可检索索引）
  - 例：读写、合并、转换 AnnData/Seurat 对象，供下游分析。
- **Matplotlib 发表作图基础** / bioskills-matplotlib-fundamentals（`bioskills-matplotlib-fundamentals`）
  - 辅助工具 · 绑定 SKU `plot-pro-v1` · shipped（可检索索引）
  - 例：用面向对象 Figure/Axes、色盲安全配色和描点栅格化做可投稿的图。
- **差异分析可视化** / clawbio-diff-visualizer（`clawbio-diff-visualizer`）
  - 辅助工具 · 绑定 SKU `plot-pro-v1` · shipped（可检索索引）
  - 例：给 bulk 差异或单细胞标记/对比结果做更丰富的图和报告。
- **调试 conda 环境** / debug-conda（`debug-conda`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · shipped（可检索索引）
  - 例：诊断并修复 conda 环境报错。
- **调试缺失文件** / debug-missing-files（`debug-missing-files`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · shipped（可检索索引）
  - 例：诊断输入或参考文件为什么找不到。
- **调试 Python 包缺失** / debug-python-package（`debug-python-package`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · shipped（可检索索引）
  - 例：找出并补上缺失的 Python 包。
- **调试参考基因组不匹配** / debug-reference-genome（`debug-reference-genome`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · shipped（可检索索引）
  - 例：诊断参考基因组或注释对不上的问题。
- **调试命令行工具缺失** / debug-tool-not-found（`debug-tool-not-found`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · shipped（可检索索引）
  - 例：诊断 PATH 里找不到的 CLI 工具。
- **scRNA Python 环境** / env-python-scrnaseq（`env-python-scrnaseq`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · shipped（可检索索引）
  - 例：准备给 scRNA-seq 工具用的 Python conda 环境。
- **R/Bioconductor 环境** / env-r-bioc（`env-r-bioc`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · shipped（可检索索引）
  - 例：准备肿瘤辅助作图用的 R/Bioconductor 环境。
- **LaminDB 数据框架** / kdense-lamindb（`kdense-lamindb`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · shipped（可检索索引）
  - 例：让生物学数据可查询、可追溯、可复现。
- **Biomni 智能体框架（专有槽）** / openclaw-biomni（`openclaw-biomni`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：SKILL.md 描述为跨基因组/药物/分子/临床的自主研究智能体；产品映射到 `biogenius-v1`，不执行专有正文。
- **生物医学可视化（专有槽）** / openclaw-data-visualization-biomedical（`openclaw-data-visualization-biomedical`）
  - 辅助工具 · 绑定 SKU `plot-pro-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为火山图、热图、UMAP 等发表级图；映射 `plot-pro-v1`。
- **Lobster 生信（专有槽）** / openclaw-lobster-bioinformatics（`openclaw-lobster-bioinformatics`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · proprietary / shipped=false（仅 alias→SKU，不执行）
  - 例：描述为用 Lobster AI 做单细胞/bulk/文献等；覆盖为 deferred。
- **请求路由注册表** / registry（`registry`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · shipped（可检索索引）
  - 例：把用户请求路由到领域、学科和候选的肿瘤 scRNA 管线。
- **LaminDB 数据管理** / sciagent-lamindb-data-management（`sciagent-lamindb-data-management`）
  - 辅助工具 · 绑定 SKU `biogenius-v1` · shipped（可检索索引）
  - 例：给 AnnData 等产物做版本、血缘、本体校验和查询。
- **论文图版设计** / visualization-bio-figure-design（`visualization-bio-figure-design`）
  - 辅助工具 · 绑定 SKU `plot-pro-v1` · shipped（可检索索引）
  - 例：按框架总览图、任务图、附图和图注计划，一块块设计计算生物学论文图。

#### 数据库（database）· 8 条

- **Open Targets 临床查询** / clinical-query-opentarget（`clinical-query-opentarget`）
  - 数据库 · 绑定 SKU `database-query-v1` · shipped（可检索索引）
  - 例：用 GraphQL 查药物-靶点-疾病关联和临床药物元数据。
- **UniProt 本地查询** / database-query-uniprot（`database-query-uniprot`）
  - 数据库 · 绑定 SKU `database-query-v1` · shipped（可检索索引）
  - 例：拉蛋白序列、结构域注释、检索条目和 PDB 交叉引用。
- **CELLxGENE Census 查询** / kdense-cellxgene-census（`kdense-cellxgene-census`）
  - 数据库 · 绑定 SKU `database-query-v1` · shipped（可检索索引）
  - 例：程序化查询大规模细胞普查，按组织、疾病或细胞类型取表达。
- **多组学公共库访问** / multi-omics-database-access（`multi-omics-database-access`）
  - 数据库 · 绑定 SKU `database-query-v1` · shipped（可检索索引）
  - 例：从公共仓库取组学数据集、序列、注释和文献相关资源。
- **ENCODE 门户** / sciagent-encode-database（`sciagent-encode-database`）
  - 数据库 · 绑定 SKU `database-query-v1` · shipped（可检索索引）
  - 例：按实验类型/样品/靶点搜 TF ChIP、ATAC、组蛋白和 RNA-seq 并下载 BED。
- **GEO 数据库** / sciagent-geo-database（`sciagent-geo-database`）
  - 数据库 · 绑定 SKU `database-query-v1` · shipped（可检索索引）
  - 例：按关键词/物种/平台搜 GSE，下载系列矩阵和样品元数据。
- **gget 多库接口** / sciagent-gget-genomic-databases（`sciagent-gget-genomic-databases`）
  - 数据库 · 绑定 SKU `database-query-v1` · shipped（可检索索引）
  - 例：一个接口查 Ensembl、BLAST、AlphaFold、Enrichr、OpenTargets、CELLxGENE 等。
- **ReMap 2022 查询** / sciagent-remap-database（`sciagent-remap-database`）
  - 数据库 · 绑定 SKU `database-query-v1` · shipped（可检索索引）
  - 例：按基因组区间或基因取转录因子 ChIP 峰。

## 四、三平台关系（代码边界）

- 智生目录用 Biomni 的 **22 个学科桶**做唯一分组，把缺失的分析补成 `UPSTREAM_PROJECTS` SKU。
- `BIOMNI_TOOLS` 把 224 个工具 id 映射到某个产品 SKU；**映射 ≠ 该 SKU 已调用该 Python 函数**。
- `BIOMASTER_SKILLS` 把 185 条技能映射到产品 SKU，供检索和计划起草；**检索命中 ≠ 已安装对应 conda 环境**。
- 产品运行时走 Next 工作台 + `integrations/biogenius/gateway.py` + `vendor/biogenius` 多智能体。`upstream/` 是只读快照（bioskills 索引是唯一读取例外）。
- 公开 BioMaster 仓库：<https://github.com/ai4nucleome/BioMaster>（以本仓库 vendored 快照为准）。

## 五、资料来源

| 内容 | 路径 |
| --- | --- |
| BioGenius SKU / 成熟度 | `src/lib/pipelines/catalog.ts` |
| 上游补齐 SKU | `src/lib/pipelines/upstream-projects.ts` |
| 独立链 SKU | `src/lib/pipelines/independent-projects.ts` |
| 对话意图 | `src/lib/pipelines/intents.ts` |
| formalUse | `src/lib/pipelines/formal-use.ts` |
| 工具/技能登记 | `src/lib/pipelines/upstream-map.ts` |
| Biomni 工具描述 | `upstream/biomni/biomni/tool/tool_description/*.py` |
| Biomni 领域顺序 | `upstream/biomni/biomni/utils.py` `read_module2api()` |
| BioMaster 技能 | `upstream/biomaster/.opencode/bioskills/*/SKILL.md` |
| BioMaster 路由 | `upstream/biomaster/.opencode/runtime/biomaster/knowledge/seed_routes.py` |
| 深潜（PR 分支） | `docs/BIOGENIUS-DEEP-DIVE.md`（PR #50） |


---

*生成说明：条目名称与举例均回溯到上述文件的 `name`/`description`/frontmatter；若上游未写描述（如 Pantheon 6 条），举例明确写「未提供实质 description」。*
