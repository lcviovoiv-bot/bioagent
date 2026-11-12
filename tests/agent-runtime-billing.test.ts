import {
  installCanonicalRuntimeSchema,
  installSyntheticCloseEvidence,
  insertRuntimeFundingEpoch,
  insertRuntimeFundingOrigin,
  insertRuntimePlanRevision,
  runtimeFixtureVerifier,
  type SyntheticTerminalStatus,
} from "./fixtures/runtime-schema-setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";
const fixtureEnvNames = ["NODE_ENV", "BIOGENIUS_TEST_MODE", "BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE", "DATABASE_URL", "BIOGENIUS_A1_GATE"] as const;
const originalFixtureEnv = Object.fromEntries(fixtureEnvNames.map(key => [key, process.env[key]]));
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
// This suite exercises the frozen wallet lifecycle; default gate is now biomni.
process.env.BIOGENIUS_A1_GATE = "frozen";
let appPrisma: import("@prisma/client").PrismaClient;
let assertRuntimeFunded: typeof import("../src/lib/agent/runtime/billing").assertRuntimeFunded;
let closeRuntimeBilling: typeof import("../src/lib/agent/runtime/billing").closeRuntimeBilling;
let fundApprovedRuntime: typeof import("../src/lib/agent/runtime/billing").fundApprovedRuntime;
let runtimeCostCeiling: typeof import("../src/lib/agent/runtime/billing").runtimeCostCeiling;
let reconcileRuntimeBilling: typeof import("../src/lib/agent/runtime/billing").reconcileRuntimeBilling;

const dbFile = join(mkdtempSync(join(tmpdir(), "biomni-billing-")), "billing.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });
  // `db push` cannot express the canonical CHECK constraints, triggers or the
  // exact CREATE text the guarded runtime close/funding path re-reads from
  // sqlite_master; install the reviewed DDL into this owned DB before data.
  const migrated = new sqlite.DatabaseSync(dbFile);
  try { installCanonicalRuntimeSchema(migrated); } finally { migrated.close(); }
  setFundingFixtureResolverForTests(async identity => ({epochId:`fixture-${identity.userId}`,options:{testOnlyVerifier:runtimeFixtureVerifier}}));
  appPrisma = (await import("../src/lib/db")).prisma;
  ({ assertRuntimeFunded, closeRuntimeBilling, fundApprovedRuntime, runtimeCostCeiling, reconcileRuntimeBilling } = await import("../src/lib/agent/runtime/billing"));
});

after(async () => {
  setFundingFixtureResolverForTests(undefined);
  await appPrisma.$disconnect().catch(() => undefined);
  const fs = await import("node:fs/promises");
  // Windows can keep the SQLite handle busy for a moment after disconnect;
  // `maxRetries` only retries when `recursive` is set.
  await fs.rm(dbFile, { force: true, recursive: true, maxRetries: 20, retryDelay: 100 });
  await fs.rm(`${dbFile}-journal`, { force: true, recursive: true, maxRetries: 20, retryDelay: 100 });
  for (const key of fixtureEnvNames) {
    const previous = originalFixtureEnv[key];
    if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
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
  // The funding-origin trigger requires an active local epoch bound to this
  // user/project; it is synthetic and exists only in this owned test DB.
  const epochId = await insertRuntimeFundingEpoch(db, { userId, projectId: project.id });
  return {
    db, userId, projectId: project.id, epochId,
    plan: { id: plan.id, pipelineId: "biogenius-v1", projectId: project.id, cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, paramsJson: "{}" } as Plan,
  };
}

const req = () => new Request("http://localhost/test");

async function approve(db: PrismaClient, f: { userId: string; projectId: string; epochId: string; plan: Plan }, key: string, maxCostFen: number) {
  // The create route binds the funding origin while the run is still
  // `waiting_for_approval`, then approval moves it to `approving`; the guarded
  // runtime funding path refuses a run without that origin binding.
  const created = await db.agentRun.create({
    data: {
      userId: f.userId, projectId: f.projectId, planId: f.plan.id, status: "waiting_for_approval",
      engineVersion: "biogenius-biomni-runtime-v1", idempotencyKey: key,
      inputHash: "a".repeat(64), budgetJson: JSON.stringify({ maxCostFen }),
    },
  });
  await insertRuntimeFundingOrigin(db, { runId: created.id, userId: f.userId, projectId: f.projectId, epochId: f.epochId });
  await insertRuntimePlanRevision(db, created.id);
  return db.agentRun.update({ where: { id: created.id }, data: { status: "approving" } });
}

/**
 * The trusted financial-close producer is not part of this fixture, so every
 * close scenario supplies its own synthetic evidence first. Same contract the
 * reconciler needs from a real producer: one evidence row keyed to the run's
 * terminal status.
 */
async function expectClose(db: PrismaClient, runId: string, terminalStatus: SyntheticTerminalStatus) {
  await installSyntheticCloseEvidence(db, runId, terminalStatus);
}

describe("agent-runtime billing bridge", () => {
  it("recovers a funded approval interrupted before queueing without executing it", async () => {
    const f = await seed();
    try {
      const run = await approve(f.db, f, `bill-interrupted-${testSeq}`, runtimeCostCeiling(f.plan));
      await fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });
      await f.db.agentRun.update({ where: { id: run.id }, data: { status: "funding_unknown" } });
      // The reconciler only terminates an interrupted approval as `failed`.
      await expectClose(f.db, run.id, "failed");
      await reconcileRuntimeBilling();
      const recovered = await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
      assert.equal(recovered.status, "failed");
      assert.equal(recovered.startedAt, null);
      assert.ok(recovered.billingSettledAt);
      const wallet = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(wallet.frozenFen, 0);
      assert.equal(wallet.availableFen, 50000);
      await reconcileRuntimeBilling();
      assert.equal((await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } })).availableFen, 50000);
    } finally { await f.db.$disconnect(); }
  });

  it("keeps a control freeze without a local bill isolated and unexecuted", async () => {
    const f = await seed();
    try {
      const run = await approve(f.db, f, `bill-ambiguous-${testSeq}`, runtimeCostCeiling(f.plan));
      const job = await f.db.job.create({ data: { id: `ar_${run.id}`, userId: f.userId, projectId: f.projectId, planId: f.plan.id, pipelineId: f.plan.pipelineId, cpus: f.plan.cpus, memMb: f.plan.memMb, timeSec: f.plan.timeSec, adapter: "agent-runtime", status: "queued", workflowMetaJson: JSON.stringify({ agentRuntimeRunId: run.id, billingAuthority: "control" }) } });
      await f.db.agentRun.update({ where: { id: run.id }, data: { status: "funding_unknown", billingJobId: job.id } });
      await reconcileRuntimeBilling();
      const isolated = await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
      assert.equal(isolated.status, "funding_unknown");
      assert.equal(isolated.billingSettledAt, null);
      assert.equal(isolated.startedAt, null);
    } finally { await f.db.$disconnect(); }
  });
  it("computes a deterministic positive cost ceiling", () => {
    const plan = { pipelineId: "biogenius-v1", sampleCount: 1, timeSec: 30, cpus: 2 };
    assert.equal(runtimeCostCeiling(plan), runtimeCostCeiling(plan));
    assert.ok(runtimeCostCeiling(plan) > 0);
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
        await expectClose(f.db, run.id, status);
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
    const run = await approve(f.db, f, `bill-fund-${testSeq}`, runtimeCostCeiling(f.plan));
    const jobId = await fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });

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
    const run = await approve(f.db, f, `bill-assert-${testSeq}`, runtimeCostCeiling(f.plan));
    await assert.rejects(() => assertRuntimeFunded(run.id), /runtime_financial_binding_required/);
    await fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });
    const job = await assertRuntimeFunded(run.id);
    assert.equal(job.adapter, "agent-runtime");
    await f.db.$disconnect();
  });

  it("refunds a failed run in full and marks it settled once", async () => {
    const f = await seed();
    const run = await approve(f.db, f, `bill-fail-${testSeq}`, runtimeCostCeiling(f.plan));
    await fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });
    assert.ok((await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } })).frozenFen > 0);

    await f.db.agentRun.update({ where: { id: run.id }, data: { status: "failed" } });
    await expectClose(f.db, run.id, "failed");
    await closeRuntimeBilling(run.id, "failed");

    const wallet = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
    assert.equal(wallet.frozenFen, 0);
    assert.equal(wallet.availableFen, 50000); // fully refunded
    const runAfter = await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.ok(runAfter.billingSettledAt);
    await f.db.$disconnect();
  });

  it("charges on completion and is idempotent across repeated closes", async () => {
    const f = await seed();
    const run = await approve(f.db, f, `bill-done-${testSeq}`, runtimeCostCeiling(f.plan));
    await fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });

    await f.db.agentRun.update({ where: { id: run.id }, data: { status: "completed", startedAt: new Date(Date.now() - 2 * 3600_000), endedAt: new Date() } });
    const walletBefore = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
    assert.ok(walletBefore.frozenFen > 0);

    await expectClose(f.db, run.id, "completed");
    await closeRuntimeBilling(run.id, "completed");
    await closeRuntimeBilling(run.id, "completed"); // second close must be a no-op

    const walletAfter = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
    assert.equal(walletAfter.frozenFen, 0); // the full freeze was consumed by completed work
    // The completed-work close evidence charges the whole freeze, so availableFen
    // is unchanged: that money had already moved out of available at freeze time.
    assert.equal(walletAfter.availableFen, walletBefore.availableFen);
    const bills = await f.db.taskBill.findMany({ where: { jobId: `ar_${run.id}` } });
    assert.equal(bills.length, 1); // one bill row, no second wallet
    assert.equal(bills[0].status, "settled");
    await f.db.$disconnect();
  });

  for (const status of ["cancelled", "completed"] as const) {
    it(`closes a ${status} frozen bill after the runtime gate changes`, async () => {
      const f = await seed();
      const oldGate = process.env.BIOGENIUS_A1_GATE;
      try {
        process.env.BIOGENIUS_A1_GATE = "frozen";
        const run = await approve(f.db, f, `bill-gate-change-${status}-${testSeq}`, runtimeCostCeiling(f.plan));
        await fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() });
        const billBefore = await f.db.taskBill.findUniqueOrThrow({ where: { jobId: `ar_${run.id}` } });
        assert.equal(billBefore.billingAuthority, "local");
        assert.ok(billBefore.frozenFen > 0);
        const walletBefore = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
        if (status === "cancelled") {
          const job = await f.db.job.findUniqueOrThrow({ where: { id: billBefore.jobId } });
          const metadata = JSON.parse(job.workflowMetaJson) as { billingAuthority?: string };
          delete metadata.billingAuthority;
          await f.db.job.update({ where: { id: job.id }, data: { workflowMetaJson: JSON.stringify(metadata) } });
        }

        await f.db.agentRun.update({
          where: { id: run.id },
          data: { status, startedAt: status === "completed" ? new Date(Date.now() - 120_000) : null, endedAt: new Date() },
        });
        await expectClose(f.db, run.id, status);
        process.env.BIOGENIUS_A1_GATE = "biomni";
        const { attemptTerminalBillingClose } = await import("../src/lib/agent/runtime/terminal-billing");
        await attemptTerminalBillingClose(run.id, status);
        await attemptTerminalBillingClose(run.id, status);

        const closed = await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
        assert.ok(closed.billingSettledAt);
        const billAfter = await f.db.taskBill.findUniqueOrThrow({ where: { id: billBefore.id } });
        assert.equal(billAfter.billingAuthority, "local");
        assert.equal(billAfter.status, "settled");
        const walletAfter = await f.db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
        assert.equal(walletAfter.frozenFen, 0);
        assert.equal(walletAfter.availableFen, walletBefore.availableFen + (status === "cancelled" ? billBefore.frozenFen : 0));
      } finally {
        if (oldGate === undefined) delete process.env.BIOGENIUS_A1_GATE;
        else process.env.BIOGENIUS_A1_GATE = oldGate;
        await f.db.$disconnect();
      }
    });
  }

  it("fails closed when the wallet cannot cover the freeze (no running bill)", async () => {
    const f = await seed(0); // empty wallet
    const run = await approve(f.db, f, `bill-poor-${testSeq}`, runtimeCostCeiling(f.plan));
    await assert.rejects(() => fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() }));

    // No running bill can exist, so the worker can never be paid to run it.
    const bill = await f.db.taskBill.findFirst({ where: { jobId: `ar_${run.id}` } });
    assert.ok(!bill || bill.status !== "running");
    await f.db.$disconnect();
  });

  it("fails closed when the approved cost ceiling was lowered below the estimate", async () => {
    const f = await seed();
    const run = await approve(f.db, f, `bill-ceiling-${testSeq}`, 0); // ceiling too low
    await assert.rejects(() => fundApprovedRuntime({ runId: run.id, userId: f.userId, plan: f.plan, request: req() }), /runtime_cost_ceiling_changed/);
    const bound = await f.db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.equal(bound.billingJobId, null); // transaction rolled back
    await f.db.$disconnect();
  });
});
