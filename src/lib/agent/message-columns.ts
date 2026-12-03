import { prisma } from "@/lib/db";

/**
 * 上游消息体的 9 个可列化键 → Message 列。上游消息 56 键恒同构、49/56 可空，
 * 这里只搬「需要排序 / 过滤 / 幂等」的键；其余继续留在 payload JSON。
 *
 * 归一原则：**只填能可靠推导的**。缺键一律落到迁移默认值（0 / "" / NULL / 1），
 * 不按 role 或正文猜 kind、不拿别处的 token 数凑 tokensUsed。
 */
export type DerivedMessageColumns = {
  messageIndex: number;
  externalId: string | null;
  kind: string;
  toolCallId: string | null;
  toolName: string | null;
  parentToolCallId: string | null;
  systemEventType: string;
  tokensUsed: number;
  isVisible: boolean;
};

const UPSTREAM_MESSAGE_ID = /^msg_[0-9a-z]+$/i;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function stringValue(payload: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return null;
}

/**
 * 派生 9 列。`index` 由调用方按会话分配（见 `nextMessageIndexBase`）；
 * 批量写入传入同一基准 + 偏移，避免逐行 SELECT。
 */
export function deriveMessageColumns(
  payloadJson: string | null | undefined,
  options: { index: number },
): DerivedMessageColumns {
  let parsed: unknown = {};
  try {
    parsed = JSON.parse(payloadJson || "{}");
  } catch {
    parsed = {};
  }
  const payload = record(parsed);

  const index = Number.isInteger(options.index) && options.index > 0 ? options.index : 0;
  const kind = stringValue(payload, ["message_kind", "kind", "messageKind"]) ?? "";
  const explicitEventType = stringValue(payload, ["system_event_type", "systemEventType"]);
  const toolCallId = stringValue(payload, ["tool_call_id", "toolCallId"]);
  const toolName = stringValue(payload, ["tool_name", "toolName"]);
  const parentToolCallId = stringValue(payload, ["parent_tool_call_id", "parentToolCallId"]);

  // 上游主键优先取声明字段；否则只认 msg_<hex> 形状，不把任意 id 当上游 id。
  const declaredId = stringValue(payload, ["message_id", "messageId"]);
  const rawId = stringValue(payload, ["id"]);
  const externalId =
    declaredId ?? (rawId && UPSTREAM_MESSAGE_ID.test(rawId) ? rawId : null);

  const rawTokens = payload.tokens_used ?? payload.tokensUsed;
  const tokensUsed =
    typeof rawTokens === "number" && Number.isInteger(rawTokens) && rawTokens > 0 ? rawTokens : 0;

  // 只有显式 false 才隐藏；缺失 / null / 非布尔一律按可见处理，避免把旧数据误藏。
  const isVisible = payload.is_visible === false || payload.isVisible === false ? false : true;

  return {
    messageIndex: index,
    externalId,
    kind,
    toolCallId,
    toolName,
    parentToolCallId,
    systemEventType: explicitEventType ?? "",
    tokensUsed,
    isVisible,
  };
}

/**
 * 只声明取号需要的一个方法：Prisma 的 Client / TransactionClient / Pick 都能
 * 结构匹配。这里走参数化 SQL 而不是 `aggregate`，一是不依赖生成到 Client 上的
 * 新字段（本仓 node_modules 是 junction，迁移期不会重生成），二是 max/count
 * 只是一次索引读，不需要 DMMF 参与。
 */
type MessageIndexDb = {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): PromiseLike<T>;
};

/**
 * 下一条消息的序号基准：取会话内 `max(messageIndex)`；为 0（迁移前旧行或空会话）
 * 时退回 `count(*)`，让新消息从旧行后面接上，不与 0 混排。
 *
 * 同一轮里多次写入复用这一个基准 + 偏移，不要每条单独 SELECT。
 * `db` 可传事务客户端，保证成员消息与租约 CAS 在同一事务里取号。
 *
 * **并发前提**：这是「先读 max 再 INSERT」，不是数据库自增。SQLite 同一时刻只有
 * 一个写者，但两个请求仍可能都先读到同一个 max，随后各写一条同序号的消息。本列
 * 不承担唯一性（没有 unique 约束），所以重复不会报错，只是并列；读路径按
 * `(messageIndex, createdAt, id)` 排序，并列时仍稳定。若将来需要严格单调，必须另
 * 加会话级计数器，或唯一索引 + 冲突重试，不能靠这里"看起来原子"。
 */
export async function nextMessageIndexBase(
  conversationId: string,
  db: MessageIndexDb = prisma,
): Promise<number> {
  const [{ maxIndex }] = await db.$queryRawUnsafe<Array<{ maxIndex: number | null }>>(
    'SELECT COALESCE(MAX("messageIndex"), 0) AS maxIndex FROM "Message" WHERE "conversationId" = ?',
    conversationId,
  );
  const max = Number(maxIndex ?? 0);
  if (max > 0) return max;
  const [{ total }] = await db.$queryRawUnsafe<Array<{ total: number }>>(
    'SELECT COUNT(*) AS total FROM "Message" WHERE "conversationId" = ?',
    conversationId,
  );
  return Number(total ?? 0);
}
