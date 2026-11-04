import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth";
import { FeedbackError } from "@/lib/feedback/rules";
import { updateFeedbackStatus } from "@/lib/feedback/service";

/**
 * Triage one report: move status and/or leave an admin note.
 *
 * This is the customer-facing resolution path — it stamps the handling admin
 * and closes out a report — so it needs the project's highest role. The
 * `/admin` console already hides the buttons behind `role === "super"`, but
 * that check is client-side; enforce it here or any active admin session can
 * dispose of a report.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireSuperAdmin(req);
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
