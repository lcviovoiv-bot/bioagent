import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { createDraftPlan, ensureProject } from "@/lib/hpc/jobs";
import { prisma } from "@/lib/db";

export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const plans = await prisma.analysisPlan.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 20 });
  return NextResponse.json({ plans });
}

export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = (await req.json()) as {
    pipelineId?: string;
    sampleCount?: number;
    cpus?: number;
    params?: Record<string, unknown>;
  };
  if (!body.pipelineId) return NextResponse.json({ error: "pipelineId required" }, { status: 400 });
  const project = await ensureProject(userId);
  try {
    const plan = await createDraftPlan({
      userId,
      projectId: project.id,
      pipelineId: body.pipelineId,
      sampleCount: body.sampleCount,
      cpus: body.cpus,
      params: body.params,
    });
    return NextResponse.json({ plan });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 400 });
  }
}
