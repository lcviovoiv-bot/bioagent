/**
 * S1b — the approval gate.
 *
 * What is being pinned here is not HTTP plumbing but three promises:
 *   1. storing a plan creates no members and spends nothing;
 *   2. a run cannot start until someone approves *that* revision with a count the
 *      deployment is willing to pay for;
 *   3. a swarm is invisible to anyone but its owner.
 *
 * The scheduler (`schedule.ts`) is where the run actually moves; it is deliberately
 * not exercised here, because S1 must stay true even when nothing dispatches.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { removeTempDir } from "./support/temp-cleanup";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const root = mkdtempSync(join(tmpdir(), "swarm-run-"));
process.env.DATABASE_URL = `file:${join(root, "test.db").replaceAll("\\", "/")}`;
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.BIOMNI_CHAT_LLM = "0";
process.env.BIOMNI_POLLER_ENABLED = "0";
process.env.SESSION_SECRET = "synthetic-swarm-run-test-session";
// Fixed ceiling so the cap assertions do not depend on deployment defaults.
process.env.BIOMNI_SWARM_MAX_AGENTS = "12";
process.env.BIOMNI_SWARM_MAX_ROUNDS = "4";

let prisma: typeof import("../src/lib/db").prisma;
let createSession: typeof import("../src/lib/auth").createUserSession;
let postPlan: typeof import("../src/app/api/agent-runs/[id]/swarm/plan/route").POST;
let getSwarm: typeof import("../src/app/api/agent-runs/[id]/swarm/[swarmId]/route").GET;
let approve: typeof import("../src/app/api/agent-runs/[id]/swarm/[swarmId]/approve/route").POST;
let listSwarms: typeof import("../src/app/api/conversations/[id]/swarm/route").GET;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(join(root, "test.db")).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: process.env,
    stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  ({ createUserSession: createSession } = await import("../src/lib/auth"));
  ({ POST: postPlan } = await import("../src/app/api/agent-runs/[id]/swarm/plan/route"));
  ({ GET: getSwarm } = await import("../src/app/api/agent-runs/[id]/swarm/[swarmId]/route"));
  ({ POST: approve } = await import("../src/app/api/agent-runs/[id]/swarm/[swarmId]/approve/route"));
  ({ GET: listSwarms } = await import("../src/app/api/conversations/[id]/swarm/route"));
});

after(async () => {
  await prisma?.$disconnect();
  await removeTempDir(root);
});

/** Two levels, six agents: A fans out to 3, B sits under A and inherits the fan-out. */
const fanoutPlan = {
  tasks: [
    { name: "Screen candidates", kind: "task", count: 3, note: "three candidate scaffolds" },
    { name: "Score hits", kind: "task", under: "Screen candidates" },
  ],
};

const plainPlan = { tasks: [{ name: "Summarise the target", kind: "task" }] };

async function owner(options: { status?: string; withConversation?: boolean } = {}) {
  const id = randomUUID();
  await prisma.user.create({ data: { id, phone: id, nickname: "synthetic", orgName: "test" } });
  const project = await prisma.project.create({ data: { userId: id, name: "synthetic" } });
  // 会话只是在测「按会话列 swarm」时才有意义；不带时会话为 null，与老用例保持一致。
  const conversation = options.withConversation
    ? await prisma.conversation.create({ data: { userId: id, projectId: project.id, title: "synthetic" } })
    : null;
  const run = await prisma.agentRun.create({
    data: {
      userId: id,
      projectId: project.id,
      conversationId: conversation?.id ?? null,
      status: options.status ?? "completed",
      engineVersion: "synthetic-test",
      idempotencyKey: randomUUID(),
      inputHash: "0".repeat(64),
    },
  });
  return { userId: id, projectId: project.id, run, conversationId: conversation?.id ?? null, token: await createSession(id) };
}

function json(path: string, token: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const nested = (id: string, swarmId: string) => ({ params: Promise.resolve({ id, swarmId }) });

test("storing a plan only parks the run: no members, no round, nothing spent", async () => {
  const f = await owner();
  const res = await postPlan(json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank the targets", scope: { organs: 3 }, plan: fanoutPlan }), params(f.run.id));
  assert.equal(res.status, 201, await res.clone().text());
  const body = await res.json();
  assert.equal(body.swarm.status, "awaiting_approval");
  assert.equal(body.swarm.planRevision, 1);
  assert.equal(body.effectiveAgents, 6);
  assert.equal(body.declaredNodes, 2);
  assert.equal(body.swarm.members.length, 0);
  assert.equal(body.swarm.round, 0);
  // The plan survives the round trip unchanged: no normalisation, no renames.
  assert.deepEqual(body.swarm.plan.tasks.map((t: { name: string }) => t.name), ["Screen candidates", "Score hits"]);
  assert.equal(await prisma.swarmMember.count({ where: { swarmRunId: body.swarm.id } }), 0);
  assert.equal(await prisma.swarmRound.count({ where: { swarmRunId: body.swarm.id } }), 0);
});

test("the plan response says whether its repeat_if can be evaluated at all", async () => {
  const prose = await owner();
  const proseRes = await postPlan(
    json(`/api/agent-runs/${prose.run.id}/swarm/plan`, prose.token, {
      goal: "Improve the model",
      plan: { tasks: [{ name: "fit", kind: "task", count: 2 }], repeat_if: "if error is still above 0.75" },
    }),
    params(prose.run.id),
  );
  assert.equal(proseRes.status, 201, await proseRes.clone().text());
  const proseBody = await proseRes.json();
  assert.equal(proseBody.repeatIf, "if error is still above 0.75");
  assert.equal(proseBody.repeatIfEvaluable, false, "prose is stored but will not repeat");
  assert.equal(proseBody.swarm.repeatIf, "if error is still above 0.75", "the condition is persisted for the pump");

  const structured = await owner();
  const okRes = await postPlan(
    json(`/api/agent-runs/${structured.run.id}/swarm/plan`, structured.token, {
      goal: "Improve the model",
      plan: { tasks: [{ name: "fit", kind: "task", count: 2 }], repeat_if: "macro_rmse > 0.75" },
    }),
    params(structured.run.id),
  );
  assert.equal(okRes.status, 201, await okRes.clone().text());
  assert.equal((await okRes.json()).repeatIfEvaluable, true);
});

test("a run that has not finished cannot start a swarm", async () => {
  const f = await owner({ status: "running" });
  const res = await postPlan(json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank", plan: plainPlan }), params(f.run.id));
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, "run_not_terminal");
  assert.equal(await prisma.swarmRun.count({ where: { parentRunId: f.run.id } }), 0);
});

test("an invalid plan is refused with the node it hangs off", async () => {
  const f = await owner();
  const duplicate = { tasks: [{ name: "A" }, { name: "A" }] };
  const res = await postPlan(json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank", plan: duplicate }), params(f.run.id));
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, "plan_invalid");
  assert.equal(body.errors[0].code, "duplicate_name");

  const dangling = { tasks: [{ name: "A", under: "nowhere" }] };
  const second = await postPlan(json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank", plan: dangling }), params(f.run.id));
  assert.equal(second.status, 400);
  assert.equal((await second.json()).errors[0].code, "dangling_under");
});

test("one live swarm per parent run", async () => {
  const f = await owner();
  const first = await postPlan(json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank", plan: plainPlan }), params(f.run.id));
  assert.equal(first.status, 201);
  const second = await postPlan(json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank again", plan: plainPlan }), params(f.run.id));
  assert.equal(second.status, 409);
  assert.equal((await second.json()).error, "swarm_already_open");
});

test("approving a revision the client was not shown is refused", async () => {
  const f = await owner();
  const created = await (await postPlan(json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank", plan: fanoutPlan }), params(f.run.id))).json();
  const swarmId = created.swarm.id;
  const res = await approve(json(`/api/agent-runs/${f.run.id}/swarm/${swarmId}/approve`, f.token, { planRevision: 2, maxAgents: 6 }), nested(f.run.id, swarmId));
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, "plan_revision_stale");
  // Still parked: a stale approval must not start anything.
  assert.equal((await prisma.swarmRun.findUniqueOrThrow({ where: { id: swarmId } })).status, "awaiting_approval");
});

test("the approved agent count must fit the deployment ceiling", async () => {
  const f = await owner();
  const created = await (await postPlan(json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank", plan: fanoutPlan }), params(f.run.id))).json();
  const swarmId = created.swarm.id;
  const res = await approve(json(`/api/agent-runs/${f.run.id}/swarm/${swarmId}/approve`, f.token, { planRevision: 1, maxAgents: 13 }), nested(f.run.id, swarmId));
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.error, "agents_over_cap");
  assert.match(body.detail, /12/);
});

test("approval opens round 1, commits the ledger, and still creates no members", async () => {
  const f = await owner();
  const created = await (await postPlan(json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank", plan: fanoutPlan }), params(f.run.id))).json();
  const swarmId = created.swarm.id;

  // Ask for fewer agents than planned: legal, and round 1 opens on the commitment.
  const res = await approve(json(`/api/agent-runs/${f.run.id}/swarm/${swarmId}/approve`, f.token, { planRevision: 1, maxAgents: 4 }), nested(f.run.id, swarmId));
  assert.equal(res.status, 200, await res.clone().text());
  const body = await res.json();
  assert.equal(body.swarm.status, "running");
  assert.equal(body.swarm.maxAgents, 4);
  assert.equal(body.swarm.concurrency, 4, "concurrency is granted up to the member count");
  assert.equal(body.swarm.round, 1);

  const rounds = await prisma.swarmRound.findMany({ where: { swarmRunId: swarmId } });
  assert.equal(rounds.length, 1);
  assert.equal(rounds[0].index, 1);
  assert.equal(rounds[0].status, "open");
  assert.equal(await prisma.swarmMember.count({ where: { swarmRunId: swarmId } }), 0);

  // Approving twice is a state error, not a second start.
  const again = await approve(json(`/api/agent-runs/${f.run.id}/swarm/${swarmId}/approve`, f.token, { planRevision: 1, maxAgents: 4 }), nested(f.run.id, swarmId));
  assert.equal(again.status, 409);
  assert.equal((await again.json()).error, "invalid_state");
});

test("a swarm belongs to one user: others get 404, not a redacted view", async () => {
  const f = await owner();
  const other = await owner();
  const created = await (await postPlan(json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank", plan: plainPlan }), params(f.run.id))).json();
  const swarmId = created.swarm.id;

  const read = await getSwarm(new Request(`http://localhost/api/agent-runs/${f.run.id}/swarm/${swarmId}`, { headers: { authorization: `Bearer ${other.token}` } }), nested(f.run.id, swarmId));
  assert.equal(read.status, 404);

  const starts = await approve(json(`/api/agent-runs/${f.run.id}/swarm/${swarmId}/approve`, other.token, { planRevision: 1, maxAgents: 2 }), nested(f.run.id, swarmId));
  assert.equal(starts.status, 404);
  assert.equal((await prisma.swarmRun.findUniqueOrThrow({ where: { id: swarmId } })).status, "awaiting_approval");

  // The owner reads the same id successfully; ownership is the only difference.
  const own = await getSwarm(new Request(`http://localhost/api/agent-runs/${f.run.id}/swarm/${swarmId}`, { headers: { authorization: `Bearer ${f.token}` } }), nested(f.run.id, swarmId));
  assert.equal(own.status, 200);
  assert.equal((await own.json()).swarm.id, swarmId);
});

test("a swarm cannot be read through someone else's run id", async () => {
  const f = await owner();
  const other = await owner();
  const created = await (await postPlan(json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank", plan: plainPlan }), params(f.run.id))).json();
  const res = await getSwarm(
    new Request(`http://localhost/api/agent-runs/${other.run.id}/swarm/${created.swarm.id}`, { headers: { authorization: `Bearer ${f.token}` } }),
    nested(other.run.id, created.swarm.id),
  );
  assert.equal(res.status, 404, "the parent run id must match the swarm's parent, not just the owner");
});

/* ---------------------------------------------------------------- *
 * 按会话列 swarm：侧栏的数据源（S6 挂载）
 * ---------------------------------------------------------------- */

test("a swarm is listed under its session, with the deployment caps", async () => {
  const f = await owner({ withConversation: true });
  const created = await postPlan(
    json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank the targets", plan: plainPlan }),
    params(f.run.id),
  );
  assert.equal(created.status, 201, await created.clone().text());
  const swarmId = (await created.json()).swarm.id as string;

  const res = await listSwarms(
    new Request(`http://localhost/api/conversations/${f.conversationId}/swarm`, {
      headers: { authorization: `Bearer ${f.token}` },
    }),
    params(f.conversationId as string),
  );
  assert.equal(res.status, 200, await res.clone().text());
  const body = await res.json();
  assert.equal(body.swarms.length, 1);
  assert.equal(body.swarms[0].id, swarmId);
  assert.equal(body.swarms[0].status, "awaiting_approval");
  assert.equal(body.swarms[0].members.length, 0, "nothing is dispatched before approval");
  // Caps come from the server: the approval card must not invent a ceiling.
  assert.equal(typeof body.caps.maxAgents, "number");
  assert.equal(typeof body.caps.maxRounds, "number");
  // The session's last finished run is what a client needs to create a plan.
  assert.equal(body.latestRun?.id, f.run.id);
  assert.equal(body.enabled, true, "no cookie + test mode reads as enabled");
});

test("another user's session has no swarms (404, not an empty list)", async () => {
  const mine = await owner({ withConversation: true });
  const other = await owner({ withConversation: true });
  await postPlan(
    json(`/api/agent-runs/${mine.run.id}/swarm/plan`, mine.token, { goal: "Rank", plan: plainPlan }),
    params(mine.run.id),
  );

  const res = await listSwarms(
    new Request(`http://localhost/api/conversations/${mine.conversationId}/swarm`, {
      headers: { authorization: `Bearer ${other.token}` },
    }),
    params(mine.conversationId as string),
  );
  assert.equal(res.status, 404, "forbidden and missing answer the same way");
  assert.equal((await res.json()).error, "conversation_not_found");
});

test("without a session there is nothing to list", async () => {
  const res = await listSwarms(
    new Request("http://localhost/api/conversations/whatever/swarm"),
    params("whatever"),
  );
  assert.equal(res.status, 401);
});

test("with the switch off the pending plan stays hidden, a finished run does not", async () => {
  const f = await owner({ withConversation: true });
  const created = await postPlan(
    json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank", plan: plainPlan }),
    params(f.run.id),
  );
  const swarmId = (await created.json()).swarm.id as string;

  // A04 起「打开/关闭」是部署级旗标 `agent-swarm`，不再是 cookie
  // `bioagent.agent_swarm`（INV-02 E1-1 取证：该 cookie 名在商业版里 0 命中）。
  // 所以这里改的是 `BIOMNI_FEATURE_FLAGS`，并且必须显式配成 false ——
  // 测试模式下「没配旗标」是放行的，只带 Bearer 测不到关闭态。
  const headers = { authorization: `Bearer ${f.token}` };
  const previousFlags = process.env.BIOMNI_FEATURE_FLAGS;
  process.env.BIOMNI_FEATURE_FLAGS = JSON.stringify({ "agent-swarm": false });
  try {
    const hidden = await listSwarms(
      new Request(`http://localhost/api/conversations/${f.conversationId}/swarm`, { headers }),
      params(f.conversationId as string),
    );
    const hiddenBody = await hidden.json();
    assert.equal(hiddenBody.enabled, false);
    assert.equal(hiddenBody.swarms.length, 0, "an unapproved plan is the approval entry point — keep it dark");

    // Once it has run, the paid-for result stays readable even with the switch off.
    await prisma.swarmRun.update({ where: { id: swarmId }, data: { status: "done" } });
    const shown = await listSwarms(
      new Request(`http://localhost/api/conversations/${f.conversationId}/swarm`, { headers }),
      params(f.conversationId as string),
    );
    const shownBody = await shown.json();
    assert.equal(shownBody.swarms.length, 1);
    assert.equal(shownBody.swarms[0].status, "done");
  } finally {
    if (previousFlags === undefined) delete process.env.BIOMNI_FEATURE_FLAGS;
    else process.env.BIOMNI_FEATURE_FLAGS = previousFlags;
  }
});

test("a round row left behind by a half-finished approval is reused, not turned into an outage", async () => {
  const f = await owner();
  const created = await (await postPlan(json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank", plan: fanoutPlan }), params(f.run.id))).json();
  const swarmId = created.swarm.id;

  // The state a crash between "flip the run" and "open round 1" would leave behind
  // is the state that used to blow up: the insert hit `@@unique(swarmRunId, index)`,
  // the transaction rolled back, and the caller was told `503 swarm_unavailable`.
  await prisma.swarmRound.create({ data: { swarmRunId: swarmId, index: 1, status: "open" } });

  const res = await approve(json(`/api/agent-runs/${f.run.id}/swarm/${swarmId}/approve`, f.token, { planRevision: 1, maxAgents: 4 }), nested(f.run.id, swarmId));
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal((await res.json()).swarm.status, "running");
  assert.equal(await prisma.swarmRound.count({ where: { swarmRunId: swarmId, index: 1 } }), 1, "one first round, not two");
});

test("two approvals racing: one wins, the other is a state error — never a 503", async () => {
  const f = await owner();
  const created = await (await postPlan(json(`/api/agent-runs/${f.run.id}/swarm/plan`, f.token, { goal: "Rank", plan: fanoutPlan }), params(f.run.id))).json();
  const swarmId = created.swarm.id;

  const fire = () =>
    approve(json(`/api/agent-runs/${f.run.id}/swarm/${swarmId}/approve`, f.token, { planRevision: 1, maxAgents: 4 }), nested(f.run.id, swarmId));
  const [first, second] = await Promise.all([fire(), fire()]);

  const statuses = [first.status, second.status].sort();
  assert.deepEqual(statuses, [200, 409], `expected one winner, got ${statuses.join("/")}`);
  const loser = first.status === 409 ? first : second;
  assert.equal((await loser.json()).error, "invalid_state", "重复批准是状态错误，不是服务不可用");

  const run = await prisma.swarmRun.findFirstOrThrow({ where: { id: swarmId } });
  assert.equal(run.status, "running");
  assert.equal(run.round, 1);
  assert.equal(await prisma.swarmRound.count({ where: { swarmRunId: swarmId } }), 1);
});
