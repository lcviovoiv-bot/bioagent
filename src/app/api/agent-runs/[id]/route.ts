import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const run = await prisma.agentRun.findFirst({ where: { id, userId } });
  if (!run) return NextResponse.json({ error: "run_not_found" }, { status: 404 });
  const [revisions, toolInvocations, artifacts, latestEvent] = await Promise.all([
    prisma.agentPlanRevision.findMany({ where: { runId: id }, orderBy: { revision: "desc" } }),
    prisma.agentToolInvocation.findMany({ where: { runId: id }, orderBy: { startedAt: "asc" } }),
    prisma.agentArtifact.findMany({ where: { runId: id, ownerUserId: userId }, orderBy: { createdAt: "asc" } }),
    prisma.agentRunEvent.findFirst({ where: { runId: id }, orderBy: { seq: "desc" }, select: { seq: true } }),
  ]);
  return NextResponse.json({ run, revisions, toolInvocations, artifacts: artifacts.map((artifact) => ({ ...artifact, sizeBytes: artifact.sizeBytes.toString() })), lastEventSeq: latestEvent?.seq ?? 0 });
}
