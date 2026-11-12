/**
 * One normalized timeline per assistant message.
 *
 * The conversation UI needs the real execution trace for EVERY task, not only
 * the captured fixture: provider reasoning, tool calls/results, the plan and its
 * approval, citations and the final answer. The backend stores those in
 * different places (A1 events, native tool-calling rounds, plan/citation cards),
 * so this module is the single additive contract that both the JSON routes and
 * the SSE writer use.
 *
 * Rules:
 *   - never invent an event: everything is derived from a persisted/streamed
 *     value (provider reasoning, tool output, plan/citation card, real error);
 *   - bounded: text is truncated and the list is capped so a runaway provider
 *     cannot turn a message payload into an unbounded blob;
 *   - additive: the legacy "thinking" and "a1Events" payload fields stay exactly
 *     as they are; "traceEvents" is a superset used by the new timeline.
 */

export const TRACE_VERSION = 1;
export const MAX_TRACE_EVENTS = 400;
export const MAX_TRACE_TEXT = 4_000;

export type TraceStepState = "done" | "running" | "pending";

export type TraceEvent =
  | { type: "thinking"; round: number; text: string; source?: "reasoning" | "narrative" }
  | { type: "thinking_delta"; round: number; text: string }
  | { type: "tool_call"; round: number; id?: string; name: string; title?: string; args?: unknown; status: "running" }
  | { type: "tool_result"; round: number; id?: string; name?: string; text: string; isError?: boolean; durationMs?: number }
  | { type: "execute"; round: number; code: string }
  | { type: "observation"; round: number; text: string }
  | { type: "solution"; round: number; text: string }
  | { type: "parse_error"; round: number; text: string }
  | {
      type: "plan";
      round: number;
      title: string;
      status: "draft" | "pending" | "approved" | "rejected";
      bodyMarkdown?: string;
      steps?: { label: string; state?: TraceStepState }[];
      /** Original persisted plan status, kept so the UI never has to guess. */
      sourceStatus?: string;
    }
  | { type: "plan_approved"; round: number; title?: string; at?: string }
  | { type: "citation_sources"; round: number; count: number; items?: { title?: string; url?: string }[] }
  | { type: "answer"; round: number; text: string }
  | { type: "error"; round: number; message: string; code?: string }
  | { type: "session_status_update"; round?: number; status: string };

const TRACE_TYPES = new Set<TraceEvent["type"]>([
  "thinking", "thinking_delta", "tool_call", "tool_result", "execute", "observation",
  "solution", "parse_error", "plan", "plan_approved", "citation_sources", "answer",
  "error", "session_status_update",
]);

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max = MAX_TRACE_TEXT): string {
  const raw = typeof value === "string" ? value : "";
  return raw.length > max ? raw.slice(0, max) + "…" : raw;
}

function integer(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function stringId(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= 200 ? value : undefined;
}

function parseArgs(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return text(value);
    }
  }
  if (record(value) || Array.isArray(value)) return value;
  return undefined;
}

function stepState(value: unknown): TraceStepState | undefined {
  return value === "done" || value === "running" || value === "pending" ? value : undefined;
}

/** Validate one stored/streamed event; malformed entries are dropped, never patched. */
export function normalizeTraceEvent(value: unknown, fallbackRound = 0): TraceEvent | undefined {
  if (!record(value)) return undefined;
  const type = value.type;
  if (typeof type !== "string" || !TRACE_TYPES.has(type as TraceEvent["type"])) return undefined;
  const round = integer(value.round) ?? (type === "session_status_update" ? undefined : fallbackRound);
  switch (type) {
    case "thinking": {
      const note = text(value.text);
      if (!note || round === undefined) return undefined;
      const source = value.source === "reasoning" || value.source === "narrative" ? value.source : undefined;
      return { type, round, text: note, ...(source ? { source } : {}) };
    }
    case "thinking_delta": {
      const note = text(value.text);
      return note && round !== undefined ? { type, round, text: note } : undefined;
    }
    case "tool_call": {
      const name = typeof value.name === "string" ? value.name.slice(0, 200) : "";
      if (!name || round === undefined) return undefined;
      const title = typeof value.title === "string"
        ? value.title.slice(0, 500)
        : typeof value.label === "string"
          ? value.label.slice(0, 500)
          : undefined;
      return {
        type,
        round,
        ...(stringId(value.id) ? { id: stringId(value.id) } : {}),
        name,
        ...(title ? { title } : {}),
        ...(value.args !== undefined ? { args: parseArgs(value.args) } : {}),
        status: "running",
      };
    }
    case "tool_result": {
      const output = text(value.text);
      const name = typeof value.name === "string" ? value.name.slice(0, 200) : undefined;
      if (round === undefined) return undefined;
      const durationMs = integer(value.durationMs);
      return {
        type,
        round,
        ...(stringId(value.id) ? { id: stringId(value.id) } : {}),
        ...(name ? { name } : {}),
        text: output,
        ...(value.isError === true ? { isError: true } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
      };
    }
    case "execute": {
      const code = text(value.code);
      return code && round !== undefined ? { type, round, code } : undefined;
    }
    case "observation":
    case "solution":
    case "parse_error": {
      const note = text(value.text);
      return note && round !== undefined ? { type, round, text: note } : undefined;
    }
    case "plan": {
      const title = typeof value.title === "string" ? value.title.slice(0, 500) : "";
      const status = value.status === "draft" || value.status === "pending" || value.status === "approved" || value.status === "rejected"
        ? value.status
        : undefined;
      if (!title || !status || round === undefined) return undefined;
      const steps = Array.isArray(value.steps)
        ? value.steps
            .map((step) => {
              if (typeof step === "string") return { label: text(step, 500) };
              if (!record(step) || typeof step.label !== "string") return undefined;
              const state = stepState(step.state);
              return { label: text(step.label, 500), ...(state ? { state } : {}) };
            })
            .filter((step): step is { label: string; state?: TraceStepState } => Boolean(step?.label))
            .slice(0, 50)
        : undefined;
      return {
        type,
        round,
        title,
        status,
        ...(typeof value.bodyMarkdown === "string" ? { bodyMarkdown: text(value.bodyMarkdown, 30_000) } : {}),
        ...(steps?.length ? { steps } : {}),
        ...(typeof value.sourceStatus === "string" ? { sourceStatus: value.sourceStatus.slice(0, 80) } : {}),
      };
    }
    case "plan_approved":
      return {
        type,
        round: round ?? 0,
        ...(typeof value.title === "string" ? { title: value.title.slice(0, 500) } : {}),
        ...(typeof value.at === "string" ? { at: value.at.slice(0, 40) } : {}),
      };
    case "citation_sources": {
      const count = integer(value.count);
      if (round === undefined || count === undefined) return undefined;
      const items = Array.isArray(value.items)
        ? value.items
            .map((item) => {
              if (!record(item)) return undefined;
              const title = typeof item.title === "string" ? item.title.slice(0, 500) : undefined;
              const url = typeof item.url === "string" && /^https?:\/\//.test(item.url) ? item.url.slice(0, 2_000) : undefined;
              return title || url ? { ...(title ? { title } : {}), ...(url ? { url } : {}) } : undefined;
            })
            .filter((item): item is { title?: string; url?: string } => Boolean(item))
            .slice(0, 50)
        : undefined;
      return { type, round, count, ...(items?.length ? { items } : {}) };
    }
    case "answer": {
      const note = text(value.text);
      if (!note || round === undefined) return undefined;
      return { type, round, text: note };
    }
    case "error": {
      const message = text(value.message, 2_000);
      if (!message || round === undefined) return undefined;
      return {
        type,
        round,
        message,
        ...(typeof value.code === "string" && /^[a-z0-9_]{1,80}$/.test(value.code) ? { code: value.code } : {}),
      };
    }
    case "session_status_update": {
      const status = typeof value.status === "string" ? value.status.slice(0, 200) : "";
      if (!status) return undefined;
      return { type, ...(round !== undefined ? { round } : {}), status };
    }
    default:
      return undefined;
  }
}

/** Bound a trace list: keep chronological order, truncate the oldest overflow. */
export function normalizeTraceEvents(value: unknown, fallbackRound = 0): TraceEvent[] {
  if (!Array.isArray(value)) return [];
  const out: TraceEvent[] = [];
  for (const entry of value) {
    const event = normalizeTraceEvent(entry, fallbackRound);
    if (event) out.push(event);
    if (out.length >= MAX_TRACE_EVENTS) break;
  }
  return out;
}

/** Parse payload.traceEvents from a persisted Message row. */
export function traceEventsFromPayload(payload: string | null | undefined): TraceEvent[] {
  if (!payload) return [];
  try {
    const parsed: unknown = JSON.parse(payload);
    return record(parsed) ? normalizeTraceEvents(parsed.traceEvents) : [];
  } catch {
    return [];
  }
}

export type A1EventLike = {
  type: "thinking" | "execute" | "observation" | "solution" | "parse_error";
  round: number;
  text?: string;
  code?: string;
};

/** A1 events are already the strict protocol trace; map them 1:1 (no reordering). */
export function traceEventsFromA1(events: readonly A1EventLike[]): TraceEvent[] {
  const out: TraceEvent[] = [];
  for (const event of events) {
    const mapped = normalizeTraceEvent(event);
    if (mapped) out.push(mapped);
  }
  return out;
}

export type DialogueThinkingLike = { round: number; text: string; source?: "reasoning" | "narrative" };

export function traceEventsFromThinking(steps: readonly DialogueThinkingLike[]): TraceEvent[] {
  return steps
    .map((step) => normalizeTraceEvent({ type: "thinking", round: step.round, text: step.text, source: step.source }))
    .filter((event): event is TraceEvent => Boolean(event));
}

/** Map a persisted plan status to the frozen trace status without losing the source. */
export function tracePlanStatus(status: unknown): "draft" | "pending" | "approved" | "rejected" {
  const value = typeof status === "string" ? status.toLowerCase() : "";
  if (value === "draft" || value === "drafting") return "draft";
  if (value === "pending" || value === "locked" || value === "confirming") return "pending";
  if (["approved", "confirmed", "running", "queued", "completed", "needs_review", "staging_out"].includes(value)) return "approved";
  if (["rejected", "cancelled", "canceled", "failed", "superseded"].includes(value)) return "rejected";
  return "pending";
}

/** Plans and citations live in persisted cards; derive real trace rows from them. */
export function traceEventsFromCards(cards: readonly unknown[]): TraceEvent[] {
  const out: TraceEvent[] = [];
  for (const card of cards) {
    if (!record(card)) continue;
    if (card.kind === "plan") {
      const plan = record(card.plan) ? card.plan : undefined;
      if (!plan || typeof plan.name !== "string") continue;
      const steps = Array.isArray(plan.steps)
        ? plan.steps
            .map((step) => (typeof step === "string" ? { label: text(step, 500) } : undefined))
            .filter((step): step is { label: string } => Boolean(step?.label))
        : undefined;
      const event = normalizeTraceEvent({
        type: "plan",
        round: 0,
        title: plan.name,
        status: tracePlanStatus(plan.status),
        sourceStatus: typeof plan.status === "string" ? plan.status : undefined,
        ...(steps?.length ? { steps } : {}),
      });
      if (event) out.push(event);
      continue;
    }
    if (card.kind === "citations" && Array.isArray(card.docs)) {
      const items = card.docs
        .map((doc) => (record(doc) && typeof doc.title === "string" ? { title: doc.title.slice(0, 500) } : undefined))
        .filter((item): item is { title: string } => Boolean(item));
      const event = normalizeTraceEvent({ type: "citation_sources", round: 0, count: items.length, items });
      if (event) out.push(event);
      continue;
    }
    if (card.kind === "sources") {
      const count = typeof card.count === "number" && Number.isInteger(card.count) && card.count >= 0 ? card.count : undefined;
      if (count === undefined) continue;
      const items = Array.isArray(card.items)
        ? card.items
            .map((item) => {
              if (!record(item)) return undefined;
              const title = typeof item.title === "string" ? item.title.slice(0, 500) : undefined;
              const url = typeof item.url === "string" && /^https?:\/\//.test(item.url) ? item.url.slice(0, 2_000) : undefined;
              return title || url ? { ...(title ? { title } : {}), ...(url ? { url } : {}) } : undefined;
            })
            .filter((item): item is { title?: string; url?: string } => Boolean(item))
        : undefined;
      const event = normalizeTraceEvent({ type: "citation_sources", round: 0, count, items });
      if (event) out.push(event);
    }
  }
  return out;
}

/**
 * Build the persisted trace for one assistant message.
 *
 * events are the turn's real live events (A1 protocol and/or native tool
 * rounds). cards contribute plan/citation rows. The final reply is always the
 * last answer row, so even a deterministic (no-model) turn has an honest
 * timeline. Nothing is synthesized beyond those inputs.
 */
export function buildAssistantTrace(input: {
  events?: readonly unknown[];
  cards?: readonly unknown[];
  reply?: string;
  round?: number;
}): TraceEvent[] {
  const round = integer(input.round) ?? 0;
  const events = normalizeTraceEvents(input.events ?? [], round);
  const derived = traceEventsFromCards(input.cards ?? []).map((event) => {
    if (event.type === "plan" || event.type === "citation_sources" || event.type === "plan_approved") {
      const current = integer((event as { round?: unknown }).round) ?? 0;
      return { ...event, round: current > 0 ? current : round } as TraceEvent;
    }
    return event;
  });
  const out = [...events, ...derived];
  const reply = text(input.reply ?? "");
  if (reply) out.push({ type: "answer", round, text: reply });
  return out.slice(0, MAX_TRACE_EVENTS);
}

/** Types that deserve a live "trace" SSE frame (the others already have frames). */
export const LIVE_TRACE_TYPES = new Set<TraceEvent["type"]>(["tool_call", "tool_result"]);

/** Types replayed as "trace" frames: extras not already represented by a1/thinking frames. */
export const REPLAY_TRACE_TYPES = new Set<TraceEvent["type"]>([
  "tool_call",
  "tool_result",
  "plan",
  "plan_approved",
  "citation_sources",
]);
