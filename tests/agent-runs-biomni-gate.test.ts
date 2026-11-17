import { installPrestartFenceFixture } from "./fixtures/prestart-fence-setup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { fundingEpochDigest, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";

/**
 * Biomni gate: P1 (no plan-approval round trip) and P3 (no per-plan tool-call
 * cap). Every case is paired with the frozen behaviour it must NOT change, so
 * the default deployment keeps the old two-step card flow byte for byte.
 *
 * The decisions under test are the real HTTP handlers, the real approval
 * transaction and the real freeze — only the database is an owned temp file.
 */
const fixtureEnvNames = ["NODE_ENV", "BIOGENIUS_TEST_MODE", "BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE", "DATABASE_URL", "BIOGENIUS_A1_GATE"] as const;
const originalFixtureEnv = Object.fromEntries(fixtureEnvNames.map(key => [key, process.env[key]]));
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
const fixtureVerifier: FundingEpochVerifier = async claim => ({ authorized: true, epochId: claim.epochId, protocol: claim.protocol, authority: claim.authority, scopeJson: claim.scopeJson, evidenceDigest: claim.evidenceDigest });
const dbFile = join(mkdtempSync(join(tmpdir(), "biomni-gate-")), "gate.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;

let appPrisma: typeof import("../src/lib/db").prisma;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let createRun: typeof import("../src/app/api/agent-runs/route").POST;
let approvePlan: typeof import("../src/app/api/agent-runs/[id]/plans/[revision]/approve/route").POST;
let cancelRun: typeof import("../src/app/api/agent-runs/[id]/cancel/route").POST;
let startChatRun: typeof import("../src/lib/agent/chat-autostart").startChatRun;
let runMaxToolCalls: typeof import("../src/lib/agent/loop-budget").runMaxToolCalls;
let toolCallBudgetCeiling: typeof import("../src/lib/agent/loop-budget").toolCallBudgetCeiling;
const seedClients: PrismaClient[] = [];

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });
  const migrated = new sqlite.DatabaseSync(dbFile);
  try {
    migrated.exec("BEGIN IMMEDIATE");
    for (const table of ["AgentExecutionGrant", "RuntimeBillingCloseEvidence", "RuntimeBillingCloseIntent", "RuntimeExecutionProvenance", "RuntimeNeverStartedCancelProof", "RuntimeFundingDecision", "RuntimeFundingOrigin", "RuntimeFundingEpoch", "RuntimePrestartFailureFence"]) {
      const count = migrated.prepare(`SELECT count(*) AS n FROM "${table}"`).get();
      assert.equal(Number(count?.n), 0, `refusing to replace nonempty ${table}`);
      migrated.exec(`DROP TABLE "${table}"`);
    }
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_execution_grant.sql"), "utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_closing_seal.sql"), "utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_billing_close_intent.sql"), "utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_execution_provenance.sql"), "utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_never_started_cancel.sql"), "utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_funding_origin.sql"), "utf8"));
    installPrestartFenceFixture(migrated);
    migrated.exec("COMMIT");
  } catch (error) { migrated.exec("ROLLBACK"); throw error; } finally { migrated.close(); }
  setFundingFixtureResolverForTests(async identity => ({ epochId: `fixture-${identity.userId}`, options: { testOnlyVerifier: fixtureVerifier } }));
  ({ prisma: appPrisma } = await import("../src/lib/db"));
  ({ createUserSession } = await import("../src/lib/auth"));
  ({ POST: createRun } = await import("../src/app/api/agent-runs/route"));
  ({ POST: approvePlan } = await import("../src/app/api/agent-runs/[id]/plans/[revision]/approve/route"));
  ({ POST: cancelRun } = await import("../src/app/api/agent-runs/[id]/cancel/route"));
  ({ startChatRun } = await import("../src/lib/agent/chat-autostart"));
  ({ runMaxToolCalls, toolCallBudgetCeiling } = await import("../src/lib/agent/loop-budget"));
});

after(async () => {
  setFundingFixtureResolverForTests(undefined);
  await Promise.all(seedClients.map(client => client.$disconnect()));
  await appPrisma?.$disconnect().catch(() => undefined);
  const fs = await import("node:fs/promises");
  await fs.rm(dbFile, { force: true });
  await fs.rm(`${dbFile}-journal`, { force: true });
  for (const key of fixtureEnvNames) {
    const previous = originalFixtureEnv[key];
    if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
  }
});

let testUser = 0;
async function seed() {
  testUser += 1;
  const db = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  seedClients.push(db);
  const userId = `gate-user-${process.pid}-${testUser}`;
  await db.user.create({ data: { id: userId, nickname: "gate", orgName: "test", phone: `138${String(process.pid).padStart(8, "0").slice(-8)}${testUser}`, wallet: { create: { availableFen: 50000, frozenFen: 0 } } } });
  const project = await db.project.create({ data: { userId, name: "gate test" } });
  const scopeJson = JSON.stringify({ projectId: project.id, userId, version: 1 });
  const evidenceJson = JSON.stringify({ deploymentId: "synthetic-runtime-fixture", inFlightReconciled: true, oldEntrypointsDisabled: true, verificationRecordId: "synthetic-runtime-fixture" });
  const epoch = { epochId: `fixture-${userId}`, protocol: "local-funding-origin-v1" as const, authority: "local" as const, scopeJson, evidenceJson };
  await db.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)", epoch.epochId, epoch.protocol, epoch.authority, scopeJson, evidenceJson, fundingEpochDigest(epoch), "active");
  const plan = await db.analysisPlan.create({ data: {
    userId, projectId: project.id, conversationId: null, pipelineId: "biogenius-v1", status: "locked",
    paramsJson: JSON.stringify({ inputFileIds: [] }), cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1, estimateFen: 0,
  } });
  const token = await createUserSession(userId);
  return { db, userId, projectId: project.id, planId: plan.id, token };
}

const ctx = (id: string, revision = "1") => ({ params: Promise.resolve({ id, revision }) });

function createRequest(input: { token: string; projectId: string; planId: string; idempotencyKey: string }, review?: { expectedInputHash: string; reviewedMaxCostFen: number }) {
  return new Request("http://localhost/api/agent-runs", {
    method: "POST",
    headers: { "x-auth-token": input.token, "content-type": "application/json" },
    body: JSON.stringify({ projectId: input.projectId, planId: input.planId, idempotencyKey: input.idempotencyKey, ...review }),
  });
}

function approveRequest(token: string, budget: unknown, inputHash: string) {
  return new Request("http://localhost/approve", {
    method: "POST",
    headers: { "x-auth-token": token, "content-type": "application/json" },
    body: JSON.stringify({ inputHash, budget }),
  });
}

type CreateBody = {
  run: { id: string; status: string; inputHash: string; budgetJson: string; approvedPlanRevisionId: string | null };
  planRevision: { status: string; budget: { cpuSeconds: number; memoryMb: number; maxToolCalls: number; maxCostFen: number } };
};

async function withGate<T>(mode: "biomni" | "frozen", fn: () => Promise<T>): Promise<T> {
  if (mode === "biomni") process.env.BIOGENIUS_A1_GATE = "biomni";
  else process.env.BIOGENIUS_A1_GATE = "frozen";
  try { return await fn(); } finally {
    if (originalFixtureEnv.BIOGENIUS_A1_GATE === undefined) delete process.env.BIOGENIUS_A1_GATE;
    else process.env.BIOGENIUS_A1_GATE = originalFixtureEnv.BIOGENIUS_A1_GATE;
  }
}

describe("biomni gate: create -> dispatch without a plan card (P1)", () => {
  it("checks reviewed inputs and cost before any write, and keeps review-bound retries unapproved", async () => {
    await withGate("biomni", async () => {
      const { db, userId, projectId, planId, token } = await seed();
      try {
        const { hashPlanInputs } = await import("../src/lib/agent/runtime/store");
        const { runtimeCostCeiling } = await import("../src/lib/agent/runtime/billing");
        const plan = await db.analysisPlan.findUniqueOrThrow({ where: { id: planId } });
        const review = { expectedInputHash: await hashPlanInputs(plan), reviewedMaxCostFen: runtimeCostCeiling(plan) };
        const input = { token, projectId, planId, idempotencyKey: "review-binding-0001" };
        const walletBefore = await db.userWallet.findUniqueOrThrow({ where: { userId } });
        const badReviews = [
          { request: { ...review, expectedInputHash: "0".repeat(64) }, error: "plan_inputs_changed" },
          { request: { ...review, reviewedMaxCostFen: review.reviewedMaxCostFen - 1 }, error: "a1_budget_requires_new_review" },
        ];
        for (const { request, error } of badReviews) {
          const denied = await createRun(createRequest(input, request));
          assert.equal(denied.status, 409);
          assert.equal((await denied.json()).error, error);
        }
        assert.equal(await db.agentRun.count({ where: { planId } }), 0);

        const created = await createRun(createRequest(input, review));
        assert.equal(created.status, 201, await created.clone().text());
        const { run } = await created.json() as CreateBody;
        assert.equal(run.status, "waiting_for_approval");
        const matchingReplay = await createRun(createRequest(input, review));
        assert.equal(matchingReplay.status, 200);
        assert.equal((await matchingReplay.json() as CreateBody).run.id, run.id);

        for (const { request, error } of badReviews) {
          const denied = await createRun(createRequest(input, request));
          assert.equal(denied.status, 409);
          assert.equal((await denied.json()).error, error);
        }
        const unboundReplay = await createRun(createRequest(input));
        assert.equal(unboundReplay.status, 409);
        assert.equal((await unboundReplay.json()).error, "a1_review_requires_explicit_approval");
        assert.equal(await db.agentRun.count({ where: { planId } }), 1);
        assert.equal(await db.job.count({ where: { planId } }), 0);
        assert.equal(await db.taskBill.count({ where: { userId } }), 0);
        assert.equal(await db.agentRunEvent.count({ where: { runId: run.id, type: { in: ["approval_evidence", "plan_approved", "queued"] } } }), 0);
        assert.deepEqual(await db.userWallet.findUniqueOrThrow({ where: { userId } }), walletBefore);
      } finally { await db.$disconnect(); }
    });
  });

  it("queues the run in the same request and freezes the executor tool-call ceiling", async () => {
    await withGate("biomni", async () => {
      const { db, projectId, planId, token } = await seed();
      try {
        assert.equal(runMaxToolCalls(), 500);
        assert.equal(toolCallBudgetCeiling(), 500);
        const response = await createRun(createRequest({ token, projectId, planId, idempotencyKey: "biomni-autostart-0001" }));
        assert.equal(response.status, 201, await response.clone().text());
        const body = await response.clone().json() as CreateBody;
        assert.equal(body.run.status, "queued");
        assert.equal(body.planRevision.status, "approved");
        assert.equal(body.planRevision.budget.maxToolCalls, 500);
        assert.ok(body.run.approvedPlanRevisionId);
        // The approval record still exists: the grant/dispatch authority is a
        // security invariant, not the UX gate that Biomni removes.
        const revision = await db.agentPlanRevision.findFirstOrThrow({ where: { runId: body.run.id } });
        assert.equal(revision.status, "approved");
        assert.equal((JSON.parse(revision.budgetJson) as { maxToolCalls: number }).maxToolCalls, 500);
        const job = await db.job.findFirstOrThrow({ where: { externalId: `agent-runtime:${body.run.id}` }, include: { bill: true } });
        assert.equal(job.status, "queued");
        assert.equal(job.bill?.status, "running");
        assert.equal((await db.analysisPlan.findUniqueOrThrow({ where: { id: planId } })).status, "confirmed");
        const types = (await db.agentRunEvent.findMany({ where: { runId: body.run.id }, orderBy: { seq: "asc" }, select: { type: true } })).map(event => event.type);
        for (const expected of ["plan_review", "approval_evidence", "plan_approved", "queued"]) assert.ok(types.includes(expected), `missing ${expected}`);
      } finally { await db.$disconnect(); }
    });
  });

  it("keeps the frozen card flow: waiting for approval, no freeze, no dispatch", async () => {
    await withGate("frozen", async () => {
      const { db, projectId, planId, token } = await seed();
      try {
        assert.equal(runMaxToolCalls(), 100);
        assert.equal(toolCallBudgetCeiling(), 100);
        const response = await createRun(createRequest({ token, projectId, planId, idempotencyKey: "frozen-autostart-0001" }));
        assert.equal(response.status, 201, await response.clone().text());
        const body = await response.clone().json() as CreateBody;
        assert.equal(body.run.status, "waiting_for_approval");
        assert.equal(body.planRevision.status, "awaiting_approval");
        assert.equal(body.planRevision.budget.maxToolCalls, 100);
        assert.equal(body.run.approvedPlanRevisionId, null);
        assert.equal(await db.job.count({ where: { externalId: `agent-runtime:${body.run.id}` } }), 0);
        assert.equal(await db.agentRunEvent.count({ where: { runId: body.run.id, type: { in: ["approval_evidence", "plan_approved", "queued"] } } }), 0);
        assert.equal((await db.agentPlanRevision.findFirstOrThrow({ where: { runId: body.run.id } })).status, "awaiting_approval");
        assert.equal((await db.analysisPlan.findUniqueOrThrow({ where: { id: planId } })).status, "locked");
      } finally { await db.$disconnect(); }
    });
  });
});

describe("biomni gate: tool-call ceiling (P3)", () => {
  it("keeps frozen approvals rejected above the old 100 ceiling", async () => {
    await withGate("frozen", async () => {
      const { db, projectId, planId, token } = await seed();
      try {
        const created = await createRun(createRequest({ token, projectId, planId, idempotencyKey: "frozen-ceiling-0001" }));
        assert.equal(created.status, 201);
        const body = await created.clone().json() as CreateBody;
        const revision = await db.agentPlanRevision.findFirstOrThrow({ where: { runId: body.run.id } });
        for (const maxToolCalls of [101, 500]) {
          const over = { ...body.planRevision.budget, maxToolCalls };
          // The revision's frozen budget is what the route compares against, so
          // pin it to the value under test instead of the create-time 100.
          await db.agentPlanRevision.update({ where: { id: revision.id }, data: { budgetJson: JSON.stringify(over) } });
          const rejected = await approvePlan(approveRequest(token, over, body.run.inputHash), ctx(body.run.id));
          assert.equal(rejected.status, 409, `maxToolCalls=${maxToolCalls} must not be approvable`);
          assert.equal((await rejected.json() as { error: string }).error, "budget_exceeded");
          assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: body.run.id } })).status, "waiting_for_approval");
          assert.equal(await db.job.count({ where: { externalId: `agent-runtime:${body.run.id}` } }), 0);
        }
        await db.agentPlanRevision.update({ where: { id: revision.id }, data: { budgetJson: JSON.stringify(body.planRevision.budget) } });
        const approved = await approvePlan(approveRequest(token, body.planRevision.budget, body.run.inputHash), ctx(body.run.id));
        assert.equal(approved.status, 200, await approved.clone().text());
      } finally { await db.$disconnect(); }
    });
  });
});

describe("biomni gate: idempotency and cancellation fences", () => {
  it("replays a biomni submission without creating or funding a second run", async () => {
    await withGate("biomni", async () => {
      const { db, userId, projectId, planId, token } = await seed();
      try {
        const request = { token, projectId, planId, idempotencyKey: "biomni-idempotent-0001" };
        const first = await createRun(createRequest(request));
        assert.equal(first.status, 201);
        const firstBody = await first.json() as CreateBody;
        const replay = await createRun(createRequest(request));
        assert.equal(replay.status, 200);
        const replayBody = await replay.json() as { run: { id: string; status: string }; idempotentReplay: boolean };
        assert.equal(replayBody.idempotentReplay, true);
        assert.equal(replayBody.run.id, firstBody.run.id);
        assert.equal(replayBody.run.status, "queued");
        assert.equal(await db.agentRun.count({ where: { userId } }), 1);
        assert.equal(await db.job.count({ where: { externalId: `agent-runtime:${firstBody.run.id}` } }), 1);
        const job = await db.job.findFirstOrThrow({ where: { externalId: `agent-runtime:${firstBody.run.id}` } });
        assert.equal(await db.taskBill.count({ where: { jobId: job.id } }), 1);
      } finally { await db.$disconnect(); }
    });
  });

  it("honours cancellation on a biomni-queued run and never re-dispatches it", async () => {
    await withGate("biomni", async () => {
      const { db, userId, projectId, planId, token } = await seed();
      try {
        const request = { token, projectId, planId, idempotencyKey: "biomni-cancel-0001" };
        const created = await createRun(createRequest(request));
        const body = await created.json() as CreateBody;
        const cancelled = await cancelRun(new Request("http://localhost/cancel", { method: "POST", headers: { "x-auth-token": token } }), ctx(body.run.id));
        assert.equal(cancelled.status, 200, await cancelled.clone().text());
        const run = await db.agentRun.findUniqueOrThrow({ where: { id: body.run.id } });
        // Whatever path the ledger takes (immediate close, or a durable
        // cancellation request the worker must honour), the marker is the
        // invariant: it is what keeps a queued run out of the claim set.
        assert.ok(run.cancelRequestedAt, "cancellation marker must be durable");
        assert.ok(["queued", "cancelled", "cancelling"].includes(run.status));
        assert.notEqual(run.status, "running");
        const replay = await createRun(createRequest(request));
        assert.equal(replay.status, 200);
        const replayBody = await replay.json() as { run: { id: string; status: string } };
        assert.equal(replayBody.run.id, body.run.id);
        const afterReplay = await db.agentRun.findUniqueOrThrow({ where: { id: body.run.id } });
        assert.ok(afterReplay.cancelRequestedAt);
        assert.notEqual(afterReplay.status, "running");
        assert.equal(await db.agentRun.count({ where: { userId } }), 1);
      } finally { await db.$disconnect(); }
    });
  });
});

describe("biomni gate: chat start on the run a turn already drafted", () => {
  it("approves the run a crashed turn left waiting, then dispatches it", async () => {
    const { db, userId, projectId, planId, token } = await seed();
    try {
      // The run is created under the frozen gate so it is still unapproved; the
      // next turn speaks 「开始执行」 under the biomni gate.
      process.env.BIOGENIUS_A1_GATE = "frozen";
      const created = await createRun(createRequest({ token, projectId, planId, idempotencyKey: "biomni-chat-recover-0001" }));
      const body = await created.json() as CreateBody;
      assert.equal(body.run.status, "waiting_for_approval");
      process.env.BIOGENIUS_A1_GATE = "biomni";
      const outcome = await startChatRun({
        runId: body.run.id, userId,
        req: new Request("http://localhost/api/chat", { method: "POST", headers: { "x-auth-token": token } }),
      });
      assert.equal(outcome.ok, true, outcome.reason);
      assert.equal(outcome.runId, body.run.id);
      assert.equal(outcome.status, "queued");
      assert.equal(await db.agentRun.count({ where: { planId } }), 1);
      assert.equal(await db.job.count({ where: { externalId: `agent-runtime:${body.run.id}` } }), 1);
    } finally {
      if (originalFixtureEnv.BIOGENIUS_A1_GATE === undefined) delete process.env.BIOGENIUS_A1_GATE;
      else process.env.BIOGENIUS_A1_GATE = originalFixtureEnv.BIOGENIUS_A1_GATE;
      await db.$disconnect();
    }
  });

  it("never auto-approves a submission that asked for an explicit review", async () => {
    await withGate("frozen", async () => {
      const { db, userId, projectId, planId, token } = await seed();
      try {
        const { hashPlanInputs } = await import("../src/lib/agent/runtime/store");
        const { runtimeCostCeiling } = await import("../src/lib/agent/runtime/billing");
        const plan = await db.analysisPlan.findUniqueOrThrow({ where: { id: planId } });
        const review = { expectedInputHash: await hashPlanInputs(plan), reviewedMaxCostFen: runtimeCostCeiling(plan) };
        const created = await createRun(createRequest({ token, projectId, planId, idempotencyKey: "frozen-chat-recover-0001" }, review));
        const body = await created.json() as CreateBody;
        assert.equal(body.run.status, "waiting_for_approval");
        // A review-bound submission is the one shape the chat path must not push
        // through: the reviewed hash is a human promise, not a turn by-product.
        const outcome = await startChatRun({
          runId: body.run.id, userId,
          req: new Request("http://localhost/api/chat", { method: "POST", headers: { "x-auth-token": token } }),
        });
        assert.equal(outcome.ok, false);
        assert.match(outcome.reason ?? "", /提交未成功/);
        assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: body.run.id } })).status, "waiting_for_approval");
        assert.equal(await db.job.count({ where: { externalId: `agent-runtime:${body.run.id}` } }), 0);
      } finally { await db.$disconnect(); }
    });
  });

  it("never dispatches a run the user cancelled", async () => {
    await withGate("frozen", async () => {
      const { db, userId, projectId, planId, token } = await seed();
      try {
        const created = await createRun(createRequest({ token, projectId, planId, idempotencyKey: "biomni-chat-cancelled-0001" }));
        const body = await created.json() as CreateBody;
        assert.equal(body.run.status, "waiting_for_approval");
        const cancelled = await cancelRun(new Request("http://localhost/cancel", { method: "POST", headers: { "x-auth-token": token } }), ctx(body.run.id));
        assert.equal(cancelled.status, 200);
        const outcome = await startChatRun({
          runId: body.run.id, userId,
          req: new Request("http://localhost/api/chat", { method: "POST", headers: { "x-auth-token": token } }),
        });
        // Whatever the ledger did with the cancellation (immediate close, or a
        // durable request the worker must honour), the run must not come back.
        assert.equal(outcome.ok, false);
        const after = await db.agentRun.findUniqueOrThrow({ where: { id: body.run.id } });
        assert.notEqual(after.status, "queued");
        assert.equal(await db.job.count({ where: { externalId: `agent-runtime:${body.run.id}` } }), 0);
      } finally { await db.$disconnect(); }
    });
  });
});
