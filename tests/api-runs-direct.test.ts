import { fundingEpochDigest, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";
const fixtureEnvNames = ["NODE_ENV", "BIOMNI_TEST_MODE", "BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE"] as const;
const originalFixtureEnv = Object.fromEntries(fixtureEnvNames.map(key => [key, process.env[key]]));
process.env.NODE_ENV = "test";
process.env.BIOMNI_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
// Only authorizes synthetic epochs in this newly owned fixture database.
const fixtureVerifier: FundingEpochVerifier = async claim => ({ authorized: true, epochId: claim.epochId, protocol: claim.protocol, authority: claim.authority, scopeJson: claim.scopeJson, evidenceDigest: claim.evidenceDigest });
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { assertNoPlanLayer } from "./support/plan-layer";

const root = mkdtempSync(join(tmpdir(), "api-runs-direct-"));
process.env.DATABASE_URL = `file:${join(root, "test.db").replaceAll("\\", "/")}`;
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.BIOMNI_CHAT_LLM = "0";
process.env.BIOMNI_POLLER_ENABLED = "0";
process.env.SESSION_SECRET = "synthetic-api-runs-test-session";
process.env.BIOMNI_A1_WORKER_URL = "http://127.0.0.1:43129";
process.env.BIOMNI_A1_WORKER_TOKEN = "synthetic-local-test-token-not-a-credential";

let prisma: typeof import("../src/lib/db").prisma;
let createSession: typeof import("../src/lib/auth").createUserSession;
let submitRun: typeof import("../src/lib/agent/runtime/submit-and-dispatch").submitRunRequest;
let approve: typeof import("../src/lib/agent/runtime/approve-and-dispatch").approveAndDispatchRun;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(join(root, "test.db")).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  // Prisma cannot express the canonical CHECK constraints the guarded runtime
  // close/funding path re-reads from sqlite_master.
  const migrated = new DatabaseSync(join(root, "test.db"));
  try {
    migrated.exec("BEGIN IMMEDIATE");
    for (const table of ["AgentExecutionGrant", "RuntimeBillingCloseEvidence", "RuntimeBillingCloseIntent", "RuntimeExecutionProvenance", "RuntimeNeverStartedCancelProof", "RuntimeFundingDecision", "RuntimeFundingOrigin", "RuntimeFundingEpoch"]) {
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
    migrated.exec("COMMIT");
  } catch (error) { migrated.exec("ROLLBACK"); throw error; } finally { migrated.close(); }
  setFundingFixtureResolverForTests(async identity => ({ epochId: `fixture-${identity.userId}`, options: { testOnlyVerifier: fixtureVerifier } }));
  ({ prisma } = await import("../src/lib/db"));
  // Local test authority only; production must still reject a missing policy.
  await prisma.platformConfig.create({ data: {
    namespace: "model-routing", key: "a1-platform-model-policy", version: 1,
    updatedByAdminId: "synthetic-test",
    valueJson: JSON.stringify({ enabled: true, model: "synthetic-model", rateVersion: "test-v1",
      rateSource: "synthetic-test", contextSource: "synthetic-test", promptValidatorId: "test-bound-v1",
      validUntil: new Date(Date.now() + 3_600_000).toISOString(),
      inputMicrofenPerMillion: 10, outputMicrofenPerMillion: 20,
      maxCostMicrofen: 100, maxRequests: 2, maxPromptTokens: 1000, maxCompletionTokens: 100 }),
  } });
  await prisma.platformConfig.create({ data: {
    namespace: "a1-execution", key: "docker-policy", version: 1, updatedByAdminId: "synthetic-test",
    valueJson: JSON.stringify({ schema: 1, executorSelector: "a1-broker-docker-v1",
      policyVersion: "a1-docker-policy-candidate-v1", outputPolicyVersion: "a1-output-policy-candidate-v1",
      image: `fixture.invalid/synthetic-only-not-for-deployment@sha256:${"a".repeat(64)}`,
      resources: { total_memory_mib: 512, controller_memory_mib: 64, payload_memory_mib: 448,
        total_cpu_millis: 1000, controller_cpu_millis: 100, payload_cpu_millis: 900,
        cumulative_cpu_millis: 30000, pids: 64, scratch_mib: 64, wall_seconds: 30 } }),
  } });
  ({ createUserSession: createSession } = await import("../src/lib/auth"));
  ({ submitRunRequest: submitRun } = await import("../src/lib/agent/runtime/submit-and-dispatch"));
  ({ approveAndDispatchRun: approve } = await import("../src/lib/agent/runtime/approve-and-dispatch"));
});

after(async () => {
  setFundingFixtureResolverForTests(undefined);
  for (const key of fixtureEnvNames) {
    const previous = originalFixtureEnv[key];
    if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
  }
  await prisma?.$disconnect();
  await rm(root, { recursive: true, force: true });
});

async function seedFundingEpoch(userId: string, projectId: string) {
  const scopeJson = JSON.stringify({ projectId, userId, version: 1 });
  const evidenceJson = JSON.stringify({ deploymentId: "synthetic-runtime-fixture", inFlightReconciled: true, oldEntrypointsDisabled: true, verificationRecordId: "synthetic-runtime-fixture" });
  const epoch = { epochId: `fixture-${userId}`, protocol: "local-funding-origin-v1" as const, authority: "local" as const, scopeJson, evidenceJson };
  await prisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)", epoch.epochId, epoch.protocol, epoch.authority, scopeJson, evidenceJson, fundingEpochDigest(epoch), "active");
}

async function owner() {
  const id = randomUUID();
  const user = await prisma.user.create({ data: { id, phone: id, nickname: "synthetic", orgName: "test", wallet: { create: { availableFen: 100_000_000 } } } });
  // ensureProject() reuses the oldest project, so seeding it here makes the
  // funding epoch's projectId scope knowable before the first submission.
  const project = await prisma.project.create({ data: { userId: id, name: "默认项目" } });
  const token = await createSession(id);
  return { user, token, project };
}

function submit(token: string, body: unknown) {
  return new Request("http://localhost/api/runs", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const A1_PARAMS = { execution: "a1", goal: "synthetic direct-run test", memMb: 256, timeSec: 5 };

test("a run is submitted, funded and dispatched with no AnalysisPlan row anywhere", async () => {
  const f = await owner();
  await seedFundingEpoch(f.user.id, f.project.id);

  const response = await submitRun(submit(f.token, { pipelineId: "biomni-v1", cpus: 1, memMb: 1280, timeSec: 600, params: A1_PARAMS }));
  assert.equal(response.status, 201, await response.clone().text());
  const created = await response.json() as { run: { id: string; status: string; inputHash: string }; planRevision: { revision: number; inputHash: string; budget: { maxCostFen: number; cpuSeconds: number; memoryMb: number; maxToolCalls: number } } };

  // Submission dispatches: the run comes back queued, never parked.
  assert.equal(created.run.status, "queued");
  assert.equal("planId" in created.run, false, "the run carries no plan binding");
  await assertNoPlanLayer(prisma, "submission writes no plan row");

  // The revision is self-describing: spec id + resources + params, no planId.
  const revision = await prisma.agentPlanRevision.findFirstOrThrow({ where: { runId: created.run.id } });
  const snapshot = JSON.parse(revision.planJson) as Record<string, unknown>;
  assert.match(String(snapshot.specId), /^rs_[a-f0-9]{32}$/);
  assert.equal(snapshot.planId, undefined);
  assert.equal(snapshot.cpus, 1);
  assert.equal(snapshot.memMb, 1280);
  assert.equal(snapshot.timeSec, 600);

  // A second dispatch of the same revision is a conflict, not a silent second
  // execution: replays belong to the submission layer, where the idempotency key
  // names the same run instead of re-running the ledger transaction.
  const replayed = await approve(new Request(`http://localhost/api/agent-runs/${created.run.id}/dispatch`, {
    method: "POST",
    headers: { authorization: `Bearer ${f.token}`, "content-type": "application/json" },
    body: JSON.stringify({ inputHash: created.planRevision.inputHash, budget: created.planRevision.budget }),
  }), { params: Promise.resolve({ id: created.run.id, revision: "1" }) });
  assert.equal(replayed.status, 409, await replayed.clone().text());
  assert.equal((await replayed.json() as { error: string }).error, "revision_not_approvable");

  const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: created.run.id } });
  assert.equal(run.status, "queued");
  assert.equal("planId" in run, false);
  const job = await prisma.job.findUniqueOrThrow({ where: { id: `ar_${created.run.id}` } });
  assert.equal("planId" in job, false, "the funded Job carries no planId");
  assert.equal(job.pipelineId, "biomni-v1");
  await assertNoPlanLayer(prisma, "the whole lifecycle leaves the plan table untouched");
});

test("the same idempotency key replays the same run instead of creating a second one", async () => {
  const f = await owner();
  await seedFundingEpoch(f.user.id, f.project.id);
  const body = { pipelineId: "biomni-v1", cpus: 1, params: A1_PARAMS, idempotencyKey: "runs:replay-0001" };
  const first = await submitRun(submit(f.token, body));
  assert.equal(first.status, 201, await first.clone().text());
  const firstRun = (await first.json() as { run: { id: string; inputHash: string } }).run;

  const second = await submitRun(submit(f.token, body));
  assert.equal(second.status, 200, await second.clone().text());
  const replay = await second.json() as { run: { id: string; inputHash: string }; idempotentReplay: boolean };
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.run.id, firstRun.id);
  assert.equal(replay.run.inputHash, firstRun.inputHash, "the spec id is derived from the key, so the hash reproduces exactly");
  assert.equal(await prisma.agentRun.count({ where: { userId: f.user.id } }), 1);
});

test("an invalid resource envelope or a retired execution mode is refused before any write", async () => {
  const f = await owner();
  const projects = await prisma.project.count();
  const runs = await prisma.agentRun.count();

  for (const limits of [{ memMb: 15 }, { memMb: 4097 }, { memMb: 1.5 }, { timeSec: 0 }, { timeSec: 3601 }]) {
    const response = await submitRun(submit(f.token, { pipelineId: "biomni-v1", params: A1_PARAMS, ...limits }));
    assert.equal(response.status, 400, JSON.stringify(limits));
    assert.deepEqual(await response.json(), { error: "invalid_a1_resource_limits" });
  }

  const retired = await submitRun(submit(f.token, { pipelineId: "biomni-v1", params: { goal: "no execution mode" } }));
  assert.equal(retired.status, 410);
  assert.deepEqual(await retired.json(), { error: "sku_track_removed" });

  const missingPipeline = await submitRun(submit(f.token, { params: A1_PARAMS }));
  assert.equal(missingPipeline.status, 400);

  assert.equal(await prisma.project.count(), projects, "validation failures create no project");
  assert.equal(await prisma.agentRun.count(), runs, "validation failures create no run");
});

test("the dispatched run's seal is exactly the spec that was priced", async () => {
  const f = await owner();
  await seedFundingEpoch(f.user.id, f.project.id);
  const response = await submitRun(submit(f.token, { pipelineId: "biomni-v1", cpus: 1, params: A1_PARAMS }));
  assert.equal(response.status, 201, await response.clone().text());
  const created = await response.json() as { run: { id: string; status: string; inputHash: string }; planRevision: { revision: number; inputHash: string; status: string; budget: { maxCostFen: number } } };

  // There is no longer a gap between sealing a spec and dispatching it, so a
  // client cannot hand back a hash to compare: the only claim left to check is
  // that the frozen revision is the submitted one, already approved, and that
  // the run moved on it.
  assert.equal(created.planRevision.status, "approved");
  assert.equal(created.planRevision.inputHash, created.run.inputHash);
  assert.equal(created.run.status, "queued");
  const revision = await prisma.agentPlanRevision.findFirstOrThrow({ where: { runId: created.run.id } });
  assert.equal(revision.inputHash, created.run.inputHash);
  assert.ok(created.planRevision.budget.maxCostFen >= 0);
  const job = await prisma.job.findUniqueOrThrow({ where: { id: `ar_${created.run.id}` } });
  assert.equal(job.externalId, `agent-runtime:${created.run.id}`, "the dispatched run is the funded job");
});
