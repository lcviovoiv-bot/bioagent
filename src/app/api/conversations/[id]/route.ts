import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { finalizeTerminalJob } from "@/lib/hpc/jobs";
import { loadConversationView, loadSharedConversationView } from "@/lib/agent/chat-message-view";
import { RUN_TERMINAL } from "@/lib/agent/runtime/store";
import { deleteMemberSessions } from "@/lib/agent/swarm/member-session";
import { canWriteProject, resolveProjectAccess } from "@/lib/projects/access";
import { moveConversationToGroup } from "@/lib/projects/groups";
import { checkConversationMove } from "@/lib/projects/task-move";
import { canWriteConversation, resolveConversationAccess } from "@/lib/workbench/conversation-access";

/**
 * Per-task management for the workbench sidebar 「分析项目」 rail.
 *
 * - `PATCH` renames a thread (the title shown in the rail and used by
 *   `listWorkbenchTasks` as the row label).
 * - `DELETE` removes a task: the thread (messages cascade via schema) plus any
 *   legacy jobs that never belonged to a run. Runs and their funded jobs stay
 *   as accounting records, so the ledger still reconciles after a deletion.
 *
 * 共享任务（项目成员 / 工作区可见）走只读：`GET` 可读，改名、移动、删除与
 * 发消息一律 403。判定在服务端，不依赖前端隐藏按钮。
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
 * Swarm statuses that still own live member sessions. Everything else
 * (`done` / `error` / `cancelled`) is a finished record: its children are inert.
 */
const SWARM_TERMINAL = ["done", "error", "cancelled"];

/**
 * Run statuses that are paused waiting on user input (never actively running
 * on a worker). When the owner deletes the conversation, these can be
 * cancelled and settled cleanly as long as no lease or frozen funds are held.
 */
const WAITING_INPUT_RUN_STATUSES = new Set(["waiting_for_approval", "waiting_input"]);

/**
 * Grace period before an unleased, zero-freeze stuck run (`execution_unknown`,
 * or a terminal `failed`/`cancelled` run whose billing was never finalized) is
 * treated as abandoned and auto-settled on conversation deletion. Keeps fresh
 * in-flight reconciliation strictly guarded (409) while preventing historical
 * stuck threads from becoming permanently undeletable.
 */
const STALE_ABANDONED_RUN_MS = 15 * 60 * 1000;

function isStaleAbandonedRun(run: { createdAt: Date; updatedAt: Date }, now: number): boolean {
  const lastTouched = Math.max(run.updatedAt.getTime(), run.createdAt.getTime());
  return now - lastTouched >= STALE_ABANDONED_RUN_MS;
}

function isMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  if ("code" in error && (error as { code?: unknown }).code === "P2021") return true;
  if (error instanceof Error && /no such table/i.test(error.message)) return true;
  return false;
}

async function ignoreMissingTable(op: () => Promise<unknown>): Promise<void> {
  try {
    await op();
  } catch (error) {
    if (!isMissingTableError(error)) throw error;
  }
}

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
  const resolved = await resolveConversationAccess(userId, id);
  if (resolved.kind !== "ok") return NextResponse.json({ error: "conversation_not_found" }, { status: 404 });
  const { role, conversation } = resolved.access;
  // 共享读：用归属人的列取数（消息 / 卡片 / run 事件都是归属人的记录），
  // 角色的写权限判断不在这里 —— 这里只是读模型。
  const view = role === "owner"
    ? await loadConversationView({ conversationId: id, userId })
    : await loadSharedConversationView({ conversationId: id, ownerUserId: conversation.userId });
  if (!view) return NextResponse.json({ error: "conversation_not_found" }, { status: 404 });
  return NextResponse.json({
    conversationExists: true,
    role,
    shared: role !== "owner",
    conversation: view.conversation,
    messages: view.messages,
  });
}

class TaskDeletionConflict extends Error {}

/**
 * 写入口的统一判定（服务端，前端隐藏按钮不算数）。
 *
 * - 无关用户 → 404（不泄露存在性）；
 * - 共享成员（editor / viewer）→ 403：能读对话，不能改；
 * - 归属人 → 放行。
 */
async function denyWriteUnlessOwner(userId: string, id: string): Promise<NextResponse | null> {
  const resolved = await resolveConversationAccess(userId, id);
  if (resolved.kind !== "ok") return NextResponse.json({ error: "会话不存在" }, { status: 404 });
  if (!canWriteConversation(resolved.access.role)) {
    return NextResponse.json(
      { code: "shared_task_read_only", error: "共享任务只读，不能修改或删除" },
      { status: 403 },
    );
  }
  return null;
}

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

    // A live swarm owns child sessions this delete is about to remove. Refusing is
    // cheaper than the alternative: an in-flight member would try to write its
    // answer into a session that no longer exists and fail its own transaction.
    const liveSwarm = await tx.swarmRun.count({
      where: { conversationId: id, userId, status: { notIn: SWARM_TERMINAL } },
    });
    if (liveSwarm > 0) throw new TaskDeletionConflict("Swarm 仍在执行，请先取消再删除");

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
    const nowDate = new Date(now);
    const autoSettleRuns: Array<{
      runId: string;
      finalStatus: string;
      endedAt: Date;
      errorCode: string | null;
      billingJobId: string | null;
      settleBillId: string | null;
    }> = [];

    for (const run of runs) {
      const job = run.billingJobId ? jobById.get(run.billingJobId) : undefined;
      const runLeased = hasActiveLease(run.workerLeaseToken, run.workerLeaseUntil, now);
      const jobLeased = Boolean(
        job &&
        (hasActiveLease(job.workerLeaseToken, job.workerLeaseUntil, now) ||
          hasActiveLease(job.agentLeaseToken, job.agentLeaseUntil, now)),
      );
      const stale = isStaleAbandonedRun(run, now);
      const waitingInput = WAITING_INPUT_RUN_STATUSES.has(run.status);

      // Ownership and run↔job binding checks always hold, regardless of run age.
      if (run.userId !== userId) {
        throw new TaskDeletionConflict("任务的执行或账单归属无法确认，暂不能删除");
      }
      if (job) {
        if (
          job.userId !== userId ||
          job.projectId !== run.projectId ||
          job.externalId !== `agent-runtime:${run.id}` ||
          (job.bill && job.bill.userId !== userId)
        ) {
          throw new TaskDeletionConflict("任务的执行或账单归属无法确认，暂不能删除");
        }
      }

      // Live leases or non-zero frozen wallet funds are always protected.
      if (runLeased || jobLeased) {
        throw new TaskDeletionConflict("任务仍在运行或执行结果待确认，请先取消或等待任务结束后再删除");
      }
      if (job?.bill && job.bill.frozenFen !== 0) {
        throw new TaskDeletionConflict("任务账单仍待结算，请稍后再删除");
      }

      // Safe auto-settlement path for:
      // 1) Runs paused awaiting user input (waiting_for_approval / waiting_input)
      //    with no active lease and zero frozen funds;
      // 2) Stale abandoned runs (>= 15m old) in `execution_unknown` or terminal
      //    states whose zero-freeze bill was never finalized or that never
      //    created a billing job.
      const canAutoFinalizeWaitingInput = waitingInput;
      const canAutoFinalizeStale =
        stale && (run.status === "execution_unknown" || RUN_TERMINAL.has(run.status));

      if (canAutoFinalizeWaitingInput || canAutoFinalizeStale) {
        const finalStatus = RUN_TERMINAL.has(run.status) ? run.status : "cancelled";
        const needsRunUpdate =
          run.status !== finalStatus || !run.endedAt || !run.billingSettledAt;
        const needsBillSettle = Boolean(
          job?.bill &&
          job.bill.frozenFen === 0 &&
          !["settled", "forfeit"].includes(job.bill.status),
        );
        if (needsRunUpdate || needsBillSettle) {
          autoSettleRuns.push({
            runId: run.id,
            finalStatus,
            endedAt: run.endedAt ?? nowDate,
            errorCode: run.errorCode ?? (finalStatus === "cancelled" ? "cancelled_on_delete" : null),
            billingJobId: job?.id ?? null,
            settleBillId: needsBillSettle ? job!.bill!.id : null,
          });
        }
        continue;
      }

      // Strict path for fresh/in-flight runs.
      if (!RUN_TERMINAL.has(run.status) || !run.endedAt) {
        throw new TaskDeletionConflict("任务仍在运行或执行结果待确认，请先取消或等待任务结束后再删除");
      }
      if (!job) {
        throw new TaskDeletionConflict("任务的执行或账单归属无法确认，暂不能删除");
      }
      if (!run.billingSettledAt || !job.bill || !["settled", "forfeit"].includes(job.bill.status)) {
        throw new TaskDeletionConflict("任务账单仍待结算，请稍后再删除");
      }
    }

    for (const job of jobs) {
      if (job.userId !== userId || (job.bill && job.bill.userId !== userId)) {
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

    // Reconcile any waiting-input or stale abandoned zero-freeze runs & bills
    // so the retained ledger rows remain self-consistent after thread deletion.
    const autoSettleByRunId = new Map(autoSettleRuns.map((entry) => [entry.runId, entry]));
    for (const entry of autoSettleRuns) {
      await tx.agentRun.update({
        where: { id: entry.runId },
        data: {
          status: entry.finalStatus,
          endedAt: entry.endedAt,
          billingSettledAt: nowDate,
          errorCode: entry.errorCode,
        },
      });
      if (entry.settleBillId) {
        await tx.taskBill.update({
          where: { id: entry.settleBillId },
          data: { status: "settled" },
        });
      }
    }

    // Run-backed jobs stay with their runs as accounting history: they are
    // reconciled to their run's terminal state first, so the retained ledger
    // rows are self-consistent once the thread is gone.
    for (const run of runs) {
      if (!run.billingJobId) continue;
      const settled = autoSettleByRunId.get(run.id);
      const finalStatus = settled?.finalStatus ?? run.status;
      const finalEndedAt = settled?.endedAt ?? run.endedAt;
      const finalError = settled ? (settled.errorCode ?? "") : (run.errorCode ?? "");
      await tx.job.update({
        where: { id: run.billingJobId },
        data: {
          status: finalStatus,
          startedAt: run.startedAt,
          endedAt: finalEndedAt,
          workflowStage: finalStatus === "completed" ? "completed" : "check",
          error: finalError,
        },
      });
    }

    // Run-backed jobs stay with their runs; only legacy jobs, which have no run
    // to point at, go with the thread.
    const legacyJobIds = jobs.filter((job) => !runJobIds.has(job.id)).map((job) => job.id);
    if (legacyJobIds.length) await tx.job.deleteMany({ where: { id: { in: legacyJobIds }, userId } });

    // Swarm members are sessions hanging off this thread by `parentSessionId`
    // (there is no FK on that self-relation), so they have to go explicitly; the
    // helper also takes the ledger that points at them.
    await deleteMemberSessions(tx, id, userId);

    // Clean up non-FK records referencing this conversation so no orphaned rows
    // or live public share links outlive a deleted thread.
    await ignoreMissingTable(() => tx.biomniTask.deleteMany({ where: { legacyConversationId: id, userId } }));
    await ignoreMissingTable(() => tx.shareLink.deleteMany({ where: { conversationId: id, userId } }));
    await ignoreMissingTable(() => tx.subagentTask.deleteMany({ where: { conversationId: id, userId } }));
    await ignoreMissingTable(() =>
      tx.scheduledTask.updateMany({ where: { conversationId: id, userId }, data: { conversationId: null } }),
    );

    const deleted = await tx.conversation.deleteMany({ where: { id, userId } });
    if (deleted.count !== 1) throw new TaskDeletionConflict("会话已变化，请刷新后再试");
    return { kind: "deleted", deletedPlans: 0 } as const;
  });
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  const denied = await denyWriteUnlessOwner(userId, id);
  if (denied) return denied;

  const conv = await prisma.conversation.findFirst({ where: { id, userId }, select: { id: true } });
  if (!conv) return NextResponse.json({ error: "会话不存在" }, { status: 404 });

  let body: { title?: unknown; projectId?: unknown; groupId?: unknown };
  try {
    body = (await req.json()) as { title?: unknown; projectId?: unknown; groupId?: unknown };
  } catch {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }

  // 移进/移出分组：只动归属，不改项目、不碰运行状态。分组必须属于该会话所在项目。
  if (typeof body.groupId === "string") {
    const row = await prisma.conversation.findFirst({ where: { id, userId }, select: { projectId: true } });
    if (!row?.projectId) return NextResponse.json({ error: "task_without_project" }, { status: 409 });
    const moved = await moveConversationToGroup({
      conversationId: id,
      projectId: row.projectId,
      groupId: body.groupId,
    });
    if (!moved.ok) {
      return NextResponse.json({ error: moved.error }, { status: moved.error === "group_not_found" ? 404 : 409 });
    }
    return NextResponse.json({ ok: true, groupId: body.groupId });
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
  const denied = await denyWriteUnlessOwner(userId, id);
  if (denied) return denied;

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
