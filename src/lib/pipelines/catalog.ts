import { BULK_RNASEQ_PER_SAMPLE_FEN, PLOT_PRICE_FEN } from "@/lib/money";

export type PipelineId = "bulk-rnaseq-v1" | "plot-agent-v1";

export type ParamTemplate = {
  id: string;
  label: string;
  aliases: string[];
  defaults: Record<string, unknown>;
  sampleCount?: number;
};

export type PipelineDef = {
  id: PipelineId;
  name: string;
  description: string;
  priceFen: number;
  priceMode: "per_sample" | "per_run";
  defaultCpus: number;
  defaultMemMb: number;
  defaultTimeSec: number;
  aliases: string[];
  keywords: string[];
  steps: string[];
  paramTemplates: ParamTemplate[];
  comingSoon?: boolean;
};

export type ComingSoonDef = {
  id: string;
  name: string;
  price: string;
  aliases: string[];
  keywords: string[];
  refusal: string;
};

export const PIPELINES: PipelineDef[] = [
  {
    id: "plot-agent-v1",
    name: "Plot Agent 科研画图",
    description: "本地禁网沙箱出图（火山图 / PCA / 柱状图），按次计费",
    priceFen: PLOT_PRICE_FEN,
    priceMode: "per_run",
    defaultCpus: 1,
    defaultMemMb: 2048,
    defaultTimeSec: 120,
    aliases: ["plot", "画图", "画一张", "科研画图", "出图", "可视化"],
    keywords: ["火山图", "volcano", "pca", "柱状图", "bar", "svg", "禁网"],
    steps: ["读取表格", "禁网沙箱出图", "回传 SVG"],
    paramTemplates: [
      {
        id: "volcano",
        label: "火山图",
        aliases: ["火山", "volcano", "差异图"],
        defaults: { kind: "volcano" },
        sampleCount: 1,
      },
      {
        id: "pca",
        label: "PCA 概览",
        aliases: ["pca", "主成分"],
        defaults: { kind: "pca" },
        sampleCount: 1,
      },
      {
        id: "bar",
        label: "柱状图",
        aliases: ["柱状", "bar", "柱图"],
        defaults: { kind: "bar" },
        sampleCount: 1,
      },
    ],
  },
  {
    id: "bulk-rnaseq-v1",
    name: "Bulk RNA-Seq 标准分析",
    description: "首期支持 counts 矩阵直入差异分析；完整 fastp/HISAT2 模板留给天河适配器",
    priceFen: BULK_RNASEQ_PER_SAMPLE_FEN,
    priceMode: "per_sample",
    defaultCpus: 4,
    defaultMemMb: 8192,
    defaultTimeSec: 600,
    aliases: ["bulk rna-seq", "bulk rnaseq", "rna-seq", "rnaseq", "转录组", "差异分析", "deseq"],
    keywords: ["counts", "表达矩阵", "fastq", "hisat", "deg", "padj", "log2fc"],
    steps: ["质控（演示跳过 FASTQ）", "比对（演示跳过，天河模板已预留）", "counts → 差异分析", "火山图与报告回传"],
    paramTemplates: [
      {
        id: "mouse-default",
        label: "小鼠默认",
        aliases: ["小鼠", "mouse", "mus musculus"],
        defaults: { species: "mouse", treatGroup: "treat", ctrlGroup: "ctrl" },
        sampleCount: 6,
      },
      {
        id: "arabidopsis-default",
        label: "拟南芥默认",
        aliases: ["拟南芥", "arabidopsis", "tair"],
        defaults: { species: "arabidopsis", treatGroup: "treat", ctrlGroup: "ctrl" },
        sampleCount: 6,
      },
      {
        id: "zebrafish-default",
        label: "斑马鱼默认",
        aliases: ["斑马鱼", "zebrafish", "danio"],
        defaults: { species: "zebrafish", treatGroup: "treat", ctrlGroup: "ctrl" },
        sampleCount: 6,
      },
      {
        id: "rat-default",
        label: "大鼠默认",
        aliases: ["大鼠", "rat", "rattus"],
        defaults: { species: "rat", treatGroup: "treat", ctrlGroup: "ctrl" },
        sampleCount: 6,
      },
    ],
  },
];

export const COMING_SOON: ComingSoonDef[] = [
  {
    id: "scrna-seq-v1",
    name: "单细胞 RNA-Seq",
    price: "¥15–30 / 样本",
    aliases: ["单细胞", "scrna", "scRNA-seq", "10x", "10x genomics"],
    keywords: ["cellranger", "seurat", "scanpy", "单细胞转录组"],
    refusal: "单细胞 RNA-Seq 即将上线，首期不开放提交。可先使用 Bulk RNA-Seq 或 Plot Agent。",
  },
  {
    id: "wgs-v1",
    name: "WGS 重测序",
    price: "合规完成后开放",
    aliases: ["wgs", "wes", "全基因组", "外显子组", "重测序", "人源 wgs", "人类全基因组"],
    keywords: ["human genome", "人类遗传资源", "wgs", "wes"],
    refusal: "人源 WGS/WES 需人类遗传资源合规，本平台暂不承接。请改用小鼠等模式生物的 Bulk RNA-Seq 或画图。",
  },
  {
    id: "sandbox-96",
    name: "96 核交互沙箱",
    price: "即将上线",
    aliases: ["96核", "96 核", "租用核", "交互沙箱"],
    keywords: ["租核", "96 core", "交互式"],
    refusal: "96 核交互租用即将上线。首期仅开放 Plot 禁网沙箱与 Bulk RNA-Seq，且须确认计划后才调度。",
  },
];

export function getPipeline(id: string): PipelineDef {
  const p = PIPELINES.find((x) => x.id === id);
  if (!p) throw new Error(`unknown pipeline ${id}`);
  return p;
}

export function pipelinePriceFen(id: string, sampleCount: number): number {
  const p = getPipeline(id);
  return p.priceMode === "per_sample" ? p.priceFen * Math.max(1, sampleCount) : p.priceFen;
}

export function isOpenPipelineId(id: string): id is PipelineId {
  return PIPELINES.some((p) => p.id === id);
}
