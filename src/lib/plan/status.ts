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
  /** Shown on the primary approve button while plan is draft */
  approveButton: "确认并批准进入逐步编排",
  approving: "批准中…",
  approved: "已批准进入逐步编排",
  /** After approve succeeds */
  approvedDetail: "已批准进入逐步编排，积分已预冻结。",
  draftHint: "批准后将逐步编排各分析节点，不是一键黑盒跑完。",
} as const;
