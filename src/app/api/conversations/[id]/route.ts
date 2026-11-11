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

class TaskDeletionConflict extends Error {}

function planIdFromTaskId(taskId: string): string | null {
  return taskId.startsWith("plan:") ? taskId.slice("plan:".length) : null;
}

function hasActiveLease(token: string | null, until: Date | null, now: number): boolean {
  return until ? until.getTime() >= now : Boolean(token);
}

async function attemptTaskDeletion(id: string, userId: string, allowLegacySettlement: boolean) {
  return prisma.$transaction(async (tx) => {
    const orphanPlanId = planIdFromTaskId(id);
    if (orphanPlanId === null &&
        !await tx.conversation.findFirst({ where: { id, userId }, select: { id: true } })) {
      return { kind: "missing" } as const;
    }
    const plans = await tx.analysisPlan.findMany({
      where: orphanPlanId === null
        ? { conversationId: id, userId }
        : { id: orphanPlanId, conversationId: null, userId },
      select: { id: true, projectId: true },
    });
    if (orphanPlanId !== null && plans.length === 0) return { kind: "missing" } as const;

    const projectsByPlan = new Map(plans.map((plan) => [plan.id, plan.projectId]));
    const planIds = [...projectsByPlan.keys()];
    const jobs = await tx.job.findMany({
      where: { planId: { in: planIds } },
      include: { bill: true, plan: true },
    });
    const runtimeRuns = await tx.agentRun.findMany({
      where: {
        OR: [
          ...(orphanPlanId === null ? [{ conversationId: id }] : []),
          { planId: { in: planIds } },
          { billingJobId: { in: jobs.map((job) => job.id) } },
        ],
      },
    });
    const runtimeJobs = new Map(jobs.filter((job) => job.adapter === "agent-runtime").map((job) => [job.id, job]));
    const hasRuntime = runtimeRuns.length > 0 || runtimeJobs.size > 0;
    const runsByJob = new Map(runtimeRuns.flatMap((run) => run.billingJobId ? [[run.billingJobId, run] as const] : []));
    const now = Date.now();
    for (const run of runtimeRuns) {
      if (run.userId === userId &&
          (!RUN_TERMINAL.has(run.status) || !run.endedAt ||
            hasActiveLease(run.workerLeaseToken, run.workerLeaseUntil, now))) {
        throw new TaskDeletionConflict("任务仍在运行或执行结果待确认，请先取消或等待任务结束后再删除");
      }
      const job = run.billingJobId ? runtimeJobs.get(run.billingJobId) : undefined;
      if (run.userId !== userId || run.conversationId !== (orphanPlanId === null ? id : null) ||
          !run.planId || projectsByPlan.get(run.planId) !== run.projectId || !job ||
          job.userId !== userId || job.planId !== run.planId || job.projectId !== run.projectId ||
          job.externalId !== `agent-runtime:${run.id}` || (job.bill && job.bill.userId !== userId)) {
        throw new TaskDeletionConflict("任务的执行或账单归属无法确认，暂不能删除");
      }
      if (!run.billingSettledAt || !job.bill || job.bill.frozenFen !== 0 ||
          !["settled", "forfeit"].includes(job.bill.status)) {
        throw new TaskDeletionConflict("任务账单仍待结算，请稍后再删除");
      }
    }

    for (const job of jobs) {
      if (job.userId !== userId || !job.planId || projectsByPlan.get(job.planId) !== job.projectId ||
          (job.bill && job.bill.userId !== userId)) {
        throw new TaskDeletionConflict("任务的执行或账单归属无法确认，暂不能删除");
      }
      if (hasActiveLease(job.workerLeaseToken, job.workerLeaseUntil, now) ||
          hasActiveLease(job.agentLeaseToken, job.agentLeaseUntil, now)) {
        throw new TaskDeletionConflict("任务仍在运行，请先取消再删除");
      }
      if (job.adapter !== "agent-runtime") {
        if (ACTIVE_JOB_STATUSES.includes(job.status)) throw new TaskDeletionConflict("任务仍在运行，请先取消再删除");
        continue;
      }

      const run = runsByJob.get(job.id);
      if (!run) throw new TaskDeletionConflict("任务的执行或账单归属无法确认，暂不能删除");
    }

    const unsettledLegacyJobs = jobs.filter((job) => job.adapter !== "agent-runtime" && job.bill?.status === "running");
    if (unsettledLegacyJobs.length) {
      if (!hasRuntime && allowLegacySettlement) return { kind: "settle", jobs: unsettledLegacyJobs } as const;
      throw new TaskDeletionConflict("任务账单仍待结算，请稍后再删除");
    }
    if (hasRuntime && orphanPlanId !== null) {
      throw new TaskDeletionConflict("任务的执行和账单记录仍需保留，暂不能删除此历史计划");
    }

    for (const [jobId, run] of runsByJob) {
      await tx.job.update({
        where: { id: jobId },
        data: {
          status: run.status,
          startedAt: run.startedAt,
          endedAt: run.endedAt,
          workflowStage: run.status === "completed" ? "completed" : "check",
          error: run.errorCode ?? "",
        },
      });
    }

    let deletedPlans = 0;
    if (!hasRuntime && planIds.length) {
      await tx.job.deleteMany({ where: { planId: { in: planIds }, userId } });
      deletedPlans = (await tx.analysisPlan.deleteMany({ where: { id: { in: planIds }, userId } })).count;
    }
    // Retained accounting plans intentionally keep their conversationId. The
    // sidebar only lists plans independently when their conversationId is null.
    if (orphanPlanId === null) {
      const deleted = await tx.conversation.deleteMany({ where: { id, userId } });
      if (deleted.count !== 1) throw new TaskDeletionConflict("会话已变化，请刷新后再试");
    }
    return { kind: "deleted", deletedPlans } as const;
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

  try {
    let result = await attemptTaskDeletion(id, userId, true);
    if (result.kind === "settle") {
      // Legacy terminal finalization may use external billing or artifacts.
      // Re-read all deletion eligibility in the final write transaction.
      for (const job of result.jobs) await finalizeTerminalJob(job);
      result = await attemptTaskDeletion(id, userId, false);
    }
    if (result.kind === "missing") {
      const error = planIdFromTaskId(id) === null ? "会话不存在" : "计划不存在";
      return NextResponse.json({ error }, { status: 404 });
    }
    if (result.kind === "deleted") {
      return NextResponse.json({ ok: true, deletedPlans: result.deletedPlans });
    }
  } catch (error) {
    if (error instanceof TaskDeletionConflict) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("sidebar_task_delete_failed", { type: error instanceof Error ? error.name : typeof error });
  }
  return NextResponse.json({ error: "删除失败，请稍后重试" }, { status: 500 });
}
