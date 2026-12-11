import { prisma } from "@/lib/db";
import { listClarificationRecords, toClarificationState } from "@/lib/agent/clarification-state";
import type { ClarificationState } from "@/lib/agent/clarification-contract";
import { traceEventsFromPayload, type TraceEvent } from "@/lib/agent/chat-trace";
import { normalizeAiDisclosure } from "@/lib/agent/ai-disclosure";
import { projectConversationRunEvents } from "@/lib/agent/run-event-projection";
import { mergeRunEvents } from "@/lib/agent/run-event-format";
import type { ProjectedRunEvent } from "@/lib/agent/run-event-format";
import { apiFilesHref } from "@/lib/workbench/run-results";
import {
  identityFromColumns,
  identityFromRequestOnly,
  isEmptyIdentityColumns,
  type ModelIdentity,
} from "@/lib/agent/model-identity";
import { readModelIdentityColumns, readSessionOptions } from "@/lib/agent/model-identity-store";

/**
 * One read model for a conversation transcript.
 *
 * Both GET /api/chat?conversationId= and GET /api/conversations/[id] use this so
 * a task opened from the rail and a task reloaded in the chat column always show
 * the same cards, legacy thinking/a1 timeline and the normalized traceEvents
 * timeline. Ownership is enforced here, once.
 */

export type ShapedAttachment = {
  id?: string;
  name: string;
  sizeBytes?: number;
  /** Canonical /api/files/... preview URL when relPath is known. */
  href?: string;
};

export type ShapedMessage = {
  id: string;
  role: string;
  content: string;
  cards: unknown[];
  thinking: unknown[];
  a1Events: unknown[];
  traceEvents: TraceEvent[];
  artifacts: unknown[];
  /** 本轮模型降级事实；无降级的轮次与旧行为 `null`。 */
  modelSwitch: ModelSwitchInfo | null;
  /** User-turn uploads (Biomni paste / attach chips). */
  attachments: ShapedAttachment[];
  createdAt: string;
  clarificationState?: ClarificationState;
  /** WP7-h: marker on assistant turns ("" / absent for legacy rows). */
  aiDisclosure?: string;
  /**
   * 消息的列化视图。`index` 为 0 的是迁移前旧行，读路径仍按 createdAt 排序。
   * 其余字段是 payload 里同名键的投影，缺键时给默认值（"" / 0 / null / true），
   * 不从正文猜。
   */
  index: number;
  kind: string;
  tool_call_id: string | null;
  tool_name: string | null;
  system_event_type: string;
  tokens_used: number;
  is_visible: boolean;
};

function payloadObject(payload: string | null): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(payload || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Read the cards of a persisted payload without throwing on historical JSON
 * shapes (null/primitive/array, corrupt text, or a record without a cards
 * array). A malformed payload simply has no cards.
 */
export function messageCards(payload: string | null): unknown[] {
  const cards = payloadObject(payload).cards;
  return Array.isArray(cards) ? cards : [];
}

/** Strict A1 timeline; absent on native tool-calling turns. */
export function messageA1Events(payload: string | null): unknown[] {
  const events = payloadObject(payload).a1Events;
  return Array.isArray(events) ? events : [];
}

/** Display-only reasoning log; absent on turns that used no tools. */
export function messageThinking(payload: string | null): unknown[] {
  const thinking = payloadObject(payload).thinking;
  return Array.isArray(thinking) ? thinking : [];
}

/** Result files collected for this turn (kernel outputs), never absolute paths. */
export function messageArtifacts(payload: string | null): unknown[] {
  const artifacts = payloadObject(payload).artifacts;
  if (!Array.isArray(artifacts)) return [];
  return artifacts.filter((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const href = (entry as { href?: unknown }).href;
    const name = (entry as { name?: unknown }).name;
    return typeof href === "string" && href.startsWith("/api/files/") && typeof name === "string";
  });
}

/** Uploads the researcher attached to this user turn (paste / + menu). */
export function messageAttachments(payload: string | null, userId?: string): ShapedAttachment[] {
  const raw = payloadObject(payload).attachments;
  if (!Array.isArray(raw)) return [];
  const out: ShapedAttachment[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as { id?: unknown; name?: unknown; sizeBytes?: unknown; relPath?: unknown; href?: unknown };
    if (typeof record.name !== "string" || !record.name.trim()) continue;
    const attachment: ShapedAttachment = { name: record.name.trim() };
    if (typeof record.id === "string" && record.id) attachment.id = record.id;
    if (typeof record.sizeBytes === "number" && Number.isFinite(record.sizeBytes) && record.sizeBytes >= 0) {
      attachment.sizeBytes = record.sizeBytes;
    }
    if (typeof record.href === "string" && record.href.startsWith("/api/files/")) {
      attachment.href = record.href;
    } else if (typeof record.relPath === "string" && record.relPath && userId) {
      const href = apiFilesHref(userId, record.relPath);
      if (href) attachment.href = href;
    }
    out.push(attachment);
  }
  return out;
}

/** Parse the normalized timeline; legacy rows return [] (never invented). */
export function messageTraceEvents(payload: string | null): TraceEvent[] {
  return traceEventsFromPayload(payload);
}

/**
 * 本轮模型降级的结构化事实（`src/lib/models/fallback.ts` 写入）。
 *
 * 只读 payload，不从正文猜 —— 旧行没有这个键就是 `null`。`from` / `to` 任一
 * 为空时也返回 `null`：缺模型名的提示没有信息量，不如不渲染。
 *
 * `scope` 走**严格白名单**（站点原实现：`"turn"===scope||"session"===scope` 之外
 * 一律丢弃整条）。不要给缺省值 —— 缺 scope 的提示该按"不认识"处理，
 * 而不是猜成 session 后说"余下部分由它继续"。
 */
export type ModelSwitchInfo = {
  reason: "capacity" | "context" | "safety" | "unusableResponse" | "other";
  from: string;
  to: string;
  scope: "session" | "turn";
  code: string | null;
};

const MODEL_SWITCH_INFO_REASONS = new Set<ModelSwitchInfo["reason"]>([
  "capacity",
  "context",
  "safety",
  "unusableResponse",
  "other",
]);

/**
 * 把一条"降级事实"收窄成 `ModelSwitchInfo`。
 *
 * 入参既可能是 payload 里的原始对象，也可能是 `/api/chat` 已经成形的一行，
 * 所以单拎出来：`messageModelSwitch()` 与任务页的会话级状态机共用同一套判据。
 */
export function toModelSwitchInfo(raw: unknown): ModelSwitchInfo | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const from = typeof record.from === "string" ? record.from : "";
  const to = typeof record.to === "string" ? record.to : "";
  const scope = record.scope;
  if (!from || !to) return null;
  if (scope !== "session" && scope !== "turn") return null;
  const reason = typeof record.reason === "string" && MODEL_SWITCH_INFO_REASONS.has(record.reason as ModelSwitchInfo["reason"])
    ? (record.reason as ModelSwitchInfo["reason"])
    : "other";
  return {
    reason,
    from,
    to,
    scope,
    code: typeof record.code === "string" ? record.code : null,
  };
}

export function messageModelSwitch(payload: string | null): ModelSwitchInfo | null {
  return toModelSwitchInfo(payloadObject(payload).modelSwitch);
}

/** Shape one persisted Message row into the conversation read model. */
export function shapeMessage(
  message: {
    id: string;
    role: string;
    content: string;
    payload: string;
    createdAt: Date;
    aiDisclosure?: string | null;
    messageIndex?: number | null;
    kind?: string | null;
    toolCallId?: string | null;
    toolName?: string | null;
    systemEventType?: string | null;
    tokensUsed?: number | null;
    isVisible?: boolean | null;
  },
  state?: ClarificationState,
  options?: { userId?: string },
): ShapedMessage {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    cards: messageCards(message.payload),
    thinking: messageThinking(message.payload),
    a1Events: messageA1Events(message.payload),
    traceEvents: messageTraceEvents(message.payload),
    artifacts: messageArtifacts(message.payload),
    modelSwitch: messageModelSwitch(message.payload),
    attachments: messageAttachments(message.payload, options?.userId),
    createdAt: message.createdAt.toISOString(),
    index: message.messageIndex ?? 0,
    kind: message.kind ?? "",
    tool_call_id: message.toolCallId ?? null,
    tool_name: message.toolName ?? null,
    system_event_type: message.systemEventType ?? "",
    tokens_used: message.tokensUsed ?? 0,
    is_visible: message.isVisible !== false,
    ...(state ? { clarificationState: state } : {}),
    ...(normalizeAiDisclosure(message.aiDisclosure) ? { aiDisclosure: normalizeAiDisclosure(message.aiDisclosure) } : {}),
  };
}

export type ConversationView = {
  conversation: {
    id: string;
    title: string;
    projectId: string | null;
    createdAt: string;
    /**
     * Skill slug this thread started with, when it had one. The task topbar
     * falls back to it after a reload / new tab, where neither the `?skill=`
     * query nor the draft page's in-memory state survives. `null` for every
     * thread created before Conversation.skill existed — never invented here.
     */
    skill: string | null;
  };
  messages: Array<ShapedMessage | ProjectedRunEvent>;
  /**
   * 「这条会话按什么模型参数跑的」——请求原值 + 服务端解析结果。
   *
   * 列化后直接读 `Conversation` 的 additive 列；迁移前的旧行回退到
   * `AgentSessionState.optionsJson` 的对应键，`resolved` 一律空串（不拿今天的
   * 部署映射冒充当时的解析结果）。
   */
  model_identity: ModelIdentity;
};

/**
 * Load the full transcript of one owned conversation. Returns null when the
 * conversation does not exist for this user, so callers can answer 404 without
 * leaking existence.
 */
export async function loadConversationView(input: {
  conversationId: string;
  userId: string;
}): Promise<ConversationView | null> {
  return loadViewAs(input.conversationId, input.userId);
}

/**
 * Load the transcript on behalf of a proven reader (project member / workspace
 * viewer). `ownerUserId` is the conversation owner, not the caller: every
 * owner-scoped sub-query (messages, cards, run events, attachment paths) keeps
 * reading the owner's rows, because the reader may only view them.
 *
 * SECURITY: callers MUST first prove read access with
 * `resolveConversationAccess()`; this function does not re-check membership.
 */
export async function loadSharedConversationView(input: {
  conversationId: string;
  ownerUserId: string;
}): Promise<ConversationView | null> {
  return loadViewAs(input.conversationId, input.ownerUserId);
}

async function loadViewAs(conversationId: string, ownerUserId: string): Promise<ConversationView | null> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId: ownerUserId },
    select: { id: true, title: true, projectId: true, createdAt: true, skill: true },
  });
  if (!conversation) return null;
  // 模型身份：列是事实，旧行（迁移前）回退到 optionsJson 的请求键。
  // 解析结果不补——那段历史当时没落库，补出来就是编造。
  const identityColumns = await readModelIdentityColumns(conversation.id);
  const modelIdentity: ModelIdentity =
    identityColumns && !isEmptyIdentityColumns(identityColumns)
      ? identityFromColumns(identityColumns)
      : identityFromRequestOnly(await readSessionOptions(conversation.id));
  const messageWhere = { conversationId: conversation.id, conversation: { userId: ownerUserId } };
  // 全会话没有非 0 序号（迁移前旧库）时沿用原排序；一旦有新行，序号优先，
  // index=0 的旧行自然排在最前并按 createdAt 稳定。
  const indexAggregate = await prisma.message.aggregate({
    where: messageWhere,
    _max: { messageIndex: true },
  });
  const hasIndexedRows = (indexAggregate._max.messageIndex ?? 0) > 0;
  const rows = await prisma.message.findMany({
    where: messageWhere,
    orderBy: hasIndexedRows
      ? [{ messageIndex: "asc" }, { createdAt: "asc" }, { id: "asc" }]
      : { createdAt: "asc" },
  });
  // Card life cycle is derived from persisted rows, never from the client. A
  // reload therefore sees submitted/superseded cards as read-only, and a stale
  // pending card cannot be reused after the conversation moved on.
  const records = await listClarificationRecords({
    conversationId: conversation.id,
    userId: ownerUserId,
  });
  const states = new Map<string, ClarificationState>();
  records.forEach((record, index) => {
    states.set(record.messageId, toClarificationState(record, records.slice(index + 1)));
  });
  const shaped = rows.map((row) => shapeMessage(row, states.get(row.id), { userId: ownerUserId }));
  // Run logs are projected into the transcript on read: the same lines the live
  // SSE showed, placed after the turn that started the run. Nothing is written
  // to Message, so model history and card lifecycles stay untouched.
  const runEvents = await projectConversationRunEvents({
    conversationId: conversation.id,
    userId: ownerUserId,
    messages: shaped.map((message) => ({ cards: message.cards })),
  });
  return {
    conversation: {
      id: conversation.id,
      // title is nullable in the schema; an untitled thread reports "".
      title: conversation.title ?? "",
      projectId: conversation.projectId,
      createdAt: conversation.createdAt.toISOString(),
      skill: conversation.skill ?? null,
    },
    messages: mergeRunEvents(shaped, runEvents),
    model_identity: modelIdentity,
  };
}
