/**
 * BioAgent 工具链整合层（GPU/权重、外部服务与数据湖、具名外部程序）。
 *
 * 上游 Biomni 的 224 个函数只覆盖了一部分真实算力：大量能力其实来自
 * **模型权重**（UCE / State / Transcriptformer / ESM / scGPT / ChatNT / TxGNN /
 * nnU-Net / DiffDock / Vina）、**外部服务与数据湖**（IMA 图谱、Synapse、Addgene、
 * ARCHS4、Ensembl BioMart、DDInter、CellTypist 权重）和**具名外部程序**
 * （MACS2 / HOMER / Cell Ranger / Bismark / Juicer / CNVkit / ASCAT / LUMPY /
 * SnpEff）。这些名字此前只出现在能力边界文档的示例数组里——也就是说，模型
 * 认识它们，但注册表里没有它们，`run_biomni_tool` 按名调用会直接落到
 * “未知工具”。本模块把每一个名字都变成注册表里的一条一等条目。
 *
 * 三条原则，与 `registry.ts` 一致：
 *
 *   1. **先登记，再谈可运行**。整合的完成标准是“按名可寻址”，而不是“本机跑通”。
 *      条目是 `routed`，执行永远交给 A1 沙箱，聊天回合里不会伪造 GPU 输出。
 *   2. **不重复发明**。条目若已有上游函数（如 UCE →
 *      `get_uce_embeddings_scRNA`），`upstreamTool` 显式记下该函数名，整合条目
 *      只是它的运行时资产声明（权重 / 程序 / 服务），不是第二份实现。
 *   3. **缺什么就说缺什么**。`requires` 写明具体权重包、可执行文件名、服务端点或
 *      凭据槽位；`needs` 写出 gpu / network / large-data，交给
 *      `tool-readiness` 与 `A1_CAPABILITY_BOUNDARY` 如实降级，不冒充可运行。
 *
 * 与 `BIOAGENT_TOOLS`（224 条上游函数，被 parity 测试锁定）分开：本模块的工具
 * 只并入 `ALL_BIOAGENT_TOOLS()`，因此“上游 224 函数 1:1”与“工具链已整合”两件事
 * 各自可验证，互不污染。
 */

import type { BioAgentParam, BioAgentToolMeta } from "./registry";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

/** 三类被整合的运行时资产。分组同时决定注册条目所属的 module。 */
export type ToolchainGroup = "gpu_weights" | "external_service" | "external_binary";

export const TOOLCHAIN_GROUP_MODULE: Record<ToolchainGroup, string> = {
  gpu_weights: "toolchain_gpu",
  external_service: "toolchain_service",
  external_binary: "toolchain_binary",
};

export const TOOLCHAIN_GROUP_LABEL: Record<ToolchainGroup, string> = {
  gpu_weights: "GPU / 权重",
  external_service: "外部服务 / 数据湖",
  external_binary: "具名外部程序",
};

/** 一条被整合的运行时资产。 */
export type ToolchainAsset = {
  /** 稳定 slug，注册名固定为 `chain_<id>`。 */
  id: string;
  /** 用户与文档里使用的名字，如 "Cell Ranger"。 */
  display: string;
  /**
   * 分组用的是**需求清单里的归类**（用于按用户视角汇报“这三组都整合了”），
   * 不是依赖归类。真实依赖看 `toolchainExecutor()`——例如 Vina 被列在 GPU 组里，
   * 但它实际是可执行文件，执行侧为 `hpc_binary`。
   */
  group: ToolchainGroup;
  /**
   * 已经实现该能力的上游 Biomni 函数名；`null` 表示上游没有，整合条目是唯一入口。
   * 保留原名是为了让“这个权重到底由谁调用”可审计。
   */
  upstreamTool: string | null;
  /** 运行时必须提供的东西：权重、可执行文件、服务端点、凭据槽位。 */
  requires: string[];
  /** 路由到的 SKU（`src/lib/pipelines/catalog.ts`）。 */
  pipelineId: string;
  summary: string;
  params: BioAgentParam[];
};

/** 谁真的执行这条资产。 */
export type ToolchainExecutor = "a1_gpu" | "hpc_binary" | "external_service";

export const TOOLCHAIN_EXECUTOR_LABEL: Record<ToolchainExecutor, string> = {
  a1_gpu: "A1 GPU 沙箱加载权重推理（所属 SKU 的 runner 只做 QC/降维，不含该模型）",
  hpc_binary: "A1/HPC 侧调用可执行文件（所属 SKU 的 runner 未包含该程序）",
  external_service: "A1 侧访问外部服务或只读数据湖（所属 SKU 的 runner 不含该服务）",
};

/**
 * 执行侧由分组推出，个别条目按真实形态覆盖：Vina 在用户的“GPU/权重”分组里，
 * 但它是可执行文件而不是权重推理，按实情归到 `hpc_binary`。
 */
const EXECUTOR_OVERRIDES: Partial<Record<string, ToolchainExecutor>> = { vina: "hpc_binary" };

const GROUP_EXECUTOR: Record<ToolchainGroup, ToolchainExecutor> = {
  gpu_weights: "a1_gpu",
  external_service: "external_service",
  external_binary: "hpc_binary",
};

/** 真正执行这条资产的执行侧（不等于它路由到的 SKU runner）。 */
export function toolchainExecutor(asset: Pick<ToolchainAsset, "id" | "group">): ToolchainExecutor {
  return EXECUTOR_OVERRIDES[asset.id] ?? GROUP_EXECUTOR[asset.group];
}

/* ------------------------------------------------------------------ *
 * 共用参数
 * ------------------------------------------------------------------ */

const P_INPUT: BioAgentParam = {
  name: "input_path",
  type: "string",
  required: true,
  description: "输入文件或数据湖内的相对路径（沙箱内解析，不接收本机绝对路径）",
};

const P_OUTPUT: BioAgentParam = {
  name: "output_dir",
  type: "string",
  description: "输出目录；省略时由运行时注入的 /work 子目录承担",
};

/* ------------------------------------------------------------------ *
 * 资产清单：26 条，覆盖用户点名的全部条目
 * ------------------------------------------------------------------ */

const GPU_TOOLS: ToolchainAsset[] = [
  {
    id: "uce",
    display: "UCE",
    group: "gpu_weights",
    upstreamTool: "get_uce_embeddings_scRNA",
    requires: ["权重 uce-4L-33M（Universal Cell Embeddings）", "torch + CUDA", "单细胞表达矩阵 .h5ad"],
    pipelineId: "scrna-seq-v1",
    summary: "用 UCE 通用细胞嵌入模型计算单细胞表达嵌入（零样本，无需微调）。",
    params: [P_INPUT, { name: "output_dir", type: "string", description: "嵌入输出目录" }],
  },
  {
    id: "state",
    display: "State",
    group: "gpu_weights",
    upstreamTool: "generate_embeddings_with_state",
    requires: ["权重 state-sd-4L（Arc Institute State）", "torch + CUDA", "单细胞表达矩阵 .h5ad"],
    pipelineId: "scrna-seq-v1",
    summary: "用 State 模型生成细胞状态嵌入（SE-600M 家族），用于扰动与状态迁移分析。",
    params: [P_INPUT, P_OUTPUT],
  },
  {
    id: "transcriptformer",
    display: "Transcriptformer",
    group: "gpu_weights",
    upstreamTool: "generate_transcriptformer_embeddings",
    requires: ["权重 transcriptformer-sapiens-4096", "torch + CUDA", "表达矩阵 .h5ad"],
    pipelineId: "scrna-seq-v1",
    summary: "用 Transcriptformer 生成跨物种转录组基础模型嵌入。",
    params: [P_INPUT, P_OUTPUT],
  },
  {
    id: "esm",
    display: "ESM",
    group: "gpu_weights",
    upstreamTool: "generate_gene_embeddings_with_ESM_models",
    requires: ["权重 esm2_t33_650M_UR50D", "torch + CUDA", "蛋白序列（FASTA）"],
    pipelineId: "structure-query-v1",
    summary: "用 ESM-2 蛋白语言模型生成序列级/残基级嵌入。",
    params: [{ name: "sequence", type: "string", required: true, description: "蛋白序列或 FASTA 路径" }, P_OUTPUT],
  },
  {
    id: "scgpt",
    display: "scGPT",
    group: "gpu_weights",
    upstreamTool: null,
    requires: ["权重 scgpt whole-human（blood/brain 子集可选）", "torch + CUDA", "表达矩阵 .h5ad + 基因词表"],
    pipelineId: "scrna-seq-v1",
    summary: "用 scGPT 生成单细胞嵌入，或做细胞类型注释 / 基因扰动预测。上游 Biomni 无对应函数，本条目是唯一入口。",
    params: [P_INPUT, { name: "task", type: "string", description: "embedding | annotation | perturbation，默认 embedding" }, P_OUTPUT],
  },
  {
    id: "chatnt",
    display: "ChatNT",
    group: "gpu_weights",
    upstreamTool: "query_chatnt",
    requires: ["权重 ChatNT-8B（核酸语言模型）", "torch + CUDA（或远端推理端点）"],
    pipelineId: "biomni-v1",
    summary: "用 ChatNT 核酸语言模型回答 DNA/RNA 序列层面的问题。",
    params: [{ name: "question", type: "string", required: true, description: "自然语言问题" }, { name: "sequence", type: "string", description: "相关核酸序列（可选）" }],
  },
  {
    id: "txgnn",
    display: "TxGNN",
    group: "gpu_weights",
    upstreamTool: "retrieve_topk_repurposing_drugs_from_disease_txgnn",
    requires: ["权重 txgnn 预训练检查点 + 图谱节点表", "torch + CUDA", "PrimeKG 子图"],
    pipelineId: "biomni-v1",
    summary: "用 TxGNN 做疾病-药物重定位，返回 top-k 候选药与置信度。",
    params: [{ name: "disease", type: "string", required: true, description: "疾病名或 MONDO/OMIM 标识" }, { name: "top_k", type: "integer", description: "返回候选数，默认 10" }],
  },
  {
    id: "nnunet",
    display: "nnU-Net",
    group: "gpu_weights",
    upstreamTool: "segment_with_nn_unet",
    requires: ["权重 nnU-Net v2 任务检查点（DatasetXXX_*/fold_*）", "torch + CUDA", "NIfTI 影像"],
    pipelineId: "biomni-v1",
    summary: "用 nnU-Net 做医学影像分割（含 prepare_input_for_nnunet 前处理链）。",
    params: [{ name: "image_path", type: "string", required: true, description: "NIfTI/NRRD 影像路径" }, { name: "task", type: "string", description: "nnU-Net 任务 ID，如 Dataset501" }, P_OUTPUT],
  },
  {
    id: "diffdock",
    display: "DiffDock",
    group: "gpu_weights",
    upstreamTool: "run_diffdock_with_smiles",
    requires: ["权重 diffdock（score/confidence/translation/rotation 四件套）", "torch + CUDA", "受体 PDB + 配体 SMILES"],
    pipelineId: "structure-query-v1",
    summary: "用 DiffDock 做蛋白-配体盲对接，返回构象与置信度。",
    params: [{ name: "protein_path", type: "string", required: true, description: "受体 PDB 路径" }, { name: "smiles", type: "string", required: true, description: "配体 SMILES" }, P_OUTPUT],
  },
  {
    id: "vina",
    display: "Vina",
    group: "gpu_weights",
    upstreamTool: "docking_autodock_vina",
    requires: ["可执行文件 vina（AutoDock Vina）", "受体 PDBQT + 配体 PDBQT", "可选 Open Babel 做格式转换"],
    pipelineId: "structure-query-v1",
    summary: "用 AutoDock Vina 做半柔性分子对接，返回结合能与构象。",
    params: [{ name: "receptor_pdbqt", type: "string", required: true, description: "受体 PDBQT 路径" }, { name: "ligand_pdbqt", type: "string", required: true, description: "配体 PDBQT 路径" }, { name: "box", type: "string", description: "对接盒 center/size（JSON）" }],
  },
];

const SERVICE_TOOLS: ToolchainAsset[] = [
  {
    id: "ima",
    display: "IMA 图谱",
    group: "external_service",
    upstreamTool: "map_to_ima_interpret_scRNA",
    requires: ["IMA（Integrated Mitotic Atlas / 内部图谱）服务端点或挂载数据湖", "图谱本体与细胞类型映射表"],
    pipelineId: "scrna-seq-v1",
    summary: "把单细胞聚类映射到 IMA 图谱并解释细胞类型/状态。",
    params: [P_INPUT, { name: "cluster_key", type: "string", description: "adata.obs 中的聚类列名" }],
  },
  {
    id: "synapse",
    display: "Synapse",
    group: "external_service",
    upstreamTool: "query_synapse",
    requires: ["Synapse 凭据槽位 SYNAPSE_AUTH_TOKEN", "外网访问（--unshare-net 下不可用）"],
    pipelineId: "biomni-v1",
    summary: "检索并下载 Synapse 上的数据集（query_synapse / download_synapse_data 两段能力）。",
    params: [{ name: "query", type: "string", required: true, description: "检索式或 Synapse ID（syn...）" }, P_OUTPUT],
  },
  {
    id: "addgene",
    display: "Addgene",
    group: "external_service",
    upstreamTool: "get_plasmid_sequence",
    requires: ["外网访问 addgene.org", "质粒 ID → 序列的抓取与解析"],
    pipelineId: "biomni-v1",
    summary: "按 Addgene 质粒 ID 取回序列与元数据，供克隆/载体设计使用。",
    params: [{ name: "plasmid_id", type: "string", required: true, description: "Addgene 质粒编号" }],
  },
  {
    id: "archs4",
    display: "ARCHS4",
    group: "external_service",
    upstreamTool: "get_rna_seq_archs4",
    requires: ["ARCHS4 表达矩阵（human/mouse .h5，约 30GB 量级）", "数据湖挂载或对象存储直读"],
    pipelineId: "bulk-rnaseq-v1",
    summary: "从 ARCHS4 取指定基因/样本的批量 RNA-seq 表达矩阵。",
    params: [{ name: "genes", type: "string[]", required: true, description: "基因符号列表" }, { name: "species", type: "string", description: "human | mouse，默认 human" }],
  },
  {
    id: "biomart",
    display: "Ensembl BioMart",
    group: "external_service",
    upstreamTool: "interspecies_gene_conversion",
    requires: ["外网访问 ensembl.org BioMart 端点", "两物种的基因 ID 命名空间"],
    pipelineId: "biomni-v1",
    summary: "通过 Ensembl BioMart 做跨物种基因 ID 同源转换。",
    params: [{ name: "gene_ids", type: "string[]", required: true, description: "源物种基因 ID 列表" }, { name: "from_species", type: "string", required: true, description: "源物种，如 human" }, { name: "to_species", type: "string", required: true, description: "目标物种，如 mouse" }],
  },
  {
    id: "ddinter",
    display: "DDInter",
    group: "external_service",
    upstreamTool: "query_drug_interactions",
    requires: ["DDInter 2.0 数据库文件（drug-drug interaction 表）", "数据湖挂载或离线导入"],
    pipelineId: "biomni-v1",
    summary: "查询药物-药物相互作用（含严重级别与机制），并可给出替代药建议。",
    params: [{ name: "drugs", type: "string[]", required: true, description: "药物名列表（≥2 个才有相互作用）" }],
  },
  {
    id: "celltypist",
    display: "CellTypist 权重",
    group: "external_service",
    upstreamTool: "unsupervised_celltype_transfer_between_scRNA_datasets",
    requires: ["CellTypist 模型权重目录（Immune_All_Low.pkl 等）", "celltypist 包与模型缓存位"],
    pipelineId: "scrna-seq-v1",
    summary: "用 CellTypist 预训练权重做细胞类型自动注释与跨数据集标签迁移。",
    params: [P_INPUT, { name: "model", type: "string", description: "CellTypist 模型名，默认 Immune_All_Low.pkl" }],
  },
];

const BINARY_TOOLS: ToolchainAsset[] = [
  {
    id: "macs2",
    display: "MACS2",
    group: "external_binary",
    upstreamTool: "perform_chipseq_peak_calling_with_macs2",
    requires: ["可执行文件 macs2", "参考基因组 effective genome size", "实验/对照 BAM"],
    pipelineId: "chipseq-v1",
    summary: "MACS2 peak calling（ChIP-seq / ATAC-seq）。",
    params: [{ name: "sample_files", type: "string[]", required: true, description: "实验组 BAM/BED 列表" }, { name: "control_files", type: "string[]", description: "对照组文件列表" }, P_OUTPUT],
  },
  {
    id: "homer",
    display: "HOMER",
    group: "external_binary",
    upstreamTool: "find_enriched_motifs_with_homer",
    requires: ["可执行文件 findMotifsGenome.pl", "HOMER 基因组注释包（hg38/mm10）"],
    pipelineId: "chipseq-v1",
    summary: "用 HOMER 在 peak 区域做 motif 富集分析。",
    params: [{ name: "peak_file", type: "string", required: true, description: "BED/peak 文件路径" }, { name: "genome", type: "string", description: "基因组，如 hg38" }, P_OUTPUT],
  },
  {
    id: "cell_ranger",
    display: "Cell Ranger",
    group: "external_binary",
    upstreamTool: null,
    requires: ["可执行文件 cellranger（10x Genomics，需许可）", "参考转录组（refdata-gex-*）", "10x FASTQ 目录"],
    pipelineId: "scrna-seq-v1",
    summary: "10x Cell Ranger count / aggr：FASTQ → 表达矩阵。上游 Biomni 无对应函数，本条目是唯一入口。",
    params: [{ name: "fastq_dir", type: "string", required: true, description: "10x FASTQ 目录" }, { name: "transcriptome", type: "string", description: "参考转录组路径" }, { name: "mode", type: "string", description: "count | aggr | multi，默认 count" }],
  },
  {
    id: "bismark",
    display: "Bismark",
    group: "external_binary",
    upstreamTool: null,
    requires: ["可执行文件 bismark / bismark_genome_preparation", "bowtie2/hisat2 索引", "亚硫酸盐处理 FASTQ"],
    pipelineId: "methylation-v1",
    summary: "Bismark 亚硫酸盐比对与甲基化位点提取（WGBS/RRBS）。上游无对应函数，本条目是唯一入口。",
    params: [{ name: "fastq_files", type: "string[]", required: true, description: "FASTQ 列表" }, { name: "genome_dir", type: "string", description: "bisulfite 基因组索引目录" }, P_OUTPUT],
  },
  {
    id: "juicer",
    display: "Juicer",
    group: "external_binary",
    upstreamTool: "analyze_chromatin_interactions",
    requires: ["可执行文件 juicer.sh / juicer_tools.jar", "Java 运行时", "Hi-C 双端 FASTQ 或 .hic"],
    pipelineId: "hic-v1",
    summary: "Juicer 处理 Hi-C 数据并产出 .hic 接触矩阵与 TAD/loop 调用输入。",
    params: [{ name: "input_files", type: "string[]", required: true, description: "FASTQ 或 .hic 文件" }, { name: "genome", type: "string", description: "基因组索引，如 hg38" }, P_OUTPUT],
  },
  {
    id: "cnvkit",
    display: "CNVkit",
    group: "external_binary",
    upstreamTool: "analyze_copy_number_purity_ploidy_and_focal_events",
    requires: ["可执行文件 cnvkit.py", "参考池（reference.cnn）", "肿瘤/正常 BAM"],
    pipelineId: "tumor-mut-pack-v1",
    summary: "CNVkit 从 WES/WGS 计算拷贝数谱与局灶事件。",
    params: [{ name: "tumor_bam", type: "string", required: true, description: "肿瘤 BAM 路径" }, { name: "normal_bam", type: "string", description: "对照 BAM 路径" }, P_OUTPUT],
  },
  {
    id: "ascat",
    display: "ASCAT",
    group: "external_binary",
    upstreamTool: "analyze_copy_number_purity_ploidy_and_focal_events",
    requires: ["R 包 ASCAT + 等位基因特异 BAM/BAF 文件", "配套 LogR 数据（battenberg/ascat.prepareHTS 输出）"],
    pipelineId: "tumor-mut-pack-v1",
    summary: "ASCAT 估计肿瘤纯度/倍性与等位基因特异拷贝数。",
    params: [{ name: "tumor_bam", type: "string", required: true, description: "肿瘤 BAM 路径" }, { name: "normal_bam", type: "string", description: "正常 BAM 路径" }, { name: "gender", type: "string", description: "XX | XY，默认 XX" }],
  },
  {
    id: "lumpy",
    display: "LUMPY",
    group: "external_binary",
    upstreamTool: "detect_and_characterize_structural_variations",
    requires: ["可执行文件 lumpy / lumpyexpress", "samtools + speedseq（可选）", " discordant/link BAM"],
    pipelineId: "wgs-v1",
    summary: "LUMPY 基于分裂读段与不一致配对检测结构变异（SV）。",
    params: [{ name: "bam_files", type: "string[]", required: true, description: "BAM 列表" }, { name: "svtype", type: "string", description: "DEL|DUP|INV|BND，可省略表示全部" }, P_OUTPUT],
  },
  {
    id: "snpeff",
    display: "SnpEff",
    group: "external_binary",
    upstreamTool: "detect_and_annotate_somatic_mutations",
    requires: ["可执行文件 snpEff.jar", "Java 运行时 + 物种注释库（snpEff_download）", "VCF"],
    pipelineId: "tumor-mut-pack-v1",
    summary: "SnpEff 对 VCF 变异做功能注释（编码效应、HGVS、影响等级）。",
    params: [{ name: "vcf_path", type: "string", required: true, description: "VCF 路径" }, { name: "genome", type: "string", description: "SnpEff 数据库名，如 GRCh38.105" }, P_OUTPUT],
  },
];

/** 全部被整合的运行时资产（26 条）。 */
export const TOOLCHAIN_ASSETS: readonly ToolchainAsset[] = [
  ...GPU_TOOLS,
  ...SERVICE_TOOLS,
  ...BINARY_TOOLS,
];

/* ------------------------------------------------------------------ *
 * 注册条目
 * ------------------------------------------------------------------ */

/** `needs` 只描述环境要求；`python` 是沙箱地板，避免条目读起来像“直接可调”。 */
function needsFor(group: ToolchainGroup): NonNullable<BioAgentToolMeta["needs"]> {
  switch (group) {
    case "gpu_weights":
      return ["python", "gpu", "large-data"];
    case "external_service":
      return ["python", "network", "large-data"];
    case "external_binary":
      return ["python", "large-data"];
  }
}

export function toolchainToolName(asset: Pick<ToolchainAsset, "id">): string {
  return `chain_${asset.id}`;
}

function toToolMeta(asset: ToolchainAsset): BioAgentToolMeta {
  const upstream = asset.upstreamTool ? `上游函数：${asset.upstreamTool}。` : "上游无对应函数，本条目是唯一入口。";
  const requires = asset.requires.length ? `运行时需要：${asset.requires.join("；")}。` : "";
  const executor = `执行侧：${TOOLCHAIN_EXECUTOR_LABEL[toolchainExecutor(asset)]}。`;
  return {
    name: toolchainToolName(asset),
    module: TOOLCHAIN_GROUP_MODULE[asset.group],
    kind: "routed",
    summary: `${asset.summary}${upstream}${requires}${executor}`,
    needs: needsFor(asset.group),
    pipelineId: asset.pipelineId,
    params: asset.params,
  };
}

/** 按 `TOOLCHAIN_ASSETS` 顺序物化的注册条目，供 `ALL_BIOAGENT_TOOLS()` 拼接。 */
export const TOOLCHAIN_TOOLS: readonly BioAgentToolMeta[] = TOOLCHAIN_ASSETS.map(toToolMeta);

/* ------------------------------------------------------------------ *
 * 查询与摘要
 * ------------------------------------------------------------------ */

/** 按注册名（`chain_macs2`）、slug（`macs2`）或展示名（`MACS2`）查资产。 */
export function toolchainAsset(key: string): ToolchainAsset | undefined {
  const k = key.trim();
  const slug = k.startsWith("chain_") ? k.slice("chain_".length) : k;
  const lower = slug.toLowerCase();
  return (
    TOOLCHAIN_ASSETS.find((a) => a.id === lower) ??
    TOOLCHAIN_ASSETS.find((a) => a.display.toLowerCase() === k.toLowerCase())
  );
}

/** 该资产的上游函数实现（没有则为 undefined）。 */
export function toolchainUpstreamTool(key: string): string | undefined {
  const asset = toolchainAsset(key);
  return asset?.upstreamTool ?? undefined;
}

/** 注入系统提示的整合清单：按组列出全部 26 条，带上游函数与 SKU。 */
export function toolchainDigest(): string {
  const groups: ToolchainGroup[] = ["gpu_weights", "external_service", "external_binary"];
  const lines = groups.map((group) => {
    const rows = TOOLCHAIN_ASSETS.filter((a) => a.group === group).map((a) => {
      const upstream = a.upstreamTool ? `→${a.upstreamTool}` : "→无上游实现";
      return `${toolchainToolName(a)}（${a.display}，${upstream}，${a.pipelineId}）`;
    });
    return `${TOOLCHAIN_GROUP_LABEL[group]}[${rows.length}]：${rows.join("、")}`;
  });
  return (
    `已整合的工具链资产 ${TOOLCHAIN_ASSETS.length} 项（GPU/权重、外部服务、外部程序）。` +
    `按名用 run_biomni_tool 调用，由 A1 沙箱调度；登记只代表按名可寻址，能否跑通取决于该条目列出的权重/程序/服务是否就位：\n` +
    lines.join("\n") +
    `\n注意：这些条目路由到的 SKU，其现有 runner 均不包含资产本身（scRNA SKU 只做 QC/降维，` +
    `基因组 SKU 只做汇总），真正的执行在 A1 GPU 沙箱或 HPC 侧；没有权重/程序/凭据时按缺失项如实拒绝，不要编造结果。`
  );
}

/** 覆盖自检：给定名字列表，返回未登记项（用于测试与发布前检查）。 */
export function toolchainMissing(names: readonly string[]): string[] {
  return names.filter((n) => !toolchainAsset(n));
}
