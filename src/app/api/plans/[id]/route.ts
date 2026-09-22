import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { syncJob } from "@/lib/hpc/jobs";

/** Plan plus its latest job, for the right-hand task card. Not proxied to Go. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  const plan = await prisma.analysisPlan.findFirst({ where: { id, userId } });
  if (!plan) return NextResponse.json({ error: "计划不存在" }, { status: 404 });
  const job = await prisma.job.findFirst({
    where: { planId: plan.id, userId },
    include: { bill: true },
    orderBy: { createdAt: "desc" },
  });
  let synced: unknown = job;
  if (job && !["completed", "failed", "paused_forfeit", "cancelled"].includes(job.status)) {
    try {
      synced = await syncJob(job.id, { request: req });
    } catch {
      synced = job;
    }
  }
  return NextResponse.json({ plan, job: synced });
}
