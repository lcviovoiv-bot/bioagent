import { BULK_RNASEQ_PER_SAMPLE_FEN, PLOT_PRICE_FEN } from "@/lib/money";

export type TianheRequirement = "tianhe" | "local" | "hybrid";
export type PipelinePhase = "P0" | "P1" | "P2" | "P3";
export type PriceMode = "per_sample" | "per_run" | "per_hour";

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
  phase: PipelinePhase;
};

export type ComingSoonDef = {
  id: string;
  name: string;
  price: string;
  requiresTianhe: TianheRequirement;
  description?: string;
  phase?: PipelinePhase;
};

export function creditsCopy(priceFen: number, unit: string): string {
  const n = priceFen / 100;
  const amount = Number.isInteger(n) ? String(n) : n.toFixed(2);
  return `${amount} 积分 / ${unit}`;
}

export const PIPELINES: PipelineDef[] = [
  {
    id: "plot-agent-v1",
    name: "Plot Agent 科研画图",
    description: "禁网沙箱出图（火山图 / PCA / 柱状图），按次计费",
    priceFen: PLOT_PRICE_FEN,
    priceMode: "per_run",
    priceCopy: creditsCopy(PLOT_PRICE_FEN, "次"),
    defaultCpus: 1,
    defaultMemMb: 2048,
    defaultTimeSec: 120,
    defaultSamples: 1,
    requiresTianhe: "local",
    phase: "P0",
  },
  {
    id: "bulk-rnaseq-v1",
    name: "Bulk RNA-Seq 标准分析",
    description: "支持 counts 矩阵直入差异分析；完整 fastp/HISAT2 比对模板预留",
    priceFen: BULK_RNASEQ_PER_SAMPLE_FEN,
    priceMode: "per_sample",
    priceCopy: creditsCopy(BULK_RNASEQ_PER_SAMPLE_FEN, "样本"),
    defaultCpus: 4,
    defaultMemMb: 8192,
    defaultTimeSec: 600,
    defaultSamples: 6,
    requiresTianhe: "local",
    phase: "P0",
  },
  {
    id: "scrna-seq-v1",
    name: "单细胞 RNA-Seq 标准",
    description: "Cell Ranger / Scanpy 风格质控聚类占位；按样本计费，复杂项目可按细胞数阶梯上调",
    priceFen: 2000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(2000, "样本"),
    defaultCpus: 8,
    defaultMemMb: 32768,
    defaultTimeSec: 1800,
    defaultSamples: 4,
    requiresTianhe: "hybrid",
    phase: "P1",
  },
  {
    id: "enrichment-v1",
    name: "GO/KEGG/Reactome 富集",
    description: "差异基因列表富集占位，返回通路表与简图",
    priceFen: 150,
    priceMode: "per_run",
    priceCopy: creditsCopy(150, "次"),
    defaultCpus: 2,
    defaultMemMb: 4096,
    defaultTimeSec: 180,
    defaultSamples: 1,
    requiresTianhe: "local",
    phase: "P1",
  },
  {
    id: "plot-pro-v1",
    name: "发表级图版扩展",
    description: "在 Plot Agent 基础上补齐组图、配色与图注占位",
    priceFen: 80,
    priceMode: "per_run",
    priceCopy: creditsCopy(80, "次"),
    defaultCpus: 1,
    defaultMemMb: 2048,
    defaultTimeSec: 180,
    defaultSamples: 1,
    requiresTianhe: "local",
    phase: "P1",
  },
  {
    id: "chipseq-v1",
    name: "ChIP-Seq / CUT&Tag",
    description: "peak 调用与注释占位；FASTQ 比对模板预留",
    priceFen: 1000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(1000, "样本"),
    defaultCpus: 8,
    defaultMemMb: 16384,
    defaultTimeSec: 2400,
    defaultSamples: 4,
    requiresTianhe: "tianhe",
    phase: "P1",
  },
  {
    id: "atac-bulk-v1",
    name: "ATAC-Seq (bulk)",
    description: "peak / 开放染色质占位，比对与峰调用模板预留",
    priceFen: 1000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(1000, "样本"),
    defaultCpus: 8,
    defaultMemMb: 16384,
    defaultTimeSec: 2400,
    defaultSamples: 4,
    requiresTianhe: "tianhe",
    phase: "P1",
  },
  {
    id: "mirna-seq-v1",
    name: "小 RNA / miRNA-Seq",
    description: "miRNA 定量与差异占位，短读比对模板预留",
    priceFen: 650,
    priceMode: "per_sample",
    priceCopy: creditsCopy(650, "样本"),
    defaultCpus: 4,
    defaultMemMb: 8192,
    defaultTimeSec: 1200,
    defaultSamples: 6,
    requiresTianhe: "tianhe",
    phase: "P1",
  },
  {
    id: "bulk-rnaseq-fastq-v1",
    name: "Bulk RNA-Seq 全流程 FASTQ",
    description: "在 counts 价基础上叠加质控比对（+2–4 积分 / 样本 + 核时）；本期模板占位交付",
    priceFen: 900,
    priceMode: "per_sample",
    priceCopy: creditsCopy(900, "样本"),
    defaultCpus: 8,
    defaultMemMb: 16384,
    defaultTimeSec: 3600,
    defaultSamples: 6,
    requiresTianhe: "tianhe",
    phase: "P1",
  },
  {
    id: "spatial-tx-v1",
    name: "空间转录组",
    description: "Visium / Stereo-seq 切片级占位分析，空间配准模板预留",
    priceFen: 6000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(6000, "切片"),
    defaultCpus: 16,
    defaultMemMb: 65536,
    defaultTimeSec: 3600,
    defaultSamples: 1,
    requiresTianhe: "tianhe",
    phase: "P2",
  },
  {
    id: "scatac-multiome-v1",
    name: "scATAC / Multiome",
    description: "单细胞染色质 / 多组学联用占位，细胞级峰调用模板预留",
    priceFen: 3500,
    priceMode: "per_sample",
    priceCopy: creditsCopy(3500, "样本"),
    defaultCpus: 16,
    defaultMemMb: 65536,
    defaultTimeSec: 3600,
    defaultSamples: 2,
    requiresTianhe: "tianhe",
    phase: "P2",
  },
  {
    id: "trajectory-v1",
    name: "轨迹 / RNA velocity",
    description: "拟时序与 RNA velocity 占位，可接单细胞上游结果",
    priceFen: 1200,
    priceMode: "per_run",
    priceCopy: creditsCopy(1200, "项目"),
    defaultCpus: 4,
    defaultMemMb: 16384,
    defaultTimeSec: 1200,
    defaultSamples: 1,
    requiresTianhe: "hybrid",
    phase: "P2",
  },
  {
    id: "cell-comm-v1",
    name: "细胞通讯",
    description: "配体-受体 / CellChat 风格占位",
    priceFen: 800,
    priceMode: "per_run",
    priceCopy: creditsCopy(800, "项目"),
    defaultCpus: 4,
    defaultMemMb: 8192,
    defaultTimeSec: 900,
    defaultSamples: 1,
    requiresTianhe: "hybrid",
    phase: "P2",
  },
  {
    id: "tcr-bcr-v1",
    name: "TCR/BCR 组库",
    description: "免疫组库克隆型统计占位",
    priceFen: 1500,
    priceMode: "per_sample",
    priceCopy: creditsCopy(1500, "样本"),
    defaultCpus: 4,
    defaultMemMb: 8192,
    defaultTimeSec: 1200,
    defaultSamples: 4,
    requiresTianhe: "hybrid",
    phase: "P2",
  },
  {
    id: "wes-v1",
    name: "WES 重测序",
    description: "外显子变异检测占位",
    priceFen: 3000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(3000, "样本"),
    defaultCpus: 16,
    defaultMemMb: 32768,
    defaultTimeSec: 3600,
    defaultSamples: 2,
    requiresTianhe: "tianhe",
    phase: "P2",
  },
  {
    id: "wgs-v1",
    name: "WGS 重测序",
    description: "全基因组重测序占位",
    priceFen: 8000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(8000, "样本"),
    defaultCpus: 16,
    defaultMemMb: 65536,
    defaultTimeSec: 7200,
    defaultSamples: 1,
    requiresTianhe: "tianhe",
    phase: "P2",
  },
  {
    id: "metagenome-v1",
    name: "宏基因组",
    description: "物种组成与功能注释占位，组装模板预留",
    priceFen: 2500,
    priceMode: "per_sample",
    priceCopy: creditsCopy(2500, "样本"),
    defaultCpus: 16,
    defaultMemMb: 32768,
    defaultTimeSec: 3600,
    defaultSamples: 4,
    requiresTianhe: "tianhe",
    phase: "P2",
  },
  {
    id: "hic-v1",
    name: "Hi-C",
    description: "染色质构象接触矩阵占位，比对与矩阵构建模板预留",
    priceFen: 4500,
    priceMode: "per_sample",
    priceCopy: creditsCopy(4500, "样本"),
    defaultCpus: 16,
    defaultMemMb: 65536,
    defaultTimeSec: 7200,
    defaultSamples: 2,
    requiresTianhe: "tianhe",
    phase: "P2",
  },
  {
    id: "methylation-v1",
    name: "RRBS/WGBS",
    description: "甲基化位点与差异占位，比对模板预留",
    priceFen: 2500,
    priceMode: "per_sample",
    priceCopy: creditsCopy(2500, "样本"),
    defaultCpus: 8,
    defaultMemMb: 32768,
    defaultTimeSec: 3600,
    defaultSamples: 4,
    requiresTianhe: "tianhe",
    phase: "P2",
  },
  {
    id: "sandbox-96",
    name: "96 核交互沙箱",
    description: "按时租用 96 核交互环境占位，不跑具体 assay 科学流程",
    priceFen: 2000,
    priceMode: "per_hour",
    priceCopy: creditsCopy(2000, "小时"),
    defaultCpus: 96,
    defaultMemMb: 262144,
    defaultTimeSec: 3600,
    defaultSamples: 1,
    requiresTianhe: "tianhe",
    phase: "P2",
  },
  {
    id: "perturb-seq-v1",
    name: "Perturb-seq / CRISPR 筛选",
    description: "扰动-表型单细胞筛选占位，细胞级定量模板预留",
    priceFen: 5000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(5000, "样本"),
    defaultCpus: 16,
    defaultMemMb: 65536,
    defaultTimeSec: 3600,
    defaultSamples: 2,
    requiresTianhe: "tianhe",
    phase: "P3",
  },
  {
    id: "proteomics-v1",
    name: "蛋白质组学",
    description: "搜库定量与差异占位",
    priceFen: 2000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(2000, "样本"),
    defaultCpus: 8,
    defaultMemMb: 16384,
    defaultTimeSec: 1800,
    defaultSamples: 6,
    requiresTianhe: "hybrid",
    phase: "P3",
  },
  {
    id: "structure-query-v1",
    name: "结构查询 / 分子对接",
    description: "结构检索与对接占位",
    priceFen: 500,
    priceMode: "per_run",
    priceCopy: creditsCopy(500, "次"),
    defaultCpus: 4,
    defaultMemMb: 8192,
    defaultTimeSec: 600,
    defaultSamples: 1,
    requiresTianhe: "local",
    phase: "P3",
  },
  {
    id: "multiomics-grn-v1",
    name: "多组学调控网络",
    description: "多组学整合与 GRN 推断占位",
    priceFen: 3000,
    priceMode: "per_run",
    priceCopy: creditsCopy(3000, "项目"),
    defaultCpus: 8,
    defaultMemMb: 32768,
    defaultTimeSec: 2400,
    defaultSamples: 1,
    requiresTianhe: "hybrid",
    phase: "P3",
  },
  {
    id: "gwas-v1",
    name: "GWAS 关联分析",
    description: "关联扫描占位",
    priceFen: 2500,
    priceMode: "per_run",
    priceCopy: creditsCopy(2500, "项目"),
    defaultCpus: 16,
    defaultMemMb: 32768,
    defaultTimeSec: 3600,
    defaultSamples: 1,
    requiresTianhe: "tianhe",
    phase: "P3",
  },
  {
    id: "tumor-mut-pack-v1",
    name: "肿瘤突变解读套餐",
    description: "体细胞突变注释与药物提示占位",
    priceFen: 4000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(4000, "样本"),
    defaultCpus: 8,
    defaultMemMb: 16384,
    defaultTimeSec: 2400,
    defaultSamples: 1,
    requiresTianhe: "tianhe",
    phase: "P3",
  },
  {
    id: "longread-v1",
    name: "长读长组装与结构变异",
    description: "ONT / PacBio 组装与 SV 占位",
    priceFen: 5000,
    priceMode: "per_sample",
    priceCopy: creditsCopy(5000, "样本"),
    defaultCpus: 16,
    defaultMemMb: 65536,
    defaultTimeSec: 7200,
    defaultSamples: 1,
    requiresTianhe: "tianhe",
    phase: "P3",
  },
];

/** 真正未上线的条目。路线图分析已进入 PIPELINES，避免双列表。 */
export const COMING_SOON: ComingSoonDef[] = [];

export const PHASE_LABEL: Record<PipelinePhase, string> = {
  P0: "已开放",
  P1: "P1 标准分析",
  P2: "P2 进阶组学",
  P3: "P3 探索分析",
};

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

export function assertPipelineSubmittable(id: string, _params?: Record<string, unknown> | null): PipelineDef {
  if (isComingSoon(id)) {
    throw new Error(`pipeline ${id} 即将上线，暂不可提交`);
  }
  return getPipeline(id);
}

export function defaultPlanSteps(p: PipelineDef): string[] {
  if (p.id === "plot-agent-v1") return ["读取表格", "禁网沙箱出图", "回传 SVG"];
  if (p.id === "bulk-rnaseq-v1") {
    return ["质控（演示跳过 FASTQ）", "比对（演示跳过）", "counts → 差异分析", "火山图与报告回传"];
  }
  return ["核验输入与样本元数据", "执行分析", "写出报告与结果表", "回传交付包"];
}

export function catalogListItems(opts?: { includeComingSoon?: boolean }) {
  const live = PIPELINES.map((p) => ({
    id: p.id,
    name: p.name,
    description: `${p.description} · ${p.priceCopy}`,
    comingSoon: false as const,
    priceCopy: p.priceCopy,
    phase: p.phase,
  }));
  if (!opts?.includeComingSoon) return live;
  return [
    ...live,
    ...COMING_SOON.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description || p.price,
      comingSoon: true as const,
      priceCopy: p.price,
      phase: p.phase,
    })),
  ];
}
