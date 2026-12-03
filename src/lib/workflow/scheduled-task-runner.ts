import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { deriveMessageColumns, nextMessageIndexBase } from "@/lib/agent/message-columns";
import {
  DEFAULT_BATCH_SIZE,
  DEFAULT_LEASE_MS,
  SCHEDULED_ENQUEUED_EVENT,
  SCHEDULED_RUN_ENGINE_VERSION,
  afterRun,
  budgetJsonFromFen,
  leaseDeadline,
  nextRunAt,
  scheduledRunIdempotencyKey,
  scheduledRunInputHash,
  selectDueCandidates,
} from "@/lib/workflow/scheduled-task";

/**
 * WP7-f scheduled-task executor.
 *
 * The systemd timer starts `scripts/run-scheduled-tasks.ts` every minute. This
 * module owns the database side of one tick:
 *
 *  1. find due tasks (`status=active`, `nextRunAt <= now`) that are not leased
 *     or whose lease expired;
 *  2. claim exactly one with a single conditional UPDATE (`count === 1`);
 *  3. enqueue the occurrence as a carrier `AgentRun` (status
 *     `waiting_for_approval`, engineVersion `scheduled-task-v1`) bound to a
 *     conversation and a user message; the scheduled-chat-turn consumer (or,
 *     without it, the documented dry-run handoff) owns turning it into a turn;
 *  4. advance `lastRunAt`/`nextRunAt`, apply the `afterRun` failure policy
 *     (five consecutive failures disable the task) and release the lease.
 *
 * A dry-run tick performs step 1 and returns what it would do, without a single
 * write. `BIOMNI_SCHEDULER_ENABLED=1` is the only way to execute.
 */

export type ScheduledTaskRow = {
  id: string;
  userId: string;
  conversationId: string | null;
  title: string;
  prompt: string;
  intervalMinutes: number;
  status: string;
  nextRunAt: Date;
  lastRunAt: Date | null;
  leaseToken: string | null;
  leaseUntil: Date | null;
  failureCount: number;
  budgetFen: number;
};

export type EnqueuedOccurrence = {
  runId: string;
  conversationId: string;
  messageId: string | null;
  projectId: string;
  created: boolean;
};

export type ClaimInput = {
  taskId: string;
  leaseToken: string;
  now: Date;
  leaseMs?: number;
};

/** One conditional UPDATE is the whole multi-instance claim. */
export async function claimScheduledTask(input: ClaimInput, db = prisma): Promise<boolean> {
  const changed = await db.scheduledTask.updateMany({
    where: {
      id: input.taskId,
      status: "active",
      nextRunAt: { lte: input.now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: input.now } }],
    },
    data: { leaseToken: input.leaseToken, leaseUntil: leaseDeadline(input.now, input.leaseMs ?? DEFAULT_LEASE_MS) },
  });
  return changed.count === 1;
}

/** Release only our own lease; a stolen/expired lease is never cleared for another owner. */
export async function releaseScheduledTaskLease(
  input: { taskId: string; leaseToken: string },
  db = prisma,
): Promise<boolean> {
  const changed = await db.scheduledTask.updateMany({
    where: { id: input.taskId, leaseToken: input.leaseToken },
    data: { leaseToken: null, leaseUntil: null },
  });
  return changed.count === 1;
}

/** A due task the runner may consider; the claim above is still the authority. */
export async function findDueScheduledTasks(
  input: { now: Date; batchSize?: number },
  db = prisma,
): Promise<ScheduledTaskRow[]> {
  const size = input.batchSize && input.batchSize > 0 ? input.batchSize : DEFAULT_BATCH_SIZE;
  const rows = await db.scheduledTask.findMany({
    where: {
      status: "active",
      nextRunAt: { lte: input.now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: input.now } }],
    },
    orderBy: { nextRunAt: "asc" },
    take: size,
  });
  // The runner applies the same pure selection rule it documents and tests.
  return selectDueCandidates(rows, input.now, size);
}

function schedulerProjectName(task: ScheduledTaskRow): string {
  const title = task.title.trim();
  return title ? `定时任务 · ${title}` : "定时任务";
}

/**
 * Enqueue one occurrence.
 *
 * Contract: a `Conversation` owned by the user, one user `Message` carrying the
 * prompt, and a carrier `AgentRun` (`waiting_for_approval`,
 * engineVersion `scheduled-task-v1`) whose `idempotencyKey` is derived from the
 * task id and the exact scheduled occurrence. `budgetJson` is mapped from
 * `budgetFen`; no wallet freeze, charge or ledger write happens here.
 *
 * `AgentRun.projectId` is NOT NULL while a schedule has no project, so the
 * occurrence reuses the conversation's project or the user's most recent
 * project, creating an empty "定时任务" project only when the user has none.
 * That side effect is intentional and documented in
 * docs/biomni-rebuild/WP7-FEATURE-AUDIT-20261109.md.
 */
export async function enqueueScheduledTurn(input: {
  task: ScheduledTaskRow;
  scheduledFor: Date;
}): Promise<EnqueuedOccurrence> {
  const { task, scheduledFor } = input;
  const idempotencyKey = scheduledRunIdempotencyKey(task.id, scheduledFor);
  const existing = await prisma.agentRun.findFirst({
    where: { userId: task.userId, idempotencyKey },
    select: { id: true, conversationId: true, projectId: true },
  });
  if (existing) {
    // A crash after run creation but before the task row was advanced: the
    // retry converges on the same run instead of enqueueing a second one.
    return {
      runId: existing.id,
      conversationId: existing.conversationId ?? "",
      messageId: null,
      projectId: existing.projectId,
      created: false,
    };
  }

  const inputHash = scheduledRunInputHash(task, scheduledFor);
  const budgetJson = budgetJsonFromFen(task.budgetFen);

  return prisma.$transaction(async (tx) => {
    let projectId: string | null = null;
    let conversationId: string | null = null;
    if (task.conversationId) {
      const conversation = await tx.conversation.findFirst({
        where: { id: task.conversationId, userId: task.userId },
        select: { id: true, projectId: true },
      });
      if (!conversation) throw new Error("scheduled_task_conversation_missing");
      conversationId = conversation.id;
      projectId = conversation.projectId;
    }
    if (projectId) {
      const project = await tx.project.findFirst({ where: { id: projectId, userId: task.userId }, select: { id: true } });
      if (!project) throw new Error("scheduled_task_project_missing");
    } else {
      const project = await tx.project.findFirst({
        where: { userId: task.userId },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      projectId = project?.id ?? null;
      if (!projectId) {
        const created = await tx.project.create({ data: { userId: task.userId, name: schedulerProjectName(task) } });
        projectId = created.id;
      }
    }
    if (!conversationId) {
      const conversation = await tx.conversation.create({ data: { userId: task.userId, projectId } });
      conversationId = conversation.id;
    }
    const payload = JSON.stringify({
      source: "scheduled-task",
      taskId: task.id,
      scheduledFor: scheduledFor.toISOString(),
      budgetFen: task.budgetFen,
    });
    const indexBase = await nextMessageIndexBase(conversationId, tx);
    const message = await tx.message.create({
      data: {
        conversationId,
        role: "user",
        content: task.prompt,
        payload,
        ...deriveMessageColumns(payload, { index: indexBase + 1 }),
      },
      select: { id: true },
    });
    const run = await tx.agentRun.create({
      data: {
        userId: task.userId,
        projectId,
        conversationId,
        // The scheduled-chat-turn consumer owns this carrier run. It uses
        // `waiting_for_approval` (not `queued`) so scripts/agent-run-worker.ts
        // cannot claim it and fail it as an approved-revision-less run before
        // the consumer picks it up. The consumer transitions it to `running`
        // and then `completed`/`failed`.
        status: "waiting_for_approval",
        engineVersion: SCHEDULED_RUN_ENGINE_VERSION,
        idempotencyKey,
        inputHash,
        budgetJson,
      },
      select: { id: true },
    });
    await tx.agentRunEvent.create({
      data: {
        id: randomUUID(),
        runId: run.id,
        seq: 1,
        type: SCHEDULED_ENQUEUED_EVENT,
        payloadJson: JSON.stringify({
          taskId: task.id,
          scheduledFor: scheduledFor.toISOString(),
          intervalMinutes: task.intervalMinutes,
          budgetFen: task.budgetFen,
          // Handoff point for src/lib/workflow/scheduled-chat-turn.ts
          // (BIOMNI_SCHEDULER_CONSUMER=engine).
          consumer: "scheduled-chat-turn-engine",
        }),
      },
    });
    return { runId: run.id, conversationId, messageId: message.id, projectId, created: true };
  });
}

/**
 * Close one claimed occurrence: advance the schedule, apply the failure policy
 * and release the lease in one UPDATE that only succeeds for our own token.
 *
 * `resetFailureCount` is false for the enqueue step: a successful enqueue only
 * means the occurrence was handed to the consumer, not that the turn succeeded,
 * so the turn-level failure streak must be preserved until
 * `scheduled-chat-turn.ts` records the real outcome.
 */
export async function finishScheduledTask(input: {
  task: ScheduledTaskRow;
  leaseToken: string;
  failed: boolean;
  now: Date;
  intervalMinutes?: number;
  resetFailureCount?: boolean;
}): Promise<{ nextRunAt: Date; failureCount: number; status: string }> {
  const interval = input.intervalMinutes ?? input.task.intervalMinutes;
  const next = nextRunAt(input.now, interval);
  const bookkeeping = input.failed
    ? afterRun(input.task.failureCount, true)
    : input.resetFailureCount
      ? afterRun(input.task.failureCount, false)
      : { failureCount: Math.max(0, input.task.failureCount), status: input.task.status as "active" | "disabled" };
  await prisma.scheduledTask.updateMany({
    where: { id: input.task.id, leaseToken: input.leaseToken },
    data: {
      lastRunAt: input.now,
      nextRunAt: next,
      failureCount: bookkeeping.failureCount,
      status: bookkeeping.status,
      leaseToken: null,
      leaseUntil: null,
    },
  });
  return { nextRunAt: next, failureCount: bookkeeping.failureCount, status: bookkeeping.status };
}

export type ProcessedTask =
  | { taskId: string; outcome: "skipped"; reason: string }
  | { taskId: string; outcome: "executed"; runId: string; conversationId: string; created: boolean; nextRunAt: Date }
  | { taskId: string; outcome: "failed"; error: string; failureCount: number; status: string; nextRunAt: Date };

/** Claim, enqueue and close one listed task. Never throws for one task. */
export async function processScheduledTask(
  input: {
    task: ScheduledTaskRow;
    now: Date;
    leaseToken?: string;
    leaseMs?: number;
    /** Test seam: force the enqueue step to fail without touching rows. */
    enqueue?: (input: { task: ScheduledTaskRow; scheduledFor: Date }) => Promise<EnqueuedOccurrence>;
  },
): Promise<ProcessedTask> {
  const leaseToken = input.leaseToken ?? randomUUID();
  const claimed = await claimScheduledTask({
    taskId: input.task.id,
    leaseToken,
    now: input.now,
    leaseMs: input.leaseMs ?? DEFAULT_LEASE_MS,
  });
  if (!claimed) return { taskId: input.task.id, outcome: "skipped", reason: "lease_or_due_changed" };
  const enqueue = input.enqueue ?? enqueueScheduledTurn;
  try {
    const enqueued = await enqueue({ task: input.task, scheduledFor: input.task.nextRunAt });
    const closed = await finishScheduledTask({
      task: input.task,
      leaseToken,
      failed: false,
      now: input.now,
    });
    return {
      taskId: input.task.id,
      outcome: "executed",
      runId: enqueued.runId,
      conversationId: enqueued.conversationId,
      created: enqueued.created,
      nextRunAt: closed.nextRunAt,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "scheduled_enqueue_failed";
    const closed = await finishScheduledTask({
      task: input.task,
      leaseToken,
      failed: true,
      now: input.now,
    });
    return {
      taskId: input.task.id,
      outcome: "failed",
      error: reason,
      failureCount: closed.failureCount,
      status: closed.status,
      nextRunAt: closed.nextRunAt,
    };
  }
}

export type SchedulerTickSummary = {
  dryRun: boolean;
  considered: number;
  executed: ProcessedTask[];
  failed: ProcessedTask[];
  skipped: ProcessedTask[];
  wouldRun: Array<{ taskId: string; nextRunAt: string; intervalMinutes: number; budgetFen: number }>;
};

/**
 * One scheduler tick. `enabled=false` is the default dry-run: it reads, prints,
 * and writes nothing.
 */
export async function runScheduledTasks(
  input: {
    enabled: boolean;
    now?: Date;
    batchSize?: number;
    leaseMs?: number;
    enqueue?: (input: { task: ScheduledTaskRow; scheduledFor: Date }) => Promise<EnqueuedOccurrence>;
  },
): Promise<SchedulerTickSummary> {
  const now = input.now ?? new Date();
  const due = await findDueScheduledTasks({ now, batchSize: input.batchSize });
  const wouldRun = due.map((task) => ({
    taskId: task.id,
    nextRunAt: task.nextRunAt.toISOString(),
    intervalMinutes: task.intervalMinutes,
    budgetFen: task.budgetFen,
  }));
  if (!input.enabled) {
    return { dryRun: true, considered: due.length, executed: [], failed: [], skipped: [], wouldRun };
  }
  const processed: ProcessedTask[] = [];
  for (const task of due) {
    processed.push(await processScheduledTask({ task, now, leaseMs: input.leaseMs, enqueue: input.enqueue }));
  }
  return {
    dryRun: false,
    considered: due.length,
    executed: processed.filter((row) => row.outcome === "executed"),
    failed: processed.filter((row) => row.outcome === "failed"),
    skipped: processed.filter((row) => row.outcome === "skipped"),
    wouldRun,
  };
}
