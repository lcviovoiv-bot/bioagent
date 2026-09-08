import { NextResponse } from "next/server";
import { DEMO_USER_ID } from "@/lib/format";
import { startTestIntake } from "@/lib/intake/session";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      query?: string;
      schemaId?: string;
      testServiceId?: string;
      conversationId?: string;
      conversation_id?: string;
      userId?: string;
    };
    const session = await startTestIntake({
      userId: body.userId || DEMO_USER_ID,
      conversationId: body.conversationId || body.conversation_id,
      query: body.query,
      schemaId: body.schemaId,
      testServiceId: body.testServiceId,
    });
    return NextResponse.json({
      session,
      cards: [{ kind: "intake", session }],
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "启动委托失败" }, { status: 400 });
  }
}
