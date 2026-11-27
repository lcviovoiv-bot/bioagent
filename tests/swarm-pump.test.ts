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
let deleteMemberSessions: typeof import("../src/lib/agent/swarm/member-session").deleteMemberSessions;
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
  ({ deleteMemberSessions } = await import("../src/lib/agent/swarm/member-session"));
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
  maxRounds?: number;
  repeatIf?: string;
  /** Run-level spend ceiling in fen; 0 means "no run budget". */
  budgetFen?: number;
}) {
  const f = await owner();
  // Members are sessions under this one (S2.1). `jobId` is what the subagent
  // runner bills through, so a child that misses it cannot spend — asserted below.
  const conversation = await prisma.conversation.create({
    data: {
      userId: f.userId,
      projectId: f.projectId,
      jobId: `job-${f.run.id}`,
      title: "Rank the candidate targets",
      agentSwarm: true,
    },
  });
  const swarm = await prisma.swarmRun.create({
    data: {
      userId: f.userId,
      projectId: f.projectId,
      conversationId: conversation.id,
      parentRunId: f.run.id,
      status: "running",
      goal: "Rank the candidate targets",
      planJson: JSON.stringify(input.plan),
      maxAgents: input.maxAgents ?? 6,
      concurrency: input.concurrency ?? 2,
      maxRounds: input.maxRounds ?? 3,
      round: 1,
      repeatIf: input.repeatIf ?? "",
      budgetJson: JSON.stringify({ maxCostFen: input.budgetFen ?? 0 }),
      approvedAt: new Date(),
      startedAt: new Date(),
    },
  });
  await prisma.swarmRound.create({ data: { swarmRunId: swarm.id, index: 1, status: "open" } });
  // The lead run belongs to that session — `child-tree` reads the root's status from it.
  await prisma.agentRun.update({ where: { id: f.run.id }, data: { conversationId: conversation.id } });
  return { ...f, swarmId: swarm.id, conversationId: conversation.id };
}

/** The member's answer as a human would read it: the child session's message. */
async function memberAnswer(memberId: string) {
  const member = await prisma.swarmMember.findFirstOrThrow({ where: { id: memberId } });
  const messages = await prisma.message.findMany({
    where: { conversationId: member.conversationId, role: "assistant" },
    orderBy: { createdAt: "asc" },
  });
  return { member, messages };
}

type Behaviour = (member: { nodeName: string; ordinal: number }) =>
  | { ok: true; text: string }
  | { ok: false; errorCode: string; error: string };

const structured = (text: string) =>
  JSON.stringify({ finding: [{ claim: `${text} claim`, evidence: "synthetic" }], entities: [], text });

/** A member answer that reports a number, the way an experiment node is asked to. */
const scored = (metric: string, value: number, text: string, higherIsBetter = false) =>
  JSON.stringify({
    finding: [],
    entities: [],
    text,
    score: { name: metric, value, higher_is_better: higherIsBetter },
  });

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

test("dispatch creates one child session per member under the run's session", async () => {
  const { swarmId, userId, conversationId, run } = await approved({
    plan: { tasks: [{ name: "screen", kind: "task", count: 3 }] },
    maxAgents: 3,
    concurrency: 3,
  });
  const outcome = await pumpSwarm(
    { store: store(), runner: runnerOf(() => ({ ok: true, text: structured("unused") })), caps: swarmCaps() },
    { swarmId, userId, maxSteps: 1 },
  );
  assert.equal(outcome.ok, true);

  const members = await prisma.swarmMember.findMany({ where: { swarmRunId: swarmId }, orderBy: { ordinal: "asc" } });
  assert.equal(members.length, 3);
  assert.ok(members.every((m) => m.conversationId), "every member row is pinned to a session");

  const children = await prisma.conversation.findMany({ where: { parentSessionId: conversationId } });
  assert.equal(children.length, 3, "one session per member instance, not one per node");
  for (const child of children) {
    assert.equal(child.userId, userId);
    // The subagent runner resolves its billing target through this column; a child
    // without it fails every member with `billing_unavailable` after claiming.
    //
    // 每个成员现在有**自己的** Job（`swm_` 前缀），而不是共用父会话那张。父 run 在
    // 派发时已经终态，它的账单是 `settled`；共用它会让所有成员在花模型钱之前就被
    // `billing_unavailable` 挡掉。所以这里断言的重心从「指向父 job」换成「指向一张
    // 存在且 running 的 usage 账单」——同样是在证明「它能不能花钱」。
    assert.ok(child.jobId?.startsWith("swm_"), "each member session bills against its own job");
    const bill = await prisma.taskBill.findFirst({
      where: { jobId: child.jobId! },
      select: { status: true, billingAuthority: true, frozenFen: true },
    });
    assert.equal(bill?.status, "running", "a member without a running bill cannot spend");
    assert.equal(bill?.billingAuthority, "usage");
    assert.equal(bill?.frozenFen, 0);
  }
  const root = await prisma.conversation.findFirstOrThrow({ where: { id: conversationId } });
  assert.equal(root.descendantCount, 3, "the root counts its descendants");
  assert.deepEqual(
    children.map((child) => child.rootSessionId),
    [conversationId, conversationId, conversationId],
    "every member knows the tree root",
  );
  assert.equal(
    children.filter((child) => child.agentSwarm).length,
    0,
    "a member is not a swarm root — `isSwarm` holds through parentSessionId",
  );
  assert.ok(
    children.every((child) => (child.title ?? "").includes("screen")),
    "the tree shows the plan node name",
  );
});

test("a run without a root session is refused before dispatch", async () => {
  const f = await owner();
  const swarm = await prisma.swarmRun.create({
    data: {
      userId: f.userId,
      projectId: f.projectId,
      parentRunId: f.run.id,
      status: "running",
      goal: "no session",
      planJson: JSON.stringify({ tasks: [{ name: "a", kind: "task", count: 1 }] }),
      maxAgents: 2,
      concurrency: 1,
      maxRounds: 1,
      round: 1,
      approvedAt: new Date(),
      startedAt: new Date(),
    },
  });
  const outcome = await pumpSwarm(
    { store: store(), runner: runnerOf(() => ({ ok: true, text: "unused" })), caps: swarmCaps() },
    { swarmId: swarm.id, userId: f.userId, maxSteps: 1 },
  );
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.status, 409);
  assert.equal(outcome.code, "conversation_missing");
  assert.equal(await prisma.swarmMember.count({ where: { swarmRunId: swarm.id } }), 0, "nothing spent, nothing created");
});

test("child-tree shows the members the pump created", async () => {
  const { swarmId, userId, conversationId, token } = await approved({
    plan: { tasks: [{ name: "review", kind: "task", count: 2 }] },
    maxAgents: 2,
    concurrency: 2,
  });
  await pumpSwarm(
    { store: store(), runner: runnerOf(() => ({ ok: true, text: structured("reviewed") })), caps: swarmCaps() },
    { swarmId, userId, maxSteps: 10 },
  );

  const { GET } = await import("../src/app/api/conversations/[id]/child-tree/route");
  const res = await GET(
    new Request(`http://localhost/api/conversations/${conversationId}/child-tree`, {
      headers: { authorization: `Bearer ${token}` },
    }),
    { params: Promise.resolve({ id: conversationId }) },
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    session_status: string;
    nodes: { session_id: string; task_name: string; parent_session_id: string; root_session_id: string }[];
  };
  assert.equal(body.session_status, "completed", "the root run is terminal, so the tree stops polling");
  assert.equal(body.nodes.length, 2, "S2.1 is what makes this a real tree instead of an empty one");
  for (const node of body.nodes) {
    assert.equal(node.parent_session_id, conversationId);
    assert.equal(node.root_session_id, conversationId);
    // `task_name` is the plan node, `session_name` is the instance's own name.
    assert.equal(node.task_name, "review");
  }
});

test("deleting the thread takes its member sessions and the ledger with it", async () => {
  const { swarmId, userId, conversationId } = await approved({
    plan: { tasks: [{ name: "screen", kind: "task", count: 2 }] },
    maxAgents: 2,
    concurrency: 2,
  });
  await pumpSwarm(
    { store: store(), runner: runnerOf(() => ({ ok: true, text: structured("hit") })), caps: swarmCaps() },
    { swarmId, userId, maxSteps: 10 },
  );
  const children = await prisma.conversation.findMany({
    where: { parentSessionId: conversationId },
    select: { id: true },
  });
  assert.equal(children.length, 2, "precondition: the members exist as sessions");
  assert.ok(
    (await prisma.message.count({ where: { conversationId: { in: children.map((c) => c.id) } } })) > 0,
    "precondition: their answers are messages in those sessions",
  );

  const removed = await prisma.$transaction((tx) => deleteMemberSessions(tx, conversationId, userId));
  assert.equal(removed, 2);

  // Nothing may be left holding a pointer into a session that is gone: both the
  // sidebar and search require `parentSessionId: null`, so an orphaned member is
  // not merely untidy — nothing could ever list it again.
  assert.equal(await prisma.conversation.count({ where: { parentSessionId: conversationId } }), 0);
  assert.equal(
    await prisma.message.count({ where: { conversationId: { in: children.map((c) => c.id) } } }),
    0,
    "the answers go with the sessions that held them",
  );
  assert.equal(await prisma.swarmMember.count({ where: { swarmRunId: swarmId } }), 0, "members cascade from the run");
  assert.equal(await prisma.swarmRound.count({ where: { swarmRunId: swarmId } }), 0);
  assert.equal(await prisma.swarmRun.count({ where: { id: swarmId } }), 0);
  assert.equal(await prisma.conversation.count({ where: { id: conversationId } }), 1, "the root itself is the caller's job");
});

test("a failed member keeps its trace but writes no prose answer", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "a", kind: "task", count: 1 }] },
    maxAgents: 1,
    concurrency: 1,
  });
  await pumpSwarm(
    { store: store(), runner: runnerOf(() => ({ ok: false, errorCode: "provider_error", error: "synthetic failure" })), caps: swarmCaps() },
    { swarmId, userId, maxSteps: 10 },
  );
  const member = await prisma.swarmMember.findFirstOrThrow({ where: { swarmRunId: swarmId } });
  assert.equal(member.status, "error");
  const { messages } = await memberAnswer(member.id);
  assert.equal(messages.length, 1, "the failure is still recorded in the child session");
  assert.equal(messages[0].content, "", "no invented sentence from a member that failed");
  assert.match(messages[0].payload, /"status":"error"/);
  assert.match(messages[0].payload, /"kind":"error"/);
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
  assert.equal(outcome.status, "done");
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
  assert.equal(member.errorCode, "");
  const { messages } = await memberAnswer(member.id);
  assert.equal(messages.length, 1, "the answer is one assistant message in the child session");
  assert.equal(messages[0].content, "COL1A1 在骨组织中表达。");
  assert.match(messages[0].payload, /"source":"swarm_member"/);
  assert.match(messages[0].payload, /"kind":"parse","text":"structured"/);
  assert.match(messages[0].payload, /COL1A1/);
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
  const { messages } = await memberAnswer(member.id);
  assert.equal(messages.length, 1, "the late worker wrote no second answer");
  assert.equal(messages[0].content, "new owner");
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
  assert.equal(outcome.status, "done");
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /核查 COL1A1/);
  assert.match(prompts[0], /bone expression/);
  assert.match(prompts[0], /不得把上游结果原样当成你的发现/);
  assert.deepEqual(charges, [1], "200 tokens is 1 fen at the existing rate");

  const member = await prisma.swarmMember.findFirstOrThrow({ where: { swarmRunId: swarmId } });
  assert.equal(member.status, "done");
  assert.equal(member.consumedFen, 20, "the member is charged the allocation it was granted");
});

/** A runner that records the prompt it was handed, so round 2 can be shown its seed. */
function capture(
  build: (input: { member: { nodeName: string; ordinal: number; round: number }; prompt: string }) =>
    | { ok: true; text: string }
    | { ok: false; errorCode: string; error: string },
  seen: { round: number; ordinal: number; prompt: string }[],
) {
  return async (input: { member: { nodeName: string; ordinal: number; round: number }; prompt: string }) => {
    seen.push({ round: input.member.round, ordinal: input.member.ordinal, prompt: input.prompt });
    return build(input);
  };
}

test("a true repeat condition opens round 2 and seeds it with round 1's winner", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "fit", kind: "task", count: 2 }] },
    maxAgents: 4,
    concurrency: 2,
    maxRounds: 2,
    repeatIf: "macro_rmse > 0.70",
  });

  const seen: { round: number; ordinal: number; prompt: string }[] = [];
  const outcome = await pumpSwarm(
    {
      store: store(),
      runner: capture(({ member }) => {
        const value = member.round === 1 ? (member.ordinal === 0 ? 0.8 : 0.72) : 0.69;
        return { ok: true, text: scored("macro_rmse", value, `round ${member.round} #${member.ordinal}`) };
      }, seen),
      caps: swarmCaps(),
    },
    { swarmId, userId, maxSteps: 20 },
  );

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.round, 2);
  assert.equal(outcome.status, "done");

  // Round 1 chose the lower error, and the ledger says so.
  const round1 = await prisma.swarmRound.findFirstOrThrow({ where: { swarmRunId: swarmId, index: 1 } });
  assert.equal(round1.status, "closed");
  assert.ok(round1.bestMemberId, "the winner must be on the ledger");
  const best = await prisma.swarmMember.findFirstOrThrow({ where: { id: round1.bestMemberId as string } });
  assert.equal(best.round, 1);
  assert.equal(best.ordinal, 1, "0.72 beats 0.80 when lower is better");
  const metric = JSON.parse(round1.metricJson) as {
    selection: { metricName: string; value: number; candidates: number };
    repeat: { repeat: boolean; reason: string };
  };
  assert.equal(metric.selection.metricName, "macro_rmse");
  assert.equal(metric.selection.value, 0.72);
  assert.equal(metric.selection.candidates, 2);
  assert.deepEqual(metric.repeat, { repeat: true, reason: "repeat" });
  assert.match(round1.note, /选优/);

  // Round 2 ran, was seeded from that winner, and stopped on the round ceiling.
  const second = seen.filter((call) => call.round === 2);
  assert.equal(second.length, 2);
  for (const call of second) {
    assert.match(call.prompt, /上一轮最佳（macro_rmse=0\.72）/);
  }
  assert.ok(
    seen.filter((call) => call.round === 1).every((call) => !call.prompt.includes("上一轮最佳")),
    "round 1 has nothing to build on and must not pretend otherwise",
  );

  const roundTwo = await prisma.swarmMember.findFirstOrThrow({ where: { swarmRunId: swarmId, round: 2 } });
  assert.match(roundTwo.inputJson, /"prior_best"/);
  assert.match(roundTwo.inputJson, /macro_rmse/);

  const ledger2 = await prisma.swarmRound.findFirstOrThrow({ where: { swarmRunId: swarmId, index: 2 } });
  assert.equal(ledger2.status, "closed");
  assert.match(ledger2.metricJson, /rounds_exhausted/);
  assert.equal((await prisma.swarmRun.findFirstOrThrow({ where: { id: swarmId } })).round, 2);
});

test("budget exhaustion closes the round first, then synthesises with the winner kept", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "fit", kind: "task", count: 1 }] },
    maxAgents: 4,
    concurrency: 1,
    maxRounds: 3,
    repeatIf: "macro_rmse > 0.70",
    budgetFen: 20,
  });

  const outcome = await pumpSwarm(
    { store: store(), runner: runnerOf(() => ({ ok: true, text: scored("macro_rmse", 0.78, "one experiment") })), caps: swarmCaps() },
    { swarmId, userId, maxSteps: 20 },
  );

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.stopped, "round_closed");
  assert.equal(outcome.status, "done");
  assert.equal(outcome.steps.some((s) => s.kind === "advance_round"), false, "no money, no round 2");

  const run = await prisma.swarmRun.findFirstOrThrow({ where: { id: swarmId } });
  assert.equal(run.round, 1);
  assert.equal(run.errorCode, "budget_exhausted");

  // The round that was actually run still reaches the ledger with its winner: money
  // running out must not erase the result that was already paid for.
  const round = await prisma.swarmRound.findFirstOrThrow({ where: { swarmRunId: swarmId, index: 1 } });
  assert.equal(round.status, "closed");
  assert.ok(round.bestMemberId);
  assert.match(round.metricJson, /budget_exhausted/);
});

test("a prose repeat_if cannot be evaluated, so the run stops and keeps the text", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "fit", kind: "task", count: 1 }] },
    maxAgents: 2,
    concurrency: 1,
    repeatIf: "if error is still above 0.75",
  });

  const outcome = await pumpSwarm(
    {
      store: store(),
      // 0.9 would satisfy the prose if it were guessed at; the point is that we do not guess.
      runner: runnerOf(() => ({ ok: true, text: scored("macro_rmse", 0.9, "still bad") })),
      caps: swarmCaps(),
    },
    { swarmId, userId, maxSteps: 20 },
  );

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.stopped, "round_closed");
  assert.equal(outcome.status, "done");
  assert.equal(outcome.steps.some((s) => s.kind === "advance_round"), false);

  const round = await prisma.swarmRound.findFirstOrThrow({ where: { swarmRunId: swarmId, index: 1 } });
  assert.match(round.note, /if error is still above 0\.75/);
  assert.match(round.metricJson, /repeat_if_unparsed/);
  assert.ok(round.bestMemberId, "the winner is still recorded even without a next round");
});

test("a round with no reported numbers does not repeat itself", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "read", kind: "task", count: 2 }] },
    maxAgents: 4,
    concurrency: 2,
    repeatIf: "macro_rmse > 0.70",
  });

  const outcome = await pumpSwarm(
    {
      store: store(),
      runner: runnerOf((member) => ({ ok: true, text: structured(`finding ${member.ordinal}`) })),
      caps: swarmCaps(),
    },
    { swarmId, userId, maxSteps: 20 },
  );

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.stopped, "round_closed");
  assert.equal((await prisma.swarmRun.findFirstOrThrow({ where: { id: swarmId } })).round, 1);

  const round = await prisma.swarmRound.findFirstOrThrow({ where: { swarmRunId: swarmId, index: 1 } });
  assert.equal(round.bestMemberId, null);
  assert.match(round.note, /未给 score/);
  assert.match(round.metricJson, /no_selection/);
});

test("two workers cannot advance the same round twice", async () => {
  const { swarmId } = await approved({ plan: { tasks: [{ name: "a", kind: "task", count: 1 }] }, maxAgents: 2 });
  const [first, second] = await Promise.all([
    store().advanceRound({ swarmId, from: 1, to: 2, now: new Date() }),
    store().advanceRound({ swarmId, from: 1, to: 2, now: new Date() }),
  ]);
  assert.equal([first, second].filter(Boolean).length, 1, "exactly one worker moves the round");
  assert.equal((await prisma.swarmRun.findFirstOrThrow({ where: { id: swarmId } })).round, 2);
  assert.equal(await prisma.swarmRound.count({ where: { swarmRunId: swarmId, index: 2 } }), 1);
});

test("a full agent ceiling closes on the winner instead of opening an empty round", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "fit", kind: "task", count: 2 }] },
    maxAgents: 2,
    concurrency: 2,
    maxRounds: 3,
    repeatIf: "macro_rmse > 0.70",
  });

  const outcome = await pumpSwarm(
    { store: store(), runner: runnerOf(() => ({ ok: true, text: scored("macro_rmse", 0.9, "one experiment") })), caps: swarmCaps() },
    { swarmId, userId, maxSteps: 20 },
  );

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.stopped, "round_closed");
  assert.equal(outcome.status, "done");
  assert.equal(outcome.round, 1);
  assert.equal(outcome.steps.some((s) => s.kind === "advance_round"), false, "no agents left, no round 2");

  const run = await prisma.swarmRun.findFirstOrThrow({ where: { id: swarmId } });
  assert.equal(run.round, 1, "the round counter must not move");
  assert.equal(run.errorCode, "agent_ceiling", "a ceiling stop is not a budget stop");

  // Exactly one ledger row: the round that ran. A condition-true round that could
  // not be staffed must not leave an `open` row nobody will ever close.
  const rounds = await prisma.swarmRound.findMany({ where: { swarmRunId: swarmId } });
  assert.equal(rounds.length, 1, "no empty round may be created");
  const round = rounds[0];
  assert.equal(round.status, "closed");
  assert.ok(round.bestMemberId, "the paid-for winner stays on the ledger");
  assert.ok(round.endedAt, "a closed round has an end time");
  assert.match(round.metricJson, /agents_exhausted/);
  assert.equal(round.metricJson.includes("budget_exhausted"), false, "nothing was overspent");
  assert.match(round.note, /名额已用尽/);

  // The report says the same thing in Chinese and keeps the two stops apart.
  const consumed = JSON.parse(run.consumedJson) as { reportText?: string };
  assert.match(consumed.reportText ?? "", /名额用尽/);
  assert.equal((consumed.reportText ?? "").includes("预算耗尽"), false);
});

test('a member that answers "score": null is unscored instead of winning with a zero', async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "fit", kind: "task", count: 2 }] },
    maxAgents: 2,
    concurrency: 2,
    repeatIf: "",
  });

  const outcome = await pumpSwarm(
    {
      store: store(),
      runner: runnerOf((member) => ({
        ok: true,
        text:
          member.ordinal === 0
            ? JSON.stringify({
                finding: [],
                entities: [],
                text: "我没有可量化的结果",
                score: { name: "macro_rmse", value: null, higher_is_better: false },
              })
            : scored("macro_rmse", 0.9, "a real experiment"),
      })),
      caps: swarmCaps(),
    },
    { swarmId, userId, maxSteps: 20 },
  );

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;

  const members = await prisma.swarmMember.findMany({ where: { swarmRunId: swarmId }, orderBy: { ordinal: "asc" } });
  assert.equal(members[0].status, "done");
  // The trace lives in the member's child session now, not on a row column.
  const answer = await memberAnswer(members[0].id);
  assert.equal(answer.messages.length, 1);
  assert.equal(
    answer.messages[0].payload.includes('"kind":"score"'),
    false,
    "a null value must not become a score entry",
  );

  const round = await prisma.swarmRound.findFirstOrThrow({ where: { swarmRunId: swarmId, index: 1 } });
  const best = members.find((member) => member.id === round.bestMemberId);
  assert.equal(best?.ordinal, 1, "the member with a real 0.9 wins, not the silent one defaulting to 0");
  const metric = JSON.parse(round.metricJson) as {
    selection: { value: number; candidates: number; unscored: number };
  };
  assert.equal(metric.selection.value, 0.9);
  assert.equal(metric.selection.candidates, 1);
  assert.equal(metric.selection.unscored, 1);
});

/* ---------------------------------------------------------------- *
 * 收尾：报告发布失败不能让 run 停在 `synthesizing`
 * ---------------------------------------------------------------- */

test("a report that cannot be published still finishes: the text is the result", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "screen", kind: "task", count: 2 }] },
    maxAgents: 2,
    concurrency: 2,
  });

  const outcome = await pumpSwarm(
    {
      store: store(),
      runner: runnerOf(() => ({ ok: true, text: structured("screen") })),
      caps: swarmCaps(),
      saveReport: async () => {
        throw new Error("object store is down");
      },
    },
    { swarmId, userId, maxSteps: 20 },
  );

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  // The old rule ("done" only with a file id) parked the run here forever: the pump
  // route only advances `running`, so nothing could ever move it again.
  assert.equal(outcome.status, "done", "一次发布失败不能让 run 永远停在 synthesizing");

  const synth = outcome.steps.find((step) => step.kind === "synthesize");
  assert.ok(synth && synth.kind === "synthesize");
  if (!synth || synth.kind !== "synthesize") return;
  assert.equal(synth.summaryFileId, null, "没有附件就是没有附件，不要编一个 id");
  assert.match(synth.error ?? "", /object store is down/, "失败原因要能查");

  const run = await prisma.swarmRun.findFirstOrThrow({ where: { id: swarmId } });
  assert.equal(run.status, "done");
  assert.equal(run.summaryFileId, null);
  assert.ok(run.endedAt, "终态必须有结束时间");
  const consumed = JSON.parse(run.consumedJson) as { reportText?: string };
  assert.ok((consumed.reportText ?? "").trim().length > 0, "报告正文必须已经落库 —— 它才是结果");
});

test("if even the report text cannot be stored, the run fails loudly instead of spinning", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "screen", kind: "task", count: 1 }] },
    maxAgents: 1,
    concurrency: 1,
  });

  const real = store();
  const outcome = await pumpSwarm(
    {
      store: {
        ...real,
        setSummaryFile: async () => {
          throw new Error("disk full");
        },
      },
      runner: runnerOf(() => ({ ok: true, text: structured("screen") })),
      caps: swarmCaps(),
    },
    { swarmId, userId, maxSteps: 20 },
  );

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.status, "error", "没有正文就没有报告；不能假装还在写");

  const run = await prisma.swarmRun.findFirstOrThrow({ where: { id: swarmId } });
  assert.equal(run.status, "error");
  assert.equal(run.errorCode, "report_failed");
  assert.ok(run.endedAt);
});

/* ---------------------------------------------------------------- *
 * 验收补充：断线重连续传 / 报告只引用 swarm_member 消息
 * ---------------------------------------------------------------- */

test("验收：轮询中断后重连续传，不重复派发、不丢成员", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "fit", kind: "task", count: 3 }] },
    maxAgents: 4,
    concurrency: 2,
  });

  const calls: { node: string; ordinal: number }[] = [];
  const runner = runnerOf((member) => ({
    ok: true,
    text: scored("macro_rmse", 0.5 + member.ordinal, `member ${member.ordinal}`),
  }), calls);

  // 第一次轮询：只做一个决策，即派发。
  const first = await pumpSwarm({ store: store(), runner, caps: swarmCaps() }, { swarmId, userId, maxSteps: 1 });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.deepEqual(first.steps.map((step) => step.kind), ["dispatch"]);
  const dispatched = await prisma.swarmMember.findMany({ where: { swarmRunId: swarmId }, select: { id: true } });
  assert.equal(dispatched.length, 3);

  // 中途断线：再走一步，然后丢弃返回值（模拟浏览器/连接没了，没有任何游标带回来）。
  const interrupted = await pumpSwarm({ store: store(), runner, caps: swarmCaps() }, { swarmId, userId, maxSteps: 1 });
  assert.equal(interrupted.ok, true);
  if (!interrupted.ok) return;
  assert.equal(interrupted.steps.filter((step) => step.kind === "member").length, 1, "断线前只跑了一个成员");

  // 重连：只带 swarmId/userId，从头继续。
  const resumed = await pumpSwarm({ store: store(), runner, caps: swarmCaps() }, { swarmId, userId, maxSteps: 20 });
  assert.equal(resumed.ok, true);
  if (!resumed.ok) return;
  assert.equal(resumed.status, "done");
  assert.equal(
    resumed.steps.some((step) => step.kind === "dispatch"),
    false,
    "已经派过的成员不能被再派一次",
  );

  const members = await prisma.swarmMember.findMany({
    where: { swarmRunId: swarmId },
    orderBy: { ordinal: "asc" },
    select: { id: true, ordinal: true, status: true },
  });
  assert.equal(members.length, 3, "重连不能丢成员");
  assert.deepEqual(members.map((member) => member.id).sort(), dispatched.map((member) => member.id).sort(), "成员 id 保持不变");
  assert.ok(members.every((member) => member.status === "done"), "三个成员都完成");

  // 每个成员恰好被模型调用一次（按 node+ordinal 唯一）。
  assert.equal(calls.length, 3, "不能重复执行已完成的成员");
  const keys = calls.map((call) => `${call.node}#${call.ordinal}`).sort();
  assert.deepEqual(keys, ["fit#0", "fit#1", "fit#2"]);

  // 每个成员恰好一条答案消息。
  for (const member of members) {
    const answer = await memberAnswer(member.id);
    assert.equal(answer.messages.length, 1, `member ${member.ordinal} 只能有一条答案`);
    assert.match(answer.messages[0].payload, /"source":"swarm_member"/);
  }
});

test("验收：汇总报告引用的成员结果来自 payload.source=swarm_member 的持久化消息", async () => {
  // 两个节点各一个实例，共同提到 TP53：报告会把它渲染成一条跨支连接，并引用
  // 成员的 entity claim。这样「报告里的字」和「消息里的字」可以逐字对上。
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "gene", kind: "task", count: 1 }, { name: "pathway", kind: "task", count: 1 }] },
    maxAgents: 2,
    concurrency: 2,
  });

  const markers: Record<string, string> = { gene: "ALPHA-RESULT", pathway: "BETA-RESULT" };
  const entityAnswer = (node: string) =>
    JSON.stringify({
      finding: [],
      entities: [{ key: "TP53", type: "gene", claim: `${markers[node]} 支持 TP53` }],
      text: markers[node],
    });

  const outcome = await pumpSwarm(
    {
      store: store(),
      runner: runnerOf((member) => ({ ok: true, text: entityAnswer(member.nodeName) })),
      caps: swarmCaps(),
    },
    { swarmId, userId, maxSteps: 20 },
  );
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.status, "done");

  // 1) 报告正文里的成员结论，逐个能在「标记过的持久化消息」里找到原文。
  const run = await prisma.swarmRun.findFirstOrThrow({ where: { id: swarmId } });
  const reportText = (JSON.parse(run.consumedJson) as { reportText?: string }).reportText ?? "";
  const members = await prisma.swarmMember.findMany({
    where: { swarmRunId: swarmId },
    orderBy: { nodeName: "asc" },
  });
  assert.equal(members.length, 2);

  for (const member of members) {
    const marker = markers[member.nodeName]!;
    const answer = await memberAnswer(member.id);
    assert.equal(answer.messages.length, 1);
    const payload = JSON.parse(answer.messages[0].payload) as { source?: string; memberId?: string };
    assert.equal(payload.source, "swarm_member", "成员答案必须带 source 标记");
    assert.equal(payload.memberId, member.id);
    assert.match(answer.messages[0].content, new RegExp(marker), "标记必须出现在持久化消息里");
    assert.match(reportText, new RegExp(marker), "报告必须引用这条消息，而不是另起一份");
  }
  assert.match(reportText, /TP53/);
  assert.match(reportText, /gene、pathway|pathway、gene/, "两个节点都要出现在同一条跨支连接上");

  // 2) 往子会话里再写一条「不是成员答案」的消息：报告的数据源必须无视它。
  await prisma.message.create({
    data: {
      conversationId: members[0].conversationId,
      role: "assistant",
      content: "DECOY-NOT-A-MEMBER-RESULT",
      payload: JSON.stringify({ source: "synthesis_note", text: "DECOY-NOT-A-MEMBER-RESULT" }),
    },
  });
  const listed = await store().listAllMembers(swarmId);
  const first = listed.find((member) => member.id === members[0].id);
  assert.ok(first);
  assert.match(first!.resultText, new RegExp(markers[members[0].nodeName]!), "仍然取带标记的那条");
  assert.doesNotMatch(first!.resultText, /DECOY-NOT-A-MEMBER-RESULT/, "后写的非成员消息不能变成结论");
});
