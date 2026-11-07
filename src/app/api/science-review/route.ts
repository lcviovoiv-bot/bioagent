import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { chatCompletion, resolveLlmConfig } from "@/lib/agent/llm-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Review = {
  approach: string[];
  materials: string[];
  hallucinations: string[];
  limitations: string[];
};

const SYSTEM = `You are the independent scientific reviewer for a BioAgent research session.
Review only the material supplied. Do not invent references, data, methods, or results.
Return a single JSON object with exactly these keys:
- "approach": array of concise findings about study design, controls, statistics and causal claims
- "materials": array of findings about data, code, parameters, provenance and reproducibility
- "hallucinations": array of suspected unsupported or contradicted claims; empty if none
- "limitations": array of limitations and what would be needed to resolve them
Every item must be a short sentence. Use plain text, no markdown. If the session is too thin to review, say so in "limitations".`;

function strings(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim()).slice(0, 12);
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}

function parseReview(text: string): Review | undefined {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    return {
      approach: strings(parsed.approach),
      materials: strings(parsed.materials),
      hallucinations: strings(parsed.hallucinations),
      limitations: strings(parsed.limitations),
    };
  } catch {
    return undefined;
  }
}

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const body = (await req.json().catch(() => ({}))) as { conversationId?: unknown; messageId?: unknown };
  if (typeof body.conversationId !== "string" || typeof body.messageId !== "string") {
    return NextResponse.json({ error: "invalid_review_request" }, { status: 400 });
  }
  const conversation = await prisma.conversation.findFirst({
    where: { id: body.conversationId, userId },
    select: { id: true },
  });
  if (!conversation) return NextResponse.json({ error: "conversation_not_found" }, { status: 404 });
  const message = await prisma.message.findFirst({
    where: { id: body.messageId, conversationId: conversation.id },
    select: { id: true, payload: true },
  });
  if (!message) return NextResponse.json({ error: "message_not_found" }, { status: 404 });

  const history = await prisma.message.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "asc" },
    select: { role: true, content: true },
  });
  if (history.length === 0) return NextResponse.json({ error: "review_material_missing" }, { status: 422 });
  const transcript = history
    .slice(-16)
    .map((row) => row.role.toUpperCase() + ": " + row.content.slice(0, 6000))
    .join("\n\n")
    .slice(0, 48_000);

  const config = resolveLlmConfig();
  if (!config.apiKey) return NextResponse.json({ error: "review_model_unavailable" }, { status: 503 });
  try {
    const completion = await chatCompletion({
      config,
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: "Review this session transcript:\n\n" + transcript },
      ],
    });
    const review = parseReview(completion.message.content ?? "");
    if (!review) return NextResponse.json({ error: "review_response_invalid" }, { status: 502 });
    let payload: Record<string, unknown> = {};
    try { payload = JSON.parse(message.payload || "{}") as Record<string, unknown>; } catch { payload = {}; }
    payload.scienceReview = review;
    await prisma.message.update({ where: { id: message.id }, data: { payload: JSON.stringify(payload) } });
    return NextResponse.json({ review });
  } catch {
    return NextResponse.json({ error: "review_model_failed" }, { status: 503 });
  }
}
