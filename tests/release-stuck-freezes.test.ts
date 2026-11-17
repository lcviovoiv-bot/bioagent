import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";
import { installCanonicalRuntimeSchema } from "./fixtures/runtime-schema-setup";

const dbDir = mkdtempSync(join(tmpdir(), "release-stuck-freezes-"));
const dbFile = join(dbDir, "ledger.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.BIOMNI_LOCAL_WALLET = "1";

before(async () => {
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
  const db = new DatabaseSync(dbFile);
  try {
    installCanonicalRuntimeSchema(db);
  } finally {
    db.close();
  }
});

after(async () => {
  const { prisma } = await import("../src/lib/db");
  await prisma.$disconnect();
  await rm(dbDir, { force: true, recursive: true, maxRetries: 20, retryDelay: 100 });
});

async function seedJob(input: {
  userId: string;
  jobId: string;
  status: string;
  frozenFen: number;
  availableFen: number;
  computeFen?: number;
  tokenFen?: number;
  billingAuthority?: string;
  adapter?: string;
  pipelineId?: string;
  workflowMetaJson?: string;
}) {
  const prisma = new PrismaClient();
  await prisma.user.create({
    data: {
      id: input.userId,
      nickname: input.userId,
      orgName: "lab",
      phone: `139${input.userId.replace(/\W/g, "").slice(0, 8).padEnd(8, "0")}`,
      wallet: { create: { availableFen: input.availableFen, frozenFen: input.frozenFen } },
    },
  });
  const project = await prisma.project.create({ data: { userId: input.userId, name: "p" } });
  await prisma.job.create({
    data: {
      id: input.jobId,
      userId: input.userId,
      projectId: project.id,
      pipelineId: input.pipelineId ?? "biomni-v1",
      adapter: input.adapter ?? "biomni",
      status: input.status,
      cpus: 2,
      memMb: 4096,
      timeSec: 600,
      endedAt: new Date(),
      workflowMetaJson: input.workflowMetaJson ?? "{}",
      bill: {
        create: {
          userId: input.userId,
          estimateFen: input.frozenFen,
          frozenFen: input.frozenFen,
          computeFen: input.computeFen ?? 0,
          tokenFen: input.tokenFen ?? 0,
          status: "running",
          billingAuthority: input.billingAuthority ?? "local",
        },
      },
    },
  });
  await prisma.$disconnect();
}

describe("release stuck freezes", () => {
  it("dry-run lists every terminal hold and does not move the wallet", async () => {
    await seedJob({ userId: "u-rel-completed", jobId: "job-rel-completed", status: "completed", frozenFen: 1000, availableFen: 5000, computeFen: 400, tokenFen: 50 });
    await seedJob({ userId: "u-rel-failed", jobId: "job-rel-failed", status: "failed", frozenFen: 800, availableFen: 100, computeFen: 200 });
    await seedJob({ userId: "u-rel-cancelled", jobId: "job-rel-cancelled", status: "cancelled", frozenFen: 300, availableFen: 0 });
    await seedJob({ userId: "u-rel-forfeit", jobId: "job-rel-forfeit", status: "paused_forfeit", frozenFen: 120, availableFen: 10 });
    await seedJob({ userId: "u-rel-abandoned", jobId: "job-rel-abandoned", status: "abandoned", frozenFen: 90, availableFen: 10 });
    await seedJob({ userId: "u-rel-running", jobId: "job-rel-running", status: "queued", frozenFen: 700, availableFen: 0, workflowMetaJson: JSON.stringify({ orchestration: true }) });
    await seedJob({ userId: "u-rel-control", jobId: "job-rel-control", status: "completed", frozenFen: 500, availableFen: 0, billingAuthority: "control" });
    await seedJob({ userId: "u-rel-runtime", jobId: "job-rel-runtime", status: "completed", frozenFen: 500, availableFen: 0, adapter: "agent-runtime" });

    const { planStuckFreezeRelease } = await import("../src/lib/billing/release-stuck-freezes");
    const plan = await planStuckFreezeRelease();
    const ids = plan.candidates.map((row) => row.jobId).sort();
    assert.deepEqual(ids, [
      "job-rel-abandoned",
      "job-rel-cancelled",
      "job-rel-completed",
      "job-rel-failed",
      "job-rel-forfeit",
    ]);
    const completed = plan.candidates.find((row) => row.jobId === "job-rel-completed");
    assert.equal(completed?.mode, "settle");
    assert.equal(completed?.chargeFen, 450);
    assert.equal(completed?.releaseFen, 550);
    const failed = plan.candidates.find((row) => row.jobId === "job-rel-failed");
    assert.equal(failed?.mode, "forfeit");
    assert.equal(failed?.chargeFen, 0);
    assert.equal(failed?.releaseFen, 800);
    assert.ok(plan.skipped.some((row) => row.jobId === "job-rel-running" && row.reason === "still_open"));
    assert.ok(plan.skipped.some((row) => row.jobId === "job-rel-control" && row.reason === "control_authority"));
    assert.ok(plan.skipped.some((row) => row.jobId === "job-rel-runtime" && row.reason === "agent_runtime"));

    const prisma = new PrismaClient();
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: "u-rel-completed" } });
    assert.equal(wallet.frozenFen, 1000);
    assert.equal(wallet.availableFen, 5000);
    await prisma.$disconnect();
  });

  it("apply settles completed usage, releases every other terminal hold, and is a no-op on rerun", async () => {
    const { planStuckFreezeRelease, applyStuckFreezeRelease } = await import("../src/lib/billing/release-stuck-freezes");
    const plan = await planStuckFreezeRelease();
    const result = await applyStuckFreezeRelease(plan.candidates);
    assert.equal(result.failed.length, 0);
    assert.equal(result.applied.length, 5);

    const prisma = new PrismaClient();
    const expectWallet = async (userId: string, available: number) => {
      const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
      assert.equal(wallet.frozenFen, 0, userId);
      assert.equal(wallet.availableFen, available, userId);
    };
    await expectWallet("u-rel-completed", 5550);
    await expectWallet("u-rel-failed", 900);
    await expectWallet("u-rel-cancelled", 300);
    await expectWallet("u-rel-forfeit", 130);
    await expectWallet("u-rel-abandoned", 100);

    const completedBill = await prisma.taskBill.findFirstOrThrow({ where: { jobId: "job-rel-completed" } });
    assert.equal(completedBill.status, "settled");
    assert.equal(completedBill.actualFen, 450);
    const failedBill = await prisma.taskBill.findFirstOrThrow({ where: { jobId: "job-rel-failed" } });
    assert.equal(failedBill.status, "forfeit");
    assert.equal(failedBill.actualFen, 0);
    const running = await prisma.userWallet.findUniqueOrThrow({ where: { userId: "u-rel-running" } });
    assert.equal(running.frozenFen, 700);

    const again = await planStuckFreezeRelease();
    assert.equal(again.candidates.length, 0);
    const second = await applyStuckFreezeRelease(again.candidates);
    assert.equal(second.applied.length, 0);
    await expectWallet("u-rel-completed", 5550);
    await prisma.$disconnect();
  });

  it("include-orphaned releases a never-started SKU job and leaves active SKU jobs", async () => {
    await seedJob({
      userId: "u-rel-ordinary",
      jobId: "job-rel-ordinary",
      status: "running",
      frozenFen: 400,
      availableFen: 0,
      adapter: "biomni",
      pipelineId: "biomni-v1",
    });
    const { planStuckFreezeRelease, applyStuckFreezeRelease } = await import("../src/lib/billing/release-stuck-freezes");
    const plan = await planStuckFreezeRelease({ includeOrphaned: true });
    const orphan = plan.candidates.find((row) => row.jobId === "job-rel-running");
    assert.equal(orphan?.orphaned, true);
    assert.equal(orphan?.mode, "forfeit");
    assert.equal(plan.candidates.some((row) => row.jobId === "job-rel-ordinary"), false);

    const prisma = new PrismaClient();
    const candidates = plan.candidates.filter((row) => row.jobId === "job-rel-running");
    await prisma.$executeRawUnsafe(`CREATE TRIGGER fail_orphan_close BEFORE UPDATE ON TaskBill
      WHEN NEW.jobId = 'job-rel-running' BEGIN SELECT RAISE(ABORT, 'test_close_failure'); END`);
    try {
      const failed = await applyStuckFreezeRelease(candidates);
      assert.equal(failed.applied.length, 0);
      assert.equal(failed.failed.length, 1);
      const job = await prisma.job.findUniqueOrThrow({ where: { id: "job-rel-running" }, include: { bill: true } });
      assert.equal(job.status, "queued");
      assert.equal(job.bill?.status, "running");
      const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: "u-rel-running" } });
      assert.equal(wallet.frozenFen, 700);
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER fail_orphan_close");
    }
    const result = await applyStuckFreezeRelease(candidates);
    assert.equal(result.failed.length, 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: "u-rel-running" } });
    assert.equal(wallet.frozenFen, 0);
    assert.equal(wallet.availableFen, 700);
    const job = await prisma.job.findUniqueOrThrow({ where: { id: "job-rel-running" } });
    assert.equal(job.status, "failed");
    const ordinary = await prisma.userWallet.findUniqueOrThrow({ where: { userId: "u-rel-ordinary" } });
    assert.equal(ordinary.frozenFen, 400);
    const third = await planStuckFreezeRelease({ includeOrphaned: true });
    assert.equal(third.candidates.some((row) => row.jobId === "job-rel-running"), false);
    await prisma.$disconnect();
  });

  it("lists an unclosed chat-plan freeze and does not settle it with the plain wallet helper", async () => {
    const prisma = new PrismaClient();
    const userId = "u-rel-chat";
    const jobId = "job-rel-chat";
    await prisma.user.create({
      data: {
        id: userId,
        nickname: userId,
        orgName: "lab",
        phone: "13900007701",
        wallet: { create: { availableFen: 0, frozenFen: 640 } },
      },
    });
    const project = await prisma.project.create({ data: { userId, name: "p" } });
    await prisma.job.create({
      data: {
        id: jobId,
        userId,
        projectId: project.id,
        pipelineId: "biomni-v1",
        adapter: "agent-runtime",
        externalId: "agent-runtime:run-rel-chat",
        status: "queued",
        cpus: 1,
        memMb: 1024,
        timeSec: 60,
        bill: {
          create: {
            userId,
            estimateFen: 640,
            frozenFen: 640,
            status: "running",
            billingAuthority: "local",
          },
        },
      },
    });
    await prisma.agentRun.create({
      data: {
        id: "run-rel-chat",
        userId,
        projectId: project.id,
        status: "queued",
        engineVersion: "test",
        idempotencyKey: "k-rel-chat",
        inputHash: "abc",
        billingJobId: jobId,
        budgetJson: "{}",
      },
    });
    await prisma.$disconnect();

    const { planStuckFreezeRelease, applyStuckFreezeRelease } = await import("../src/lib/billing/release-stuck-freezes");
    const quiet = await planStuckFreezeRelease();
    assert.equal(quiet.candidates.some((row) => row.jobId === jobId), false);
    assert.ok(quiet.skipped.some((row) => row.jobId === jobId && row.reason === "chat_plan_unclosed"));

    const plan = await planStuckFreezeRelease({ includeOrphaned: true });
    const row = plan.candidates.find((item) => item.jobId === jobId);
    assert.equal(row?.closer, "never_started");
    assert.equal(row?.mode, "forfeit");
    assert.equal(row?.chargeFen, 0);
    const result = await applyStuckFreezeRelease(plan.candidates.filter((item) => item.jobId === jobId));
    assert.equal(result.applied.length, 0);
    assert.equal(result.failed.length, 1);
    const check = new PrismaClient();
    const wallet = await check.userWallet.findUniqueOrThrow({ where: { userId } });
    assert.equal(wallet.frozenFen, 640);
    const bill = await check.taskBill.findFirstOrThrow({ where: { jobId } });
    assert.equal(bill.status, "running");
    await check.$disconnect();
  });
});

it("rejects changed authority, usage and lease before moving the local wallet", async () => {
  await seedJob({ userId: "u-stale1", jobId: "job-stale1", status: "completed", frozenFen: 100, availableFen: 50, computeFen: 10 });
  await seedJob({ userId: "u-stale2", jobId: "job-stale2", status: "queued", frozenFen: 100, availableFen: 50 });
  const { planStuckFreezeRelease, applyStuckFreezeRelease } = await import("../src/lib/billing/release-stuck-freezes");
  const plan = await planStuckFreezeRelease({ includeOrphaned: true });
  const terminal = plan.candidates.find((row) => row.jobId === "job-stale1")!;
  const queued = plan.candidates.find((row) => row.jobId === "job-stale2")!;
  assert.ok(terminal && queued);
  const db = new PrismaClient();
  try {
    await db.job.update({ where: { id: terminal.jobId }, data: { workflowMetaJson: JSON.stringify({ controlBilled: true }) } });
    const controlPlan = await planStuckFreezeRelease();
    assert.ok(controlPlan.skipped.some((row) => row.jobId === terminal.jobId && row.reason === "control_authority"));
    const control = await applyStuckFreezeRelease([terminal]);
    assert.equal(control.applied.length, 0);
    assert.match(control.failed[0]?.error ?? "", /bill_not_local/);

    await db.job.update({ where: { id: terminal.jobId }, data: { workflowMetaJson: "{}" } });
    await db.taskBill.update({ where: { id: terminal.billId }, data: { computeFen: 25 } });
    await db.job.update({ where: { id: queued.jobId }, data: {
      workerLeaseToken: "fixture-lease", workerLeaseUntil: new Date(Date.now() + 60_000),
    } });
    const stale = await applyStuckFreezeRelease([terminal, queued]);
    assert.equal(stale.applied.length, 0);
    assert.deepEqual(stale.failed.map((row) => row.error), ["freeze_candidate_changed", "freeze_candidate_changed"]);
    assert.equal((await db.job.findUniqueOrThrow({ where: { id: queued.jobId } })).status, "queued");
    for (const row of [terminal, queued]) {
      const wallet = await db.userWallet.findUniqueOrThrow({ where: { userId: row.userId } });
      assert.equal(wallet.availableFen, 50);
      assert.equal(wallet.frozenFen, 100);
      assert.equal(await db.walletLedger.count({ where: { billId: row.billId } }), 0);
    }

    const refreshed = (await planStuckFreezeRelease()).candidates.find((row) => row.jobId === terminal.jobId)!;
    assert.ok(refreshed);
    const results = await Promise.all([applyStuckFreezeRelease([refreshed]), applyStuckFreezeRelease([refreshed])]);
    assert.ok(results.some((result) => result.applied.length === 1));
    assert.equal(await db.walletLedger.count({ where: { billId: terminal.billId } }), 1);
    assert.equal((await db.userWallet.findUniqueOrThrow({ where: { userId: terminal.userId } })).availableFen, 125);
  } finally {
    await db.$disconnect();
  }
});

it("default CLI dry-run leaves an older SQLite file byte-for-byte unchanged", () => {
  const oldDbPath = join(dbDir, "legacy-readonly.db");
  copyFileSync(dbFile, oldDbPath);
  const oldDb = new DatabaseSync(oldDbPath);
  try {
    // S4 dropped AnalysisPlan entirely. Simulate a database predating an
    // additive column with one the current additive script still manages; the
    // dry-run must not repair it (or write anything else) by default.
    oldDb.exec('ALTER TABLE "Project" DROP COLUMN "species"');
  } finally {
    oldDb.close();
  }
  const beforeBytes = readFileSync(oldDbPath);
  const output = execFileSync(process.execPath, [
    resolve("node_modules/tsx/dist/cli.mjs"), "scripts/release-stuck-freezes.ts", "--database",
    `file:${oldDbPath.replaceAll("\\", "/")}`,
  ], {
    env: { ...process.env, NODE_ENV: "production", BIOMNI_TEST_MODE: "0" },
    encoding: "utf8", timeout: 15_000,
  });
  assert.match(output, /dry-run: no wallet rows were written/);
  assert.deepEqual(readFileSync(oldDbPath), beforeBytes);
});

it("validates the reservation owner and closes it atomically with a legacy wallet bill", async () => {
  const userId = "u-quotax";
  const jobId = "job-quotax";
  const organizationId = "org-freeze-test";
  const windowKey = "2026-01-01";
  const timezone = "UTC";
  await seedJob({ userId, jobId, status: "completed", frozenFen: 100, availableFen: 10, computeFen: 20,
    workflowMetaJson: JSON.stringify({ organizationId: "org-mismatch" }) });
  const db = new PrismaClient();
  try {
    await db.organizationUsageWindow.create({ data: { organizationId, windowKey, timezone, reservedFen: 100, activeCount: 1 } });
    await db.organizationUsageReservation.create({ data: { userId, jobId, organizationId, windowKey, timezone, reservedFen: 100, cpus: 2, memMb: 4096 } });
    const { planStuckFreezeRelease, applyStuckFreezeRelease } = await import("../src/lib/billing/release-stuck-freezes");
    const candidate = (await planStuckFreezeRelease()).candidates.find((row) => row.jobId === jobId);
    assert.ok(candidate);

    const assertStillFrozen = async () => {
      assert.equal((await db.taskBill.findUniqueOrThrow({ where: { jobId } })).status, "running");
      const wallet = await db.userWallet.findUniqueOrThrow({ where: { userId } });
      assert.equal(wallet.frozenFen, 100);
      assert.equal(wallet.availableFen, 10);
      assert.equal(await db.walletLedger.count({ where: { billId: candidate.billId } }), 0);
      const reservation = await db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } });
      assert.equal(reservation.status, "reserved");
      assert.equal(reservation.consumedFen, 0);
      const window = await db.organizationUsageWindow.findUniqueOrThrow({ where: { organizationId_windowKey: { organizationId, windowKey } } });
      assert.deepEqual([window.reservedFen, window.activeCount, window.consumedFen], [100, 1, 0]);
    };
    const mismatch = await applyStuckFreezeRelease([candidate]);
    assert.equal(mismatch.applied.length, 0);
    assert.equal(mismatch.failed[0]?.error, "release_stuck_freezes_organization_reservation_mismatch");
    await assertStillFrozen();

    await db.job.update({ where: { id: jobId }, data: { workflowMetaJson: "{}" } });
    await db.$executeRawUnsafe(`CREATE TRIGGER fail_quota_close BEFORE UPDATE ON OrganizationUsageReservation
      WHEN NEW.jobId = 'job-quotax' BEGIN SELECT RAISE(ABORT, 'fixture_quota_failure'); END`);
    try {
      const failed = await applyStuckFreezeRelease([candidate]);
      assert.equal(failed.applied.length, 0);
      assert.equal(failed.failed.length, 1);
      await assertStillFrozen();
    } finally {
      await db.$executeRawUnsafe("DROP TRIGGER fail_quota_close");
    }
    const success = await applyStuckFreezeRelease([candidate]);
    assert.equal(success.applied.length, 1);
    const wallet = await db.userWallet.findUniqueOrThrow({ where: { userId } });
    assert.deepEqual([wallet.availableFen, wallet.frozenFen], [90, 0]);
    const reservation = await db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } });
    assert.equal(reservation.status, "closed");
    assert.equal(reservation.consumedFen, 20);
    const window = await db.organizationUsageWindow.findUniqueOrThrow({ where: { organizationId_windowKey: { organizationId, windowKey } } });
    assert.equal(window.reservedFen, 0);
    assert.equal(window.activeCount, 0);
    assert.equal(window.consumedFen, 20);
  } finally {
    await db.$disconnect();
  }
});
