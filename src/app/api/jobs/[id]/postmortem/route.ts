import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { enrichPostmortem } from "@/lib/ops/postmortem";

/** On-demand LLM-enriched postmortem for a failed job (owner-scoped). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
  const job = await prisma.job.findUnique({ where: { id }, select: { userId: true, status: true } });
  if (!job) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (job.userId !== userId) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (job.status !== "failed") {
    return NextResponse.json({ error: "job_not_failed" }, { status: 409 });
  }
  const pm = await enrichPostmortem(id);
  if (!pm) return NextResponse.json({ error: "postmortem_failed" }, { status: 500 });
  return NextResponse.json({ postmortem: pm });
}
