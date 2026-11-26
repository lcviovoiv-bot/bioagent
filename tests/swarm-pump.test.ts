/**
 * S2 — dispatch, claim, run, close.
 *
 * These tests run against a real SQLite file through the real Prisma store,
 * because the two properties under test are properties of *statements*, not of
 * TypeScript:
 *
 *   - the concurrency ceiling must hold when two claims race (one conditional
 *     UPDATE), and
 *   - a member must be claimable by exactly one worker (compare-and-set).
 *
 * Only the model call is faked. `swarmRunnerFromEnv` is also exercised with
 * injected dependencies, so the adapter that bridges a swarm member to the
 * existing subagent runner is covered end to end: the member prompt must reach the
 * model call and the token-fen charge must reach the parent bill.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { removeTempDir } from "./support/temp-cleanup";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const root = mkdtempSync(join(tmpdir(), "swarm-pump-"));
process.env.DATABASE_URL = `file:${join(root, "test.db").replaceAll("\\", "/")}`;
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.BIOMNI_CHAT_LLM = "0";
process.env.BIOMNI_POLLER_ENABLED = "0";
process.env.SESSION_SECRET = "synthetic-swarm-pump-test-session";
// Fixed ceilings so the assertions never depend on deployment defaults.
process.env.BIOMNI_SWARM_MAX_AGENTS = "12";
process.env.BIOMNI_SWARM_CONCURRENCY = "2";
process.env.BIOMNI_SWARM_MAX_ROUNDS = "3";
process.env.BIOMNI_SWARM_MEMBER_BUDGET_FEN = "20";
delete process.env.BIOMNI_SUBAGENT_RUNNER;

let prisma: typeof import("../src/lib/db").prisma;
let pumpSwarm: typeof import("../src/lib/agent/swarm/pump").pumpSwarm;
let createPrismaSwarmStore: typeof import("../src/lib/agent/swarm/prisma-store").createPrismaSwarmStore;
let swarmCaps: typeof import("../src/lib/agent/swarm/config").swarmCaps;
let swarmRunnerFromEnv: typeof import("../src/lib/agent/swarm/runner").swarmRunnerFromEnv;
let pumpRoute: typeof import("../src/app/api/agent-runs/[id]/swarm/[swarmId]/pump/route").POST;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(join(root, "test.db")).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: process.env,
    stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  ({ pumpSwarm } = await import("../src/lib/agent/swarm/pump"));
  ({ createPrismaSwarmStore } = await import("../src/lib/agent/swarm/prisma-store"));
  ({ swarmCaps } = await import("../src/lib/agent/swarm/config"));
  ({ swarmRunnerFromEnv } = await import("../src/lib/agent/swarm/runner"));
  ({ POST: pumpRoute } = await import("../src/app/api/agent-runs/[id]/swarm/[swarmId]/pump/route"));
});

after(async () => {
  await prisma?.$disconnect();
  await removeTempDir(root);
});

const store = () => createPrismaSwarmStore(prisma);

async function owner() {
  const id = randomUUID();
  await prisma.user.create({ data: { id, phone: id, nickname: "synthetic", orgName: "test" } });
  const project = await prisma.project.create({ data: { userId: id, name: "synthetic" } });
  const run = await prisma.agentRun.create({
    data: {
      userId: id,
      projectId: project.id,
      status: "completed",
      engineVersion: "synthetic-test",
      idempotencyKey: randomUUID(),
      inputHash: "0".repeat(64),
    },
  });
  const { createUserSession } = await import("../src/lib/auth");
  return { userId: id, projectId: project.id, run, token: await createUserSession(id) };
}

/** A run that has already been approved: round 1 open, members not yet dispatched. */
async function approved(input: {
  plan: unknown;
  maxAgents?: number;
  concurrency?: number;
}) {
  const f = await owner();
  const swarm = await prisma.swarmRun.create({
    data: {
      userId: f.userId,
      projectId: f.projectId,
      parentRunId: f.run.id,
      status: "running",
      goal: "Rank the candidate targets",
      planJson: JSON.stringify(input.plan),
      maxAgents: input.maxAgents ?? 6,
      concurrency: input.concurrency ?? 2,
      maxRounds: 3,
      round: 1,
      approvedAt: new Date(),
      startedAt: new Date(),
    },
  });
  await prisma.swarmRound.create({ data: { swarmRunId: swarm.id, index: 1, status: "open" } });
  return { ...f, swarmId: swarm.id };
}

type Behaviour = (member: { nodeName: string; ordinal: number }) =>
  | { ok: true; text: string }
  | { ok: false; errorCode: string; error: string };

const structured = (text: string) =>
  JSON.stringify({ finding: [{ claim: `${text} claim`, evidence: "synthetic" }], entities: [], text });

function runnerOf(behaviour: Behaviour, seen: { node: string; ordinal: number }[] = []) {
  return async (input: {
    run: { userId: string; parentRunId: string; conversationId: string | null };
    member: { nodeName: string; ordinal: number };
    prompt: string;
    budgetFen: number;
    emit: (step: { kind: string; text: string }) => Promise<void>;
  }) => {
    seen.push({ node: input.member.nodeName, ordinal: input.member.ordinal });
    return behaviour(input.member);
  };
}

test("dispatch creates one row per instance and stops at the approved ceiling", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "screen", kind: "task", count: 4 }] },
    maxAgents: 3,
    concurrency: 3,
  });
  let called = 0;
  const outcome = await pumpSwarm(
    { store: store(), runner: runnerOf(() => {
      called += 1;
      return { ok: true, text: structured("nope") };
    }), caps: swarmCaps() },
    { swarmId, userId, maxSteps: 1 },
  );

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.deepEqual(outcome.steps, [{ kind: "dispatch", created: 3, wanted: 4 }]);
  assert.equal(called, 0, "dispatch spends nothing");
  assert.equal(await prisma.swarmMember.count({ where: { swarmRunId: swarmId } }), 3);
  assert.equal(outcome.status, "running");
  assert.equal(outcome.coverage, "覆盖 3/3");
});

test("two workers claiming the same member: exactly one wins", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "a", kind: "task", count: 1 }] },
    maxAgents: 1,
    concurrency: 1,
  });
  await pumpSwarm({ store: store(), runner: runnerOf(() => ({ ok: true, text: "unused" })), caps: swarmCaps() }, { swarmId, userId, maxSteps: 1 });
  const [member] = await prisma.swarmMember.findMany({ where: { swarmRunId: swarmId } });

  const lease = {
    swarmId,
    memberId: member.id,
    now: new Date(),
    leaseUntil: new Date(Date.now() + 60_000),
    concurrency: 4,
  };
  const [first, second] = await Promise.all([
    store().claim({ ...lease, leaseToken: "worker-a" }),
    store().claim({ ...lease, leaseToken: "worker-b" }),
  ]);
  assert.deepEqual([first, second].sort(), ["claimed", "taken"]);
});

test("the concurrency ceiling holds when claims arrive together", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "a", kind: "task", count: 3 }] },
    maxAgents: 3,
    concurrency: 2,
  });
  await pumpSwarm({ store: store(), runner: runnerOf(() => ({ ok: true, text: "unused" })), caps: swarmCaps() }, { swarmId, userId, maxSteps: 1 });
  const members = await prisma.swarmMember.findMany({ where: { swarmRunId: swarmId }, orderBy: { ordinal: "asc" } });
  assert.equal(members.length, 3);

  const lease = { swarmId, now: new Date(), leaseUntil: new Date(Date.now() + 60_000), concurrency: 2 };
  const outcomes = await Promise.all(
    members.map((member, index) => store().claim({ ...lease, memberId: member.id, leaseToken: `w${index}` })),
  );
  assert.equal(outcomes.filter((o) => o === "claimed").length, 2);
  assert.equal(outcomes.filter((o) => o === "cap").length, 1);
  assert.equal(await prisma.swarmMember.count({ where: { swarmRunId: swarmId, status: "running" } }), 2);
});

test("a member that fails is finished, not fatal: the round still closes", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "screen", kind: "task", count: 3 }] },
    maxAgents: 3,
    concurrency: 3,
  });
  const outcome = await pumpSwarm(
    {
      store: store(),
      runner: runnerOf((member) =>
        member.ordinal === 1
          ? { ok: false, errorCode: "provider_error", error: "synthetic failure" }
          : { ok: true, text: structured(`screen ${member.ordinal}`) },
      ),
      caps: swarmCaps(),
    },
    { swarmId, userId, maxSteps: 20 },
  );

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.stopped, "round_closed");
  assert.equal(outcome.status, "synthesizing");
  assert.equal(outcome.steps.filter((s) => s.kind === "member").length, 3);
  assert.equal(outcome.steps.filter((s) => s.kind === "member" && s.status === "error").length, 1);

  const members = await prisma.swarmMember.findMany({ where: { swarmRunId: swarmId } });
  assert.equal(members.filter((m) => m.status === "done").length, 2);
  assert.equal(members.filter((m) => m.status === "error").length, 1);

  // One failure out of three is under the half threshold: the node is not blamed.
  const round = await prisma.swarmRound.findFirstOrThrow({ where: { swarmRunId: swarmId, index: 1 } });
  assert.equal(round.status, "closed");
  assert.deepEqual((JSON.parse(round.metricJson) as { failedNodes: string[] }).failedNodes, []);
  assert.equal((JSON.parse(round.metricJson) as { errors: number }).errors, 1);
});

test("a node whose instances mostly failed is reported failed, with the round marked", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "screen", kind: "task", count: 2 }] },
    maxAgents: 2,
    concurrency: 2,
  });
  const outcome = await pumpSwarm(
    {
      store: store(),
      runner: runnerOf(() => ({ ok: false, errorCode: "provider_error", error: "synthetic failure" })),
      caps: swarmCaps(),
    },
    { swarmId, userId, maxSteps: 20 },
  );

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  const closed = outcome.steps.find((s) => s.kind === "close_round");
  assert.ok(closed && closed.kind === "close_round");
  if (!closed || closed.kind !== "close_round") return;
  assert.deepEqual(closed.failedNodes, ["screen"]);

  const round = await prisma.swarmRound.findFirstOrThrow({ where: { swarmRunId: swarmId, index: 1 } });
  assert.equal(round.status, "failed");
  assert.match(round.note, /screen/);
});

test("structured output is stored, and its entities survive for later linking", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "lookup", kind: "task", count: 1, note: "check COL1A1 in bone" }] },
    maxAgents: 1,
    concurrency: 1,
  });
  await pumpSwarm(
    {
      store: store(),
      runner: runnerOf(() => ({
        ok: true,
        text: JSON.stringify({
          finding: [{ claim: "COL1A1 is expressed in bone", evidence: "synthetic" }],
          entities: [{ key: "COL1A1", type: "gene", claim: "bone expression" }],
          text: "COL1A1 在骨组织中表达。",
        }),
      })),
      caps: swarmCaps(),
    },
    { swarmId, userId, maxSteps: 10 },
  );

  const member = await prisma.swarmMember.findFirstOrThrow({ where: { swarmRunId: swarmId } });
  assert.equal(member.status, "done");
  assert.equal(member.resultText, "COL1A1 在骨组织中表达。");
  assert.equal(member.errorCode, "");
  const trace = member.traceJson;
  assert.match(trace, /"parse","text":"structured"/);
  assert.match(trace, /COL1A1/);
});

test("an expired lease is re-queued instead of stalling the run forever", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "a", kind: "task", count: 1 }] },
    maxAgents: 1,
    concurrency: 1,
  });
  await pumpSwarm({ store: store(), runner: runnerOf(() => ({ ok: true, text: "unused" })), caps: swarmCaps() }, { swarmId, userId, maxSteps: 1 });
  const [member] = await prisma.swarmMember.findMany({ where: { swarmRunId: swarmId } });
  // A worker that claimed and died: status says running, the lease is in the past.
  await prisma.swarmMember.update({
    where: { id: member.id },
    data: { status: "running", leaseToken: "dead-worker", leaseUntil: new Date(Date.now() - 60_000), startedAt: new Date() },
  });

  const seen: { node: string; ordinal: number }[] = [];
  const outcome = await pumpSwarm(
    { store: store(), runner: runnerOf(() => ({ ok: true, text: structured("recovered") }), seen), caps: swarmCaps() },
    { swarmId, userId, maxSteps: 10 },
  );

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.ok(outcome.steps.some((s) => s.kind === "requeued" && s.count === 1), "the dead lease must be visible in the trace");
  assert.equal(seen.length, 1, "the member runs once, under the new worker");
  assert.equal((await prisma.swarmMember.findFirstOrThrow({ where: { id: member.id } })).status, "done");
});

test("a worker that lost its lease cannot overwrite the new owner's result", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "a", kind: "task", count: 1 }] },
    maxAgents: 1,
    concurrency: 1,
  });
  await pumpSwarm({ store: store(), runner: runnerOf(() => ({ ok: true, text: "unused" })), caps: swarmCaps() }, { swarmId, userId, maxSteps: 1 });
  const [member] = await prisma.swarmMember.findMany({ where: { swarmRunId: swarmId } });

  // The stale worker claims, then hangs past its lease.
  assert.equal(
    await store().claim({
      swarmId,
      memberId: member.id,
      leaseToken: "stale-worker",
      now: new Date(Date.now() - 120_000),
      leaseUntil: new Date(Date.now() - 60_000),
      concurrency: 1,
    }),
    "claimed",
  );

  const outcome = await pumpSwarm(
    { store: store(), runner: runnerOf(() => ({ ok: true, text: structured("new owner") })), caps: swarmCaps() },
    { swarmId, userId, maxSteps: 10 },
  );
  assert.equal(outcome.ok, true);
  const done = await prisma.swarmMember.findFirstOrThrow({ where: { id: member.id } });
  assert.equal(done.status, "done");

  // The stale worker finishes late. Its lease no longer matches, so the write is a
  // no-op: the recovered result stands.
  await store().finish({
    swarmId,
    memberId: member.id,
    leaseToken: "stale-worker",
    status: "error",
    resultText: "",
    errorCode: "stale_result",
    traceJson: "[]",
    consumedFen: 0,
    now: new Date(),
  });
  const after = await prisma.swarmMember.findFirstOrThrow({ where: { id: member.id } });
  assert.equal(after.status, "done");
  assert.equal(after.errorCode, "");
  assert.equal(after.resultText, "new owner");
});

test("without a configured runner the pump refuses before claiming anything", async () => {
  const { run, token, swarmId } = await approved({ plan: { tasks: [{ name: "a", kind: "task", count: 2 }] }, maxAgents: 2 });
  const res = await pumpRoute(
    new Request(`http://localhost/api/agent-runs/${run.id}/swarm/${swarmId}/pump`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: "{}",
    }),
    { params: Promise.resolve({ id: run.id, swarmId }) },
  );
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "runner_unavailable");
  assert.equal(await prisma.swarmMember.count({ where: { swarmRunId: swarmId } }), 0);
});

test("a swarm cannot be pumped through someone else's run id", async () => {
  const mine = await approved({ plan: { tasks: [{ name: "a", kind: "task", count: 1 }] }, maxAgents: 1 });
  const other = await owner();
  const res = await pumpRoute(
    new Request(`http://localhost/api/agent-runs/${other.run.id}/swarm/${mine.swarmId}/pump`, {
      method: "POST",
      headers: { authorization: `Bearer ${mine.token}`, "content-type": "application/json" },
      body: "{}",
    }),
    { params: Promise.resolve({ id: other.run.id, swarmId: mine.swarmId }) },
  );
  assert.equal(res.status, 404);
});

test("the adapter hands the member prompt to the model and the charge to the parent bill", async () => {
  const prompts: string[] = [];
  const charges: number[] = [];
  const runner = swarmRunnerFromEnv({ BIOMNI_SUBAGENT_RUNNER: "default" } as NodeJS.ProcessEnv, {
    resolveConfig: () => ({
      provider: "openai-compatible" as const,
      model: "synthetic-model",
      source: "test",
      temperature: 0,
      baseUrl: "http://127.0.0.1:9",
      apiKey: "synthetic",
      timeoutMs: 1000,
      anthropicVersion: "test",
    }),
    llmCall: async ({ user }) => {
      prompts.push(user);
      return { text: JSON.stringify({ finding: [], entities: [], text: "已核查" }), totalTokens: 200 };
    },
    resolveBillingTarget: async () => ({ billId: "bill", jobId: "job" }),
    recordTokenFen: async (_target, fen) => {
      charges.push(fen);
    },
    loadParentContext: async () => "",
  });
  assert.ok(runner, "the flag must produce a runner");

  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "核查 COL1A1", kind: "task", count: 1, note: "bone expression", output: "finding" }] },
    maxAgents: 1,
    concurrency: 1,
  });
  const outcome = await pumpSwarm({ store: store(), runner, caps: swarmCaps() }, { swarmId, userId, maxSteps: 10 });

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.status, "synthesizing");
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /核查 COL1A1/);
  assert.match(prompts[0], /bone expression/);
  assert.match(prompts[0], /不得把上游结果原样当成你的发现/);
  assert.deepEqual(charges, [1], "200 tokens is 1 fen at the existing rate");

  const member = await prisma.swarmMember.findFirstOrThrow({ where: { swarmRunId: swarmId } });
  assert.equal(member.status, "done");
  assert.equal(member.consumedFen, 20, "the member is charged the allocation it was granted");
});
