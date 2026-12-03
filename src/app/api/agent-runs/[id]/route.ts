import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { artifactToJson } from "@/lib/agent/runtime/artifact";
import { runReadWhere } from "@/lib/agent/runtime/run-access";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  const { id } = await ctx.params;
  const run = await prisma.agentRun.findFirst({ where: { id, ...runReadWhere(userId) } });
  if (!run) return NextResponse.json({ error: "run_not_found" }, { status: 404 });
  const [revisions, toolInvocations, artifacts, latestEvent] = await Promise.all([
    prisma.agentPlanRevision.findMany({ where: { runId: id }, orderBy: { revision: "desc" } }),
    prisma.agentToolInvocation.findMany({ where: { runId: id }, orderBy: { startedAt: "asc" } }),
    prisma.agentArtifact.findMany({ where: { runId: id, projectId: run.projectId, OR: [{ ownerUserId: userId }, { ownerUserId: run.userId }] }, orderBy: { createdAt: "asc" } }),
    prisma.agentRunEvent.findFirst({ where: { runId: id }, orderBy: { seq: "desc" }, select: { seq: true } }),
  ]);
  return NextResponse.json({ run, revisions, toolInvocations, artifacts: artifacts.map(artifactToJson), lastEventSeq: latestEvent?.seq ?? 0 });
}
