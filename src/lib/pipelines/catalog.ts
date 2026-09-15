import { BULK_RNASEQ_PER_SAMPLE_FEN, PLOT_PRICE_FEN } from "@/lib/money";

export type PipelineId = "bulk-rnaseq-v1" | "plot-agent-v1";

export type PipelineDef = {
  id: PipelineId;
  name: string;
  description: string;
  priceFen: number;
  priceMode: "per_sample" | "per_run";
  defaultCpus: number;
  defaultMemMb: number;
  defaultTimeSec: number;
  comingSoon?: boolean;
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
  },
];

export type ComingSoonDef = {
  id: string;
  name: string;
  price: string;
  refusal: string;
  aliases: string[];
  keywords: string[];
};

export const COMING_SOON: ComingSoonDef[] = [
  {
    id: "scrna-seq-v1",
    name: "单细胞 RNA-Seq",
    price: "¥15–30 / 样本",
    refusal: "单细胞 RNA-Seq 首期未开放，不能按 Bulk RNA-Seq 提交或计费。",
    aliases: ["单细胞", "scRNA", "scRNA-seq", "10x"],
    keywords: ["单细胞转录组", "scrna"],
  },
  {
    id: "wgs-v1",
    name: "WGS 重测序",
    price: "合规完成后开放",
    refusal: "人源 WGS/WES 需人类遗传资源合规，平台暂不承接。",
    aliases: ["WGS", "WES", "全基因组", "外显子组"],
    keywords: ["人类遗传资源", "人源重测序"],
  },
  {
    id: "sandbox-96",
    name: "96 核交互沙箱",
    price: "即将上线",
    refusal: "96 核交互沙箱即将上线，当前不可租用或提交。",
    aliases: ["96核", "96 核"],
    keywords: ["租核", "交互沙箱"],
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
