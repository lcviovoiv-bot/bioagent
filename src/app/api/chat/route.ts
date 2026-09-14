import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { resolveUserId } from "@/lib/auth";
import { runZhisheng } from "@/lib/agent/engine";

export async function GET(req: Request) {
  const userId = await resolveUserId(req, { fallbackDemo: false });
  if (!userId) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  const conversationId = new URL(req.url).searchParams.get("conversationId");
  const conv = conversationId
    ? await prisma.conversation.findFirst({ where: { id: conversationId, userId } })
    : await prisma.conversation.findFirst({ where: { userId }, orderBy: { createdAt: "desc" } });
  if (!conv) return NextResponse.json({ messages: [], conversationId: "" });
  const messages = await prisma.message.findMany({
    where: { conversationId: conv.id },
    orderBy: { createdAt: "asc" },
  });
  return NextResponse.json({
    conversationId: conv.id,
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      cards: JSON.parse(m.payload || "{}").cards || [],
    })),
  });
}

export async function POST(req: Request) {
  const userId = (await resolveUserId(req))!;
  const body = (await req.json()) as { query?: string; conversationId?: string };
  if (!body.query?.trim()) return NextResponse.json({ error: "query required" }, { status: 400 });
  const result = await runZhisheng({ query: body.query, userId, conversationId: body.conversationId });
  return NextResponse.json(result);
}
