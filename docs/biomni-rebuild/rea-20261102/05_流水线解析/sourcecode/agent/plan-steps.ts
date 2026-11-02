/**
 * Plan → Run bridge.
 *
 * BioMaster's plan is a set of steps; the run state machine decides whether the
 * plan may advance. BioGenius previously had only the step *labels* — free text
 * with nothing to check them against, so "progress" could not be verified.
 *
 * This module gives every drafted plan the two things the state machine needs:
 *
 *   1. `acceptance_criteria` per step, inferred from what the step actually is
 *      (a 质控 step must emit something non-empty; a 差异分析 step must emit a
 *      table with a `padj` column; a 绘图 step must emit an image).
 *   2. A serialisable `RunState`, stored inside the plan's existing
 *      `paramsJson` — no schema migration, and the run travels with the plan.
 *
 * The criteria are deliberately *conservative*: a step whose nature is unknown
 * gets `non_empty`, not a fabricated threshold. A gate that cannot be satisfied
 * is worse than no gate, because it trains people to bypass it.
 */

import {
  createRun,
  type PlanStep,
  type RunState,
  STEP_ID_RE,
} from "@/lib/agent/orchestrator";

export const RUN_STATE_KEY = "runState";

type Preset = { match: RegExp; criteria: string[]; outputs: string[] };

/**
 * Keyword → contract.
 *
 * The *most specific* match wins: among all presets whose pattern matches the
 * label, the one whose matched keyword is longest. A label like
 * 「counts 质控后定量」 matches both the QC and the quant preset, and the longer
 * match (`count` vs `质控`) correctly identifies it as a counts-matrix step.
 * Ties resolve to the earlier preset in this list.
 */
const PRESETS: Preset[] = [
  {
    match: /质控|QC|trim|清洗|过滤|fastp|fastqc/i,
    criteria: ["non_empty"],
    outputs: ["质控报告"],
  },
  {
    match: /比对|align|mapping|bwa|hisat|star\b|samtools/i,
    criteria: ["non_empty"],
    outputs: ["比对结果（BAM）"],
  },
  {
    match: /定量|quant|count|featurecounts|salmon|表达矩阵/i,
    criteria: ["has_column:gene", "rows>=1"],
    outputs: ["表达矩阵 counts"],
  },
  {
    match: /差异|DEG|deseq|edger|limma|foldchange/i,
    criteria: ["has_column:gene", "has_column:padj", "rows>=1"],
    outputs: ["差异分析结果表"],
  },
  {
    match: /富集|enrich|GO\b|KEGG|GSEA|通路/i,
    criteria: ["rows>=1"],
    outputs: ["富集结果表"],
  },
  {
    match: /聚类|cluster|umap|tsne|降维|分群/i,
    criteria: ["non_empty"],
    outputs: ["聚类结果"],
  },
  {
    match: /注释|annotat|celltype|细胞类型/i,
    criteria: ["rows>=1"],
    outputs: ["细胞类型注释表"],
  },
  {
    match: /绘图|画图|plot|火山图|volcano|热图|heatmap|图表|可视化|figure/i,
    criteria: ["artifacts>=1"],
    outputs: ["图件"],
  },
  {
    match: /报告|report|汇总|总结|summary|解读|interpret/i,
    criteria: ["non_empty"],
    outputs: ["分析报告"],
  },
  {
    match: /上传|准备|校验|体检|输入|load|ingest|检查数据/i,
    criteria: ["non_empty"],
    outputs: ["输入校验结果"],
  },
];

const GENERIC: Preset = { match: /./, criteria: ["non_empty"], outputs: ["步骤产物"] };

export function criteriaFor(label: string): { criteria: string[]; outputs: string[] } {
  let best: { preset: Preset; score: number } | null = null;
  for (const p of PRESETS) {
    const m = p.match.exec(label);
    if (!m) continue;
    if (!best || m[0].length > best.score) best = { preset: p, score: m[0].length };
  }
  const preset = best?.preset ?? GENERIC;
  return { criteria: [...preset.criteria], outputs: [...preset.outputs] };
}

function slug(label: string, index: number): string {
  const ascii = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  // Chinese labels slugify to "" — fall back to a stable positional id rather
  // than emitting an empty or non-conforming step_id.
  const body = ascii || `step${index + 1}`;
  const id = `${String(index + 1).padStart(2, "0")}_${body}`;
  return STEP_ID_RE.test(id) ? id : `${String(index + 1).padStart(2, "0")}_step${index + 1}`;
}

/** Turn a plan's human step labels into contract-carrying steps. */
export function toPlanSteps(labels: string[]): PlanStep[] {
  return labels.map((label, i) => {
    const { criteria, outputs } = criteriaFor(label);
    return {
      stepId: slug(label, i),
      objective: label.trim() || `第 ${i + 1} 步`,
      acceptanceCriteria: criteria,
      expectedOutputs: outputs,
    };
  });
}

/** Create the run a plan starts in, ready to be serialised alongside it. */
export function initialRun(planId: string, steps: PlanStep[], at?: string): RunState {
  return createRun({ runId: `run_${planId}`, steps, at });
}

export function serializeRun(state: RunState): string {
  return JSON.stringify(state);
}

/**
 * Read a run back out of a plan's params. Returns null rather than throwing so
 * a plan drafted before this feature existed simply has no run attached.
 */
export function parseRun(params: Record<string, unknown>): RunState | null {
  const raw = params[RUN_STATE_KEY];
  if (!raw) return null;
  try {
    const state = (typeof raw === "string" ? JSON.parse(raw) : raw) as RunState;
    if (!state?.runId || !Array.isArray(state.steps) || !state.phase) return null;
    return state;
  } catch {
    return null;
  }
}

/** Attach a run to a plan's params, preserving every other key. */
export function withRun(params: Record<string, unknown>, state: RunState): Record<string, unknown> {
  return { ...params, [RUN_STATE_KEY]: serializeRun(state) };
}
