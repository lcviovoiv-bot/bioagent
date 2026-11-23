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
  /** HPC-agent execution mode markers; dry-run completions are non-billable pseudo results. */
  agentExecutionMode?: "live" | "dry_run";
  agentDryRun?: boolean;
  /** BioMaster-style durable project log (PROJECT_LOG parity) — resume without chat history. */
  projectLog?: ProjectLogEntry[];
  /**
   * `local` — Prisma wallet freeze (flag off).
   * `control` — Go `POST /v1/wallet/freeze` when BIOMNI_CONTROL_PROXY=1.
   * `usage` — Biomni gate: no pre-freeze; admitted by daily quota and settled
   * from metered usage after the run.
   * Settlement must follow the same authority so a mirrored bill does not move the local wallet.
   */
  billingAuthority?: "local" | "control" | "usage";
  /** True when the freeze lives in Go. Settle/forfeit must call biomnid, not Prisma. */
  controlBilled?: boolean;
  controlBillId?: string;
  /** Admission quota belongs to this organization; money still follows billingAuthority. */
  organizationId?: string;
  /** Agent-runtime binding: which agent run this job funds (mirrors AgentRun.billingJobId). */
  agentRuntimeRunId?: string;
  /** Agent-runtime compute metering policy (e.g. "wall_time_estimate"). */
  runtimeComputeMeter?: string;
  /** This usage-funded run requires the closed model broker's final meter. */
  runtimeModelMeter?: "broker";
  /** Last phase the pipeline reached; lets a new session resume mid-flight. */
  lastPhase?: WorkflowStage;
  /** ISO timestamp of the last durable state write. */
  updatedAt?: string;
  capabilityStatus?: string;
  evidenceKind?: string;
  falseCompletionGuard?: "passed" | "blocked";
  /**
   * Consecutive Tianhe retrieves that found neither remote nor local artifacts
   * after the scheduler reported COMPLETED. Bounded so the job fails closed
   * instead of polling forever.
   */
  emptyArtifactPolls?: number;
};

/**
 * One durable, auditable step record — the Biomni analogue of BioMaster's
 * `PROJECT_LOG.yaml`. It must be detailed enough for a fresh session to resume
 * the project without reading the chat transcript.
 */
export type ProjectLogEntry = {
  step: number;
  stepId?: string;
  phase: WorkflowStage;
  status: "started" | "passed" | "failed" | "revised";
  summary: string;
  evidence?: string;
  at: string;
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
    pipelineId === "biomni-v1" ||
    pipelineId === "ngs-analysis-v1" ||
    pipelineId === "spatial-agent-v1" ||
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

/** Dry-run agent completions must never bill compute or pipeline price. */
export function isAgentDryRun(raw: string | null | undefined): boolean {
  const meta = parseWorkflowMeta(raw);
  return meta.agentDryRun === true || meta.agentExecutionMode === "dry_run";
}

export function stageIndex(stage: WorkflowStage): number {
  if (stage === "revise_draft") return -1;
  if (stage === "completed") return WORKFLOW_STAGES.length;
  return WORKFLOW_STAGES.indexOf(stage as (typeof WORKFLOW_STAGES)[number]);
}

/* ────────────────────────────────────────────────────────────────────────────
 * Durable project log + resume (BioMaster `PROJECT_LOG.yaml` / `--resume` parity).
 * ──────────────────────────────────────────────────────────────────────────── */

/** Append one durable step record and stamp the resume cursor. */
export function appendProjectLog(
  meta: WorkflowMeta,
  entry: Omit<ProjectLogEntry, "at"> & { at?: string },
): WorkflowMeta {
  const at = entry.at || new Date().toISOString();
  const projectLog = [...(meta.projectLog || []), { ...entry, at }];
  return {
    ...meta,
    projectLog,
    lastPhase: entry.phase,
    currentStep: entry.step,
    updatedAt: at,
  };
}

/**
 * The next step that still needs work, derived from durable state alone.
 * Used by a fresh session to resume without the chat transcript.
 */
export function nextPendingStep(meta: WorkflowMeta): number | null {
  if (meta.checkFailed || meta.reportBlocked) {
    // Blocked: resume must re-run the step that failed its check.
    return meta.currentStep ?? 1;
  }
  const steps = meta.steps || [];
  const total = meta.totalSteps ?? steps.length;
  if (total <= 0) return null;
  for (let n = 1; n <= total; n++) {
    const rec = steps.find((s) => s.step === n);
    const done = rec?.execute === "passed" && rec?.debug === "passed" && rec?.check === "passed";
    if (!done) return n;
  }
  return null;
}

/** Human-readable resume summary for a returning session. */
export function describeResumeState(meta: WorkflowMeta): {
  resumable: boolean;
  nextStep: number | null;
  lastPhase?: WorkflowStage;
  blocked: boolean;
  summary: string;
} {
  const next = nextPendingStep(meta);
  const blocked = Boolean(meta.checkFailed || meta.reportBlocked);
  const done = (meta.steps || []).filter(
    (s) => s.execute === "passed" && s.debug === "passed" && s.check === "passed",
  ).length;
  const total = meta.totalSteps ?? (meta.steps || []).length;
  if (next === null) {
    return {
      resumable: false,
      nextStep: null,
      lastPhase: meta.lastPhase,
      blocked,
      summary: total > 0 ? `全部 ${total} 步已通过校验，可生成报告。` : "尚无可恢复的步骤。",
    };
  }
  return {
    resumable: true,
    nextStep: next,
    lastPhase: meta.lastPhase,
    blocked,
    summary: blocked
      ? `第 ${next} 步校验未通过，需修订后重试（已完成 ${done}/${total}）。`
      : `可从第 ${next} 步继续（已完成 ${done}/${total}）。`,
  };
}

export function shortPathCompletedStage(): WorkflowStage {
  return "completed";
}
