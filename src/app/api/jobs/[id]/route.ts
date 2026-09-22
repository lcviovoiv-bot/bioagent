import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { cancelJob, syncJob } from "@/lib/hpc/jobs";
import { prisma } from "@/lib/db";
import { describeResumeState, parseWorkflowMeta } from "@/lib/workflow/stages";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyJobCancel, proxyJobGet, safeJobId } from "@/lib/control/handlers";
import { localUserIdForRequest } from "@/lib/control/session-user";

async function ownedLocalJob(req: Request, id: string) {
  const userId = await localUserIdForRequest(req);
  if (!userId) return null;
  return prisma.job.findFirst({ where: { id, userId } });
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (controlProxyEnabled()) {
    if (!safeJobId(id)) return NextResponse.json({ error: "invalid id" }, { status: 400 });
    const local = await ownedLocalJob(req, id);
    if (!local) return proxyJobGet(req, id);
    const synced = await syncJob(id, { request: req });
    const resume = describeResumeState(parseWorkflowMeta(synced.workflowMetaJson));
    return NextResponse.json({ job: synced, resume });
  }
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const job = await prisma.job.findFirst({ where: { id, userId } });
  if (!job) return NextResponse.json({ error: "not found" }, { status: 404 });
  const synced = await syncJob(id, { request: req });

  // BioMaster `--resume` parity: surface a durable resume cursor derived from
  // PROJECT_LOG + step records, so a returning session knows where to continue
  // without replaying the chat transcript.
  const resume = describeResumeState(parseWorkflowMeta(synced.workflowMetaJson));

  return NextResponse.json({ job: synced, resume });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (controlProxyEnabled()) {
    if (!safeJobId(id)) return NextResponse.json({ error: "invalid id" }, { status: 400 });
    const local = await ownedLocalJob(req, id);
    if (!local) return proxyJobCancel(req, id);
    const job = await cancelJob(id, local.userId, { request: req });
    return NextResponse.json({ job });
  }
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const job = await cancelJob(id, userId, { request: req });
  return NextResponse.json({ job });
}

export async function PATCH() {
  return NextResponse.json({ error: "forceAccruedFen moved to /api/ops/jobs/:id" }, { status: 410 });
}
