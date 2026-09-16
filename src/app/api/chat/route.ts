import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId, unauthorized } from "@/lib/auth";
import { runZhisheng } from "@/lib/agent/engine";

export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const conversationId = new URL(req.url).searchParams.get("conversationId");
  if (!conversationId) return NextResponse.json({ messages: [] });
  const messages = await prisma.message.findMany({
    where: { conversationId, conversation: { userId } },
    orderBy: { createdAt: "asc" },
  });
  return NextResponse.json({
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      cards: JSON.parse(m.payload || "{}").cards || [],
    })),
  });
}

export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = (await req.json()) as { query?: string; conversationId?: string };
  if (!body.query?.trim()) return NextResponse.json({ error: "query required" }, { status: 400 });
  const result = await runZhisheng({ query: body.query, userId, conversationId: body.conversationId });
  return NextResponse.json(result);
}
