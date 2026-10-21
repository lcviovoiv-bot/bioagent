import { defaultPlanSteps, getPipeline } from "@/lib/pipelines/catalog";

/** One step the user re-reads on the task card before 批准. */
export type PlanStepSummary = {
  label: string;
  tools?: string;
  /** Files or tables this step reads. */
  inputs?: string[];
  /** Method / parameter phrase, e.g. crosstabs. */
  method?: string;
  /** Extra method facts (指标, 规则) shown on the same 参数/方法 line. */
  methodNotes?: string[];
  /** Plots, tables, and text this step writes. Each item is its own bullet when there are several. */
  outputs?: string[];
  /** Short clause after the colon on the full-pipeline overview line. */
  brief?: string;
};

/**
 * Snapshot shown on the right-hand task card.
 * `lockedAt` is set only after the user locks the plan in chat.
 */
export type PlanSummary = {
  steps: PlanStepSummary[];
  tools: string[];
  estimateFen: number;
  pipelineId: string;
  lockedAt?: string;
  /** Original uploaded names bound to this plan, shown on the confirm card. */
  boundInputs?: string[];
  /**
   * One numbered line per stage for 全流程定稿配置一览.
   * When omitted, the list is derived from each step's label and brief.
   */
  overview?: string[];
};

type GatewayStep = {
  description?: string;
  title?: string;
  label?: string;
  name?: string;
  tools?: string;
  method?: string;
  approach?: string;
  brief?: string;
  config?: string;
  rule?: string;
  assignment_rule?: string;
  metrics?: unknown;
  params?: unknown;
  input_filename?: unknown;
  inputs?: unknown;
  input?: unknown;
  output_filename?: unknown;
  outputs?: unknown;
  output?: unknown;
};
type ChainStep = {
  label?: string;
  sku?: string;
  tools?: string;
  params?: unknown;
  brief?: string;
  input_filename?: unknown;
  output_filename?: unknown;
};
type ContractStep = { objective?: string };

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function textList(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => textList(item));
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (typeof value === "number" || typeof value === "boolean") return [String(value)];
  return [];
}

function paramsPhrase(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const bits = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v != null && v !== "")
    .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`);
  return bits.length ? bits.join("；") : undefined;
}

function cleanLabel(label: string): string {
  return label
    .replace(/^\s*步骤\s*\d+\s*[｜|]\s*/, "")
    .replace(/^\s*\d+\s*[｜|.、．)\]]\s*/, "")
    .trim();
}

function shortLabel(step: GatewayStep): string {
  const title = cleanLabel((step.title || step.label || step.name || "").trim());
  const description = cleanLabel((step.description || "").trim());
  const picked = title || description;
  if (!picked) return "";
  if (picked.length <= 36) return picked;
  const clause = picked.split(/[。；;.]/)[0]?.trim() || picked;
  return clause.length <= 36 ? clause : `${clause.slice(0, 36)}…`;
}

function stepFromRaw(raw: unknown, fallbackLabel: string): PlanStepSummary | null {
  const step = asRecord(raw) as GatewayStep;
  const label = shortLabel(step) || fallbackLabel;
  const tools = textList(step.tools).join("、");
  const inputs = textList(step.input_filename ?? step.inputs ?? step.input);
  const outputs = textList(step.output_filename ?? step.outputs ?? step.output);
  const explicit = (step.method || step.approach || "").trim();
  const fromParams = paramsPhrase(step.params);
  const methodNotes: string[] = [];
  const metrics = textList(step.metrics);
  if (metrics.length) methodNotes.push(`指标 ${metrics.join(" / ")}`);
  const rule = (step.rule || step.assignment_rule || "").trim();
  if (rule) methodNotes.push(`规则 ${rule}`);
  if (explicit && fromParams && fromParams !== explicit) methodNotes.push(fromParams);
  const method = explicit || fromParams;
  const brief = (step.brief || step.config || "").trim();
  if (!label && !tools && !inputs.length && !outputs.length) return null;
  return {
    label: label || "分析步骤",
    tools: tools || undefined,
    inputs: inputs.length ? inputs : undefined,
    method: method || undefined,
    methodNotes: methodNotes.length ? methodNotes : undefined,
    outputs: outputs.length ? outputs : undefined,
    brief: brief || undefined,
  };
}

function overviewFrom(params: Record<string, unknown>): string[] | undefined {
  const raw = textList(params.configOverview ?? params.pipelineOverview);
  return raw.length ? raw : undefined;
}

/** Build the steps/tools/estimate summary from whatever the drafter stored. */
export function summarizePlan(plan: {
  pipelineId: string;
  estimateFen: number;
  paramsJson: string;
}): PlanSummary {
  let params: Record<string, unknown> = {};
  try {
    params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
  } catch {
    params = {};
  }

  if (params.execution === "reviewed-upstream-tool" && params.reviewedTool === "find_restriction_sites") {
    const args = asRecord(params.biomniArgs);
    return {
      pipelineId: plan.pipelineId, estimateFen: plan.estimateFen,
      tools: ["Biomni find_restriction_sites / Biopython"],
      steps: [{ label: "限制酶位点分析", tools: "find_restriction_sites", inputs: textList(params.inputFileIds), method: `限制酶：${textList(args.enzymes).join(", ")}；${args.is_circular ? "环状" : "线性"} DNA`, outputs: ["restriction-sites.json"] }],
    };
  }

  const steps: PlanStepSummary[] = [];
  const gateway = asRecord(params.plan).plan;
  if (Array.isArray(gateway) && gateway.length) {
    for (const raw of gateway) {
      const step = stepFromRaw(raw, "分析步骤");
      if (step) steps.push(step);
    }
  }

  const chain = params.chainSteps;
  if (!steps.length && Array.isArray(chain)) {
    for (const raw of chain) {
      const record = asRecord(raw) as ChainStep;
      const step = stepFromRaw(
        {
          ...record,
          label: record.label || record.sku,
          tools: record.tools || record.sku,
        },
        "分析步骤",
      );
      if (step) steps.push(step);
    }
  }

  const contracts = params.stepContracts;
  if (!steps.length && Array.isArray(contracts)) {
    for (const raw of contracts) {
      const step = asRecord(raw) as ContractStep;
      const label = (step.objective || "").trim();
      if (label) steps.push({ label });
    }
  }

  if (!steps.length) {
    try {
      for (const label of defaultPlanSteps(getPipeline(plan.pipelineId))) {
        steps.push({ label });
      }
    } catch {
      steps.push({ label: "分析步骤" });
    }
  }

  const tools = [...new Set(steps.map((s) => s.tools).filter((t): t is string => Boolean(t)))];
  return {
    steps,
    tools,
    estimateFen: plan.estimateFen,
    pipelineId: plan.pipelineId,
    overview: overviewFrom(params),
    boundInputs: boundInputNames(params),
  };
}

/** File names stored on the plan. Prefer the healed binding records. */
export function boundInputNames(params: Record<string, unknown>): string[] {
  const names: string[] = [];
  const push = (value: unknown) => {
    if (typeof value !== "string") return;
    const name = value.trim();
    if (!name || names.includes(name)) return;
    names.push(name);
  };
  if (Array.isArray(params.inputBindings)) {
    for (const item of params.inputBindings) {
      if (item && typeof item === "object") push((item as { name?: unknown }).name);
    }
  }
  if (!names.length && Array.isArray(params.inputManifest)) {
    for (const item of params.inputManifest) {
      if (item && typeof item === "object") push((item as { name?: unknown }).name);
    }
  }
  return names;
}

function coerceList(value: unknown): string[] | undefined {
  const list = textList(value);
  return list.length ? list : undefined;
}

function coerceStep(raw: unknown): PlanStepSummary {
  const s = asRecord(raw);
  return {
    label: String(s.label || "分析步骤"),
    tools: s.tools ? String(s.tools) : undefined,
    inputs: coerceList(s.inputs),
    method: s.method ? String(s.method) : undefined,
    methodNotes: coerceList(s.methodNotes),
    outputs: coerceList(s.outputs),
    brief: s.brief ? String(s.brief) : undefined,
  };
}

/** Prefer the snapshot written at lock time so the card matches what the user locked. */
export function readPlanSummary(plan: {
  pipelineId: string;
  estimateFen: number;
  paramsJson: string;
}): PlanSummary {
  let params: Record<string, unknown> = {};
  try {
    params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
  } catch {
    params = {};
  }
  const saved = params.lockedSummary;
  if (saved && typeof saved === "object") {
    const snap = saved as Partial<PlanSummary>;
    if (Array.isArray(snap.steps) && snap.steps.length) {
      const liveNames = boundInputNames(params);
      return {
        steps: snap.steps.map((s) => coerceStep(s)),
        tools: Array.isArray(snap.tools) ? snap.tools.map(String) : [],
        estimateFen: typeof snap.estimateFen === "number" ? snap.estimateFen : plan.estimateFen,
        pipelineId: typeof snap.pipelineId === "string" ? snap.pipelineId : plan.pipelineId,
        lockedAt: typeof snap.lockedAt === "string" ? snap.lockedAt : undefined,
        overview: coerceList(snap.overview),
        boundInputs: liveNames.length ? liveNames : coerceList(snap.boundInputs),
      };
    }
  }
  return summarizePlan(plan);
}

function paramsCarrySteps(params: Record<string, unknown> | undefined): boolean {
  if (!params) return false;
  const gateway = asRecord(params.plan).plan;
  if (Array.isArray(gateway) && gateway.length) return true;
  if (Array.isArray(params.chainSteps) && params.chainSteps.length) return true;
  if (Array.isArray(params.stepContracts) && params.stepContracts.length) return true;
  return false;
}

/** Plan card payload → the same summary the task card reads. */
export function summaryFromPlanCard(plan: {
  pipelineId?: string;
  estimateFen?: number;
  params?: Record<string, unknown>;
  steps?: string[];
}): PlanSummary | null {
  if (!plan.pipelineId && !plan.steps?.length && !plan.params) return null;
  const fromParams = plan.pipelineId
    ? summarizePlan({
        pipelineId: plan.pipelineId,
        estimateFen: plan.estimateFen ?? 0,
        paramsJson: JSON.stringify(plan.params || {}),
      })
    : null;
  if (fromParams && paramsCarrySteps(plan.params)) return fromParams;
  if (plan.steps?.length) {
    return {
      steps: plan.steps.map((label) => ({ label: label.replace(/^\s*\d+\.\s*/, "").trim() || label })),
      tools: fromParams?.tools ?? [],
      estimateFen: plan.estimateFen ?? fromParams?.estimateFen ?? 0,
      pipelineId: plan.pipelineId || fromParams?.pipelineId || "",
      overview: fromParams?.overview,
    };
  }
  return fromParams;
}
