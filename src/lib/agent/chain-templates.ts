import type { ChainLayer, LayerRole } from "@/lib/pipelines/analysis-chain";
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
  /** Orthogonal capability tier (L1–L4). */
  layerRole: LayerRole;
  phase: number;
  group: ChainGroup;
  /** Spatial hub sub-step id when reusing spatial-tx-v1 / scrna-seq-v1. */
  spatialStep?: string;
  /** QC role within same hub SKU (#14 expert vs #16 tool). */
  qcRole?: "expert" | "tool";
  /** spatial-deconv-v1 mode (#19 mapping vs #22 deconv). */
  mode?: "mapping" | "deconv";
  /** Parallel branch flag — e.g. deconv does not block neighbors. */
  parallelBranch?: boolean;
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
  statistics: "空间统计 (Moran/Geary/Squidpy)",
  domains: "空间结构域",
  visualization: "空间可视化",
  communication: "空间细胞通讯",
  multiomics: "空间多组学融合 (stub)",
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
      layerRole: "atomic",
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
      layerRole: "atomic",
      phase: 1,
      group: "Spatial",
      spatialStep: "qc",
    },
    {
      sku: "spatial-tx-v1",
      fiDir: "bio-spatial-transcriptomics-spatial-preprocessing",
      label: SPATIAL_LABELS.normalize,
      layer: "spatial",
      layerRole: "atomic",
      phase: 1,
      group: "Spatial",
      spatialStep: "normalize",
    },
  ];
}

/**
 * Spatial expert steps for Plan UI.
 * Runtime install order stays SPATIAL_PIPELINE_ORDER (neighbors before domains/stats).
 * Plan presentation: neighbors → statistics → domains → communication → visualization
 * (viz last on main Python path; multiomics optional stub after).
 * Deconv is injected separately as a parallel Mapping branch.
 */
function spatialExpertSteps(): ChainTemplateStep[] {
  const skip = new Set(["io", "preprocessing"]);
  const labels = { ...SPATIAL_LABELS, preprocessing: SPATIAL_LABELS.qc };
  const base = SPATIAL_PIPELINE_ORDER.filter((s) => !skip.has(s.step)).map((s) => ({
    sku: s.sku,
    fiDir: s.fiDir,
    skillAlias: s.fiDir.includes("communication")
      ? "openclaw-spatial-communication"
      : s.fiDir.includes("statistics")
        ? "openclaw-spatial-statistics"
        : s.fiDir.includes("neighbors")
          ? "openclaw-spatial-neighbors"
          : s.fiDir.includes("domains")
            ? "openclaw-spatial-domains"
            : s.fiDir.includes("visualization")
              ? "openclaw-spatial-visualization"
              : undefined,
    label: labels[s.step as keyof typeof labels] || s.step,
    layer: "spatial" as ChainLayer,
    layerRole: (s.layerRole ?? "atomic") as LayerRole,
    phase: s.step === "communication" ? 2 : 1,
    group: "Spatial" as ChainGroup,
    spatialStep: s.step,
  }));

  // Plan order: keep neighbors→stats→domains (compute-correct), then comm, then viz last.
  const order = ["neighbors", "statistics", "domains", "communication", "visualization"];
  return order
    .map((step) => base.find((s) => s.spatialStep === step))
    .filter((s): s is NonNullable<typeof s> => Boolean(s));
}

function spatialMultiomicsStubStep(): ChainTemplateStep {
  return {
    sku: "spatial-tx-v1",
    fiDir: "bio-spatial-transcriptomics-spatial-multiomics",
    skillAlias: "openclaw-spatial-multiomics",
    label: SPATIAL_LABELS.multiomics,
    layer: "spatial",
    layerRole: "workflow",
    phase: 2,
    group: "Spatial",
    spatialStep: "multiomics",
  };
}

/**
 * scRNA main chain DAG (user-confirmed):
 * preprocess → qc (#16 tool + #14 expert) → cluster → annotation → downstream → velocity
 * Annotation = reference mapping (CellTypist/SingleR/Azimuth/scPred), not marker lookup.
 */
export const SCRNA_PIPELINE_STEPS: ChainTemplateStep[] = [
  {
    sku: "scrna-seq-v1",
    fiDir: "single-preprocessing",
    skillAlias: "openclaw-single-preprocessing",
    label: "单细胞预处理与归一化",
    layer: "single_cell",
    layerRole: "workflow",
    phase: 1,
    group: "scRNA",
    spatialStep: "preprocess",
  },
  {
    sku: "scrna-seq-v1",
    fiDir: "single-cell-rna-qc",
    skillAlias: "openclaw-single-cell-rna-qc",
    label: "单细胞 QC 工具 (#16 MAD)",
    layer: "single_cell",
    layerRole: "atomic",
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
    layerRole: "atomic",
    phase: 1,
    group: "scRNA",
    spatialStep: "qc-expert",
    qcRole: "expert",
  },
  {
    sku: "scrna-seq-v1",
    fiDir: "single-clustering",
    skillAlias: "openclaw-single-clustering",
    label: "聚类",
    layer: "single_cell",
    layerRole: "atomic",
    phase: 1,
    group: "scRNA",
    spatialStep: "cluster",
  },
  {
    sku: "sc-annotation-v1",
    fiDir: "bio-single-cell-cell-annotation",
    skillAlias: "openclaw-single-annotation",
    label: "细胞注释（参考层 CellTypist/SingleR/Azimuth/scPred）",
    layer: "single_cell",
    layerRole: "atomic",
    phase: 2,
    group: "scRNA",
  },
  {
    sku: "scrna-seq-v1",
    fiDir: "single-downstream-analysis",
    skillAlias: "openclaw-single-downstream-analysis",
    label: "下游分析 (DEG/AUCell)",
    layer: "single_cell",
    layerRole: "atomic",
    phase: 2,
    group: "scRNA",
    spatialStep: "downstream",
  },
  {
    sku: "trajectory-v1",
    fiDir: "rna-velocity-agent",
    skillAlias: "openclaw-rna-velocity-agent",
    label: "RNA velocity / 轨迹",
    layer: "single_cell",
    layerRole: "atomic",
    phase: 2,
    group: "scRNA",
    spatialStep: "velocity",
  },
];

/**
 * Deconv / mapping as **parallel branch** — does not block neighbors.
 * mode=deconv → atomic spot deconv; mode=mapping → workflow single→spatial.
 */
export function spatialDeconvStep(query: string, group: ChainGroup = "Mapping"): ChainTemplateStep {
  const mode = spatialDeconvMode(query);
  return {
    sku: "spatial-deconv-v1",
    fiDir:
      mode === "mapping" ? "single-to-spatial-mapping" : "bio-spatial-transcriptomics-spatial-deconvolution",
    skillAlias: mode === "mapping" ? "openclaw-single-to-spatial-mapping" : "openclaw-spatial-deconvolution",
    label: `${spatialDeconvLabel(mode)}（并行分支）`,
    layer: "single_to_spatial",
    layerRole: mode === "mapping" ? "workflow" : "atomic",
    phase: 2,
    group,
    mode,
    parallelBranch: true,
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
      layerRole: "orchestrator",
      phase: 5,
      group: "Hub",
    },
    {
      sku: "st-agent-v1",
      fiDir: "spatial-transcriptomics-agent",
      skillAlias: "openclaw-stagent",
      label: "ST 专精工作流 (st-agent-v1 · Visium/Xenium)",
      layer: "spatial",
      layerRole: "orchestrator",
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
    ...spatialExpertSteps(),
    spatialMultiomicsStubStep(),
    ...SCRNA_PIPELINE_STEPS.filter((s) => s.sku === "sc-annotation-v1"),
    {
      sku: "tme-immune-v1",
      fiDir: "tme-immune-profiling-agent",
      skillAlias: "openclaw-tme-immune-profiling-agent",
      label: "TME 免疫微环境刻画",
      layer: "tme",
      layerRole: "orchestrator",
      phase: 6,
      group: "TME",
    },
    {
      sku: "tme-immune-v1",
      fiDir: "tme-immune-profiling-agent",
      label: "潜在生物标志物筛选",
      layer: "tme",
      layerRole: "orchestrator",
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
    spatialMultiomicsStubStep(),
    ...SCRNA_PIPELINE_STEPS.filter((s) => s.sku === "sc-annotation-v1"),
    {
      sku: "tme-immune-v1",
      fiDir: "tme-immune-profiling-agent",
      label: "TME 免疫微环境",
      layer: "tme",
      layerRole: "orchestrator",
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
    spatialMultiomicsStubStep(),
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
    const lr = s.layerRole ? ` · ${s.layerRole}` : "";
    const par = s.parallelBranch ? " · parallel" : "";
    return `${i + 1}. [${s.group}] ${s.label}（${s.sku}${role}${mode}${lr}${par}）`;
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

/** Declared output filenames for a chain step (drives local compute + delivery). */
function stepOutputFilenames(step: ChainTemplateStep): string[] {
  const { sku, spatialStep } = step;

  if (sku === "spatial-tx-v1") {
    if (spatialStep === "io") return ["processed_data/spatial_counts.tsv"];
    if (spatialStep === "qc") return ["results/qc_metrics.tsv"];
    if (spatialStep === "normalize") return ["processed_data/normalized_spatial_counts.tsv"];
    if (spatialStep === "multiomics") return ["results/multiomics_stub.tsv"];
    return [];
  }
  if (sku === "spatial-neighbors-v1") return ["results/neighbor_graph.tsv"];
  if (sku === "spatial-stats-v1") return ["results/spatial_autocorrelation.tsv"];
  if (sku === "spatial-domains-v1") return ["results/spatial_domains.tsv"];
  if (sku === "spatial-comm-v1") return ["results/cell_communication.tsv"];
  if (sku === "spatial-deconv-v1") return ["results/deconvolution_fractions.tsv"];
  if (sku === "scrna-seq-v1") {
    if (spatialStep === "preprocess") return ["processed_data/scrna_normalized_counts.tsv"];
    if (spatialStep?.startsWith("qc")) return ["results/qc_metrics.tsv"];
    if (spatialStep === "cluster") return ["results/clusters.tsv"];
    if (spatialStep === "downstream") return ["results/differential_expression_results.tsv"];
    if (spatialStep === "velocity") return ["results/trajectory_pseudotime.tsv"];
    return [];
  }
  if (sku === "sc-annotation-v1") return ["results/celltype_annotations.tsv"];
  if (sku === "trajectory-v1") return ["results/trajectory_pseudotime.tsv"];
  if (sku === "enrichment-v1") return ["results/enrichment_results.tsv"];
  if (sku === "tme-immune-v1") {
    if (spatialStep === "biomarker") return ["results/biomarker_candidates.tsv"];
    return ["results/immune_phenotype.tsv"];
  }
  if (sku === "plot-pro-v1") {
    return ["figures/visualization_plot.svg"];
  }
  if (sku === "bulk-rnaseq-v1" || sku === "bulk-rnaseq-fastq-v1") {
    return [
      "processed_data/filtered_counts.tsv",
      "processed_data/normalized_counts.tsv",
      "results/differential_expression_results.tsv",
      "figures/MA_plot.png",
      "figures/volcano_plot.png",
    ];
  }
  return [];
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
      layer_role: s.layerRole,
      phase: s.phase,
      group: s.group,
      qc_role: s.qcRole,
      mode: s.mode,
      parallel_branch: s.parallelBranch,
      params: s.params,
      output_filename: stepOutputFilenames(s),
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
