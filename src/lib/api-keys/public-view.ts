/**
 * Public API v1 read models (WP7-b).
 *
 * Shapes are transcribed from the captured OpenAPI contract
 * (`docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json`): task/message
 * envelopes, list envelope, and the optional AI-disclosure object. Nothing here
 * invents a field the contract does not define; unknown roles collapse to
 * "system" instead of being echoed raw.
 *
 * Three read surfaces are derived, never stored twice:
 * - `Task.error` is projected from the task turn state the engine already
 *   writes (`Conversation.context.apiTurn`), and only when the task failed;
 * - `Task.reviews` is the task-level scientific-review ledger
 *   (`Conversation.context.apiReviews`), which the review route maintains so a
 *   finished review can be read back long after the HTTP ack;
 * - `Message.status` / `Message.input` / `tool_use` / `tool_result` blocks are
 *   projected from the assistant turn's persisted run events
 *   (`Message.payload.traceEvents`, written by the engine).
 */

export type PublicTaskError = {
  type: "invalid_request_error";
  code: string;
  message: string;
};

export type PublicScientificReview = {
  type: "scientific_review";
  status: "running" | "done" | "failed";
  created_at: string;
  message_id: string | null;
  error_message: string | null;
};

export type PublicTask = {
  id: string;
  type: "task";
  created_at: string;
  /**
   * `awaiting_approval` 是 `plan_mode` 的停批状态：计划已写出，等调用方的下一条
   * 消息批准，此时没有执行任何步骤（见 `planAwaitingApproval`）。
   */
  status: "idle" | "running" | "completed" | "cancelled" | "failed" | "awaiting_approval";
  error: PublicTaskError | null;
  project_id: string | null;
  title: string | null;
  platform: "api";
  reviews: PublicScientificReview[];
};

export type PublicAiDisclosure = {
  is_ai_generated: true;
  generator: string;
  model_ids: string[] | null;
  task_id: string;
  created_at: string;
};

export type PublicTextBlock = { type: "text"; text: string };
export type PublicToolUseBlock = { type: "tool_use"; id: string; name: string; input: unknown };
export type PublicToolResultBlock = { type: "tool_result"; tool_use_id: string; content: string };
export type PublicContentBlock = PublicTextBlock | PublicToolUseBlock | PublicToolResultBlock;

export type PublicMessageStatus = "pending" | "running" | "completed" | "cancelling" | "cancelled" | "failed";

export type PublicMessageInput = {
  user_message_id: string | null;
  file_ids: string[];
};

export type PublicMessage = {
  id: string;
  type: "message";
  task_id: string;
  created_at: string;
  role: "user" | "assistant" | "system";
  content: PublicContentBlock[];
  ai_disclosure: PublicAiDisclosure | null;
  status?: PublicMessageStatus | null;
  started_at?: string | null;
  completed_at?: string | null;
  error?: string | null;
  input?: PublicMessageInput | null;
};

export type PublicMessageList = {
  type: "list";
  data: PublicMessage[];
  has_more: boolean;
  first_id: string | null;
  last_id: string | null;
};

/**
 * Conversation rows do not persist a run status; the public API records the
 * task's own turn state in `Conversation.context.apiTurn` while it runs the
 * turn in the background. An untouched conversation is still reported as
 * "idle" rather than claiming a run happened.
 *
 * `awaiting_approval` is the `plan_mode` gate: a plan was drafted and persisted,
 * and nothing executes until the caller's next message approves it. It is
 * derived from `context.apiPlanGate.status === "pending"` and outranks the
 * last turn's terminal state — otherwise a parked task would report `completed`
 * or `idle` and the caller would never know it is waiting on them.
 */
export type PublicTaskStatus = "idle" | "running" | "completed" | "cancelled" | "failed" | "awaiting_approval";

export type PublicTaskTurn = {
  status: "running" | "completed" | "failed";
  startedAt?: string;
  endedAt?: string;
  assistantMessageId?: string;
  error?: string;
};

function contextRecord(context: string | null | undefined): Record<string, unknown> | null {
  if (typeof context !== "string" || !context.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(context);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function payloadRecord(payload: string | null | undefined): Record<string, unknown> {
  if (typeof payload !== "string" || !payload.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(payload);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function taskCancelledFromContext(context: string | null | undefined): boolean {
  return contextRecord(context)?.cancelled === true;
}

/** The last turn this task ran through the public API, if any. */
export function taskTurnFromContext(context: string | null | undefined): PublicTaskTurn | null {
  const turn = contextRecord(context)?.apiTurn;
  if (!turn || typeof turn !== "object" || Array.isArray(turn)) return null;
  const row = turn as Record<string, unknown>;
  if (row.status !== "running" && row.status !== "completed" && row.status !== "failed") return null;
  return {
    status: row.status,
    ...(typeof row.startedAt === "string" ? { startedAt: row.startedAt } : {}),
    ...(typeof row.endedAt === "string" ? { endedAt: row.endedAt } : {}),
    ...(typeof row.assistantMessageId === "string" ? { assistantMessageId: row.assistantMessageId } : {}),
    ...(typeof row.error === "string" ? { error: row.error } : {}),
  };
}

/**
 * True when a `plan_mode` gate is parked and waiting for the caller's approval.
 * Read straight off the context so this module needs no dependency on the
 * policy layer.
 */
export function planAwaitingApproval(context: string | null | undefined): boolean {
  const gate = contextRecord(context)?.apiPlanGate;
  if (!gate || typeof gate !== "object" || Array.isArray(gate)) return false;
  return (gate as Record<string, unknown>).status === "pending";
}

/**
 * Task status without the "cancelled wins" rule; callers that already know the
 * conversation was cancelled should pass `{ cancelled: true }` to `taskView`.
 */
export function taskStatusFromContext(context: string | null | undefined): PublicTaskStatus {
  if (taskCancelledFromContext(context)) return "cancelled";
  if (planAwaitingApproval(context)) return "awaiting_approval";
  return taskTurnFromContext(context)?.status ?? "idle";
}

/** A stable machine-readable code; never a raw provider sentence. */
const STABLE_FAILURE_CODE = /^[a-z][a-z0-9_]{2,63}$/;

/** The documented reason a task can fail with: prepaid credits ran out. */
const CREDIT_FAILURE = /credit|payment|insufficient|balance|余额|积分|欠费/i;

/**
 * `Task.error` — "why the task failed, when the reason is known. Set only when
 * status is failed" (captured OpenAPI). The turn error is engine/provider text,
 * so only a stable slug is echoed as `code`; anything else collapses to
 * `task_failed` and a fixed sentence. The one documented code,
 * `payment_required`, wins whenever the failure names credits/money.
 */
export function taskErrorFromContext(context: string | null | undefined): PublicTaskError | null {
  const turn = taskTurnFromContext(context);
  if (!turn || turn.status !== "failed") return null;
  const raw = (turn.error ?? "").trim();
  if (CREDIT_FAILURE.test(raw)) {
    return {
      type: "invalid_request_error",
      code: "payment_required",
      message: "The task stopped because the workspace's prepaid credits ran out.",
    };
  }
  if (STABLE_FAILURE_CODE.test(raw)) {
    return { type: "invalid_request_error", code: raw, message: raw };
  }
  return {
    type: "invalid_request_error",
    code: "task_failed",
    message: "The task failed before it finished. Start a new task to retry.",
  };
}

/* ------------------------------------------------------------------ *
 * Task-level scientific review ledger
 * ------------------------------------------------------------------ */

/** Internal row: `id` is the ledger key, never exposed (contract has no `id`). */
export type PublicReviewRecord = PublicScientificReview & { id: string };

const REVIEW_STATUSES = new Set(["running", "done", "failed"]);

function isoString(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return value;
}

/**
 * Read the review ledger. Rows are validated on the way out so a hand-edited
 * or legacy context value can never surface an unknown status to the contract.
 */
export function reviewRecordsFromContext(context: string | null | undefined): PublicReviewRecord[] {
  const rows = contextRecord(context)?.apiReviews;
  if (!Array.isArray(rows)) return [];
  const out: PublicReviewRecord[] = [];
  for (const entry of rows) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    if (typeof row.id !== "string" || !row.id) continue;
    if (typeof row.status !== "string" || !REVIEW_STATUSES.has(row.status)) continue;
    const createdAt = isoString(row.created_at);
    if (!createdAt) continue;
    out.push({
      id: row.id,
      type: "scientific_review",
      status: row.status as PublicScientificReview["status"],
      created_at: createdAt,
      message_id: isoString(row.message_id),
      error_message: isoString(row.error_message),
    });
  }
  return out;
}

/** Contract projection: the ledger key stays internal. */
export function reviewsFromContext(context: string | null | undefined): PublicScientificReview[] {
  return reviewRecordsFromContext(context).map((record) => ({
    type: record.type,
    status: record.status,
    created_at: record.created_at,
    message_id: record.message_id,
    error_message: record.error_message,
  }));
}

/** The review still running for this task, if any (one at a time). */
export function runningReviewFromContext(context: string | null | undefined): PublicReviewRecord | null {
  return reviewRecordsFromContext(context).find((review) => review.status === "running") ?? null;
}

function stringifyContext(context: string | null | undefined, patch: Record<string, unknown>): string {
  const base = contextRecord(context) ?? {};
  return JSON.stringify({ ...base, ...patch });
}

/** Append a review attempt; a task has at most one running review at a time. */
export function appendReviewContext(
  context: string | null | undefined,
  review: PublicReviewRecord,
): string {
  const rows = reviewRecordsFromContext(context).filter((row) => row.id !== review.id);
  if (review.status === "running") {
    // A previous run that never settled cannot stay "running" forever.
    for (const row of rows) {
      if (row.status !== "running") continue;
      row.status = "failed";
      row.error_message = row.error_message ?? "review_interrupted";
    }
  }
  rows.push(review);
  return stringifyContext(context, { apiReviews: rows });
}

/** Settle one review attempt; unknown ids are ignored (never fabricated). */
export function settleReviewContext(
  context: string | null | undefined,
  input: { id: string; status: "done" | "failed"; messageId?: string | null; errorMessage?: string | null },
): string {
  const rows = reviewRecordsFromContext(context);
  let changed = false;
  for (const row of rows) {
    if (row.id !== input.id) continue;
    row.status = input.status;
    row.message_id = input.messageId ?? row.message_id;
    row.error_message = input.status === "failed" ? (input.errorMessage ?? "review_failed") : null;
    changed = true;
  }
  return changed ? stringifyContext(context, { apiReviews: rows }) : (context ?? "{}");
}

/* ------------------------------------------------------------------ *
 * Task / message views
 * ------------------------------------------------------------------ */

export function taskView(
  conversation: {
    id: string;
    title: string | null;
    createdAt: Date;
    projectId: string | null;
    context?: string | null;
  },
  options: { cancelled?: boolean; status?: PublicTaskStatus } = {},
): PublicTask {
  const cancelled = options.cancelled ?? taskCancelledFromContext(conversation.context);
  return {
    id: conversation.id,
    type: "task",
    created_at: conversation.createdAt.toISOString(),
    status: cancelled ? "cancelled" : (options.status ?? taskStatusFromContext(conversation.context)),
    error: cancelled ? null : taskErrorFromContext(conversation.context),
    project_id: conversation.projectId,
    title: conversation.title ?? null,
    platform: "api",
    reviews: reviewsFromContext(conversation.context),
  };
}

export function normalizePublicRole(role: string): "user" | "assistant" | "system" {
  return role === "user" || role === "assistant" ? role : "system";
}

/**
 * Project persisted run events onto the contract's typed blocks.
 *
 * The engine already writes one normalized `traceEvents` row per observed step
 * (`src/lib/agent/chat-trace.ts`). Native tool calls/results map to
 * `tool_use`/`tool_result`; the legacy execute/observation pair maps to the
 * same two blocks under the `Bash` tool the capture shows. Nothing is
 * synthesized: a turn that ran no tools yields no tool blocks.
 */
export function toolBlocksFromPayload(payload: string | null | undefined): PublicContentBlock[] {
  const events = payloadRecord(payload).traceEvents;
  if (!Array.isArray(events)) return [];
  const blocks: PublicContentBlock[] = [];
  /** tool_call id -> tool_use id, so a result can point at the exact call. */
  const openByRound = new Map<number, string>();
  let fallbackId = "";
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (!event || typeof event !== "object" || Array.isArray(event)) continue;
    const row = event as Record<string, unknown>;
    const round = typeof row.round === "number" ? row.round : 0;
    if (row.type === "tool_call" && typeof row.name === "string" && row.name) {
      const id = typeof row.id === "string" && row.id ? row.id : `toolu_${round}_${index}`;
      blocks.push({ type: "tool_use", id, name: row.name, input: row.args ?? {} });
      openByRound.set(round, id);
      fallbackId = id;
      continue;
    }
    if (row.type === "execute" && typeof row.code === "string") {
      const id = `bash_${round}_${index}`;
      blocks.push({ type: "tool_use", id, name: "Bash", input: { code: row.code } });
      openByRound.set(round, id);
      fallbackId = id;
      continue;
    }
    if (row.type === "tool_result") {
      const id = (typeof row.id === "string" && row.id) || openByRound.get(round) || fallbackId;
      blocks.push({ type: "tool_result", tool_use_id: id || "toolu_unknown", content: typeof row.text === "string" ? row.text : "" });
      continue;
    }
    if (row.type === "observation" && typeof row.text === "string") {
      const id = openByRound.get(round) || fallbackId;
      blocks.push({ type: "tool_result", tool_use_id: id || "bash_unknown", content: row.text });
    }
  }
  return blocks;
}

/**
 * Render the stored scientific review as the text block the caller reads back.
 *
 * Upstream points `reviews[].message_id` at the message that holds the findings
 * and the caller reads it with `GET /messages/{id}`. This deployment stores the
 * structured review on the reviewed message's payload
 * (`payload.scienceReview`, written by `src/lib/science-review/task-review.ts`),
 * so the same read returns it as one plain-text block.
 */
export function scienceReviewText(payload: string | null | undefined): string {
  const review = payloadRecord(payload).scienceReview;
  if (!review || typeof review !== "object" || Array.isArray(review)) return "";
  const row = review as Record<string, unknown>;
  const sections: Array<[string, unknown]> = [
    ["Approach", row.approach],
    ["Materials", row.materials],
    ["Hallucinations", row.hallucinations],
    ["Limitations", row.limitations],
  ];
  const lines: string[] = [];
  for (const [title, value] of sections) {
    const items = Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : [];
    if (!items.length) continue;
    lines.push(`${title}:`);
    for (const item of items) lines.push(`- ${item.trim()}`);
  }
  return lines.length ? `Scientific review\n${lines.join("\n")}` : "";
}

function publicMessageStatus(payload: Record<string, unknown>): PublicMessageStatus | null {
  const turn = payload.publicTurn;
  if (!turn || typeof turn !== "object" || Array.isArray(turn)) return null;
  const status = (turn as Record<string, unknown>).status;
  return status === "completed" || status === "failed" || status === "running" ? status : null;
}

function publicMessageInput(payload: Record<string, unknown>): PublicMessageInput | null {
  const input = payload.publicInput;
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const row = input as Record<string, unknown>;
  const userMessageId = typeof row.user_message_id === "string" && row.user_message_id ? row.user_message_id : null;
  const fileIds = Array.isArray(row.file_ids)
    ? row.file_ids.filter((id): id is string => typeof id === "string" && id.length > 0)
    : [];
  if (!userMessageId && fileIds.length === 0) return null;
  return { user_message_id: userMessageId, file_ids: fileIds };
}

export function messageView(
  message: {
    id: string;
    role: string;
    content: string;
    createdAt: Date;
    aiDisclosure?: string | null;
    payload?: string | null;
  },
  taskId: string,
): PublicMessage {
  const marker = typeof message.aiDisclosure === "string" ? message.aiDisclosure.trim() : "";
  const payload = payloadRecord(message.payload);
  const role = normalizePublicRole(message.role);
  const reviewText = scienceReviewText(message.payload);
  const view: PublicMessage = {
    id: message.id,
    type: "message",
    task_id: taskId,
    created_at: message.createdAt.toISOString(),
    role,
    content: [
      { type: "text", text: message.content },
      ...toolBlocksFromPayload(message.payload),
      ...(reviewText ? [{ type: "text" as const, text: reviewText }] : []),
    ],
    ai_disclosure: marker
      ? {
          is_ai_generated: true,
          generator: "bioagent",
          model_ids: null,
          task_id: taskId,
          created_at: message.createdAt.toISOString(),
        }
      : null,
    status: publicMessageStatus(payload),
  };
  const turn = payload.publicTurn;
  if (turn && typeof turn === "object" && !Array.isArray(turn)) {
    const row = turn as Record<string, unknown>;
    if (typeof row.started_at === "string") view.started_at = row.started_at;
    if (typeof row.completed_at === "string") view.completed_at = row.completed_at;
    if (typeof row.error === "string" && row.error) view.error = row.error;
  }
  const input = publicMessageInput(payload);
  if (input) view.input = input;
  return view;
}

export function messageList(rows: PublicMessage[], hasMore: boolean): PublicMessageList {
  return {
    type: "list",
    data: rows,
    has_more: hasMore,
    first_id: rows[0]?.id ?? null,
    last_id: rows[rows.length - 1]?.id ?? null,
  };
}
export type PublicSendMessageResult = {
  type: "message_result";
  task: PublicTask;
  user_message: PublicMessage | null;
  assistant_message: null;
  raw: null;
};

export function sendMessageResult(task: PublicTask, userMessage: PublicMessage | null): PublicSendMessageResult {
  return { type: "message_result", task, user_message: userMessage, assistant_message: null, raw: null };
}

export const MAX_PUBLIC_MESSAGE_CHARS = 20_000;
export const MAX_PUBLIC_FILE_IDS = 20;

export type SendMessageInput = {
  content: string;
  /** Project file ids the message attaches; ownership is checked by the route. */
  fileIds: string[];
  /** Catalog skill id or name; resolved (and executed) by the route/engine. */
  skill: string | null;
};

export type SendMessageValidation =
  | { ok: true; content: string; fileIds: string[]; skill: string | null }
  | { ok: false; error: "invalid_content" | "invalid_file_ids" | "invalid_skill" | "unsupported_field" };

const FILE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

/**
 * `SendMessageRequest` accepts `content` (string or text blocks), a bounded
 * `file_ids` list of project files, and one `skill` id/name. All three are
 * carried into the turn: files become the turn's attachments, the skill is
 * resolved against the catalog and its SKILL.md is attached to the prompt.
 */
export function validateSendMessageInput(input: unknown): SendMessageValidation {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "invalid_content" };
  const body = input as Record<string, unknown>;
  for (const key of Object.keys(body)) {
    if (key !== "content" && key !== "file_ids" && key !== "skill") return { ok: false, error: "unsupported_field" };
  }
  const raw = body.content;
  let text = "";
  if (typeof raw === "string") {
    text = raw.trim();
  } else if (Array.isArray(raw)) {
    const parts: string[] = [];
    for (const block of raw) {
      if (!block || typeof block !== "object" || Array.isArray(block)) return { ok: false, error: "invalid_content" };
      const row = block as Record<string, unknown>;
      if (typeof row.text !== "string") return { ok: false, error: "invalid_content" };
      parts.push(row.text);
    }
    text = parts.join("\n").trim();
  }
  if (!text || text.length > MAX_PUBLIC_MESSAGE_CHARS) return { ok: false, error: "invalid_content" };

  const fileIds: string[] = [];
  if (body.file_ids !== undefined && body.file_ids !== null) {
    if (!Array.isArray(body.file_ids) || body.file_ids.length > MAX_PUBLIC_FILE_IDS) {
      return { ok: false, error: "invalid_file_ids" };
    }
    const seen = new Set<string>();
    for (const entry of body.file_ids) {
      if (typeof entry !== "string") return { ok: false, error: "invalid_file_ids" };
      const id = entry.trim();
      if (!FILE_ID.test(id)) return { ok: false, error: "invalid_file_ids" };
      if (!seen.has(id)) {
        seen.add(id);
        fileIds.push(id);
      }
    }
  }

  let skill: string | null = null;
  if (body.skill !== undefined && body.skill !== null) {
    if (typeof body.skill !== "string") return { ok: false, error: "invalid_skill" };
    const name = body.skill.trim();
    if (!SKILL_NAME.test(name)) return { ok: false, error: "invalid_skill" };
    skill = name;
  }

  return { ok: true, content: text, fileIds, skill };
}
