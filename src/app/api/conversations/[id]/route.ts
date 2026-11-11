import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { finalizeTerminalJob } from "@/lib/hpc/jobs";
import { loadConversationView } from "@/lib/agent/chat-message-view";
import { RUN_TERMINAL } from "@/lib/agent/runtime/store";

/**
 * Per-task management for the workbench sidebar 「分析项目」 rail.
 *
 * - `PATCH` renames a thread (the title shown in the rail and used by
 *   `listWorkbenchTasks` as the row label).
 * - `DELETE` removes a task: the thread (messages cascade via schema) plus
 *   every plan it produced and those plans' jobs — otherwise the deleted
 *   thread's plans would resurface in the rail as orphan rows. A settled
 *   agent runtime retains its plan and billing records for reconciliation.
 *   Legacy rows that never had a thread are addressed as `plan:<id>`.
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

function hasActiveLease(token: string | null, until: Date | null, now: number): boolean {
  return until ? until.getTime() >= now : Boolean(token);
}

async function deleteSettledRuntimeConversation(id: string, userId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const plans = await tx.analysisPlan.findMany({
      where: { conversationId: id, userId },
      select: { id: true, projectId: true },
    });
    if (plans.length === 0) return false;
    const projectsByPlan = new Map(plans.map((plan) => [plan.id, plan.projectId]));
    const jobs = await tx.job.findMany({
      where: { planId: { in: [...projectsByPlan.keys()] } },
      include: { bill: true },
    });
    if (!jobs.some((job) => job.adapter === "agent-runtime")) return false;

    const runtimeRuns = await tx.agentRun.findMany({
      where: { OR: [{ conversationId: id }, { planId: { in: [...projectsByPlan.keys()] } }] },
    });
    const runtimeJobs = new Map(jobs.filter((job) => job.adapter === "agent-runtime").map((job) => [job.id, job]));
    const runsByJob = new Map(runtimeRuns.map((run) => [run.billingJobId, run]));
    const now = Date.now();
    for (const run of runtimeRuns) {
      const job = run.billingJobId ? runtimeJobs.get(run.billingJobId) : undefined;
      if (run.userId !== userId || run.conversationId !== id || !run.planId ||
          projectsByPlan.get(run.planId) !== run.projectId || !job ||
          job.userId !== userId || job.planId !== run.planId || job.projectId !== run.projectId ||
          job.externalId !== `agent-runtime:${run.id}` || (job.bill && job.bill.userId !== userId)) {
        throw new Error("任务的执行或账单归属无法确认，暂不能删除");
      }
      if (!RUN_TERMINAL.has(run.status) || !run.endedAt ||
          hasActiveLease(run.workerLeaseToken, run.workerLeaseUntil, now)) {
        throw new Error("任务仍在运行或执行结果待确认，请先取消或等待任务结束后再删除");
      }
      if (!run.billingSettledAt || !job.bill || job.bill.frozenFen !== 0 ||
          !["settled", "forfeit"].includes(job.bill.status)) {
        throw new Error("任务账单仍待结算，请稍后再删除");
      }
    }

    for (const job of jobs) {
      if (job.userId !== userId || !job.planId || projectsByPlan.get(job.planId) !== job.projectId ||
          (job.bill && job.bill.userId !== userId)) {
        throw new Error("任务的执行或账单归属无法确认，暂不能删除");
      }
      if (hasActiveLease(job.workerLeaseToken, job.workerLeaseUntil, now) ||
          hasActiveLease(job.agentLeaseToken, job.agentLeaseUntil, now)) {
        throw new Error("任务仍在运行，请先取消再删除");
      }
      if (job.adapter !== "agent-runtime") {
        if (ACTIVE_JOB_STATUSES.includes(job.status)) throw new Error("任务仍在运行，请先取消再删除");
        if (job.bill?.status === "running") throw new Error("任务账单仍待结算，请稍后再删除");
        continue;
      }

      const run = runsByJob.get(job.id);
      if (!run) throw new Error("任务的执行或账单归属无法确认，暂不能删除");
      await tx.job.update({
        where: { id: job.id },
        data: {
          status: run.status,
          startedAt: run.startedAt,
          endedAt: run.endedAt,
          workflowStage: run.status === "completed" ? "completed" : "check",
          error: run.errorCode ?? "",
        },
      });
    }

    // These historical plan references intentionally keep conversationId set.
    // The sidebar lists only existing conversations and plans with a null
    // conversationId, so retaining the references will not resurrect the task.
    const deleted = await tx.conversation.deleteMany({ where: { id, userId } });
    if (deleted.count !== 1) throw new Error("会话已变化，请刷新后再试");
    return true;
  });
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
    return NextResponse.json({ ok: true, projectId: project.id });
  }

  let title = typeof body.title === "string" ? body.title.replace(/\s+/g, " ").trim() : "";
  if (!title) return NextResponse.json({ error: "标题不能为空" }, { status: 400 });
  if (title.length > TITLE_MAX) title = title.slice(0, TITLE_MAX);

  await prisma.conversation.update({ where: { id }, data: { title } });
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
    if (await deleteSettledRuntimeConversation(id, userId)) {
      return NextResponse.json({ ok: true, deletedPlans: 0 });
    }
    await deletePlansWithJobs(userId, plans.map((p) => p.id));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "删除失败" }, { status: 409 });
  }
  // Messages cascade (schema onDelete: Cascade).
  await prisma.conversation.delete({ where: { id } });
  return NextResponse.json({ ok: true, deletedPlans: plans.length });
}
