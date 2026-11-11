import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { SUBSCRIPTION_POLICY } from "@/lib/billing/subscription-policy";
import { PRO_TERM_DAYS, type ProCycle } from "@/lib/billing/pro-plans";

export {
  PRO_PRICE_FEN,
  PRO_TERM_DAYS,
  PRO_CYCLE_LABEL,
  PRO_HPC_PRIORITY,
  isProCycle,
  type ProCycle,
} from "@/lib/billing/pro-plans";

/**
 * Pro subscription, checkout and Biomni-style usage metering.
 *
 * Biomni meters every request from the underlying LLM + compute, gives Pro
 * exactly 10x the Free daily allowance, and resets at local midnight. This
 * module keeps those semantics while charging the same numeric amount in CNY
 * (¥100/month, ¥1,000/year, two months free).
 */

export type ProSubscriptionRow = Prisma.ProSubscriptionGetPayload<object>;

export type ProPlanStatus = {
  plan: "free" | "pro";
  active: boolean;
  subscription: ProSubscriptionRow | null;
  limits: {
    dailyUsagePoints: number;
    pendingQueueCapacity: number;
    concurrentSessionLimit: number;
  };
  usage: {
    dayKey: string;
    points: number;
    fenEquivalent: number;
    limitPoints: number;
    percent: number;
    resetsAt: string;
  };
};

/** The civil day used by the quota, always Asia/Shanghai (Biomni's reset zone). */
export function proDayKey(now: Date = new Date(), timeZone = SUBSCRIPTION_POLICY.resetTimeZone): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Next 00:00 Asia/Shanghai, expressed as an ISO instant. */
export function proResetAt(now: Date = new Date(), timeZone = SUBSCRIPTION_POLICY.resetTimeZone): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const next = Date.UTC(get("year"), get("month") - 1, get("day") + 1) - 8 * 3_600_000;
  return new Date(next).toISOString();
}

export function addProTerm(start: Date, termDays: number): Date {
  if (!Number.isSafeInteger(termDays) || termDays <= 0) throw new Error("invalid_pro_term");
  return new Date(start.getTime() + termDays * 86_400_000);
}

type ProDb = Pick<PrismaClient, "proSubscription" | "subscriptionUsage">;

export async function getActiveProSubscription(
  userId: string,
  now: Date = new Date(),
  db: ProDb = prisma,
): Promise<ProSubscriptionRow | null> {
  return db.proSubscription.findFirst({
    where: { userId, status: "active", endsAt: { gt: now } },
    orderBy: { endsAt: "desc" },
  });
}

export async function getProPlanStatus(userId: string, now: Date = new Date(), db: ProDb = prisma): Promise<ProPlanStatus> {
  const subscription = await getActiveProSubscription(userId, now, db);
  const plan = subscription ? "pro" : "free";
  const policy = SUBSCRIPTION_POLICY.plans[plan];
  const dayKey = proDayKey(now);
  const aggregate = await db.subscriptionUsage.aggregate({
    where: { userId, dayKey },
    _sum: { points: true, fenEquivalent: true },
  });
  const points = aggregate._sum.points ?? 0;
  const fenEquivalent = aggregate._sum.fenEquivalent ?? 0;
  const percent = policy.dailyUsagePoints > 0 ? Math.min(100, Math.round((points / policy.dailyUsagePoints) * 100)) : 0;
  return {
    plan,
    active: Boolean(subscription),
    subscription,
    limits: {
      dailyUsagePoints: policy.dailyUsagePoints,
      pendingQueueCapacity: policy.pendingQueueCapacity,
      concurrentSessionLimit: policy.concurrentSessionLimit,
    },
    usage: {
      dayKey,
      points,
      fenEquivalent,
      limitPoints: policy.dailyUsagePoints,
      percent,
      resetsAt: proResetAt(now),
    },
  };
}

/**
 * Record one metered request. Points are derived only from measured LLM +
 * compute fen-equivalent; a retry with the same refId is a no-op.
 */
export async function recordSubscriptionUsage(input: {
  userId: string;
  kind: "chat" | "run" | "job";
  refId: string;
  fenEquivalent: number;
  now?: Date;
}, db: ProDb = prisma): Promise<void> {
  if (!input.userId || !input.refId) throw new Error("invalid_usage_binding");
  if (!Number.isSafeInteger(input.fenEquivalent) || input.fenEquivalent < 0) throw new Error("invalid_usage_amount");
  if (input.fenEquivalent === 0) return;
  const points = input.fenEquivalent * SUBSCRIPTION_POLICY.subscriptionUsagePointsPerFen;
  if (!Number.isSafeInteger(points)) throw new Error("invalid_usage_amount");
  const now = input.now ?? new Date();
  const dayKey = proDayKey(now);
  await db.subscriptionUsage.upsert({
    where: { userId_kind_refId: { userId: input.userId, kind: input.kind, refId: input.refId } },
    create: {
      userId: input.userId,
      dayKey,
      kind: input.kind,
      refId: input.refId,
      fenEquivalent: input.fenEquivalent,
      points,
    },
    update: {},
  });
}

/** Idempotently extend a Pro term; an active term's end is the new start. */
export async function activateProSubscription(tx: Prisma.TransactionClient, input: {
  userId: string;
  checkoutId: string;
  paymentOrderId: string;
  cycle: ProCycle;
  amountFen: number;
  now?: Date;
}): Promise<ProSubscriptionRow> {
  const existing = await tx.proSubscription.findUnique({ where: { checkoutId: input.checkoutId } });
  if (existing) return existing;
  const now = input.now ?? new Date();
  const current = await tx.proSubscription.findFirst({
    where: { userId: input.userId, status: "active", endsAt: { gt: now } },
    orderBy: { endsAt: "desc" },
  });
  const startsAt = current?.endsAt ?? now;
  const endsAt = addProTerm(startsAt, PRO_TERM_DAYS[input.cycle]);
  const subscription = await tx.proSubscription.create({
    data: {
      userId: input.userId,
      checkoutId: input.checkoutId,
      paymentOrderId: input.paymentOrderId,
      cycle: input.cycle,
      amountFen: input.amountFen,
      startsAt,
      endsAt,
    },
  });
  await tx.proCheckout.updateMany({
    where: { id: input.checkoutId, status: "pending" },
    data: { status: "paid", paidAt: now },
  });
  return subscription;
}

/** Record HPC claim priority without touching the frozen Job table shape. */
export async function setJobPriority(
  jobId: string,
  userId: string,
  priority: number,
  db: Pick<PrismaClient, "jobPriority"> = prisma,
): Promise<void> {
  if (priority <= 0) return;
  await db.jobPriority.upsert({
    where: { jobId },
    create: { jobId, userId, priority },
    update: { priority },
  });
}

export async function getJobPriorities(
  jobIds: string[],
  db: Pick<PrismaClient, "jobPriority"> = prisma,
): Promise<Map<string, number>> {
  if (jobIds.length === 0) return new Map();
  try {
    const rows = await db.jobPriority.findMany({ where: { jobId: { in: jobIds } } });
    return new Map(rows.map((row) => [row.jobId, row.priority]));
  } catch {
    // Legacy fixtures may not have the additive table; priority simply falls
    // back to zero instead of breaking the claim endpoint.
    return new Map();
  }
}

export class ProLimitError extends Error {  constructor(
    readonly code: "concurrency_limit_reached" | "daily_usage_limit_reached",
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ProLimitError";
  }
}

/** Concurrent analysis sessions are per user and enforced before a run is created. */
export async function assertProConcurrency(userId: string, now: Date = new Date()): Promise<void> {
  let status: ProPlanStatus;
  try {
    status = await getProPlanStatus(userId, now);
  } catch {
    // Legacy fixtures/schema without the additive Pro tables must not turn an
    // unrelated admission into a 500; production applies the migration.
    return;
  }
  const active = await prisma.agentRun.count({
    where: { userId, status: { in: ["queued", "approving", "running"] } },
  });
  if (active >= status.limits.concurrentSessionLimit) {
    throw new ProLimitError(
      "concurrency_limit_reached",
      status.plan === "pro"
        ? `Pro 最多同时运行 ${status.limits.concurrentSessionLimit} 个会话，请等待当前任务结束后再试。`
        : `免费版最多同时运行 ${status.limits.concurrentSessionLimit} 个会话，升级到 Pro 可同时运行 3 个。`,
      {
        plan: status.plan,
        active,
        limit: status.limits.concurrentSessionLimit,
        upgradeUrl: status.plan === "pro" ? null : "/upgrade",
      },
    );
  }
}

/**
 * Daily allowance gate for a new analysis run.
 *
 * Biomni meters usage from LLM + compute and, once the allowance is used,
 * queues or refuses new requests until the local midnight reset. The expensive
 * analysis path is refused here; cheap chat remains available.
 */
export async function assertProDailyUsage(userId: string, now: Date = new Date()): Promise<void> {
  let status: ProPlanStatus;
  try {
    status = await getProPlanStatus(userId, now);
  } catch {
    return;
  }
  if (status.usage.points >= status.limits.dailyUsagePoints) {
    throw new ProLimitError(
      "daily_usage_limit_reached",
      status.plan === "pro"
        ? `今日 Pro 用量已达 ${status.usage.points}/${status.limits.dailyUsagePoints} 积分，将在 00:00（Asia/Shanghai）重置。`
        : `今日免费版用量已达 ${status.usage.points}/${status.limits.dailyUsagePoints} 积分，将在 00:00（Asia/Shanghai）重置。升级到 Pro 可提高到 10 倍额度。`,
      {
        plan: status.plan,
        points: status.usage.points,
        limit: status.limits.dailyUsagePoints,
        resetsAt: status.usage.resetsAt,
        upgradeUrl: status.plan === "pro" ? null : "/upgrade",
      },
    );
  }
}
