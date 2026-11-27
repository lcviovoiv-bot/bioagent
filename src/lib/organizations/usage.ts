import {readFundingDecision,readFundingOrigin} from "@/lib/agent/runtime/runtime-funding-origin";
import {resolveFundingContext} from "@/lib/agent/runtime/runtime-funding-context";
import {a1GateMode} from "@/lib/agent/a1/gate-mode";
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
  // Usage-funded (Biomni gate) runs never freeze money and never own a funding
  // epoch/origin/decision, so there is no funding state here that could have
  // been "closed". Reading the epoch anyway refused admission for a run that is
  // funded exactly as the gate mode intends.
  const job=await tx.job.findUnique({where:{id:jobId},include:{bill:true}});
  if(a1GateMode()==="biomni"&&(job?.bill?.billingAuthority==="usage"||job?.workflowMetaJson?.includes('"billingAuthority":"usage"'))){
    if(job?.bill&&(job.bill.billingAuthority!=="usage"||job.bill.frozenFen!==0)) throw new OrganizationPolicyError("runtime_reservation_binding_invalid");
    return;
  }
  const context=await resolveFundingContext({runId:run.id,userId:run.userId,projectId:run.projectId}, closeGrantSql(tx).query);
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

/**
 * Charge the admission window, even if the job ends after its civil midnight.
 *
 * `allowUnfundedRuntimeClose` covers the two paths that can never have a frozen
 * close intent: the Biomni gate (a zero-frozen usage bill) and a runtime freeze
 * that was refused before any ledger write (no bill plus the
 * `controlFreezeRejected` marker). It is self-verifying: anything else still
 * refuses, so a caller cannot use it to waive the frozen-path proof.
 */
export async function closeOrganizationUsage(
  jobId: string, actualFen: number, db: PrismaClient = prisma,
  options: { allowUnfundedRuntimeClose?: boolean } = {},
) {
  return retryTransaction(db, (tx) => closeOrganizationUsageInTx(tx, jobId, actualFen, options));
}

export async function closeOrganizationUsageInTx(
  tx: Prisma.TransactionClient, jobId: string, actualFen: number,
  options: { allowUnfundedRuntimeClose?: boolean } = {},
) {
  if (!Number.isSafeInteger(actualFen) || actualFen < 0) throw new OrganizationPolicyError("invalid_actual_usage");
  const row = await tx.organizationUsageReservation.findUnique({ where: { jobId } });
  if (!row || row.status !== "reserved") return row;
  if (!options.allowUnfundedRuntimeClose) {
    const { closeGrantSql, prepareJobRuntimeClose } = await import("@/lib/agent/runtime/runtime-billing-close-guard");
    const intent=await prepareJobRuntimeClose(closeGrantSql(tx),jobId);
    if (intent && (intent.state!=="completed" || intent.actualFen!==actualFen)) throw new OrganizationPolicyError("runtime_close_funds_unconfirmed");
  } else {
    const bill = await tx.taskBill.findUnique({ where: { jobId } });
    const usageMirror = bill?.billingAuthority === "usage" && bill.frozenFen === 0;
    let freezeRejected = false;
    if (!bill) {
      const job = await tx.job.findUnique({ where: { id: jobId }, select: { workflowMetaJson: true } });
      try { freezeRejected = JSON.parse(job?.workflowMetaJson || "{}").controlFreezeRejected === true; } catch { freezeRejected = false; }
    }
    if (!usageMirror && !freezeRejected) throw new OrganizationPolicyError("runtime_close_funds_unconfirmed");
  }
  const consumedFen = Math.min(actualFen, row.reservedFen);
  const closed = await tx.organizationUsageReservation.updateMany({ where: { id: row.id, status: "reserved" }, data: { status: "closed", consumedFen, closedAt: new Date() } });
  if (closed.count !== 1) return tx.organizationUsageReservation.findUnique({ where: { jobId } });
  await tx.organizationUsageWindow.update({
    where: { organizationId_windowKey: { organizationId: row.organizationId, windowKey: row.windowKey } },
    data: { reservedFen: { decrement: row.reservedFen }, consumedFen: { increment: consumedFen }, activeCount: { decrement: 1 }, version: { increment: 1 } },
  });
  return tx.organizationUsageReservation.findUnique({ where: { jobId } });
}

/**
 * 只读余量，供**准入**判断使用。swarm 成员走这条。
 *
 * 为什么不直接用 `reserveOrganizationUsage`：那个函数是给「一次 run 一个 Job」的
 * 计算任务设计的，它要求 Job 能反查到 AgentRun（`assertRuntimeQuotaNotClosed`），
 * 并且会占掉一个 `maxConcurrent` 槽位。swarm 成员是「一次模型调用」，没有 AgentRun，
 * 一成员一 reservation 会让默认 `maxConcurrent=2` 的组织连 3 个成员都开不了。
 *
 * 代价必须写在明面上：这里**不占位**，所以同一瞬间多个成员可以同时看到余额并一起
 * 花掉，理论上能略微超额。它回答的是「今天还剩多少」，不是「已经替你扣住了多少」。
 * 真正的硬闸仍是 `swarmCaps.maxAgents/concurrency` 和每成员 `budgetFen`。
 */
export async function readOrganizationAllowance(
  input: { organizationId: string; now?: Date },
  db: Pick<PrismaClient, "organizationEntitlement" | "organizationUsageWindow"> = prisma,
): Promise<
  | { configured: false }
  | { configured: true; dailyLimitFen: number | null; usedFen: number; remainingFen: number | null }
> {
  const policy = await db.organizationEntitlement.findUnique({ where: { organizationId: input.organizationId } });
  if (!policy) return { configured: false };
  const period = usagePeriod(input.now ?? new Date(), policy.timezone);
  const window = await db.organizationUsageWindow.findUnique({
    where: { organizationId_windowKey: { organizationId: input.organizationId, windowKey: period.key } },
  });
  const usedFen = (window?.reservedFen ?? 0) + (window?.consumedFen ?? 0);
  if (policy.dailyLimitFen === null) return { configured: true, dailyLimitFen: null, usedFen, remainingFen: null };
  return {
    configured: true,
    dailyLimitFen: policy.dailyLimitFen,
    usedFen,
    remainingFen: Math.max(0, policy.dailyLimitFen - usedFen),
  };
}

/**
 * 把**已经花掉**的钱记进当天窗口。swarm 成员的结算走这条。
 *
 * 与 `closeOrganizationUsage` 的区别：那个函数靠 reservation 把 `reservedFen`
 * 转成 `consumedFen`，没有 reservation 就直接返回（空操作）。swarm 成员没有预留，
 * 所以只能直接累加 `consumedFen`。
 *
 * 超额不抛错、不拒绝：钱已经花出去了（模型已经答完），拒记只会让账本少记真实成本，
 * 把「准入没挡住」这件事藏起来。这里返回 `overLimit` 让调用方记事件，下一次准入
 * 由 `readOrganizationAllowance` 挡住。这与 `settle-usage.ts` 里
 * 「超 cap 也照记、只补一条事件」的口径一致。
 */
export async function recordOrganizationConsumedFenInTx(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; fen: number; now?: Date },
): Promise<{ overLimit: boolean; remainingFen: number | null }> {
  if (!Number.isSafeInteger(input.fen) || input.fen < 0) throw new OrganizationPolicyError("invalid_actual_usage");
  if (input.fen === 0) return { overLimit: false, remainingFen: null };
  const policy = await tx.organizationEntitlement.findUnique({ where: { organizationId: input.organizationId } });
  if (!policy) throw new OrganizationPolicyError("organization_entitlement_missing");
  const period = usagePeriod(input.now ?? new Date(), policy.timezone);
  const key = { organizationId: input.organizationId, windowKey: period.key };
  // Already under SQLite's writer lock (caller's transaction): find-or-create, never
  // INSERT-on-conflict, because the protected window rejects replacement.
  const window = await tx.organizationUsageWindow.findUnique({ where: { organizationId_windowKey: key } })
    ?? await tx.organizationUsageWindow.create({ data: { ...key, timezone: period.timezone } });
  const usedFen = window.reservedFen + window.consumedFen + input.fen;
  await tx.organizationUsageWindow.update({
    where: { id: window.id },
    data: { consumedFen: { increment: input.fen }, version: { increment: 1 } },
  });
  return {
    overLimit: policy.dailyLimitFen !== null && usedFen > policy.dailyLimitFen,
    remainingFen: policy.dailyLimitFen === null ? null : Math.max(0, policy.dailyLimitFen - usedFen),
  };
}
