import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { deriveMessageColumns } from "@/lib/agent/message-columns";

/** Copy a conversation (messages up to the clicked one) into a new task. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await params;
  const conversation = await prisma.conversation.findFirst({
    where: { id, userId },
    select: { id: true, title: true, projectId: true, skill: true },
  });
  if (!conversation) return NextResponse.json({ error: "conversation_not_found" }, { status: 404 });

  const body = (await req.json().catch(() => ({}))) as { messageId?: unknown };
  const messageId = typeof body.messageId === "string" ? body.messageId : "";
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

  const created = await prisma.conversation.create({
    data: {
      userId,
      projectId: conversation.projectId,
      title: conversation.title ? conversation.title + " (copy)" : "复制任务",
      // 复制出来的任务继续同一个分析，顶栏技能标签也要跟过去：新任务页只从
      // `?skill=` 和会话记录取标签，不带这一列就等于又把它弄丢了。
      skill: conversation.skill,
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
        ...deriveMessageColumns(message.payload, { index: index + 1 }),
      })),
    });
  }
  return NextResponse.json({ id: created.id });
}
