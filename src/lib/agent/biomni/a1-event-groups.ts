import type { A1StreamEvent } from "../stream-client";

/** One visual step in the strict A1 timeline. Token-level thinking deltas are
 *  merged into one group per round; every other event stays a separate block. */
export type A1EventGroup =
  | { kind: "thinking"; round: number; text: string }
  | { kind: "block"; round: number; label: string; text: string };

const BLOCK_LABEL: Record<Exclude<A1StreamEvent["type"], "thinking">, string> = {
  execute: "执行代码",
  observation: "观测结果",
  solution: "最终答案",
  parse_error: "解析失败",
};

/** Display label for one A1 event type (also used by tests). */
export function a1EventLabel(type: A1StreamEvent["type"]): string {
  return type === "thinking" ? "思考" : BLOCK_LABEL[type];
}

/**
 * Group raw A1 events for display.
 *
 * Live SSE delivers thinking one token at a time; those deltas must collapse
 * into a single block per round or the trace becomes unreadable. Persisted
 * turns are already compact, so the same function replays them unchanged.
 * Empty/absent payloads yield an empty timeline instead of throwing.
 */
export function groupA1Events(
  events: readonly A1StreamEvent[] | null | undefined,
): A1EventGroup[] {
  if (!Array.isArray(events) || events.length === 0) return [];
  const groups: A1EventGroup[] = [];
  for (const event of events) {
    if (event.type === "thinking") {
      const last = groups.at(-1);
      if (last?.kind === "thinking" && last.round === event.round) last.text += event.text;
      else groups.push({ kind: "thinking", round: event.round, text: event.text });
      continue;
    }
    groups.push({
      kind: "block",
      round: event.round,
      label: a1EventLabel(event.type),
      text: event.type === "execute" ? event.code : event.text,
    });
  }
  return groups;
}

/** Normalize a persisted payload field without trusting its runtime shape. */
export function normalizeA1Events(value: unknown): A1StreamEvent[] | undefined {
  return Array.isArray(value) ? (value as A1StreamEvent[]) : undefined;
}

/** Header numbers for the transcript's plan/trace card. */
export type PlanTraceSummary = {
  rounds: number;
  steps: number;
  labels: string[];
  thinking: string;
};

/**
 * Collapse a turn's A1 timeline into what the plan/trace card shows: how many
 * rounds and steps it had, which block labels appeared, and the first thinking
 * line used as the compact preview while the executor split is closed.
 */
export function planTraceSummary(
  events: readonly A1StreamEvent[] | null | undefined,
): PlanTraceSummary {
  const groups = groupA1Events(events);
  const labels: string[] = [];
  for (const group of groups) {
    if (group.kind === "block" && !labels.includes(group.label)) labels.push(group.label);
  }
  return {
    rounds: new Set(groups.map((group) => group.round)).size,
    steps: groups.length,
    labels,
    thinking: groups.find((group) => group.kind === "thinking")?.text ?? "",
  };
}
