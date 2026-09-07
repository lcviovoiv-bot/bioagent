import { NextResponse } from "next/server";
import { runChat } from "@/lib/agent/provider";
import { loadHistory } from "@/lib/agent/engine";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const conversationId = searchParams.get("conversationId");
  if (!conversationId) return NextResponse.json({ messages: [] });
  const messages = await loadHistory(conversationId);
  return NextResponse.json({
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      cards: JSON.parse(m.payload || "{}"),
    })),
  });
}

export async function POST(req: Request) {
  const body = (await req.json()) as { query?: string; conversation_id?: string; conversationId?: string };
  const query = body.query?.trim();
  if (!query) return NextResponse.json({ error: "query required" }, { status: 400 });
  const result = await runChat({
    query,
    conversationId: body.conversation_id || body.conversationId,
  });
  return NextResponse.json({
    conversation_id: result.conversationId,
    reply: result.reply,
    cards: result.cards,
  });
}
