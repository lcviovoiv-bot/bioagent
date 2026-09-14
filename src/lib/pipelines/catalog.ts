import { BULK_RNASEQ_PER_SAMPLE_FEN, PLOT_PRICE_FEN, BIOMASTER_PRICE_FEN } from "@/lib/money";

export type PipelineId = "bulk-rnaseq-v1" | "plot-agent-v1" | "biomaster-v1";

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
  {
    id: "biomaster-v1",
    name: "BioMaster 多智能体分析",
    description: "ai4nucleome Plan / Execute / Debug / Check（Patterns 论文实现）",
    priceFen: BIOMASTER_PRICE_FEN,
    priceMode: "per_run",
    defaultCpus: 8,
    defaultMemMb: 16384,
    defaultTimeSec: 3600,
  },
];

export const COMING_SOON = [
  { id: "sandbox-96", name: "96 核交互沙箱", price: "即将上线" },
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
