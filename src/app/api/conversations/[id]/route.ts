import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { forgetTaskSafe, syncTaskFromConversationSafe } from "@/lib/biomni/entity-store";
import { finalizeTerminalJob } from "@/lib/hpc/jobs";
import { loadConversationView } from "@/lib/agent/chat-message-view";

/**
 * Per-task management for the workbench sidebar 「分析项目」 rail.
 *
 * - `PATCH` renames a thread (the title shown in the rail and used by
 *   `listWorkbenchTasks` as the row label).
 * - `DELETE` removes a task: the thread (messages cascade via schema) plus
 *   every plan it produced and those plans' jobs — otherwise the deleted
 *   thread's plans would resurface in the rail as orphan rows. Legacy rows
 *   that never had a thread are addressed as `plan:<id>`.
 *
 * Jobs that are still queued, running, staging out, or awaiting review are
 * refused: deleting a live task would orphan HPC work. Cancel it first, then
 * delete. Terminal jobs with an open bill are settled before the row goes away.
 */

/**
 * Job statuses that mean the task still has live or pending work.
 * `staging_out` and `needs_review` are in-flight too: deleting them used to
 * cascade the TaskBill away while the wallet freeze was still held.
 */
const ACTIVE_JOB_STATUSES = [
  "queued",
  "planning",
  "orchestrating",
  "running",
  "confirming",
  "staging_out",
  "needs_review",
];

const TITLE_MAX = 60;

/**
 * Full persisted transcript for one task thread.
 *
 * The sidebar/task pane needs the same read model as the chat column: cards,
 * the legacy thinking/a1 timeline AND the normalized traceEvents timeline for
 * every assistant message. Without this GET the rail could only show the
 * captured fixture and not a real persisted conversation.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  const view = await loadConversationView({ conversationId: id, userId });
  if (!view) return NextResponse.json({ error: "conversation_not_found" }, { status: 404 });
  return NextResponse.json({
    conversationExists: true,
    conversation: view.conversation,
    messages: view.messages,
  });
}

async function deletePlansWithJobs(userId: string, planIds: string[]): Promise<number> {
  if (planIds.length === 0) return 0;
  const jobs = await prisma.job.findMany({
    where: { planId: { in: planIds } },
    include: { bill: true, plan: true },
  });
  const active = jobs.find((job) => ACTIVE_JOB_STATUSES.includes(job.status));
  if (active) {
    throw new Error(`任务仍在运行（作业 ${active.id}），请先取消再删除`);
  }
  // A failed/cancelled job can still have a running bill if terminal finalize
  // never ran. Close it before deleteMany, or the TaskBill cascade drops the
  // row and the wallet freeze has nothing left to release against.
  for (const job of jobs) {
    if (job.bill?.status === "running") {
      await finalizeTerminalJob(job);
    }
  }
  await prisma.job.deleteMany({ where: { planId: { in: planIds } } });
  const res = await prisma.analysisPlan.deleteMany({ where: { id: { in: planIds }, userId } });
  return res.count;
}

function planIdFromTaskId(taskId: string): string | null {
  return taskId.startsWith("plan:") ? taskId.slice("plan:".length) : null;
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;

  if (planIdFromTaskId(id)) {
    return NextResponse.json({ error: "历史计划行不支持重命名" }, { status: 400 });
  }

  const conv = await prisma.conversation.findFirst({ where: { id, userId }, select: { id: true } });
  if (!conv) return NextResponse.json({ error: "会话不存在" }, { status: 404 });

  let body: { title?: unknown; projectId?: unknown };
  try {
    body = (await req.json()) as { title?: unknown; projectId?: unknown };
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }

  if (typeof body.projectId === "string" && body.projectId) {
    const project = await prisma.project.findFirst({ where: { id: body.projectId, userId }, select: { id: true } });
    if (!project) return NextResponse.json({ error: "项目不存在" }, { status: 404 });
    await prisma.conversation.update({ where: { id }, data: { projectId: project.id } });
    await syncTaskFromConversationSafe(id);
    return NextResponse.json({ ok: true, projectId: project.id });
  }

  let title = typeof body.title === "string" ? body.title.replace(/\s+/g, " ").trim() : "";
  if (!title) return NextResponse.json({ error: "标题不能为空" }, { status: 400 });
  if (title.length > TITLE_MAX) title = title.slice(0, TITLE_MAX);

  await prisma.conversation.update({ where: { id }, data: { title } });
  await syncTaskFromConversationSafe(id);
  return NextResponse.json({ ok: true, title });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;

  // Legacy orphan-plan row (no thread behind it).
  const orphanPlanId = planIdFromTaskId(id);
  if (orphanPlanId) {
    const plan = await prisma.analysisPlan.findFirst({
      where: { id: orphanPlanId, userId, conversationId: null },
      select: { id: true },
    });
    if (!plan) return NextResponse.json({ error: "计划不存在" }, { status: 404 });
    try {
      await deletePlansWithJobs(userId, [plan.id]);
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "删除失败" }, { status: 409 });
    }
    return NextResponse.json({ ok: true, deletedPlans: 1 });
  }

  const conv = await prisma.conversation.findFirst({ where: { id, userId }, select: { id: true } });
  if (!conv) return NextResponse.json({ error: "会话不存在" }, { status: 404 });

  const plans = await prisma.analysisPlan.findMany({
    where: { conversationId: id, userId },
    select: { id: true },
  });
  try {
    await deletePlansWithJobs(userId, plans.map((p) => p.id));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "删除失败" }, { status: 409 });
  }
  // Messages cascade (schema onDelete: Cascade).
  await prisma.conversation.delete({ where: { id } });
  await forgetTaskSafe(id);
  return NextResponse.json({ ok: true, deletedPlans: plans.length });
}
