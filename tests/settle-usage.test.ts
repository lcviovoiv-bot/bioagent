// P6：Biomni 门（无钱包冻结）终态按实际用量记账。
// 覆盖：正常结算、重复调用幂等、非法金额、无组织时不碰额度窗口、钱包零变动，
// 以及 terminal-billing 在 biomni 模式下确实改走 settleRuntimeUsage。
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

const root = mkdtempSync(join(tmpdir(), "settle-usage-"));
const dbFile = join(root, "settle.db");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;

let prisma: typeof import("../src/lib/db").prisma;
let settleRuntimeUsage: typeof import("../src/lib/agent/runtime/settle-usage").settleRuntimeUsage;
let settleMeasuredRuntimeUsage: typeof import("../src/lib/agent/runtime/settle-usage").settleMeasuredRuntimeUsage;
let USAGE_BILLING_AUTHORITY: typeof import("../src/lib/agent/runtime/settle-usage").USAGE_BILLING_AUTHORITY;
let SETTLEMENT_EVENT: typeof import("../src/lib/agent/runtime/settle-usage").SETTLEMENT_EVENT;
let attemptTerminalBillingClose: typeof import("../src/lib/agent/runtime/terminal-billing").attemptTerminalBillingClose;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
    stdio: "pipe",
  });
  prisma = (await import("../src/lib/db")).prisma;
  ({ settleRuntimeUsage, settleMeasuredRuntimeUsage, USAGE_BILLING_AUTHORITY, SETTLEMENT_EVENT } = await import("../src/lib/agent/runtime/settle-usage"));
  ({ attemptTerminalBillingClose } = await import("../src/lib/agent/runtime/terminal-billing"));
});

after(async () => {
  await prisma?.$disconnect().catch(() => undefined);
  const fs = await import("node:fs/promises");
  for (let attempt = 0; ; attempt++) {
    try { await fs.rm(root, { recursive: true, force: true }); break; }
    catch (error) {
      if (attempt >= 5 || (error as NodeJS.ErrnoException).code !== "EBUSY") break;
      await new Promise((done) => setTimeout(done, 100));
    }
  }
});

let seq = 0;
const WINDOW_KEY = "2026-11-04";
const TIMEZONE = "Asia/Shanghai";

async function seed(options: {
  organization?: boolean; reservedFen?: number; availableFen?: number;
  consumedActualFen?: number; runningBill?: boolean;
} = {}) {
  seq += 1;
  const n = seq;
  const userId = `settle-user-${n}`;
  const organizationId = `settle-org-${n}`;
  const runId = `settle-run-${n}`;
  const jobId = `ar_${runId}`;
  await prisma.user.create({ data: {
    id: userId, nickname: userId, orgName: "settle", phone: `139${String(process.pid).slice(-8)}${n}`.slice(0, 15),
    wallet: { create: { availableFen: options.availableFen ?? 5_000, frozenFen: 0 } },
  } });
  const project = await prisma.project.create({ data: { userId, name: `settle-project-${n}` } });
  const organization = options.organization !== false;
  if (organization) {
    await prisma.organization.create({ data: { id: organizationId, name: organizationId, slug: organizationId, ownerUserId: userId } });
    await prisma.organizationMember.create({ data: { organizationId, userId, role: "owner" } });
    await prisma.organizationEntitlement.create({ data: { organizationId, timezone: TIMEZONE, dailyLimitFen: 10_000, maxConcurrent: 4 } });
    await prisma.organizationUsageWindow.create({ data: {
      organizationId, windowKey: WINDOW_KEY, timezone: TIMEZONE, reservedFen: options.reservedFen ?? 120, activeCount: 1,
    } });
  }
  await prisma.job.create({ data: {
    id: jobId, userId, projectId: project.id, pipelineId: "biogenius-v1", adapter: "agent-runtime",
    externalId: `agent-runtime:${runId}`, status: "completed", cpus: 1, memMb: 512, timeSec: 10,
    workflowMetaJson: JSON.stringify({ agentRuntimeRunId: runId, ...(organization ? { organizationId } : {}) }),
  } });
  await prisma.agentRun.create({ data: {
    id: runId, userId, projectId: project.id, status: "completed", engineVersion: "biogenius-biomni-runtime-v1",
    idempotencyKey: runId, inputHash: "a".repeat(64), billingJobId: jobId,
    consumedJson: JSON.stringify({ actualFen: options.consumedActualFen ?? 0 }),
  } });
  if (organization) {
    await prisma.organizationUsageReservation.create({ data: {
      organizationId, userId, jobId, windowKey: WINDOW_KEY, timezone: TIMEZONE,
      reservedFen: options.reservedFen ?? 120, cpus: 1, memMb: 512,
    } });
  }
  if (options.runningBill) {
    // Start-of-run local bill with no frozen money behind it (frozenFen 0).
    await prisma.taskBill.create({ data: {
      userId, jobId, estimateFen: options.reservedFen ?? 120, frozenFen: 0, status: "running",
    } });
  }
  return { userId, organizationId, runId, jobId, projectId: project.id };
}

async function walletSnapshot(userId: string) {
  const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId } });
  const ledger = await prisma.walletLedger.findMany({
    where: { userId }, orderBy: { id: "asc" },
    select: { id: true, billId: true, kind: true, amountFen: true, availableAfterFen: true, frozenAfterFen: true },
  });
  return { availableFen: wallet.availableFen, frozenFen: wallet.frozenFen, ledger };
}

async function windowOf(organizationId: string) {
  return prisma.organizationUsageWindow.findUniqueOrThrow({
    where: { organizationId_windowKey: { organizationId, windowKey: WINDOW_KEY } },
  });
}

describe("Biomni runtime usage settlement", () => {
  it("settles actual usage into one local TaskBill and closes the organization window", async () => {
    const f = await seed({ reservedFen: 120 });
    const walletBefore = await walletSnapshot(f.userId);

    const result = await settleRuntimeUsage({ runId: f.runId, jobId: f.jobId, actualFen: 50, organizationId: f.organizationId });

    assert.equal(result.alreadySettled, false);
    assert.equal(result.organizationSettled, true);
    assert.equal(result.actualFen, 50);
    const bill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: f.jobId } });
    assert.equal(bill.id, result.taskBillId);
    assert.equal(bill.userId, f.userId);
    assert.equal(bill.status, "settled");
    assert.equal(bill.actualFen, 50);
    assert.equal(bill.frozenFen, 0, "biomni mode never freezes credits");
    assert.equal(bill.estimateFen, 0);
    assert.equal(bill.billingAuthority, USAGE_BILLING_AUTHORITY);

    const reservation = await prisma.organizationUsageReservation.findUniqueOrThrow({ where: { jobId: f.jobId } });
    assert.equal(reservation.status, "closed");
    assert.equal(reservation.consumedFen, 50);
    const window = await windowOf(f.organizationId);
    assert.equal(window.reservedFen, 0);
    assert.equal(window.consumedFen, 50);
    assert.equal(window.activeCount, 0);

    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: f.runId } });
    assert.ok(run.billingSettledAt, "financial settlement must mark the run settled");
    const events = await prisma.agentRunEvent.findMany({ where: { runId: f.runId, type: SETTLEMENT_EVENT } });
    assert.equal(events.length, 1);
    assert.deepEqual(JSON.parse(events[0].payloadJson), {
      jobId: f.jobId, taskBillId: bill.id, actualFen: 50, organizationId: f.organizationId,
    });

    // No Prisma wallet / ledger movement in this path.
    assert.deepEqual(await walletSnapshot(f.userId), walletBefore);
  });

  it("updates an existing unfunded running bill instead of creating a second row", async () => {
    const f = await seed({ reservedFen: 120, runningBill: true });
    const walletBefore = await walletSnapshot(f.userId);
    const before = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: f.jobId } });
    assert.equal(before.status, "running");
    assert.equal(before.frozenFen, 0);

    const result = await settleRuntimeUsage({ runId: f.runId, jobId: f.jobId, actualFen: 50, organizationId: f.organizationId });

    const after = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: f.jobId } });
    assert.equal(after.id, before.id, "the start-of-run bill is updated, not duplicated");
    assert.equal(after.status, "settled");
    assert.equal(after.actualFen, 50);
    assert.equal(after.billingAuthority, USAGE_BILLING_AUTHORITY);
    assert.equal(result.taskBillId, before.id);
    assert.equal(await prisma.taskBill.count({ where: { jobId: f.jobId } }), 1);
    assert.equal(await prisma.agentRunEvent.count({ where: { runId: f.runId, type: SETTLEMENT_EVENT } }), 1);
    assert.equal((await windowOf(f.organizationId)).consumedFen, 50);
    assert.deepEqual(await walletSnapshot(f.userId), walletBefore);
  });

  it("is idempotent per run: repeated and concurrent calls settle exactly once", async () => {
    const f = await seed({ reservedFen: 120 });
    const [first, second] = await Promise.all([
      settleRuntimeUsage({ runId: f.runId, jobId: f.jobId, actualFen: 50, organizationId: f.organizationId }),
      settleRuntimeUsage({ runId: f.runId, jobId: f.jobId, actualFen: 50, organizationId: f.organizationId }),
    ]);
    assert.equal([first.alreadySettled, second.alreadySettled].filter(Boolean).length, 1, "exactly one call performs the settlement");
    assert.equal(await prisma.taskBill.count({ where: { jobId: f.jobId } }), 1);
    assert.equal(await prisma.agentRunEvent.count({ where: { runId: f.runId, type: SETTLEMENT_EVENT } }), 1);
    assert.equal((await prisma.organizationUsageReservation.findUniqueOrThrow({ where: { jobId: f.jobId } })).consumedFen, 50);
    assert.equal((await windowOf(f.organizationId)).consumedFen, 50);

    const third = await settleRuntimeUsage({ runId: f.runId, jobId: f.jobId, actualFen: 50, organizationId: f.organizationId });
    assert.equal(third.alreadySettled, true);
    assert.equal(await prisma.taskBill.count({ where: { jobId: f.jobId } }), 1);
    assert.equal(await prisma.agentRunEvent.count({ where: { runId: f.runId, type: SETTLEMENT_EVENT } }), 1);
    await assert.rejects(
      settleRuntimeUsage({ runId: f.runId, jobId: f.jobId, actualFen: 51, organizationId: f.organizationId }),
      /settlement_amount_conflict/,
    );
    assert.equal((await prisma.taskBill.findUniqueOrThrow({ where: { jobId: f.jobId } })).actualFen, 50);
  });

  it("rejects amounts that are not non-negative safe integers and writes nothing", async () => {
    const f = await seed();
    for (const actualFen of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      await assert.rejects(
        settleRuntimeUsage({ runId: f.runId, jobId: f.jobId, actualFen, organizationId: f.organizationId }),
        /invalid_actual_usage/,
        `actualFen=${String(actualFen)} must be rejected`,
      );
    }
    assert.equal(await prisma.taskBill.count({ where: { jobId: f.jobId } }), 0);
    assert.equal(await prisma.agentRunEvent.count({ where: { runId: f.runId } }), 0);
    assert.equal((await prisma.agentRun.findUniqueOrThrow({ where: { id: f.runId } })).billingSettledAt, null);
    assert.equal((await prisma.organizationUsageReservation.findUniqueOrThrow({ where: { jobId: f.jobId } })).status, "reserved");
    const window = await windowOf(f.organizationId);
    assert.equal(window.reservedFen, 120);
    assert.equal(window.activeCount, 1);
  });

  for (const fixture of [
    { name: "legacy frozen", billingAuthority: "local", frozenFen: 25, controlBillId: "" },
    { name: "usage with frozen credits", billingAuthority: "usage", frozenFen: 25, controlBillId: "" },
    { name: "usage with a control bill", billingAuthority: "usage", frozenFen: 0, controlBillId: "legacy-control-bill" },
    { name: "legacy unfrozen", billingAuthority: "local", frozenFen: 0, controlBillId: "" },
  ]) {
    it(`rejects a settled bill on the measured path (${fixture.name})`, async () => {
      const { name, ...funding } = fixture;
      const f = await seed({ consumedActualFen: 42 });
      const bill = await prisma.taskBill.create({ data: {
        ...funding, userId: f.userId, jobId: f.jobId, actualFen: 42, estimateFen: 25, status: "settled",
      } });
      const walletBefore = await walletSnapshot(f.userId);

      await assert.rejects(settleMeasuredRuntimeUsage({
        runId: f.runId, jobId: f.jobId, organizationId: f.organizationId,
      }), /settlement_bill_not_open/);

      assert.deepEqual(await prisma.taskBill.findUniqueOrThrow({ where: { jobId: f.jobId } }), bill);
      assert.equal((await prisma.agentRun.findUniqueOrThrow({ where: { id: f.runId } })).billingSettledAt, null);
      assert.equal(await prisma.agentRunEvent.count({ where: { runId: f.runId, type: SETTLEMENT_EVENT } }), 0);
      assert.equal((await prisma.organizationUsageReservation.findUniqueOrThrow({ where: { jobId: f.jobId } })).status, "reserved");
      assert.deepEqual(await walletSnapshot(f.userId), walletBefore);
    });
  }

  it("replays a measured usage settlement at its persisted amount when counters change", async () => {
    const f = await seed({ consumedActualFen: 42 });
    const input = { runId: f.runId, jobId: f.jobId, organizationId: f.organizationId };
    const first = await settleMeasuredRuntimeUsage(input);
    await prisma.agentRun.update({ where: { id: f.runId }, data: { consumedJson: JSON.stringify({ actualFen: 59 }) } });

    const replay = await settleMeasuredRuntimeUsage(input);
    assert.equal(first.alreadySettled, false);
    assert.equal(replay.alreadySettled, true);
    assert.equal(replay.actualFen, 42);
    assert.equal(replay.taskBillId, first.taskBillId);
    assert.equal((await windowOf(f.organizationId)).consumedFen, 42);
    assert.equal(await prisma.agentRunEvent.count({ where: { runId: f.runId, type: SETTLEMENT_EVENT } }), 1);
  });

  it("refuses control-owned job metadata even when its local mirror is missing or unfrozen", async () => {
    for (const { metadata, runningBill } of [
      { metadata: { billingAuthority: "control" }, runningBill: false },
      { metadata: { billingAuthority: "usage", controlBilled: true }, runningBill: true },
      { metadata: { billingAuthority: "usage", controlBillId: "legacy-control-bill" }, runningBill: true },
    ]) {
      const f = await seed({ runningBill });
      await prisma.job.update({ where: { id: f.jobId }, data: { workflowMetaJson: JSON.stringify(metadata) } });
      await assert.rejects(settleMeasuredRuntimeUsage({
        runId: f.runId, jobId: f.jobId, organizationId: f.organizationId,
      }), /settlement_bill_not_open/);
      const bill = await prisma.taskBill.findUnique({ where: { jobId: f.jobId } });
      assert.equal(bill?.status, runningBill ? "running" : undefined);
      assert.equal((await prisma.agentRun.findUniqueOrThrow({ where: { id: f.runId } })).billingSettledAt, null);
    }
  });

  it("does not touch the usage window when no organizationId is supplied, but converges on retry", async () => {
    const f = await seed({ reservedFen: 120 });
    const result = await settleRuntimeUsage({ runId: f.runId, jobId: f.jobId, actualFen: 50 });
    assert.equal(result.organizationSettled, false);
    assert.equal((await prisma.taskBill.findUniqueOrThrow({ where: { jobId: f.jobId } })).status, "settled");
    const reservation = await prisma.organizationUsageReservation.findUniqueOrThrow({ where: { jobId: f.jobId } });
    assert.equal(reservation.status, "reserved", "no organizationId means no quota mutation");
    assert.equal(reservation.consumedFen, 0);
    const window = await windowOf(f.organizationId);
    assert.equal(window.reservedFen, 120);
    assert.equal(window.consumedFen, 0);
    assert.equal(window.activeCount, 1);

    // A later retry that does carry the organization closes the same window
    // without creating a second bill or event.
    const retried = await settleRuntimeUsage({ runId: f.runId, jobId: f.jobId, actualFen: 50, organizationId: f.organizationId });
    assert.equal(retried.alreadySettled, true);
    assert.equal(retried.organizationSettled, true);
    assert.equal(await prisma.taskBill.count({ where: { jobId: f.jobId } }), 1);
    assert.equal(await prisma.agentRunEvent.count({ where: { runId: f.runId, type: SETTLEMENT_EVENT } }), 1);
    assert.equal((await windowOf(f.organizationId)).consumedFen, 50);
  });

  it("leaves UserWallet and WalletLedger byte-for-byte unchanged", async () => {
    const f = await seed({ reservedFen: 200, availableFen: 777 });
    const before = await walletSnapshot(f.userId);
    await settleRuntimeUsage({ runId: f.runId, jobId: f.jobId, actualFen: 50, organizationId: f.organizationId });
    await settleRuntimeUsage({ runId: f.runId, jobId: f.jobId, actualFen: 50, organizationId: f.organizationId });
    const after = await walletSnapshot(f.userId);
    assert.deepEqual(after, before);
    assert.equal(after.availableFen, 777);
    assert.equal(after.frozenFen, 0);
    assert.equal(after.ledger.length, 0, "biomni settlement must not append WalletLedger rows");
  });

  it("routes terminal billing through persisted usage funding", async () => {
    const f = await seed({ reservedFen: 120, consumedActualFen: 42 });
    const job = await prisma.job.findUniqueOrThrow({ where: { id: f.jobId } });
    await prisma.job.update({
      where: { id: f.jobId },
      data: {
        workflowMetaJson: JSON.stringify({ ...JSON.parse(job.workflowMetaJson), billingAuthority: USAGE_BILLING_AUTHORITY }),
      },
    });
    const before = await walletSnapshot(f.userId);
    const previous = process.env.BIOGENIUS_A1_GATE;
    try {
      process.env.BIOGENIUS_A1_GATE = "biomni";
      await attemptTerminalBillingClose(f.runId, "completed");
      await attemptTerminalBillingClose(f.runId, "completed");
    } finally {
      if (previous === undefined) delete process.env.BIOGENIUS_A1_GATE;
      else process.env.BIOGENIUS_A1_GATE = previous;
    }
    const bill = await prisma.taskBill.findUniqueOrThrow({ where: { jobId: f.jobId } });
    assert.equal(bill.status, "settled");
    assert.equal(bill.actualFen, 42);
    assert.equal(bill.billingAuthority, USAGE_BILLING_AUTHORITY);
    assert.equal((await windowOf(f.organizationId)).consumedFen, 42);
    assert.equal(await prisma.agentRunEvent.count({ where: { runId: f.runId, type: "billing_close_pending" } }), 0);
    assert.deepEqual(await walletSnapshot(f.userId), before);
  });

  it("keeps terminal billing pending when the funding authority is unknown", async () => {
    const f = await seed({ consumedActualFen: 42 });
    const previous = process.env.BIOGENIUS_A1_GATE;
    try {
      process.env.BIOGENIUS_A1_GATE = "biomni";
      await attemptTerminalBillingClose(f.runId, "completed");
      await attemptTerminalBillingClose(f.runId, "completed");
    } finally {
      if (previous === undefined) delete process.env.BIOGENIUS_A1_GATE;
      else process.env.BIOGENIUS_A1_GATE = previous;
    }
    assert.equal(await prisma.taskBill.count({ where: { jobId: f.jobId } }), 0);
    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: f.runId } });
    assert.equal(run.billingSettledAt, null);
    assert.equal(await prisma.agentRunEvent.count({ where: { runId: f.runId, type: "billing_close_pending" } }), 1);
    assert.equal((await windowOf(f.organizationId)).consumedFen, 0);
  });
});
