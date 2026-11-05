import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
<<<<<<< HEAD
let appPrisma: import("@prisma/client").PrismaClient;
let assertRuntimeFunded: typeof import("../src/lib/agent/runtime/billing").assertRuntimeFunded;
let closeRuntimeBilling: typeof import("../src/lib/agent/runtime/billing").closeRuntimeBilling;
let fundApprovedRuntime: typeof import("../src/lib/agent/runtime/billing").fundApprovedRuntime;
let runtimeCostCeiling: typeof import("../src/lib/agent/runtime/billing").runtimeCostCeiling;
let reconcileRuntimeBilling: typeof import("../src/lib/agent/runtime/billing").reconcileRuntimeBilling;
=======
>>>>>>> origin/codex/biomni-review-wave207-210-20261022

// 数据库隔离：先绑定本套件自己的临时 SQLite，再动态导入 Prisma 单例。
// 静态导入会在测试进程加载时即创建 app singleton，绑定继承来的 DATABASE_URL
// （例如共享 CI 的哨兵数据库），这正是主控复现的 15 项旧回归在预设 URL 下失败的根因。
const dbFile = join(mkdtempSync(join(tmpdir(), "biomni-billing-")), "billing.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;

type BillingModule = typeof import("../src/lib/agent/runtime/billing");
let billing: BillingModule;
let appPrisma: typeof import("../src/lib/db").prisma;

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });
<<<<<<< HEAD
  appPrisma = (await import("../src/lib/db")).prisma;
  ({ assertRuntimeFunded, closeRuntimeBilling, fundApprovedRuntime, runtimeCostCeiling, reconcileRuntimeBilling } = await import("../src/lib/agent/runtime/billing"));
=======
  // WB-03R2: deployment order is db push (columns) then the SQL migration (triggers).
  execFileSync("python", [resolve("scripts/apply-biomni-schema.py"), dbFile, "--apply"], { stdio: "pipe" });
  ({ prisma: appPrisma } = await import("../src/lib/db"));
  billing = await import("../src/lib/agent/runtime/billing");
>>>>>>> origin/codex/biomni-review-wave207-210-20261022
});

after(async () => {
  await appPrisma?.$disconnect().catch(() => undefined);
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

let testSeq = 0;
type Plan = { id: string; pipelineId: string; projectId: string; cpus: number; memMb: number; timeSec: number; sampleCount: number; paramsJson: string };

async function seed(availableFen = 50000) {
  testSeq += 1;
  const db = new PrismaClient();
  const userId = `billing-user-${process.pid}-${testSeq}`;
  await db.user.create({
    data: { id: userId, nickname: "billing", orgName: "test", phone: `138${String(process.pid).padStart(8, "0").slice(-8)}${testSeq}`, wallet: { create: { availableFen, frozenFen: 0 } } },
  });
  const project = await db.project.create({ data: { userId, name: "billing test" } });
  const plan = await db.analysisPlan.create({
    data: { userId, projectId: project.id, conversationId: null, pipelineId: "biogenius-v1", status: "locked", paramsJson: "{}", cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, estimateFen: 0 },
  });
  return {
    db, userId, projectId: project.id,
    plan: { id: plan.id, pipelineId: "biogenius-v1", projectId: project.id, cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, paramsJson: "{}" } as Plan,
  };
}

const req = () => new Request("http://localhost/test");

async function approve(db: PrismaClient, f: { userId: string; projectId: string; plan: Plan }, key: string, maxCostFen: number) {
  return db.agentRun.create({
    data: {
      userId: f.userId, projectId: f.projectId, status: "approving",
      engineVersion: "biogenius-biomni-runtime-v1", idempotencyKey: key,
      inputHash: "a".repeat(64), budgetJson: JSON.stringify({ maxCostFen }),
    },
  });
}

describe("agent-runtime billing bridge", () => {
  it("recovers a funded approval interrupted before queueing without executing it", async () => {
    const f = await seed();
    try {
      const run = await approve(f.db, f, `bill-interrupted-${testSeq}`, billing.runtimeCostCeiling(f.plan));
      await billing.fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });
      await f.db.agentRun.update({ where: { id: run.id }, data: { status: "funding_unknown" } });
      await billing.reconcileRuntimeBilling();
      const recovered = await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
      assert.equal(recovered.status, "failed");
      assert.equal(recovered.startedAt, null);
      assert.ok(recovered.billingSettledAt);
      const wallet = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(wallet.frozenFen, 0);
      assert.equal(wallet.availableFen, 50000);
      await billing.reconcileRuntimeBilling();
      assert.equal((await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } })).availableFen, 50000);
    } finally { await f.db.$disconnect(); }
  });

  it("keeps a control freeze without a local bill isolated and unexecuted", async () => {
    const f = await seed();
    try {
      const run = await approve(f.db, f, `bill-ambiguous-${testSeq}`, billing.runtimeCostCeiling(f.plan));
      const job = await f.db.job.create({ data: { id: `ar_${run.id}`, userId: f.userId, projectId: f.projectId, planId: f.plan.id, pipelineId: f.plan.pipelineId, cpus: f.plan.cpus, memMb: f.plan.memMb, timeSec: f.plan.timeSec, adapter: "agent-runtime", status: "queued", workflowMetaJson: JSON.stringify({ agentRuntimeRunId: run.id, billingAuthority: "control" }) } });
      await f.db.agentRun.update({ where: { id: run.id }, data: { status: "funding_unknown", billingJobId: job.id } });
      await billing.reconcileRuntimeBilling();
      const isolated = await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
      assert.equal(isolated.status, "funding_unknown");
      assert.equal(isolated.billingSettledAt, null);
      assert.equal(isolated.startedAt, null);
    } finally { await f.db.$disconnect(); }
  });
  it("computes a deterministic positive cost ceiling", () => {
    const plan = { pipelineId: "biogenius-v1", sampleCount: 1, timeSec: 30, cpus: 2 };
    assert.equal(billing.runtimeCostCeiling(plan), billing.runtimeCostCeiling(plan));
    assert.ok(billing.runtimeCostCeiling(plan) > 0);
  });

  it("excludes model-token estimates for A1 from user funding", async () => {
    const f = await seed();
    try {
      f.plan.paramsJson = JSON.stringify({ execution: "a1" });
      await f.db.analysisPlan.update({ where: { id: f.plan.id }, data: { paramsJson: f.plan.paramsJson } });
      const estimate = runtimeCostCeiling(f.plan);
      assert.equal(runtimeCostCeiling({ ...f.plan, paramsJson: "{}" }) - estimate, 15);
      const run = await approve(f.db, f, `bill-a1-${testSeq}`, estimate);
      const jobId = await fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });
      assert.equal(await fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() }), jobId);
      const job = await f.db.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true } });
      assert.equal(job.bill!.frozenFen, estimate);
      assert.equal(job.bill!.tokenFen, 0);
      const wallet = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(wallet.frozenFen, estimate);
      assert.equal(wallet.availableFen, 50000 - estimate);
    } finally { await f.db.$disconnect(); }
  });

  for (const status of ["completed", "failed", "cancelled"] as const) {
    it(`keeps A1 model charges zero after ${status} and repeated settlement`, async () => {
      const f = await seed();
      try {
        f.plan.paramsJson = JSON.stringify({ execution: "a1" });
        await f.db.analysisPlan.update({ where: { id: f.plan.id }, data: { paramsJson: f.plan.paramsJson } });
        const run = await approve(f.db, f, `bill-a1-${status}-${testSeq}`, runtimeCostCeiling(f.plan));
        const jobId = await fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });
        const start = new Date(Date.now() - 1000), end = new Date();
        await f.db.agentRun.update({ where: { id: run.id }, data: { status, startedAt: start, endedAt: end } });
        await closeRuntimeBilling(run.id, status);
        const first = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
        await closeRuntimeBilling(run.id, status);
        const second = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
        const bill = await f.db.taskBill.findUniqueOrThrow({ where: { jobId } });
        assert.equal(bill.tokenFen, 0);
        assert.equal(first.availableFen, second.availableFen);
        assert.equal(second.frozenFen, 0);
        if (status !== "completed") assert.equal(second.availableFen, 50000);
      } finally { await f.db.$disconnect(); }
    });
  }

  it("funds an approved run: real job, frozen credits, billingJobId bound", async () => {
    const f = await seed();
    const run = await approve(f.db, f, `bill-fund-${testSeq}`, billing.runtimeCostCeiling(f.plan));
    const jobId = await billing.fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });

    const job = await f.db.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true } });
    assert.equal(job.adapter, "agent-runtime");
    assert.ok(job.bill);
    assert.equal(job.bill!.status, "running");

    const bound = await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.equal(bound.billingJobId, jobId);

    const wallet = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
    assert.ok(wallet.frozenFen > 0);
    assert.equal(wallet.frozenFen, job.bill!.frozenFen);
    await f.db.$disconnect();
  });

  it("assertRuntimeFunded rejects unfunded and accepts funded", async () => {
    const f = await seed();
    const run = await approve(f.db, f, `bill-assert-${testSeq}`, billing.runtimeCostCeiling(f.plan));
    await assert.rejects(() => billing.assertRuntimeFunded(run.id), /runtime_financial_binding_required/);
    await billing.fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });
    const job = await billing.assertRuntimeFunded(run.id);
    assert.equal(job.adapter, "agent-runtime");
    await f.db.$disconnect();
  });

  it("refunds a failed run in full and marks it settled once", async () => {
    const f = await seed();
    const run = await approve(f.db, f, `bill-fail-${testSeq}`, billing.runtimeCostCeiling(f.plan));
    await billing.fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });
    assert.ok((await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } })).frozenFen > 0);

    await f.db.agentRun.update({ where: { id: run.id }, data: { status: "failed" } });
    await billing.closeRuntimeBilling(run.id, "failed");

    const wallet = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
    assert.equal(wallet.frozenFen, 0);
    assert.equal(wallet.availableFen, 50000); // fully refunded
    const runAfter = await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.ok(runAfter.billingSettledAt);
    await f.db.$disconnect();
  });

  it("charges on completion and is idempotent across repeated closes", async () => {
    const f = await seed();
    const run = await approve(f.db, f, `bill-done-${testSeq}`, billing.runtimeCostCeiling(f.plan));
    await billing.fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });

    await f.db.agentRun.update({ where: { id: run.id }, data: { status: "completed", startedAt: new Date(Date.now() - 2 * 3600_000), endedAt: new Date() } });
    const walletBefore = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
    assert.ok(walletBefore.frozenFen > 0);

    await billing.closeRuntimeBilling(run.id, "completed");
    await billing.closeRuntimeBilling(run.id, "completed"); // second close must be a no-op

    const walletAfter = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
    assert.equal(walletAfter.frozenFen, 0); // the full freeze was consumed by completed work
    // actualFen (820) exceeds the freeze (817), so the whole freeze is charged and
    // availableFen is unchanged — the freeze had already moved out of available.
    assert.equal(walletAfter.availableFen, walletBefore.availableFen);
    const bills = await f.db.taskBill.findMany({ where: { jobId: `ar_${run.id}` } });
    assert.equal(bills.length, 1); // one bill row, no second wallet
    assert.equal(bills[0].status, "settled");
    await f.db.$disconnect();
  });

  it("fails closed when the wallet cannot cover the freeze (no running bill)", async () => {
    const f = await seed(0); // empty wallet
    const run = await approve(f.db, f, `bill-poor-${testSeq}`, billing.runtimeCostCeiling(f.plan));
    await assert.rejects(() => billing.fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() }));

    // No running bill can exist, so the worker can never be paid to run it.
    const bill = await f.db.taskBill.findFirst({ where: { jobId: `ar_${run.id}` } });
    assert.ok(!bill || bill.status !== "running");
    await f.db.$disconnect();
  });

  it("fails closed when the approved cost ceiling was lowered below the estimate", async () => {
    const f = await seed();
    const run = await approve(f.db, f, `bill-ceiling-${testSeq}`, 0); // ceiling too low
    await assert.rejects(() => billing.fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() }), /runtime_cost_ceiling_changed/);
    const bound = await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.equal(bound.billingJobId, null); // transaction rolled back
    await f.db.$disconnect();
  });
});
