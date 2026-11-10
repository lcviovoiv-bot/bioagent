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
 * Conversation rows do not persist a run status; the public contract allows
 * "idle" and we report that instead of claiming a run happened.
 */
export function taskCancelledFromContext(context: string | null | undefined): boolean {
  if (typeof context !== "string" || !context.trim()) return false;
  try {
    const parsed: unknown = JSON.parse(context);
    return !!parsed && typeof parsed === "object" && !Array.isArray(parsed) && (parsed as { cancelled?: unknown }).cancelled === true;
  } catch {
    return false;
  }
}

export function taskView(
  conversation: {
    id: string;
    title: string | null;
    createdAt: Date;
    projectId: string | null;
    context?: string | null;
  },
  options: { cancelled?: boolean } = {},
): PublicTask {
  const cancelled = options.cancelled ?? taskCancelledFromContext(conversation.context);
  return {
    id: conversation.id,
    type: "task",
    created_at: conversation.createdAt.toISOString(),
    status: cancelled ? "cancelled" : "idle",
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

export type TaskErrorView = { type: string; code: string; message: string };

export type TaskReviewView = {
  type: "scientific_review";
  status: "running" | "done" | "failed";
  created_at: string;
  message_id: string | null;
  error_message: string | null;
};

export type TaskRecordView = {
  id: string;
  type: "task";
  created_at: string;
  status: "idle" | "running" | "completed" | "cancelled" | "failed";
  error: TaskErrorView | null;
  project_id: string | null;
  title: string | null;
  platform: "api" | "mcp" | "web" | "desktop" | "mobile";
  reviews: TaskReviewView[];
  model: "standard" | "fast" | "max" | null;
  plan_mode: boolean;
  auto_mode: boolean;
};

const TASK_STATUS = new Set(["idle", "running", "completed", "cancelled", "failed"]);
const PLATFORM = new Set(["api", "mcp", "web", "desktop", "mobile"]);
const MODEL = new Set(["standard", "fast", "max"]);

function objectOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Task row from BiomniTask. Status comes from the column, not Conversation.context. */
export function taskRecordView(task: {
  id: string;
  title: string | null;
  createdAt: Date;
  projectId: string | null;
  status: string;
  platform: string;
  errorJson: string;
  reviewsJson: string;
  model: string;
  planMode: boolean;
  autoMode: boolean;
}): TaskRecordView {
  let error: TaskErrorView | null = null;
  try {
    const parsed = objectOf(JSON.parse(task.errorJson || "null"));
    if (parsed && typeof parsed.type === "string" && typeof parsed.code === "string" && typeof parsed.message === "string") {
      error = { type: parsed.type, code: parsed.code, message: parsed.message };
    }
  } catch {
    error = null;
  }
  const reviews: TaskReviewView[] = [];
  try {
    const parsed = JSON.parse(task.reviewsJson || "[]") as unknown;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        const row = objectOf(item);
        if (!row) continue;
        const status = row.status === "running" || row.status === "failed" || row.status === "done" ? row.status : null;
        if (!status || typeof row.created_at !== "string") continue;
        reviews.push({
          type: "scientific_review",
          status,
          created_at: row.created_at,
          message_id: typeof row.message_id === "string" ? row.message_id : null,
          error_message: typeof row.error_message === "string" ? row.error_message : null,
        });
      }
    }
  } catch {
    /* A corrupt review list is omitted rather than failing the read. */
  }
  const status = TASK_STATUS.has(task.status) ? (task.status as TaskRecordView["status"]) : "idle";
  const platform = PLATFORM.has(task.platform) ? (task.platform as TaskRecordView["platform"]) : "web";
  return {
    id: task.id,
    type: "task",
    created_at: task.createdAt.toISOString(),
    status,
    error: status === "failed" ? error : null,
    project_id: task.projectId,
    title: task.title,
    platform,
    reviews,
    model: MODEL.has(task.model) ? (task.model as TaskRecordView["model"]) : null,
    plan_mode: task.planMode,
    auto_mode: task.autoMode,
  };
}

export type MessageBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string };

export type MessageRecordView = Omit<PublicMessage, "content"> & {
  content: MessageBlock[];
  finish_reason: string | null;
  status: "pending" | "running" | "completed" | "cancelling" | "cancelled" | "failed" | null;
  stop_reason: string | null;
  started_at: string | null;
  completed_at: string | null;
  error: string | null;
  platform: "api" | "mcp" | "web" | "desktop" | "mobile";
  input: { file_ids: string[] } | null;
};

const MESSAGE_STATUS = new Set(["pending", "running", "completed", "cancelling", "cancelled", "failed"]);

function blocksFrom(json: string, fallback: string): MessageBlock[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return fallback ? [{ type: "text", text: fallback }] : [];
    const blocks: MessageBlock[] = [];
    for (const item of parsed) {
      const row = objectOf(item);
      if (!row) continue;
      if (row.type === "text" && typeof row.text === "string") blocks.push({ type: "text", text: row.text });
      else if (row.type === "tool_use" && typeof row.id === "string" && typeof row.name === "string") {
        blocks.push({ type: "tool_use", id: row.id, name: row.name, input: "input" in row ? row.input : {} });
      } else if (row.type === "tool_result" && typeof row.tool_use_id === "string") {
        blocks.push({
          type: "tool_result",
          tool_use_id: row.tool_use_id,
          content: typeof row.content === "string" ? row.content : "",
        });
      }
    }
    if (!blocks.length && fallback) blocks.push({ type: "text", text: fallback });
    return blocks;
  } catch {
    return fallback ? [{ type: "text", text: fallback }] : [];
  }
}

/** Message row from BiomniMessage, including content blocks and file_ids. */
export function messageRecordView(
  message: {
    id: string;
    role: string;
    content: string;
    contentJson: string;
    status: string;
    finishReason: string;
    stopReason: string;
    error: string;
    platform: string;
    inputJson: string;
    aiDisclosure: string;
    createdAt: Date;
    startedAt: Date | null;
    completedAt: Date | null;
  },
  taskId: string,
): MessageRecordView {
  const base = messageView(
    { id: message.id, role: message.role, content: message.content, createdAt: message.createdAt, aiDisclosure: message.aiDisclosure },
    taskId,
  );
  let fileIds: string[] = [];
  try {
    const parsed = objectOf(JSON.parse(message.inputJson || "{}"));
    if (parsed && Array.isArray(parsed.file_ids)) {
      fileIds = parsed.file_ids.filter((item): item is string => typeof item === "string");
    }
  } catch {
    fileIds = [];
  }
  const platform = PLATFORM.has(message.platform) ? (message.platform as MessageRecordView["platform"]) : "web";
  const status = MESSAGE_STATUS.has(message.status) ? (message.status as MessageRecordView["status"]) : null;
  return {
    ...base,
    content: blocksFrom(message.contentJson, message.content),
    finish_reason: message.finishReason || null,
    status,
    stop_reason: message.stopReason || null,
    started_at: message.startedAt ? message.startedAt.toISOString() : null,
    completed_at: message.completedAt ? message.completedAt.toISOString() : null,
    error: message.error || null,
    platform,
    input: { file_ids: fileIds },
  };
}

export function messageList<T extends { id: string }>(rows: T[], hasMore: boolean): Omit<PublicMessageList, "data"> & { data: T[] } {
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

export function sendMessageResult<T, M>(task: T, userMessage: M | null): Omit<PublicSendMessageResult, "task" | "user_message"> & { task: T; user_message: M | null } {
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
