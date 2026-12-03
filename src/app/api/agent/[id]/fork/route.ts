import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireOwnedConversation } from "../../sessions/_lib/guard";
import { getSessionSummary } from "../../sessions/_lib/session-store";
import { prismaSessionStateStore, type SessionVisibility } from "../../sessions/_lib/session-state";
import { deriveMessageColumns } from "@/lib/agent/message-columns";

/**
 * `POST /api/agent/[id]/fork` —— 从某个会话（可指定到某条消息）复制出一个新任务。
 *
 * 与 `POST /api/conversations/[id]/fork` 的区别只有两处，都是上游缺口的补齐：
 *  1. 新会话在 `AgentSessionState.forkedFromId` 里记下血缘，`GET /forks` 才能
 *     反查「这个任务被复制出过几次」；
 *  2. 原会话的透传参数（模型档位、auto_mode、agent_swarm）一并继承——fork 的
 *     语义是「从这儿接着走」，模型档位退回默认会让用户莫名其妙地换了模型。
 *
 * `messageId` 必须是本会话的消息：给了别人的 id 就退化成「从头复制」，不报错
 * （上游同样忽略无法定位的游标），但不会串到别的会话里。
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const messageId = typeof body.messageId === "string" ? body.messageId : "";
  const title = typeof body.title === "string" && body.title.trim() ? body.title.trim() : null;

  const messages = await prisma.message.findMany({
    where: { conversationId: id },
    orderBy: { createdAt: "asc" },
    select: { id: true, role: true, content: true, payload: true },
  });

  let copied = messages;
  if (messageId) {
    const index = messages.findIndex((message) => message.id === messageId);
    if (index >= 0) copied = messages.slice(0, index + 1);
  }

  const source = await prisma.conversation.findFirst({
    where: { id, userId: owned.userId },
    select: { title: true, skill: true, projectId: true },
  });

  const created = await prisma.conversation.create({
    data: {
      userId: owned.userId,
      projectId: source?.projectId ?? null,
      title: title ?? `${source?.title?.trim() || "未命名任务"}（副本）`,
      skill: source?.skill ?? null,
    },
    select: { id: true },
  });

  if (copied.length) {
    await prisma.message.createMany({
      data: copied.map((message, index) => ({
        conversationId: created.id,
        role: message.role,
        content: message.content,
        payload: message.payload,
        // 复制出的会话重新从 1 编号；其余列从 payload 重新归一，旧行也能补上
        // kind / tool 等可推导值。
        ...deriveMessageColumns(message.payload, { index: index + 1 }),
      })),
    });
  }

  const store = prismaSessionStateStore();
  const sourceState = await store.get(id);
  await store.patch(created.id, {
    forkedFromId: id,
    visibility: (sourceState?.visibility ?? "") as SessionVisibility,
    options: sourceState?.options ?? {},
  });

  const session = await getSessionSummary(owned.userId, created.id, store);
  return NextResponse.json({ session, forkedFrom: id, copiedMessages: copied.length }, { status: 201 });
}
