import { fundingEpochDigest, insertNewFundingOrigin, recordFundingDecision, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";
const fixtureEnvNames = ["NODE_ENV", "BIOGENIUS_TEST_MODE", "BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE"] as const;
const originalFixtureEnv = Object.fromEntries(fixtureEnvNames.map(key => [key, process.env[key]]));
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
// Only authorizes synthetic epochs in this newly owned fixture database.
const fixtureVerifier: FundingEpochVerifier = async claim => ({authorized:true,epochId:claim.epochId,protocol:claim.protocol,authority:claim.authority,scopeJson:claim.scopeJson,evidenceDigest:claim.evidenceDigest});
import { closeGrantSql } from "../src/lib/agent/runtime/runtime-billing-close-guard";
import { removeTempDir } from "./support/temp-cleanup";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { mkdtempSync, readFileSync } from "node:fs";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { coreHourFen, estimateFrozenFen } from "../src/lib/money";
import { pipelinePriceFen } from "../src/lib/pipelines/catalog";
import { hashRunSpecRecords, type RunSpec } from "../src/lib/agent/runtime/run-spec";

let appPrisma: import("@prisma/client").PrismaClient;
let computeRpcRequestDigest: typeof import("../services/biomni-worker/worker").computeRpcRequestDigest;
let workOneAgentRun: typeof import("../services/biomni-worker/worker").workOneAgentRun;
let resolveRunArtifactBytes: typeof import("../src/lib/agent/runtime/artifact-storage").resolveRunArtifactBytes;
let stageRunArtifact: typeof import("../src/lib/agent/runtime/artifact-storage").stageRunArtifact;

const dbFile = join(mkdtempSync(join(tmpdir(), "biomni-runtime-reconcile-")), "runtime.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const artifactRoot = mkdtempSync(join(tmpdir(), "biomni-runtime-artifacts-"));
const ownedBlobRoots: string[] = [];
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_ARTIFACT_ROOT = artifactRoot;
process.env.BIOGENIUS_A1_WORKER_URL = "http://127.0.0.1:8765";
process.env.BIOGENIUS_A1_WORKER_TOKEN = "test-token-for-runtime-reconciliation-0001";

before(async () => {
  const sqlite = await import("node:sqlite");
  const rawDb = new sqlite.DatabaseSync(dbFile);
  rawDb.exec("PRAGMA user_version=0");
  rawDb.close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe",
  });
  // This is the newly owned test DB, before any test data exists. Prisma cannot
  // express the canonical CHECK constraints or unique-index readiness contract.
  const migrated = new sqlite.DatabaseSync(dbFile);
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
  appPrisma = (await import("../src/lib/db")).prisma;
  ({ computeRpcRequestDigest, workOneAgentRun } = await import("../services/biomni-worker/worker"));
  ({ resolveRunArtifactBytes, stageRunArtifact } = await import("../src/lib/agent/runtime/artifact-storage"));
});

after(async () => {
  setFundingFixtureResolverForTests(undefined);
  for (const key of fixtureEnvNames) {
    const previous = originalFixtureEnv[key];
    if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
  }
  await appPrisma.$disconnect().catch(() => undefined);
  const fs = await import("node:fs/promises");
  await fs.rm(dbFile, { force: true });
  await fs.rm(`${dbFile}-journal`, { force: true });
  await removeTempDir(artifactRoot);
  for (const path of ownedBlobRoots) await removeTempDir(path);
});

let userSequence = 0;
async function seedUnknown(label: string, options: { provenance?: boolean } = {}) {
  userSequence += 1;
  const runId = randomUUID();
  const userId = `reconcile-user-${process.pid}-${userSequence}`;
  const project = await appPrisma.project.create({ data: {
    user: { create: { id: userId, nickname: "runtime reconcile", orgName: "test", phone: `137${String(process.pid).padStart(8, "0").slice(-8)}${userSequence}`, wallet: { create: { availableFen: 2_000, frozenFen: 1_000 } } } },
    name: `reconcile ${label}`,
  } });
  // The plan layer is retired (S4): RunSpec is sealed in AgentPlanRevision.planJson.
  const plan = { id: `rs_${randomUUID().replaceAll("-", "")}`, userId, projectId: project.id, pipelineId: "biogenius-v1", paramsJson: JSON.stringify({ inputFileIds: [] }), cpus: 1, memMb: 512, timeSec: 30, sampleCount: 1 };
  const requestPlan = { specId: plan.id, pipelineId: plan.pipelineId, params: JSON.parse(plan.paramsJson), cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount };
  const budget = { cpuSeconds: 30, memoryMb: 512, maxToolCalls: 12 };
  const spec: RunSpec = { specId: plan.id, projectId: plan.projectId, pipelineId: plan.pipelineId, params: JSON.parse(plan.paramsJson), cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, sampleCount: plan.sampleCount };
  const inputHash = hashRunSpecRecords(spec, []);
  const revision = await appPrisma.agentPlanRevision.create({ data: {
    runId, revision: 1, status: "approved", planJson: JSON.stringify(requestPlan), inputHash, budgetJson: JSON.stringify(budget), approvedByUserId: userId,
  } });
  const jobId = `ar_${runId}`;
  const scopeJson = JSON.stringify({projectId:project.id,userId,version:1});
  const evidenceJson = JSON.stringify({deploymentId:"synthetic-runtime-fixture",inFlightReconciled:true,oldEntrypointsDisabled:true,verificationRecordId:"synthetic-runtime-fixture"});
  const epoch = {epochId:`fixture-${userId}`,protocol:"local-funding-origin-v1" as const,authority:"local" as const,scopeJson,evidenceJson};
  await appPrisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)",epoch.epochId,epoch.protocol,epoch.authority,scopeJson,evidenceJson,fundingEpochDigest(epoch),"active");
  // Build the synthetic history through the real guarded origin/freeze APIs.
  await appPrisma.$transaction(async tx => {
    await tx.agentRun.create({ data: {
      id: runId, userId, projectId: project.id, status: "waiting_for_approval", engineVersion: "biogenius-biomni-runtime-v1",
      idempotencyKey: `reconcile-${label}-${userSequence}`, inputHash, approvedPlanRevisionId: revision.id,
      budgetJson: JSON.stringify({ maxCostFen: 1000 }),
    } });
    await insertNewFundingOrigin(closeGrantSql(tx),{runId,jobId,userId,projectId:project.id,epochId:epoch.epochId},{testOnlyVerifier:fixtureVerifier});
    if (options.provenance !== false) await tx.$executeRawUnsafe("INSERT INTO RuntimeExecutionProvenance(runId,userId,projectId,protocol,state) VALUES (?,?,?,'dispatch-provenance-v1','pristine')", runId, userId, project.id);
  });
  await appPrisma.job.create({ data: {
    id: jobId, userId, projectId: project.id, pipelineId: plan.pipelineId, adapter: "agent-runtime",
    externalId: `agent-runtime:${runId}`, status: "running", workflowStage: "execute",
    workflowMetaJson: JSON.stringify({ agentRuntimeRunId: runId, billingAuthority: "local" }), cpus: 1, memMb: 512, timeSec: 30,
  } });
  await appPrisma.taskBill.create({ data: { id: `bill_${runId}`, userId, jobId, estimateFen: 1000, frozenFen: 1000, status: "running", billingAuthority: "local" } });
  await appPrisma.$transaction(async tx => {
    await tx.agentRun.update({where:{id:runId},data:{status:"approving",billingJobId:jobId}});
    const ledger=await tx.walletLedger.create({data:{userId,billId:`bill_${runId}`,kind:"freeze",amountFen:1000,availableAfterFen:2000,frozenAfterFen:1000}});
    const computeEstimate=estimateFrozenFen({pipelinePriceFen:0,cpus:1,timeSec:30});
    await recordFundingDecision(closeGrantSql(tx),runId,{kind:"local_freeze",billId:`bill_${runId}`,freezeLedgerId:ledger.id,amountFen:1000,request:{pipelinePriceFen:1000-computeEstimate,cpus:1,timeSec:30}},{testOnlyVerifier:fixtureVerifier});
  });
  const run=await appPrisma.agentRun.update({where:{id:runId},data:{status:"execution_unknown",startedAt:new Date(Date.now()-48*60*60*1000)}});
  // Synthetic history for this newly owned fixture: dispatch already started.
  if (options.provenance !== false) await appPrisma.$executeRawUnsafe("UPDATE RuntimeExecutionProvenance SET state='started' WHERE runId=?",runId);
  return { run, plan: requestPlan, budget, inputHash, userId, jobId };
}

async function seedReviewedUnknown(label: string, options: { receipt?: boolean; tamperUpload?: boolean } = {}) {
  const seeded = await seedUnknown(label);
  const inputBytes = Buffer.from(">synthetic\nGAATTC\n", "utf8");
  const sha256 = createHash("sha256").update(inputBytes).digest("hex");
  const ownerBlobRoot = resolve("blobs", seeded.userId);
  ownedBlobRoots.push(ownerBlobRoot);
  const project = await appPrisma.project.findFirstOrThrow({ where: { id: seeded.run.projectId } });
  const relPath = `${seeded.userId}/${project.id}/in/sequence.fa`;
  const uploadPath = resolve("blobs", relPath);
  await mkdir(dirname(uploadPath), { recursive: true });
  await writeFile(uploadPath, options.tamperUpload ? Buffer.from(">synthetic\nAAAAAA\n") : inputBytes);
  const file = await appPrisma.projectFile.create({ data: {
    projectId: project.id, kind: "input", name: "sequence.fa", relPath, mime: "text/x-fasta",
    size: BigInt(inputBytes.length), sha256,
  } });
  const params = { inputFileIds: [file.id], execution: "reviewed-upstream-tool", reviewedTool: "find_restriction_sites", biomniArgs: { enzymes: ["EcoRI"], is_circular: false } };
  const approvedPlan = { ...seeded.plan, params };
  // The plan layer is retired (S4): hash the sealed spec against the same file
  // record the approval transaction would have read.
  const spec: RunSpec = { specId: seeded.plan.specId, projectId: seeded.run.projectId, pipelineId: seeded.plan.pipelineId, params, cpus: seeded.plan.cpus, memMb: seeded.plan.memMb, timeSec: seeded.plan.timeSec, sampleCount: seeded.plan.sampleCount };
  const inputHash = hashRunSpecRecords(spec, [{ id: file.id, name: file.name, kind: file.kind, relPath: file.relPath, size: file.size, sha256: file.sha256 }]);
  const revision = await appPrisma.agentPlanRevision.findFirstOrThrow({ where: { runId: seeded.run.id, revision: 1 } });
  await appPrisma.agentPlanRevision.update({ where: { id: revision.id }, data: { planJson: JSON.stringify(approvedPlan), inputHash } });
  await appPrisma.agentRun.update({ where: { id: seeded.run.id }, data: { inputHash } });
  const approvedPlanDigest = pyDigest({ runId: seeded.run.id, inputHash, revision: 1, budget: seeded.budget, plan: approvedPlan });
  let expectedDigest = approvedPlanDigest;
  if (options.receipt !== false) {
    const remotePlan = { ...approvedPlan, params: { ...params, biomniArgs: { ...params.biomniArgs, dna_sequence: "GAATTC" } } };
    const requestDigest = pyDigest({ runId: seeded.run.id, inputHash, revision: 1, budget: seeded.budget, plan: remotePlan });
    expectedDigest = requestDigest;
    await appPrisma.agentRunEvent.create({ data: { runId: seeded.run.id, seq: 1, type: "reviewed_remote_dispatch", payloadJson: JSON.stringify({
      schema: 1, runId: seeded.run.id, inputHash, revision: 1, tool: "find_restriction_sites", fileId: file.id,
      fileSha256: sha256, fileSizeBytes: inputBytes.length, approvedPlanDigest, requestDigest,
    }) } });
  }
  return { ...seeded, inputHash, plan: approvedPlan, file, uploadedSha256: sha256, expectedDigest };
}

function pyDigest(snapshot: { runId: string; inputHash: string; revision: number; budget: unknown; plan: unknown }) {
  return computeRpcRequestDigest(snapshot);
}

function jsonResponse(statusCode: number, body: unknown) {
  return new Response(JSON.stringify(body), { status: statusCode, headers: { "content-type": "application/json" } });
}

describe("remote execution outcome reconciliation", () => {
  it("matches Python canonical JSON for large integers, exponent floats and Unicode key order", () => {
    const actual = computeRpcRequestDigest({
      runId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      inputHash: "a".repeat(64),
      revision: 7,
      budget: { cpuSeconds: 30, memoryMb: 512, maxToolCalls: 12 },
      plan: {
        specId: "plan-1", pipelineId: "biogenius-v1",
        params: { large: 1000000000000000100, exponent: 1e21, small: 1e-6, decimal: 0.05, "\ue000": 2, "😀": 1 },
        cpus: 1, memMb: 512, timeSec: 30,
      },
    });
    // Independently generated with Python json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False).
    assert.equal(actual, "a36e351dffac471f08914e1dd585472383713fe679960b146f1ec6d088497580");
  });

  it("keeps an authorized-v2 completion unknown until terminal evidence is integrated", async () => {
    const seeded = await seedUnknown("completed");
    const artifactBytes = Buffer.from("verified recovered artifact\n", "utf8");
    const staged = await stageRunArtifact({
      runId: seeded.run.id, ownerUserId: seeded.userId, projectId: seeded.run.projectId,
      name: "result.txt", mediaType: "text/plain", bytes: artifactBytes,
      origin: { kind: "a1-output", runId: seeded.run.id, revision: 1 },
    });
    const expectedDigest = pyDigest({ runId: seeded.run.id, inputHash: seeded.inputHash, revision: 1, budget: seeded.budget, plan: seeded.plan });
    let gets = 0;
    let posts = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, `/v2/authorized-runs/${seeded.run.id}`);
      assert.equal(init?.method, "GET");
      assert.equal(new Headers(init?.headers).get("idempotency-key"), `${seeded.run.id}:1`);
      assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${process.env.BIOGENIUS_A1_WORKER_TOKEN}`);
      gets += 1;
      if (init?.method === "POST") posts += 1;
      return jsonResponse(200, {
        runId: seeded.run.id, revision: 1, requestDigest: expectedDigest, status: "completed",
        endedAt: new Date(seeded.run.startedAt!.getTime() + 3_000).toISOString(),
        response: { text: "remote result", artifacts: [{ ...staged, metadata: { origin: staged.origin } }] },
      });
    };
    try {
      assert.equal(await workOneAgentRun(), false);
    } finally { globalThis.fetch = originalFetch; }

    assert.equal(gets, 1);
    assert.equal(posts, 0);
    // authorized-v2 terminal evidence is not integrated: getApprovedRunStatus
    // returns null for every non reviewed-v1 protocol, so a digest-matched
    // completion must stay unknown rather than settle from an unverified body.
    const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: seeded.run.id } });
    assert.equal(run.status, "execution_unknown");
    assert.equal(run.billingSettledAt, null);
    const bill = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId: seeded.jobId } });
    const wallet = await appPrisma.userWallet.findUniqueOrThrow({ where: { userId: seeded.userId } });
    assert.equal(bill.status, "running");
    assert.equal(wallet.frozenFen, 1_000);
    assert.equal(await appPrisma.agentArtifact.count({ where: { runId: run.id } }), 0);
    assert.equal(await appPrisma.walletLedger.count({ where: { billId: bill.id, kind: "settle" } }), 0);
    assert.equal(await workOneAgentRun(), false);
    await appPrisma.agentRun.update({ where: { id: run.id }, data: { status: "funding_unknown" } });
  });

  it("keeps completion unknown when a recovered artifact is missing or tampered", async () => {
    const missing = await seedUnknown("missing-recovered-artifact");
    const tampered = await seedUnknown("tampered-recovered-artifact");
    const bytes = Buffer.from("expected artifact bytes\n", "utf8");
    const missingArtifact = await stageRunArtifact({
      runId: missing.run.id, ownerUserId: missing.userId, projectId: missing.run.projectId,
      name: "result.txt", mediaType: "text/plain", bytes,
      origin: { kind: "a1-output", runId: missing.run.id, revision: 1 },
    });
    const tamperedArtifact = await stageRunArtifact({
      runId: tampered.run.id, ownerUserId: tampered.userId, projectId: tampered.run.projectId,
      name: "result.txt", mediaType: "text/plain", bytes,
      origin: { kind: "a1-output", runId: tampered.run.id, revision: 1 },
    });
    await rm(join(artifactRoot, missing.run.id, missingArtifact.sha256));
    const tamperedPath = join(artifactRoot, tampered.run.id, tamperedArtifact.sha256);
    await chmod(tamperedPath, 0o600);
    await writeFile(tamperedPath, "tampered bytes\n");

    const fixtures = [
      { fixture: missing, artifact: missingArtifact },
      { fixture: tampered, artifact: tamperedArtifact },
    ];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input) => {
      const runId = new URL(String(input)).pathname.split("/").at(-1)!;
      const pair = fixtures.find(({ fixture }) => fixture.run.id === runId)!;
      const requestDigest = pyDigest({ runId, inputHash: pair.fixture.inputHash, revision: 1, budget: pair.fixture.budget, plan: pair.fixture.plan });
      return jsonResponse(200, {
        runId, revision: 1, requestDigest, status: "completed",
        endedAt: new Date(pair.fixture.run.startedAt!.getTime() + 3_000).toISOString(),
        response: { text: "must remain unknown", artifacts: [{ ...pair.artifact, metadata: { origin: pair.artifact.origin } }] },
      });
    };
    try {
      assert.equal(await workOneAgentRun(), false);
      assert.equal(await workOneAgentRun(), false);
    } finally { globalThis.fetch = originalFetch; }

    for (const { fixture } of fixtures) {
      const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: fixture.run.id } });
      const bill = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId: fixture.jobId } });
      const wallet = await appPrisma.userWallet.findUniqueOrThrow({ where: { userId: fixture.userId } });
      assert.equal(run.status, "execution_unknown");
      assert.equal(run.billingSettledAt, null);
      assert.equal(bill.status, "running");
      assert.equal(wallet.frozenFen, 1000);
      assert.equal(await appPrisma.agentArtifact.count({ where: { runId: run.id } }), 0);
      await appPrisma.agentRun.update({ where: { id: run.id }, data: { status: "funding_unknown" } });
    }
  });

  it("keeps unproven, missing and digest-mismatched remote outcomes frozen", async () => {
    const scenarios = [
      { label: "running", status: "running" },
      { label: "cancelling", status: "cancel_requested" },
      { label: "unknown", status: "execution_unknown" },
      { label: "cancelled", status: "cancelled" },
      { label: "failed", status: "failed", errorCode: "a1_execution_failed" },
      { label: "mismatch", status: "completed", mismatch: true },
      { label: "notfound", status: "notfound" },
    ] as const;
    const fixtures = [];
    for (const scenario of scenarios) fixtures.push({ scenario, fixture: await seedUnknown(scenario.label) });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input) => {
      const runId = new URL(String(input)).pathname.split("/").at(-1)!;
      const matched = fixtures.find(({ fixture }) => fixture.run.id === runId)!;
      if (matched.scenario.status === "notfound") return jsonResponse(404, { error: "execution_not_found" });
      const digest = pyDigest({ runId, inputHash: matched.fixture.inputHash, revision: 1, budget: matched.fixture.budget, plan: matched.fixture.plan });
      return jsonResponse(200, {
        runId, revision: 1, requestDigest: matched.scenario.mismatch ? "0".repeat(64) : digest,
        status: matched.scenario.status,
        ...(matched.scenario.status === "failed" || matched.scenario.status === "completed" || matched.scenario.status === "cancelled"
          ? { endedAt: new Date(matched.fixture.run.startedAt!.getTime() + 1000).toISOString() } : {}),
        ...(matched.scenario.status === "failed" ? { errorCode: matched.scenario.errorCode } : {}),
        ...(matched.scenario.status === "completed" ? { response: { text: "must not trust mismatched completion" } } : {}),
      });
    };
    try {
      for (const _fixture of fixtures) assert.equal(await workOneAgentRun(), false);
    } finally { globalThis.fetch = originalFetch; }
    for (const { fixture } of fixtures) {
      const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: fixture.run.id } });
      const bill = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId: fixture.jobId } });
      const wallet = await appPrisma.userWallet.findUniqueOrThrow({ where: { userId: fixture.userId } });
      assert.equal(run.status, "execution_unknown");
      assert.equal(run.billingSettledAt, null);
      assert.equal(bill.status, "running");
      assert.equal(wallet.frozenFen, 1000);
      assert.equal(await appPrisma.walletLedger.count({ where: { billId: bill.id, kind: "settle" } }), 0);
    }
    await appPrisma.agentRun.updateMany({ where: { id: { in: fixtures.map(({ fixture }) => fixture.run.id) } }, data: { status: "funding_unknown" } });
  });

  it("keeps a digest-matched whitelisted pre-execution failure unknown", async () => {
    const failed = await seedUnknown("proven-failed");
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input) => {
      const runId = new URL(String(input)).pathname.split("/").at(-1)!;
      assert.equal(runId, failed.run.id);
      const status = "failed";
      const requestDigest = pyDigest({ runId, inputHash: failed.inputHash, revision: 1, budget: failed.budget, plan: failed.plan });
      return jsonResponse(200, {
        runId, revision: 1, requestDigest, status,
        errorCode: "tool_call_budget_enforcement_unavailable",
        endedAt: new Date(failed.run.startedAt!.getTime() + 2_000).toISOString(),
      });
    };
    try {
      assert.equal(await workOneAgentRun(), false);
      assert.equal(await workOneAgentRun(), false);
    } finally { globalThis.fetch = originalFetch; }

    // Same authorized-v2 gap: even a whitelisted pre-execution failure cannot
    // be closed until the remote terminal proof protocol exists.
    const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: failed.run.id } });
    const bill = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId: failed.jobId } });
    const wallet = await appPrisma.userWallet.findUniqueOrThrow({ where: { userId: failed.userId } });
    assert.equal(run.status, "execution_unknown");
    assert.equal(run.billingSettledAt, null);
    assert.equal(bill.status, "running");
    assert.equal(wallet.frozenFen, 1_000);
    assert.equal(await appPrisma.agentRunEvent.count({ where: { runId: failed.run.id, type: "failed" } }), 0);
    await appPrisma.agentRun.update({ where: { id: run.id }, data: { status: "funding_unknown" } });
  });

  // The HTTP fixture tests adapter/recovery semantics only; it is not evidence
  // that Linux namespaces, cgroups, seccomp or filesystem/network isolation ran.
  it("recovers a selected reviewed result only from its exact dispatch receipt and restages provenance", async () => {
    const seeded = await seedReviewedUnknown("reviewed-recovered");
    await appPrisma.agentRun.updateMany({ where: { status: "execution_unknown", id: { not: seeded.run.id } }, data: { status: "funding_unknown" } });
    const previousPolicy = process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY;
    process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = "bwrap-cgroup-v2-deny-v1";
    const sourceLock = JSON.parse(readFileSync(resolve("services/biomni-worker/SOURCE.lock.json"), "utf8")) as { files: Record<string, string> };
    let gets = 0;
    let posts = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (_input, init) => {
      if (init?.method === "POST") { posts += 1; throw new Error("recovery must never resubmit"); }
      gets += 1;
      return jsonResponse(200, {
        runId: seeded.run.id, revision: 1, requestDigest: seeded.expectedDigest, status: "completed",
        endedAt: new Date(seeded.run.startedAt!.getTime() + 3_000).toISOString(),
        response: { text: JSON.stringify({
          tool: "find_restriction_sites", result: { sites: [] },
          provenance: { source: "upstream/biomni/biomni/tool/molecular_biology.py", sourceSha256: sourceLock.files["biomni/tool/molecular_biology.py"], biopythonVersion: "1.88" },
        }), artifacts: [] },
      });
    };
    try {
      assert.equal(await workOneAgentRun(), true);
    } finally {
      globalThis.fetch = originalFetch;
      if (previousPolicy === undefined) delete process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY;
      else process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = previousPolicy;
    }
    assert.equal(gets, 1);
    assert.equal(posts, 0);
    const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: seeded.run.id } });
    assert.equal(run.status, "completed");
    // Execution is terminal, but billing close now requires the trusted
    // close-evidence protocol. Until it is satisfied the run stays unsettled and
    // the durable terminal row drives the retrying reconciler.
    assert.equal(run.billingSettledAt, null);
    assert.ok(await appPrisma.agentRunEvent.findFirst({ where: { runId: run.id, type: "billing_close_pending" } }));
    const artifacts = await appPrisma.agentArtifact.findMany({ where: { runId: run.id } });
    assert.equal(artifacts.length, 1);
    assert.equal(artifacts[0].name, "restriction-sites.json");
    const artifactBytes = await resolveRunArtifactBytes({ runId: run.id, uri: artifacts[0].uri, sha256: artifacts[0].sha256, sizeBytes: Number(artifacts[0].sizeBytes) });
    const artifact = JSON.parse(artifactBytes.toString("utf8")) as { input: { fileId: string; sha256: string }; provenance: { sourceSha256: string } };
    assert.deepEqual(artifact.input, { fileId: seeded.file.id, sha256: seeded.uploadedSha256 });
    assert.equal(artifact.provenance.sourceSha256, sourceLock.files["biomni/tool/molecular_biology.py"]);
    const receipt = await appPrisma.agentRunEvent.findFirstOrThrow({ where: { runId: run.id, type: "reviewed_remote_dispatch" } });
    assert.equal(receipt.payloadJson.includes("GAATTC"), false);
    assert.equal(await appPrisma.walletLedger.count({ where: { billId: `bill_${run.id}`, kind: "settle" } }), 0);
  });

  it("rejects reviewed results with a different source hash without settling or staging artifacts", async () => {
    const seeded = await seedReviewedUnknown("reviewed-wrong-source");
    await appPrisma.agentRun.updateMany({ where: { status: "execution_unknown", id: { not: seeded.run.id } }, data: { status: "funding_unknown" } });
    const saved = process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY;
    process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = "bwrap-cgroup-v2-deny-v1";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse(200, {
      runId: seeded.run.id, revision: 1, requestDigest: seeded.expectedDigest, status: "completed",
      endedAt: new Date(seeded.run.startedAt!.getTime() + 3_000).toISOString(),
      response: { text: JSON.stringify({ tool: "find_restriction_sites", result: { sites: [] }, provenance: {
        source: "upstream/biomni/biomni/tool/molecular_biology.py", sourceSha256: "0".repeat(64), biopythonVersion: "1.88",
      } }), artifacts: [] },
    });
    try { assert.equal(await workOneAgentRun(), false); }
    finally {
      globalThis.fetch = originalFetch;
      if (saved === undefined) delete process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY; else process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = saved;
    }
    const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: seeded.run.id } });
    assert.equal(run.status, "execution_unknown");
    assert.equal(run.billingSettledAt, null);
    assert.equal(await appPrisma.agentArtifact.count({ where: { runId: run.id } }), 0);
    await appPrisma.agentRun.update({ where: { id: run.id }, data: { status: "funding_unknown" } });
  });

  it("leaves reviewed executions unknown when the dispatch receipt or frozen upload cannot be reverified", async () => {
    const missingReceipt = await seedReviewedUnknown("reviewed-no-receipt", { receipt: false });
    const changedUpload = await seedReviewedUnknown("reviewed-changed-upload", { tamperUpload: true });
    await appPrisma.agentRun.updateMany({ where: { status: "execution_unknown", id: { notIn: [missingReceipt.run.id, changedUpload.run.id] } }, data: { status: "funding_unknown" } });
    const previousPolicy = process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY;
    process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = "bwrap-cgroup-v2-deny-v1";
    let calls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => { calls += 1; return jsonResponse(404, { error: "unexpected_status_query" }); };
    try {
      assert.equal(await workOneAgentRun(), false);
      assert.equal(await workOneAgentRun(), false);
    } finally {
      globalThis.fetch = originalFetch;
      if (previousPolicy === undefined) delete process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY;
      else process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = previousPolicy;
    }
    assert.equal(calls, 0);
    for (const fixture of [missingReceipt, changedUpload]) {
      const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: fixture.run.id } });
      const bill = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId: fixture.jobId } });
      const wallet = await appPrisma.userWallet.findUniqueOrThrow({ where: { userId: fixture.userId } });
      assert.equal(run.status, "execution_unknown");
      assert.equal(run.billingSettledAt, null);
      assert.equal(bill.status, "running");
      assert.equal(wallet.frozenFen, 1000);
      assert.equal(await appPrisma.agentArtifact.count({ where: { runId: run.id } }), 0);
      await appPrisma.agentRun.update({ where: { id: run.id }, data: { status: "funding_unknown" } });
    }
  });

  it("accepts reviewed runtime failure only as authenticated terminal proof", async () => {
    const seeded = await seedReviewedUnknown("reviewed-runtime-failed");
    await appPrisma.agentRun.updateMany({ where: { status: "execution_unknown", id: { not: seeded.run.id } }, data: { status: "funding_unknown" } });
    const previousPolicy = process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY;
    process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = "bwrap-cgroup-v2-deny-v1";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse(200, {
      runId: seeded.run.id, revision: 1, requestDigest: seeded.expectedDigest, status: "failed",
      errorCode: "sandbox_timeout", endedAt: new Date(seeded.run.startedAt!.getTime() + 30_000).toISOString(), cleanupVerified: true,
    });
    try { assert.equal(await workOneAgentRun(), true); }
    finally {
      globalThis.fetch = originalFetch;
      if (previousPolicy === undefined) delete process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY;
      else process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = previousPolicy;
    }
    const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: seeded.run.id } });
    assert.equal(run.status, "failed");
    assert.equal(run.errorCode, "sandbox_timeout");
    assert.equal(run.billingSettledAt, null);
    assert.ok(await appPrisma.agentRunEvent.findFirst({ where: { runId: run.id, type: "billing_close_pending" } }));
    assert.equal(await appPrisma.walletLedger.count({ where: { billId: `bill_${run.id}`, kind: "settle" } }), 0);
  });

  it("keeps reviewed runtime failures and cancellations unknown without authenticated cleanup proof", async () => {
    const failed = await seedReviewedUnknown("reviewed-failed-without-cleanup-proof");
    const cancelled = await seedReviewedUnknown("reviewed-cancelled-without-cleanup-proof");
    await appPrisma.agentRun.update({ where: { id: cancelled.run.id }, data: { cancelRequestedAt: new Date() } });
    await appPrisma.agentRun.updateMany({ where: { status: "execution_unknown", id: { notIn: [failed.run.id, cancelled.run.id] } }, data: { status: "funding_unknown" } });
    const previousPolicy = process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY;
    process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = "bwrap-cgroup-v2-deny-v1";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input) => {
      const runId = new URL(String(input)).pathname.split("/").at(-1)!;
      const fixture = runId === failed.run.id ? failed : cancelled;
      return jsonResponse(200, {
        runId, revision: 1, requestDigest: fixture.expectedDigest,
        status: runId === failed.run.id ? "failed" : "cancelled",
        errorCode: runId === failed.run.id ? "sandbox_timeout" : "execution_cancelled",
        endedAt: new Date(fixture.run.startedAt!.getTime() + 30_000).toISOString(),
      });
    };
    try {
      assert.equal(await workOneAgentRun(), false);
      assert.equal(await workOneAgentRun(), false);
    } finally {
      globalThis.fetch = originalFetch;
      if (previousPolicy === undefined) delete process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY;
      else process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = previousPolicy;
    }
    for (const fixture of [failed, cancelled]) {
      const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: fixture.run.id } });
      const bill = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId: fixture.jobId } });
      const wallet = await appPrisma.userWallet.findUniqueOrThrow({ where: { userId: fixture.userId } });
      assert.equal(run.status, "execution_unknown");
      assert.equal(run.billingSettledAt, null);
      assert.equal(bill.status, "running");
      assert.equal(wallet.frozenFen, 1000);
      await appPrisma.agentRun.update({ where: { id: run.id }, data: { status: "funding_unknown" } });
    }
  });

  it("accepts reviewed cancellation only when local intent and remote cleanup proof both exist", async () => {
    const seeded = await seedReviewedUnknown("reviewed-cancelled-with-proof");
    await appPrisma.agentRun.update({ where: { id: seeded.run.id }, data: { cancelRequestedAt: new Date() } });
    await appPrisma.agentRun.updateMany({ where: { status: "execution_unknown", id: { not: seeded.run.id } }, data: { status: "funding_unknown" } });
    const previousPolicy = process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY;
    process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = "bwrap-cgroup-v2-deny-v1";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse(200, {
      runId: seeded.run.id, revision: 1, requestDigest: seeded.expectedDigest, status: "cancelled",
      errorCode: "execution_cancelled", cleanupVerified: true,
      endedAt: new Date(seeded.run.startedAt!.getTime() + 30_000).toISOString(),
    });
    try { assert.equal(await workOneAgentRun(), true); }
    finally {
      globalThis.fetch = originalFetch;
      if (previousPolicy === undefined) delete process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY;
      else process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY = previousPolicy;
    }
    const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: seeded.run.id } });
    const bill = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId: seeded.jobId } });
    const wallet = await appPrisma.userWallet.findUniqueOrThrow({ where: { userId: seeded.userId } });
    assert.equal(run.status, "cancelled");
    assert.equal(run.billingSettledAt, null);
    assert.ok(await appPrisma.agentRunEvent.findFirst({ where: { runId: run.id, type: "billing_close_pending" } }));
    assert.equal(bill.status, "running");
    assert.equal(wallet.frozenFen, 1_000);
  });

  it("keeps completed results frozen when the durable remote time is invalid", async () => {
    const seeded = await seedUnknown("invalid-ended-at");
    const requestDigest = pyDigest({ runId: seeded.run.id, inputHash: seeded.inputHash, revision: 1, budget: seeded.budget, plan: seeded.plan });
    const invalidTimes = [new Date(Date.now() + 60 * 60_000), new Date(seeded.run.startedAt!.getTime() - 120_000)];
    let timeIndex = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => jsonResponse(200, {
      runId: seeded.run.id, revision: 1, requestDigest, status: "completed",
      endedAt: invalidTimes[timeIndex++].toISOString(), response: { text: "invalid remote timestamp" },
    });
    try {
      assert.equal(await workOneAgentRun(), false);
      assert.equal(await workOneAgentRun(), false);
    }
    finally { globalThis.fetch = originalFetch; }
    const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: seeded.run.id } });
    const wallet = await appPrisma.userWallet.findUniqueOrThrow({ where: { userId: seeded.userId } });
    assert.equal(run.status, "execution_unknown");
    assert.equal(run.billingSettledAt, null);
    assert.equal(wallet.frozenFen, 1000);
    await appPrisma.agentRun.update({ where: { id: run.id }, data: { status: "funding_unknown" } });
  });

  it("does not query remote status for an approved native-tool plan", async () => {
    const seeded = await seedUnknown("native-tool");
    const revision = await appPrisma.agentPlanRevision.findUniqueOrThrow({ where: { id: seeded.run.approvedPlanRevisionId! } });
    const nativePlan = { ...seeded.plan, biomniTool: "native-test-tool" };
    await appPrisma.agentPlanRevision.update({ where: { id: revision.id }, data: { planJson: JSON.stringify(nativePlan) } });
    let calls = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => { calls += 1; return jsonResponse(404, { error: "unexpected_status_query" }); };
    try { assert.equal(await workOneAgentRun(), false); }
    finally { globalThis.fetch = originalFetch; }
    assert.equal(calls, 0);
    assert.equal((await appPrisma.agentRun.findUniqueOrThrow({ where: { id: seeded.run.id } })).status, "execution_unknown");
    await appPrisma.agentRun.update({ where: { id: seeded.run.id }, data: { status: "funding_unknown" } });
  });

  it("retains funds after runtime budget errors and interrupted response bodies", async () => {
    for (const mode of ["runtime-budget", "interrupted-body", "fetch-timeout"] as const) {
      const seeded = await seedUnknown(mode);
      await appPrisma.agentRun.update({ where: { id: seeded.run.id }, data: { status: "queued" } });
      const originalFetch = globalThis.fetch;
      const { executeApprovedPlan } = await import("../services/biomni-worker/adapter");
      let posted = 0, prepared = 0, bodyReads = 0;
      globalThis.fetch = async (_input, init) => {
        assert.equal(init?.method, "POST");
        assert.equal(new URL(String(_input)).pathname, "/v2/authorized-runs/execute");
        assert.equal(new Headers(init?.headers).get("x-biogenius-dispatch-id"), "d".repeat(64));
        posted += 1;
        // Cover the cancellation race for budget errors, and the ordinary
        // running-state path for stream failures (which used to settle funds).
        if (mode === "runtime-budget") {
          await appPrisma.agentRun.update({ where: { id: seeded.run.id }, data: { status: "cancelling", cancelRequestedAt: new Date() } });
        }
        if (mode === "runtime-budget") return jsonResponse(502, { error: "tool_call_budget_exceeded" });
        if (mode === "fetch-timeout") throw new DOMException("synthetic request timeout", "TimeoutError");
        return new Response(new ReadableStream<Uint8Array>({
          pull(controller) { bodyReads += 1; controller.error(new TypeError("connection reset after response headers")); },
        }, { highWaterMark: 0 }), { status: 202, headers: { "content-type": "application/json" } });
      };
      try {
        // The prior fixture predated the mandatory authority gate. This test
        // supplies a synthetic envelope only to exercise post-dispatch errors;
        // it does not claim a real ticket or grant has been verified.
        assert.equal(await workOneAgentRun(input => executeApprovedPlan({
          ...input,
          prepareA1Dispatch: async requestDigest => {
            prepared += 1;
            return { ticket: "test-only-ticket", dispatchId: "d".repeat(64), requestDigest,
              approvedContentDigest: "a".repeat(64), expiresAt: Date.now() + 30_000,
              holder: { executionId: "test-execution", instance: "test-instance", startNonce: "test-nonce", epoch: 1 } };
          },
          waitA1Completion: async () => { throw new Error("unexpected_completion_monitor"); },
        })), true);
      }
      finally { globalThis.fetch = originalFetch; }
      assert.equal(prepared, 1, mode);
      assert.equal(posted, 1, mode);
      if (mode === "interrupted-body") assert.equal(bodyReads, 1, mode);
      const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: seeded.run.id } });
      const bill = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId: seeded.jobId } });
      const wallet = await appPrisma.userWallet.findUniqueOrThrow({ where: { userId: seeded.userId } });
      assert.equal(run.status, "execution_unknown", mode);
      assert.equal(run.billingSettledAt, null, mode);
      assert.equal(bill.status, "running", mode);
      assert.equal(wallet.frozenFen, 1000, mode);
      assert.equal(await appPrisma.walletLedger.count({ where: { billId: bill.id, kind: "settle" } }), 0);
      await appPrisma.agentRun.update({ where: { id: run.id }, data: { status: "funding_unknown" } });
    }
  });

  it("fails closed before dispatch when no dispatch authority is configured", async () => {
    // Dispatch now requires the A1 grant authority. Without it the worker must
    // stop before any remote call, so a 503-based cancellation proof can never
    // be produced and the run closes as a pre-execution failure with funds
    // still frozen until the close-evidence reconciler runs.
    const disabled = await seedUnknown("cancel-a1-disabled");
    const counter = await seedUnknown("cancel-counter-disabled");
    for (const fixture of [disabled, counter]) {
      await appPrisma.agentRun.update({ where: { id: fixture.run.id }, data: { status: "queued" } });
    }
    let requests = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      requests += 1;
      throw new Error("dispatch must be blocked before any remote call");
    };
    try {
      assert.equal(await workOneAgentRun(), true);
      assert.equal(await workOneAgentRun(), true);
    } finally { globalThis.fetch = originalFetch; }
    assert.equal(requests, 0, "no remote dispatch without a dispatch authority");

    for (const fixture of [disabled, counter]) {
      const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: fixture.run.id } });
      const bill = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId: fixture.jobId } });
      const wallet = await appPrisma.userWallet.findUniqueOrThrow({ where: { userId: fixture.userId } });
      assert.equal(run.status, "failed");
      assert.equal(run.errorCode, "dispatch_authority_unconfigured");
      assert.equal(run.billingSettledAt, null);
      assert.ok(await appPrisma.agentRunEvent.findFirst({ where: { runId: run.id, type: "billing_close_pending" } }));
      assert.equal(bill.status, "running");
      assert.equal(wallet.frozenFen, 1_000);
      assert.equal(await appPrisma.walletLedger.count({ where: { billId: bill.id, kind: "settle" } }), 0);
    }
  });

  it("uses a terminal CAS so concurrent polls cannot create duplicate artifacts or settlements", async () => {
    const seeded = await seedUnknown("concurrent");
    const requestDigest = pyDigest({ runId: seeded.run.id, inputHash: seeded.inputHash, revision: 1, budget: seeded.budget, plan: seeded.plan });
    let release!: () => void;
    const barrier = new Promise<void>((resolveBarrier) => { release = resolveBarrier; });
    let arrivals = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      arrivals += 1;
      if (arrivals === 2) release();
      await barrier;
      return jsonResponse(200, { runId: seeded.run.id, revision: 1, requestDigest, status: "completed", endedAt: new Date(seeded.run.startedAt!.getTime() + 3_000).toISOString(), response: { text: "once" } });
    };
    try {
      const results = await Promise.all([workOneAgentRun(), workOneAgentRun()]);
      // authorized-v2 never resolves here, so neither poll may claim the run.
      assert.equal(results.filter(Boolean).length, 0);
    } finally { globalThis.fetch = originalFetch; }
    assert.equal(arrivals, 2);
    assert.equal(await appPrisma.agentArtifact.count({ where: { runId: seeded.run.id } }), 0);
    assert.equal(await appPrisma.agentRunEvent.count({ where: { runId: seeded.run.id, type: "completed" } }), 0);
    const run = await appPrisma.agentRun.findUniqueOrThrow({ where: { id: seeded.run.id } });
    assert.equal(run.status, "execution_unknown");
    assert.equal(run.billingSettledAt, null);
    const bill = await appPrisma.taskBill.findUniqueOrThrow({ where: { jobId: seeded.jobId } });
    assert.equal(await appPrisma.walletLedger.count({ where: { billId: bill.id, kind: "settle" } }), 0);
  });
  it("refuses unknown recovery without a dispatch provenance marker", async () => {
    const seeded = await seedUnknown("missing-dispatch-marker", { provenance: false });
    await appPrisma.agentRun.updateMany({ where: { status: "execution_unknown", id: { not: seeded.run.id } }, data: { status: "funding_unknown" } });
    const originalFetch = globalThis.fetch;
    let requests = 0;
    globalThis.fetch = async () => { requests++; throw new Error("unproven history must not reach remote recovery"); };
    try { assert.equal(await workOneAgentRun(), false); }
    finally { globalThis.fetch = originalFetch; }
    assert.equal(requests, 0);
    const run = await appPrisma.agentRun.findUniqueOrThrow({where:{id:seeded.run.id}});
    assert.equal(run.status,"execution_unknown");
    assert.equal(run.billingSettledAt,null);
    assert.equal((await appPrisma.userWallet.findUniqueOrThrow({where:{userId:seeded.userId}})).frozenFen,1000);
    assert.equal(await appPrisma.walletLedger.count({where:{billId:`bill_${run.id}`,kind:{in:["settle","forfeit"]}}}),0);
  });

});
