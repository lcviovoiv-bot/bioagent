/**
 * Recurring task schedule (WP7-f).
 *
 * Biomni exposes cron jobs (`CRON_JOBS`) with intervals, budgets and a stop rule.
 * This module owns the contract only — validation, next-due arithmetic, the
 * failure guard rail, and the pure lease/budget/batch policy of the executor.
 * Persistence lives in `ScheduledTask`; execution is `scripts/run-scheduled-tasks.ts`,
 * so nothing here can start a run on its own.
 */

import { createHash, randomUUID } from "node:crypto";

export const MIN_INTERVAL_MINUTES = 5;
/** 31 days: the largest interval the UI offers. */
export const MAX_INTERVAL_MINUTES = 60 * 24 * 31;
export const MAX_FAILURES = 5;
export const MAX_PROMPT_CHARS = 4000;
export const MAX_TITLE_CHARS = 80;
/** Per-run ceiling in fen (¥500). 0 means "use the account default". */
export const MAX_BUDGET_FEN = 50_000;

export type ScheduleError =
  | "invalid_prompt"
  | "invalid_interval"
  | "invalid_budget"
  | "invalid_title"
  | "invalid_conversation";

export type ScheduleValues = {
  prompt: string;
  intervalMinutes: number;
  budgetFen: number;
  title: string;
  conversationId: string | null;
};

export type ScheduleValidation = { ok: true; value: ScheduleValues } | { ok: false; error: ScheduleError };

const CONTROL = /[\u0000-\u001f\u007f]/;
const CONVERSATION_ID = /^[A-Za-z0-9_-]{1,64}$/;

function integer(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string" && /^\d{1,9}$/.test(value.trim())) return Number(value.trim());
  return null;
}

export function validateScheduleInput(input: unknown): ScheduleValidation {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "invalid_prompt" };
  const body = input as Record<string, unknown>;

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt || prompt.length > MAX_PROMPT_CHARS || CONTROL.test(prompt)) {
    return { ok: false, error: "invalid_prompt" };
  }

  const intervalMinutes = body.intervalMinutes === undefined ? 24 * 60 : integer(body.intervalMinutes);
  if (intervalMinutes === null || intervalMinutes < MIN_INTERVAL_MINUTES || intervalMinutes > MAX_INTERVAL_MINUTES) {
    return { ok: false, error: "invalid_interval" };
  }

  const budgetFen = body.budgetFen === undefined ? 0 : integer(body.budgetFen);
  if (budgetFen === null || budgetFen < 0 || budgetFen > MAX_BUDGET_FEN) {
    return { ok: false, error: "invalid_budget" };
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (title.length > MAX_TITLE_CHARS || CONTROL.test(title)) return { ok: false, error: "invalid_title" };

  const conversationId =
    body.conversationId === undefined || body.conversationId === null || body.conversationId === ""
      ? null
      : typeof body.conversationId === "string" && CONVERSATION_ID.test(body.conversationId.trim())
        ? body.conversationId.trim()
        : undefined;
  if (conversationId === undefined) return { ok: false, error: "invalid_conversation" };

  return { ok: true, value: { prompt, intervalMinutes, budgetFen, title, conversationId } };
}

/** Next due time; a non-positive interval cannot push the due date backwards. */
export function nextRunAt(from: Date, intervalMinutes: number): Date {
  const minutes = Number.isFinite(intervalMinutes) && intervalMinutes > 0 ? intervalMinutes : MIN_INTERVAL_MINUTES;
  return new Date(from.getTime() + minutes * 60_000);
}

export function isDue(task: { status: string; nextRunAt: Date }, now: Date): boolean {
  return task.status === "active" && task.nextRunAt.getTime() <= now.getTime();
}

/**
 * Failure bookkeeping: the fifth consecutive failure disables the task instead
 * of retrying forever (a broken prompt must not burn budget every interval).
 */
export function afterRun(failureCount: number, failed: boolean): { failureCount: number; status: "active" | "disabled" } {
  if (!failed) return { failureCount: 0, status: "active" };
  const next = Math.max(0, Math.trunc(failureCount)) + 1;
  return { failureCount: next, status: next >= MAX_FAILURES ? "disabled" : "active" };
}

/* ------------------------------------------------------------------ *
 * WP7-f executor contract (multi-instance lease, budget, batch)
 *
 * The runner is a separate process (systemd timer), so two instances can
 * observe the same due task. Every decision below is a pure function over
 * persisted fields: the caller claims with one conditional UPDATE and only
 * executes when it won (`count === 1`).
 * ------------------------------------------------------------------ */

/** Lease length for one runner attempt. Enqueueing is row-only work. */
export const DEFAULT_LEASE_MS = 60_000;
export const MAX_LEASE_MS = 15 * 60_000;
export const DEFAULT_BATCH_SIZE = 20;
export const MAX_BATCH_SIZE = 100;

/** Engine version stamped on runs enqueued by the scheduler. */
export const SCHEDULED_RUN_ENGINE_VERSION = "scheduled-task-v1";
/** Run event carrying the scheduler binding to whoever consumes the run. */
export const SCHEDULED_ENQUEUED_EVENT = "scheduled_task_enqueued";

export type ClaimableTask = {
  status: string;
  nextRunAt: Date;
  leaseUntil?: Date | null;
};

/** Absolute lease deadline; a non-positive length cannot make it immediate. */
export function leaseDeadline(now: Date, leaseMs: number = DEFAULT_LEASE_MS): Date {
  const ms = Number.isSafeInteger(leaseMs) && leaseMs > 0 ? Math.min(leaseMs, MAX_LEASE_MS) : DEFAULT_LEASE_MS;
  return new Date(now.getTime() + ms);
}

/** A task with no lease or an expired lease can be claimed by a runner. */
export function isLeaseExpired(leaseUntil: Date | null | undefined, now: Date): boolean {
  if (!leaseUntil) return true;
  return leaseUntil.getTime() < now.getTime();
}

/**
 * Claim predicate, mirrored by the runner's single conditional UPDATE.
 *
 * `status === active` and due are the schedule conditions; a null or expired
 * lease is the multi-instance condition. A live lease always wins, even when
 * the task is overdue, so two runners never execute the same occurrence.
 */
export function canClaim(task: ClaimableTask, now: Date): boolean {
  return isDue({ status: task.status, nextRunAt: task.nextRunAt }, now) && isLeaseExpired(task.leaseUntil, now);
}

/** Oldest due tasks first; the batch never surprises the caller with more rows. */
export function selectDueCandidates<T extends ClaimableTask>(tasks: T[], now: Date, limit = DEFAULT_BATCH_SIZE): T[] {
  const size = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, MAX_BATCH_SIZE) : DEFAULT_BATCH_SIZE;
  return tasks
    .filter((task) => canClaim(task, now))
    .sort((a, b) => a.nextRunAt.getTime() - b.nextRunAt.getTime())
    .slice(0, size);
}

/** One occurrence = one idempotency key; a retried tick cannot enqueue twice. */
export function scheduledRunIdempotencyKey(taskId: string, scheduledFor: Date): string {
  return `scheduled-task:${taskId}:${scheduledFor.toISOString()}`;
}

/**
 * Deterministic input binding for the enqueued run. The prompt and the exact
 * scheduled occurrence are part of the hash, so replaying a tick reproduces it
 * and a changed prompt produces a different run.
 */
export function scheduledRunInputHash(
  task: { id: string; userId: string; prompt: string },
  scheduledFor: Date,
): string {
  return createHash("sha256")
    .update(JSON.stringify({ taskId: task.id, userId: task.userId, prompt: task.prompt, scheduledFor: scheduledFor.toISOString() }))
    .digest("hex");
}

/**
 * `budgetFen` → the run's `budgetJson` contract.
 *
 * The scheduler only sets the per-run money ceiling; compute/memory/tool-call
 * limits are fixed by the consumer from the drafted plan. `0` keeps the
 * documented "account default" meaning and is preserved verbatim.
 */
export function budgetJsonFromFen(budgetFen: number): string {
  const fen = Number.isSafeInteger(budgetFen) && budgetFen >= 0 && budgetFen <= MAX_BUDGET_FEN ? budgetFen : 0;
  return JSON.stringify({ maxCostFen: fen });
}

/** New opaque lease owner token. */
export function newLeaseToken(): string {
  return randomUUID();
}
