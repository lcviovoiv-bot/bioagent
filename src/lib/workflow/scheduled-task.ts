/**
 * Recurring task schedule (WP7-f).
 *
 * Biomni exposes cron jobs (`CRON_JOBS`) with intervals, budgets and a stop rule.
 * This module owns the contract only — validation, next-due arithmetic and the
 * failure guard rail. Persistence lives in `ScheduledTask`; execution is a
 * separate scheduled script, so nothing here can start a run on its own.
 */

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
