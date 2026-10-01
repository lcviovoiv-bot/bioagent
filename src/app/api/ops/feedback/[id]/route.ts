import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { FeedbackError } from "@/lib/feedback/rules";
import { updateFeedbackStatus } from "@/lib/feedback/service";

/** Triage one report: move status and/or leave an admin note. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as {
    status?: unknown;
    adminNote?: unknown;
  };

  try {
    const feedback = await updateFeedbackStatus({
      id,
      status: body.status,
      adminNote: body.adminNote,
      adminUserId: gate.admin.id,
    });
    return NextResponse.json({ feedback });
  } catch (e) {
    if (e instanceof FeedbackError) {
      const code = e.message;
      return NextResponse.json({ error: code }, { status: code === "not_found" ? 404 : 400 });
    }
    return NextResponse.json({ error: "更新失败" }, { status: 500 });
  }
}
