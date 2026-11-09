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
export function taskView(conversation: {
  id: string;
  title: string | null;
  createdAt: Date;
  projectId: string | null;
}): PublicTask {
  return {
    id: conversation.id,
    type: "task",
    created_at: conversation.createdAt.toISOString(),
    status: "idle",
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
