/**
 * Public API v1 read models (WP7-b).
 *
 * Shapes are transcribed from the captured OpenAPI contract
 * (`docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json`): task/message
 * envelopes, list envelope, and the optional AI-disclosure object. Nothing here
 * invents a field the contract does not define; unknown roles collapse to
 * "system" instead of being echoed raw.
 */

export type PublicTask = {
  id: string;
  type: "task";
  created_at: string;
  status: "idle" | "running" | "completed" | "cancelled" | "failed";
  project_id: string | null;
  title: string | null;
  platform: "api";
};

export type PublicAiDisclosure = {
  is_ai_generated: true;
  generator: string;
  model_ids: string[] | null;
  task_id: string;
  created_at: string;
};

export type PublicMessage = {
  id: string;
  type: "message";
  task_id: string;
  created_at: string;
  role: "user" | "assistant" | "system";
  content: Array<{ type: "text"; text: string }>;
  ai_disclosure: PublicAiDisclosure | null;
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
 */
export type PublicTaskStatus = "idle" | "running" | "completed" | "cancelled" | "failed";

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
 * Task status without the "cancelled wins" rule; callers that already know the
 * conversation was cancelled should pass `{ cancelled: true }` to `taskView`.
 */
export function taskStatusFromContext(context: string | null | undefined): PublicTaskStatus {
  if (taskCancelledFromContext(context)) return "cancelled";
  return taskTurnFromContext(context)?.status ?? "idle";
}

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
    project_id: conversation.projectId,
    title: conversation.title ?? null,
    platform: "api",
  };
}

export function normalizePublicRole(role: string): "user" | "assistant" | "system" {
  return role === "user" || role === "assistant" ? role : "system";
}

export function messageView(
  message: { id: string; role: string; content: string; createdAt: Date; aiDisclosure?: string | null },
  taskId: string,
): PublicMessage {
  const marker = typeof message.aiDisclosure === "string" ? message.aiDisclosure.trim() : "";
  return {
    id: message.id,
    type: "message",
    task_id: taskId,
    created_at: message.createdAt.toISOString(),
    role: normalizePublicRole(message.role),
    content: [{ type: "text", text: message.content }],
    ai_disclosure: marker
      ? {
          is_ai_generated: true,
          generator: "bioagent",
          model_ids: null,
          task_id: taskId,
          created_at: message.createdAt.toISOString(),
        }
      : null,
  };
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

export type SendMessageValidation = { ok: true; content: string } | { ok: false; error: "invalid_content" | "unsupported_field" };

/**
 * `SendMessageRequest` accepts `content` as a string or a list of content
 * blocks. Only text blocks are stored; `file_ids`/`skill` are part of the
 * contract but this deployment cannot honor them yet, so they are refused
 * instead of being silently dropped.
 */
export function validateSendMessageInput(input: unknown): SendMessageValidation {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "invalid_content" };
  const body = input as Record<string, unknown>;
  for (const key of Object.keys(body)) {
    if (key === "file_ids" || key === "skill") return { ok: false, error: "unsupported_field" };
    if (key !== "content") return { ok: false, error: "invalid_content" };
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
  return { ok: true, content: text };
}
