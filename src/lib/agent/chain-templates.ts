import type { ChainLayer } from "@/lib/pipelines/analysis-chain";
import { SPATIAL_PIPELINE_ORDER } from "@/lib/pipelines/analysis-chain";

/** One node in a template-bound multi-skill chain (FI SKU + user-visible label). */
export type ChainTemplateStep = {
  sku: string;
  fiDir?: string;
  skillAlias?: string;
  label: string;
  layer: ChainLayer;
  phase: number;
  /** Spatial hub sub-step id when reusing spatial-tx-v1. */
  spatialStep?: string;
};

export type ChainTemplate = {
  id: string;
  name: string;
  primarySku: string;
  patterns: RegExp[];
  steps: ChainTemplateStep[];
};

/** scrna-seq-v1 hub phases mapped to explicit catalog SKUs where applicable. */
export const SCRNA_PIPELINE_STEPS: ChainTemplateStep[] = [
  {
    sku: "scrna-seq-v1",
    fiDir: "single-cell-rna-qc",
    skillAlias: "openclaw-single-cell-rna-qc",
    label: "单细胞 QC",
    layer: "single_cell",
    phase: 1,
    spatialStep: "qc",
  },
  {
    sku: "scrna-seq-v1",
    fiDir: "single-preprocessing",
    skillAlias: "openclaw-single-preprocessing",
    label: "单细胞预处理",
    layer: "single_cell",
    phase: 1,
    spatialStep: "preprocess",
  },
  {
    sku: "scrna-seq-v1",
    fiDir: "single-clustering",
    skillAlias: "openclaw-single-clustering",
    label: "聚类",
    layer: "single_cell",
    phase: 1,
    spatialStep: "cluster",
  },
  {
    sku: "sc-annotation-v1",
    fiDir: "bio-single-cell-cell-annotation",
    skillAlias: "openclaw-single-annotation",
    label: "细胞注释",
    layer: "single_cell",
    phase: 2,
  },
];

function spatialOrderSteps(): ChainTemplateStep[] {
  const labels: Record<string, string> = {
    io: "空间数据导入",
    preprocessing: "空间预处理与 QC",
    neighbors: "空间邻域图",
    statistics: "空间统计",
    domains: "空间结构域",
    visualization: "空间可视化",
    communication: "空间细胞通讯",
  };
  return SPATIAL_PIPELINE_ORDER.map((s) => ({
    sku: s.sku,
    fiDir: s.fiDir,
    label: labels[s.step] || s.step,
    layer: "spatial" as ChainLayer,
    phase: s.step === "communication" ? 2 : 1,
    spatialStep: s.step,
  }));
}

/**
 * Canonical lung spatial TME demo — user's 10-step narrative bound to FI SKUs.
 * Order: io → QC → deconv → domains → neighbors → stats → comm → annotation → TME/biomarker → viz.
 */
export const LUNG_CANCER_TME_DEMO_STEPS: ChainTemplateStep[] = [
  {
    sku: "spatial-tx-v1",
    fiDir: "bio-spatial-transcriptomics-spatial-data-io",
    skillAlias: "openclaw-spatial-data-io",
    label: "空间数据导入",
    layer: "spatial",
    phase: 1,
    spatialStep: "io",
  },
  {
    sku: "spatial-tx-v1",
    fiDir: "bio-spatial-transcriptomics-spatial-preprocessing",
    skillAlias: "openclaw-spatial-preprocessing",
    label: "空间质控与预处理",
    layer: "spatial",
    phase: 1,
    spatialStep: "preprocessing",
  },
  {
    sku: "spatial-deconv-v1",
    fiDir: "bio-spatial-transcriptomics-spatial-deconvolution",
    skillAlias: "openclaw-spatial-deconvolution",
    label: "空间反卷积",
    layer: "single_to_spatial",
    phase: 2,
  },
  {
    sku: "spatial-domains-v1",
    fiDir: "bio-spatial-transcriptomics-spatial-domains",
    skillAlias: "openclaw-spatial-domains",
    label: "空间结构域",
    layer: "spatial",
    phase: 2,
    spatialStep: "domains",
  },
  {
    sku: "spatial-neighbors-v1",
    fiDir: "bio-spatial-transcriptomics-spatial-neighbors",
    skillAlias: "openclaw-spatial-neighbors",
    label: "空间邻域",
    layer: "spatial",
    phase: 1,
    spatialStep: "neighbors",
  },
  {
    sku: "spatial-stats-v1",
    fiDir: "bio-spatial-transcriptomics-spatial-statistics",
    skillAlias: "openclaw-spatial-statistics",
    label: "空间统计 QC",
    layer: "spatial",
    phase: 1,
    spatialStep: "statistics",
  },
  {
    sku: "spatial-comm-v1",
    fiDir: "bio-spatial-transcriptomics-spatial-communication",
    skillAlias: "openclaw-spatial-communication",
    label: "空间细胞通讯",
    layer: "spatial",
    phase: 2,
    spatialStep: "communication",
  },
  {
    sku: "sc-annotation-v1",
    fiDir: "bio-single-cell-cell-annotation",
    skillAlias: "openclaw-single-annotation",
    label: "单细胞注释",
    layer: "single_cell",
    phase: 2,
  },
  {
    sku: "tme-immune-v1",
    fiDir: "tme-immune-profiling-agent",
    skillAlias: "openclaw-tme-immune-profiling-agent",
    label: "TME 免疫微环境刻画",
    layer: "tme",
    phase: 6,
  },
  {
    sku: "tme-immune-v1",
    fiDir: "tme-immune-profiling-agent",
    label: "潜在生物标志物筛选",
    layer: "tme",
    phase: 6,
    spatialStep: "biomarker",
  },
  {
    sku: "plot-pro-v1",
    fiDir: "bio-spatial-transcriptomics-spatial-visualization",
    skillAlias: "openclaw-spatial-visualization",
    label: "结果可视化",
    layer: "spatial",
    phase: 1,
    spatialStep: "visualization",
  },
];

export const CHAIN_TEMPLATES: ChainTemplate[] = [
  {
    id: "lung-cancer-tme-demo",
    name: "肺癌空间单细胞 TME 标志物链",
    primarySku: "tme-immune-v1",
    patterns: [
      /肺癌.*(空间|spatial|单细胞|scrna|tme|微环境|免疫|标志物)/i,
      /(空间|spatial).*(肺癌|lung|nsclc).*(微环境|tme|免疫|标志物|biomarker)/i,
      /(免疫抑制|免疫微环境).*(空间|spatial|肺癌)/i,
    ],
    steps: LUNG_CANCER_TME_DEMO_STEPS,
  },
  {
    id: "spatial-tme",
    name: "空间转录组 + TME 分析链",
    primarySku: "tme-immune-v1",
    patterns: [
      /(空间|spatial|visium|stereo).*(tme|微环境|免疫|标志物|biomarker)/i,
      /(tme|肿瘤微环境|免疫刻画).*(空间|spatial)/i,
    ],
    steps: [
      ...spatialOrderSteps().slice(0, 5),
      {
        sku: "spatial-deconv-v1",
        fiDir: "bio-spatial-transcriptomics-spatial-deconvolution",
        label: "空间反卷积",
        layer: "single_to_spatial",
        phase: 2,
      },
      ...spatialOrderSteps().slice(5),
      {
        sku: "sc-annotation-v1",
        fiDir: "bio-single-cell-cell-annotation",
        label: "单细胞注释",
        layer: "single_cell",
        phase: 2,
      },
      {
        sku: "tme-immune-v1",
        fiDir: "tme-immune-profiling-agent",
        label: "TME 免疫微环境",
        layer: "tme",
        phase: 6,
      },
    ],
  },
  {
    id: "spatial-only",
    name: "空间转录组专家链",
    primarySku: "spatial-agent-v1",
    patterns: [/(空间转录|spatial|visium|stereo)/i],
    steps: [
      ...spatialOrderSteps(),
      {
        sku: "spatial-deconv-v1",
        fiDir: "bio-spatial-transcriptomics-spatial-deconvolution",
        label: "空间反卷积（侧车）",
        layer: "single_to_spatial",
        phase: 2,
      },
    ],
  },
  {
    id: "scrna-only",
    name: "单细胞 RNA-seq 链",
    primarySku: "scrna-seq-v1",
    patterns: [/(单细胞|scrna|sc-rna|single.cell)/i],
    steps: SCRNA_PIPELINE_STEPS,
  },
];

export function getChainTemplate(id: string): ChainTemplate | undefined {
  return CHAIN_TEMPLATES.find((t) => t.id === id);
}

/** User-visible step lines for plan cards. */
export function chainStepLabels(steps: ChainTemplateStep[]): string[] {
  return steps.map((s, i) => {
    const skill = s.skillAlias ? ` · ${s.skillAlias.replace(/^openclaw-/, "")}` : "";
    return `${i + 1}. ${s.label}（${s.sku}${skill}）`;
  });
}

/** BioGenius gateway PLAN.json shape — steps are fixed by template, not LLM-invented. */
export function chainStepsToBiogeniusPlan(steps: ChainTemplateStep[], goal: string) {
  return {
    goal,
    plan: steps.map((s, i) => ({
      step_number: i + 1,
      description: s.label,
      tools: s.sku,
      fi_dir: s.fiDir,
      spatial_step: s.spatialStep,
      layer: s.layer,
      phase: s.phase,
    })),
  };
}

/** Assert no proprietary openclaw product IDs leak into chain steps. */
export function assertNoOpenclawProductIds(steps: ChainTemplateStep[]): void {
  for (const s of steps) {
    if (s.sku.startsWith("openclaw-")) {
      throw new Error(`chain step sku must be catalog SKU, not ${s.sku}`);
    }
    if (s.fiDir?.startsWith("openclaw-")) {
      throw new Error(`chain step fiDir must be public FI dir, not ${s.fiDir}`);
    }
  }
}
