/**
 * Chat projection of a run's durable events.
 *
 * Biomni's agent executes inside the conversation process, so its execution log
 * *is* the message list. BioAgent runs compute in an isolated A1 worker and
 * records `AgentRunEvent` rows instead; these helpers project those rows into
 * conversation lines so a reload shows the same log the live stream showed.
 *
 * Projection is read-time and scoped to runs this thread actually started (a
 * plan card plus its `run` card), so old card-approved runs never flood a
 * historical thread and the `Message` table stays free of execution noise that
 * the model would otherwise read as dialogue.
 */

export const RUN_EVENT_ROLE = "run_event";

/** Events after which the stream closes (mirrors run-event-client). */
export const RUN_EVENT_TERMINAL = new Set([
  "completed",
  "failed",
  "cancelled",
  "funding_outcome_unknown",
]);

export type ProjectedRunEvent = {
  id: string;
  role: typeof RUN_EVENT_ROLE;
  content: string;
  createdAt: string;
  cards: never[];
  /** Present so the client can update the run card on a terminal event. */
  type?: string;
};

export type ProjectableMessage = {
  id: string;
  role: string;
  content: string;
  cards: unknown[];
  createdAt: string;
};

/** Stable id: one projected line per (run, seq); re-reads dedupe by this id. */
export function runEventMessageId(runId: string, seq: number): string {
  return `runev_${runId}_${seq}`;
}

function text(value: unknown, max = 160): string {
  const raw = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
  return raw.length > max ? `${raw.slice(0, max)}…` : raw;
}

function payloadField(payload: unknown, key: string): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "";
  return text((payload as Record<string, unknown>)[key] as unknown);
}

/** One short, human-readable line per event; unknown types stay honest. */
export function summarizeRunEvent(type: string, payload: unknown): string {
  switch (type) {
    case "plan_review":
      return "计划待审批";
    case "approval_evidence":
      return "审批证据已封存";
    case "plan_approved":
      return "计划已批准，开始执行";
    case "queued":
      return payloadField(payload, "message") || "已排队，等待执行节点领取";
    case "resource_decision_v2":
      return "资源决策已记录";
    case "cancel_requested":
      return "已请求取消";
    case "cancelled":
      return "运行已取消";
    case "failed": {
      const code = payloadField(payload, "errorCode");
      return code ? `运行失败：${code}` : "运行失败";
    }
    case "completed":
      return "运行已完成";
    case "billing_close_pending":
      return "计费结算待重试";
    case "funding_outcome_unknown":
      return "资金结果未知，需人工核对";
    case "model_ledger_usage_diff":
      return "模型用量差异已记录";
    default: {
      const detail = payloadField(payload, "message") || payloadField(payload, "detail") || payloadField(payload, "step");
      return detail || type;
    }
  }
}

export function runEventContent(seq: number, type: string, payload: unknown): string {
  return `#${seq} ${summarizeRunEvent(type, payload)}`;
}

/** Run ids referenced by this message's cards (the run card a turn emitted). */
export function runIdsInMessage(message: { cards?: unknown[] } | null | undefined): string[] {
  const cards = message?.cards;
  if (!Array.isArray(cards)) return [];
  const ids: string[] = [];
  for (const card of cards) {
    if (!card || typeof card !== "object" || Array.isArray(card)) continue;
    const record = card as { kind?: unknown; runId?: unknown };
    if (record.kind === "run" && typeof record.runId === "string" && record.runId) ids.push(record.runId);
  }
  return ids;
}

/**
 * Place each run's events right after the message that started it, in seq
 * order. Event wall-clock times can precede the assistant turn (approval and
 * funding happen during the turn), so sorting by timestamp would put the log
 * above the reply that introduced it.
 */
export function mergeRunEvents<T extends Pick<ProjectableMessage, "id" | "cards">>(
  messages: T[],
  eventsByRun: Map<string, ProjectedRunEvent[]>,
): Array<T | ProjectedRunEvent> {
  const out: Array<T | ProjectedRunEvent> = [];
  const emitted = new Set<string>();
  for (const message of messages) {
    out.push(message);
    for (const runId of runIdsInMessage(message)) {
      if (emitted.has(runId)) continue;
      const events = eventsByRun.get(runId);
      if (!events?.length) continue;
      emitted.add(runId);
      out.push(...events);
    }
  }
  return out;
}
