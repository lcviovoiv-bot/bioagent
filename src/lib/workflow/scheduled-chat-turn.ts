import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { createUserSession, revokeUserSessionToken, SESSION_TOKEN_HEADER, SESSION_USER_HEADER } from "@/lib/auth";
import { runZhisheng } from "@/lib/agent/engine";
import {
  DEFAULT_TURN_COST_LIMIT_FEN,
  TURN_COST_LIMIT_ENV,
  fenLimitFromEnv,
} from "@/lib/agent/runtime/biomni-cost-guard";
import {
  SCHEDULED_ENQUEUED_EVENT,
  SCHEDULED_RUN_ENGINE_VERSION,
  afterRun,
} from "@/lib/workflow/scheduled-task";

/**
 * WP7-f scheduled-chat-turn consumer.
 *
 * Step 1 (PR #536) left every due occurrence as a carrier `AgentRun`
 * (`engineVersion=scheduled-task-v1`) plus one `scheduled_task_enqueued` event
 * with `consumer="scheduled-chat-turn-pending"`. This module is that consumer:
 * it turns a pending occurrence into a REAL chat turn through the same engine
 * entry `/api/chat` uses (`runZhisheng`), so funding/approval/billing are the
 * existing path — no second scheduler, no new money semantics.
 *
 * Contract:
 *  - carrier states: `waiting_for_approval` (pending, ignored by
 *    `scripts/agent-run-worker.ts`) -> `running` (claimed here) -> `completed`
 *    (turn ran) / `failed` (turn/budget failed, or the outcome is unknown).
 *  - evidence is append-only: `scheduled_task_turn_started`,
 *    `scheduled_task_consumed`, `scheduled_task_turn_failed` events on the
 *    carrier. A consumed/failed occurrence is never executed twice.
 *  - `budgetFen` is mapped onto the existing per-turn cost ceiling
 *    (`BIOGENIUS_A1_TURN_COST_LIMIT_FEN` in
 *    `src/lib/agent/runtime/biomni-cost-guard.ts`), so the engine's own funding
 *    guard refuses an over-budget turn; no billing logic is duplicated here.
 *  - the scheduler process has no browser session, so it mints an ordinary
 *    short-lived user session (`createUserSession`, the same logout-capable
 *    Session-row token a login issues), uses it as the request that carries
 *    billing authority for this one turn, and revokes it immediately.
 */

export const SCHEDULED_TURN_STARTED_EVENT = "scheduled_task_turn_started";
export const SCHEDULED_CONSUMED_EVENT = "scheduled_task_consumed";
export const SCHEDULED_TURN_FAILED_EVENT = "scheduled_task_turn_failed";

/** A chat turn can be slow; the claim lease must outlive one turn. */
export const DEFAULT_CONSUMER_LEASE_MS = 15 * 60_000;
export const DEFAULT_CONSUMER_BATCH = 1;
export const MAX_CONSUMER_BATCH = 5;

export type ScheduledTurnInput = {
  carrierRunId: string;
  taskId: string;
  userId: string;
  projectId: string;
  conversationId: string;
  prompt: string;
  budgetFen: number;
  scheduledFor: string;
};

export type ScheduledTurnResult =
  | { ok: true; conversationId: string; engineRunId: string | null; replyChars: number }
  | { ok: false; code: string; message?: string };

/** Test seam: production uses `defaultScheduledTurnRunner`. */
export type ScheduledTurnRunner = (input: ScheduledTurnInput) => Promise<ScheduledTurnResult>;

/**
 * The effective per-turn ceiling for one occurrence.
 *
 * `0` keeps the documented "account default" meaning: no task-specific cap, the
 * deployment's `BIOGENIUS_A1_TURN_COST_LIMIT_FEN` applies. A positive budget can
 * only tighten the deployment ceiling, never widen it.
 */
export function scheduledTurnBudgetCap(budgetFen: number, env: NodeJS.ProcessEnv = process.env): number | null {
  if (!Number.isSafeInteger(budgetFen) || budgetFen <= 0) return null;
  const configured = fenLimitFromEnv(env, TURN_COST_LIMIT_ENV, DEFAULT_TURN_COST_LIMIT_FEN);
  return Math.min(configured, budgetFen);
}

/**
 * Apply the task budget for exactly one turn by narrowing the existing env cap,
 * then restore it. The scheduler process runs one turn at a time (the tick and
 * consumer execute sequentially in `scripts/run-scheduled-tasks.ts`), and it
 * does not serve HTTP, so this scoping cannot leak into a user request.
 */
export async function withScheduledTurnBudgetCap<T>(
  budgetFen: number,
  run: () => Promise<T>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<T> {
  const cap = scheduledTurnBudgetCap(budgetFen, env);
  if (cap === null) return run();
  const previous = env[TURN_COST_LIMIT_ENV];
  env[TURN_COST_LIMIT_ENV] = String(cap);
  try {
    return await run();
  } finally {
    if (previous === undefined) delete env[TURN_COST_LIMIT_ENV];
    else env[TURN_COST_LIMIT_ENV] = previous;
  }
}

/**
 * Real turn: mint one user session, call the same engine entry as `/api/chat`
 * with `autoStart` (Biomni-style start) and the conversation from the carrier.
 * Funding, approval, deduction and settlement are the existing engine path.
 */
export const defaultScheduledTurnRunner: ScheduledTurnRunner = async (input) => {
  const token = await createUserSession(input.userId);
  try {
    const request = new Request("http://scheduler.internal/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [SESSION_USER_HEADER]: input.userId,
        [SESSION_TOKEN_HEADER]: token,
      },
      body: JSON.stringify({ query: input.prompt, conversationId: input.conversationId }),
    });
    const result = await runZhisheng({
      query: input.prompt,
      userId: input.userId,
      conversationId: input.conversationId,
      mode: "orchestrate",
      billingRequest: request,
      autoStart: true,
    });
    const runCard = result.cards.find(
      (card) => typeof card === "object" && card !== null && (card as { kind?: string }).kind === "run",
    ) as { runId?: unknown } | undefined;
    const planCards = result.cards.filter(
      (card) => typeof card === "object" && card !== null && (card as { kind?: string }).kind === "plan",
    ) as Array<{ plan?: { status?: unknown } }>;
    const engineRunId = runCard && typeof runCard.runId === "string" ? runCard.runId : null;
    // `autoStart` reports a refused start (including an over-budget turn) inside
    // the reply instead of throwing, so a drafted-but-never-started plan is a
    // failed occurrence, not a consumed one.
    if (!engineRunId && planCards.length > 0) {
      const budgetRefused = /费用超出上限|积分不足|余额不足|payment_required/.test(result.reply);
      return {
        ok: false,
        code: budgetRefused ? "scheduled_budget_exceeded" : "scheduled_turn_not_started",
        message: result.reply.slice(-200),
      };
    }
    return {
      ok: true,
      conversationId: result.conversationId,
      engineRunId,
      replyChars: result.reply.length,
    };
  } catch (error) {
    return { ok: false, code: turnErrorCode(error), message: turnErrorMessage(error) };
  } finally {
    await revokeUserSessionToken(token).catch(() => undefined);
  }
};

function turnErrorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.length > 0) return code;
  }
  return "scheduled_turn_failed";
}

function turnErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  // Events are internal, but keep a bounded, non-secret-ish message.
  return message.slice(0, 200);
}

type CarrierEvent = { type: string; payloadJson: string };

function eventPayload(events: CarrierEvent[], type: string): Record<string, unknown> | null {
  const row = [...events].reverse().find((event) => event.type === type);
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.payloadJson) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function appendEvent(runId: string, type: string, payload: Record<string, unknown>): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const last = await tx.agentRunEvent.findFirst({ where: { runId }, orderBy: { seq: "desc" }, select: { seq: true } });
    await tx.agentRunEvent.create({
      data: { id: randomUUID(), runId, seq: (last?.seq ?? 0) + 1, type, payloadJson: JSON.stringify(payload) },
    });
  });
}

export type PendingScheduledTurn = {
  carrierRunId: string;
  taskId: string;
  userId: string;
  projectId: string;
  conversationId: string;
  prompt: string;
  budgetFen: number;
  scheduledFor: string;
  /** Recovered claim from a crash: do not re-run, mark the outcome unknown. */
  outcomeUnknown: boolean;
};

const CARRIER_EVENT_TYPES = [SCHEDULED_ENQUEUED_EVENT, SCHEDULED_TURN_STARTED_EVENT, SCHEDULED_CONSUMED_EVENT, SCHEDULED_TURN_FAILED_EVENT];

/** Pending carriers in claim order: new ones first, then expired in-flight ones. */
export async function findPendingScheduledTurns(input: {
  batchSize?: number;
  now?: Date;
}): Promise<Array<PendingScheduledTurn & { events: CarrierEvent[] }>> {
  const now = input.now ?? new Date();
  const size = Number.isSafeInteger(input.batchSize) && (input.batchSize ?? 0) > 0
    ? Math.min(input.batchSize as number, MAX_CONSUMER_BATCH)
    : DEFAULT_CONSUMER_BATCH;
  const carriers = await prisma.agentRun.findMany({
    where: {
      engineVersion: SCHEDULED_RUN_ENGINE_VERSION,
      planId: null,
      OR: [
        { status: "waiting_for_approval" },
        { status: "running", workerLeaseUntil: { lt: now } },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: size * 2,
  });
  const pending: Array<PendingScheduledTurn & { events: CarrierEvent[] }> = [];
  for (const carrier of carriers) {
    if (pending.length >= size) break;
    const events = await prisma.agentRunEvent.findMany({
      where: { runId: carrier.id, type: { in: CARRIER_EVENT_TYPES } },
      orderBy: { seq: "asc" },
      select: { type: true, payloadJson: true },
    });
    if (events.some((event) => event.type === SCHEDULED_CONSUMED_EVENT || event.type === SCHEDULED_TURN_FAILED_EVENT)) continue;
    const enqueued = eventPayload(events, SCHEDULED_ENQUEUED_EVENT);
    if (!enqueued || typeof enqueued.taskId !== "string" || typeof enqueued.scheduledFor !== "string") continue;
    const task = await prisma.scheduledTask.findFirst({
      where: { id: enqueued.taskId, userId: carrier.userId },
      select: { id: true, userId: true, prompt: true, conversationId: true, budgetFen: true },
    });
    if (!task) continue;
    if (!carrier.conversationId) continue;
    const budgetFen = typeof enqueued.budgetFen === "number" && Number.isSafeInteger(enqueued.budgetFen) && enqueued.budgetFen >= 0
      ? enqueued.budgetFen
      : task.budgetFen;
    const started = eventPayload(events, SCHEDULED_TURN_STARTED_EVENT);
    pending.push({
      carrierRunId: carrier.id,
      taskId: task.id,
      userId: carrier.userId,
      projectId: carrier.projectId,
      conversationId: carrier.conversationId,
      prompt: task.prompt,
      budgetFen,
      scheduledFor: enqueued.scheduledFor,
      outcomeUnknown: Boolean(started),
      events,
    });
  }
  return pending;
}

export type ConsumedTurn =
  | { carrierRunId: string; outcome: "consumed"; taskId: string; engineRunId: string | null; budgetCapFen: number | null }
  | { carrierRunId: string; outcome: "failed"; taskId: string; code: string; failureCount: number; status: string }
  | { carrierRunId: string; outcome: "skipped"; reason: string };

export type ConsumerSummary = {
  dryRun: boolean;
  considered: number;
  consumed: ConsumedTurn[];
  failed: ConsumedTurn[];
  skipped: ConsumedTurn[];
};

async function bookFailure(input: {
  carrierRunId: string;
  taskId: string;
  userId: string;
  code: string;
  message?: string;
  budgetFen: number;
  budgetCapFen: number | null;
  durationMs: number;
}): Promise<{ failureCount: number; status: string }> {
  await appendEvent(input.carrierRunId, SCHEDULED_TURN_FAILED_EVENT, {
    taskId: input.taskId,
    code: input.code,
    message: input.message,
    budgetFen: input.budgetFen,
    budgetCapFen: input.budgetCapFen,
    durationMs: input.durationMs,
  });
  const booked = await prisma.$transaction(async (tx) => {
    await tx.agentRun.updateMany({
      where: { id: input.carrierRunId, status: { in: ["waiting_for_approval", "running"] } },
      data: { status: "failed", errorCode: input.code, endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null },
    });
    const task = await tx.scheduledTask.findFirst({ where: { id: input.taskId, userId: input.userId }, select: { failureCount: true } });
    if (!task) return { failureCount: 0, status: "missing" };
    const bookkeeping = afterRun(task.failureCount, true);
    await tx.scheduledTask.update({
      where: { id: input.taskId },
      data: { failureCount: bookkeeping.failureCount, status: bookkeeping.status },
    });
    return bookkeeping;
  });
  return booked;
}

/**
 * Consume one pending occurrence. The caller already claimed the carrier; this
 * runs the turn and finalizes the carrier + task bookkeeping.
 */
async function consumeOne(input: {
  pending: PendingScheduledTurn;
  leaseToken: string;
  runner: ScheduledTurnRunner;
  now: Date;
}): Promise<ConsumedTurn> {
  const { pending } = input;
  if (pending.outcomeUnknown) {
    // A previous consumer started the turn and crashed. Re-running could charge
    // twice, so fail closed and let an operator inspect the carrier events.
    const booked = await bookFailure({
      carrierRunId: pending.carrierRunId,
      taskId: pending.taskId,
      userId: pending.userId,
      code: "scheduled_turn_outcome_unknown",
      message: "a previous consumer started this turn without recording an outcome",
      budgetFen: pending.budgetFen,
      budgetCapFen: null,
      durationMs: 0,
    });
    return { carrierRunId: pending.carrierRunId, outcome: "failed", taskId: pending.taskId, code: "scheduled_turn_outcome_unknown", ...booked };
  }

  await appendEvent(pending.carrierRunId, SCHEDULED_TURN_STARTED_EVENT, {
    taskId: pending.taskId,
    scheduledFor: pending.scheduledFor,
    budgetFen: pending.budgetFen,
    leaseToken: input.leaseToken,
  });
  const budgetCapFen = scheduledTurnBudgetCap(pending.budgetFen);
  const startedAt = Date.now();
  let result: ScheduledTurnResult;
  try {
    result = await withScheduledTurnBudgetCap(pending.budgetFen, () => input.runner({
      carrierRunId: pending.carrierRunId,
      taskId: pending.taskId,
      userId: pending.userId,
      projectId: pending.projectId,
      conversationId: pending.conversationId,
      prompt: pending.prompt,
      budgetFen: pending.budgetFen,
      scheduledFor: pending.scheduledFor,
    }));
  } catch (error) {
    result = { ok: false, code: turnErrorCode(error), message: turnErrorMessage(error) };
  }
  const durationMs = Date.now() - startedAt;

  if (!result.ok) {
    const booked = await bookFailure({
      carrierRunId: pending.carrierRunId,
      taskId: pending.taskId,
      userId: pending.userId,
      code: result.code,
      message: result.message,
      budgetFen: pending.budgetFen,
      budgetCapFen,
      durationMs,
    });
    return { carrierRunId: pending.carrierRunId, outcome: "failed", taskId: pending.taskId, code: result.code, ...booked };
  }

  await appendEvent(pending.carrierRunId, SCHEDULED_CONSUMED_EVENT, {
    taskId: pending.taskId,
    scheduledFor: pending.scheduledFor,
    budgetFen: pending.budgetFen,
    budgetCapFen,
    conversationId: result.conversationId,
    engineRunId: result.engineRunId,
    replyChars: result.replyChars,
    durationMs,
  });
  await prisma.$transaction(async (tx) => {
    await tx.agentRun.updateMany({
      where: { id: pending.carrierRunId, status: "running", workerLeaseToken: input.leaseToken },
      data: { status: "completed", endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null },
    });
    const task = await tx.scheduledTask.findFirst({ where: { id: pending.taskId, userId: pending.userId }, select: { failureCount: true } });
    if (task) {
      const bookkeeping = afterRun(task.failureCount, false);
      await tx.scheduledTask.update({
        where: { id: pending.taskId },
        data: { failureCount: bookkeeping.failureCount, status: bookkeeping.status },
      });
    }
  });
  return {
    carrierRunId: pending.carrierRunId,
    outcome: "consumed",
    taskId: pending.taskId,
    engineRunId: result.engineRunId,
    budgetCapFen,
  };
}

/**
 * One consumer tick. `enabled=false` is a dry run (reads only). It is only
 * wired when `BIOGENIUS_SCHEDULER_CONSUMER=engine` AND
 * `BIOGENIUS_SCHEDULER_ENABLED=1`.
 */
export async function consumeScheduledChatTurns(input: {
  enabled: boolean;
  batchSize?: number;
  leaseMs?: number;
  runner?: ScheduledTurnRunner;
  now?: Date;
}): Promise<ConsumerSummary> {
  const now = input.now ?? new Date();
  const pending = await findPendingScheduledTurns({ batchSize: input.batchSize, now });
  if (!input.enabled) {
    return { dryRun: true, considered: pending.length, consumed: [], failed: [], skipped: [] };
  }
  const runner = input.runner ?? defaultScheduledTurnRunner;
  const leaseMs = Number.isSafeInteger(input.leaseMs) && (input.leaseMs ?? 0) > 0
    ? (input.leaseMs as number)
    : DEFAULT_CONSUMER_LEASE_MS;
  const results: ConsumedTurn[] = [];
  for (const occurrence of pending) {
    const leaseToken = randomUUID();
    if (occurrence.outcomeUnknown) {
      // The claim lease expired after a consumer started the turn. Never re-run
      // (double charge); record the unknown outcome and count one failure.
      results.push(await consumeOne({ pending: occurrence, leaseToken, runner, now }));
      continue;
    }
    // Claim the carrier: waiting_for_approval -> running.
    const claimed = await prisma.agentRun.updateMany({
      where: { id: occurrence.carrierRunId, status: "waiting_for_approval", planId: null },
      data: { status: "running", workerLeaseToken: leaseToken, workerLeaseUntil: new Date(now.getTime() + leaseMs) },
    });
    if (claimed.count !== 1) {
      results.push({ carrierRunId: occurrence.carrierRunId, outcome: "skipped", reason: "carrier_not_claimable" });
      continue;
    }
    results.push(await consumeOne({ pending: occurrence, leaseToken, runner, now }));
  }
  return {
    dryRun: false,
    considered: pending.length,
    consumed: results.filter((row) => row.outcome === "consumed"),
    failed: results.filter((row) => row.outcome === "failed"),
    skipped: results.filter((row) => row.outcome === "skipped"),
  };
}
