import { BIOMNI_PRICE_FEN, BULK_RNASEQ_PER_SAMPLE_FEN, PLOT_PRICE_FEN } from "@/lib/money";
import {
  EXISTING_SKU_RUNTIME,
  gpuTierOfSku,
  layerRoleOfSku,
  type GpuTier,
  type LayerRole,
} from "@/lib/pipelines/analysis-chain";
import {
  externalDepBadges,
  externalDepNote,
  externalDepsOfSku,
  type NetworkProfile,
} from "@/lib/pipelines/external-deps";
import { formalNeedsOfSku, formalUseOfSku } from "@/lib/pipelines/formal-use";
import { hasTianheRunTask } from "@/lib/hpc/prod-offhost";
import { tianheRunTaskScript } from "@/lib/genomes/reference";
import { gpuWeightCatalogRefusal, isGpuWeightSku, readTianheGpuQueue } from "@/lib/pipelines/real/gpu-weight-ids";
import { isHeavyTianheRunner, isServerRealRunner } from "@/lib/pipelines/real/ids";
import { isPlotPipeline, resolvePlotKind } from "@/lib/plot/registry";
import { INDEPENDENT_PROJECTS } from "@/lib/pipelines/independent-projects";
import { UPSTREAM_PROJECTS } from "@/lib/pipelines/upstream-projects";
import { cliToolsForEnv, type BiomniCliTool } from "@/lib/agent/biomni/env-cli-tools";

export type TianheRequirement = "tianhe" | "local" | "hybrid";
export type PriceMode = "per_sample" | "per_run" | "per_hour";
/** Compose service names under sibling-owned `deploy/sc-spatial-tme/` — do not merge envs. */
export type RuntimeEnvName = "sc-base" | "sc-r" | "spatial-r" | "env-biomni" | "ngs-cli" | "local";
export type InstallPhase = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * Runtime env → 可寻址的上游 CLI 工具集（对照表 P1 缺口）。
 *
 * 上游 `biomni_env/cli_tools_config.json` 的 7 个 CLI（PLINK 2.0 / IQ-TREE / GCTA /
 * BWA / FastTree / MUSCLE / HOMER）此前在 SKU 目录里没有归属。这里只是把
 * `env-cli-tools.ts` 的声明归属接到 catalog 层，**不新增 SKU**、不改现有 env 分配。
 *
 * 只有 `ngs-cli` 与 `env-biomni` 有归属；`sc-base` / `sc-r` / `spatial-r` / `local`
 * 返回空数组 —— 它们的镜像是平台自己写的轻量环境，没有这 7 个工具。
 */
export function runtimeEnvCliTools(env: RuntimeEnvName): readonly BiomniCliTool[] {
  if (env === "ngs-cli" || env === "env-biomni") return cliToolsForEnv(env);
  return [];
}

/**
 * 某条 SKU 的运行时环境能寻址的 CLI 工具集（按 env 展开并去重）。
 *
 * 没有 `runtimeEnv` 的 SKU 返回空数组。这是**声明归属**，不是"运行时会真的有这些
 * 二进制"的断言；可执行性要看 `BiomniCliTool.runtimeNotes` 与实际的版本探测。
 */
export function pipelineRuntimeCliTools(id: string): readonly BiomniCliTool[] {
  const p = getPipeline(id);
  const envs: RuntimeEnvName[] = p.runtimeEnv
    ? Array.isArray(p.runtimeEnv)
      ? p.runtimeEnv
      : [p.runtimeEnv]
    : [];
  const seen = new Set<string>();
  const tools: BiomniCliTool[] = [];
  for (const env of envs) {
    for (const tool of runtimeEnvCliTools(env)) {
      if (seen.has(tool.id)) continue;
      seen.add(tool.id);
      tools.push(tool);
    }
  }
  return tools;
}

export type PipelineDef = {
  id: string;
  name: string;
  description: string;
  priceFen: number;
  priceMode: PriceMode;
  /** 面向用户的积分数文案（与 priceFen 计费口径一致，1 积分 = 100 fen） */
  priceCopy: string;
  defaultCpus: number;
  defaultMemMb: number;
  defaultTimeSec: number;
  defaultSamples: number;
  requiresTianhe: TianheRequirement;
  /** BioAgent 学科桶，与 biomni/tool/{domain}.py 对齐 */
  domain: BioAgentDomain;
  /** Shared HIS SIF path. Same pin for every tenant. */
  imageSif?: string;
  imageVersion?: string;
  moduleName?: string;
  defaultQueue?: string;
  yhbatchScript?: string;
  /** Runtime isolate; names match deploy/sc-spatial-tme compose services. Never merge envs. */
  runtimeEnv?: RuntimeEnvName | RuntimeEnvName[];
  installPhase?: InstallPhase;
  fiSkillDir?: string;
  networkDeps?: string[];
  runtimeNotes?: string;
  /** Orthogonal capability tier (L1–L4). */
  layerRole?: LayerRole;
  /** Orthogonal GPU hint — not a false dependency on torch mention alone. */
  gpuTier?: GpuTier;
  /** External / network dependency flags. */
  externalDeps?: NetworkProfile[];
  /**
   * Commercial delivery acceptance: minimum explicit inputs the job must bind,
   * and outputs that must exist in out/ before completion is accepted/billed.
   */
  deliverySpec?: {
    minInputs: number;
    requiredOutputs: string[];
  };
};

/** Hub hierarchy: child SKU → umbrella parent (P1 spatialagent → stagent). */
export const PIPELINE_PARENT_HUB: Partial<Record<string, string>> = {
  "st-agent-v1": "spatial-agent-v1",
};

export type ComingSoonDef = {
  id: string;
  name: string;
  price: string;
  requiresTianhe: TianheRequirement;
  description?: string;
  domain?: BioAgentDomain;
};

/**
 * BioAgent `read_module2api()` 的 22 个学科领域，顺序与
 * `upstream/biomni/biomni/utils.py` 完全一致。这是目录分组的唯一分类规则，
 * 不另造智生桶。空桶按 BioAgent UI（该 22 个领域均有工具）处理：有条目才展示。
 */
export const BIOAGENT_DOMAINS = [
  "literature",
  "biochemistry",
  "bioimaging",
  "bioengineering",
  "biophysics",
  "glycoengineering",
  "cancer_biology",
  "cell_biology",
  "molecular_biology",
  "genetics",
  "genomics",
  "immunology",
  "microbiology",
  "pathology",
  "pharmacology",
  "physiology",
  "synthetic_biology",
  "systems_biology",
  "support_tools",
  "database",
  "lab_automation",
  "protocols",
] as const;

export type BioAgentDomain = (typeof BIOAGENT_DOMAINS)[number];

export const DOMAIN_LABEL: Record<BioAgentDomain, string> = {
  literature: "文献",
  biochemistry: "生物化学",
  bioimaging: "生物成像",
  bioengineering: "生物工程",
  biophysics: "生物物理",
  glycoengineering: "糖工程",
  cancer_biology: "肿瘤生物学",
  cell_biology: "细胞生物学",
  molecular_biology: "分子生物学",
  genetics: "遗传学",
  genomics: "基因组学",
  immunology: "免疫学",
  microbiology: "微生物学",
  pathology: "病理学",
  pharmacology: "药理学",
  physiology: "生理学",
  synthetic_biology: "合成生物学",
  systems_biology: "系统生物学",
  support_tools: "辅助工具",
  database: "数据库",
  lab_automation: "实验自动化",
  protocols: "实验方案",
};

export function pipelineDomain(id: string): BioAgentDomain {
  const live = PIPELINES.find((p) => p.id === id);
  if (live) return live.domain;
  const soon = COMING_SOON.find((p) => p.id === id);
  if (soon?.domain) return soon.domain;
  throw new Error(`missing biomni domain for ${id}`);
}

export function pipelinesByBioAgentDomain() {
  return BIOAGENT_DOMAINS.map((domain) => ({
    domain,
    label: DOMAIN_LABEL[domain],
    items: PIPELINES.filter((p) => p.domain === domain),
  }));
}

export function groupCatalogItemsByDomain<T extends { domain?: BioAgentDomain }>(items: T[]) {
  return BIOAGENT_DOMAINS.map((domain) => ({
    domain,
    label: DOMAIN_LABEL[domain],
    items: items.filter((p) => p.domain === domain),
  })).filter((g) => g.items.length > 0);
}

export function creditsCopy(priceFen: number, unit: string): string {
  const n = priceFen / 100;
  const amount = Number.isInteger(n) ? String(n) : n.toFixed(2);
  return `${amount} 积分 / ${unit}`;
}

const CORE_PIPELINES: PipelineDef[] = [
  {
    id: "plot-agent-v1",
    name: "Plot Agent 科研画图",
    description: "按表中坐标在天河画出火山图、柱状图、散点或 MA 图（SVG）。发表级 R 图版用 plot-pro。非隔离沙箱。",
    priceFen: PLOT_PRICE_FEN,
    priceMode: "per_run",
    priceCopy: creditsCopy(PLOT_PRICE_FEN, "次"),
    defaultCpus: 1,
    defaultMemMb: 2048,
    defaultTimeSec: 120,
    defaultSamples: 1,
    requiresTianhe: "local",
    domain: "support_tools",
  },
  {
    id: "biomni-v1",
    name: "BioAgent 自主分析",
    description: "A1 依据研究目标自主规划并执行工具链；单细胞、ChIP-seq、Hi-C 等通用分析入口",
    priceFen: BIOMNI_PRICE_FEN,
    priceMode: "per_run",
    priceCopy: creditsCopy(BIOMNI_PRICE_FEN, "次"),
    defaultCpus: 8,
    defaultMemMb: 16384,
    defaultTimeSec: 3600,
    defaultSamples: 1,
    requiresTianhe: "hybrid",
    domain: "support_tools",
  },
  {
    id: "bulk-rnaseq-v1",
    name: "Bulk RNA-Seq 标准分析",
    description: "counts 矩阵在天河上做 size-factor 与 Welch 差异分析；不跑 FASTQ / HISAT2",
    priceFen: BULK_RNASEQ_PER_SAMPLE_FEN,
    priceMode: "per_sample",
    priceCopy: creditsCopy(BULK_RNASEQ_PER_SAMPLE_FEN, "样本"),
    defaultCpus: 4,
    defaultMemMb: 8192,
    defaultTimeSec: 600,
    defaultSamples: 6,
    requiresTianhe: "local",
    domain: "genomics",
  },
  {
    id: "scrna-seq-v1",
    name: "单细胞 RNA-Seq 标准",
    description:
      "基因×细胞计数矩阵的 QC、log 归一化与 k-means，在天河计算节点运行。生产机约 1.9 GB，不在进程内聚类。不是 FASTQ。Cell Ranger 为 x86，天河 aarch64 不跑；FASTQ 单细胞用 STARsolo 或 alevin-fry。",
    priceFen: 2000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(2000, "样本"),
    defaultCpus: 8,
    defaultMemMb: 32768,
    defaultTimeSec: 1800,
    defaultSamples: 4,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "genomics",
  },
  {
    id: "enrichment-v1",
    name: "GO/KEGG/Reactome 富集",
    description:
      "天河上对离线精选 GO/KEGG/Reactome 基因集做超几何 ORA 与预排序 GSEA。基因表超过约 2 万行会拒绝。不是官方全库。",
    priceFen: 150,
    priceMode: "per_run",
    priceCopy: creditsCopy(150, "次"),
    defaultCpus: 1,
    defaultMemMb: 512,
    defaultTimeSec: 180,
    defaultSamples: 1,
    requiresTianhe: "local",
    domain: "genomics",
  },
  {
    id: "plot-pro-v1",
    name: "发表级图版扩展",
    description:
      "在国家超算长沙（天河）用 R/Python 出版图引擎生成火山图、热图、PCA、箱线与 Kaplan–Meier 图版（SVG/PDF/PNG，含 QA 报告）。图种由所选图类决定；生产机不在本地绘制这些图种。",
    priceFen: 80,
    priceMode: "per_run",
    priceCopy: creditsCopy(80, "次"),
    defaultCpus: 1,
    defaultMemMb: 2048,
    defaultTimeSec: 600,
    defaultSamples: 1,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "support_tools",
  },
  {
    id: "chipseq-v1",
    name: "ChIP-Seq / CUT&Tag",
    description: "天河上汇总已调用的 narrowPeak/BED（宽度、score、signal），可选与对照峰集做区间重叠。不执行 MACS2，也不比对 FASTQ。",
    priceFen: 1000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(1000, "样本"),
    defaultCpus: 8,
    defaultMemMb: 16384,
    defaultTimeSec: 2400,
    defaultSamples: 4,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "genomics",
  },
  {
    id: "atac-bulk-v1",
    name: "ATAC-Seq (bulk)",
    description: "天河上对已定量的 peak × 样本计数做差异可及性（Welch + BH）。不执行 MACS2 callpeak，也不比对 BAM/FASTQ。",
    priceFen: 1000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(1000, "样本"),
    defaultCpus: 8,
    defaultMemMb: 16384,
    defaultTimeSec: 2400,
    defaultSamples: 4,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "genomics",
  },
  {
    id: "mirna-seq-v1",
    name: "小 RNA / miRNA-Seq",
    description: "天河上对已定量的 miRNA × 样本计数做差异分析（Welch + BH）。不做短读比对或接头切除。",
    priceFen: 650,
    priceMode: "per_sample",
    priceCopy: creditsCopy(650, "样本"),
    defaultCpus: 4,
    defaultMemMb: 8192,
    defaultTimeSec: 1200,
    defaultSamples: 6,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "genomics",
  },
  {
    id: "bulk-rnaseq-fastq-v1",
    name: "Bulk RNA-Seq 全流程 FASTQ",
    description:
      "把 FASTQ stage 进作业 in/ 后在天河走 fastp → HISAT2 → featureCounts。生产机不跑本地二进制，也不跑读段盘点",
    priceFen: 900,
    priceMode: "per_sample",
    priceCopy: creditsCopy(900, "样本"),
    defaultCpus: 8,
    defaultMemMb: 16384,
    defaultTimeSec: 3600,
    defaultSamples: 6,
    requiresTianhe: "hybrid",
    domain: "genomics",
    imageSif: "/home/bio_platform/images/rnaseq_pipeline_v1.0.sif",
    imageVersion: "v1.0",
    defaultQueue: "ft_test",
    yhbatchScript: "pipelines/submit_rna_seq.yhbatch.sh",
    // Both local paths (tools + QC-lite) and the yhbatch script produce a real
    // counts matrix; the log file is always written. Billed completion requires
    // them, so an empty/failed run can never pass as delivered.
    deliverySpec: {
      minInputs: 1,
      requiredOutputs: ["counts.txt", "task.log"],
    },
  },
  {
    id: "spatial-tx-v1",
    name: "空间转录组",
    description:
      "天河上做 spot QC，并在坐标 kNN 上计算 Moran。缺坐标则失败，不伪造网格。不是 Space Ranger。生产机 1.9 GB 不在进程内算。",
    priceFen: 6000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(6000, "切片"),
    defaultCpus: 16,
    defaultMemMb: 65536,
    defaultTimeSec: 3600,
    defaultSamples: 1,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "genomics",
  },
  {
    id: "scatac-multiome-v1",
    name: "scATAC / Multiome",
    description: "天河上汇总已定量的 peak×细胞可及性表（开放细胞数与均值）。拒绝 FASTQ、fragments 和 Cell Ranger ARC，不调用 MACS2。",
    priceFen: 3500,
    priceMode: "per_sample",
    priceCopy: creditsCopy(3500, "样本"),
    defaultCpus: 16,
    defaultMemMb: 65536,
    defaultTimeSec: 3600,
    defaultSamples: 2,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "genomics",
  },
  {
    id: "trajectory-v1",
    name: "轨迹 / RNA velocity",
    description: "天河上对表达矩阵做扩散拟时序。未提供 spliced/unspliced 计数时不计算 RNA velocity。生产机 1.9 GB 不在进程内算。",
    priceFen: 1200,
    priceMode: "per_run",
    priceCopy: creditsCopy(1200, "项目"),
    defaultCpus: 4,
    defaultMemMb: 16384,
    defaultTimeSec: 1200,
    defaultSamples: 1,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "genomics",
  },
  {
    id: "cell-comm-v1",
    name: "细胞通讯",
    description: "天河上用细胞类型平均表达做配体×受体打分（精选表，不是 CellChat 全库）。生产机 1.9 GB 不在进程内算。",
    priceFen: 800,
    priceMode: "per_run",
    priceCopy: creditsCopy(800, "项目"),
    defaultCpus: 4,
    defaultMemMb: 8192,
    defaultTimeSec: 900,
    defaultSamples: 1,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "cell_biology",
  },
  {
    id: "tcr-bcr-v1",
    name: "TCR/BCR 组库",
    description:
      "天河上对已导出的克隆型表计算频率、Shannon 与 Simpson。行数有上限。不是 MiXCR / TRUST4，不接受 FASTQ。",
    priceFen: 1500,
    priceMode: "per_sample",
    priceCopy: creditsCopy(1500, "样本"),
    defaultCpus: 1,
    defaultMemMb: 512,
    defaultTimeSec: 180,
    defaultSamples: 4,
    requiresTianhe: "local",
    domain: "immunology",
  },
  {
    id: "wes-v1",
    name: "WES 重测序",
    description:
      "天河对 FASTQ/BAM 做 BWA-MEM（有 BWA-MEM2 及索引则优先）、samtools 排序索引和 GATK 呼叫；肿瘤/正常用 Mutect2。未点名 GATK 且 GATK 缺失时，胚系才回退 bcftools，否则失败。已呼叫 VCF 仍只汇总 SNV、indel、Ti/Tv，有靶区 BED 时计算 on-target。工具或参考缺失不返回占位位点。",
    priceFen: 3000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(3000, "样本"),
    defaultCpus: 16,
    defaultMemMb: 32768,
    defaultTimeSec: 3600,
    defaultSamples: 2,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "genetics",
  },
  {
    id: "wgs-v1",
    name: "WGS 重测序",
    description:
      "天河对 FASTQ/BAM 做 BWA-MEM（有 BWA-MEM2 及索引则优先）、samtools 排序索引和 GATK HaplotypeCaller；肿瘤/正常用 Mutect2。未点名 GATK 且 GATK 缺失时，胚系才回退 bcftools，否则失败。已呼叫 VCF 仍只汇总 SNV、indel、Ti/Tv。工具或参考缺失不返回占位位点。不判断人类遗传资源申报是否完成。",
    priceFen: 8000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(8000, "样本"),
    defaultCpus: 16,
    defaultMemMb: 65536,
    defaultTimeSec: 7200,
    defaultSamples: 1,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "genetics",
  },
  {
    id: "metagenome-v1",
    name: "宏基因组",
    description:
      "天河上对物种丰度表计算相对丰度、Shannon 与优势类群。不是 Kraken、HUMAnN 或组装。FASTQ 会被拒绝。",
    priceFen: 2500,
    priceMode: "per_sample",
    priceCopy: creditsCopy(2500, "样本"),
    defaultCpus: 1,
    defaultMemMb: 512,
    defaultTimeSec: 180,
    defaultSamples: 4,
    requiresTianhe: "local",
    domain: "microbiology",
  },
  {
    id: "hic-v1",
    name: "Hi-C",
    description: "天河上汇总已导出的接触矩阵或长表，并在有分组时做 bin 差异；可选 TAD 表的长度与重叠。拒绝原始 FASTQ，不跑 Juicer / HiC-Pro。",
    priceFen: 4500,
    priceMode: "per_sample",
    priceCopy: creditsCopy(4500, "样本"),
    defaultCpus: 16,
    defaultMemMb: 65536,
    defaultTimeSec: 7200,
    defaultSamples: 2,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "genomics",
  },
  {
    id: "methylation-v1",
    name: "RRBS/WGBS",
    description: "天河上对 0–1 beta 矩阵做差异甲基化，并把间距不超过 500 bp 的显著 CpG 合并成区域。不跑 Bismark。",
    priceFen: 2500,
    priceMode: "per_sample",
    priceCopy: creditsCopy(2500, "样本"),
    defaultCpus: 8,
    defaultMemMb: 32768,
    defaultTimeSec: 3600,
    defaultSamples: 4,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "genetics",
  },
  {
    id: "perturb-seq-v1",
    name: "Perturb-seq / CRISPR 筛选",
    description:
      "天河上对带 guide 标签的表达矩阵，把每个 guide 与 non-targeting 做 Welch + BH。不是 Cell Ranger，也不是全基因组脱靶。生产机 1.9 GB 不在进程内算。",
    priceFen: 5000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(5000, "样本"),
    defaultCpus: 16,
    defaultMemMb: 65536,
    defaultTimeSec: 3600,
    defaultSamples: 2,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "genetics",
  },
  {
    id: "proteomics-v1",
    name: "蛋白质组学",
    description: "天河上对已搜库蛋白强度做差异丰度（Welch + BH）。不执行谱图搜库。生产机 1.9 GB 不在进程内算。",
    priceFen: 2000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(2000, "样本"),
    defaultCpus: 8,
    defaultMemMb: 16384,
    defaultTimeSec: 1800,
    defaultSamples: 6,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "biochemistry",
  },
  {
    id: "structure-query-v1",
    name: "结构查询 / 分子对接",
    description:
      "只读查询 PDB 与 AlphaFold 公开接口。天河计算节点没有外网，这项查询留在生产机进程内完成。没有对接引擎时，Vina / DiffDock 请求失败，不返回占位姿势。网络关闭、超时或 HTTP 错误时整次失败。",
    priceFen: 500,
    priceMode: "per_run",
    priceCopy: creditsCopy(500, "次"),
    defaultCpus: 4,
    defaultMemMb: 8192,
    defaultTimeSec: 600,
    defaultSamples: 1,
    requiresTianhe: "local",
    domain: "biophysics",
  },
  {
    id: "multiomics-grn-v1",
    name: "多组学调控网络",
    description: "天河上对表达矩阵做 Pearson 共表达网络与连通模块。不是 GENIE3/SCENIC。基因数按平方占内存，生产机不跑。",
    priceFen: 3000,
    priceMode: "per_run",
    priceCopy: creditsCopy(3000, "项目"),
    defaultCpus: 8,
    defaultMemMb: 32768,
    defaultTimeSec: 2400,
    defaultSamples: 1,
    requiresTianhe: "tianhe",
    defaultQueue: "ft_test",
    domain: "systems_biology",
  },
  {
    id: "gwas-v1",
    name: "GWAS 关联分析",
    description:
      "天河对已有的 GWAS summary statistics 做表级质控（lambda GC、p<5e-8）。小表在本地复算同一合同。不是 PLINK、REGENIE 或 SAIGE，不接受基因型。",
    priceFen: 2500,
    priceMode: "per_run",
    priceCopy: creditsCopy(2500, "项目"),
    defaultCpus: 16,
    defaultMemMb: 32768,
    defaultTimeSec: 3600,
    defaultSamples: 1,
    requiresTianhe: "tianhe",
    domain: "genetics",
  },
  {
    id: "tumor-mut-pack-v1",
    name: "肿瘤突变解读套餐",
    description:
      "天河上汇总已给出的突变表（sample, gene, class）。不从 FASTQ/BAM 呼叫变异，不给用药建议。全基因组或外显子组 VCF 请提交 wgs-v1 / wes-v1。",
    priceFen: 4000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(4000, "样本"),
    defaultCpus: 1,
    defaultMemMb: 512,
    defaultTimeSec: 180,
    defaultSamples: 1,
    requiresTianhe: "local",
    domain: "cancer_biology",
  },
  {
    id: "longread-v1",
    name: "长读长组装与结构变异",
    description: "天河汇总已有 BAM、PAF 或结构变异表（条数、比对比例、SV 类型）。拒绝 FASTQ/FASTA 的 de novo 组装。",
    priceFen: 5000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(5000, "样本"),
    defaultCpus: 16,
    defaultMemMb: 65536,
    defaultTimeSec: 7200,
    defaultSamples: 1,
    requiresTianhe: "tianhe",
    domain: "genomics",
  },
];

function withSiblingRuntime(p: PipelineDef): PipelineDef {
  const meta = EXISTING_SKU_RUNTIME[p.id];
  const layerRole = p.layerRole ?? layerRoleOfSku(p.id);
  const gpuTier = p.gpuTier ?? gpuTierOfSku(p.id);
  const externalDeps = p.externalDeps ?? externalDepsOfSku(p.id);
  const base = meta
    ? {
        ...p,
        runtimeEnv: p.runtimeEnv ?? meta.runtimeEnv,
        installPhase: p.installPhase ?? meta.installPhase,
        fiSkillDir: p.fiSkillDir ?? meta.fiSkillDir,
        networkDeps: p.networkDeps ?? meta.networkDeps,
      }
    : p;
  return {
    ...base,
    ...(layerRole ? { layerRole } : {}),
    ...(gpuTier ? { gpuTier } : {}),
    ...(externalDeps ? { externalDeps } : {}),
  };
}

export const PIPELINES: PipelineDef[] = [
  ...CORE_PIPELINES,
  ...UPSTREAM_PROJECTS,
  ...INDEPENDENT_PROJECTS,
].map(withSiblingRuntime);

export const PIPELINE_DOMAIN: Record<string, BioAgentDomain> = Object.fromEntries(
  PIPELINES.map((p) => [p.id, p.domain]),
);

export const HUMAN_GENETICS_REFUSAL = "人源 WGS/WES 需人类遗传资源合规，平台暂不承接。";

export type PipelineMaturity = "demo" | "stub" | "local-fastq" | "hybrid" | "server";
export type PipelineCapabilityStatus = "live" | "configured" | "demo" | "stub" | "coming_soon";
export type PipelineEvidenceKind = "real_tool" | "generated_script" | "mock" | "template" | "external_agent";

const HYBRID_CHAIN_IDS = new Set([
  "ngs-analysis-v1",
  "bulk-bridge-v1",
  "spatial-neighbors-v1",
  "spatial-stats-v1",
  "spatial-domains-v1",
  "spatial-comm-v1",
  "spatial-deconv-v1",
  "sc-annotation-v1",
  "sc-cellagent-v1",
  "sc-foundation-v1",
  "st-agent-v1",
  "spatial-agent-v1",
  "tooluniverse-bus-v1",
  "tme-immune-v1",
  "biomni-v1",
  "plot-pro-v1",
  /** Wired OpenClaw hubs — hybrid maturity; formalUse=needs_env (sc-base), not stub. */
  "scrna-seq-v1",
  "spatial-tx-v1",
]);

/**
 * Pipelines that consume raw reads.
 *
 * Their batch script aborts with `no R1 FASTQ in <in>` when nothing usable was
 * staged, which used to happen AFTER the credits were frozen and the job was
 * already queued on Tianhe. Submit-time validation needs to know which
 * pipelines that applies to.
 */
export function pipelineRequiresFastqReads(id: string): boolean {
  return id === "bulk-rnaseq-fastq-v1";
}

export function pipelineMaturity(id: string): PipelineMaturity {
  if (id === "plot-agent-v1" || id === "bulk-rnaseq-v1") return "demo";
  if (id === "bulk-rnaseq-fastq-v1") return "local-fastq";
  if (isServerRealRunner(id)) return "server";
  if (HYBRID_CHAIN_IDS.has(id)) return "hybrid";
  return "stub";
}

/** Public capability state. This is intentionally stricter than catalog presence. */
export function pipelineCapabilityStatus(id: string): PipelineCapabilityStatus {
  if (isComingSoon(id)) return "coming_soon";
  // Only SKUs with a real runner today advertise as demo/configured. Unwired
  // hybrids used to say "configured" while still writing stub constants.
  if (!productionComputeWired(id)) return "stub";
  const maturity = pipelineMaturity(id);
  if (maturity === "server") return "live";
  if (maturity === "demo") return "demo";
  // Hybrid + former stubs are locally runnable (data-driven); surface as configured.
  if (maturity === "local-fastq" || maturity === "hybrid" || maturity === "stub") return "configured";
  return "configured";
}

export function pipelineEvidenceKind(id: string): PipelineEvidenceKind {
  if (pipelineCapabilityStatus(id) === "stub") return "template";
  if (pipelineCapabilityStatus(id) === "demo" || pipelineCapabilityStatus(id) === "live") return "real_tool";
  if (id === "biomni-v1") return "external_agent";
  if (id === "bulk-rnaseq-fastq-v1") return "real_tool";
  return "generated_script";
}

/** True only for SKUs that can complete a real billed run end-to-end today. */
export function pipelineIsBillable(id: string): boolean {
  return productionComputeWired(id);
}

/**
 * Legacy opt-in retained for tests that still set the flag. Catalog SKUs now
 * all share a data-driven local runner, so production no longer needs this to
 * submit ordinary analyses.
 */
export function stubProductionSubmissionAllowed(): boolean {
  return process.env.BIOMNI_ALLOW_STUB_PRODUCTION === "1";
}

/** User-facing list of SKUs that actually finish a real run today. */
export const USER_RUNNABLE_PIPELINE_IDS = [
  "plot-agent-v1",
  "bulk-rnaseq-v1",
  "bulk-rnaseq-fastq-v1",
  "biomni-v1",
] as const;

export function userRunnablePipelineLabel(): string {
  return USER_RUNNABLE_PIPELINE_IDS.map((id) => {
    try {
      return getPipeline(id).name;
    } catch {
      return id;
    }
  }).join("、");
}

/**
 * Remap a catalog / intent SKU onto a runnable path so chat and catalog picks
 * never strand the user on a placeholder. Everything unfinished → Biomni
 * multi-agent hub. plot-pro-v1 is catalogued and runs on Tianhe, so it is kept.
 */
export function userFacingPipelineId(id: string): string {
  // Keep the id so chat does not silently reroute a GPU/weight refusal onto Biomni.
  if (isGpuWeightSku(id)) return id;
  if (productionComputeWired(id)) return id;
  return "biomni-v1";
}

/**
 * SKUs that can finish confirm → run → download with a real local/gateway
 * path. The catalog local-analyze runners cover every registered pipeline.
 * Demo / FASTQ / Biomni stay
 * first-class; hybrid/stub maturities now also compute from inputs.
 */
export function productionComputeWired(id: string): boolean {
  // GPU SKUs have a real runner. formalUse stays needs_env: weights are not
  // vendored, and a missing program or device fails the job instead of billing
  // a placeholder. A completed run is billable; a refusal is not.
  try {
    getPipeline(id);
    return true;
  } catch {
    return false;
  }
}

/**
 * Fallback delivery acceptance for SKUs whose execution path is the stub or
 * gateway delivery assembler: both organizeStubDelivery (local stub runner)
 * and integrations/biomni/delivery.py (gateway) always write REPORT.md and
 * MANIFEST.tsv, so a completed job missing them produced nothing deliverable
 * and must not settle as a successful billed run. demo / local-fastq SKUs keep
 * their own (or no) acceptance — their runners do not assemble this envelope.
 */
export const DEFAULT_DELIVERY_ACCEPTANCE_OUTPUTS = ["REPORT.md", "MANIFEST.tsv"] as const;

export function requiredOutputsFor(id: string): string[] {
  const spec = getPipeline(id).deliverySpec;
  if (spec?.requiredOutputs?.length) return [...spec.requiredOutputs];
  const maturity = pipelineMaturity(id);
  if (maturity === "server") return ["REPORT.md", "task.log", "outputs.json"];
  if (maturity === "stub" || maturity === "hybrid") return [...DEFAULT_DELIVERY_ACCEPTANCE_OUTPUTS];
  return [];
}

export function pipelineRuntimePin(p: PipelineDef): {
  sifPath: string;
  moduleName: string;
  imageVersion: string;
  queue: string;
  script: string;
} {
  const imageVersion = p.imageVersion || "v1.0";
  if (isGpuWeightSku(p.id)) {
    const gpu = readTianheGpuQueue();
    return {
      sifPath: p.imageSif || `/home/bio_platform/images/${p.id}-${imageVersion}.sif`,
      moduleName: p.moduleName || "singularity",
      imageVersion,
      queue: gpu.queue || "local",
      script: tianheRunTaskScript(),
    };
  }
  return {
    sifPath: p.imageSif || `/home/bio_platform/images/${p.id}-${imageVersion}.sif`,
    moduleName: p.moduleName || "singularity",
    imageVersion,
    queue:
      p.defaultQueue ||
      (isHeavyTianheRunner(p.id) || hasTianheRunTask(p.id) ? "ft_test" : p.requiresTianhe === "local" ? "local" : "normal"),
    script:
      p.yhbatchScript ||
      (isHeavyTianheRunner(p.id) || hasTianheRunTask(p.id) ? tianheRunTaskScript() : "pipelines/submit_rna_seq.yhbatch.sh"),
  };
}

/** 真正未上线的条目。路线图分析已进入 PIPELINES，避免双列表。 */
export const COMING_SOON: ComingSoonDef[] = [];

export function getPipeline(id: string): PipelineDef {
  const p = PIPELINES.find((x) => x.id === id);
  if (!p) throw new Error(`unknown pipeline ${id}`);
  return p;
}

export function getComingSoon(id: string): ComingSoonDef | undefined {
  return COMING_SOON.find((x) => x.id === id);
}

export function isComingSoon(id: string): boolean {
  return Boolean(getComingSoon(id));
}

export function pipelinePriceFen(id: string, sampleCount: number, timeSec?: number): number {
  const p = getPipeline(id);
  if (p.priceMode === "per_sample") return p.priceFen * Math.max(1, sampleCount);
  if (p.priceMode === "per_hour") {
    const hours = Math.max(1, Math.ceil((timeSec ?? p.defaultTimeSec) / 3600));
    return p.priceFen * hours;
  }
  return p.priceFen;
}

export function inferSpecies(params?: Record<string, unknown> | null): "human" | "mouse" | "other" {
  const raw = String(params?.species ?? params?.organism ?? "human").toLowerCase().trim();
  if (/mouse|mice|小鼠|mus/.test(raw)) return "mouse";
  if (/rat|大鼠|rattus/.test(raw)) return "other";
  if (/human|homo|人源|人类|人$/.test(raw) || raw === "人") return "human";
  if (!raw || raw === "unknown") return "human";
  return "other";
}

export function comingSoonSubmissionMessage(id: string): string {
  const pipe = PIPELINES.find((item) => item.id === id);
  const name = pipe?.name || id;
  return `${name}（${id}）即将上线：该分析尚未接通真实计算，生产环境不会提交，也不会返回占位结果。`;
}

export function assertPipelineSubmittable(id: string, params?: Record<string, unknown> | null): PipelineDef {
  if (isComingSoon(id)) {
    throw new Error(`pipeline ${id} 即将上线，暂不可提交`);
  }
  // GPU SKUs stay submittable here. gpu-weight-ids does not stat weight files.
  // Server submit calls gpuWeightRefusal() and fails closed without a device,
  // a weight path, or an inference program.
  // Plot SKUs refuse a kind they cannot draw here, before any credit is frozen.
  if (isPlotPipeline(id)) resolvePlotKind(id, params?.kind);
  // wgs-v1 / wes-v1 pass this gate. Their runners fail closed instead of a
  // product ban.
  return getPipeline(id);
}

/**
 * BioMaster parity: "PLAN.yaml creation is invalid without SQLite route search
 * evidence (`selected_route_id`)" — a plan must be grounded in a resolvable
 * route, not hand-picked from memory.
 *
 * Biomni resolves routes from its own catalog registry rather than SQLite, so
 * the equivalent evidence is the catalog route that produced this pipeline plus
 * the intent that selected it. This gate fails closed when a plan carries neither
 * a resolvable pipeline route nor (optionally required) route provenance.
 */
export function assertPlanRouteEvidence(
  pipelineId: string,
  params?: Record<string, unknown> | null,
): PipelineDef {
  // The params argument is kept in the signature because callers pass the resolved request
  // through here; the route id is read from it by readRouteProvenance() when a
  // caller needs provenance. There is no optional "must have provenance" mode:
  // nothing ever required it, and the rejection copy described a plan draft that
  // no longer exists.
  void params;
  return getPipeline(pipelineId); // throws on an unknown route id
}

/** Route provenance carried on plan params, if any. */
export function readRouteProvenance(
  params?: Record<string, unknown> | null,
): { source: string; routeId: string } | null {
  if (!params) return null;
  const routeId = String(params.selectedRouteId ?? params.selected_route_id ?? params.pipelineId ?? "").trim();
  const source = String(params.routeSource ?? params.selectedRouteSource ?? "").trim();
  if (!routeId) return null;
  return { source: source || "catalog", routeId };
}

export function defaultPlanSteps(p: PipelineDef): string[] {
  if (p.id === "plot-agent-v1") return ["读取表格", "天河按坐标出 SVG", "回传 SVG"];
  if (p.id === "bulk-rnaseq-v1") {
    return ["读取 counts 与 metadata", "天河上 size-factor + Welch", "火山图与报告回传", "不跑 FASTQ 比对"];
  }
  if (p.id === "bulk-rnaseq-fastq-v1") {
    return [
      "FASTQ stage 进作业 in/",
      "天河 yhbatch：fastp → HISAT2 → featureCounts",
      "生产机不跑本地二进制或读段盘点",
      "取回 counts 与 task.log",
    ];
  }
  if (p.id === "biomni-v1") return ["Plan Agent 生成步骤", "确认后 Execute / Debug / Check"];
  if (p.id === "ngs-analysis-v1") {
    return ["识别峰表 / ATAC / miRNA / 甲基化 / WGS / WES", "WGS/WES 已呼叫 VCF 在这里汇总，FASTQ 走天河", "路由到已接通 runner", "生产机不改跑重表"];
  }
  if (p.id === "wgs-v1" || p.id === "wes-v1") {
    return ["FASTQ/BAM：BWA-MEM 或 BWA-MEM2 比对", "samtools 排序与索引", "GATK HaplotypeCaller，肿瘤/正常用 Mutect2", "已呼叫 VCF 只汇总；WES 用 BED 计算 on-target"];
  }
  if (p.id === "bulk-bridge-v1") {
    return ["读取 bulk 与单细胞参考", "deconv 或 trajblend", "写出比例表 / 过渡细胞表"];
  }
  if (p.id === "spatial-agent-v1") {
    return ["只调用已上线的空间专家", "质控、邻域、自相关、结构域、邻近通讯", "不调用 st-agent 或未接通反卷积", "回传编排清单"];
  }
  if (p.id === "infercnv-v1") return ["读取表达矩阵和基因座", "沿染色体滑动平均", "按均值标记 gain/loss", "请求 inferCNV 时失败"];
  if (p.id === "hic-v1") return ["读取已导出接触表或 TAD 表", "汇总并在有分组时做差异", "拒绝 FASTQ"];
  if (p.id === "scatac-multiome-v1") return ["读取已汇总的 peak×细胞表", "统计开放细胞数", "拒绝 FASTQ 与 Cell Ranger ARC"];
  if (p.id === "st-agent-v1") {
    return ["读取坐标与表达", "依次调用已上线的空间专家", "任一步缺失或失败则整单失败", "回传 workflow.tsv"];
  }
  if (p.id === "tme-immune-v1") {
    return ["读取表达矩阵", "离线免疫签名均值", "Cytotoxic 与 TAM 比较 hot/cold", "请求 CIBERSORTx 时失败"];
  }
  if (p.id === "sc-annotation-v1") {
    return ["读取计数矩阵与离线 marker 表", "按类型均值打分并取最高分", "缺 marker 或请求 CellTypist 时失败"];
  }
  if (p.id === "sc-cellagent-v1") {
    return ["读取计数矩阵", "调用已上线的 sc-annotation", "请求语言模型则失败", "回传 workflow.tsv"];
  }
  if (p.id === "sc-foundation-v1") {
    return ["检查 GPU 与 scGPT/scFoundation 权重", "本机不能加载 CUDA 时提交天河 GPU 分区", "调用真实嵌入或注释程序", "缺程序则拒绝，不写 Foundation-lite 标签"];
  }
  if (p.id === "protein-design-v1") {
    return ["检查 GPU 与 LigandMPNN/BindCraft 权重", "本机不能加载 CUDA 时提交天河 GPU 分区", "调用 LigandMPNN、BindCraft 或 ProteinMPNN", "缺程序则拒绝，不生成设计序列"];
  }
  if (p.id === "tooluniverse-bus-v1") {
    return ["读取 routes.tsv", "逐边调用已注册 runner", "缺凭证或未注册则整单失败", "回传 routes_result.tsv"];
  }
  if (p.id === "chipseq-v1") return ["读取 narrowPeak/BED", "汇总宽度与显著性", "可选对照区间重叠", "回传 peaks_summary.tsv"];
  if (p.id === "atac-bulk-v1") return ["读取 peak 计数与分组", "Welch + BH", "回传 accessibility_deg.tsv"];
  if (p.id === "mirna-seq-v1") return ["读取 miRNA 计数与分组", "Welch + BH", "回传 mirna_deg.tsv"];
  if (p.id === "methylation-v1") return ["读取 beta 与分组", "差异甲基化", "合并邻近显著 CpG", "回传 cpg_diff.tsv 与 dmr.tsv"];
  if (p.id === "chromatin-state-v1") return ["读取组蛋白信号表", "按列取最大", "回传 states.tsv"];
  if (p.id === "literature-search-v1") return ["读取查询词", "生产机只读 esearch 与 efetch", "网络失败则停止", "回传 papers.tsv"];
  if (p.id === "longread-v1") return ["读取 BAM、PAF 或 SV 表", "汇总比对或变异类型", "拒绝组装请求", "回传 alignment_summary.tsv 或 sv_summary.tsv"];
  if (p.id === "gwas-v1") return ["读取 summary statistics", "计算 lambda GC 与 5e-8 位点", "拒绝基因型调用", "回传 hits.tsv 与 gwas_qc.tsv"];
  if (p.id === "heritability-v1") return ["核对离线 LD score 表", "缺表则失败", "卡方对 LD score 做最小二乘", "回传 h2.tsv"];
  if (p.id === "protocols-lookup-v1") return ["读取查询词", "只查仓库内离线索引", "未命中或要求抓取则失败", "回传 protocols.tsv"];
  if (p.id === "structure-query-v1") return ["读取 query.tsv", "生产机只读 PDB 或 AlphaFold", "对接请求则失败", "回传 structures.tsv"];
  if (p.id === "pharmacology-admet-v1") return ["读取 query.tsv", "生产机只读 openFDA 不良事件或标签相互作用", "本地模型请求则失败", "回传 safety.tsv"];
  if (p.id === "fba-metabolic-v1") return ["读取小型 SBML", "有界线性规划", "解不出或超出上限则拒绝", "回传 fluxes.tsv"];
  if (p.id === "synbio-circuit-v1") return ["读取短 DNA", "统计 GC 与密码子", "拒绝 SBML 仿真与密码子优化"];
  if (p.id === "bioengineering-v1") return ["只接受短扩增子克隆", "复用编辑结局分类", "其他模式拒绝"];
  if (p.id === "lab-liquid-handler-v1") return ["读取 protocol.py", "ast 语法检查", "不执行、不连接硬件"];
  if (p.id === "pathology-image-v1") return ["读取小型 mask 或测量表", "计数与占比", "拒绝切片与权重"];
  if (p.id === "bioimaging-seg-v1") return ["确认 method=threshold", "读取不超过 64×64 的强度表", "按阈值标前景", "请求 nnU-Net 或配准时失败"];
  return ["核验输入与样本元数据", "执行分析", "写出报告与结果表", "回传交付包"];
}

export function catalogHonestyNote(id: string): string {
  if (id === "wgs-v1" || id === "wes-v1") return "天河 FASTQ/BAM 跑 BWA-MEM 或 BWA-MEM2、samtools、GATK；未点名且 GATK 缺失时胚系才用 bcftools。已呼叫 VCF 只汇总。缺工具或参考则失败，不返回占位位点";
  if (id === "bioimaging-seg-v1") return "仅 method=threshold 的 64×64 数值表；无 GPU 权重或请求 nnU-Net/配准时失败，不返回占位分割";
  if (id === "ngs-analysis-v1") return "路由到已接通的表级 NGS runner。WGS/WES 的已呼叫 VCF 在这里汇总，FASTQ 比对在天河；生产机不改跑重表";
  if (id === "bulk-rnaseq-fastq-v1") return "天河 yhbatch：fastp → HISAT2 → featureCounts；生产机不跑读段盘点";
  if (id === "scrna-seq-v1") {
    return "天河 yhbatch：表达矩阵 QC / PCA / k-means；FASTQ 与 Cell Ranger 不在本 SKU";
  }
  if (id === "spatial-tx-v1") {
    return "天河 yhbatch：spot QC 与坐标 kNN Moran；缺坐标失败；不是 Space Ranger";
  }
  if (id === "sc-annotation-v1") {
    return "天河 yhbatch：离线 marker 注释；请求 CellTypist / SingleR 时失败，不下载模型";
  }
  if (id === "sc-batch-v1") return "天河 yhbatch：按批次减均值；请求 Harmony / scVI 时失败";
  if (id === "spatial-neighbors-v1") return "天河 yhbatch：坐标 kNN；缺坐标失败；不是 Squidpy";
  if (id === "spatial-stats-v1") return "天河 yhbatch：Moran / Geary；缺坐标失败";
  if (id === "spatial-domains-v1") return "天河 yhbatch：表达 k-means；不是 SpaGCN";
  if (id === "spatial-comm-v1") return "天河 yhbatch：邻接类型上的配体受体乘积；不是 COMMOT";
  if (id === "spatial-agent-v1") return "天河上编排已上线的空间专家；不调用 st-agent，也不调用未接通的反卷积";
  if (id === "infercnv-v1") return "天河沿基因座做滑动平均；请求 inferCNV / R 时失败";
  if (id === "hic-v1") return "天河汇总已导出接触表和 TAD；拒绝 FASTQ";
  if (id === "scatac-multiome-v1") return "天河汇总已定量 peak×细胞表；不跑 Cell Ranger ARC";
  if (id === "sc-cellagent-v1") return "天河上只转发 sc-annotation；请求语言模型时失败（needs_env），不返回占位标签";
  if (id === "sc-foundation-v1" || id === "protein-design-v1") {
    return gpuWeightCatalogRefusal(id) || "";
  }
  if (id === "spatial-deconv-v1") return "天河 NNLS 签名投影；请求 RCTD / SPOTlight 时失败，不调用 spatial-r";
  if (id === "tooluniverse-bus-v1") return "按路由表调用已注册真实 SKU；缺凭证的边失败，不跳过；不是 Scanpy";
  if (id === "tme-immune-v1") return "离线免疫签名与 hot/cold；请求 CIBERSORTx 时失败，不返回假组成";
  if (id === "proteomics-v1") return "已搜库强度的差异丰度，在天河计算；不做谱图搜库";
  if (id === "chipseq-v1") return "天河汇总已调用 narrowPeak/BED 与可选重叠；不跑 MACS2，不比对 FASTQ";
  if (id === "atac-bulk-v1") return "天河对 peak 计数做差异可及性；不跑 MACS2 callpeak";
  if (id === "mirna-seq-v1") return "天河对 miRNA 计数做差异；不做短读比对";
  if (id === "methylation-v1") return "天河对 beta 值做差异甲基化并合并邻近位点；不跑 Bismark";
  if (id === "database-query-v1") return "UniProt、GEO、ClinVar 在生产机进程内只读查询；天河节点无外网。超时或 HTTP 4xx 失败，不写占位记录";
  if (id === "cancer-cnv-v1") return "天河汇总已有 segment 的 |log2|≥0.3 区间；不跑 ASCAT，不做 NMF";
  if (id === "enhancer-gene-v1") return "天河按 100 kb 距离连接增强子与基因；不是 ABC";
  if (id === "chromatin-state-v1") return "天河组蛋白信号列最大值；不是 ChromHMM";
  if (id === "literature-search-v1") return "PubMed E-utilities 在生产机进程内只读检索；天河节点无外网";
  if (id === "st-agent-v1") return "天河上串联已上线空间专家；缺一步即失败；不调用 spatial-r";
  if (id === "longread-v1") return "天河汇总已有 BAM/PAF 或结构变异表；拒绝 de novo 组装";
  if (id === "gwas-v1") return "天河或本地对 summary statistics 做表级质控；不是全基因组关联调用器";
  if (id === "heritability-v1") return "仅在离线 LD score 表齐全时做表级回归；缺分数即失败，不下载参考 LD";
  if (id === "protocols-lookup-v1") return "只检索仓库内离线方案索引；未命中或要求抓取网站时失败";
  if (id === "structure-query-v1") return "PDB 与 AlphaFold 在生产机进程内只读查询；天河节点无外网，对接引擎不在节点上";
  if (id === "pharmacology-admet-v1") return "openFDA 在生产机进程内只读查询；天河节点无外网，本地 ADMET 模型未安装";
  if (id === "fba-metabolic-v1") return "天河上解小型 SBML 线性规划；更大模型、速率规则或求解失败时拒绝";
  if (id === "synbio-circuit-v1") return "短 DNA 的 GC 与密码子计数；不做优化，不仿真回路";
  if (id === "bioengineering-v1") return "只复用短扩增子编辑结局；其他生物工程模式拒绝";
  if (id === "lab-liquid-handler-v1") return "只检查 Python 语法；不执行脚本，不连接硬件";
  if (id === "pathology-image-v1") return "小型 mask 或测量表计数；不读全切片，不加载权重";
  if (isHeavyTianheRunner(id)) return "天河计算节点上的真实统计；生产机约 1.9 GB，只编排和取回";
  if (pipelineMaturity(id) === "server") return "天河上的真实统计；本地适配器仍可在小输入上复算，超过规模上限会拒绝";
  if (id === "plot-agent-v1" || id === "bulk-rnaseq-v1") return "演示分析，计算在天河";
  if (pipelineMaturity(id) === "demo") return "演示分析，非超算";
  if (pipelineMaturity(id) === "hybrid") return "混合编排 / 专家节点（本地数据驱动）";
  return "本地数据驱动分析（上传或演示输入）";
}

export function catalogListItems(opts?: { includeComingSoon?: boolean; runnableOnly?: boolean }) {
  const live = PIPELINES.map((p) => {
    const runnable = productionComputeWired(p.id);
    return {
      id: p.id,
      name: p.name,
      description: `${p.description} · ${p.priceCopy} · ${catalogHonestyNote(p.id)}`,
      // Reuse comingSoon UX for unwired placeholders so users cannot click into
      // a dead-end draft. Opt-in stub mode still lists them as pickable.
      comingSoon: !runnable && !stubProductionSubmissionAllowed(),
      priceCopy: runnable ? p.priceCopy : `${p.priceCopy} · 暂未开放`,
      domain: p.domain,
      maturity: pipelineMaturity(p.id),
      capabilityStatus: pipelineCapabilityStatus(p.id),
      evidenceKind: pipelineEvidenceKind(p.id),
      billable: pipelineIsBillable(p.id),
      runnable,
      formalUse: formalUseOfSku(p.id),
      needs: formalNeedsOfSku(p.id),
    };
  });
  const filtered = opts?.runnableOnly ? live.filter((p) => p.runnable) : live;
  if (!opts?.includeComingSoon) return filtered;
  return [
    ...filtered,
    ...COMING_SOON.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description || p.price,
      comingSoon: true as const,
      priceCopy: p.price,
      domain: p.domain,
      maturity: "stub" as const,
      capabilityStatus: "coming_soon" as const,
      evidenceKind: "template" as const,
      billable: false as const,
      runnable: false as const,
      formalUse: "stub" as const,
      needs: [] as string[],
    })),
  ];
}
