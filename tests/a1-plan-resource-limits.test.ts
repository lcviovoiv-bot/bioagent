import { fundingEpochDigest, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";
const fixtureEnvNames = ["NODE_ENV", "BIOGENIUS_TEST_MODE", "BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE"] as const;
const originalFixtureEnv = Object.fromEntries(fixtureEnvNames.map(key => [key, process.env[key]]));
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
// Only authorizes synthetic epochs in this newly owned fixture database.
const fixtureVerifier: FundingEpochVerifier = async claim => ({authorized:true,epochId:claim.epochId,protocol:claim.protocol,authority:claim.authority,scopeJson:claim.scopeJson,evidenceDigest:claim.evidenceDigest});
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { approveRun } from "./support/approve-run";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTempDir } from "./support/temp-cleanup";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";

const root = mkdtempSync(join(tmpdir(), "a1-plan-resources-"));
process.env.DATABASE_URL = `file:${join(root, "test.db").replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.BIOGENIUS_CHAT_LLM = "0";
process.env.BIOGENIUS_POLLER_ENABLED = "0";
process.env.SESSION_SECRET = "synthetic-a1-resource-test-session";
process.env.BIOGENIUS_A1_WORKER_URL = "http://127.0.0.1:43129";
process.env.BIOGENIUS_A1_WORKER_TOKEN = "synthetic-local-test-token-not-a-credential";
let prisma: typeof import("../src/lib/db").prisma;
let createSession: typeof import("../src/lib/auth").createUserSession;
let post: typeof import("../src/app/api/runs/route").POST;
const blobDirs: string[] = [];

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(join(root, "test.db")).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  // This is the newly owned test DB, before any test data exists. Prisma cannot
  // express the canonical CHECK constraints or unique-index readiness contract.
  const migrated = new DatabaseSync(join(root, "test.db"));
  try {
    migrated.exec("BEGIN IMMEDIATE");
    for (const table of ["AgentExecutionGrant", "RuntimeBillingCloseEvidence", "RuntimeBillingCloseIntent", "RuntimeExecutionProvenance", "RuntimeNeverStartedCancelProof", "RuntimeFundingDecision", "RuntimeFundingOrigin", "RuntimeFundingEpoch"]) {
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
    migrated.exec("COMMIT");
  } catch (error) { migrated.exec("ROLLBACK"); throw error; } finally { migrated.close(); }
  setFundingFixtureResolverForTests(async identity => ({epochId:`fixture-${identity.userId}`,options:{testOnlyVerifier:fixtureVerifier}}));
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
  // Synthetic operator policy in this private DB only: no image is pulled or
  // deployed. These caps fit the approved 1 CPU / 1280 MiB / 600 s test plan.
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
  ({ POST: post } = await import("../src/app/api/runs/route"));
});

after(async () => {
  setFundingFixtureResolverForTests(undefined);
  for (const key of fixtureEnvNames) {
    const previous = originalFixtureEnv[key];
    if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
  }
  await prisma?.$disconnect();
  await Promise.all(blobDirs.map((dir) => removeTempDir(dir)));
  await removeTempDir(root);
});


async function seedFundingEpoch(userId: string, projectId: string) {
  // Test-only authority; this is not evidence of a production funding epoch.
  const scopeJson = JSON.stringify({projectId,userId,version:1});
  const evidenceJson = JSON.stringify({deploymentId:"synthetic-runtime-fixture",inFlightReconciled:true,oldEntrypointsDisabled:true,verificationRecordId:"synthetic-runtime-fixture"});
  const epoch = {epochId:`fixture-${userId}`,protocol:"local-funding-origin-v1" as const,authority:"local" as const,scopeJson,evidenceJson};
  await prisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)",epoch.epochId,epoch.protocol,epoch.authority,scopeJson,evidenceJson,fundingEpochDigest(epoch),"active");
}

async function owner() {
  const id = randomUUID();
  const user = await prisma.user.create({ data: { id, phone: id, nickname: "synthetic", orgName: "test", wallet: { create: { availableFen: 100_000_000 } } } });
  const token = await createSession(id);
  // ensureProject() reuses the oldest project, so seeding one here makes the
  // funding epoch's project scope knowable before the first submission.
  const project = await prisma.project.create({ data: { userId: id, name: "默认项目" } });
  await seedFundingEpoch(id, project.id);
  return { user, token, project };
}

function request(token: string, body: unknown) {
  return new Request("http://localhost/api/runs", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
}

test("A1 top-level resource limits persist into the sealed revision and run budget", async () => {
  const f = await owner();
  const response = await post(request(f.token, { pipelineId: "biogenius-v1", cpus: 1, memMb: 1280, timeSec: 600, params: { execution: "a1", goal: "synthetic resource test", memMb: 256, timeSec: 5 } }));
  assert.equal(response.status, 201, await response.clone().text());
  const created = await response.json() as {
    run: { id: string; projectId: string };
    planRevision: { inputHash: string; budget: unknown };
  };
  const sealed = await prisma.agentPlanRevision.findFirstOrThrow({ where: { runId: created.run.id, revision: 1 } });
  const snapshot = JSON.parse(sealed.planJson);
  assert.equal(snapshot.cpus, 1); assert.equal(snapshot.memMb, 1280); assert.equal(snapshot.timeSec, 600);
  assert.equal(snapshot.params.memMb, 256, "body.params is opaque and cannot override top-level resource input");

  const approved = await approveRun({ runId: created.run.id, inputHash: created.planRevision.inputHash, budget: created.planRevision.budget }, f.token);
  assert.equal(approved.status, 200, await approved.clone().text());
  const { run } = await approved.json();
  const budget = JSON.parse(run.budgetJson);
  assert.equal(budget.memoryMb, 1280); assert.equal(budget.cpuSeconds, 600);
  const frozen = await prisma.agentPlanRevision.findFirstOrThrow({ where: { runId: run.id, status: "approved" } });
  const frozenPlan = JSON.parse(frozen.planJson);
  assert.equal(frozenPlan.memMb, 1280); assert.equal(frozenPlan.timeSec, 600); assert.equal(frozenPlan.cpus, 1);
});

test("invalid A1 resource values reject before any project, conversation, or plan write", async () => {
  const f = await owner();
  const cases = [
    { memMb: 15 }, { memMb: 4097 }, { memMb: 1.5 }, { memMb: "1280" },
    { timeSec: 0 }, { timeSec: 3601 }, { timeSec: 1.5 }, { timeSec: null },
  ];
  for (const limits of cases) {
    const before = [await prisma.project.count(), await prisma.conversation.count(), await prisma.agentRun.count()];
    const response = await post(request(f.token, { pipelineId: "biogenius-v1", params: { execution: "a1" }, ...limits }));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid_a1_resource_limits" });
    assert.deepEqual([await prisma.project.count(), await prisma.conversation.count(), await prisma.agentRun.count()], before);
  }
});

test("reviewed upstream tool keeps its fixed 512 MiB and 30 second contract", async () => {
  const f = await owner();
  const project = f.project;
  const bytes = Buffer.from(">synthetic\nGAATTC\n");
  const relPath = `${f.user.id}/${project.id}/input.fa`;
  const blobDir = resolve("blobs", f.user.id, project.id); blobDirs.push(resolve("blobs", f.user.id));
  await mkdir(blobDir, { recursive: true }); await writeFile(resolve(blobDir, "input.fa"), bytes);
  const file = await prisma.projectFile.create({ data: { projectId: project.id, kind: "sequence", name: "input.fa", relPath, size: BigInt(bytes.length), sha256: createHash("sha256").update(bytes).digest("hex") } });
  const response = await post(request(f.token, {
    pipelineId: "biogenius-v1", cpus: 8, memMb: 2048, timeSec: 900,
    params: { execution: "reviewed-upstream-tool", reviewedTool: "find_restriction_sites", inputFileIds: [file.id], biomniArgs: { enzymes: ["EcoRI"], is_circular: false } },
  }));
  assert.equal(response.status, 201, await response.clone().text());
  const created = await response.json() as { run: { id: string } };
  const sealed = await prisma.agentPlanRevision.findFirstOrThrow({ where: { runId: created.run.id, revision: 1 } });
  const snapshot = JSON.parse(sealed.planJson);
  assert.equal(snapshot.cpus, 1); assert.equal(snapshot.memMb, 512); assert.equal(snapshot.timeSec, 30);
});
