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
