import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { runZhisheng } from "@/lib/agent/engine";
import { parseWorkbenchMode } from "@/lib/workbench/mode";

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const conversationId = new URL(req.url).searchParams.get("conversationId");
  if (!conversationId) return NextResponse.json({ messages: [] });
  // Existence is reported separately from messages: a freshly attached thread
  // (continue-this-analysis) legitimately has zero turns, and the client must
  // be able to tell that apart from "thread deleted / not yours".
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    select: { id: true },
  });
  const messages = await prisma.message.findMany({
    where: { conversationId, conversation: { userId } },
    orderBy: { createdAt: "asc" },
  });
  return NextResponse.json({
    conversationExists: Boolean(conversation),
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      cards: JSON.parse(m.payload || "{}").cards || [],
    })),
  });
}

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const body = (await req.json()) as { query?: string; conversationId?: string; mode?: string; planId?: string };
  if (!body.query?.trim()) return NextResponse.json({ error: "query required" }, { status: 400 });
  const mode = parseWorkbenchMode(body.mode) ?? undefined;
  const result = await runZhisheng({
    query: body.query,
    userId,
    conversationId: body.conversationId,
    mode,
    planId: body.planId,
    billingRequest: req,
  });
  return NextResponse.json(result);
}
