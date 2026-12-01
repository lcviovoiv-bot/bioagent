/**
 * Job / pipeline state machine and the five-counter activity payload.
 *
 * What the evidence does and does not support (INV-05 §3.1): the **job-level**
 * enum is unknown — the frontend has no job-status literals (`succeeded` /
 * `cancelled` never appear, §2.3) and the upstream tree has no enum to copy
 * (LAYER-A-DIFF §3.5: `hpc`/`queued`/`quota` = 0 hits). What *is* known is the
 * **session-level** vocabulary the SSE endpoint pushes (`completed` / `paused` /
 * `error`, §1.4) and the UI label map (`queued` / `running` / `pending` /
 * `awaiting` / `reviewing` / `background` / `done` / `error` / `paused`, §1.5).
 *
 * So this module defines OUR job enum and states plainly that it is ours:
 *   queued → running → succeeded | failed | cancelled
 *   queued → cancelled
 *   running → paused → running (pipeline resume only)
 *
 * `completed` is deliberately **not** a job value: §1.4 shows `completed` is a
 * session terminal and §3.1 forbids extrapolating it downwards. Jobs say
 * `succeeded`. The session bridge in `backgroundActivity()` is where the two
 * vocabularies meet, and it only emits counters, never job states.
 */

export const HPC_JOB_STATUSES = [
  "queued",
  "running",
  "paused",
  "succeeded",
  "failed",
  "cancelled",
] as const;

export type HpcJobStatus = (typeof HPC_JOB_STATUSES)[number];

export const HPC_JOB_TERMINAL_STATUSES: readonly HpcJobStatus[] = [
  "succeeded",
  "failed",
  "cancelled",
];
export const HPC_JOB_ACTIVE_STATUSES: readonly HpcJobStatus[] = [
  "queued",
  "running",
  "paused",
];

export function isHpcJobStatus(raw: unknown): raw is HpcJobStatus {
  return typeof raw === "string" && (HPC_JOB_STATUSES as readonly string[]).includes(raw);
}

export function isTerminalStatus(status: HpcJobStatus): boolean {
  return HPC_JOB_TERMINAL_STATUSES.includes(status);
}

export function isActiveStatus(status: HpcJobStatus): boolean {
  return HPC_JOB_ACTIVE_STATUSES.includes(status);
}

const JOB_TRANSITIONS: Record<HpcJobStatus, readonly HpcJobStatus[]> = {
  queued: ["running", "cancelled", "failed"],
  running: ["succeeded", "failed", "cancelled", "paused"],
  paused: ["running", "cancelled", "failed"],
  succeeded: [],
  failed: [],
  cancelled: [],
};

export class IllegalTransitionError extends Error {
  status = 409;
  code = "illegal_status_transition";
  constructor(
    public from: HpcJobStatus,
    public to: HpcJobStatus,
    public resource: "job" | "pipeline" = "job",
  ) {
    super(`${resource}: 不能从 ${from} 转到 ${to}`);
    this.name = "IllegalTransitionError";
  }
}

export function canTransition(from: HpcJobStatus, to: HpcJobStatus): boolean {
  return JOB_TRANSITIONS[from].includes(to);
}

export function assertTransition(
  from: HpcJobStatus,
  to: HpcJobStatus,
  resource: "job" | "pipeline" = "job",
): void {
  if (!canTransition(from, to)) throw new IllegalTransitionError(from, to, resource);
}

/**
 * The two cancel verbs INV-05 §4.4 requires us to keep apart.
 *
 * `queued` work is cancelled through the *queue* surface (`DELETE /queue/{session}`)
 * because no job id exists yet in the upstream model — a session that has not
 * started has no job row to cancel. Anything already `running` must go through
 * `POST .../hpc-jobs/{id}/cancel`. Reporting the wrong one is a 409 with the
 * correct pointer, not a silent no-op.
 */
export type CancelChannel = "queue" | "job";

export function cancelChannelFor(status: HpcJobStatus): CancelChannel {
  return status === "queued" ? "queue" : "job";
}

export function cancelRefusal(input: {
  status: HpcJobStatus;
  requestedVia: CancelChannel;
}): { code: string; message: string; hint: string; httpStatus: number } | null {
  const channel = cancelChannelFor(input.status);
  if (isTerminalStatus(input.status)) {
    return {
      code: "job_already_terminal",
      message: `作业已结束（${input.status}），无法取消`,
      hint: "取消只在排队或运行中有效；已结束的作业不需要取消。",
      httpStatus: 409,
    };
  }
  if (input.status === "paused" && input.requestedVia === "queue") {
    return {
      code: "wrong_cancel_channel",
      message: "暂停中的作业不在队列里，队列取消无效",
      hint: "请改用 POST /api/agent/{id}/hpc-jobs/{jobId}/cancel",
      httpStatus: 409,
    };
  }
  if (channel !== input.requestedVia && input.status !== "paused") {
    return {
      code: "wrong_cancel_channel",
      message:
        input.requestedVia === "queue"
          ? "作业已在运行，队列取消无效（队列只管还没开始的会话）"
          : "作业还在排队，没有可取消的运行实例",
      hint:
        input.requestedVia === "queue"
          ? "请改用 POST /api/agent/{id}/hpc-jobs/{jobId}/cancel"
          : "请改用 DELETE /api/queue/{sessionId}",
      httpStatus: 409,
    };
  }
  return null;
}

/**
 * `background_activity` — the only status UX upstream has (INV-05 §1.4, §4.3).
 *
 * Keys and labels are copied from `chunks__3516` module 69446. The value is a
 * *count*, not a state: the "3 HPC jobs running" badge is exactly this dictionary.
 */
export const BACKGROUND_ACTIVITY_LABELS = Object.freeze({
  hpc_jobs: ["HPC job", "HPC jobs"],
  hpc_pipelines: ["pipeline", "pipelines"],
  processes: ["background process", "background processes"],
  subagents: ["subagent", "subagents"],
  child_task_monitors: ["child task", "child tasks"],
});

export type BackgroundActivityKey = keyof typeof BACKGROUND_ACTIVITY_LABELS;

export type BackgroundActivity = Record<BackgroundActivityKey, number>;

export const BACKGROUND_ACTIVITY_KEYS = Object.keys(
  BACKGROUND_ACTIVITY_LABELS,
) as BackgroundActivityKey[];

export function emptyBackgroundActivity(): BackgroundActivity {
  return {
    hpc_jobs: 0,
    hpc_pipelines: 0,
    processes: 0,
    subagents: 0,
    child_task_monitors: 0,
  };
}

/**
 * Build the counter payload pushed to the `sessions/status` SSE channel.
 *
 * Only non-terminal work is counted: a finished job must not keep the "running"
 * badge alive, which is the failure mode of deriving the badge from row counts.
 */
export function backgroundActivity(counts: Partial<BackgroundActivity>): BackgroundActivity {
  const base = emptyBackgroundActivity();
  for (const key of BACKGROUND_ACTIVITY_KEYS) {
    const value = counts[key];
    base[key] = Number.isFinite(value) ? Math.max(0, Math.trunc(Number(value))) : 0;
  }
  return base;
}

export function describeBackgroundActivity(activity: BackgroundActivity): string[] {
  const out: string[] = [];
  for (const key of BACKGROUND_ACTIVITY_KEYS) {
    const n = activity[key];
    if (n <= 0) continue;
    const [one, many] = BACKGROUND_ACTIVITY_LABELS[key];
    out.push(`${n} ${n === 1 ? one : many} running`);
  }
  return out;
}

/**
 * Session status values the SSE channel actually sends (`sQ` set, §1.4) plus the
 * UI-mapped ones (§1.5). Kept here so a caller cannot invent a seventh value:
 * `completed`, never `done` — `done` is only a label key.
 */
export const SESSION_STATUSES = [
  "queued",
  "pending",
  "running",
  "awaiting",
  "reviewing",
  "background",
  "paused",
  "completed",
  "error",
] as const;

export type SessionStatus = (typeof SESSION_STATUSES)[number];

/** Session terminal set, exactly as the SSE handler defines it. */
export const SESSION_TERMINAL_STATUSES: readonly SessionStatus[] = ["completed", "paused", "error"];

export function isSessionTerminal(status: unknown): boolean {
  return typeof status === "string" && (SESSION_TERMINAL_STATUSES as readonly string[]).includes(status);
}

/** Job status → the session status a container session should show. */
export function sessionStatusForJob(status: HpcJobStatus): SessionStatus {
  switch (status) {
    case "queued":
      return "queued";
    case "running":
      return "background";
    case "paused":
      return "paused";
    case "succeeded":
      return "completed";
    case "failed":
      return "error";
    case "cancelled":
      return "completed";
    default:
      return "background";
  }
}
