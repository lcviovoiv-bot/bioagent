// WB-03b：从真实 caller（fundApprovedRuntime/closeRuntimeBilling/reconcileRuntimeBilling）
// 进入临时 DB 验证完整账务链路，而不是手动串底层函数：
//   批准 → Job 绑定 → 一次组织 reserve → 原 TaskBill freeze → 终态 close → 原账本 settle → 一次 quota 释放。
// 失败/取消/重试/结果 unknown 的每一档都断言实际持久行（TaskBill/reservation/window/wallet/run），
// 不只断言返回值。
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { createNotificationMigrationFixture } from "./helpers/notification-migration-fixture";

const fixture = createNotificationMigrationFixture("a1-org-validation-");
const dbFile = fixture.path;
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";

let prisma: typeof import("../src/lib/db").prisma;
let billing: typeof import("../src/lib/agent/runtime/billing");
let reserveOrganizationUsage: typeof import("../src/lib/organizations/usage").reserveOrganizationUsage;
let freezeForJob: typeof import("../src/lib/billing/wallet").freezeForJob;
let InsufficientBalanceError: typeof import("../src/lib/billing/wallet").InsufficientBalanceError;

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });
  fixture.installCanonicalNotifications();
  // WB-03R2: deployment order is db push (columns) then the SQL migration (triggers).
  execFileSync("python", [resolve("scripts/apply-biomni-schema.py"), dbFile, "--apply"], { stdio: "pipe" });
  {
    // db push cannot express the CHECK constraints the guarded close/funding
    // readiness checks re-read from sqlite_master; install the reviewed DDL.
    const sqlite2 = await import("node:sqlite");
    const migrated = new sqlite2.DatabaseSync(dbFile);
    try {
      const { installCanonicalRuntimeSchema } = await import("./fixtures/runtime-schema-setup");
      installCanonicalRuntimeSchema(migrated);
    } finally {
      migrated.close();
    }
  }
  {
    const { setFundingFixtureResolverForTests } = await import("../src/lib/agent/runtime/runtime-funding-context");
    const { runtimeFixtureVerifier } = await import("./fixtures/runtime-schema-setup");
    setFundingFixtureResolverForTests(async identity => ({ epochId: "fixture-" + identity.userId, options: { testOnlyVerifier: runtimeFixtureVerifier } }));
  }
  ({ prisma } = await import("../src/lib/db"));
  billing = await import("../src/lib/agent/runtime/billing");
  ({ reserveOrganizationUsage } = await import("../src/lib/organizations/usage"));
  ({ freezeForJob, InsufficientBalanceError } = await import("../src/lib/billing/wallet"));
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  // Windows：Prisma 连接池可能延迟释放 SQLite 文件句柄，清理做有限重试。
  const fs = await import("node:fs/promises");
  for (const target of [dbFile, `${dbFile}-journal`]) {
    for (let attempt = 0; ; attempt++) {
      try { await fs.rm(target, { force: true }); break; }
      catch (error) {
        if (attempt >= 5 || (error as NodeJS.ErrnoException).code !== "EBUSY") break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  }
});

let seq = 0;
type Plan = { id: string; pipelineId: string; projectId: string; cpus: number; memMb: number; timeSec: number; sampleCount: number; paramsJson: string };

const req = () => new Request("http://localhost/wb03b");

async function seed(availableFen = 100_000, org: { maxConcurrent?: number; timezone?: string } = {}) {
  seq += 1;
  const s = String(seq);
  const userId = `wb03b-user-${s}`;
  const organizationId = `wb03b-org-${s}`;
  const db = new PrismaClient();
  await db.user.create({ data: { id: userId, nickname: userId, orgName: "wb03b", phone: `136${String(process.pid).slice(-8)}${s}`, wallet: { create: { availableFen, frozenFen: 0 } } } });
  await db.organization.create({ data: { id: organizationId, name: organizationId, slug: organizationId, ownerUserId: userId } });
  await db.organizationMember.create({ data: { organizationId, userId, role: "owner" } });
  await db.organizationEntitlement.create({ data: { organizationId, timezone: org.timezone ?? "Asia/Shanghai", dailyLimitFen: null, maxConcurrent: org.maxConcurrent ?? 5 } });
  const project = await db.project.create({ data: { userId, name: `wb03b-project-${s}` } });
  // Synthetic epoch for this user/project, owned test DB only.
  { const { insertRuntimeFundingEpoch } = await import("./fixtures/runtime-schema-setup"); await insertRuntimeFundingEpoch(db, { userId, projectId: project.id }); }
  const planRow = await db.analysisPlan.create({ data: { userId, projectId: project.id, conversationId: null, pipelineId: "biogenius-v1", status: "locked", paramsJson: JSON.stringify({ organizationId }), cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, estimateFen: 0 } });
  const plan: Plan = { id: planRow.id, pipelineId: "biogenius-v1", projectId: project.id, cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, paramsJson: JSON.stringify({ organizationId }) };
  return { db, userId, organizationId, projectId: project.id, plan };
}

async function approve(db: PrismaClient, f: { userId: string; plan: Plan }, key: string) {
  // Same rows the create route writes: the run starts as waiting_for_approval,
  // the funding origin is bound while it is still waiting, and a plan revision
  // exists for the close revision digest.
  const created = await db.agentRun.create({
    data: {
      userId: f.userId, projectId: f.plan.projectId, planId: f.plan.id, status: "waiting_for_approval",
      engineVersion: "biogenius-biomni-runtime-v1", idempotencyKey: key,
      inputHash: "b".repeat(64), budgetJson: JSON.stringify({ maxCostFen: billing.runtimeCostCeiling(f.plan) }),
    },
  });
  const { insertRuntimeFundingOrigin, insertRuntimePlanRevision } = await import("./fixtures/runtime-schema-setup");
  await insertRuntimeFundingOrigin(db, { runId: created.id, userId: f.userId, projectId: f.plan.projectId, epochId: "fixture-" + f.userId });
  await insertRuntimePlanRevision(db, created.id);
  return db.agentRun.update({ where: { id: created.id }, data: { status: "approving" } });
}

describe("organization runtime billing real chain (WB-03b)", () => {
  it("reserves no A1 model fee against the organization", async () => {
    const f = await seed();
    try {
      const original = billing.runtimeCostCeiling(f.plan);
      f.plan.paramsJson = JSON.stringify({ organizationId: f.organizationId, execution: "a1" });
      await f.db.analysisPlan.update({ where: { id: f.plan.id }, data: { paramsJson: f.plan.paramsJson } });
      const estimate = billing.runtimeCostCeiling(f.plan);
      assert.equal(original - estimate, 15);
      const run = await approve(f.db, f, `a1-org-${seq}`);
      const jobId = await billing.fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });
      const reservation = await f.db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } });
      const bill = await f.db.taskBill.findUniqueOrThrow({ where: { jobId } });
      assert.equal(reservation.reservedFen, estimate);
      assert.equal(bill.frozenFen, estimate);
      assert.equal(bill.tokenFen, 0);
    } finally { await f.db.$disconnect(); }
  });
  it("drives approve → job → one reservation → taskbill freeze → completed close → ledger settle → one quota release", async () => {
    const f = await seed();
    try {
      const run = await approve(f.db, f, `chain-done-${seq}`);
      const jobId = await billing.fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });

      // 断言实际持久行：Job 绑定、恰好一次组织预留、TaskBill 冻结对齐
      const job = await f.db.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true } });
      assert.equal(job.adapter, "agent-runtime");
      assert.equal(job.cpus, f.plan.cpus);
      assert.equal(job.memMb, f.plan.memMb);
      assert.ok(job.bill && job.bill.status === "running");
      const reservations = await f.db.organizationUsageReservation.findMany({ where: { jobId } });
      assert.equal(reservations.length, 1);
      assert.equal(reservations[0].reservedFen, job.bill!.frozenFen);
      assert.equal(reservations[0].status, "reserved");
      const wallet = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(wallet.frozenFen, job.bill!.frozenFen);
      const windowBefore = await f.db.organizationUsageWindow.findUniqueOrThrow({
        where: { organizationId_windowKey: { organizationId: f.organizationId, windowKey: reservations[0].windowKey } },
      });
      assert.equal(windowBefore.activeCount, 1);

      // 正常重试（同 job/org/user/金额/资源）不重复占用
      const again = await reserveOrganizationUsage({ organizationId: f.organizationId, userId: f.userId, jobId, estimateFen: reservations[0].reservedFen, cpus: f.plan.cpus, memMb: f.plan.memMb }, f.db);
      assert.equal(again.id, reservations[0].id);
      assert.equal(await f.db.organizationUsageReservation.count({ where: { jobId } }), 1);
      assert.equal((await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } })).frozenFen, job.bill!.frozenFen);

      // 主控复现的缺口：金额不变但 CPU/内存放大 → 拒绝且旧预留原样
      await assert.rejects(
        reserveOrganizationUsage({ organizationId: f.organizationId, userId: f.userId, jobId, estimateFen: reservations[0].reservedFen, cpus: 999, memMb: 999_999 }, f.db),
        /reservation_idempotency_conflict/,
      );

      // 终态 close → 原账本 settle → 一次 quota 释放
      const startedAt = new Date(Date.now() - 3_600_000);
      await f.db.agentRun.update({ where: { id: run.id }, data: { status: "completed", startedAt, endedAt: new Date() } });
        { const { installSyntheticCloseEvidence } = await import("./fixtures/runtime-schema-setup"); await installSyntheticCloseEvidence(f.db, run.id, "completed"); }
await billing.closeRuntimeBilling(run.id, "completed");
      await billing.closeRuntimeBilling(run.id, "completed"); // 重复 close 幂等

      const billAfter = await f.db.taskBill.findUniqueOrThrow({ where: { id: job.bill!.id } });
      assert.equal(billAfter.status, "settled");
      const reservationAfter = await f.db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } });
      assert.equal(reservationAfter.status, "closed");
      assert.equal(reservationAfter.consumedFen, billAfter.actualFen);
      const windowAfter = await f.db.organizationUsageWindow.findUniqueOrThrow({
        where: { organizationId_windowKey: { organizationId: f.organizationId, windowKey: reservationAfter.windowKey } },
      });
      assert.equal(windowAfter.reservedFen, 0);
      assert.equal(windowAfter.consumedFen, billAfter.actualFen);
      assert.equal(windowAfter.activeCount, 0);
      const walletAfter = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(walletAfter.frozenFen, 0);
      const runAfter = await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
      assert.ok(runAfter.billingSettledAt);
      assert.equal(await f.db.taskBill.count({ where: { jobId } }), 1, "终态 close 不得生成第二账单");
      await f.db.$disconnect();
    } finally { await f.db.$disconnect().catch(() => undefined); }
  });

  it("failed and cancelled runs release the full freeze and the unused reservation exactly once", async () => {
    for (const status of ["failed", "cancelled"] as const) {
      const f = await seed();
      try {
        const run = await approve(f.db, f, `chain-${status}-${seq}`);
        const jobId = await billing.fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });
        const job = await f.db.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true } });
        assert.ok(job.bill);
        await f.db.agentRun.update({ where: { id: run.id }, data: { status } });
          { const { installSyntheticCloseEvidence } = await import("./fixtures/runtime-schema-setup"); await installSyntheticCloseEvidence(f.db, run.id, status); }
await billing.closeRuntimeBilling(run.id, status);
        await billing.closeRuntimeBilling(run.id, status); // 幂等

        const wallet = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
        assert.equal(wallet.frozenFen, 0);
        assert.equal(wallet.availableFen, 100_000);
        const reservation = await f.db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } });
        assert.equal(reservation.status, "closed");
        assert.equal(reservation.consumedFen, 0);
        const window = await f.db.organizationUsageWindow.findUniqueOrThrow({
          where: { organizationId_windowKey: { organizationId: f.organizationId, windowKey: reservation.windowKey } },
        });
        assert.equal(window.reservedFen, 0);
        assert.equal(window.activeCount, 0);
        assert.equal(await f.db.taskBill.count({ where: { jobId } }), 1);
        assert.equal((await f.db.taskBill.findUniqueOrThrow({ where: { id: job.bill!.id } })).status, "settled");
      } finally { await f.db.$disconnect().catch(() => undefined); }
    }
  });

  it("releases the org reservation after a local freeze rejection and keeps the wallet untouched", async () => {
    const f = await seed(0); // 空钱包：本地冻结必然拒绝
    try {
      const run = await approve(f.db, f, `chain-poor-${seq}`);
      await assert.rejects(
        () => billing.fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() }),
        InsufficientBalanceError,
      );
      // 预留发生在冻结之前，必须能被终态 close 收敛回来
      const jobId = `ar_${run.id}`;
      assert.ok(await f.db.job.findUnique({ where: { id: jobId } }));
      assert.equal(await f.db.taskBill.count({ where: { jobId } }), 0);
      await f.db.agentRun.update({ where: { id: run.id }, data: { status: "failed" } });
      await billing.closeRuntimeBilling(run.id, "failed");
      const reservation = await f.db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } });
      assert.equal(reservation.status, "closed");
      assert.equal(reservation.consumedFen, 0);
      const window = await f.db.organizationUsageWindow.findUniqueOrThrow({
        where: { organizationId_windowKey: { organizationId: f.organizationId, windowKey: reservation.windowKey } },
      });
      assert.equal(window.reservedFen, 0);
      assert.equal(window.activeCount, 0);
      const wallet = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(wallet.availableFen, 0);
      assert.equal(wallet.frozenFen, 0);
    } finally { await f.db.$disconnect().catch(() => undefined); }
  });

  it("keeps funding-unknown runs isolated when the freeze outcome is lost in transit (real reserve→freeze order)", async () => {
    const f = await seed();
    const originalFetch = globalThis.fetch;
    try {
      // control 模式下 freeze 走 Go 权威账本。stub transport 只证明协议分支：
      // 模拟「请求已发出、响应丢失」，真实 Go 资金服务仍未验证。
      process.env.BIOGENIUS_CONTROL_PROXY = "1";
      globalThis.fetch = (async () => { throw new Error("upstream response lost"); }) as typeof fetch;
      const run = await approve(f.db, f, `chain-unknown-${seq}`);
      // 真实入口 fundApprovedRuntime：内部先 job.create → reserveOrganizationUsage →
      // 再 freezeForPlanConfirm。reserve 必然先于 freeze，不得用先删账单再预留的
      // 人工状态代替冻结结果未知。
      await assert.rejects(
        billing.fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() }),
        /runtime_control_funding_adapter_required/,
      );
      // 真实调用方（approve route）在 catch 中把 run 标为 funding_unknown。
      await f.db.agentRun.update({ where: { id: run.id }, data: { status: "funding_unknown", errorCode: "funding_outcome_unknown" } });
      const jobId = `ar_${run.id}`;
      const reservationBefore = await f.db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } });
      assert.equal(reservationBefore.status, "reserved");
      const walletBefore = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });

      await billing.reconcileRuntimeBilling();

      const isolated = await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
      assert.equal(isolated.status, "funding_unknown", "无本地镜像不能证明远程冻结失败，必须保持隔离");
      assert.equal(isolated.billingSettledAt, null);
      const wallet = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(wallet.availableFen, walletBefore.availableFen, "unknown 资金态不得自动退款");
      assert.equal(wallet.frozenFen, walletBefore.frozenFen);
      const reservation = await f.db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } });
      assert.equal(reservation.status, "reserved", "unknown 资金态不得自动清零预留");
      const jobBills = await f.db.taskBill.findMany({ where: { jobId }, select: { id: true } });
      assert.equal(jobBills.length, 0, "unknown 资金态不得生成第二账单");
      assert.equal(await f.db.walletLedger.count({ where: { billId: { in: jobBills.map((b) => b.id) } } }), 0, "unknown 资金态不得产生结算/退款分录");
      // 终态 close 面对缺失的 control 镜像必须拒绝，不得伪称 settled。
      await f.db.agentRun.update({ where: { id: run.id }, data: { status: "cancelled" } });
      await assert.rejects(billing.closeRuntimeBilling(run.id, "cancelled"), /runtime_control_funding_outcome_unknown/);
      assert.equal((await f.db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } })).status, "reserved");
      assert.equal((await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } })).billingSettledAt, null);
    } finally {
      delete process.env.BIOGENIUS_CONTROL_PROXY;
      globalThis.fetch = originalFetch;
      await f.db.$disconnect().catch(() => undefined);
    }
  });

  it("does not release anything while the execution state is not terminal", async () => {
    const f = await seed();
    try {
      const run = await approve(f.db, f, `chain-running-${seq}`);
      const jobId = await billing.fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });
      // run 仍是 approving（执行态未知）：按 cancelled 关闭必须是无操作
        { const { installSyntheticCloseEvidence } = await import("./fixtures/runtime-schema-setup"); await installSyntheticCloseEvidence(f.db, run.id, "cancelled"); }
await billing.closeRuntimeBilling(run.id, "cancelled");
      const job = await f.db.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true } });
      assert.ok(job.bill && job.bill.status === "running");
      const reservation = await f.db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } });
      assert.equal(reservation.status, "reserved");
      const wallet = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.ok(wallet.frozenFen > 0);
      assert.equal((await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } })).billingSettledAt, null);
    } finally { await f.db.$disconnect().catch(() => undefined); }
  });

  it("survives a settle fault: nothing is marked settled mid-failure and one retry finishes the close once", async () => {
    const f = await seed();
    try {
      const run = await approve(f.db, f, `chain-fault-${seq}`);
      const jobId = await billing.fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });
      const job = await f.db.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true } });
      await f.db.agentRun.update({ where: { id: run.id }, data: { status: "failed" } });
      // 故障注入：结算事务依赖的 wallet 行丢失 → close 失败
      await f.db.userWallet.delete({ where: { userId: f.userId } });
      await assert.rejects(() => billing.closeRuntimeBilling(run.id, "failed"));
      assert.equal((await f.db.taskBill.findUniqueOrThrow({ where: { id: job.bill!.id } })).status, "running");
      assert.equal((await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } })).billingSettledAt, null);
      const reservationDuring = await f.db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } });
      assert.equal(reservationDuring.status, "reserved", "结算故障期间预留不得被释放");

      // 恢复后重试：恰好一次结算与一次释放（重建的钱包按冻结前基线补回可用余额）
      await f.db.userWallet.create({ data: { userId: f.userId, availableFen: 100_000 - job.bill!.frozenFen, frozenFen: job.bill!.frozenFen } });
        { const { installSyntheticCloseEvidence } = await import("./fixtures/runtime-schema-setup"); await installSyntheticCloseEvidence(f.db, run.id, "failed"); }
await billing.closeRuntimeBilling(run.id, "failed");
      const bill = await f.db.taskBill.findUniqueOrThrow({ where: { id: job.bill!.id } });
      assert.equal(bill.status, "settled");
      assert.equal(bill.actualFen, 0);
      const reservation = await f.db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } });
      assert.equal(reservation.status, "closed");
      assert.equal(reservation.consumedFen, 0);
      const wallet = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(wallet.frozenFen, 0);
      assert.equal(wallet.availableFen, 100_000);
      assert.equal(await f.db.walletLedger.count({ where: { billId: job.bill!.id, kind: "settle" } }), 1, "重试只产生一次结算分录");
    } finally { await f.db.$disconnect().catch(() => undefined); }
  });

  it("isolates two organizations through the real caller and refuses a second concurrent reservation", async () => {
    const a = await seed(200_000, { maxConcurrent: 1 });
    const b = await seed(200_000, { maxConcurrent: 5 });
    try {
      const runA1 = await approve(a.db, a, `chain-iso-a1-${seq}`);
      const jobA1 = await billing.fundApprovedRuntime({ runId: runA1.id, userId: a.userId, plan: a.plan, request: req() });
      // 同组织第二个并发预留被拒：Job 已建但既无预留也无账单
      const runA2 = await approve(a.db, a, `chain-iso-a2-${seq}`);
      await assert.rejects(() => billing.fundApprovedRuntime({ runId: runA2.id, userId: a.userId, plan: a.plan, request: req() }), /organization_concurrency_limit/);
      assert.ok(await a.db.job.findUnique({ where: { id: `ar_${runA2.id}` } }));
      assert.equal(await a.db.organizationUsageReservation.count({ where: { organizationId: a.organizationId } }), 1);
      assert.equal(await a.db.taskBill.count({ where: { jobId: `ar_${runA2.id}` } }), 0);

      // B 组织完全不受 A 的占用影响
      const runB1 = await approve(b.db, b, `chain-iso-b1-${seq}`);
      const jobB1 = await billing.fundApprovedRuntime({ runId: runB1.id, userId: b.userId, plan: b.plan, request: req() });
      assert.equal(await b.db.organizationUsageReservation.count({ where: { organizationId: b.organizationId } }), 1);
      assert.equal((await b.db.organizationUsageReservation.findFirstOrThrow({ where: { jobId: jobB1 } })).organizationId, b.organizationId);
      assert.notEqual(jobA1, jobB1);
    } finally { await a.db.$disconnect().catch(() => undefined); await b.db.$disconnect().catch(() => undefined); }
  });
});
