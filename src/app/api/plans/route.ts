import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { createDraftPlan, ensureProject } from "@/lib/hpc/jobs";
import { prisma } from "@/lib/db";

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const plans = await prisma.analysisPlan.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 20 });
  return NextResponse.json({ plans });
}

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const body = (await req.json()) as {
    pipelineId?: string;
    sampleCount?: number;
    cpus?: number;
    params?: Record<string, unknown>;
    /** Chat thread that asked for this draft, so the sidebar can pair them. */
    conversationId?: string;
  };
  if (!body.pipelineId) return NextResponse.json({ error: "pipelineId required" }, { status: 400 });
  const project = await ensureProject(userId);
  // Only accept a thread the caller actually owns.
  const ownedConversation = body.conversationId
    ? await prisma.conversation.findFirst({ where: { id: body.conversationId, userId }, select: { id: true } })
    : null;
  try {
    const plan = await createDraftPlan({
      userId,
      projectId: project.id,
      conversationId: ownedConversation?.id,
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
