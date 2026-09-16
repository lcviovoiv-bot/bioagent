import type { ChainLayer } from "@/lib/pipelines/analysis-chain";
import { SPATIAL_PIPELINE_ORDER } from "@/lib/pipelines/analysis-chain";
import {
  isSpatialHypothesisQuery,
  isStSpecificQuery,
  spatialDeconvLabel,
  spatialDeconvMode,
} from "@/lib/agent/routing-hints";

export type ChainGroup = "scRNA" | "Spatial" | "TME" | "Mapping" | "Hub";

/** One node in a template-bound multi-skill chain (FI SKU + user-visible label). */
export type ChainTemplateStep = {
  sku: string;
  fiDir?: string;
  skillAlias?: string;
  label: string;
  layer: ChainLayer;
  phase: number;
  group: ChainGroup;
  /** Spatial hub sub-step id when reusing spatial-tx-v1 / scrna-seq-v1. */
  spatialStep?: string;
  /** QC role within same hub SKU (#14 expert vs #16 tool). */
  qcRole?: "expert" | "tool";
  /** spatial-deconv-v1 mode (#19 mapping vs #22 deconv). */
  mode?: "mapping" | "deconv";
  params?: Record<string, unknown>;
};

export type ChainTemplate = {
  id: string;
  name: string;
  primarySku: string;
  /** Umbrella hub when ST delegate is active. */
  parentSku?: string;
  delegateSku?: string;
  patterns: RegExp[];
  steps: ChainTemplateStep[];
};

const SPATIAL_LABELS: Record<string, string> = {
  io: "空间数据导入",
  qc: "空间 QC",
  normalize: "空间归一化",
  neighbors: "空间邻域图",
  statistics: "空间统计",
  domains: "空间结构域",
  visualization: "空间可视化",
  communication: "空间细胞通讯",
};

/** Visible io → qc → normalize under spatial-tx-v1 (zero SKU change). */
export function spatialIoQcNormalizeSteps(): ChainTemplateStep[] {
  return [
    {
      sku: "spatial-tx-v1",
      fiDir: "bio-spatial-transcriptomics-spatial-data-io",
      skillAlias: "openclaw-spatial-data-io",
      label: SPATIAL_LABELS.io,
      layer: "spatial",
      phase: 1,
      group: "Spatial",
      spatialStep: "io",
    },
    {
      sku: "spatial-tx-v1",
      fiDir: "bio-spatial-transcriptomics-spatial-preprocessing",
      skillAlias: "openclaw-spatial-preprocessing",
      label: SPATIAL_LABELS.qc,
      layer: "spatial",
      phase: 1,
      group: "Spatial",
      spatialStep: "qc",
    },
    {
      sku: "spatial-tx-v1",
      fiDir: "bio-spatial-transcriptomics-spatial-preprocessing",
      label: SPATIAL_LABELS.normalize,
      layer: "spatial",
      phase: 1,
      group: "Spatial",
      spatialStep: "normalize",
    },
  ];
}

function spatialExpertSteps(fromStep?: string): ChainTemplateStep[] {
  const skip = new Set(["io", "preprocessing"]);
  const labels = { ...SPATIAL_LABELS, preprocessing: SPATIAL_LABELS.qc };
  return SPATIAL_PIPELINE_ORDER.filter((s) => !skip.has(s.step))
    .filter((s) => !fromStep || s.step !== fromStep)
    .map((s) => ({
      sku: s.sku,
      fiDir: s.fiDir,
      skillAlias: s.fiDir.includes("communication")
        ? "openclaw-spatial-communication"
        : s.fiDir.includes("statistics")
          ? "openclaw-spatial-statistics"
          : undefined,
      label: labels[s.step as keyof typeof labels] || s.step,
      layer: "spatial" as ChainLayer,
      phase: s.step === "communication" ? 2 : 1,
      group: "Spatial" as ChainGroup,
      spatialStep: s.step,
    }));
}

/** scrna-seq-v1 hub: #16 tool QC + #14 expert QC + preprocess → cluster → annotation. */
export const SCRNA_PIPELINE_STEPS: ChainTemplateStep[] = [
  {
    sku: "scrna-seq-v1",
    fiDir: "single-cell-rna-qc",
    skillAlias: "openclaw-single-cell-rna-qc",
    label: "单细胞 QC 工具 (#16 MAD)",
    layer: "single_cell",
    phase: 1,
    group: "scRNA",
    spatialStep: "qc-tool",
    qcRole: "tool",
  },
  {
    sku: "scrna-seq-v1",
    fiDir: "single-cell-rna-qc",
    skillAlias: "openclaw-scrna-qc",
    label: "单细胞 QC 专家 (#14 doublet/ambient)",
    layer: "single_cell",
    phase: 1,
    group: "scRNA",
    spatialStep: "qc-expert",
    qcRole: "expert",
  },
  {
    sku: "scrna-seq-v1",
    fiDir: "single-preprocessing",
    skillAlias: "openclaw-single-preprocessing",
    label: "单细胞预处理与归一化",
    layer: "single_cell",
    phase: 1,
    group: "scRNA",
    spatialStep: "preprocess",
  },
  {
    sku: "scrna-seq-v1",
    fiDir: "single-clustering",
    skillAlias: "openclaw-single-clustering",
    label: "聚类",
    layer: "single_cell",
    phase: 1,
    group: "scRNA",
    spatialStep: "cluster",
  },
  {
    sku: "sc-annotation-v1",
    fiDir: "bio-single-cell-cell-annotation",
    skillAlias: "openclaw-single-annotation",
    label: "细胞注释",
    layer: "single_cell",
    phase: 2,
    group: "scRNA",
  },
];

export function spatialDeconvStep(query: string, group: ChainGroup = "Mapping"): ChainTemplateStep {
  const mode = spatialDeconvMode(query);
  return {
    sku: "spatial-deconv-v1",
    fiDir:
      mode === "mapping" ? "single-to-spatial-mapping" : "bio-spatial-transcriptomics-spatial-deconvolution",
    skillAlias: mode === "mapping" ? "openclaw-single-to-spatial-mapping" : "openclaw-spatial-deconvolution",
    label: spatialDeconvLabel(mode),
    layer: mode === "mapping" ? "single_to_spatial" : "single_to_spatial",
    phase: 2,
    group,
    mode,
    params: { mode },
  };
}

function hubDelegateSteps(query: string): ChainTemplateStep[] {
  if (!isStSpecificQuery(query) || isSpatialHypothesisQuery(query)) return [];
  return [
    {
      sku: "spatial-agent-v1",
      fiDir: "spatial-agent",
      label: "空间组学总伞 (spatial-agent-v1)",
      layer: "spatial",
      phase: 5,
      group: "Hub",
    },
    {
      sku: "st-agent-v1",
      fiDir: "spatial-transcriptomics-agent",
      skillAlias: "openclaw-stagent",
      label: "ST 专精工作流 (st-agent-v1 · Visium/Xenium)",
      layer: "spatial",
      phase: 5,
      group: "Hub",
      spatialStep: "st-delegate",
    },
  ];
}

function buildLungCancerTmeSteps(query: string): ChainTemplateStep[] {
  return [
    ...hubDelegateSteps(query),
    ...spatialIoQcNormalizeSteps(),
    spatialDeconvStep(query),
    ...spatialExpertSteps().filter((s) => !["qc", "normalize", "io"].includes(s.spatialStep || "")),
    ...SCRNA_PIPELINE_STEPS.filter((s) => s.sku === "sc-annotation-v1"),
    {
      sku: "tme-immune-v1",
      fiDir: "tme-immune-profiling-agent",
      skillAlias: "openclaw-tme-immune-profiling-agent",
      label: "TME 免疫微环境刻画",
      layer: "tme",
      phase: 6,
      group: "TME",
    },
    {
      sku: "tme-immune-v1",
      fiDir: "tme-immune-profiling-agent",
      label: "潜在生物标志物筛选",
      layer: "tme",
      phase: 6,
      group: "TME",
      spatialStep: "biomarker",
    },
  ];
}

function buildSpatialTmeSteps(query: string): ChainTemplateStep[] {
  return [
    ...hubDelegateSteps(query),
    ...spatialIoQcNormalizeSteps(),
    spatialDeconvStep(query),
    ...spatialExpertSteps(),
    ...SCRNA_PIPELINE_STEPS.filter((s) => s.sku === "sc-annotation-v1"),
    {
      sku: "tme-immune-v1",
      fiDir: "tme-immune-profiling-agent",
      label: "TME 免疫微环境",
      layer: "tme",
      phase: 6,
      group: "TME",
    },
  ];
}

function buildSpatialOnlySteps(query: string, opts?: { stDelegate?: boolean }): ChainTemplateStep[] {
  const hubStep = opts?.stDelegate ? hubDelegateSteps(query) : [];
  return [
    ...hubStep,
    ...spatialIoQcNormalizeSteps(),
    spatialDeconvStep(query),
    ...spatialExpertSteps(),
  ];
}

export const CHAIN_TEMPLATES: ChainTemplate[] = [
  {
    id: "lung-cancer-tme-demo",
    name: "肺癌空间单细胞 TME 标志物链",
    primarySku: "tme-immune-v1",
    parentSku: "spatial-agent-v1",
    patterns: [
      /肺癌.*(空间|spatial|单细胞|scrna|tme|微环境|免疫|标志物)/i,
      /(空间|spatial).*(肺癌|lung|nsclc).*(微环境|tme|免疫|标志物|biomarker)/i,
      /(免疫抑制|免疫微环境).*(空间|spatial|肺癌)/i,
    ],
    steps: buildLungCancerTmeSteps(""),
  },
  {
    id: "spatial-tme",
    name: "空间转录组 + TME 分析链",
    primarySku: "tme-immune-v1",
    parentSku: "spatial-agent-v1",
    patterns: [
      /(空间|spatial|visium|stereo).*(tme|微环境|免疫|标志物|biomarker)/i,
      /(tme|肿瘤微环境|免疫刻画).*(空间|spatial)/i,
    ],
    steps: buildSpatialTmeSteps(""),
  },
  {
    id: "spatial-only",
    name: "空间转录组专家链",
    primarySku: "spatial-agent-v1",
    parentSku: "spatial-agent-v1",
    delegateSku: "st-agent-v1",
    patterns: [/(空间转录|spatial|visium|stereo)/i],
    steps: buildSpatialOnlySteps(""),
  },
  {
    id: "scrna-only",
    name: "单细胞 RNA-seq 链",
    primarySku: "scrna-seq-v1",
    patterns: [/(单细胞|scrna|sc-rna|single.cell)/i],
    steps: SCRNA_PIPELINE_STEPS,
  },
];

/** Re-bind dynamic steps (deconv mode, ST delegate) for a concrete query. */
export function resolveTemplateSteps(template: ChainTemplate, query: string): ChainTemplateStep[] {
  if (template.id === "lung-cancer-tme-demo") return buildLungCancerTmeSteps(query);
  if (template.id === "spatial-tme") return buildSpatialTmeSteps(query);
  if (template.id === "spatial-only") {
    return buildSpatialOnlySteps(query, { stDelegate: isStSpecificQuery(query) });
  }
  return template.steps;
}

export function getChainTemplate(id: string): ChainTemplate | undefined {
  return CHAIN_TEMPLATES.find((t) => t.id === id);
}

/** Ordered unique groups present in steps (for Plan UI). */
export function computeChainGroups(steps: ChainTemplateStep[]): ChainGroup[] {
  const order: ChainGroup[] = ["Hub", "scRNA", "Mapping", "Spatial", "TME"];
  const present = new Set(steps.map((s) => s.group));
  return order.filter((g) => present.has(g));
}

/** User-visible step lines for plan cards. */
export function chainStepLabels(steps: ChainTemplateStep[]): string[] {
  return steps.map((s, i) => {
    const role = s.qcRole ? ` · QC-${s.qcRole}` : "";
    const mode = s.mode ? ` · mode=${s.mode}` : "";
    return `${i + 1}. [${s.group}] ${s.label}（${s.sku}${role}${mode}）`;
  });
}

/** Grouped steps for structured plan params / PlanPane. */
export function chainStepsByGroup(steps: ChainTemplateStep[]): Record<ChainGroup, ChainTemplateStep[]> {
  const groups = computeChainGroups(steps);
  const out = {} as Record<ChainGroup, ChainTemplateStep[]>;
  for (const g of groups) {
    out[g] = steps.filter((s) => s.group === g);
  }
  return out;
}

/** BioGenius gateway PLAN.json shape — steps fixed by template, not LLM-invented. */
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
      group: s.group,
      qc_role: s.qcRole,
      mode: s.mode,
      params: s.params,
    })),
  };
}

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

/** Lung demo steps for tests (static snapshot). */
export const LUNG_CANCER_TME_DEMO_STEPS = buildLungCancerTmeSteps(
  "帮我分析肺癌空间单细胞数据，找出免疫抑制微环境并寻找潜在生物标志物",
);
