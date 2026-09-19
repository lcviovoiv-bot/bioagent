/** Canonical Plan → Confirm → Execute → Debug → Check pipeline (BioMaster L4). */
export const WORKFLOW_STAGES = ["plan", "confirm", "execute", "debug", "check"] as const;

export type WorkflowStage = (typeof WORKFLOW_STAGES)[number] | "revise_draft" | "completed";

export type StepPhase = "execute" | "debug" | "check";

export type StepCheckRecord = {
  step: number;
  execute?: "pending" | "passed" | "failed";
  debug?: "pending" | "passed" | "failed";
  check?: "pending" | "passed" | "failed";
  checkAnalysis?: string;
  stepResultPath?: string;
};

export type WorkflowMeta = {
  confirmToken?: string;
  confirmedAt?: string;
  taskId?: string;
  currentStep?: number;
  totalSteps?: number;
  steps?: StepCheckRecord[];
  checkFailed?: boolean;
  reportBlocked?: boolean;
  orchestration?: boolean;
  chainTemplateId?: string;
  /** HPC-agent execution mode markers; dry-run completions are non-billable pseudo results. */
  agentExecutionMode?: "live" | "dry_run";
  agentDryRun?: boolean;
};

export const WORKFLOW_STAGE_LABELS: Record<WorkflowStage, string> = {
  plan: "计划",
  confirm: "确认",
  execute: "执行",
  debug: "排查",
  check: "校验",
  revise_draft: "修订计划",
  completed: "完成",
};

/** Complex assays use stepwise gateway orchestration; simple pipelines auto-pass debug/check. */
export function usesStepOrchestration(pipelineId: string): boolean {
  return (
    pipelineId === "biogenius-v1" ||
    pipelineId === "ngs-analysis-v1" ||
    pipelineId === "spatial-agent-v1" ||
    pipelineId === "st-agent-v1" ||
    pipelineId === "tme-immune-v1"
  );
}

export function parseWorkflowMeta(raw: string | null | undefined): WorkflowMeta {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as WorkflowMeta;
  } catch {
    return {};
  }
}

export function serializeWorkflowMeta(meta: WorkflowMeta): string {
  return JSON.stringify(meta);
}

export function stageIndex(stage: WorkflowStage): number {
  if (stage === "revise_draft") return -1;
  if (stage === "completed") return WORKFLOW_STAGES.length;
  return WORKFLOW_STAGES.indexOf(stage as (typeof WORKFLOW_STAGES)[number]);
}

/** Hard gate: `current` must be strictly after `required` (or equal when allowEqual). */
export class WorkflowGateError extends Error {
  readonly status = 403;
  readonly required: WorkflowStage;
  readonly current: WorkflowStage;

  constructor(required: WorkflowStage, current: WorkflowStage, detail?: string) {
    super(detail || `工作流门禁：需要 ${WORKFLOW_STAGE_LABELS[required]}，当前 ${WORKFLOW_STAGE_LABELS[current]}`);
    this.name = "WorkflowGateError";
    this.required = required;
    this.current = current;
  }
}

export function assertStageAtLeast(current: WorkflowStage, required: WorkflowStage): void {
  if (current === "revise_draft") {
    throw new WorkflowGateError(required, current, "Check 未通过，计划已退回修订；需重新确认并预冻结后再试");
  }
  if (stageIndex(current) < stageIndex(required)) {
    throw new WorkflowGateError(required, current);
  }
}

export function assertCanConfirm(planStatus: string, workflowStage: WorkflowStage): void {
  if (workflowStage === "revise_draft" || planStatus === "draft") return;
  if (planStatus === "confirmed" || planStatus === "confirming") return;
  throw new WorkflowGateError("confirm", workflowStage, "计划状态不允许确认");
}

export function assertCanSubmit(planStatus: string, workflowStage: WorkflowStage): void {
  if (planStatus !== "confirming" && planStatus !== "confirmed") {
    throw new WorkflowGateError("confirm", workflowStage, "未确认的计划禁止 adapter.submit");
  }
  assertStageAtLeast(workflowStage, "confirm");
}

export function assertCanAdvancePhase(
  meta: WorkflowMeta,
  step: number,
  phase: StepPhase,
): void {
  if (meta.checkFailed || meta.reportBlocked) {
    throw new WorkflowGateError("check", "revise_draft", "Check 失败：禁止下一步与 REPORT.md");
  }
  const rec = meta.steps?.find((s) => s.step === step);
  if (phase === "debug") {
    if (rec?.execute !== "passed") throw new WorkflowGateError("execute", "debug", `步骤 ${step} Execute 未完成`);
  }
  if (phase === "check") {
    if (rec?.debug !== "passed") throw new WorkflowGateError("debug", "check", `步骤 ${step} Debug 未完成`);
  }
}

export function markCheckFailed(meta: WorkflowMeta, step: number, analysis: string): WorkflowMeta {
  const steps = [...(meta.steps || [])];
  const idx = steps.findIndex((s) => s.step === step);
  const rec: StepCheckRecord = idx >= 0 ? { ...steps[idx] } : { step };
  rec.check = "failed";
  rec.checkAnalysis = analysis;
  if (idx >= 0) steps[idx] = rec;
  else steps.push(rec);
  return {
    ...meta,
    steps,
    checkFailed: true,
    reportBlocked: true,
    currentStep: step,
  };
}

export function initialWorkflowStage(): WorkflowStage {
  return "plan";
}

export function shortPathCompletedStage(): WorkflowStage {
  return "completed";
}
