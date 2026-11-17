import { fundingEpochDigest, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";
const fixtureEnvNames = ["NODE_ENV", "BIOGENIUS_TEST_MODE", "BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE"] as const;
const originalFixtureEnv = Object.fromEntries(fixtureEnvNames.map(key => [key, process.env[key]]));
process.env.NODE_ENV = "test";
process.env.BIOGENIUS_TEST_MODE = "1";
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE = "1";
// Only authorizes synthetic epochs in this newly owned fixture database.
const fixtureVerifier: FundingEpochVerifier = async claim => ({ authorized: true, epochId: claim.epochId, protocol: claim.protocol, authority: claim.authority, scopeJson: claim.scopeJson, evidenceDigest: claim.evidenceDigest });
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  RUN_UTTERANCE_COPY,
  applyRunUtterance,
  classifyRunUtterance,
  isRunConfirmUtterance,
  isRunStartUtterance,
  replyClaimsUncommittedRun,
  scrubUncommittedRunClaims,
} from "../src/lib/agent/run-utterance";

const root = mkdtempSync(join(tmpdir(), "run-nl-confirm-"));
process.env.DATABASE_URL = `file:${join(root, "test.db").replaceAll("\\", "/")}`;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.BIOGENIUS_CHAT_LLM = "0";
process.env.BIOGENIUS_POLLER_ENABLED = "0";
process.env.SESSION_SECRET = "synthetic-run-nl-test-session";
process.env.BIOGENIUS_A1_WORKER_URL = "http://127.0.0.1:43129";
process.env.BIOGENIUS_A1_WORKER_TOKEN = "synthetic-local-test-token-not-a-credential";

const BANNED = /计划已确认并进入执行队列|正在提交分析网关|已进入执行队列/;

function read(rel: string) {
  return readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
}

describe("run utterance classification", () => {
  it("maps both confirm and start phrases to one approval act", () => {
    for (const q of ["确认计划", "就按这份计划", "确认", "好的，确认计划", "请锁定计划", "锁定", "锁定计划"]) {
      assert.equal(classifyRunUtterance(q), "confirm", q);
      assert.equal(isRunConfirmUtterance(q), true, q);
    }
    for (const q of ["批准", "批准执行", "请批准", "开始执行", "开始", "执行", "开跑", "下一步"]) {
      assert.equal(classifyRunUtterance(q), "start", q);
      assert.equal(isRunStartUtterance(q), true, q);
    }
    for (const q of ["确认一下数据对不对", "不要确认计划", "做单细胞 RNA-Seq 分析", "确认计划吗"]) {
      assert.equal(classifyRunUtterance(q), null, q);
    }
  });

  it("strips queue claims the turn never earned", () => {
    const mixed = scrubUncommittedRunClaims("好的。计划已确认并进入执行队列。请稍后查看。");
    assert.equal(mixed, "好的。请稍后查看。");
    assert.equal(replyClaimsUncommittedRun(mixed), false);
    assert.equal(scrubUncommittedRunClaims("正在提交分析网关"), RUN_UTTERANCE_COPY.scrubFallback);
    assert.equal(replyClaimsUncommittedRun(RUN_UTTERANCE_COPY.startUnavailable), false);
    assert.equal(replyClaimsUncommittedRun(RUN_UTTERANCE_COPY.alreadyStarted), false);
  });

  it("wires the spoken verb and the auto-start onto one submit path", () => {
    const utterance = read("src/lib/agent/run-utterance.ts");
    const engine = read("src/lib/agent/engine.ts");
    const autoStart = read("src/lib/agent/chat-autostart.ts");
    const chat = read("src/components/workbench/ChatPane.tsx");
    const chatRoute = read("src/app/api/chat/route.ts");
    assert.match(utterance, /startChatRun/);
    // No lock step survives: the run is either waiting for approval or moving.
    assert.doesNotMatch(utterance, /lockChatPlan/);
    assert.match(autoStart, /approveRunAndQueue/);
    assert.doesNotMatch(autoStart, /confirmA1ChatPlan|lockChatPlan/);
    assert.match(engine, /applyRunUtterance/);
    assert.match(engine, /startChatRun/);
    assert.match(engine, /scrubUncommittedRunClaims/);
    assert.match(engine, /不得说「计划已确认并进入执行队列」或「正在提交分析网关」/);
    assert.match(engine, /起草即执行/);
    // The route default is env-driven; the turn still carries it through.
    assert.match(chatRoute, /envAutoStartDefault\(\)/);
    assert.match(chatRoute, /\bautoStart\b/);
    assert.doesNotMatch(chat, /右侧任务卡/);
    assert.match(chat, /async function startPlan\(runId: string\)/);
    assert.match(chat, /\/api\/agent-runs\/\$\{encodeURIComponent\(runId\)\}\/plans\/1\/approve/);
    assert.doesNotMatch(chat, /\/api\/plans\//);
  });
});

let prisma: typeof import("../src/lib/db").prisma;
let createSession: typeof import("../src/lib/auth").createUserSession;
let createA1RunProposal: typeof import("../src/lib/agent/runtime/a1-proposal").createA1RunProposal;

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
  ({ createA1RunProposal } = await import("../src/lib/agent/runtime/a1-proposal"));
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

/** A chat turn that drafted a run: user + project + thread + the sealed run. */
async function draftedTurn() {
  const userId = randomUUID();
  await prisma.user.create({ data: { id: userId, phone: userId, nickname: "synthetic", orgName: "test", wallet: { create: { availableFen: 100_000_000 } } } });
  const project = await prisma.project.create({ data: { userId, name: "默认项目" } });
  await seedFundingEpoch(userId, project.id);
  const conversation = await prisma.conversation.create({ data: { userId, projectId: project.id } });
  const token = await createSession(userId);
  const proposed = await createA1RunProposal({
    userId,
    projectId: project.id,
    conversationId: conversation.id,
    pipelineId: "biogenius-v1",
    message: "绘制火山图",
    params: { goal: "绘制火山图" },
    // Matches the synthetic docker policy: 512 MiB / 30 s / 30 CPU-seconds is
    // the smallest envelope that policy accepts.
    cpus: 1,
    memMb: 512,
    timeSec: 30,
    sampleCount: 1,
  });
  return { userId, project, conversation, token, runId: proposed.runId };
}

function billingRequest(token: string) {
  return new Request("http://localhost/api/chat", { method: "POST", headers: { authorization: `Bearer ${token}` } });
}

describe("a spoken verb starts the run, not a plan", () => {
  it("says there is nothing to start when the thread never drafted one", async () => {
    const userId = randomUUID();
    await prisma.user.create({ data: { id: userId, phone: userId, nickname: "synthetic", orgName: "test", wallet: { create: { availableFen: 20000 } } } });
    const project = await prisma.project.create({ data: { userId, name: "p" } });
    const conversation = await prisma.conversation.create({ data: { userId, projectId: project.id } });
    const outcome = await applyRunUtterance({ query: "开始执行", userId, conversationId: conversation.id });
    assert.equal(outcome?.reply, RUN_UTTERANCE_COPY.noRun);
    assert.equal(outcome?.approved, false);
    assert.equal(await prisma.agentRun.count({ where: { userId } }), 0);
  });

  it("does not freeze without the turn's own request", async () => {
    const f = await draftedTurn();
    const outcome = await applyRunUtterance({
      query: "确认计划",
      userId: f.userId,
      conversationId: f.conversation.id,
      runId: f.runId,
    });
    assert.equal(outcome?.reply, RUN_UTTERANCE_COPY.startUnavailable);
    assert.equal(outcome?.approved, false);
    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: f.runId } });
    assert.equal(run.status, "waiting_for_approval");
    assert.equal(run.billingJobId, null);
    assert.equal(await prisma.job.count({ where: { userId: f.userId } }), 0);
    const wallet = await prisma.userWallet.findUniqueOrThrow({ where: { userId: f.userId } });
    assert.equal(wallet.frozenFen, 0);
    assert.equal(wallet.availableFen, 100_000_000);
    assert.equal(await prisma.analysisPlan.count({ where: { userId: f.userId } }), 0);
  });

  it("approves revision 1 once, freezes once, and writes no AnalysisPlan", async () => {
    const f = await draftedTurn();
    const started = await applyRunUtterance({
      query: "开始执行",
      userId: f.userId,
      conversationId: f.conversation.id,
      runId: f.runId,
      billingRequest: billingRequest(f.token),
    });
    assert.equal(started?.approved, true, started?.reply);
    assert.doesNotMatch(started?.reply ?? "", BANNED);
    assert.match(started?.reply ?? "", new RegExp(`运行 ${f.runId}`));
    const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: f.runId } });
    assert.equal(run.status, "queued");
    // The funded job is the ledger binding, whatever the estimate is: an A1 run
    // settles on measured tokens, so its pre-freeze can legitimately be 0.
    const job = await prisma.job.findUniqueOrThrow({ where: { id: `ar_${f.runId}` } });
    assert.equal(job.adapter, "agent-runtime");
    assert.equal(job.planId, null, "the funded Job carries no planId");
    assert.equal(await prisma.taskBill.count({ where: { jobId: job.id } }), 1);
    assert.equal(await prisma.analysisPlan.count({ where: { userId: f.userId } }), 0);

    // A second verb is not a second freeze: the run already left approval.
    const again = await applyRunUtterance({
      query: "批准执行",
      userId: f.userId,
      conversationId: f.conversation.id,
      runId: f.runId,
      billingRequest: billingRequest(f.token),
    });
    assert.equal(again?.reply, RUN_UTTERANCE_COPY.alreadyStarted);
    assert.equal(again?.approved, false);
    assert.equal(await prisma.job.count({ where: { userId: f.userId } }), 1, "no second funded job");
    assert.equal(await prisma.agentRun.count({ where: { userId: f.userId } }), 1, "no second run");
  });

  it("finds the pending run from the thread when no card is focused", async () => {
    const f = await draftedTurn();
    const outcome = await applyRunUtterance({
      query: "确认",
      userId: f.userId,
      conversationId: f.conversation.id,
      billingRequest: billingRequest(f.token),
    });
    assert.equal(outcome?.approved, true, outcome?.reply);
    assert.equal((await prisma.agentRun.findUniqueOrThrow({ where: { id: f.runId } })).status, "queued");
    assert.equal(await prisma.analysisPlan.count({ where: { userId: f.userId } }), 0);
  });
});
