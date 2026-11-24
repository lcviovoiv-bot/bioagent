import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { finalizeTerminalJob } from "@/lib/hpc/jobs";
import { loadConversationView } from "@/lib/agent/chat-message-view";
import { RUN_TERMINAL } from "@/lib/agent/runtime/store";
import { canWriteProject, resolveProjectAccess } from "@/lib/projects/access";
import { checkConversationMove } from "@/lib/projects/task-move";

/**
 * Per-task management for the workbench sidebar 「分析项目」 rail.
 *
 * - `PATCH` renames a thread (the title shown in the rail and used by
 *   `listWorkbenchTasks` as the row label).
 * - `DELETE` removes a task: the thread (messages cascade via schema) plus any
 *   legacy jobs that never belonged to a run. Runs and their funded jobs stay
 *   as accounting records, so the ledger still reconciles after a deletion.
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

function hasActiveLease(token: string | null, until: Date | null, now: number): boolean {
  return until ? until.getTime() >= now : Boolean(token);
}

async function attemptTaskDeletion(id: string, userId: string, allowLegacySettlement: boolean) {
  return prisma.$transaction(async (tx) => {
    const conversation = await tx.conversation.findFirst({
      where: { id, userId },
      select: { id: true, projectId: true },
    });
    if (!conversation) return { kind: "missing" } as const;

    // A task is a thread: its runs are the work, and each funded job hangs off
    // one of them by `billingJobId`. Nothing here goes through a plan row.
    const runs = await tx.agentRun.findMany({ where: { conversationId: id } });
    const jobIds = runs.flatMap((run) => (run.billingJobId ? [run.billingJobId] : []));
    const jobs = jobIds.length
      ? await tx.job.findMany({
          where: {
            OR: [
              { id: { in: jobIds } },
              { externalId: { in: runs.map((run) => `agent-runtime:${run.id}`) } },
            ],
          },
          include: { bill: true },
        })
      : [];
    const jobById = new Map(jobs.map((job) => [job.id, job]));
    const runJobIds = new Set(jobIds);
    const now = Date.now();

    for (const run of runs) {
      if (!RUN_TERMINAL.has(run.status) || !run.endedAt ||
          hasActiveLease(run.workerLeaseToken, run.workerLeaseUntil, now)) {
        throw new TaskDeletionConflict("任务仍在运行或执行结果待确认，请先取消或等待任务结束后再删除");
      }
      const job = run.billingJobId ? jobById.get(run.billingJobId) : undefined;
      if (run.userId !== userId || run.projectId !== conversation.projectId ||
          !job || job.userId !== userId || job.projectId !== run.projectId ||
          job.externalId !== `agent-runtime:${run.id}` ||
          (job.bill && job.bill.userId !== userId)) {
        throw new TaskDeletionConflict("任务的执行或账单归属无法确认，暂不能删除");
      }
      if (!run.billingSettledAt || !job.bill || job.bill.frozenFen !== 0 ||
          !["settled", "forfeit"].includes(job.bill.status)) {
        throw new TaskDeletionConflict("任务账单仍待结算，请稍后再删除");
      }
    }

    for (const job of jobs) {
      if (job.userId !== userId || job.projectId !== conversation.projectId ||
          (job.bill && job.bill.userId !== userId)) {
        throw new TaskDeletionConflict("任务的执行或账单归属无法确认，暂不能删除");
      }
      if (hasActiveLease(job.workerLeaseToken, job.workerLeaseUntil, now) ||
          hasActiveLease(job.agentLeaseToken, job.agentLeaseUntil, now)) {
        throw new TaskDeletionConflict("任务仍在运行，请先取消再删除");
      }
      if (job.adapter === "agent-runtime") {
        if (!runJobIds.has(job.id)) throw new TaskDeletionConflict("任务的执行或账单归属无法确认，暂不能删除");
        continue;
      }
      if (ACTIVE_JOB_STATUSES.includes(job.status)) throw new TaskDeletionConflict("任务仍在运行，请先取消再删除");
    }

    const unsettledLegacyJobs = jobs.filter((job) => job.adapter !== "agent-runtime" && job.bill?.status === "running");
    if (unsettledLegacyJobs.length) {
      if (allowLegacySettlement) return { kind: "settle", jobs: unsettledLegacyJobs } as const;
      throw new TaskDeletionConflict("任务账单仍待结算，请稍后再删除");
    }

    // Run-backed jobs stay with their runs as accounting history: they are
    // reconciled to their run's terminal state first, so the retained ledger
    // rows are self-consistent once the thread is gone.
    for (const run of runs) {
      if (!run.billingJobId) continue;
      await tx.job.update({
        where: { id: run.billingJobId },
        data: {
          status: run.status,
          startedAt: run.startedAt,
          endedAt: run.endedAt,
          workflowStage: run.status === "completed" ? "completed" : "check",
          error: run.errorCode ?? "",
        },
      });
    }

    // Run-backed jobs stay with their runs; only legacy jobs, which have no run
    // to point at, go with the thread.
    const legacyJobIds = jobs.filter((job) => !runJobIds.has(job.id)).map((job) => job.id);
    if (legacyJobIds.length) await tx.job.deleteMany({ where: { id: { in: legacyJobIds }, userId } });

    const deleted = await tx.conversation.deleteMany({ where: { id, userId } });
    if (deleted.count !== 1) throw new TaskDeletionConflict("会话已变化，请刷新后再试");
    return { kind: "deleted", deletedPlans: 0 } as const;
  });
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;

  const conv = await prisma.conversation.findFirst({ where: { id, userId }, select: { id: true } });
  if (!conv) return NextResponse.json({ error: "会话不存在" }, { status: 404 });

  let body: { title?: unknown; projectId?: unknown };
  try {
    body = (await req.json()) as { title?: unknown; projectId?: unknown };
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }

  if (typeof body.projectId === "string" && body.projectId) {
    // 目标项目要可写：owner 或 editor 成员，工作区可见性只给读，不能搬进来。
    const access = await resolveProjectAccess(userId, body.projectId);
    if (!access || !canWriteProject(access.role)) return NextResponse.json({ error: "项目不存在" }, { status: 404 });
    const project = { id: access.project.id };
    // 上游口径：任务跨项目搬移要求「容器已回收」。即使状态是 completed，只要
    // `has_active_work` 为 true 菜单就是禁用的（`cannotMoveSandboxActive`）。
    // 判定在 `projects/task-move.ts`，这里只翻状态码。
    const move = await checkConversationMove({ conversationId: id, destProjectId: project.id });
    if (!move.movable) return NextResponse.json({ error: move.reason }, { status: 409 });
    return NextResponse.json({ ok: true, projectId: move.projectId });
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
      return NextResponse.json({ error: "会话不存在" }, { status: 404 });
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
