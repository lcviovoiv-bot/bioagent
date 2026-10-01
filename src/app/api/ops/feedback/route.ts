import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { listOpsFeedback } from "@/lib/feedback/service";

/** Feedback triage queue. Every reporter, filterable by status/category/keyword. */
export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const url = new URL(req.url);
  const status = url.searchParams.get("status") || undefined;
  const category = url.searchParams.get("category") || undefined;
  const q = url.searchParams.get("q") || undefined;
  const take = Number(url.searchParams.get("take") || "40");
  const skip = Number(url.searchParams.get("skip") || "0");

  const { feedback, total } = await listOpsFeedback({
    status,
    category,
    q,
    take: Number.isFinite(take) ? take : 40,
    skip: Number.isFinite(skip) ? skip : 0,
  });

  return NextResponse.json({
    feedback,
    total,
    admin: gate.admin.username,
  });
}
