import { NextResponse } from "next/server";
import { chatCompletion, resolveLlmConfig } from "@/lib/agent/llm-client";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    assertSameOrigin(req);
    const body = (await req.json().catch(() => null)) as { question?: unknown; answer?: unknown } | null;
    const question = typeof body?.question === "string" ? body.question.slice(0, 4000) : "";
    const answer = typeof body?.answer === "string" ? body.answer.slice(0, 12000) : "";
    if (!answer.trim()) return NextResponse.json({ questions: [] });
    const config = resolveLlmConfig();
    const completion = await chatCompletion({
      config,
      messages: [
        { role: "system", content: "Generate up to 6 short, specific follow-up questions a scientist could ask next. Base them only on the answer and question. Return a JSON array of strings, no markdown." },
        { role: "user", content: "Question:\n" + question + "\n\nAnswer:\n" + answer },
      ],
    });
    const text = completion.message.content || "";
    const match = text.match(/\[[\s\S]*\]/);
    const parsed: unknown = match ? JSON.parse(match[0]) : [];
    const questions = Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, 6).map((item) => item.trim())
      : [];
    return NextResponse.json({ questions });
  } catch {
    return NextResponse.json({ questions: [] });
  }
}
