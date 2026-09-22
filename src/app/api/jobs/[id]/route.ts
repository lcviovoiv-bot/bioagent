import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { cancelJob, syncJob } from "@/lib/hpc/jobs";
import { prisma } from "@/lib/db";
import { describeResumeState, parseWorkflowMeta } from "@/lib/workflow/stages";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyJobCancel, proxyJobGet } from "@/lib/control/handlers";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (controlProxyEnabled()) return proxyJobGet(req, (await ctx.params).id);
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
  const job = await prisma.job.findFirst({ where: { id, userId } });
  if (!job) return NextResponse.json({ error: "not found" }, { status: 404 });
  const synced = await syncJob(id);

  // BioMaster `--resume` parity: surface a durable resume cursor derived from
  // PROJECT_LOG + step records, so a returning session knows where to continue
  // without replaying the chat transcript.
  const resume = describeResumeState(parseWorkflowMeta(synced.workflowMetaJson));

  return NextResponse.json({ job: synced, resume });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (controlProxyEnabled()) return proxyJobCancel(req, (await ctx.params).id);
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
  const job = await cancelJob(id, userId);
  return NextResponse.json({ job });
}

export async function PATCH() {
  return NextResponse.json({ error: "forceAccruedFen moved to /api/ops/jobs/:id" }, { status: 410 });
}
