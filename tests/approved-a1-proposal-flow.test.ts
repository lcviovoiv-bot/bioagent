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
let confirm: typeof import("../src/app/api/plans/[id]/confirm/route").POST;
let lock: typeof import("../src/lib/plan/lock").lockChatPlan;
let work: typeof import("../services/biomni-worker/worker").workOneAgentRun;
let rpc: Server;
const received: Record<string, any>[] = [];

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(join(root, "test.db")).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  // Prisma cannot express CHECK/trigger readiness; install canonical A1 runtime SQL
  // so confirm→createRun provenance/funding gates match production (same as a1-dispatch-worker).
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
  ({ POST: confirm } = await import("../src/app/api/plans/[id]/confirm/route"));
  ({ lockChatPlan: lock } = await import("../src/lib/plan/lock"));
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
function request(token: string, body: unknown = {}) {
  return new Request("http://localhost/api/plans/test/confirm", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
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
  const { createA1Proposal } = await import("../src/lib/agent/runtime/a1-proposal");
  return createA1Proposal({ userId: f.user.id, projectId: f.project.id, conversationId: f.conversation.id, pipelineId: "biogenius-v1", cpus: 1, memMb: 512, timeSec: 30, params: { goal: "Explain synthetic test result" } });
}

test("task-card explicit approval reaches SAME runtime ledger/worker gate; pre-execution refusal refunds honestly", async () => {
  const f = await owner(); const plan = await proposal(f);
  assert.equal((await confirm(request(f.token), { params: Promise.resolve({ id: plan.id }) })).status, 409);
  assert.equal(await prisma.agentRun.count({ where: { userId: f.user.id } }), 0);
  await lock(plan.id, f.user.id);
  const response = await confirm(request(f.token), { params: Promise.resolve({ id: plan.id }) });
  assert.equal(response.status, 200, await response.clone().text());
  const data = await response.json(); assert.equal(data.job.adapter, "agent-runtime"); assert.equal(data.run.status, "queued");
  assert.equal((await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } })).status, "confirmed");
  const replay = await confirm(request(f.token), { params: Promise.resolve({ id: plan.id }) });
  assert.equal(replay.status, 200); assert.equal((await replay.json()).job.id, data.job.id);
  assert.equal((await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } })).status, "confirmed");
  assert.equal(await prisma.agentRun.count({ where: { planId: plan.id } }), 1);
  assert.equal(await prisma.taskBill.count({ where: { jobId: data.job.id } }), 1);
  assert.equal(await work(), true);
  // #345 fail-closed: policy approval is not a model registration acknowledgement,
  // so the worker must refuse before any A1 HTTP dispatch.
  assert.equal(received.length, 0, "model registration gate must refuse before A1 HTTP");
  const ended = await prisma.agentRun.findUniqueOrThrow({ where: { id: data.run.id } });
  assert.equal(ended.status, "failed"); assert.notEqual(ended.status, "completed");
  assert.equal(ended.errorCode, "a1_model_registration_unconfirmed");
  // Registration refusal is pre-execution, but billing close evidence is only
  // produced by trusted never-started/financial-close producers. Until that
  // evidence exists, closeRuntimeBilling records billing_close_pending and
  // leaves the freeze (same tip contract as input-staging unsettled bills).
  const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: f.user.id } });
  const closePending = await prisma.agentRunEvent.findFirst({ where: { runId: data.run.id, type: "billing_close_pending" } });
  if (wallet.frozenFen === 0) {
    assert.equal(ended.billingSettledAt != null, true);
  } else {
    assert.ok(wallet.frozenFen > 0);
    assert.ok(closePending, "unsettled freeze must be visible as billing_close_pending");
    assert.equal(ended.billingSettledAt, null);
  }
  assert.equal((await confirm(request(f.token), { params: Promise.resolve({ id: plan.id }) })).status, 409);
  assert.equal(received.length, 0, "retry never resubmits a failed/unknown run");
});

test("changed approved input, demo substitution, cross-user and thread overrides never create another execution", async () => {
  const f = await owner(), other = await owner(); const plan = await proposal(f); await lock(plan.id, f.user.id);
  const ctx = { params: Promise.resolve({ id: plan.id }) };
  assert.equal((await confirm(request(other.token), ctx)).status, 404);
  assert.equal((await confirm(request(f.token, { useDemoData: true }), ctx)).status, 409);
  assert.equal((await confirm(request(f.token, { conversationId: other.conversation.id }), ctx)).status, 409);
  assert.equal((await confirm(request(f.token), ctx)).status, 200);
  const saved = await prisma.analysisPlan.findUniqueOrThrow({ where: { id: plan.id } });
  await prisma.analysisPlan.update({ where: { id: plan.id }, data: { paramsJson: JSON.stringify({ ...JSON.parse(saved.paramsJson), goal: "mutated" }) } });
  assert.equal((await confirm(request(f.token), ctx)).status, 409);
  assert.equal(await prisma.agentRun.count({ where: { planId: plan.id } }), 1);
});

test("old thread plans explicitly relock into A1", async () => {
  const f = await owner(); const { createDraftPlan } = await import("../src/lib/hpc/jobs");
  const p = await createDraftPlan({ userId: f.user.id, projectId: f.project.id, conversationId: f.conversation.id, pipelineId: "biogenius-v1", params: { goal: "legacy", biomniTool: "run_python_repl", biomniArgs: { code: "print(1)" } } });
  const next = await lock(p.id, f.user.id); const params = JSON.parse(next.paramsJson);
  assert.equal(params.execution, "a1"); assert.equal(params.biomniTool, undefined);
});

test("invalid confirmation JSON is rejected before any run or financial write", async () => {
  const f = await owner(); const plan = await proposal(f); await lock(plan.id, f.user.id);
  for (const raw of ["{broken", "null", "[]"]) {
    const req = new Request("http://localhost/api/plans/test/confirm", { method: "POST", headers: { authorization: `Bearer ${f.token}`, "content-type": "application/json" }, body: raw });
    assert.equal((await confirm(req, { params: Promise.resolve({ id: plan.id }) })).status, 400);
  }
  assert.equal(await prisma.agentRun.count({ where: { planId: plan.id } }), 0);
  assert.equal(await prisma.job.count({ where: { planId: plan.id } }), 0);
});

test("a changed sample count invalidates an existing approval snapshot without creating a second freeze", async () => {
  const f = await owner(); const plan = await proposal(f); await lock(plan.id, f.user.id);
  const ctx = { params: Promise.resolve({ id: plan.id }) };
  assert.equal((await confirm(request(f.token), ctx)).status, 200);
  await prisma.analysisPlan.update({ where: { id: plan.id }, data: { sampleCount: 2 } });
  assert.equal((await confirm(request(f.token), ctx)).status, 409);
  assert.equal(await prisma.agentRun.count({ where: { planId: plan.id } }), 1);
});

test("changing the goal between bridge hash and runtime creation is not silently approved", async () => {
  const f = await owner(); const plan = await proposal(f); await lock(plan.id, f.user.id);
  const delegate = prisma.project as any;
  const original = delegate.findFirst;
  delegate.findFirst = async (...args: unknown[]) => {
    await prisma.analysisPlan.update({ where: { id: plan.id }, data: { paramsJson: JSON.stringify({ execution: "a1", goal: "changed during confirmation" }) } });
    return original.apply(delegate, args);
  };
  try {
    const result = await confirm(request(f.token), { params: Promise.resolve({ id: plan.id }) });
    assert.equal(result.status, 409, await result.clone().text());
  } finally { delegate.findFirst = original; }
  assert.equal(await prisma.agentRun.count({ where: { planId: plan.id } }), 0);
  assert.equal(await prisma.job.count({ where: { planId: plan.id } }), 0);
});

test("task-card review forwards warning acknowledgements to explicit approval under the Biomni gate", async () => {
  const f = await owner(); const plan = await proposal(f); await lock(plan.id, f.user.id);
  const previous = process.env.BIOGENIUS_A1_GATE;
  try {
    process.env.BIOGENIUS_A1_GATE = "biomni";
    const res = await confirm(request(f.token, { acknowledgedWarnings: ["invented-warning"] }), { params: Promise.resolve({ id: plan.id }) });
    assert.equal(res.status, 409, await res.clone().text());
    assert.equal((await res.json()).error, "scientific_acknowledgements_invalid");
    const run = await prisma.agentRun.findFirstOrThrow({ where: { planId: plan.id } });
    assert.equal(run.status, "waiting_for_approval");
    assert.equal(await prisma.agentRunEvent.count({ where: { runId: run.id, type: { in: ["approval_evidence", "plan_approved", "queued"] } } }), 0);
    assert.equal(await prisma.job.count({ where: { planId: plan.id } }), 0);
    assert.equal(await prisma.taskBill.count({ where: { userId: f.user.id } }), 0);
  } finally {
    if (previous === undefined) delete process.env.BIOGENIUS_A1_GATE;
    else process.env.BIOGENIUS_A1_GATE = previous;
  }
});

test("legacy plan confirmation retires new submissions and replays existing owned jobs without writes", async () => {
  const f = await owner();
  const outsider = await owner();
  const plan = await prisma.analysisPlan.create({
    data: {
      userId: f.user.id, projectId: f.project.id, pipelineId: "biogenius-v1", status: "locked",
      paramsJson: "{}", cpus: 1, memMb: 512, timeSec: 30, sampleCount: 1, estimateFen: 100,
    },
  });
  const ctx = { params: Promise.resolve({ id: plan.id }) };
  const walletBefore = await prisma.userWallet.findUniqueOrThrow({ where: { userId: f.user.id } });
  const retired = await confirm(request(f.token), ctx);
  assert.equal(retired.status, 410, await retired.clone().text());
  assert.equal((await retired.json()).error, "sku_track_removed");
  assert.equal(await prisma.agentRun.count({ where: { planId: plan.id } }), 0);
  assert.equal(await prisma.job.count({ where: { planId: plan.id } }), 0);

  const historic = await prisma.job.create({
    data: {
      userId: f.user.id, projectId: f.project.id, planId: plan.id, pipelineId: plan.pipelineId,
      adapter: "biogenius", status: "running", externalId: "existing-gateway-job",
      cpus: 1, memMb: 512, timeSec: 30,
    },
  });
  // Cancelling or failing a legacy job could return the plan to draft.
  await prisma.analysisPlan.update({ where: { id: plan.id }, data: { status: "draft" } });
  assert.equal((await confirm(request(outsider.token), ctx)).status, 404);
  const replay = await confirm(request(f.token), ctx);
  assert.equal(replay.status, 200, await replay.clone().text());
  const payload = await replay.json() as { job: { id: string }; legacyReadOnly: boolean };
  assert.equal(payload.job.id, historic.id);
  assert.equal(payload.legacyReadOnly, true);
  assert.equal(await prisma.job.count({ where: { planId: plan.id } }), 1);
  assert.equal(await prisma.taskBill.count({ where: { userId: f.user.id } }), 0);
  assert.deepEqual(await prisma.job.findUniqueOrThrow({ where: { id: historic.id } }), historic);
  assert.deepEqual(await prisma.userWallet.findUniqueOrThrow({ where: { userId: f.user.id } }), walletBefore);
});

test("locked reviewed plans remain on the versioned runtime approval path", async () => {
  const f = await owner();
  const plan = await prisma.analysisPlan.create({
    data: {
      userId: f.user.id, projectId: f.project.id, pipelineId: "biogenius-v1", status: "locked",
      paramsJson: JSON.stringify({ execution: "reviewed-upstream-tool" }),
      cpus: 1, memMb: 512, timeSec: 30, sampleCount: 1, estimateFen: 100,
    },
  });
  const response = await confirm(request(f.token), { params: Promise.resolve({ id: plan.id }) });
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error, "reviewed_plan_requires_runtime_approval");
  assert.equal(await prisma.job.count({ where: { planId: plan.id } }), 0);
  assert.equal(await prisma.agentRun.count({ where: { planId: plan.id } }), 0);
  assert.equal(await prisma.taskBill.count({ where: { userId: f.user.id } }), 0);
});

test("the draft endpoint refuses legacy SKU requests before creating any records", async () => {
  const f = await owner();
  const { POST: createDraft } = await import("../src/app/api/plans/route");
  const submit = (body: unknown) => createDraft(new Request("http://isolated.test/api/plans", {
    method: "POST",
    headers: { authorization: `Bearer ${f.token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
  const count = async () => ({
    projects: await prisma.project.count({ where: { userId: f.user.id } }),
    conversations: await prisma.conversation.count({ where: { userId: f.user.id } }),
    plans: await prisma.analysisPlan.count({ where: { userId: f.user.id } }),
    jobs: await prisma.job.count({ where: { userId: f.user.id } }),
    bills: await prisma.taskBill.count({ where: { userId: f.user.id } }),
  });
  const before = await count();
  const retired = await submit({ pipelineId: "biogenius-v1", params: { goal: "synthetic fixture" } });
  assert.equal(retired.status, 410);
  assert.equal((await retired.json()).error, "sku_track_removed");
  assert.deepEqual(await count(), before);

  const created = await submit({
    pipelineId: "biogenius-v1", conversationId: f.conversation.id,
    params: { execution: "a1", goal: "synthetic fixture", inputFileIds: [] },
  });
  assert.equal(created.status, 200, await created.clone().text());
  const { plan } = await created.json() as { plan: { status: string } };
  assert.equal(plan.status, "draft");
  const after = await count();
  assert.equal(after.plans, before.plans + 1);
  assert.equal(after.jobs, before.jobs);
  assert.equal(after.bills, before.bills);
});

test("unconfigured A1 refuses before financial approval instead of falling back to the old scheduler", async () => {
  const f = await owner(); const plan = await proposal(f); await lock(plan.id, f.user.id);
  const base = process.env.BIOGENIUS_A1_WORKER_URL; delete process.env.BIOGENIUS_A1_WORKER_URL;
  try { assert.equal((await confirm(request(f.token), { params: Promise.resolve({ id: plan.id }) })).status, 503); }
  finally { process.env.BIOGENIUS_A1_WORKER_URL = base; }
  assert.equal(await prisma.job.count({ where: { planId: plan.id } }), 0);
  const run = await prisma.agentRun.findFirstOrThrow({ where: { planId: plan.id } });
  assert.equal(run.status, "waiting_for_approval");
});

test("a historical plan with a job is never silently rewritten into A1", async () => {
  const f = await owner();
  const { createDraftPlan } = await import("../src/lib/hpc/jobs");
  const p = await createDraftPlan({ userId:f.user.id, projectId:f.project.id, conversationId:f.conversation.id, pipelineId:"biogenius-v1", params:{goal:"historical"} });
  await prisma.job.create({ data:{id:randomUUID(),userId:f.user.id,projectId:f.project.id,planId:p.id,pipelineId:p.pipelineId,adapter:"mock",externalId:"historical",status:"completed",cpus:1,memMb:512,timeSec:30} });
  await assert.rejects(lock(p.id,f.user.id),/已有运行记录/);
  const saved = await prisma.analysisPlan.findUniqueOrThrow({where:{id:p.id}});
  assert.equal(saved.paramsJson,p.paramsJson);
});

test("historical cards without a plan conversation FK cannot fall through to the old gateway", async () => {
  const f = await owner(); const { createDraftPlan } = await import("../src/lib/hpc/jobs");
  const p = await createDraftPlan({ userId:f.user.id, projectId:f.project.id, pipelineId:"biogenius-v1", params:{goal:"historical card"} });
  for (let i=0;i<20;i++) await prisma.message.create({data:{conversationId:f.conversation.id,role:"assistant",content:"reference",payload:JSON.stringify({note:p.id})}});
  await prisma.message.create({data:{conversationId:f.conversation.id,role:"assistant",content:"plan",payload:JSON.stringify({cards:[{kind:"plan",plan:{id:p.id}}]})}});
  await prisma.analysisPlan.update({where:{id:p.id},data:{status:"locked"}});
  assert.equal((await confirm(request(f.token), {params:Promise.resolve({id:p.id})})).status,409);
  assert.equal(await prisma.job.count({where:{planId:p.id}}),0);
  const migrated = await lock(p.id,f.user.id);assert.equal(JSON.parse(migrated.paramsJson).execution,"a1");
});
