/**
 * Subagent contract (WP7-d).
 *
 * Biomni lets the agent delegate independent research/review/verification work to
 * subagents and shows a nested trace. BioAgent already has a settings toggle for
 * the feature but no execution contract; this module defines the safe shape
 * before anything can spawn a child run:
 *
 * - roles are a closed allowlist;
 * - at most MAX_SUBAGENTS_PER_RUN children per parent run;
 * - one level only (`depth` must be 1): a subagent may not delegate again, which
 *   keeps fan-out and cost bounded;
 * - a child may request its own budget, capped by the parent's remaining budget
 *   when the caller knows it;
 * - trace rows are validated on append and parsed defensively on read, so a
 *   corrupt JSON column never breaks the parent transcript.
 *
 * Nothing here starts a run; the executor is a separate, reviewed step.
 */

export const SUBAGENT_ROLES = ["researcher", "reviewer", "planner"] as const;
export type SubagentRole = (typeof SUBAGENT_ROLES)[number];

export const MAX_SUBAGENTS_PER_RUN = 8;
export const MAX_NAME_CHARS = 64;
export const MAX_PROMPT_CHARS = 4000;
export const MAX_BUDGET_FEN = 50_000;
export const MAX_TRACE_STEPS = 200;
export const MAX_TRACE_TEXT_CHARS = 4000;
export const SUBAGENT_DEPTH = 1;

export type SubagentRequest = {
  name: string;
  role: SubagentRole;
  prompt: string;
  budgetFen: number;
};

export type SubagentError =
  | "invalid_name"
  | "invalid_role"
  | "invalid_prompt"
  | "invalid_budget"
  | "too_many_children"
  | "nested_not_allowed";

export type SubagentValidation = { ok: true; value: SubagentRequest } | { ok: false; error: SubagentError };

const CONTROL = /[\u0000-\u001f\u007f]/;

function integer(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string" && /^\d{1,9}$/.test(value.trim())) return Number(value.trim());
  return null;
}

export function validateSubagentRequest(
  input: unknown,
  options: { remainingFen?: number; existingChildren?: number } = {},
): SubagentValidation {
  if ((options.existingChildren ?? 0) >= MAX_SUBAGENTS_PER_RUN) return { ok: false, error: "too_many_children" };
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "invalid_name" };
  const body = input as Record<string, unknown>;

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > MAX_NAME_CHARS || CONTROL.test(name)) return { ok: false, error: "invalid_name" };

  const role = typeof body.role === "string" ? body.role.trim() : "";
  if (!(SUBAGENT_ROLES as readonly string[]).includes(role)) return { ok: false, error: "invalid_role" };

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt || prompt.length > MAX_PROMPT_CHARS || CONTROL.test(prompt)) return { ok: false, error: "invalid_prompt" };

  const budgetFen = body.budgetFen === undefined ? 0 : integer(body.budgetFen);
  if (budgetFen === null || budgetFen < 0 || budgetFen > MAX_BUDGET_FEN) return { ok: false, error: "invalid_budget" };
  if (typeof options.remainingFen === "number" && budgetFen > Math.max(0, options.remainingFen)) {
    return { ok: false, error: "invalid_budget" };
  }

  return { ok: true, value: { name, role: role as SubagentRole, prompt, budgetFen } };
}

/** Only direct children may run; `depth > 1` would allow unbounded fan-out. */
export function canDelegateAtDepth(depth: number): boolean {
  return Number.isSafeInteger(depth) && depth === SUBAGENT_DEPTH;
}

export type SubagentTraceKind = "status" | "thinking" | "tool" | "result" | "error";
export type SubagentTraceStep = { kind: SubagentTraceKind; text: string; at: string };

/** Read-only task-page view; `steps` is the child's own nested trace. */
export type SubagentTraceStepView = { kind: SubagentTraceKind; text: string; at?: string };

/**
 * One `SubagentTask` row as the trace timeline consumes it. The API routes add
 * `trace` (already parsed); the live trace event may carry the same fields
 * inline. Nothing here is persisted or rewritten by the UI.
 */
export type SubagentTraceView = {
  id?: string;
  parentRunId?: string;
  seq?: number;
  name: string;
  role: string;
  status: string;
  prompt?: string;
  resultText?: string;
  errorCode?: string;
  depth?: number;
  steps: SubagentTraceStepView[];
};

const TRACE_KINDS: readonly SubagentTraceKind[] = ["status", "thinking", "tool", "result", "error"];

/** Append one step to the stored JSON; invalid input returns the existing trace. */
export function appendSubagentTrace(traceJson: string, step: unknown): string {
  const steps = parseSubagentTrace(traceJson);
  if (!step || typeof step !== "object") return JSON.stringify(steps);
  const raw = step as Record<string, unknown>;
  const kind = typeof raw.kind === "string" ? raw.kind : "";
  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  const at = typeof raw.at === "string" ? raw.at.trim() : new Date().toISOString();
  if (!(TRACE_KINDS as readonly string[]).includes(kind) || !text || text.length > MAX_TRACE_TEXT_CHARS) {
    return JSON.stringify(steps);
  }
  steps.push({ kind: kind as SubagentTraceKind, text, at });
  return JSON.stringify(steps.slice(-MAX_TRACE_STEPS));
}

/** Defensive read: corrupt JSON or foreign rows become an empty trace. */
export function parseSubagentTrace(traceJson: string | null | undefined): SubagentTraceStep[] {
  if (typeof traceJson !== "string" || !traceJson.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(traceJson);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Record<string, unknown>;
    if (typeof row.kind !== "string" || !(TRACE_KINDS as readonly string[]).includes(row.kind)) return [];
    if (typeof row.text !== "string" || !row.text.trim()) return [];
    if (typeof row.at !== "string") return [];
    return [{ kind: row.kind as SubagentTraceKind, text: row.text.slice(0, MAX_TRACE_TEXT_CHARS), at: row.at }];
  });
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clipped(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function traceStepView(value: unknown): SubagentTraceStepView | null {
  if (!record(value)) return null;
  const kind = clipped(value.kind ?? value.type, 16);
  if (!(TRACE_KINDS as readonly string[]).includes(kind)) return null;
  const text = clipped(value.text, MAX_TRACE_TEXT_CHARS);
  if (!text) return null;
  const at = clipped(value.at, 64);
  return { kind: kind as SubagentTraceKind, text, ...(at ? { at } : {}) };
}

function traceStepViews(value: unknown): SubagentTraceStepView[] {
  if (typeof value === "string") {
    return parseSubagentTrace(value).map(({ kind, text, at }) => ({ kind, text, at }));
  }
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((entry) => {
      const step = traceStepView(entry);
      return step ? [step] : [];
    })
    .slice(-MAX_TRACE_STEPS);
}

/**
 * Parse one subagent record (API response, stored view or live trace event).
 *
 * The event may wrap the row in `subagent`; `trace` may be an array or the raw
 * JSON column. Malformed/foreign input returns null so the caller can keep the
 * old one-line "subagent" record instead of inventing a nested trace.
 */
export function normalizeSubagentTraceView(value: unknown): SubagentTraceView | null {
  if (!record(value)) return null;
  const wrapped = record(value.subagent) ? value.subagent : null;
  const body = wrapped ?? value;
  const id = clipped(body.id ?? body.taskId ?? value.id, 64);
  const parentRunId = clipped(body.parentRunId ?? value.parentRunId, 64);
  const name = clipped(body.name ?? body.title, MAX_NAME_CHARS);
  const role = clipped(body.role, 32);
  const status = clipped(body.status, 32);
  const prompt = clipped(body.prompt, MAX_PROMPT_CHARS);
  const resultText = clipped(body.resultText ?? body.result, 20_000);
  const errorCode = clipped(body.errorCode ?? body.error, 120);
  const seq = count(body.seq);
  const depth = count(body.depth);
  const steps = traceStepViews(
    body.trace ?? body.steps ?? body.traceJson ?? body.traceEvents ?? (wrapped ? value.trace ?? value.steps : undefined),
  );
  if (!id && !name && !prompt && !resultText && !errorCode && !steps.length) return null;
  return {
    ...(id ? { id } : {}),
    ...(parentRunId ? { parentRunId } : {}),
    ...(seq !== undefined ? { seq } : {}),
    name: name || "Subagent",
    role: role || "subagent",
    status: status || "queued",
    ...(prompt ? { prompt } : {}),
    ...(resultText ? { resultText } : {}),
    ...(errorCode ? { errorCode } : {}),
    ...(depth !== undefined ? { depth } : {}),
    steps,
  };
}

const TRANSITIONS: Record<string, readonly string[]> = {
  queued: ["running", "cancelled"],
  running: ["done", "error", "cancelled"],
  done: [],
  error: ["queued"],
  cancelled: ["queued"],
};

export function canTransitionSubagent(current: string, next: string): boolean {
  return (TRANSITIONS[current] ?? []).includes(next);
}
