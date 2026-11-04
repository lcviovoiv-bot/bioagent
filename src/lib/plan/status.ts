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
  /** Chat action on a legacy draft: pin it before starting. */
  lockButton: "锁定计划",
  /** Start button on the plan card (also reachable by saying 「开始执行」). */
  approveButton: "开始执行",
  approving: "提交中…",
  approved: "已提交执行",
  /** After a start succeeds */
  approvedDetail: "已提交执行，积分已预冻结，完成后多退少补。",
  draftHint: "计划起草后会自动提交执行并预冻结积分；执行环境未就绪时会说明原因。",
  lockedHint: "计划已锁定，等待提交执行。",
  lockFirst: "计划尚未提交执行",
} as const;
