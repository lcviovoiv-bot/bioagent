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
const fixtureEnvNames = ["NODE_ENV", "BIOMNI_TEST_MODE", "BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE", "DATABASE_URL", "BIOMNI_A1_GATE"] as const;
const originalFixtureEnv = Object.fromEntries(fixtureEnvNames.map(key => [key, process.env[key]]));
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
// Approval / freeze / lease scenarios need the frozen gate (default is biomni).
process.env.BIOMNI_A1_GATE = "frozen";
// Approval is fail-closed on a *configured* isolated worker: the approval route
// refuses to freeze credits for a plan that no worker could take. So every case
// here starts from a valid (never contacted) configuration; the cases that are
// about an unconfigured worker withdraw it themselves, after approval.
process.env.BIOMNI_A1_WORKER_URL ||= "http://127.0.0.1:9";
process.env.BIOMNI_A1_WORKER_TOKEN ||= "isolated-test-worker-token-not-a-real-secret";
// This verifier applies only to the newly owned fixture database. It is not
// evidence of a production funding epoch or a drained legacy control service.
const fixtureVerifier: FundingEpochVerifier = async claim => ({authorized:true,epochId:claim.epochId,protocol:claim.protocol,authority:claim.authority,scopeJson:claim.scopeJson,evidenceDigest:claim.evidenceDigest});
const dbFile = join(mkdtempSync(join(tmpdir(), "biomni-runtime-")), "runtime.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = dbUrl;

let appPrisma: typeof import("../src/lib/db").prisma;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let createRun: typeof import("./support/park-run").createParkedRun;
let listRuns: typeof import("../src/app/api/agent-runs/route").GET;
let getRun: typeof import("../src/app/api/agent-runs/[id]/route").GET;
let approvePlan: typeof import("../src/lib/agent/runtime/approve-and-dispatch").approveAndDispatchRun;
let cancelRun: typeof import("../src/app/api/agent-runs/[id]/cancel/route").POST;
let streamEvents: typeof import("../src/app/api/agent-runs/[id]/events/route").GET;
let runAgentWorker: typeof import("../services/biomni-worker/worker").runAgentWorker;
let agentRuntimeAdapter: typeof import("../src/lib/hpc/agent-runtime").agentRuntimeAdapter;
const seedClients: PrismaClient[] = [];

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });
  // This is the newly owned test DB, before any test data exists. Prisma cannot
  // express the canonical CHECK constraints or unique-index readiness contract.
  const migrated = new sqlite.DatabaseSync(dbFile);
  try {
    migrated.exec("BEGIN IMMEDIATE");
    for (const table of ["AgentExecutionGrant", "RuntimeBillingCloseEvidence", "RuntimeBillingCloseIntent", "RuntimeExecutionProvenance", "RuntimeNeverStartedCancelProof", "RuntimeFundingDecision", "RuntimeFundingOrigin", "RuntimeFundingEpoch", "RuntimePrestartFailureFence"]) {
      const count = migrated.prepare(`SELECT count(*) AS n FROM "${table}"`).get();
      assert.equal(Number(count?.n),0,`refusing to replace nonempty ${table}`);
      migrated.exec(`DROP TABLE "${table}"`);
    }
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_execution_grant.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_closing_seal.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_billing_close_intent.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_execution_provenance.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_never_started_cancel.sql"),"utf8"));
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_runtime_funding_origin.sql"),"utf8"));
    installPrestartFenceFixture(migrated);
    migrated.exec("COMMIT");
  } catch (error) { migrated.exec("ROLLBACK"); throw error; } finally { migrated.close(); }
  setFundingFixtureResolverForTests(async identity => ({epochId:`fixture-${identity.userId}`,options:{testOnlyVerifier:fixtureVerifier}}));
  // The application client captures DATABASE_URL on import. Import only after
  // the isolated database has been configured, even when the parent process
  // starts with a different DATABASE_URL (as on CI and Tianhe).
  ({ prisma: appPrisma } = await import("../src/lib/db"));
  ({ createUserSession } = await import("../src/lib/auth"));
  ({ createParkedRun: createRun } = await import("./support/park-run"));
  ({ GET: listRuns } = await import("../src/app/api/agent-runs/route"));
  ({ GET: getRun } = await import("../src/app/api/agent-runs/[id]/route"));
  ({ approveAndDispatchRun: approvePlan } = await import("../src/lib/agent/runtime/approve-and-dispatch"));
  ({ POST: cancelRun } = await import("../src/app/api/agent-runs/[id]/cancel/route"));
  ({ GET: streamEvents } = await import("../src/app/api/agent-runs/[id]/events/route"));
  ({ runAgentWorker } = await import("../services/biomni-worker/worker"));
  ({ agentRuntimeAdapter } = await import("../src/lib/hpc/agent-runtime"));
  const location = await appPrisma.$queryRawUnsafe<Array<{ file: string }>>("PRAGMA database_list");
  assert.equal(resolve(location[0].file), resolve(dbFile), "application client must use the isolated test database");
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
async function seed(params: Record<string, unknown> = {}) {
  testUser += 1;
  const db = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  seedClients.push(db);
  const userId = `runtime-user-${process.pid}-${testUser}`;
  await db.user.create({ data: { id: userId, nickname: "runtime", orgName: "test", phone: `139${String(process.pid).padStart(8, "0").slice(-8)}${testUser}`, wallet: { create: { availableFen: 50000, frozenFen: 0 } } } });
  const project = await db.project.create({ data: { userId, name: "runtime test" } });
  const scopeJson = JSON.stringify({projectId:project.id,userId,version:1});
  const evidenceJson = JSON.stringify({deploymentId:"synthetic-runtime-fixture",inFlightReconciled:true,oldEntrypointsDisabled:true,verificationRecordId:"synthetic-runtime-fixture"});
  const epoch = {epochId:`fixture-${userId}`,protocol:"local-funding-origin-v1" as const,authority:"local" as const,scopeJson,evidenceJson};
  await db.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)",epoch.epochId,epoch.protocol,epoch.authority,scopeJson,evidenceJson,fundingEpochDigest(epoch),"active");
  // The plan layer is retired (S4): RunSpec is sealed in AgentPlanRevision.planJson.
  const plan = { id: `rs_${crypto.randomUUID().replace(/-/g, "")}`, userId, projectId: project.id, pipelineId: "biomni-v1", paramsJson: JSON.stringify({ inputFileIds: [], ...params }), cpus: 2, memMb: 1024, timeSec: 30, sampleCount: 1 };
  const token = await createUserSession(userId);
  return { db, userId, projectId: project.id, plan, token };
}

const ctx = (id: string, revision = "1") => ({ params: Promise.resolve({ id, revision }) });

/**
 * Approval is the step that freezes credits, snapshots the model/execution
 * policy and creates the billing job. It refuses to run without both operator
 * policies, so any case that wants an approved run has to seed them first.
 */
async function seedRuntimePolicies(db: PrismaClient) {
  const existingModel = await db.platformConfig.findFirst({ where: { namespace: "model-routing", key: "a1-platform-model-policy" }, select: { id: true } });
  if (!existingModel) {
    await db.platformConfig.create({ data: { namespace: "model-routing", key: "a1-platform-model-policy", version: 1, updatedByAdminId: "runtime-test-admin",
      valueJson: JSON.stringify({ enabled: true, model: "deepseek-chat", rateVersion: "v1", rateSource: "operator",
        inputMicrofenPerMillion: 10, outputMicrofenPerMillion: 20, promptValidatorId: "bound-v1",
        contextSource: "operator", validUntil: "2099-01-01T00:00:00.000Z", maxCostMicrofen: 100_000,
        maxRequests: 8, maxPromptTokens: 40_000, maxCompletionTokens: 4_000 }) } });
  }
  const existingExecution = await db.platformConfig.findFirst({ where: { namespace: "a1-execution", key: "docker-policy" }, select: { id: true } });
  if (!existingExecution) {
    await db.platformConfig.create({ data: { namespace: "a1-execution", key: "docker-policy", version: 1, updatedByAdminId: "runtime-test-admin",
      valueJson: JSON.stringify({ schema: 1, executorSelector: "a1-broker-docker-v1", policyVersion: "a1-docker-policy-candidate-v1",
        outputPolicyVersion: "a1-output-policy-candidate-v1", image: `fixture.invalid/a1@sha256:${"a".repeat(64)}`,
        resources: { total_memory_mib: 1024, controller_memory_mib: 128, payload_memory_mib: 896,
          total_cpu_millis: 2000, controller_cpu_millis: 100, payload_cpu_millis: 1900,
          cumulative_cpu_millis: 60000, pids: 64, scratch_mib: 64, wall_seconds: 30 } }) } });
  }
}

/** Approve revision 1 of a run created through `POST /api/runs`. */
async function approveCreatedRun(token: string, created: { run: { id: string; inputHash: string }; planRevision: { budget: unknown } }) {
  const approved = await approvePlan(new Request("http://localhost/approve", {
    method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
    body: JSON.stringify({ inputHash: created.run.inputHash, budget: created.planRevision.budget }),
  }), ctx(created.run.id));
  assert.equal(approved.status, 200, await approved.clone().text());
}

it("defers Biomni settlement until the broker meter is ready, then records it once", async (t) => {
  const { createServer } = await import("node:http");
  const { workOneAgentRun } = await import("../services/biomni-worker/worker");
  const { reconcileRuntimeBilling } = await import("../src/lib/agent/runtime/billing");
  const keys = [
    "BIOMNI_A1_GATE", "BIOMNI_A1_MODEL_CLOSE", "BIOMNI_A1_MODEL_BROKER_URL", "BIOMNI_A1_BROKER_CONTROLLER_TOKEN",
    "BIOMNI_A1_WORKER_URL", "BIOMNI_A1_WORKER_TOKEN", "BIOMNI_A1_REGISTRATION_AUTO_ISSUE",
    "BIOMNI_A1_MODEL_REGISTRATION_SECRET", "BIOMNI_A1_MODEL_REGISTRATION_REVOKED_IDS",
  ] as const;
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  let brokerState: "close_unavailable" | "usage_unavailable" | "not_ready" | "wrong_binding" | "ready" = "close_unavailable";
  let closeCalls = 0;
  const broker = createServer((request, response) => {
    if (request.method === "POST" && request.url?.endsWith("/close")) {
      closeCalls += 1;
      response.writeHead(brokerState === "close_unavailable" ? 503 : 200).end();
      return;
    }
    if (request.method === "GET" && request.url?.endsWith("/usage")) {
      if (brokerState === "close_unavailable" || brokerState === "usage_unavailable") {
        response.writeHead(503).end();
        return;
      }
      response.setHeader("Content-Type", "application/json");
      const [, , , runId, , revision] = request.url.split("/");
      response.end(JSON.stringify({
        schema: 1, runId: brokerState === "wrong_binding" ? "another-run" : runId, revision,
        model: "synthetic", committedCostMicrofen: 41_001, reservedCostMicrofen: 0,
        runClosed: true, reconciliationReady: brokerState !== "not_ready", calls: 1,
      }));
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>(resolve => broker.listen(0, "127.0.0.1", resolve));
  const { db, projectId, plan, token } = await seed({ execution: "a1" });
  const fixtureAdmin = "billing-broker-test-admin";
  try {
    process.env.BIOMNI_A1_GATE = "biomni";
    process.env.BIOMNI_A1_MODEL_CLOSE = "1";
    process.env.BIOMNI_A1_MODEL_BROKER_URL = `http://127.0.0.1:${(broker.address() as { port: number }).port}`;
    process.env.BIOMNI_A1_BROKER_CONTROLLER_TOKEN = "isolated-model-meter-fixture-token";
    process.env.BIOMNI_A1_WORKER_URL = process.env.BIOMNI_A1_MODEL_BROKER_URL;
    process.env.BIOMNI_A1_WORKER_TOKEN = "synthetic-worker-token".repeat(3);
    process.env.BIOMNI_A1_REGISTRATION_AUTO_ISSUE = "1";
    process.env.BIOMNI_A1_MODEL_REGISTRATION_SECRET = "synthetic-registration-secret".repeat(3);
    process.env.BIOMNI_A1_MODEL_REGISTRATION_REVOKED_IDS = "unrelated";
    await db.platformConfig.createMany({ data: [
      { namespace: "model-routing", key: "a1-platform-model-policy", version: 1, updatedByAdminId: fixtureAdmin,
        valueJson: JSON.stringify({
          enabled: true, model: "deepseek-chat", rateVersion: "v1", rateSource: "operator",
          inputMicrofenPerMillion: 10, outputMicrofenPerMillion: 20, promptValidatorId: "bound-v1",
          contextSource: "operator", validUntil: "2099-01-01T00:00:00.000Z", maxCostMicrofen: 100_000,
          maxRequests: 2, maxPromptTokens: 1000, maxCompletionTokens: 100,
        }) },
      { namespace: "a1-execution", key: "docker-policy", version: 1, updatedByAdminId: fixtureAdmin,
        valueJson: JSON.stringify({
          schema: 1, executorSelector: "a1-broker-docker-v1", policyVersion: "a1-docker-policy-candidate-v1",
          outputPolicyVersion: "a1-output-policy-candidate-v1", image: `fixture.invalid/a1@sha256:${"a".repeat(64)}`,
          resources: { total_memory_mib: 1024, controller_memory_mib: 128, payload_memory_mib: 896,
            total_cpu_millis: 2000, controller_cpu_millis: 100, payload_cpu_millis: 1900,
            cumulative_cpu_millis: 60000, pids: 64, scratch_mib: 64, wall_seconds: 30 },
        }) },
    ] });
    const response = await createRun(new Request("http://localhost/api/runs", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ pipelineId: plan.pipelineId, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, params: { ...JSON.parse(plan.paramsJson), execution: "a1" }, idempotencyKey: "synthetic-model-meter" }),
    }));
    const { run, planRevision } = await response.json();
    assert.equal(response.status, 201, JSON.stringify({ run, planRevision }));
    // A direct `POST /api/runs` submission is sealed awaiting approval by
    // design: Biomni has no plan object, and approval is the call that freezes
    // credits and creates the billing job. The chat path is the only one that
    // may auto-approve, because there the turn itself is the approval.
    assert.equal(planRevision.status, "awaiting_approval");
    const approval = await approvePlan(new Request("http://localhost/approve", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ inputHash: run.inputHash, budget: planRevision.budget }),
    }), ctx(run.id));
    assert.equal(approval.status, 200, await approval.clone().text());
    assert.equal((await db.agentPlanRevision.findFirstOrThrow({ where: { runId: run.id } })).status, "approved");
    // The job and its bill are created by the approval (that is the step that
    // freezes credits), so the submitted response cannot carry them yet.
    const approvedRun = await db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.ok(approvedRun.billingJobId);
    const jobId: string = approvedRun.billingJobId;
    assert.equal(JSON.parse((await db.job.findUniqueOrThrow({ where: { id: jobId } })).workflowMetaJson).runtimeModelMeter, "broker");

    const readRun = () => db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    const readBill = () => db.taskBill.findUniqueOrThrow({ where: { jobId } });
    const subscription = () => db.subscriptionUsage.findMany({ where: { kind: "run", refId: jobId } });
    const assertPending = async () => {
      assert.equal((await readRun()).status, "completed");
      assert.equal((await readRun()).billingSettledAt, null);
      assert.equal((await readBill()).status, "running");
      assert.equal((await subscription()).length, 0);
    };
    let adapterCalls = 0;
    assert.equal(await workOneAgentRun(async () => {
      adapterCalls += 1;
      return { text: "synthetic completion", artifacts: [] };
    }), true);
    await assertPending();
    assert.equal(closeCalls, 1);

    process.env.BIOMNI_A1_MODEL_CLOSE = "0";
    await reconcileRuntimeBilling();
    await assertPending();
    assert.equal(closeCalls, 1);
    process.env.BIOMNI_A1_MODEL_CLOSE = "1";
    for (const state of ["usage_unavailable", "not_ready", "wrong_binding"] as const) {
      brokerState = state;
      await reconcileRuntimeBilling();
      await assertPending();
    }
    brokerState = "ready";
    const beforeMissingBill = closeCalls;
    const pendingBill = await db.taskBill.delete({ where: { jobId } });
    await reconcileRuntimeBilling();
    assert.equal((await readRun()).billingSettledAt, null);
    assert.equal(await db.taskBill.count({ where: { jobId } }), 0);
    assert.equal(closeCalls, beforeMissingBill);
    await db.taskBill.create({ data: pendingBill });
    await reconcileRuntimeBilling();
    const callsAtSettlement = closeCalls;
    await reconcileRuntimeBilling();

    const settled = await readRun();
    const bill = await readBill();
    assert.equal(adapterCalls, 1);
    assert.ok(settled.billingSettledAt);
    assert.equal(settled.consumedJson, "{}");
    assert.equal(bill.status, "settled");
    assert.equal(bill.actualFen, 42);
    assert.deepEqual((await subscription()).map(row => row.fenEquivalent), [42]);
    assert.equal(closeCalls, callsAtSettlement);
    const events = await db.agentRunEvent.findMany({
      where: { runId: run.id, type: { in: ["model_ledger_closed", "usage_settled"] } }, orderBy: { seq: "asc" },
    });
    assert.deepEqual(events.map(event => event.type), ["model_ledger_closed", "usage_settled"]);
    assert.equal(JSON.parse(events[0].payloadJson).usage.committedCostMicrofen, 41_001);
    assert.equal(JSON.parse(events[1].payloadJson).actualFen, 42);

    const second = await seed({ execution: "a1" });
    const nextResponse = await createRun(new Request("http://localhost/api/runs", {
      method: "POST", headers: { "x-auth-token": second.token, "content-type": "application/json" },
      body: JSON.stringify({ pipelineId: second.plan.pipelineId, cpus: second.plan.cpus, memMb: second.plan.memMb, timeSec: second.plan.timeSec, params: { ...JSON.parse(second.plan.paramsJson), execution: "a1" }, idempotencyKey: "synthetic-model-with-components" }),
    }));
    assert.equal(nextResponse.status, 201);
    const nextCreated = await nextResponse.json() as { run: { id: string; inputHash: string }; planRevision: { budget: unknown } };
    await approveCreatedRun(second.token, nextCreated);
    const nextRun = await db.agentRun.findUniqueOrThrow({ where: { id: nextCreated.run.id } });
    assert.ok(nextRun.billingJobId);
    await db.taskBill.update({ where: { jobId: nextRun.billingJobId }, data: { tokenFen: 19, computeFen: 7 } });
    assert.equal(await workOneAgentRun(async () => ({ text: "synthetic completion", artifacts: [] })), true);
    await reconcileRuntimeBilling();
    assert.equal((await db.taskBill.findUniqueOrThrow({ where: { jobId: nextRun.billingJobId } })).actualFen, 49);
    assert.equal(await db.agentRunEvent.count({ where: { runId: nextRun.id, type: "model_ledger_usage_diff" } }), 0);

    const local = await seed({ biomniTool: "synthetic-test-marker" });
    const localResponse = await createRun(new Request("http://localhost/api/runs", {
      method: "POST", headers: { "x-auth-token": local.token, "content-type": "application/json" },
      body: JSON.stringify({ pipelineId: local.plan.pipelineId, cpus: local.plan.cpus, memMb: local.plan.memMb, timeSec: local.plan.timeSec, params: { ...JSON.parse(local.plan.paramsJson), execution: "a1" }, idempotencyKey: "non-broker-run" }),
    }));
    assert.equal(localResponse.status, 201);
    const localCreated = await localResponse.json() as { run: { id: string; inputHash: string }; planRevision: { budget: unknown } };
    await approveCreatedRun(local.token, localCreated);
    const localRun = await db.agentRun.findUniqueOrThrow({ where: { id: localCreated.run.id } });
    assert.ok(localRun.billingJobId);
    const beforeLocal = closeCalls;
    assert.equal(await workOneAgentRun(async () => ({ text: "synthetic completion", artifacts: [] })), true);
    // Under usage authority every `execution: "a1"` run is broker-metered, even
    // when it names an in-process tool (billing.ts derives the meter from the
    // execution, not from the tool). It therefore settles from the mirror and
    // owes one close, instead of settling at zero as the pre-approval-era
    // expectation assumed.
    assert.equal((await db.taskBill.findUniqueOrThrow({ where: { jobId: localRun.billingJobId } })).actualFen, 42);
    assert.ok((await db.agentRun.findUniqueOrThrow({ where: { id: localRun.id } })).billingSettledAt);
    assert.equal(closeCalls, beforeLocal + 1);

    for (const mirror of ["missing", "wrong authority"] as const) {
      await t.test(`terminal worker leaves a ${mirror} usage mirror pending without closing the broker`, async () => {
        const fixture = await seed({ execution: "a1" });
        const created = await createRun(new Request("http://localhost/api/runs", {
          method: "POST", headers: { "x-auth-token": fixture.token, "content-type": "application/json" },
          body: JSON.stringify({ pipelineId: fixture.plan.pipelineId, cpus: fixture.plan.cpus, memMb: fixture.plan.memMb, timeSec: fixture.plan.timeSec, params: { ...JSON.parse(fixture.plan.paramsJson), execution: "a1" }, idempotencyKey: `terminal-mirror-${mirror}` }),
        }));
        assert.equal(created.status, 201);
        const terminalCreated = await created.json() as { run: { id: string; inputHash: string }; planRevision: { budget: unknown } };
        await approveCreatedRun(fixture.token, terminalCreated);
        const terminalRun = await db.agentRun.findUniqueOrThrow({ where: { id: terminalCreated.run.id } });
        assert.ok(terminalRun.billingJobId);
        const terminalJobId: string = terminalRun.billingJobId;
        const billWhere = { jobId: terminalJobId };
        const callsBeforeTerminal = closeCalls;
        assert.equal(await workOneAgentRun(async () => {
          // The lease and funding were validated before the injected adapter ran.
          if (mirror === "missing") await db.taskBill.delete({ where: billWhere });
          else await db.taskBill.update({ where: billWhere, data: { billingAuthority: "local" } });
          return { text: "synthetic completion", artifacts: [] };
        }), true);
        const pending = await db.agentRun.findUniqueOrThrow({ where: { id: terminalRun.id } });
        assert.equal(pending.status, "completed");
        assert.equal(pending.billingSettledAt, null);
        assert.equal(closeCalls, callsBeforeTerminal);
        assert.equal(await db.agentRunEvent.count({
          where: { runId: terminalRun.id, type: { in: ["model_ledger_closed", "usage_settled"] } },
        }), 0);
      });
    }
  } finally {
    await db.platformConfig.deleteMany({ where: { updatedByAdminId: fixtureAdmin } });
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    broker.closeAllConnections();
    await new Promise<void>(resolve => broker.close(() => resolve()));
  }
});

it("real worker still calls model close after billing or pending-observation failure", async()=>{
  const {createServer}=await import('node:http');
  const posts:string[]=[];
  const server=createServer((req,res)=>{
    if(req.method==='POST' && req.url?.endsWith('/close')) {posts.push(req.url);res.writeHead(200,{'content-type':'application/json'}).end('{"closed":true}');}
    else res.writeHead(503).end();
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const names=['BIOMNI_A1_MODEL_CLOSE','BIOMNI_A1_MODEL_BROKER_URL','BIOMNI_A1_BROKER_CONTROLLER_TOKEN','BIOMNI_A1_WORKER_URL','BIOMNI_A1_WORKER_TOKEN'] as const;
  const previous=Object.fromEntries(names.map(k=>[k,process.env[k]]));
  process.env.BIOMNI_A1_MODEL_CLOSE='1';
  process.env.BIOMNI_A1_MODEL_BROKER_URL=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
  process.env.BIOMNI_A1_BROKER_CONTROLLER_TOKEN='isolated-test-controller-token-not-a-real-secret';
  try {
    for(const observerFails of [false,true]) {
      const {db,projectId,plan,token}=await seed();
      await seedRuntimePolicies(db);
      // Each iteration withdraws the worker after approval; put it back first.
      process.env.BIOMNI_A1_WORKER_URL=previous.BIOMNI_A1_WORKER_URL!;
      process.env.BIOMNI_A1_WORKER_TOKEN=previous.BIOMNI_A1_WORKER_TOKEN!;
      const response=await createRun(new Request('http://localhost/api/runs',{method:'POST',headers:{'x-auth-token':token,'content-type':'application/json'},body:JSON.stringify({pipelineId:plan.pipelineId,cpus:plan.cpus,memMb:plan.memMb,timeSec:plan.timeSec,params:{...JSON.parse(plan.paramsJson),execution:'a1'},idempotencyKey:`terminal-model-close-${observerFails}`})}));
      assert.equal(response.status,201);
      const {run,planRevision}=await response.json();
      const approved=await approvePlan(new Request('http://localhost/approve',{method:'POST',headers:{'x-auth-token':token,'content-type':'application/json'},body:JSON.stringify({inputHash:run.inputHash,budget:planRevision.budget})}),ctx(run.id));
      assert.equal(approved.status,200,await approved.clone().text());
      delete process.env.BIOMNI_A1_WORKER_URL;delete process.env.BIOMNI_A1_WORKER_TOKEN;
      if(observerFails)await db.$executeRawUnsafe("CREATE TRIGGER fail_pending_observation BEFORE INSERT ON AgentRunEvent WHEN NEW.type='billing_close_pending' BEGIN SELECT RAISE(ABORT,'test_observer_failure'); END");
      try {
        assert.equal(await runAgentWorker({once:true}),true);
        const row=await db.agentRun.findUniqueOrThrow({where:{id:run.id}});
        assert.equal(row.status,'failed');
        // Which refusal comes first is an execution-environment detail: an
        // unregistered metered model is checked before the adapter, and both are
        // pre-execution configuration refusals. What this test guards is that the
        // terminal failure still settles nothing and still closes the model once.
        assert.ok(['a1_adapter_unconfigured','a1_model_registration_unconfirmed'].includes(row.errorCode!),`unexpected ${row.errorCode}`);
        assert.equal(row.billingSettledAt,null);
        const bill=await db.taskBill.findUniqueOrThrow({where:{jobId:row.billingJobId!}});
        assert.equal(bill.status,'running');assert.ok(bill.frozenFen>0);
        assert.equal((await db.userWallet.findUniqueOrThrow({where:{userId:row.userId}})).frozenFen,bill.frozenFen);
        assert.equal(await db.walletLedger.count({where:{billId:bill.id,kind:{in:['settle','forfeit']}}}),0);
        assert.equal(posts.filter(p=>p===`/v1/approved-runs/${run.id}/revisions/1/close`).length,1);
        const event=await db.agentRunEvent.findFirstOrThrow({where:{runId:run.id,type:'model_ledger_closed'}});
        assert.equal(JSON.parse(event.payloadJson).closed,true);
        assert.equal(await db.agentRunEvent.count({where:{runId:run.id,type:'billing_close_pending'}}),observerFails?0:1);
      }finally{if(observerFails)await db.$executeRawUnsafe('DROP TRIGGER fail_pending_observation');await db.$disconnect();}
    }
  }finally{
    for(const k of names){if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];}
    server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
});

describe("persistent Agent runtime API and worker", () => {
  it("rejects an older awaiting revision without approving or funding it", async () => {
    const { db, projectId, plan, token } = await seed();
    const other = await seed();
    await seedRuntimePolicies(db);
    const created = await createRun(new Request("http://localhost/api/runs", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ pipelineId: plan.pipelineId, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, params: { ...JSON.parse(plan.paramsJson), execution: "a1" }, idempotencyKey: "runtime-old-revision-0001" }),
    }));
    assert.equal(created.status, 201);
    const { run, planRevision } = await created.json() as { run: { id: string; inputHash: string }; planRevision: { budget: unknown } };
    const old = await db.agentPlanRevision.findFirstOrThrow({ where: { runId: run.id, revision: 1 } });
    // No revision-creation endpoint exists yet: seed a newer snapshot to test
    // the guard against an older snapshot that remains awaiting approval.
    const latest = await db.agentPlanRevision.create({ data: { runId: run.id, revision: 2, status: "awaiting_approval", planJson: old.planJson, inputHash: old.inputHash, budgetJson: old.budgetJson } });
    const request = (auth: string) => new Request("http://localhost/approve", {
      method: "POST", headers: { "x-auth-token": auth, "content-type": "application/json" },
      body: JSON.stringify({ inputHash: run.inputHash, budget: planRevision.budget }),
    });
    assert.equal((await approvePlan(request(other.token), ctx(run.id))).status, 404);
    const rejected = await approvePlan(request(token), ctx(run.id));
    assert.equal(rejected.status, 409);
    assert.equal((await rejected.json() as { error: string }).error, "revision_superseded");
    assert.equal((await db.agentPlanRevision.findUniqueOrThrow({ where: { id: old.id } })).status, "awaiting_approval");
    assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: run.id } })).status, "waiting_for_approval");
    assert.equal(await db.agentRunEvent.count({ where: { runId: run.id, type: { in: ["approval_evidence", "plan_approved"] } } }), 0);
    assert.equal(await db.job.count({ where: { id: `ar_${run.id}` } }), 0);
    const approved = await approvePlan(request(token), ctx(run.id, "2"));
    assert.equal(approved.status, 200, await approved.clone().text());
    assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: run.id } })).approvedPlanRevisionId, latest.id);
    assert.equal((await db.agentPlanRevision.findUniqueOrThrow({ where: { id: latest.id } })).status, "approved");
    assert.equal(await db.agentRunEvent.count({ where: { runId: run.id, type: "plan_approved" } }), 1);
    // Release this queued run so later worker tests cannot claim it.
    const cancelled = await cancelRun(new Request("http://localhost/cancel", { method: "POST", headers: { "x-auth-token": token } }), ctx(run.id));
    assert.equal(cancelled.status, 200);
    assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: run.id } })).status, "cancelled");
    await other.db.$disconnect();
    await db.$disconnect();
  });

  it("freezes administrator model policy at A1 approval and blocks unregistered dispatch", async () => {
    const oldUrl = process.env.BIOMNI_A1_WORKER_URL, oldToken = process.env.BIOMNI_A1_WORKER_TOKEN;
    process.env.BIOMNI_A1_WORKER_URL = "http://127.0.0.1:39999";
    process.env.BIOMNI_A1_WORKER_TOKEN = "x".repeat(48);
    const { db, userId, projectId, plan, token } = await seed();
    // This case starts from "no operator policy at all" and adds the rows itself
    // to prove each missing piece blocks approval.
    await db.platformConfig.deleteMany({ where: { namespace: "model-routing", key: "a1-platform-model-policy" } });
    await db.platformConfig.deleteMany({ where: { namespace: "a1-execution", key: "docker-policy" } });
    try {
      const created = await createRun(new Request("http://localhost/api/runs", { method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" }, body: JSON.stringify({ pipelineId: plan.pipelineId, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, params: { ...JSON.parse(plan.paramsJson), execution: "a1" }, idempotencyKey: "a1-policy-route-test" }) }));
      assert.equal(created.status, 201, await created.clone().text());
      const { run, planRevision } = await created.json() as { run: { id: string; inputHash: string }; planRevision: { budget: unknown } };
      const approve = () => approvePlan(new Request("http://localhost/approve", { method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" }, body: JSON.stringify({ inputHash: run.inputHash, budget: planRevision.budget, modelPrice: 0 }) }), ctx(run.id));
      assert.equal((await approve()).status, 503);
      assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: run.id } })).status, "waiting_for_approval");
      assert.equal(await db.agentModelApproval.count({ where: { runId: run.id } }), 0);
      const value = { enabled: true, model: "deepseek-chat", rateVersion: "v1", rateSource: "operator", inputMicrofenPerMillion: 10, outputMicrofenPerMillion: 20, promptValidatorId: "bound-v1", contextSource: "operator", validUntil: "2099-01-01T00:00:00.000Z", maxCostMicrofen: 100, maxRequests: 2, maxPromptTokens: 1000, maxCompletionTokens: 100 };
      await db.platformConfig.create({ data: { namespace: "model-routing", key: "a1-platform-model-policy", valueJson: JSON.stringify(value), version: 1, updatedByAdminId: "test-admin" } });
      // A model policy alone cannot authorize an execution. Missing or invalid
      // execution policy must roll back model freeze, approval and funding.
      const missing = await approve();
      assert.equal(missing.status, 503);
      assert.equal((await missing.json()).error, "a1_execution_policy_config_missing_or_ambiguous");
      const assertUnfunded = async () => {
        assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: run.id } })).status, "waiting_for_approval");
        assert.equal((await db.agentPlanRevision.findFirstOrThrow({ where: { runId: run.id } })).status, "awaiting_approval");
        assert.equal(await db.agentModelApproval.count({ where: { runId: run.id } }), 0);
        assert.equal(await db.agentRunEvent.count({ where: { runId: run.id, type: "approval_evidence" } }), 0);
        assert.equal(await db.job.count({ where: { id: `ar_${run.id}` } }), 0);
      };
      await assertUnfunded();
      const executionConfig = {
        schema: 1, executorSelector: "a1-broker-docker-v1", policyVersion: "a1-docker-policy-candidate-v1",
        outputPolicyVersion: "a1-output-policy-candidate-v1", image: `fixture.invalid/a1@sha256:${"a".repeat(64)}`,
        resources: { total_memory_mib: 1024, controller_memory_mib: 128, payload_memory_mib: 896,
          total_cpu_millis: 2000, controller_cpu_millis: 100, payload_cpu_millis: 1900,
          cumulative_cpu_millis: 60000, pids: 64, scratch_mib: 64, wall_seconds: 30 },
      };
      const config = await db.platformConfig.create({ data: { namespace: "a1-execution", key: "docker-policy", version: 1,
        updatedByAdminId: "test-admin", valueJson: JSON.stringify({ ...executionConfig, image: "fixture.invalid/a1:latest" }) } });
      const invalid = await approve();
      assert.equal(invalid.status, 503);
      assert.equal((await invalid.json()).error, "a1_execution_policy_unsupported");
      await assertUnfunded();
      await db.platformConfig.update({ where: { id: config.id }, data: { valueJson: JSON.stringify(executionConfig) } });
      const result = await approve();
      assert.equal(result.status, 200, await result.clone().text());
      const evidence = await db.agentRunEvent.findFirstOrThrow({ where: { runId: run.id, type: "approval_evidence" } });
      const frozen = JSON.parse(evidence.payloadJson).executionPolicy;
      const approved = await db.agentPlanRevision.findFirstOrThrow({ where: { runId: run.id } });
      assert.equal(frozen.approvedPlanJson, approved.planJson);
      assert.equal(frozen.approvedBudgetJson, approved.budgetJson);
      assert.equal(frozen.configVersion, 1);
      assert.equal(frozen.imageDigest, `sha256:${"a".repeat(64)}`);
      const snapshot = await db.agentModelApproval.findUniqueOrThrow({ where: { runId: run.id } });
      assert.equal(JSON.parse(snapshot.policyJson).policy.inputMicrofenPerMillion, 10);
      assert.equal(snapshot.userId, userId);
      await runAgentWorker({ once: true });
      assert.equal((await db.agentRun.findUniqueOrThrow({ where: { id: run.id } })).errorCode, "a1_model_registration_unconfirmed");
    } finally {
      if (oldUrl === undefined) delete process.env.BIOMNI_A1_WORKER_URL; else process.env.BIOMNI_A1_WORKER_URL = oldUrl;
      if (oldToken === undefined) delete process.env.BIOMNI_A1_WORKER_TOKEN; else process.env.BIOMNI_A1_WORKER_TOKEN = oldToken;
      await db.platformConfig.deleteMany({ where: { namespace: "model-routing", key: "a1-platform-model-policy" } });
      await db.platformConfig.deleteMany({ where: { namespace: "a1-execution", key: "docker-policy" } });
      await db.$disconnect();
    }
  });
  it("creates a locked-plan revision idempotently, scopes reads, and persists ordered events", async () => {
    const { db, userId, projectId, plan, token } = await seed();
    await seedRuntimePolicies(db);
    const req = () => new Request("http://localhost/api/runs", { method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" }, body: JSON.stringify({ pipelineId: plan.pipelineId, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, params: { ...JSON.parse(plan.paramsJson), execution: "a1" }, idempotencyKey: "runtime-idempotency-0001" }) });
    const first = await createRun(req());
    assert.equal(first.status, 201);
    const firstBody = await first.json() as { run: { id: string; inputHash: string; status: string }; planRevision: { revision: number; budget: { cpuSeconds: number } } };
    assert.equal(firstBody.run.status, "waiting_for_approval");
    assert.equal(firstBody.planRevision.revision, 1);
    assert.equal(firstBody.planRevision.budget.cpuSeconds, 60);

    const replay = await createRun(req());
    assert.equal(replay.status, 200);
    assert.equal((await replay.json() as { idempotentReplay: boolean }).idempotentReplay, true);

    const wrongOwner = await getRun(new Request("http://localhost/api/agent-runs/x"), ctx(firstBody.run.id));
    assert.equal(wrongOwner.status, 401);
    const listed = await listRuns(new Request(`http://localhost/api/agent-runs?projectId=${projectId}`, { headers: { "x-auth-token": token } }));
    assert.equal(listed.status, 200);
    assert.equal((await listed.json() as { runs: unknown[] }).runs.length, 1);

    const approve = await approvePlan(new Request("http://localhost/approve", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ inputHash: firstBody.run.inputHash, budget: firstBody.planRevision.budget }),
    }), ctx(firstBody.run.id));
    assert.equal(approve.status, 200, await approve.text());
    const replayApproval = await approvePlan(new Request("http://localhost/approve", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ inputHash: firstBody.run.inputHash, budget: firstBody.planRevision.budget }),
    }), ctx(firstBody.run.id));
    assert.equal(replayApproval.status, 409);
    assert.equal((await replayApproval.json() as { error: string }).error, "revision_not_approvable");
    assert.equal(await db.agentRunEvent.count({ where: { runId: firstBody.run.id, type: "plan_approved" } }), 1);
    const detail = await getRun(new Request("http://localhost/api/agent-runs/x", { headers: { "x-auth-token": token } }), ctx(firstBody.run.id));
    assert.equal(detail.status, 200);
    assert.equal((await detail.json() as { run: { status: string }; revisions: Array<{ status: string }> }).run.status, "queued");

    const sse = await streamEvents(new Request("http://localhost/events?after=0", { headers: { "x-auth-token": token } }), ctx(firstBody.run.id));
    assert.equal(sse.status, 200);
    const reader = sse.body!.getReader();
    let streamText = "";
    for (let index = 0; index < 10 && !streamText.includes("event: plan_approved"); index += 1) {
      const chunk = await reader.read();
      if (chunk.done) break;
      streamText += new TextDecoder().decode(chunk.value);
    }
    assert.match(streamText, /event: plan_review/);
    assert.match(streamText, /event: plan_approved/);
    await reader.cancel();
    const events = await db.agentRunEvent.findMany({ where: { runId: firstBody.run.id }, orderBy: { seq: "asc" } });
    assert.deepEqual(events.map((event) => event.seq), events.map((_, index) => index + 1));
    await db.$disconnect();
  });

  it("cancels an unapproved run immediately and never claims it", async () => {
    const { db, projectId, plan, token } = await seed();
    const response = await createRun(new Request("http://localhost/api/runs", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ pipelineId: plan.pipelineId, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, params: { ...JSON.parse(plan.paramsJson), execution: "a1" }, idempotencyKey: "runtime-cancel-00001" }),
    }));
    const { run } = await response.json() as { run: { id: string } };
    const cancelled = await cancelRun(new Request("http://localhost/cancel", { method: "POST", headers: { "x-auth-token": token } }), ctx(run.id));
    assert.equal(cancelled.status, 200);
    assert.equal((await cancelled.json() as { run: { status: string } }).run.status, "cancelled");
    await runAgentWorker({ once: true });
    const afterCancel = await db.agentRun.findFirst({ where: { id: run.id } });
    assert.equal(afterCancel?.status, "cancelled");
    assert.equal(afterCancel?.attempt, 0);
    await db.$disconnect();
  });

  it("keeps a running lease and frozen bill until the execution owner stops", async () => {
    const { db, userId, projectId, plan, token } = await seed();
    await seedRuntimePolicies(db);
    const response = await createRun(new Request("http://localhost/api/runs", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ pipelineId: plan.pipelineId, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, params: { ...JSON.parse(plan.paramsJson), execution: "a1" }, idempotencyKey: "runtime-running-cancel-0001" }),
    }));
    const { run, planRevision } = await response.json() as { run: { id: string; inputHash: string }; planRevision: { budget: unknown } };
    const approved = await approvePlan(new Request("http://localhost/approve", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ inputHash: run.inputHash, budget: planRevision.budget }),
    }), ctx(run.id));
    assert.equal(approved.status, 200, await approved.text());

    const lease = "runtime-cancel-test-lease";
    await db.agentRun.update({ where: { id: run.id }, data: { status: "running", workerLeaseToken: lease, workerLeaseUntil: new Date(Date.now() + 60_000) } });
    const job = await db.job.findFirstOrThrow({ where: { externalId: `agent-runtime:${run.id}` }, include: { bill: true } });
    assert.equal(job.bill?.status, "running");

    const cancelled = await cancelRun(new Request("http://localhost/cancel", { method: "POST", headers: { "x-auth-token": token } }), ctx(run.id));
    assert.equal(cancelled.status, 200);
    const afterApiCancel = await db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.equal(afterApiCancel.status, "cancelling");
    assert.equal(afterApiCancel.workerLeaseToken, lease);
    assert.ok(afterApiCancel.cancelRequestedAt);
    assert.equal((await db.taskBill.findUniqueOrThrow({ where: { jobId: job.id } })).status, "running");

    await agentRuntimeAdapter.cancel(job.externalId!);
    const afterAdapterCancel = await db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.equal(afterAdapterCancel.status, "cancelling");
    assert.equal(afterAdapterCancel.workerLeaseToken, lease);
    assert.equal((await db.taskBill.findUniqueOrThrow({ where: { jobId: job.id } })).status, "running");

    for (const unknownStatus of ["execution_unknown", "funding_unknown"] as const) {
      await db.agentRun.update({ where: { id: run.id }, data: { status: unknownStatus, cancelRequestedAt: null, workerLeaseToken: null, workerLeaseUntil: null } });
      const unknownCancel = await cancelRun(new Request("http://localhost/cancel", { method: "POST", headers: { "x-auth-token": token } }), ctx(run.id));
      assert.equal((await unknownCancel.json() as { run: { status: string } }).run.status, unknownStatus);
      const afterUnknownApiCancel = await db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
      assert.ok(afterUnknownApiCancel.cancelRequestedAt);
      assert.equal(afterUnknownApiCancel.status, unknownStatus);

      await agentRuntimeAdapter.cancel(job.externalId!);
      const afterUnknownAdapterCancel = await db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
      assert.equal(afterUnknownAdapterCancel.status, unknownStatus);
      assert.equal((await db.taskBill.findUniqueOrThrow({ where: { jobId: job.id } })).status, "running");
      assert.equal((await agentRuntimeAdapter.status(job.externalId!)).status, "running");
    }

    await db.agentRun.update({ where: { id: run.id }, data: { status: "completed", workerLeaseToken: null, workerLeaseUntil: null, endedAt: new Date() } });
    const tooLate = await cancelRun(new Request("http://localhost/cancel", { method: "POST", headers: { "x-auth-token": token } }), ctx(run.id));
    assert.equal((await tooLate.json() as { run: { status: string }; alreadyTerminal?: boolean }).run.status, "completed");
    await db.$disconnect();
  });

  it("fails closed at dispatch when the isolated worker is gone after approval", async () => {
    const prevUrl = process.env.BIOMNI_A1_WORKER_URL;
    const prevToken = process.env.BIOMNI_A1_WORKER_TOKEN;
    const { db, projectId, plan, token } = await seed();
    await seedRuntimePolicies(db);
    const response = await createRun(new Request("http://localhost/api/runs", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ pipelineId: plan.pipelineId, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, params: { ...JSON.parse(plan.paramsJson), execution: "a1" }, idempotencyKey: "runtime-worker-00001" }),
    }));
    const { run, planRevision } = await response.json() as { run: { id: string; inputHash: string }; planRevision: { budget: unknown } };
    const approved = await approvePlan(new Request("http://localhost/approve", {
      method: "POST", headers: { "x-auth-token": token, "content-type": "application/json" },
      body: JSON.stringify({ inputHash: run.inputHash, budget: planRevision.budget }),
    }), ctx(run.id));
    assert.equal(approved.status, 200, await approved.clone().text());
    // Withdraw the worker only now: approval refuses an unconfigured worker, so
    // "approved but unrunnable" can only arise when the configuration goes away
    // between approval and dispatch.
    delete process.env.BIOMNI_A1_WORKER_URL;
    delete process.env.BIOMNI_A1_WORKER_TOKEN;
    assert.equal(await runAgentWorker({ once: true }), true);
    const row = await db.agentRun.findUniqueOrThrow({ where: { id: run.id } });
    assert.equal(row.status, "failed");
    // Pre-execution configuration refusals: the metered model registration is
    // checked before the adapter, so either code is the same failure mode.
    assert.ok(["a1_adapter_unconfigured", "a1_model_registration_unconfirmed"].includes(row.errorCode!), `unexpected ${row.errorCode}`);
    const events = await db.agentRunEvent.findMany({ where: { runId: run.id }, orderBy: { seq: "asc" } });
    // Execution remains failed; a later financial observation must neither
    // replace that terminal outcome nor claim successful settlement.
    const terminalEvents = events.filter(event => ["failed", "completed", "cancelled"].includes(event.type));
    assert.equal(terminalEvents.length, 1);
    assert.equal(terminalEvents[0].type, "failed");
    const pendingEvents = events.filter(event => event.type === "billing_close_pending");
    assert.equal(pendingEvents.length, 1);
    assert.ok(pendingEvents[0].seq > terminalEvents[0].seq);
    assert.equal(row.billingSettledAt, null);
    const bill = await db.taskBill.findUniqueOrThrow({where:{jobId:row.billingJobId!}});
    assert.equal(bill.status, "running");
    assert.equal(await db.walletLedger.count({where:{billId:bill.id,kind:{in:["settle","forfeit"]}}}), 0);
    assert.equal(events.some((event) => event.type === "completed"), false);
    if (prevUrl !== undefined) process.env.BIOMNI_A1_WORKER_URL = prevUrl;
    if (prevToken !== undefined) process.env.BIOMNI_A1_WORKER_TOKEN = prevToken;
    await db.$disconnect();
  });
});
