import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { createDraftPlan, ensureProject } from "@/lib/hpc/jobs";
import { getPipeline } from "@/lib/pipelines/catalog";
import { inferSampleCountFromFastq } from "@/lib/data/fastq";
import { prisma } from "@/lib/db";
import { readReviewedSequence } from "@/lib/agent/runtime/reviewed-input";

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
    memMb?: number;
    timeSec?: number;
    params?: Record<string, unknown>;
    /** Chat thread that asked for this draft, so the sidebar can pair them. */
    conversationId?: string;
  };
  if (!body.pipelineId) return NextResponse.json({ error: "pipelineId required" }, { status: 400 });
  // A1 plans may request a smaller bounded envelope for constrained execution
  // hosts. Validate before ensureProject/conversation writes so invalid values
  // cannot leave partial draft state behind. Other execution modes retain their
  // established resource contracts.
  const isA1 = body.params?.execution === "a1";
  const reviewed = body.params?.execution === "reviewed-upstream-tool";
  if (!isA1 && !reviewed) {
    return NextResponse.json({ error: "sku_track_removed" }, { status: 410 });
  }
  const a1Resources: { memMb?: number; timeSec?: number } = {};
  if (isA1) {
    const memMb = body.memMb;
    const timeSec = body.timeSec;
    if (memMb !== undefined && (!Number.isSafeInteger(memMb) || (memMb as number) < 16 || (memMb as number) > 4096)) {
      return NextResponse.json({ error: "invalid_a1_resource_limits" }, { status: 400 });
    }
    if (timeSec !== undefined && (!Number.isSafeInteger(timeSec) || (timeSec as number) < 1 || (timeSec as number) > 3600)) {
      return NextResponse.json({ error: "invalid_a1_resource_limits" }, { status: 400 });
    }
    if (memMb !== undefined) a1Resources.memMb = memMb as number;
    if (timeSec !== undefined) a1Resources.timeSec = timeSec as number;
  }
  const project = await ensureProject(userId);
  // Only accept a thread the caller actually owns.
  const ownedConversation = body.conversationId
    ? await prisma.conversation.findFirst({ where: { id: body.conversationId, userId }, select: { id: true } })
    : null;
  /**
   * Catalog drafts (right-rail 服务目录) arrive with no thread id. Without one
   * the plan can never be locked from the chat side — the task card then shows
   * the "lock first" hint forever and 批准 stays disabled. Give such a plan its
   * own thread at birth so it is lockable from the start.
   */
  let thread = ownedConversation;
  if (!thread) {
    let label = "分析计划";
    try {
      label = getPipeline(body.pipelineId)?.name || label;
    } catch {
      /* unknown pipeline id: keep the fallback label */
    }
    thread = await prisma.conversation.create({
      data: { userId, projectId: project.id, title: label },
      select: { id: true },
    });
  }
  try {
    if (reviewed) {
      if (body.pipelineId !== "biogenius-v1" || body.params?.reviewedTool !== "find_restriction_sites") throw new Error("reviewed_tool_not_allowed");
      await readReviewedSequence({ userId, projectId: project.id, params: body.params! });
    }
    // No explicit sample count: infer from the reads actually staged in the
    // project. A `_1/_2` pair is one sample — falling back to the SKU default
    // (6 for the FASTQ SKU) froze six samples' worth of credits for one.
    const sampleCount =
      typeof body.sampleCount === "number" && body.sampleCount > 0
        ? body.sampleCount
        : (await inferSampleCountFromFastq(project.id)) || undefined;
    const plan = await createDraftPlan({
      userId,
      projectId: project.id,
      conversationId: thread?.id,
      pipelineId: body.pipelineId,
      sampleCount: reviewed ? 1 : sampleCount,
      cpus: reviewed ? 1 : body.cpus,
      ...(isA1 ? a1Resources : {}),
      ...(reviewed ? { memMb: 512, timeSec: 30, routeSource: "reviewed-upstream-tool" } : {}),
      params: body.params,
    });
    return NextResponse.json({ plan });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 400 });
  }
}
