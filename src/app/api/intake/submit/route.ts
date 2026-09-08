import { NextResponse } from "next/server";
import { DEMO_USER_ID } from "@/lib/format";
import { submitTestIntake } from "@/lib/intake/session";
import type { IntakeAnswers } from "@/lib/intake/types";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      sessionId?: string;
      answers?: IntakeAnswers;
      userId?: string;
    };
    if (!body.sessionId) return NextResponse.json({ error: "sessionId required" }, { status: 400 });
    const result = await submitTestIntake(body.sessionId, {
      answers: body.answers,
      userId: body.userId || DEMO_USER_ID,
      createQuote: true,
    });
    const cards = [];
    if (result.session) cards.push({ kind: "intake", session: result.session });
    if (result.quote) cards.push({ kind: "quote", quote: result.quote });
    return NextResponse.json({
      ...result,
      reply: `委托信息已收齐，已按选项计价生成报价（报价单即测试清单，合计 ${result.session.pricing?.total || result.quote?.total || ""}）。确认后可下单。`,
      cards,
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "提交失败" }, { status: 400 });
  }
}
