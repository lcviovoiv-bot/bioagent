<<<<<<< HEAD
import {readFundingDecision,readFundingOrigin} from "@/lib/agent/runtime/runtime-funding-origin";
import {resolveFundingContext} from "@/lib/agent/runtime/runtime-funding-context";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { assertReservationSchemaReady } from "./reservation-schema";
import { OrganizationPolicyError } from "./usage-errors";
import { assertJobRuntimeFundingOpen, closeGrantSql } from "@/lib/agent/runtime/runtime-billing-close-guard";

export { OrganizationPolicyError };

function dayKey(now: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  return ["year", "month", "day"].map((key) => parts.find((p) => p.type === key)!.value).join("-");
}

/** Finds the next civil midnight, including 23/25-hour DST days. */
export function usagePeriod(now: Date, timezone: string) {
  if (!Number.isFinite(now.getTime())) throw new OrganizationPolicyError("invalid_clock");
  const key = dayKey(now, timezone);
  let low = now.getTime(), high = low + 28 * 3_600_000;
  while (dayKey(new Date(high), timezone) === key) high += 4 * 3_600_000;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (dayKey(new Date(mid), timezone) === key) low = mid; else high = mid;
  }
  return { key, timezone, resetsAt: new Date(high) };
}

export function assertResourceBudget(input: { estimateFen: number; cpus: number; memMb: number }) {
  if (![input.estimateFen, input.cpus, input.memMb].every(Number.isSafeInteger) ||
    input.estimateFen < 0 || input.cpus < 1 || input.memMb < 1) {
    throw new OrganizationPolicyError("invalid_resource_budget");
  }
}

export async function requireOrganizationMember(
  organizationId: string, userId: string, db: Pick<Prisma.TransactionClient, "organization" | "organizationMember"> = prisma,
) {
  const [organization, membership] = await Promise.all([
    db.organization.findUnique({ where: { id: organizationId } }),
    db.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId } } }),
  ]);
  if (!organization || organization.status !== "active" || !membership || membership.status !== "active") {
    throw new OrganizationPolicyError("organization_access_denied");
  }
  if (membership.role !== "owner" && membership.role !== "member") {
    throw new OrganizationPolicyError("invalid_membership_role");
  }
  return { organization, membership };
}

// SQLite 是单写库：并发预留时后到的事务会先等锁，等满默认 5s busy timeout 后
// Prisma 以 P1008（"database failed to respond to a query"）返回。这是可重试的
// 瞬态冲突——事务没有提交，已被回滚；重试安全性由 version CAS 保证（updateMany
// 带 version 条件，抢占失败即 organization_policy_changed_retry，不会重复占用）。
// 不把 P1008 归为可重试，真实 caller 在并发下会收到硬失败而不是排队成功。
const RETRYABLE_PRISMA_CODES = ["P2002", "P2034", "P2028", "P1008"];

async function retryTransaction<T>(db: PrismaClient, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    try { return await db.$transaction(fn, { maxWait: 5_000, timeout: 10_000 }); }
    catch (error) {
      const prismaRetry = error instanceof Prisma.PrismaClientKnownRequestError && RETRYABLE_PRISMA_CODES.includes(error.code);
      // 并发 version CAS 冲突（乐观锁被打败）也重试：重新读 policy（新 version）再检查限制，
      // 否则两个并发 reserve 会一个成功一个把「可重试的冲突」当永久失败抛给调用方。
      const policyRetry = error instanceof OrganizationPolicyError && error.code === "organization_policy_changed_retry";
      if ((!prismaRetry && !policyRetry) || attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 15 * 2 ** attempt));
    }
  }
}

/** Caller holds the transaction's runtime Job/Run writer lock. */
async function assertRuntimeQuotaNotClosed(tx:Prisma.TransactionClient,jobId:string):Promise<void> {
  const run=await tx.agentRun.findUnique({where:{billingJobId:jobId},select:{id:true,userId:true,projectId:true}});
  if(!run) throw new OrganizationPolicyError("runtime_reservation_binding_invalid");
  const context=await resolveFundingContext({runId:run.id,userId:run.userId,projectId:run.projectId});
  const origin=await readFundingOrigin(closeGrantSql(tx),run.id,context.options);
  if(origin.epochId!==context.epochId) throw new OrganizationPolicyError("runtime_reservation_epoch_mismatch");
  const decision=await readFundingDecision(closeGrantSql(tx),run.id,context.options);
  if(decision?.kind==="no_funds_close") throw new OrganizationPolicyError("runtime_reservation_funding_closed");
}

/** Entitlements limit admission; the existing financial ledger still owns money. */
export async function reserveOrganizationUsage(input: {
  organizationId: string; userId: string; jobId: string; estimateFen: number; cpus: number; memMb: number; now?: Date;
}, db: PrismaClient = prisma) {
  assertResourceBudget(input);
  return retryTransaction(db, async (tx) => {
    await requireOrganizationMember(input.organizationId, input.userId, tx);
    const existing = await tx.organizationUsageReservation.findUnique({ where: { jobId: input.jobId } });
    if (existing) {
      if (existing.organizationId !== input.organizationId || existing.userId !== input.userId || existing.reservedFen !== input.estimateFen) {
        throw new OrganizationPolicyError("reservation_idempotency_conflict");
      }
      // 首次快照是资源幂等的唯一不可变依据。Job 行随时可被 UPDATE（主控已实测：
      // 改 Job 后按新值重试仍会复用旧预留），不能作为首次资源快照。
      if (existing.cpus === null || existing.memMb === null) {
        // 迁移前的历史行：快照 unknown。不能从当前 Job 伪造历史值，
        // 需人工核对；closeOrganizationUsage 不检查快照，终态仍可收敛。
        throw new OrganizationPolicyError("reservation_snapshot_unknown");
      }
      if (existing.cpus !== input.cpus || existing.memMb !== input.memMb) {
        throw new OrganizationPolicyError("reservation_idempotency_conflict");
      }
      // 快照列只关闭 CPU/内存幂等，不证明项目身份历史不可变——归属校验每次都做。
      const job = await tx.job.findUnique({ where: { id: input.jobId } });
      if (!job || job.userId !== input.userId) throw new OrganizationPolicyError("reservation_idempotency_conflict");
      const project = await tx.project.findUnique({ where: { id: job.projectId } });
      if (!project || project.userId !== input.userId) throw new OrganizationPolicyError("reservation_idempotency_conflict");
      if(await assertJobRuntimeFundingOpen(closeGrantSql(tx),job.id)) await assertRuntimeQuotaNotClosed(tx,job.id);
      return existing;
    }
    // 首次预留：两个生产 caller（runtime billing / hpc jobs）都在 reserve 前创建
    // 携带 cpus/memMb/userId 的 Job 行。Job 不存在、跨 owner/project 或 Job 资源与
    // 本次输入不一致都拒绝（fail-closed），快照取本次输入而非可变 Job 值。
    // 部署 readiness：只 db push 出列但漏装迁移触发器的库不得继续预留。
    await assertReservationSchemaReady(tx);
    const job = await tx.job.findUnique({ where: { id: input.jobId } });
    if (!job || job.userId !== input.userId || job.cpus !== input.cpus || job.memMb !== input.memMb) {
      throw new OrganizationPolicyError("reservation_job_mismatch");
    }
    const project = await tx.project.findUnique({ where: { id: job.projectId } });
    if (!project || project.userId !== input.userId) throw new OrganizationPolicyError("reservation_job_mismatch");
    const runtime = await assertJobRuntimeFundingOpen(closeGrantSql(tx),job.id);
    if (runtime) {
      await assertRuntimeQuotaNotClosed(tx,job.id);
      // The guard takes the SQLite writer lock and validates the persisted
      // run/job binding. New admission must not race a cancellation or start.
      // Existing reservations retain their separate idempotency path above.
      const run = await tx.agentRun.findUnique({ where: { billingJobId: job.id }, select: { status: true, cancelRequestedAt: true, startedAt: true } });
      if (!run || run.status !== "approving" || run.cancelRequestedAt !== null || run.startedAt !== null) {
        throw new OrganizationPolicyError("runtime_reservation_not_approving");
      }
    }
    const policy = await tx.organizationEntitlement.findUnique({ where: { organizationId: input.organizationId } });
    if (!policy) throw new OrganizationPolicyError("organization_entitlement_missing");
    if (input.cpus > policy.maxCpuCores || input.memMb > policy.maxMemoryMb) throw new OrganizationPolicyError("machine_limit_exceeded");
    const period = usagePeriod(input.now ?? new Date(), policy.timezone);
    // Serializes admissions across windows, so yesterday's running jobs still count.
    const claim = await tx.organizationEntitlement.updateMany({ where: { organizationId: policy.organizationId, version: policy.version }, data: { version: { increment: 1 } } });
    if (claim.count !== 1) throw new OrganizationPolicyError("organization_policy_changed_retry");
    const active = await tx.organizationUsageReservation.count({ where: { organizationId: input.organizationId, status: "reserved" } });
    if (active >= policy.maxConcurrent) throw new OrganizationPolicyError("organization_concurrency_limit");
    // Already under SQLite's writer lock; avoid INSERT-on-conflict on an
    // existing protected window, whose trigger rejects replacement.
    const windowKey={organizationId:input.organizationId,windowKey:period.key};
    const window = await tx.organizationUsageWindow.findUnique({where:{organizationId_windowKey:windowKey}})
      ?? await tx.organizationUsageWindow.create({data:{...windowKey,timezone:period.timezone}});
    if (policy.dailyLimitFen !== null && window.reservedFen + window.consumedFen + input.estimateFen > policy.dailyLimitFen) {
      throw new OrganizationPolicyError("organization_daily_limit");
    }
    await tx.organizationUsageWindow.update({ where: { id: window.id }, data: { reservedFen: { increment: input.estimateFen }, activeCount: { increment: 1 }, version: { increment: 1 } } });
    return tx.organizationUsageReservation.create({ data: {
      organizationId: input.organizationId, userId: input.userId, jobId: input.jobId,
      windowKey: period.key, timezone: period.timezone, reservedFen: input.estimateFen,
      cpus: input.cpus, memMb: input.memMb,
    } });
  });
}

/** Charge the admission window, even if the job ends after its civil midnight. */
export async function closeOrganizationUsage(jobId: string, actualFen: number, db: PrismaClient = prisma) {
  if (!Number.isSafeInteger(actualFen) || actualFen < 0) throw new OrganizationPolicyError("invalid_actual_usage");
  return retryTransaction(db, async (tx) => {
    const row = await tx.organizationUsageReservation.findUnique({ where: { jobId } });
    if (!row || row.status !== "reserved") return row;
    const { closeGrantSql, prepareJobRuntimeClose } = await import("@/lib/agent/runtime/runtime-billing-close-guard");
    const intent=await prepareJobRuntimeClose(closeGrantSql(tx),jobId);
    if (intent && (intent.state!=="completed" || intent.actualFen!==actualFen)) throw new OrganizationPolicyError("runtime_close_funds_unconfirmed");
    const consumedFen = Math.min(actualFen, row.reservedFen);
    const closed = await tx.organizationUsageReservation.updateMany({ where: { id: row.id, status: "reserved" }, data: { status: "closed", consumedFen, closedAt: new Date() } });
    if (closed.count !== 1) return tx.organizationUsageReservation.findUnique({ where: { jobId } });
    await tx.organizationUsageWindow.update({
      where: { organizationId_windowKey: { organizationId: row.organizationId, windowKey: row.windowKey } },
      data: { reservedFen: { decrement: row.reservedFen }, consumedFen: { increment: consumedFen }, activeCount: { decrement: 1 }, version: { increment: 1 } },
    });
    return tx.organizationUsageReservation.findUnique({ where: { jobId } });
  });
}
=======
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { assertReservationSchemaReady } from "./reservation-schema";
import { OrganizationPolicyError } from "./usage-errors";

export { OrganizationPolicyError };

function dayKey(now: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  return ["year", "month", "day"].map((key) => parts.find((p) => p.type === key)!.value).join("-");
}

/** Finds the next civil midnight, including 23/25-hour DST days. */
export function usagePeriod(now: Date, timezone: string) {
  if (!Number.isFinite(now.getTime())) throw new OrganizationPolicyError("invalid_clock");
  const key = dayKey(now, timezone);
  let low = now.getTime(), high = low + 28 * 3_600_000;
  while (dayKey(new Date(high), timezone) === key) high += 4 * 3_600_000;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (dayKey(new Date(mid), timezone) === key) low = mid; else high = mid;
  }
  return { key, timezone, resetsAt: new Date(high) };
}

export function assertResourceBudget(input: { estimateFen: number; cpus: number; memMb: number }) {
  if (![input.estimateFen, input.cpus, input.memMb].every(Number.isSafeInteger) ||
    input.estimateFen < 0 || input.cpus < 1 || input.memMb < 1) {
    throw new OrganizationPolicyError("invalid_resource_budget");
  }
}

export async function requireOrganizationMember(
  organizationId: string, userId: string, db: Pick<Prisma.TransactionClient, "organization" | "organizationMember"> = prisma,
) {
  const [organization, membership] = await Promise.all([
    db.organization.findUnique({ where: { id: organizationId } }),
    db.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId } } }),
  ]);
  if (!organization || organization.status !== "active" || !membership || membership.status !== "active") {
    throw new OrganizationPolicyError("organization_access_denied");
  }
  return { organization, membership };
}

// SQLite 是单写库：并发预留时后到的事务会先等锁，等满默认 5s busy timeout 后
// Prisma 以 P1008（"database failed to respond to a query"）返回。这是可重试的
// 瞬态冲突——事务没有提交，已被回滚；重试安全性由 version CAS 保证（updateMany
// 带 version 条件，抢占失败即 organization_policy_changed_retry，不会重复占用）。
// 不把 P1008 归为可重试，真实 caller 在并发下会收到硬失败而不是排队成功。
const RETRYABLE_PRISMA_CODES = ["P2002", "P2034", "P2028", "P1008"];

async function retryTransaction<T>(db: PrismaClient, fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    try { return await db.$transaction(fn, { maxWait: 5_000, timeout: 10_000 }); }
    catch (error) {
      const prismaRetry = error instanceof Prisma.PrismaClientKnownRequestError && RETRYABLE_PRISMA_CODES.includes(error.code);
      // 并发 version CAS 冲突（乐观锁被打败）也重试：重新读 policy（新 version）再检查限制，
      // 否则两个并发 reserve 会一个成功一个把「可重试的冲突」当永久失败抛给调用方。
      const policyRetry = error instanceof OrganizationPolicyError && error.code === "organization_policy_changed_retry";
      if ((!prismaRetry && !policyRetry) || attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 15 * 2 ** attempt));
    }
  }
}

/** Entitlements limit admission; the existing financial ledger still owns money. */
export async function reserveOrganizationUsage(input: {
  organizationId: string; userId: string; jobId: string; estimateFen: number; cpus: number; memMb: number; now?: Date;
}, db: PrismaClient = prisma) {
  assertResourceBudget(input);
  return retryTransaction(db, async (tx) => {
    await requireOrganizationMember(input.organizationId, input.userId, tx);
    const existing = await tx.organizationUsageReservation.findUnique({ where: { jobId: input.jobId } });
    if (existing) {
      if (existing.organizationId !== input.organizationId || existing.userId !== input.userId || existing.reservedFen !== input.estimateFen) {
        throw new OrganizationPolicyError("reservation_idempotency_conflict");
      }
      // 首次快照是资源幂等的唯一不可变依据。Job 行随时可被 UPDATE（主控已实测：
      // 改 Job 后按新值重试仍会复用旧预留），不能作为首次资源快照。
      if (existing.cpus === null || existing.memMb === null) {
        // 迁移前的历史行：快照 unknown。不能从当前 Job 伪造历史值，
        // 需人工核对；closeOrganizationUsage 不检查快照，终态仍可收敛。
        throw new OrganizationPolicyError("reservation_snapshot_unknown");
      }
      if (existing.cpus !== input.cpus || existing.memMb !== input.memMb) {
        throw new OrganizationPolicyError("reservation_idempotency_conflict");
      }
      // 快照列只关闭 CPU/内存幂等，不证明项目身份历史不可变——归属校验每次都做。
      const job = await tx.job.findUnique({ where: { id: input.jobId } });
      if (!job || job.userId !== input.userId) throw new OrganizationPolicyError("reservation_idempotency_conflict");
      const project = await tx.project.findUnique({ where: { id: job.projectId } });
      if (!project || project.userId !== input.userId) throw new OrganizationPolicyError("reservation_idempotency_conflict");
      return existing;
    }
    // 首次预留：两个生产 caller（runtime billing / hpc jobs）都在 reserve 前创建
    // 携带 cpus/memMb/userId 的 Job 行。Job 不存在、跨 owner/project 或 Job 资源与
    // 本次输入不一致都拒绝（fail-closed），快照取本次输入而非可变 Job 值。
    // 部署 readiness：只 db push 出列但漏装迁移触发器的库不得继续预留。
    await assertReservationSchemaReady(tx);
    const job = await tx.job.findUnique({ where: { id: input.jobId } });
    if (!job || job.userId !== input.userId || job.cpus !== input.cpus || job.memMb !== input.memMb) {
      throw new OrganizationPolicyError("reservation_job_mismatch");
    }
    const project = await tx.project.findUnique({ where: { id: job.projectId } });
    if (!project || project.userId !== input.userId) throw new OrganizationPolicyError("reservation_job_mismatch");
    const policy = await tx.organizationEntitlement.findUnique({ where: { organizationId: input.organizationId } });
    if (!policy) throw new OrganizationPolicyError("organization_entitlement_missing");
    if (input.cpus > policy.maxCpuCores || input.memMb > policy.maxMemoryMb) throw new OrganizationPolicyError("machine_limit_exceeded");
    const period = usagePeriod(input.now ?? new Date(), policy.timezone);
    // Serializes admissions across windows, so yesterday's running jobs still count.
    const claim = await tx.organizationEntitlement.updateMany({ where: { organizationId: policy.organizationId, version: policy.version }, data: { version: { increment: 1 } } });
    if (claim.count !== 1) throw new OrganizationPolicyError("organization_policy_changed_retry");
    const active = await tx.organizationUsageReservation.count({ where: { organizationId: input.organizationId, status: "reserved" } });
    if (active >= policy.maxConcurrent) throw new OrganizationPolicyError("organization_concurrency_limit");
    const window = await tx.organizationUsageWindow.upsert({
      where: { organizationId_windowKey: { organizationId: input.organizationId, windowKey: period.key } },
      create: { organizationId: input.organizationId, windowKey: period.key, timezone: period.timezone }, update: {},
    });
    if (policy.dailyLimitFen !== null && window.reservedFen + window.consumedFen + input.estimateFen > policy.dailyLimitFen) {
      throw new OrganizationPolicyError("organization_daily_limit");
    }
    await tx.organizationUsageWindow.update({ where: { id: window.id }, data: { reservedFen: { increment: input.estimateFen }, activeCount: { increment: 1 }, version: { increment: 1 } } });
    return tx.organizationUsageReservation.create({ data: {
      organizationId: input.organizationId, userId: input.userId, jobId: input.jobId,
      windowKey: period.key, timezone: period.timezone, reservedFen: input.estimateFen,
      cpus: input.cpus, memMb: input.memMb,
    } });
  });
}

/** Charge the admission window, even if the job ends after its civil midnight. */
export async function closeOrganizationUsage(jobId: string, actualFen: number, db: PrismaClient = prisma) {
  if (!Number.isSafeInteger(actualFen) || actualFen < 0) throw new OrganizationPolicyError("invalid_actual_usage");
  return retryTransaction(db, async (tx) => {
    const row = await tx.organizationUsageReservation.findUnique({ where: { jobId } });
    if (!row || row.status !== "reserved") return row;
    const consumedFen = Math.min(actualFen, row.reservedFen);
    const closed = await tx.organizationUsageReservation.updateMany({ where: { id: row.id, status: "reserved" }, data: { status: "closed", consumedFen, closedAt: new Date() } });
    if (closed.count !== 1) return tx.organizationUsageReservation.findUnique({ where: { jobId } });
    await tx.organizationUsageWindow.update({
      where: { organizationId_windowKey: { organizationId: row.organizationId, windowKey: row.windowKey } },
      data: { reservedFen: { decrement: row.reservedFen }, consumedFen: { increment: consumedFen }, activeCount: { decrement: 1 }, version: { increment: 1 } },
    });
    return tx.organizationUsageReservation.findUnique({ where: { jobId } });
  });
}
>>>>>>> origin/codex/biomni-review-wave207-210-20261022
