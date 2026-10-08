import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { syncJob } from "@/lib/hpc/jobs";
import { healAnalysisPlan } from "@/lib/plan/input-binding";
import { listBindableProjectFiles } from "@/lib/uploads/project-files";

/** Plan plus its latest job, for the right-hand task card. Not proxied to Go. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  const found = await prisma.analysisPlan.findFirst({ where: { id, userId } });
  if (!found) return NextResponse.json({ error: "计划不存在" }, { status: 404 });
  const healed = await healAnalysisPlan(found);
  const plan = healed.plan;
  const query = new URL(req.url).searchParams.get("q") || new URL(req.url).searchParams.get("query") || "";
  let boundIds: string[] = [];
  try {
    const params = JSON.parse(plan.paramsJson || "{}") as { inputFileIds?: unknown };
    if (Array.isArray(params.inputFileIds)) boundIds = params.inputFileIds.map(String).filter(Boolean);
  } catch {
    boundIds = [];
  }
  const bindableFiles = await listBindableProjectFiles({
    projectId: plan.projectId,
    pipelineId: plan.pipelineId,
    boundIds,
    query,
  });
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
  return NextResponse.json({
    plan,
    job: synced,
    bindableFiles,
    ...(healed.notice ? { inputBindingNotice: healed.notice } : {}),
  });
}
