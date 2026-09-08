import { NextResponse } from "next/server";
import { DEMO_USER_ID } from "@/lib/format";
import { updateIntakeAnswers } from "@/lib/intake/session";
import type { IntakeAnswers } from "@/lib/intake/types";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      sessionId?: string;
      answers?: IntakeAnswers;
      userId?: string;
    };
    if (!body.sessionId) return NextResponse.json({ error: "sessionId required" }, { status: 400 });
    const session = await updateIntakeAnswers(body.sessionId, body.answers || {}, body.userId || DEMO_USER_ID);
    return NextResponse.json({ session, cards: [{ kind: "intake", session }] });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "更新失败" }, { status: 400 });
  }
}
