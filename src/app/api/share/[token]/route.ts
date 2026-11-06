import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

/** Unauthenticated replay payload for an active public share token. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const share = await prisma.shareLink.findUnique({ where: { token } });
  if (!share || share.revokedAt) return NextResponse.json({ error: "share_not_found" }, { status: 404 });
  if (share.access !== "anyone") return NextResponse.json({ error: "share_requires_login" }, { status: 403 });
  const conversation = await prisma.conversation.findUnique({
    where: { id: share.conversationId },
    select: { id: true, title: true },
  });
  if (!conversation) return NextResponse.json({ error: "share_not_found" }, { status: 404 });
  const messages = await prisma.chatMessage.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "asc" },
    select: { id: true, role: true, content: true, payload: true, createdAt: true },
  });
  return NextResponse.json({
    title: conversation.title,
    includeFiles: share.includeFiles,
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      payload: m.payload,
      createdAt: m.createdAt,
    })),
  });
}
