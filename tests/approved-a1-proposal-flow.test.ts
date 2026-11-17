import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";

import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";
import { fundingEpochDigest, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
// These flows assert the frozen gate's retained-freeze close contract, so the
// gate is pinned here rather than inherited from the runner environment.
process.env.BIOGENIUS_A1_GATE = "frozen";
const fixtureVerifier: FundingEpochVerifier = async claim => ({authorized:true,epochId:claim.epochId,protocol:claim.protocol,authority:claim.authority,scopeJson:claim.scopeJson,evidenceDigest:claim.evidenceDigest});

// Bind a new private database BEFORE loading any application module.
const root = mkdtempSync(join(tmpdir(), "approved-a1-route-"));
process.env.DATABASE_URL = `file:${join(root, "test.db").replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.BIOGENIUS_CHAT_LLM = "0";
process.env.BIOGENIUS_POLLER_ENABLED = "0";
process.env.BIOGENIUS_A1_WORKER_TOKEN = "synthetic-local-test-token-not-a-credential";
process.env.SESSION_SECRET = "synthetic-a1-route-session-only";
let prisma: typeof import("../src/lib/db").prisma;
let registry: typeof import("../src/lib/agent/biomni/registry");
let engine: typeof import("../src/lib/agent/engine");
let auth: typeof import("../src/lib/auth");
let work: typeof import("../services/biomni-worker/worker").workOneAgentRun;
let rpc: Server;
const received: Record<string, any>[] = [];

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(join(root, "test.db")).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  // Prisma cannot express CHECK/trigger readiness; install canonical A1 runtime SQL
  // so submission→approval provenance/funding gates match production (same as a1-dispatch-worker).
  const migrated = new DatabaseSync(join(root, "test.db"));
  try {
    migrated.exec("BEGIN IMMEDIATE");
    for (const table of ["AgentExecutionGrant", "RuntimeBillingCloseEvidence", "RuntimeBillingCloseIntent", "RuntimeExecutionProvenance", "RuntimeNeverStartedCancelProof", "RuntimeFundingDecision", "RuntimeFundingOrigin", "RuntimeFundingEpoch", "AgentModelRegistrationReceipt", "RuntimePrestartFailureFence"]) {
      const count = migrated.prepare(`SELECT count(*) AS n FROM "${table}"`).get();
      assert.equal(Number(count?.n), 0, `refusing to replace nonempty ${table}`);
      migrated.exec(`DROP TABLE "${table}"`);
    }
    for (const sql of [
      "prisma/sql/20261030_a1_registration_receipt.sql",
      "prisma/sql/20261102_a1_execution_grant.sql",
      "prisma/sql/20261102_a1_closing_seal.sql",
      "prisma/sql/20261102_runtime_billing_close_intent.sql",
      "prisma/sql/20261102_runtime_execution_provenance.sql",
      "prisma/sql/20261102_runtime_never_started_cancel.sql",
      "prisma/sql/20261102_runtime_funding_origin.sql",
      "prisma/sql/20261102_runtime_execution_outcome.sql",
      "prisma/sql/20261102_runtime_prestart_failure_fence.sql",
      "prisma/sql/20261102_a1_runtime_principal.sql",
    ]) migrated.exec(readFileSync(resolve(sql), "utf8"));
    migrated.exec("COMMIT");
    migrated.exec(readFileSync(resolve("prisma/sql/20261102_a1_dispatch_epoch.sql"), "utf8"));
  } catch (error) { migrated.exec("ROLLBACK"); throw error; } finally { migrated.close(); }
  setFundingFixtureResolverForTests(async identity => ({epochId:`fixture-${identity.userId}`,options:{testOnlyVerifier:fixtureVerifier}}));
  ({ prisma } = await import("../src/lib/db"));
  // The approval route freezes the A1 model policy into AgentModelApproval.
  // Seed the operator policy once so these route-flow tests exercise the
  // approval path instead of failing with a1_model_policy_unavailable.
  await prisma.platformConfig.create({ data: {
    namespace: "model-routing", key: "a1-platform-model-policy", version: 1,
    updatedByAdminId: "approved-a1-flow-test",
    valueJson: JSON.stringify({
      enabled: true, model: "deepseek-chat", rateVersion: "v1", rateSource: "operator",
      inputMicrofenPerMillion: 10, outputMicrofenPerMillion: 20, promptValidatorId: "bound-v1",
      contextSource: "operator", validUntil: "2099-01-01T00:00:00.000Z",
      maxCostMicrofen: 100, maxRequests: 2, maxPromptTokens: 1000, maxCompletionTokens: 100,
    }),
  } });
  // Synthetic operator docker policy in this private DB only (same shape as
  // approved-a1-input-staging / agent-runtime): no image is pulled or deployed.
  await prisma.platformConfig.create({ data: {
    namespace: "a1-execution", key: "docker-policy", version: 1, updatedByAdminId: "approved-a1-flow-test",
    valueJson: JSON.stringify({ schema: 1, executorSelector: "a1-broker-docker-v1",
      policyVersion: "a1-docker-policy-candidate-v1", outputPolicyVersion: "a1-output-policy-candidate-v1",
      image: `fixture.invalid/synthetic-only-not-for-deployment@sha256:${"a".repeat(64)}`,
      resources: { total_memory_mib: 512, controller_memory_mib: 64, payload_memory_mib: 448,
        total_cpu_millis: 1000, controller_cpu_millis: 100, payload_cpu_millis: 900,
        cumulative_cpu_millis: 30000, pids: 64, scratch_mib: 64, wall_seconds: 30 } }),
  } });
  registry = await import("../src/lib/agent/biomni/registry");
  engine = await import("../src/lib/agent/engine");
  auth = await import("../src/lib/auth");
  ({ workOneAgentRun: work } = await import("../services/biomni-worker/worker"));
  // REAL loopback HTTP transport, a labeled RPC refusal fixture, NOT A1.
  rpc = createServer(async (req, res) => {
    let body = ""; for await (const chunk of req) body += chunk;
    assert.equal(req.url, "/v1/approved-runs/execute");
    assert.equal(req.headers.authorization, "Bearer synthetic-local-test-token-not-a-credential");
    received.push(JSON.parse(body));
    res.writeHead(503, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "tool_call_budget_enforcement_unavailable" }));
  });
  await new Promise<void>(resolve => rpc.listen(0, "127.0.0.1", resolve));
  process.env.BIOGENIUS_A1_WORKER_URL = `http://127.0.0.1:${(rpc.address() as { port: number }).port}`;
});
after(async () => {
  if (rpc) await new Promise<void>(resolve => rpc.close(() => resolve()));
  await prisma?.$disconnect(); await rm(root, { recursive: true, force: true });
});

async function seedFundingEpoch(userId: string, projectId: string) {
  const scopeJson = JSON.stringify({projectId,userId,version:1});
  const evidenceJson = JSON.stringify({deploymentId:"synthetic-runtime-fixture",inFlightReconciled:true,oldEntrypointsDisabled:true,verificationRecordId:"synthetic-runtime-fixture"});
  const epoch = {epochId:`fixture-${userId}`,protocol:"local-funding-origin-v1" as const,authority:"local" as const,scopeJson,evidenceJson};
  await prisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)",epoch.epochId,epoch.protocol,epoch.authority,scopeJson,evidenceJson,fundingEpochDigest(epoch),"active");
}

async function owner() {
  const id = randomUUID();
  const user = await prisma.user.create({ data: { id, phone: id, nickname: "synthetic", orgName: "test", wallet: { create: { availableFen: 100_000_000 } } } });
  const project = await prisma.project.create({ data: { userId: id, name: "synthetic" } });
  await seedFundingEpoch(id, project.id);
  const conversation = await prisma.conversation.create({ data: { userId: id, projectId: project.id, title: "test" } });
  return { user, project, conversation, token: await auth.createUserSession(id) };
}
const argsFor = (tool: import("../src/lib/agent/biomni/registry").BioAgentToolMeta) => Object.fromEntries(tool.params.filter(p => p.required).map(p => [p.name, p.type === "string[]" ? ["synthetic.txt"] : p.type === "boolean" ? true : ["integer", "number"].includes(p.type) ? 1 : "synthetic-input"]));

/** A drafted run's sealed revision 1, as the card and the approval route see it. */
async function sealedSnapshot(runId: string) {
  const revision = await prisma.agentPlanRevision.findUniqueOrThrow({ where: { runId_revision: { runId, revision: 1 } } });
  return JSON.parse(revision.planJson) as { params: Record<string, unknown> };
}

test("every routed tool seals an owned, visible run with no legacy dispatch aliases or spending", async () => {
  const f = await owner();
  for (const tool of registry.BIOAGENT_TOOLS.filter(t => t.kind === "routed")) {
    let id = "";
    const result = await engine.dispatchAgentTool(tool.name, JSON.stringify(argsFor(tool)), { projectId: f.project.id, userId: f.user.id, conversationId: f.conversation.id, mayDraft: true, onProposal: async runId => { id = runId; } });
    assert.match(result, /BioAgent A1/); assert.ok(id);
    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id } });
    assert.equal(run.status, "waiting_for_approval");
    // The draft is the run: no plan row stands between the tool and execution.
    assert.equal(run.planId, null); assert.equal(run.conversationId, f.conversation.id);
    const params = (await sealedSnapshot(id)).params;
    assert.equal(params.execution, "a1"); assert.equal(params.biomniTool, undefined); assert.equal(params.biomniArgs, undefined);
    if (tool.name === "propose_official_biomni_research") {
      assert.equal(params.requestedBiomniTool, undefined);
      assert.deepEqual((params.a1ResearchContext as Record<string, unknown>).requestedOfficialTools, []);
    } else {
      assert.equal(params.requestedBiomniTool, tool.name); assert.match(String(params.goal), new RegExp(tool.name));
      assert.deepEqual(params.requestedBiomniArgs, argsFor(tool));
    }
  }
  assert.equal(await prisma.analysisPlan.count(), 0);
  assert.equal(await prisma.job.count({ where: { userId: f.user.id } }), 0);
  assert.equal((await prisma.userWallet.findUniqueOrThrow({ where: { userId: f.user.id } })).frozenFen, 0);
});

test("clarify/read-only tool turn never creates an A1 proposal; invalid arguments and cross-owner projects reject", async () => {
  const f = await owner(), other = await owner(); const tool = registry.BIOAGENT_TOOLS.find(t => t.kind === "routed")!;
  const before = await prisma.analysisPlan.count();
  await engine.dispatchAgentTool(tool.name, JSON.stringify(argsFor(tool)), { projectId: f.project.id, userId: f.user.id, mayDraft: false });
  assert.match(await registry.runBiomniTool(tool.name, "{}", { projectId: f.project.id, userId: f.user.id }), /请先补充/);
  assert.match(await registry.runBiomniTool(tool.name, "null", { projectId: f.project.id, userId: f.user.id }), /JSON 对象/);
  assert.match(await registry.runBiomniTool(tool.name, JSON.stringify(argsFor(tool)), { projectId: other.project.id, userId: f.user.id }), /错误/);
  assert.equal(await prisma.analysisPlan.count(), before);
});

test("an official source tool outside the curated registry reaches a visible A1 proposal without fake in-process dispatch", async () => {
  const f = await owner(); let id = "";
  const result = await engine.dispatchAgentTool("propose_official_biomni_research", JSON.stringify({ goal: "Annotate the open reading frames in my uploaded sequence", tool_names: ["annotate_open_reading_frames"] }), { projectId:f.project.id, userId:f.user.id, conversationId:f.conversation.id, mayDraft:true, onProposal:async planId=>{id=planId;} });
  assert.match(result,/BioAgent A1/);assert.ok(id);
  const params = (await sealedSnapshot(id)).params;
  assert.equal(params.execution,"a1");assert.equal(params.biomniTool,undefined);
  assert.deepEqual((params.a1ResearchContext as Record<string,unknown>).requestedOfficialTools,["annotate_open_reading_frames"]);
  assert.match(String(params.goal),/annotate_open_reading_frames/);
  assert.equal((await prisma.agentRun.findUniqueOrThrow({where:{id}})).planId,null);
  let emptyId = "";
  const empty = await engine.dispatchAgentTool("propose_official_biomni_research", JSON.stringify({ goal: "Let official A1 select the appropriate tools", tool_names: [] }), { projectId:f.project.id, userId:f.user.id, conversationId:f.conversation.id, mayDraft:true, onProposal:async planId=>{emptyId=planId;} });
  assert.match(empty,/BioAgent A1/);assert.ok(emptyId);
  const emptyParams=(await sealedSnapshot(emptyId)).params;
  assert.deepEqual((emptyParams.a1ResearchContext as Record<string,unknown>).requestedOfficialTools,[]);

});
async function proposal(f: Awaited<ReturnType<typeof owner>>) {
  const { createA1RunProposal } = await import("../src/lib/agent/runtime/a1-proposal");
  return createA1RunProposal({ userId: f.user.id, projectId: f.project.id, conversationId: f.conversation.id, pipelineId: "biogenius-v1", cpus: 1, memMb: 512, timeSec: 30, params: { goal: "Explain synthetic test result" } });
}

/**
 * Approve exactly as the task card does: the sealed revision's hash and budget
 * are posted back to the run's revision-1 approval route. The caller cannot
 * widen either — the route re-reads them from the sealed snapshot.
 */
async function approve(runId: string, token: string, extra: Record<string, unknown> = {}, raw?: string) {
  const { POST } = await import("../src/app/api/agent-runs/[id]/plans/[revision]/approve/route");
  const revision = await prisma.agentPlanRevision.findUniqueOrThrow({ where: { runId_revision: { runId, revision: 1 } } });
  const body = raw ?? JSON.stringify({ inputHash: revision.inputHash, budget: JSON.parse(revision.budgetJson), ...extra });
  return POST(new Request(`http://localhost/api/agent-runs/${runId}/plans/1/approve`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body,
  }), { params: Promise.resolve({ id: runId, revision: "1" }) });
}

test("explicit approval funds the run and reaches the same runtime worker gate", async () => {
  const f = await owner(); const proposed = await proposal(f);
  assert.equal((await prisma.agentRun.findUniqueOrThrow({ where: { id: proposed.runId } })).status, "waiting_for_approval");

  const response = await approve(proposed.runId, f.token);
  assert.equal(response.status, 200, await response.clone().text());
  const { run } = await response.json() as { run: { id: string; status: string } };
  assert.equal(run.status, "queued");
  const job = await prisma.job.findUniqueOrThrow({ where: { id: `ar_${proposed.runId}` } });
  assert.equal(job.adapter, "agent-runtime"); assert.equal(job.planId, null);
  assert.equal(await prisma.taskBill.count({ where: { jobId: job.id } }), 1);
  // Approval is not repeatable: a second click must not fund a second job.
  assert.equal((await approve(proposed.runId, f.token)).status, 409);
  assert.equal(await prisma.taskBill.count({ where: { jobId: job.id } }), 1);
  assert.equal(await prisma.analysisPlan.count(), 0);

  assert.equal(await work(), true);
  // #345 fail-closed: policy approval is not a model registration acknowledgement,
  // so the worker must refuse before any A1 HTTP dispatch.
  assert.equal(received.length, 0, "model registration gate must refuse before A1 HTTP");
  const ended = await prisma.agentRun.findUniqueOrThrow({ where: { id: proposed.runId } });
  assert.equal(ended.status, "failed"); assert.notEqual(ended.status, "completed");
  assert.equal(ended.errorCode, "a1_model_registration_unconfirmed");
  // Registration refusal is pre-execution, but billing close evidence is only
  // produced by trusted never-started/financial-close producers. Until that
  // evidence exists, closeRuntimeBilling records billing_close_pending and
  // leaves the freeze (same tip contract as input-staging unsettled bills).
  const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: f.user.id } });
  const closePending = await prisma.agentRunEvent.findFirst({ where: { runId: proposed.runId, type: "billing_close_pending" } });
  if (wallet.frozenFen === 0) {
    assert.equal(ended.billingSettledAt != null, true);
  } else {
    assert.ok(wallet.frozenFen > 0);
    assert.ok(closePending, "unsettled freeze must be visible as billing_close_pending");
    assert.equal(ended.billingSettledAt, null);
  }
  assert.equal(received.length, 0, "retry never resubmits a failed/unknown run");
});

test("someone else's run and an invented warning acknowledgement never fund", async () => {
  const f = await owner(), other = await owner(); const proposed = await proposal(f);
  assert.equal((await approve(proposed.runId, other.token)).status, 404);
  const invented = await approve(proposed.runId, f.token, { acknowledgedWarnings: ["invented-warning"] });
  assert.equal(invented.status, 409, await invented.clone().text());
  assert.equal((await invented.clone().json() as { error: string }).error, "scientific_acknowledgements_invalid");
  assert.equal(await prisma.taskBill.count({ where: { userId: f.user.id } }), 0);
  assert.equal(await prisma.agentRunEvent.count({ where: { runId: proposed.runId, type: { in: ["plan_approved", "queued"] } } }), 0);
  assert.equal((await prisma.agentRun.findUniqueOrThrow({ where: { id: proposed.runId } })).status, "waiting_for_approval");
});

test("approval bodies that cannot be verified are rejected before any write", async () => {
  const f = await owner(); const proposed = await proposal(f);
  for (const raw of ["{broken", "null", "[]"]) {
    assert.equal((await approve(proposed.runId, f.token, {}, raw)).status, 400);
  }
  const revision = await prisma.agentPlanRevision.findUniqueOrThrow({ where: { runId_revision: { runId: proposed.runId, revision: 1 } } });
  // A hash or budget that does not match the sealed revision is a conflict.
  assert.equal((await approve(proposed.runId, f.token, { inputHash: "a".repeat(64) })).status, 409);
  assert.equal((await approve(proposed.runId, f.token, { budget: { ...JSON.parse(revision.budgetJson), maxCostFen: 0 } })).status, 409);
  assert.equal(await prisma.job.count({ where: { userId: f.user.id } }), 0);
  assert.equal(await prisma.taskBill.count({ where: { userId: f.user.id } }), 0);
  assert.equal((await prisma.agentRun.findUniqueOrThrow({ where: { id: proposed.runId } })).status, "waiting_for_approval");
});

test("a sealed snapshot changed after review is not silently approved", async () => {
  const f = await owner(); const proposed = await proposal(f);
  const revision = await prisma.agentPlanRevision.findUniqueOrThrow({ where: { runId_revision: { runId: proposed.runId, revision: 1 } } });
  const snapshot = JSON.parse(revision.planJson) as Record<string, unknown>;
  await prisma.agentPlanRevision.update({ where: { id: revision.id }, data: {
    planJson: JSON.stringify({ ...snapshot, sampleCount: 2,
      params: { ...(snapshot.params as Record<string, unknown>), goal: "changed after review" } }),
  } });
  const response = await approve(proposed.runId, f.token);
  assert.equal(response.status, 409, await response.clone().text());
  assert.equal((await response.json() as { error: string }).error, "plan_inputs_changed");
  assert.equal(await prisma.job.count({ where: { userId: f.user.id } }), 0);
  assert.equal(await prisma.taskBill.count({ where: { userId: f.user.id } }), 0);
});

test("unconfigured A1 refuses before financial approval instead of falling back to the old scheduler", async () => {
  const f = await owner(); const proposed = await proposal(f);
  const base = process.env.BIOGENIUS_A1_WORKER_URL; delete process.env.BIOGENIUS_A1_WORKER_URL;
  try { assert.equal((await approve(proposed.runId, f.token)).status, 503); }
  finally { process.env.BIOGENIUS_A1_WORKER_URL = base; }
  assert.equal(await prisma.job.count({ where: { userId: f.user.id } }), 0);
  assert.equal((await prisma.agentRun.findUniqueOrThrow({ where: { id: proposed.runId } })).status, "waiting_for_approval");
});
