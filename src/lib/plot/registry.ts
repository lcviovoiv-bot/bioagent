/**
 * Plot engine registry: the single source of truth for which kinds each plot
 * pipeline accepts, which engine draws them, and what a kind needs as input.
 *
 * A `kind` the pipeline does not list is refused at plan time, before any credit
 * is frozen. It is never silently redrawn as another chart.
 *
 * Engines run on Tianhe from `pipelines/tianhe/plots/`. `engine` names the
 * runtime, `template` names the file inside that runtime's directory.
 */

import { PLOT_KINDS } from "@/lib/plot/captions";

export type PlotEngine = "r" | "python";

export type PlotPipelineId = "plot-agent-v1" | "plot-pro-v1";

export type PlotSpec = {
  kind: string;
  engine: PlotEngine;
  /** File under pipelines/tianhe/plots/{r,py}/ without extension. */
  template: string;
  /** Why this engine. Shown in the plan. */
  rationale: string;
};

const SPECS: PlotSpec[] = [
  {
    kind: "volcano",
    engine: "r",
    template: "volcano",
    rationale: "ggplot2 + ggrepel 绘制火山图，标签自动避让，阈值线与显著性着色可复现。",
  },
  {
    kind: "heatmap",
    engine: "r",
    template: "heatmap",
    rationale: "ComplexHeatmap 支持行列聚类、分组注释条与独立图例。",
  },
  {
    kind: "pca",
    engine: "python",
    template: "pca",
    rationale: "对 log2(x+1) 表达做真实 PCA（SVD），坐标轴标注解释方差；与分析环境同为 Python。",
  },
  {
    kind: "box",
    engine: "r",
    template: "box",
    rationale: "ggplot2 叠加原始数据点，两组时标注检验 p 值。",
  },
  {
    kind: "survival",
    engine: "r",
    template: "km",
    rationale: "survminer::ggsurvplot 自带风险表、置信带与 log-rank p 值。",
  },
  {
    kind: "bar",
    engine: "r",
    template: "bar",
    rationale: "ggplot2 条形图，与其余图共用出版主题。",
  },
];

const BY_KIND = new Map(SPECS.map((s) => [s.kind, s]));

/** Kinds each plot pipeline accepts. `panel` expands to several figures. */
const PIPELINE_KINDS: Record<PlotPipelineId, readonly string[]> = {
  // plot-agent-v1 draws every registered kind with the local SVG family engine
  // (kind-family.ts + svg-renderers.ts); plot-pro-v1 stays on the curated
  // Tianhe R/Python list, where each kind keeps a real cluster template.
  "plot-agent-v1": PLOT_KINDS,
  "plot-pro-v1": ["panel", "volcano", "heatmap", "pca", "box", "survival"],
};

/** What `panel` draws, in order. Each entry must have a spec. */
export const PANEL_KINDS = ["volcano", "heatmap", "pca", "box", "survival"] as const;

export function isPlotPipeline(id: string): id is PlotPipelineId {
  return id === "plot-agent-v1" || id === "plot-pro-v1";
}

export function acceptedPlotKinds(pipelineId: PlotPipelineId): readonly string[] {
  return PIPELINE_KINDS[pipelineId];
}

export function plotSpec(kind: string): PlotSpec | undefined {
  return BY_KIND.get(kind);
}

export class UnsupportedPlotKindError extends Error {
  readonly kind: string;
  readonly pipelineId: string;
  constructor(pipelineId: string, kind: string) {
    const acceptedKinds = isPlotPipeline(pipelineId) ? PIPELINE_KINDS[pipelineId] : [];
    const list = acceptedKinds.length > 12 ? `${acceptedKinds.length} 种注册图种` : acceptedKinds.join("、");
    super(`${pipelineId} 不支持图种「${kind}」，已在计划阶段拒绝，不会计费。可选：${list}。`);
    this.name = "UnsupportedPlotKindError";
    this.kind = kind;
    this.pipelineId = pipelineId;
  }
}

/**
 * Resolve the requested kind for a plot pipeline. A missing kind means the
 * pipeline default (`volcano` for plot-agent, `panel` for plot-pro). Throws
 * before any credit is frozen when the kind is not accepted.
 */
export function resolvePlotKind(pipelineId: string, rawKind: unknown): string {
  if (!isPlotPipeline(pipelineId)) return typeof rawKind === "string" ? rawKind : "";
  const fallback = pipelineId === "plot-pro-v1" ? "panel" : "volcano";
  const kind = typeof rawKind === "string" && rawKind.trim() ? rawKind.trim() : fallback;
  if (!PIPELINE_KINDS[pipelineId].includes(kind)) throw new UnsupportedPlotKindError(pipelineId, kind);
  return kind;
}

/** Specs a run will draw: one for a single kind, several for `panel`. */
export function plotSpecsFor(pipelineId: PlotPipelineId, rawKind: unknown): PlotSpec[] {
  const kind = resolvePlotKind(pipelineId, rawKind);
  const kinds = kind === "panel" ? [...PANEL_KINDS] : [kind];
  return kinds.map((k) => {
    const spec = BY_KIND.get(k);
    if (!spec) throw new UnsupportedPlotKindError(pipelineId, k);
    return spec;
  });
}
