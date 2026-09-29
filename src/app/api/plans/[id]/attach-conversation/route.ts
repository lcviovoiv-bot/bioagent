import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { getPipeline } from "@/lib/pipelines/catalog";

/**
 * Attach an orphan plan (drafted by 「新建分析」 before thread pairing existed,
 * hence conversationId = null) to a brand-new conversation so it can be
 * continued in the chat pane. Idempotent: an already-paired plan just returns
 * its existing conversation.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  const plan = await prisma.analysisPlan.findFirst({ where: { id, userId } });
  if (!plan) return NextResponse.json({ error: "计划不存在" }, { status: 404 });
  if (plan.conversationId) {
    return NextResponse.json({ conversationId: plan.conversationId, created: false });
  }
  let title = "分析计划";
  try {
    title = getPipeline(plan.pipelineId)?.name || title;
  } catch {
    /* unknown pipeline id: keep the fallback label */
  }
  const conversation = await prisma.conversation.create({
    data: { userId, projectId: plan.projectId, title },
  });
  await prisma.analysisPlan.update({
    where: { id: plan.id },
    data: { conversationId: conversation.id },
  });
  return NextResponse.json({ conversationId: conversation.id, created: true });
}
