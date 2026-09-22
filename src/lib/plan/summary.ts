import { defaultPlanSteps, getPipeline } from "@/lib/pipelines/catalog";

/** One step the user re-reads on the task card before 批准. */
export type PlanStepSummary = {
  label: string;
  tools?: string;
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
};

type GatewayStep = { description?: string; tools?: string };
type ChainStep = { label?: string; sku?: string; tools?: string };
type ContractStep = { objective?: string };

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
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

  const steps: PlanStepSummary[] = [];
  const gateway = asRecord(params.plan).plan;
  if (Array.isArray(gateway) && gateway.length) {
    for (const raw of gateway) {
      const step = asRecord(raw) as GatewayStep;
      const label = (step.description || "").trim();
      if (!label && !step.tools) continue;
      steps.push({ label: label || "分析步骤", tools: step.tools?.trim() || undefined });
    }
  }

  const chain = params.chainSteps;
  if (!steps.length && Array.isArray(chain)) {
    for (const raw of chain) {
      const step = asRecord(raw) as ChainStep;
      const label = (step.label || step.sku || "").trim();
      if (!label) continue;
      const tools = (step.tools || step.sku || "").trim();
      steps.push({ label, tools: tools || undefined });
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
      return {
        steps: snap.steps.map((s) => ({
          label: String(s?.label || "分析步骤"),
          tools: s?.tools ? String(s.tools) : undefined,
        })),
        tools: Array.isArray(snap.tools) ? snap.tools.map(String) : [],
        estimateFen: typeof snap.estimateFen === "number" ? snap.estimateFen : plan.estimateFen,
        pipelineId: typeof snap.pipelineId === "string" ? snap.pipelineId : plan.pipelineId,
        lockedAt: typeof snap.lockedAt === "string" ? snap.lockedAt : undefined,
      };
    }
  }
  return summarizePlan(plan);
}
