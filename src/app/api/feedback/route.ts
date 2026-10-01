import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { FeedbackError } from "@/lib/feedback/rules";
import { createFeedback, listUserFeedback } from "@/lib/feedback/service";

/** The caller's own reports, newest first. */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const url = new URL(req.url);
  const take = Number(url.searchParams.get("take") || "20");
  const skip = Number(url.searchParams.get("skip") || "0");

  const { feedback, total } = await listUserFeedback(userId, {
    take: Number.isFinite(take) ? take : 20,
    skip: Number.isFinite(skip) ? skip : 0,
  });
  return NextResponse.json({ feedback, total });
}

/** File a report. */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  try {
    const body = await req.json().catch(() => ({}));
    const feedback = await createFeedback({
      userId,
      category: (body as Record<string, unknown>).category,
      title: (body as Record<string, unknown>).title,
      content: (body as Record<string, unknown>).content,
      contact: (body as Record<string, unknown>).contact,
    });
    return NextResponse.json({ feedback });
  } catch (e) {
    if (e instanceof FeedbackError) {
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
    return NextResponse.json({ error: "提交失败，请稍后重试" }, { status: 500 });
  }
}
