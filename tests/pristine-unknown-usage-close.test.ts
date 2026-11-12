import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { OUTCOME_DISPATCH_DDL, OUTCOME_RECEIPT_DDL } from "../src/lib/agent/runtime/runtime-execution-outcome-store";
import { PRISTINE_UNKNOWN_USAGE_MIN_AGE_MS } from "../src/lib/agent/runtime/pristine-unknown-usage-eligibility";

const root = mkdtempSync(join(tmpdir(), "pristine-unknown-"));
const dbFile = join(root, "close.db");
process.env.DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.BIOGENIUS_A1_GATE = "biomni";
delete process.env.BIOGENIUS_A1_MODEL_CLOSE;

const NOW = Date.parse("2026-11-12T06:00:00.000Z");
const UNKNOWN_AT = NOW - PRISTINE_UNKNOWN_USAGE_MIN_AGE_MS - 60_000;
const DISPATCH_AT = UNKNOWN_AT - 2_000;

let db: typeof import("../src/lib/db").prisma;
let applyPristineUnknownUsageClose: typeof import("../src/lib/agent/runtime/pristine-unknown-usage-close").applyPristineUnknownUsageClose;
let planPristineUnknownUsageCloses: typeof import("../src/lib/agent/runtime/pristine-unknown-usage-close").planPristineUnknownUsageCloses;
let settleMeasuredRuntimeUsage: typeof import("../src/lib/agent/runtime/settle-usage").settleMeasuredRuntimeUsage;
let settleRuntimeUsage: typeof import("../src/lib/agent/runtime/settle-usage").settleRuntimeUsage;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
    stdio: "pipe",
  });
  db = (await import("../src/lib/db")).prisma;
  for (const ddl of [OUTCOME_DISPATCH_DDL, OUTCOME_RECEIPT_DDL]) await db.$executeRawUnsafe(ddl);
  ({ applyPristineUnknownUsageClose, planPristineUnknownUsageCloses } = await import("../src/lib/agent/runtime/pristine-unknown-usage-close"));
  ({ settleMeasuredRuntimeUsage, settleRuntimeUsage } = await import("../src/lib/agent/runtime/settle-usage"));
});

after(async () => {
  await db?.$disconnect().catch(() => undefined);
});

let seq = 0;

type Seed = {
  n: number;
  userId: string;
  projectId: string;
  runId: string;
  jobId: string;
  billId: string;
  revisionId: string;
};

async function seed(): Promise<Seed> {
  seq += 1;
  const n = seq;
  const userId = `pu-user-${n}`;
  const projectId = `pu-project-${n}`;
  const runId = `pu-run-${n}`;
  const jobId = `ar_${runId}`;
  const billId = `pu-bill-${n}`;
  const revisionId = `pu-rev-${n}`;
  await db.user.create({
    data: {
      id: userId, nickname: userId, orgName: "lab", phone: `138${String(n).padStart(8, "0")}`,
      wallet: { create: { availableFen: 1_000, frozenFen: 80 } },
    },
  });
  await db.project.create({ data: { id: projectId, userId, name: projectId } });
  await db.agentRun.create({
    data: {
      id: runId, userId, projectId, status: "execution_unknown", engineVersion: "test",
      idempotencyKey: runId, inputHash: "a".repeat(64), approvedPlanRevisionId: revisionId,
      billingJobId: jobId, consumedJson: "{}", attempt: 1, errorCode: "execution_outcome_unknown",
      cancelRequestedAt: new Date(NOW - 5 * 24 * 60 * 60 * 1000),
      startedAt: new Date(DISPATCH_AT - 1_000),
    },
  });
  await db.agentPlanRevision.create({
    data: {
      id: revisionId, runId, revision: 1, status: "approved", inputHash: "a".repeat(64),
      planJson: JSON.stringify({ params: { execution: "a1" } }), budgetJson: "{}",
    },
  });
  await db.job.create({
    data: {
      id: jobId, userId, projectId, pipelineId: "biogenius-v1", adapter: "agent-runtime",
      externalId: `agent-runtime:${runId}`, status: "running", cpus: 1, memMb: 512, timeSec: 60,
      workflowStage: "execute",
      workflowMetaJson: JSON.stringify({
        agentRuntimeRunId: runId, billingAuthority: "usage", runtimeModelMeter: "broker",
        runtimeComputeMeter: "wall_time_estimate", falseCompletionGuard: "blocked",
      }),
    },
  });
  await db.taskBill.create({
    data: {
      id: billId, userId, jobId, estimateFen: 0, frozenFen: 0, computeFen: 0, tokenFen: 0, actualFen: 0,
      status: "running", billingAuthority: "usage", controlBillId: "",
    },
  });
  await db.runtimeExecutionProvenance.create({
    data: { runId, userId, projectId, protocol: "dispatch-provenance-v1", state: "pristine" },
  });
  await db.runtimeFundingOrigin.create({
    data: { runId, jobId, userId, projectId, epochId: `epoch-${n}`, protocol: "local-funding-origin-v1", authority: "local" },
  });
  await db.agentModelApproval.create({
    data: {
      runId, revisionId, revision: 1, userId, projectId, inputHash: "a".repeat(64),
      configVersion: 1, configHash: "b".repeat(64), policyJson: "{}", policyHash: "c".repeat(64),
    },
  });
  await db.agentRunEvent.createMany({
    data: [
      { id: `ev-start-${n}`, runId, seq: 1, type: "worker_started", payloadJson: "{}", createdAt: new Date(DISPATCH_AT - 1_000) },
      { id: `ev-dispatch-${n}`, runId, seq: 2, type: "scientific_remote_dispatch", payloadJson: "{}", createdAt: new Date(DISPATCH_AT) },
      { id: `ev-unknown-${n}`, runId, seq: 3, type: "execution_outcome_unknown", payloadJson: "{}", createdAt: new Date(UNKNOWN_AT) },
    ],
  });
  return { n, userId, projectId, runId, jobId, billId, revisionId };
}

async function fingerprint(f: Seed) {
  const run = await db.agentRun.findUniqueOrThrow({ where: { id: f.runId } });
  const job = await db.job.findUniqueOrThrow({ where: { id: f.jobId } });
  const bill = await db.taskBill.findUniqueOrThrow({ where: { id: f.billId } });
  const wallet = await db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
  const provenance = await db.runtimeExecutionProvenance.findUnique({ where: { runId: f.runId } });
  const grants = await db.agentExecutionGrant.findMany({ where: { runId: f.runId }, orderBy: { revisionId: "asc" } });
  const events = await db.agentRunEvent.count({ where: { runId: f.runId } });
  const ledger = await db.walletLedger.count({ where: { userId: f.userId } });
  return {
    status: run.status,
    endedAt: run.endedAt?.getTime() ?? null,
    billingSettledAt: run.billingSettledAt?.getTime() ?? null,
    startedAt: run.startedAt?.getTime() ?? null,
    consumed: run.consumedJson,
    jobStatus: job.status,
    jobEnded: job.endedAt?.getTime() ?? null,
    stage: job.workflowStage,
    meta: job.workflowMetaJson,
    billStatus: bill.status,
    actualFen: bill.actualFen,
    frozenFen: bill.frozenFen,
    estimateFen: bill.estimateFen,
    computeFen: bill.computeFen,
    tokenFen: bill.tokenFen,
    authority: bill.billingAuthority,
    availableFen: wallet.availableFen,
    walletFrozen: wallet.frozenFen,
    walletUpdated: wallet.updatedAt.getTime(),
    provenance: provenance?.state ?? null,
    grants: grants.map((grant) => ({ state: grant.state, executionId: grant.executionId, terminalReason: grant.terminalReason, leaseUntil: grant.leaseUntil?.toString() ?? null })),
    events,
    ledger,
  };
}

async function refuse(reason: string, mutate: (f: Seed) => Promise<void>) {
  const f = await seed();
  await mutate(f);
  const before = await fingerprint(f);
  const result = await applyPristineUnknownUsageClose(f.runId, NOW);
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.reason, reason);
  assert.deepEqual(await fingerprint(f), before);
}

async function insertBinding(f: Seed, executionId = "preclaim-holder") {
  await db.$executeRawUnsafe(
    `INSERT INTO RuntimeExecutionOutcomeDispatchBinding
     (runId,revisionId,dispatchId,revision,userId,projectId,approvedContentDigest,requestDigest,deploymentId,signerId,kid,keyFingerprint,executionId,instance,startNonce,epoch)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    f.runId, f.revisionId, `dispatch-${f.n}`, 1, f.userId, f.projectId, "c".repeat(64), "d".repeat(64),
    "deployment", "signer", "kid", "e".repeat(64), executionId, "instance", "nonce", 1,
  );
}

async function insertTerminalGrant(f: Seed, patch: Record<string, unknown> = {}) {
  await db.agentExecutionGrant.create({
    data: {
      runId: f.runId, revisionId: f.revisionId, userId: f.userId, projectId: f.projectId,
      approvedContentDigest: "c".repeat(64), manifestJson: "{}", dispatchId: `dispatch-${f.n}`,
      nodeLeaseHash: "f".repeat(64), state: "terminal", terminalReason: "cancelled_before_claim", cancelPending: 0,
      ...patch,
    },
  });
}

describe("pristine unknown usage close", () => {
  it("cancels an unclaimed zero-usage run at 0 fen without a broker meter, a started marker, or a wallet write", async () => {
    const f = await seed();
    const before = await fingerprint(f);
    const planned = (await planPristineUnknownUsageCloses(NOW)).find((row) => row.runId === f.runId);
    assert.equal(planned?.ok, true);
    assert.deepEqual(await fingerprint(f), before);

    const calls: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (input) => {
      calls.push(String(input));
      throw new Error("broker_must_not_be_called");
    };
    try {
      const result = await applyPristineUnknownUsageClose(f.runId, NOW);
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(calls.length, 0);
    } finally {
      globalThis.fetch = original;
    }

    const run = await db.agentRun.findUniqueOrThrow({ where: { id: f.runId } });
    const job = await db.job.findUniqueOrThrow({ where: { id: f.jobId } });
    const bill = await db.taskBill.findUniqueOrThrow({ where: { id: f.billId } });
    const wallet = await db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
    const provenance = await db.runtimeExecutionProvenance.findUniqueOrThrow({ where: { runId: f.runId } });
    assert.equal(run.status, "cancelled");
    assert.equal(run.endedAt?.getTime(), NOW);
    assert.ok(run.billingSettledAt);
    assert.equal(run.startedAt?.getTime(), before.startedAt);
    assert.equal(run.consumedJson, "{}");
    assert.equal(job.status, "cancelled");
    assert.equal(job.endedAt?.getTime(), NOW);
    assert.equal(job.workflowStage, "check");
    assert.equal(JSON.parse(job.workflowMetaJson).falseCompletionGuard, "blocked");
    assert.equal(bill.status, "settled");
    assert.equal(bill.actualFen, 0);
    assert.equal(bill.frozenFen, 0);
    assert.equal(bill.billingAuthority, "usage");
    assert.equal(provenance.state, "pristine");
    assert.equal(wallet.availableFen, 1_000);
    assert.equal(wallet.frozenFen, 80);
    assert.equal(wallet.updatedAt.getTime(), before.walletUpdated);
    assert.equal(await db.walletLedger.count({ where: { billId: f.billId } }), 0);
    assert.equal(await db.subscriptionUsage.count({ where: { refId: f.jobId } }), 0);
    const events = await db.agentRunEvent.findMany({ where: { runId: f.runId }, orderBy: { seq: "asc" } });
    assert.deepEqual(events.map((event) => event.type), ["worker_started", "scientific_remote_dispatch", "execution_outcome_unknown", "cancelled", "usage_settled"]);
    assert.equal(JSON.parse(events[3].payloadJson).reason, "pristine_unknown_usage_cancel");
    assert.equal(JSON.parse(events[4].payloadJson).actualFen, 0);
    assert.equal(await db.agentRunEvent.count({ where: { runId: f.runId, type: "model_ledger_closed" } }), 0);

    const again = await applyPristineUnknownUsageClose(f.runId, NOW);
    assert.equal(again.ok, true);
    assert.equal(again.alreadySettled, true);
    assert.equal(await db.agentRunEvent.count({ where: { runId: f.runId, type: "usage_settled" } }), 1);
    assert.equal((await db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } })).frozenFen, 80);
  });

  it("accepts a terminal unclaimed grant and its pre-claim dispatch binding", async () => {
    const f = await seed();
    await insertTerminalGrant(f);
    await insertBinding(f, "locally-allocated-holder");
    const result = await applyPristineUnknownUsageClose(f.runId, NOW);
    assert.equal(result.ok, true, JSON.stringify(result));
    const grant = await db.agentExecutionGrant.findFirstOrThrow({ where: { runId: f.runId } });
    assert.equal(grant.state, "terminal");
    assert.equal(grant.terminalReason, "cancelled_before_claim");
    assert.equal(grant.executionId, null);
    assert.equal((await db.runtimeExecutionProvenance.findUniqueOrThrow({ where: { runId: f.runId } })).state, "pristine");
    assert.equal((await db.taskBill.findUniqueOrThrow({ where: { id: f.billId } })).actualFen, 0);
    assert.equal((await db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } })).frozenFen, 80);
  });

  it("still requires the broker meter before settling a completed run", async () => {
    const f = await seed();
    await db.agentRun.update({ where: { id: f.runId }, data: { status: "completed", endedAt: new Date(NOW) } });
    await assert.rejects(settleMeasuredRuntimeUsage({ runId: f.runId, jobId: f.jobId }), /model_meter_unconfigured/);
    assert.equal((await db.taskBill.findUniqueOrThrow({ where: { id: f.billId } })).status, "running");
    assert.equal((await db.userWallet.findUniqueOrThrow({ where: { userId: f.userId } })).frozenFen, 80);
    assert.equal((await db.runtimeExecutionProvenance.findUniqueOrThrow({ where: { runId: f.runId } })).state, "pristine");
  });

  it("settles a committed pristine close at 0 when the broker close fails, and still requires the broker otherwise", async () => {
    const previous = {
      close: process.env.BIOGENIUS_A1_MODEL_CLOSE,
      url: process.env.BIOGENIUS_A1_MODEL_BROKER_URL,
      token: process.env.BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN,
    };
    process.env.BIOGENIUS_A1_MODEL_CLOSE = "1";
    process.env.BIOGENIUS_A1_MODEL_BROKER_URL = "http://127.0.0.1:9";
    process.env.BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN = "isolated-model-meter-fixture-token";
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return new Response(null, { status: 503 });
    };
    const restore = () => {
      globalThis.fetch = original;
      if (previous.close === undefined) delete process.env.BIOGENIUS_A1_MODEL_CLOSE;
      else process.env.BIOGENIUS_A1_MODEL_CLOSE = previous.close;
      if (previous.url === undefined) delete process.env.BIOGENIUS_A1_MODEL_BROKER_URL;
      else process.env.BIOGENIUS_A1_MODEL_BROKER_URL = previous.url;
      if (previous.token === undefined) delete process.env.BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN;
      else process.env.BIOGENIUS_A1_BROKER_CONTROLLER_TOKEN = previous.token;
    };
    try {
      const eligible = await seed();
      const walletBefore = (await db.userWallet.findUniqueOrThrow({ where: { userId: eligible.userId } })).frozenFen;
      const result = await applyPristineUnknownUsageClose(eligible.runId, NOW);
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(calls, 0);
      const run = await db.agentRun.findUniqueOrThrow({ where: { id: eligible.runId } });
      const bill = await db.taskBill.findUniqueOrThrow({ where: { id: eligible.billId } });
      assert.equal(run.status, "cancelled");
      assert.ok(run.billingSettledAt);
      assert.equal(bill.status, "settled");
      assert.equal(bill.actualFen, 0);
      assert.equal((await db.userWallet.findUniqueOrThrow({ where: { userId: eligible.userId } })).frozenFen, walletBefore);
      assert.equal(await db.walletLedger.count({ where: { billId: eligible.billId } }), 0);

      const raced = await seed();
      await db.agentRun.update({ where: { id: raced.runId }, data: { status: "cancelled", endedAt: new Date(NOW) } });
      await db.agentRunEvent.create({
        data: {
          id: `ev-cancel-${raced.n}`, runId: raced.runId, seq: 4, type: "cancelled",
          payloadJson: JSON.stringify({ reason: "pristine_unknown_usage_cancel", provenance: "pristine", actualFen: 0 }),
        },
      });
      const callsBeforeRace = calls;
      await Promise.all([
        settleRuntimeUsage({ runId: raced.runId, jobId: raced.jobId, actualFen: 0 }),
        settleMeasuredRuntimeUsage({ runId: raced.runId, jobId: raced.jobId }),
      ]);
      assert.equal(calls, callsBeforeRace);
      const racedBill = await db.taskBill.findUniqueOrThrow({ where: { id: raced.billId } });
      assert.equal(racedBill.status, "settled");
      assert.equal(racedBill.actualFen, 0);
      assert.ok((await db.agentRun.findUniqueOrThrow({ where: { id: raced.runId } })).billingSettledAt);
      assert.equal(await db.agentRunEvent.count({ where: { runId: raced.runId, type: "usage_settled" } }), 1);

      const started = await seed();
      await db.agentRun.update({ where: { id: started.runId }, data: { status: "cancelled", endedAt: new Date(NOW) } });
      await db.agentRunEvent.create({
        data: {
          id: `ev-cancel-${started.n}`, runId: started.runId, seq: 4, type: "cancelled",
          payloadJson: JSON.stringify({ reason: "pristine_unknown_usage_cancel", provenance: "pristine", actualFen: 0 }),
        },
      });
      await db.runtimeExecutionProvenance.update({ where: { runId: started.runId }, data: { state: "started" } });
      await assert.rejects(settleMeasuredRuntimeUsage({ runId: started.runId, jobId: started.jobId }), /model_meter_close_unconfirmed/);
      assert.equal((await db.taskBill.findUniqueOrThrow({ where: { id: started.billId } })).status, "running");
      assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: started.runId } })).billingSettledAt, null);
      assert.equal((await db.runtimeExecutionProvenance.findUniqueOrThrow({ where: { runId: started.runId } })).state, "started");

      const nonzero = await seed();
      await db.agentRun.update({ where: { id: nonzero.runId }, data: { status: "cancelled", endedAt: new Date(NOW) } });
      await db.agentRunEvent.create({
        data: {
          id: `ev-cancel-${nonzero.n}`, runId: nonzero.runId, seq: 4, type: "cancelled",
          payloadJson: JSON.stringify({ reason: "pristine_unknown_usage_cancel", provenance: "pristine", actualFen: 0 }),
        },
      });
      await db.taskBill.update({ where: { id: nonzero.billId }, data: { computeFen: 1 } });
      await assert.rejects(settleMeasuredRuntimeUsage({ runId: nonzero.runId, jobId: nonzero.jobId }), /model_meter_close_unconfirmed/);
      const nonzeroBill = await db.taskBill.findUniqueOrThrow({ where: { id: nonzero.billId } });
      assert.equal(nonzeroBill.status, "running");
      assert.equal(nonzeroBill.actualFen, 0);
      assert.equal(nonzeroBill.computeFen, 1);
      assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: nonzero.runId } })).billingSettledAt, null);
      assert.ok(calls >= 2);
    } finally {
      restore();
    }
  });

  it("refuses every run that misses a required condition and leaves it untouched", async () => {
    await refuse("not_execution_unknown", async (f) => { await db.agentRun.update({ where: { id: f.runId }, data: { status: "running" } }); });
    await refuse("cancel_intent_missing", async (f) => { await db.agentRun.update({ where: { id: f.runId }, data: { cancelRequestedAt: null } }); });
    await refuse("too_young", async (f) => { await db.agentRunEvent.update({ where: { id: `ev-unknown-${f.n}` }, data: { createdAt: new Date(NOW - 60_000) } }); });
    await refuse("dispatch_receipt_missing", async (f) => { await db.agentRunEvent.delete({ where: { id: `ev-dispatch-${f.n}` } }); });
    await refuse("outcome_unknown_missing", async (f) => { await db.agentRunEvent.delete({ where: { id: `ev-unknown-${f.n}` } }); });
    await refuse("provenance_missing", async (f) => { await db.runtimeExecutionProvenance.delete({ where: { runId: f.runId } }); });
    await refuse("provenance_not_pristine", async (f) => { await db.runtimeExecutionProvenance.update({ where: { runId: f.runId }, data: { state: "started" } }); });
    await refuse("lease_live", async (f) => { await db.agentRun.update({ where: { id: f.runId }, data: { workerLeaseToken: "live", workerLeaseUntil: new Date(NOW + 60_000) } }); });
    await refuse("lease_live", async (f) => { await db.job.update({ where: { id: f.jobId }, data: { agentLeaseToken: "live", agentLeaseUntil: new Date(NOW + 60_000) } }); });
    await refuse("lease_live", async (f) => {
      await db.agentModelRegistrationReceipt.create({
        data: {
          receiptId: `receipt-${f.n}`, runId: f.runId, revisionId: f.revisionId, policyHash: "c".repeat(64),
          model: "test", configVersion: 1, receiptToken: "token", payloadJson: "{}",
          issuedAt: new Date(DISPATCH_AT), validUntil: new Date(NOW + 3_600_000), status: "reserved",
          reservedUntil: new Date(NOW + 60_000), workerLeaseToken: "live",
        },
      });
    });
    await refuse("not_usage_authority", async (f) => { await db.taskBill.update({ where: { id: f.billId }, data: { billingAuthority: "local" } }); });
    await refuse("organization_present", async (f) => {
      const job = await db.job.findUniqueOrThrow({ where: { id: f.jobId } });
      const meta = JSON.parse(job.workflowMetaJson) as Record<string, unknown>;
      meta.organizationId = `org-${f.n}`;
      await db.job.update({ where: { id: f.jobId }, data: { workflowMetaJson: JSON.stringify(meta) } });
    });
    await refuse("organization_present", async (f) => {
      await db.organizationUsageReservation.create({
        data: { id: `res-${f.n}`, organizationId: `org-${f.n}`, userId: f.userId, jobId: f.jobId, windowKey: "2026-11-12", timezone: "UTC", reservedFen: 0 },
      });
    });
    await refuse("completion_guard_not_blocked", async (f) => {
      const job = await db.job.findUniqueOrThrow({ where: { id: f.jobId } });
      const meta = JSON.parse(job.workflowMetaJson) as Record<string, unknown>;
      meta.falseCompletionGuard = "passed";
      await db.job.update({ where: { id: f.jobId }, data: { workflowMetaJson: JSON.stringify(meta) } });
    });
    for (const field of ["estimateFen", "frozenFen", "computeFen", "tokenFen", "actualFen"] as const) {
      await refuse("bill_not_zero_usage", async (f) => { await db.taskBill.update({ where: { id: f.billId }, data: { [field]: 1 } }); });
    }
    await refuse("consumed_not_empty", async (f) => { await db.agentRun.update({ where: { id: f.runId }, data: { consumedJson: JSON.stringify({ actualFen: 0 }) } }); });
    await refuse("ledger_present", async (f) => {
      await db.walletLedger.create({
        data: { id: `led-${f.n}`, userId: f.userId, billId: f.billId, kind: "freeze", amountFen: 1, availableAfterFen: 1_000, frozenAfterFen: 80 },
      });
    });
    await refuse("not_a1", async (f) => {
      await db.agentPlanRevision.update({ where: { id: f.revisionId }, data: { planJson: JSON.stringify({ params: { execution: "reviewed-upstream-tool" } }) } });
    });
    await refuse("grant_not_terminal", async (f) => { await insertTerminalGrant(f, { state: "issued", terminalReason: null }); });
    await refuse("grant_execution_started", async (f) => {
      await insertTerminalGrant(f, { state: "claimed", terminalReason: null, executionId: "exec-1", instance: "i", startNonce: "n", epoch: 1n, leaseUntil: BigInt(NOW) });
    });
    await refuse("grant_execution_started", async (f) => { await insertTerminalGrant(f, { executionId: "exec-1" }); });
    await refuse("grant_not_terminal", async (f) => { await insertTerminalGrant(f, { terminalReason: "prestart_fenced" }); });
    await refuse("dispatch_binding_missing", async (f) => { await insertTerminalGrant(f); });
    await refuse("dispatch_without_terminal_grant", async (f) => { await insertBinding(f); });
    await refuse("remote_start_evidence", async (f) => {
      await db.agentToolInvocation.create({ data: { id: `tool-${f.n}`, runId: f.runId, callId: "c", toolName: "tool", argsDigest: "d".repeat(64) } });
    });
    await refuse("remote_start_evidence", async (f) => {
      await db.agentArtifact.create({
        data: { id: `art-${f.n}`, runId: f.runId, ownerUserId: f.userId, projectId: f.projectId, name: "out.txt", uri: "memory://out", sha256: "a".repeat(64) },
      });
    });
    await refuse("remote_start_evidence", async (f) => {
      await insertTerminalGrant(f);
      await insertBinding(f);
      await db.$executeRawUnsafe(
        `INSERT INTO RuntimeExecutionOutcomeReceipt
         (runId,revisionId,dispatchId,seq,terminalStatus,issuedAtMs,rawToken,payloadJson,payloadDigest,keyFingerprint,verifiedAtMs,verification)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        f.runId, f.revisionId, `dispatch-${f.n}`, 1, "cancelled", NOW, "token", "{}", "a".repeat(64), "b".repeat(64), NOW, "signature_authenticated_v1",
      );
    });
    await refuse("funding_decision_present", async (f) => {
      await db.runtimeFundingDecision.create({
        data: {
          runId: f.runId, jobId: f.jobId, userId: f.userId, projectId: f.projectId, epochId: `epoch-${f.n}`,
          kind: "no_funds_close", amountFen: 0n, requestDigest: "a".repeat(64), payloadDigest: "b".repeat(64),
        },
      });
    });
    await refuse("close_evidence_present", async (f) => {
      await db.runtimeBillingCloseEvidence.create({
        data: {
          runId: f.runId, jobId: f.jobId, billId: f.billId, protocol: "dispatch-grant-v1", terminalStatus: "cancelled",
          mode: "settle", actualFen: 0, reason: "synthetic", revisionSetDigest: "a".repeat(64), cleanupDigest: "b".repeat(64),
          fundingAuthority: "local", fundingControlBillId: "", amountSourceDigest: "c".repeat(64), proofDigest: "d".repeat(64),
        },
      });
    });
    await refuse("close_intent_present", async (f) => {
      await db.runtimeBillingCloseIntent.create({
        data: {
          runId: f.runId, jobId: f.jobId, billId: f.billId, authority: "local", controlBillId: "", mode: "settle",
          actualFen: 0, reason: "synthetic", evidenceDigest: "a".repeat(64), payloadDigest: "b".repeat(64), state: "prepared",
        },
      });
    });
    await refuse("job_not_running", async (f) => { await db.job.update({ where: { id: f.jobId }, data: { status: "queued" } }); });
  });

  it("defaults to a dry-run and writes nothing", () => {
    const gate = process.env.BIOGENIUS_A1_GATE;
    const output = execFileSync(process.execPath, [
      resolve("node_modules/tsx/dist/cli.mjs"), "scripts/close-pristine-unknown-usage.ts",
      "--database", process.env.DATABASE_URL!,
    ], { env: { ...process.env, BIOGENIUS_A1_GATE: gate, BIOGENIUS_A1_MODEL_CLOSE: "" }, encoding: "utf8", timeout: 60_000 });
    assert.match(output, /dry-run:/);
    assert.match(output, /No rows were written/);
  });
});
