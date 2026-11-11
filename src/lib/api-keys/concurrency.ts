/**
 * Public API global task-concurrency cap (WP7-b).
 *
 * The captured API docs state "At most 10 tasks can run at once" and document the
 * refusal as `429 rate_limit_error` with code `too_many_running_tasks`
 * (`docs/biomni-rebuild/biomni-full-audit-20261107/pages/api/errors.md`).
 *
 * The deployment's durable run control plane is `AgentRun`; a queued or running
 * row is exactly one task consuming one execution slot. The public API does not
 * start model runs itself (message sends only append, see the route comments), so
 * the cap is enforced when the API admits new task work: it refuses while the
 * deployment already has `PUBLIC_MAX_RUNNING_TASKS` live runs. That is a real
 * read of real state, not a synthetic counter.
 */

export const PUBLIC_MAX_RUNNING_TASKS = 10;
export const TOO_MANY_RUNNING_TASKS_CODE = "too_many_running_tasks";

/** Statuses that hold an execution slot. Paused/finished runs do not. */
export const RUNNING_TASK_STATUSES = ["queued", "running"] as const;

export type CapacityDecision =
  | { allowed: true; active: number }
  | { allowed: false; code: typeof TOO_MANY_RUNNING_TASKS_CODE; active: number };

/** Pure predicate so the boundary is testable without a database. */
export function runningTaskCapacityExceeded(active: number, limit = PUBLIC_MAX_RUNNING_TASKS): boolean {
  if (!Number.isFinite(active) || active < 0) return true; // unreadable state fails closed
  return active >= Math.max(1, Math.trunc(limit));
}

/**
 * Admission check before the public API starts new task work. The caller passes
 * a count of live `AgentRun` rows; a count failure is treated as "at capacity"
 * rather than admitting unbounded work, but the outward code stays stable
 * (`too_many_running_tasks`).
 */
export async function runningTaskCapacity(countRunning: () => Promise<number>): Promise<CapacityDecision> {
  let active: number;
  try {
    active = await countRunning();
  } catch {
    active = PUBLIC_MAX_RUNNING_TASKS;
  }
  if (runningTaskCapacityExceeded(active)) {
    return { allowed: false, code: TOO_MANY_RUNNING_TASKS_CODE, active };
  }
  return { allowed: true, active };
}
