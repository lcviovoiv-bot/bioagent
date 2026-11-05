/**
 * Plan / job lifecycle for BioMaster-style orchestration.
 *
 * Current runtime:
 *   plan: draft → confirming → confirmed
 *   job:  queued → running → completed | failed | paused_forfeit
 *
 * Upcoming orchestration (reserved — not all transitions wired yet):
 *   plan: confirmed → planning → orchestrating → done
 *   job:  queued → planning → running → …
 */

export const PLAN_STATUS = {
  draft: "draft",
  /**
   * User locked the plan in chat. Visible on the task card for a second review.
   * Does not freeze credits and does not submit to Tianhe.
   */
  locked: "locked",
  confirming: "confirming",
  confirmed: "confirmed",
  /** Reserved: BioGenius / ngs-cli step graph assembly after user approval */
  planning: "planning",
  orchestrating: "orchestrating",
  done: "done",
} as const;

export type PlanStatus = (typeof PLAN_STATUS)[keyof typeof PLAN_STATUS];

export const JOB_STATUS = {
  queued: "queued",
  /** Reserved: adapter assembling multi-step graph before compute */
  planning: "planning",
  running: "running",
  completed: "completed",
  failed: "failed",
  paused_forfeit: "paused_forfeit",
} as const;

export type JobStatus = (typeof JOB_STATUS)[keyof typeof JOB_STATUS];

export type BiomniTaskStatus = "planning" | "queued" | "running" | "completed" | "blocked" | "needs_review";

export type BiomniTaskCard = {
  id: string;
  conversationId: string;
  planId: string;
  runId?: string;
  jobId?: string;
  status: BiomniTaskStatus;
  reason?: string;
  budgetFen: number;
  steps: string[];
};

const BIOMNI_TASK_STATUS_LABELS: Record<BiomniTaskStatus, string> = {
  planning: "正在准备任务",
  queued: "已排队",
  running: "运行中",
  completed: "已完成",
  blocked: "未能启动",
  needs_review: "等待计划检查",
};

export function biomniTaskStatusLabel(status: BiomniTaskStatus): string {
  return BIOMNI_TASK_STATUS_LABELS[status];
}

const TASK_REASON_COPY: Record<string, string> = {
  a1_not_released: "BioAgent A1 执行环境尚未开放。",
  a1_adapter_unconfigured: "A1 运行适配器尚未配置。",
  funding_gate_missing: "运行资金校验未通过。",
  funding_epoch_missing: "运行资金周期信息缺失。",
  funding_origin_missing: "运行资金来源记录缺失。",
  funding_run_missing: "运行资金记录缺失。",
  insufficient_funds: "账户可用余额不足。",
  insufficient_credits: "可用积分不足。",
  insufficient_balance: "账户可用余额不足。",
  payment_required: "请先为工作区充值后再继续。",
  runtime_financial_binding_required: "运行预算与账单绑定未完成。",
  runtime_funding_failed: "运行预算冻结失败。",
  funding_outcome_unknown: "预算冻结结果待核查。",
  a1_budget_requires_new_review: "计算预算超过计划上限，需要重新检查计划。",
  a1_locked_inputs_required: "运行输入需要重新检查并锁定。",
  a1_run_requires_review: "运行需要先完成计划检查。",
  scientific_review_required: "科学设计检查未通过或仍有警告需要确认。",
  plan_cost_or_resources_unknown: "计划预算或计算资源信息不完整。",
  a1_plan_required: "此计划不符合 BioAgent A1 运行要求。",
  plan_params_invalid: "计划参数无法读取。",
  runtime_preflight_failed: "运行前置检查未通过。",
};

export function biomniTaskReasonDetail(reason: string): string {
  return TASK_REASON_COPY[reason] ?? reason;
}

/** Describe only what the server-reported state supports; blocked never implies execution. */
export function biomniTaskStatusDetail(task: Pick<BiomniTaskCard, "status" | "reason">): string {
  if (task.status === "blocked") return task.reason ? `启动受阻：${biomniTaskReasonDetail(task.reason)}` : "任务尚未启动。";
  if (task.status === "needs_review") return task.reason ? `需要检查：${biomniTaskReasonDetail(task.reason)}` : "任务等待计划检查，尚未开始运行。";
  return task.reason ? biomniTaskReasonDetail(task.reason) : "";
}

export const CONFIRM_COPY = {
  /** Chat action: pin the plan for task-card review. Does not submit. */
  lockButton: "锁定计划",
  /** Primary CTA on the task card once the plan is locked */
  approveButton: "批准",
  approving: "批准中…",
  approved: "已批准进入逐步编排",
  /** After approve succeeds */
  approvedDetail: "已批准进入逐步编排，积分已预冻结。",
  draftHint: "请先在对话中锁定计划，再在右侧任务卡批准。锁定不扣积分、不提交天河。",
  lockedHint: "计划已锁定。请复核步骤、工具与预估后点击批准，才会预冻结并进入逐步编排。",
  lockFirst: "请先在对话中锁定计划",
} as const;
