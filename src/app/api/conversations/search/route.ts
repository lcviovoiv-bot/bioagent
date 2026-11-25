import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * 自己的会话搜索（对齐上游 `GET /v2/agent/sessions/search`）。
 *
 * 范围只有一条：`q` 在**自己的**会话标题与消息正文里做大小写不敏感子串匹配。
 * 成员侧的共享搜索属于另一批端点（要过组织可见性），这里刻意不碰，避免把
 * 「搜自己的」和「搜别人共享给我的」混成一个口子。
 *
 * 匹配策略：先用 SQLite 的 LIKE（`contains`）做候选预筛，再在 JS 里用
 * `toLowerCase()` 复核，保证 ASCII 大小写与非 ASCII 子串都按字面命中；
 * 候选量有上限，结果 `take <= 20`，避免一个宽泛的词把整库拉进内存。
 */
const MAX_RESULTS = 20;
/** 标题候选是轻量行；正文候选取最近的若干条消息，够覆盖活跃会话即可。 */
const MAX_TITLE_CANDIDATES = 100;
const MAX_MESSAGE_CANDIDATES = 200;
const SNIPPET_RADIUS = 40;

type SearchResult = { id: string; title: string; snippet: string; createdAt: string };

function flatten(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** 命中点前后各取一段，两端超界时补省略号。 */
function excerpt(text: string, needle: string): string {
  const flat = flatten(text);
  const at = flat.toLowerCase().indexOf(needle);
  if (at < 0) {
    const head = flat.slice(0, SNIPPET_RADIUS * 2);
    return flat.length > head.length ? `${head}…` : head;
  }
  const start = Math.max(0, at - SNIPPET_RADIUS);
  const end = Math.min(flat.length, at + needle.length + SNIPPET_RADIUS);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  // 空白查询是「没给搜索词」，不是客户端错误：返回空结果而不是 400。
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  if (!q) return NextResponse.json({ results: [] }, { headers: { "cache-control": "no-store" } });

  const needle = q.toLowerCase();

  const titleHits = await prisma.conversation.findMany({
    where: { userId, title: { contains: q } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_TITLE_CANDIDATES,
    select: { id: true, title: true, createdAt: true },
  });

  const messageHits = await prisma.message.findMany({
    where: { conversation: { userId }, content: { contains: q } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_MESSAGE_CANDIDATES,
    select: { conversationId: true, content: true },
  });

  // 正文命中只带回会话 id，再按 userId 取一次会话头 —— 即便 someday 有人改坏了
  // 上面的过滤，这一步也不会把别人的会话带出来。
  const hitConversationIds = [...new Set(messageHits.map((row) => row.conversationId))];
  const matchedConversations = hitConversationIds.length
    ? await prisma.conversation.findMany({
        where: { id: { in: hitConversationIds }, userId },
        select: { id: true, title: true, createdAt: true },
      })
    : [];
  const conversationById = new Map(matchedConversations.map((row) => [row.id, row]));

  // 每个会话只保留一条结果：优先正文里的命中（信息量更大），其次标题。
  const results = new Map<string, SearchResult>();

  for (const hit of messageHits) {
    const conversation = conversationById.get(hit.conversationId);
    if (!conversation || results.has(conversation.id)) continue;
    if (!flatten(hit.content).toLowerCase().includes(needle)) continue;
    results.set(conversation.id, {
      id: conversation.id,
      title: conversation.title ?? "",
      snippet: excerpt(hit.content, needle),
      createdAt: conversation.createdAt.toISOString(),
    });
  }

  for (const hit of titleHits) {
    if (results.has(hit.id)) continue;
    if (!(hit.title ?? "").toLowerCase().includes(needle)) continue;
    results.set(hit.id, {
      id: hit.id,
      title: hit.title ?? "",
      snippet: excerpt(hit.title ?? "", needle),
      createdAt: hit.createdAt.toISOString(),
    });
  }

  const ordered = [...results.values()]
    .sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, MAX_RESULTS);

  return NextResponse.json({ results: ordered }, { headers: { "cache-control": "no-store" } });
}
