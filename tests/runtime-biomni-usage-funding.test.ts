// P2：Biomni 门（a1GateMode()==="biomni"）运行期不再预冻结钱包。
//
// 覆盖：
//  - 有 runtime binding 时 freezeForPlanConfirm 返回 authority:"usage"、frozenFen:0，
//    不触碰 Go /v1/wallet/freeze，也不动 Prisma 钱包；
//  - 仍然校验 run 归属 / cancelRequestedAt / 关闭栅栏；
//  - 普通（非 runtime）任务仍走原冻结路径；
//  - fundApprovedRuntime 在 biomni + control 权威下仍可资助，账单元数据为 usage；
//  - 日额度预留与终态按实际用量关闭（含 organization）。
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import type { PrismaClient } from "@prisma/client";
import { prismaGrantDatabase } from "../src/lib/agent/runtime/a1-execution-grant-store";
import { CLOSE_EVIDENCE_DDL, CLOSE_INTENT_DDL, CLOSE_INDEX_DDLS } from "../src/lib/agent/runtime/runtime-billing-close-intent";
import {
  FUNDING_TABLE_DDLS, FUNDING_INDEX_DDLS, FUNDING_TRIGGER_DDLS, fundingEpochDigest,
  insertNewFundingOrigin, type FundingEpochVerifier,
} from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";

const dir = mkdtempSync(join(tmpdir(), "biomni-usage-funding-"));
const dbFile = join(dir, "owned.sqlite");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";

let db: PrismaClient;
let billing: typeof import("../src/lib/agent/runtime/billing");
let planFreeze: typeof import("../src/lib/billing/plan-confirm-freeze");

const verifier: FundingEpochVerifier = async (claim) => ({
  authorized: true,
  epochId: claim.epochId,
  protocol: claim.protocol,
  authority: claim.authority,
  scopeJson: claim.scopeJson,
  evidenceDigest: claim.evidenceDigest,
});

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const initial = new DatabaseSync(dbFile);
  initial.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: process.env, stdio: "pipe",
  });
  const raw = new DatabaseSync(dbFile);
  try {
    const reservation = readFileSync(resolve("prisma/sql/20261023_organization_reservation_resources.sql"), "utf8");
    raw.exec(reservation.slice(reservation.indexOf("CREATE TRIGGER")));
  } finally {
    raw.close();
  }
  db = (await import("../src/lib/db")).prisma;
  for (const name of ["RuntimeBillingCloseIntent", "RuntimeBillingCloseEvidence", "RuntimeFundingDecision", "RuntimeFundingOrigin", "RuntimeFundingEpoch"]) {
    const rows = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM ${name}`);
    assert.equal(Number(rows[0].n), 0);
    await db.$executeRawUnsafe(`DROP TABLE ${name}`);
  }
  for (const ddl of [CLOSE_EVIDENCE_DDL, CLOSE_INTENT_DDL, ...CLOSE_INDEX_DDLS, ...FUNDING_TABLE_DDLS, ...FUNDING_INDEX_DDLS, ...FUNDING_TRIGGER_DDLS]) {
    await db.$executeRawUnsafe(ddl);
  }
  setFundingFixtureResolverForTests(async (identity) => ({
    epochId: `epoch-${identity.userId}`,
    options: { testOnlyVerifier: verifier },
  }));
  billing = await import("../src/lib/agent/runtime/billing");
  planFreeze = await import("../src/lib/billing/plan-confirm-freeze");
});

after(async () => {
  setFundingFixtureResolverForTests(undefined);
  delete process.env.BIOGENIUS_A1_GATE;
  if (db) await db.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  delete process.env.BIOGENIUS_A1_GATE;
});

let seq = 0;

type Seeded = {
  userId: string; projectId: string; planId: string; runId: string; jobId: string; organizationId?: string;
};

async function seed(options: {
  runtime?: boolean;
  organization?: boolean;
  /** false leaves the runtime Job to fundApprovedRuntime (after the funding origin exists). */
  precreatedJob?: boolean;
  runStatus?: string;
  cancelRequestedAt?: Date | null;
} = {}): Promise<Seeded> {
  seq += 1;
  const n = seq;
  const userId = `bm-user-${n}`;
  const projectId = `bm-project-${n}`;
  const runId = `bm-run-${n}`;
  const jobId = `ar_${runId}`;
  const organizationId = options.organization ? `bm-org-${n}` : undefined;
  const runtime = options.runtime !== false;
  await db.user.create({
    data: { id: userId, nickname: userId, orgName: "test", phone: `137${String(n).padStart(8, "0")}`, wallet: { create: { availableFen: 50_000, frozenFen: 0 } } },
  });
  await db.project.create({ data: { id: projectId, userId, name: `bm-project-${n}` } });
  if (organizationId) {
    await db.organization.create({ data: { id: organizationId, name: organizationId, slug: organizationId, ownerUserId: userId } });
    await db.organizationMember.create({ data: { organizationId, userId, role: "owner" } });
    await db.organizationEntitlement.create({ data: { organizationId, timezone: "Asia/Shanghai", dailyLimitFen: 100_000, maxConcurrent: 5 } });
  }
  const plan = await db.analysisPlan.create({
    data: {
      userId, projectId, pipelineId: "biogenius-v1", status: "locked",
      paramsJson: JSON.stringify({ execution: "reviewed-upstream-tool", ...(organizationId ? { organizationId } : {}) }),
      cpus: 1, memMb: 512, timeSec: 1, sampleCount: 1, estimateFen: 0,
    },
  });
  const createJob = !runtime || options.precreatedJob !== false;
  if (createJob) {
    await db.job.create({
      data: {
        id: jobId, userId, projectId, planId: plan.id, pipelineId: "biogenius-v1",
        adapter: runtime ? "agent-runtime" : "mock", externalId: runtime ? `agent-runtime:${runId}` : "",
        status: "queued", cpus: 1, memMb: 512, timeSec: 1,
        workflowMetaJson: JSON.stringify(runtime ? { agentRuntimeRunId: runId, billingAuthority: "usage" } : {}),
      },
    });
  }
  if (runtime) {
    await db.agentRun.create({
      data: {
        id: runId, userId, projectId, planId: plan.id,
        status: options.runStatus ?? (options.precreatedJob === false ? "waiting_for_approval" : "approving"),
        engineVersion: "biogenius-biomni-runtime-v1", idempotencyKey: runId, inputHash: "a".repeat(64),
        billingJobId: options.precreatedJob === false ? null : jobId,
        cancelRequestedAt: options.cancelRequestedAt ?? null,
        budgetJson: JSON.stringify({ maxCostFen: 10_000 }),
      },
    });
  }
  return { userId, projectId, planId: plan.id, runId, jobId, organizationId };
}

const inputOf = (f: Seeded) => ({ userId: f.userId, jobId: f.jobId, pipelinePriceFen: 100, cpus: 1, timeSec: 60 });
const req = () => new Request("http://localhost/biomni-usage");

async function walletOf(userId: string) {
  const wallet = await db.userWallet.findUniqueOrThrow({ where: { userId } });
  return { availableFen: wallet.availableFen, frozenFen: wallet.frozenFen };
}

test("biomni + runtime binding returns usage without any Go freeze or wallet movement", async () => {
  const f = await seed();
  process.env.BIOGENIUS_A1_GATE = "biomni";
  const before = await walletOf(f.userId);
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error("unexpected network"); };
  try {
    const first = await planFreeze.freezeForPlanConfirm(inputOf(f), { request: req() });
    assert.deepEqual(first, { authority: "usage", frozenFen: 0 });
    assert.equal(calls, 0);
    const bill = await db.taskBill.findUniqueOrThrow({ where: { jobId: f.jobId } });
    assert.equal(bill.billingAuthority, "usage");
    assert.equal(bill.frozenFen, 0);
    assert.equal(bill.estimateFen, 0);
    assert.equal(bill.status, "running");
    assert.deepEqual(await walletOf(f.userId), before);

    // Idempotent retry: same single mirror, still no network.
    const replay = await planFreeze.freezeForPlanConfirm(inputOf(f), { request: req() });
    assert.deepEqual(replay, { authority: "usage", frozenFen: 0 });
    assert.equal(await db.taskBill.count({ where: { jobId: f.jobId } }), 1);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test("biomni cannot convert historical or control-owned runtime jobs to usage", async () => {
  process.env.BIOGENIUS_A1_GATE = "biomni";
  for (const metadata of [{}, { billingAuthority: "local" }, { billingAuthority: "control" }, { billingAuthority: "usage", controlBillId: "prior-control" }]) {
    const f = await seed();
    await db.job.update({ where: { id: f.jobId }, data: { workflowMetaJson: JSON.stringify({ agentRuntimeRunId: f.runId, ...metadata }) } });
    const walletBefore = await walletOf(f.userId);
    await assert.rejects(() => planFreeze.freezeForPlanConfirm(inputOf(f), { request: req() }), /usage_bill_conflict/);
    assert.equal(await db.taskBill.count({ where: { jobId: f.jobId } }), 0);
    assert.deepEqual(await walletOf(f.userId), walletBefore);
  }
});

test("biomni refuses a cancelled run before creating a usage bill", async () => {
  const f = await seed({ cancelRequestedAt: new Date() });
  process.env.BIOGENIUS_A1_GATE = "biomni";
  const before = await walletOf(f.userId);
  await assert.rejects(
    planFreeze.freezeForPlanConfirm(inputOf(f), { request: req() }),
    /runtime_approval_cancelled/,
  );
  assert.equal(await db.taskBill.count({ where: { jobId: f.jobId } }), 0);
  assert.deepEqual(await walletOf(f.userId), before);
});

test("biomni keeps the runtime close fence", async () => {
  const f = await seed();
  process.env.BIOGENIUS_A1_GATE = "biomni";
  await db.$executeRawUnsafe(
    "INSERT INTO RuntimeBillingCloseIntent(runId,jobId,billId,authority,controlBillId,mode,actualFen,reason,evidenceDigest,payloadDigest,state) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    f.runId, f.jobId, "synthetic-bill", "local", "", "settle", 0, "synthetic-test", "a".repeat(64), "b".repeat(64), "prepared",
  );
  const before = await walletOf(f.userId);
  await assert.rejects(
    planFreeze.freezeForPlanConfirm(inputOf(f), { request: req() }),
    /runtime_close_fenced/,
  );
  assert.equal(await db.taskBill.count({ where: { jobId: f.jobId } }), 0);
  assert.deepEqual(await walletOf(f.userId), before);
});

test("biomni refuses a run owned by another user", async () => {
  const f = await seed();
  const other = await seed();
  process.env.BIOGENIUS_A1_GATE = "biomni";
  await assert.rejects(
    planFreeze.freezeForPlanConfirm({ ...inputOf(f), userId: other.userId }, { request: req() }),
    /runtime_funding_binding_invalid/,
  );
  assert.equal(await db.taskBill.count({ where: { jobId: f.jobId } }), 0);
});

test("ordinary jobs keep the original freeze path under the biomni gate", async () => {
  const f = await seed({ runtime: false });
  process.env.BIOGENIUS_A1_GATE = "biomni";
  // Fixture wallet authority (test process): the ordinary path still performs a
  // local Prisma freeze, never a usage bill.
  const frozen = await planFreeze.freezeForPlanConfirm(inputOf(f), { request: req() });
  assert.equal(frozen.authority, "local");
  assert.ok(frozen.frozenFen > 0);
  const bill = await db.taskBill.findUniqueOrThrow({ where: { jobId: f.jobId } });
  assert.equal(bill.billingAuthority, "local");
  assert.equal(bill.frozenFen, frozen.frozenFen);
  assert.ok((await walletOf(f.userId)).frozenFen > 0);
});

test("frozen mode still refuses runtime control funding before HTTP", async () => {
  const f = await seed();
  const oldProxy = process.env.BIOGENIUS_CONTROL_PROXY;
  const oldGate = process.env.BIOGENIUS_A1_GATE;
  process.env.BIOGENIUS_CONTROL_PROXY = "1";
  process.env.BIOGENIUS_A1_GATE = "frozen";
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error("unexpected network"); };
  try {
    await assert.rejects(
      planFreeze.freezeForPlanConfirm(inputOf(f), { request: req() }),
      /runtime_control_funding_adapter_required/,
    );
    assert.equal(calls, 0);
    assert.equal(await db.taskBill.count({ where: { jobId: f.jobId } }), 0);
  } finally {
    if (oldProxy === undefined) delete process.env.BIOGENIUS_CONTROL_PROXY;
    else process.env.BIOGENIUS_CONTROL_PROXY = oldProxy;
    if (oldGate === undefined) delete process.env.BIOGENIUS_A1_GATE;
    else process.env.BIOGENIUS_A1_GATE = oldGate;
    globalThis.fetch = oldFetch;
  }
});

async function seedFundingOrigin(f: Seeded) {
  const scopeJson = JSON.stringify({ projectId: f.projectId, userId: f.userId, version: 1 });
  const evidenceJson = JSON.stringify({
    deploymentId: "fixture", inFlightReconciled: true, oldEntrypointsDisabled: true, verificationRecordId: "synthetic",
  });
  const epoch = {
    epochId: `epoch-${f.userId}`, protocol: "local-funding-origin-v1" as const, authority: "local" as const,
    scopeJson, evidenceJson,
  };
  await db.$executeRawUnsafe(
    "INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)",
    epoch.epochId, epoch.protocol, epoch.authority, scopeJson, evidenceJson, fundingEpochDigest(epoch), "active",
  );
  await prismaGrantDatabase(db).transaction((tx) => insertNewFundingOrigin(tx, {
    runId: f.runId, jobId: f.jobId, userId: f.userId, projectId: f.projectId, epochId: epoch.epochId,
  }, { testOnlyVerifier: verifier }));
  // Approval moves the run to `approving` after the immutable origin exists.
  await db.agentRun.update({ where: { id: f.runId }, data: { status: "approving" } });
}

test("fundApprovedRuntime funds a usage bill under control authority and closes on actual use", async () => {
  const f = await seed({ precreatedJob: false });
  // Production-like: wallet authority is control, biomni gate must not throw
  // `runtime_control_funding_adapter_required`.
  process.env.BIOGENIUS_CONTROL_PROXY = "1";
  process.env.BIOGENIUS_A1_GATE = "biomni";
  const oldFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error("unexpected network"); };
  try {
    await seedFundingOrigin(f);
    const plan = {
      id: f.planId, pipelineId: "biogenius-v1", projectId: f.projectId,
      cpus: 1, memMb: 512, timeSec: 1, sampleCount: 1,
      paramsJson: JSON.stringify({ execution: "reviewed-upstream-tool" }),
    };
    const jobId = await billing.fundApprovedRuntime({ runId: f.runId, userId: f.userId, plan, request: req() });
    assert.equal(jobId, f.jobId);
    assert.equal(calls, 0, "usage funding must not call Go /v1/wallet/freeze");
    const job = await db.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true } });
    assert.equal(job.bill?.billingAuthority, "usage");
    assert.equal(job.bill?.frozenFen, 0);
    assert.equal(JSON.parse(job.workflowMetaJson || "{}").billingAuthority, "usage");
    const before = await walletOf(f.userId);
    assert.equal(before.frozenFen, 0);
    assert.equal(before.availableFen, 50_000);

    // Retry after funding is idempotent and still makes no outbound call.
    assert.equal(await billing.fundApprovedRuntime({ runId: f.runId, userId: f.userId, plan, request: req() }), jobId);
    assert.equal(calls, 0);
    assert.equal(await db.taskBill.count({ where: { jobId } }), 1);

    // Terminal close records the measured usage and never touches the wallet.
    await db.agentRun.update({
      where: { id: f.runId },
      data: {
        status: "completed", startedAt: new Date(Date.now() - 2_000), endedAt: new Date(),
        consumedJson: JSON.stringify({ actualFen: 42 }),
      },
    });
    await billing.closeRuntimeBilling(f.runId, "completed");
    const bill = await db.taskBill.findUniqueOrThrow({ where: { jobId } });
    assert.equal(bill.status, "settled");
    assert.equal(bill.actualFen, 42);
    assert.equal(bill.billingAuthority, "usage");
    assert.ok((await db.agentRun.findUniqueOrThrow({ where: { id: f.runId } })).billingSettledAt);
    assert.equal((await db.job.findUniqueOrThrow({ where: { id: jobId } })).status, "completed");
    assert.deepEqual(await walletOf(f.userId), before);
    // Second close is a no-op.
    await billing.closeRuntimeBilling(f.runId, "completed");
    assert.equal(await db.taskBill.count({ where: { jobId } }), 1);
    assert.equal(await db.walletLedger.count({ where: { userId: f.userId } }), 0);
  } finally {
    delete process.env.BIOGENIUS_CONTROL_PROXY;
    globalThis.fetch = oldFetch;
  }
});

test("a usage bill whose only meter is the per-turn token accrual settles that amount", async () => {
  // Successor of #593: agent-runtime turns accrue tokenFen on the bill when the
  // conversation has no jobId but the run carries billingJobId. Settlement must
  // still close from that accrual when consumedJson has no actualFen and no
  // broker meter is required.
  const f = await seed({ precreatedJob: false });
  process.env.BIOGENIUS_A1_GATE = "biomni";
  try {
    await seedFundingOrigin(f);
    const plan = {
      id: f.planId, pipelineId: "biogenius-v1", projectId: f.projectId,
      cpus: 1, memMb: 512, timeSec: 1, sampleCount: 1,
      paramsJson: JSON.stringify({ execution: "strict-a1" }),
    };
    const jobId = await billing.fundApprovedRuntime({ runId: f.runId, userId: f.userId, plan, request: req() });
    await db.taskBill.update({ where: { jobId }, data: { tokenFen: 42 } });
    await db.agentRun.update({
      where: { id: f.runId },
      data: {
        status: "completed",
        approvedPlanRevisionId: null,
        startedAt: new Date(Date.now() - 1_000),
        endedAt: new Date(),
      },
    });
    await billing.closeRuntimeBilling(f.runId, "completed");
    const bill = await db.taskBill.findUniqueOrThrow({ where: { jobId } });
    assert.equal(bill.status, "settled");
    assert.equal(bill.actualFen, 42);
    assert.equal(bill.billingAuthority, "usage");
  } finally {
    delete process.env.BIOGENIUS_A1_GATE;
  }
});

test("biomni keeps the daily organization quota and closes it by actual usage", async () => {
  const f = await seed({ organization: true, precreatedJob: false });
  process.env.BIOGENIUS_A1_GATE = "biomni";
  await seedFundingOrigin(f);
  const plan = {
    id: f.planId, pipelineId: "biogenius-v1", projectId: f.projectId,
    cpus: 1, memMb: 512, timeSec: 1, sampleCount: 1,
    paramsJson: JSON.stringify({ execution: "reviewed-upstream-tool", organizationId: f.organizationId }),
  };
  const jobId = await billing.fundApprovedRuntime({ runId: f.runId, userId: f.userId, plan, request: req() });
  const reservation = await db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } });
  assert.equal(reservation.status, "reserved");
  assert.ok(reservation.reservedFen > 0);
  const window = await db.organizationUsageWindow.findFirstOrThrow({ where: { organizationId: f.organizationId! } });
  assert.equal(window.reservedFen, reservation.reservedFen);
  assert.equal(window.activeCount, 1);
  assert.equal((await walletOf(f.userId)).frozenFen, 0);

  await db.agentRun.update({
    where: { id: f.runId },
    data: {
      status: "completed", startedAt: new Date(Date.now() - 1_000), endedAt: new Date(),
      consumedJson: JSON.stringify({ actualFen: 42 }),
    },
  });
  await billing.closeRuntimeBilling(f.runId, "completed");
  const closed = await db.organizationUsageReservation.findUniqueOrThrow({ where: { jobId } });
  assert.equal(closed.status, "closed");
  assert.equal(closed.consumedFen, 42);
  const afterWindow = await db.organizationUsageWindow.findFirstOrThrow({ where: { organizationId: f.organizationId! } });
  assert.equal(afterWindow.reservedFen, 0);
  assert.equal(afterWindow.consumedFen, 42);
  assert.equal(afterWindow.activeCount, 0);
  assert.equal((await walletOf(f.userId)).frozenFen, 0);
});

async function fundedUsageRun() {
  const f = await seed({ precreatedJob: false });
  await seedFundingOrigin(f);
  const plan = {
    id: f.planId, pipelineId: "biogenius-v1", projectId: f.projectId,
    cpus: 1, memMb: 512, timeSec: 1, sampleCount: 1,
    paramsJson: JSON.stringify({ execution: "reviewed-upstream-tool" }),
  };
  const jobId = await billing.fundApprovedRuntime({ runId: f.runId, userId: f.userId, plan, request: req() });
  await db.agentRun.update({
    where: { id: f.runId },
    data: {
      status: "completed", startedAt: new Date(Date.now() - 1_000), endedAt: new Date(),
      consumedJson: JSON.stringify({ actualFen: 42 }),
    },
  });
  return { f, jobId };
}

test("worker terminal settlement then closeRuntimeBilling preserves the bill meter once", async () => {
  process.env.BIOGENIUS_A1_GATE = "biomni";
  process.env.BIOGENIUS_CONTROL_PROXY = "1";
  try {
    const { f, jobId } = await fundedUsageRun();
    await db.agentRun.update({ where: { id: f.runId }, data: { consumedJson: "{}" } });
    await db.taskBill.update({ where: { jobId }, data: { tokenFen: 37, computeFen: 5 } });
    const { attemptTerminalBillingClose } = await import("../src/lib/agent/runtime/terminal-billing");
    await attemptTerminalBillingClose(f.runId, "completed");
    const first = await db.taskBill.findUniqueOrThrow({ where: { jobId } });
    assert.equal(first.status, "settled");
    assert.equal(first.actualFen, 42);
    const settledAt = (await db.agentRun.findUniqueOrThrow({ where: { id: f.runId } })).billingSettledAt;
    assert.ok(settledAt);

    // The reconciler's close runs afterwards: it must be a no-op, not a second charge.
    await billing.closeRuntimeBilling(f.runId, "completed");
    await attemptTerminalBillingClose(f.runId, "completed");
    const after = await db.taskBill.findUniqueOrThrow({ where: { jobId } });
    assert.equal(await db.taskBill.count({ where: { jobId } }), 1);
    assert.equal(after.status, "settled");
    assert.equal(after.actualFen, 42);
    assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: f.runId } })).billingSettledAt?.getTime(), settledAt.getTime());
    const usage = await db.subscriptionUsage.findMany({ where: { userId: f.userId, kind: "run", refId: jobId } });
    assert.deepEqual(usage.map(({ fenEquivalent }) => fenEquivalent), [42]);
    assert.equal(await db.walletLedger.count({ where: { userId: f.userId } }), 0);
    assert.equal((await walletOf(f.userId)).frozenFen, 0);
  } finally {
    delete process.env.BIOGENIUS_CONTROL_PROXY;
    delete process.env.BIOGENIUS_A1_GATE;
  }
});

test("closeRuntimeBilling first still converges the worker's terminal settlement", async () => {
  process.env.BIOGENIUS_A1_GATE = "biomni";
  process.env.BIOGENIUS_CONTROL_PROXY = "1";
  try {
    const { f, jobId } = await fundedUsageRun();
    // A measured aggregate supersedes component counters for the same usage.
    await db.taskBill.update({ where: { jobId }, data: { tokenFen: 40, computeFen: 9 } });
    await billing.closeRuntimeBilling(f.runId, "completed");
    const { attemptTerminalBillingClose } = await import("../src/lib/agent/runtime/terminal-billing");
    await attemptTerminalBillingClose(f.runId, "completed");
    const bill = await db.taskBill.findUniqueOrThrow({ where: { jobId } });
    assert.equal(await db.taskBill.count({ where: { jobId } }), 1);
    assert.equal(bill.status, "settled");
    assert.equal(bill.actualFen, 42);
    assert.equal((await db.job.findUniqueOrThrow({ where: { id: jobId } })).status, "completed");
    assert.equal(await db.walletLedger.count({ where: { userId: f.userId } }), 0);
    assert.equal((await walletOf(f.userId)).frozenFen, 0);
  } finally {
    delete process.env.BIOGENIUS_CONTROL_PROXY;
    delete process.env.BIOGENIUS_A1_GATE;
  }
});
