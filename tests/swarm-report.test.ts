/**
 * S4 — blackboard, cross-branch links, and the synthesis report.
 *
 * Three layers, each tested where it actually lives:
 *
 *   - `blackboard.ts` is pure, so the grouping rules (canonical keys, "two nodes
 *     is cross-branch, two instances is not") are asserted without a database.
 *   - `report.ts` is pure and must be byte-deterministic; the same input is built
 *     twice and compared, and every figure in the text is traced back to a row.
 *   - The pump integration runs against real SQLite through the real Prisma store,
 *     because "notes are written once per member" and "the report exists after the
 *     last round" are properties of statements and ordering, not of TypeScript.
 *
 * The model call is the only fake. `saveReport` is injected as a stub: the real
 * implementation publishes into the results dock (`report-save.ts`), which is
 * covered by the file-publish tests, not by this one.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { removeTempDir } from "./support/temp-cleanup";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const root = mkdtempSync(join(tmpdir(), "swarm-report-"));
process.env.DATABASE_URL = `file:${join(root, "test.db").replaceAll("\\", "/")}`;
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.BIOMNI_CHAT_LLM = "0";
process.env.BIOMNI_POLLER_ENABLED = "0";
process.env.SESSION_SECRET = "synthetic-swarm-report-test-session";
process.env.BIOMNI_SWARM_MAX_AGENTS = "12";
process.env.BIOMNI_SWARM_CONCURRENCY = "2";
process.env.BIOMNI_SWARM_MAX_ROUNDS = "3";
process.env.BIOMNI_SWARM_MEMBER_BUDGET_FEN = "20";
delete process.env.BIOMNI_SUBAGENT_RUNNER;

let prisma: typeof import("../src/lib/db").prisma;
let pumpSwarm: typeof import("../src/lib/agent/swarm/pump").pumpSwarm;
let createPrismaSwarmStore: typeof import("../src/lib/agent/swarm/prisma-store").createPrismaSwarmStore;
let swarmCaps: typeof import("../src/lib/agent/swarm/config").swarmCaps;
let blackboard: typeof import("../src/lib/agent/swarm/blackboard");
let report: typeof import("../src/lib/agent/swarm/report");
let reportRoute: typeof import("../src/app/api/agent-runs/[id]/swarm/[swarmId]/report/route").GET;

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
  blackboard = await import("../src/lib/agent/swarm/blackboard");
  report = await import("../src/lib/agent/swarm/report");
  ({ GET: reportRoute } = await import("../src/app/api/agent-runs/[id]/swarm/[swarmId]/report/route"));
});

after(async () => {
  await prisma?.$disconnect();
  await removeTempDir(root);
});

const store = () => createPrismaSwarmStore(prisma);

/** Minimal note fixture; `kind: "entity"` unless overridden. */
function entry(over: Partial<import("../src/lib/agent/swarm/blackboard").BlackboardEntry> = {}) {
  return {
    memberId: "m1",
    nodeName: "organ_a",
    round: 1,
    kind: "entity",
    key: "COL1A1",
    text: blackboard.encodeEntityNote("gene", "bone expression"),
    ...over,
  };
}

test("a member's structured answer becomes entity, finding and caveat notes", () => {
  const notes = blackboard.notesFromMember(
    { id: "m1", round: 2 },
    {
      entities: [{ key: " col1a1 ", type: "gene", claim: "bone" }],
      findings: [{ claim: "COL1A1 is expressed in bone", evidence: "synthetic" }],
      caveat: "只有一条证据",
    },
  );

  assert.deepEqual(
    notes.map((note) => [note.kind, note.key]),
    [
      ["entity", "COL1A1"],
      ["finding", ""],
      ["caveat", ""],
    ],
  );
  assert.equal(blackboard.readEntityNote(notes[0].text).type, "gene");
  assert.match(notes[1].text, /依据：synthetic/);
});

test("the same key on two nodes is one cross-branch link", () => {
  const links = blackboard.linkEntities([
    entry({ memberId: "m1", nodeName: "organ_a" }),
    entry({ memberId: "m2", nodeName: "organ_b", text: blackboard.encodeEntityNote("gene", "kidney expression") }),
  ]);

  assert.equal(links.length, 1);
  assert.deepEqual(links[0].nodes, ["organ_a", "organ_b"]);
  assert.equal(links[0].crossBranch, true);
  assert.deepEqual(links[0].claims, ["bone expression", "kidney expression"]);
});

test("two instances of one node do not count as two branches", () => {
  const links = blackboard.linkEntities([
    entry({ memberId: "m1", nodeName: "screen" }),
    entry({ memberId: "m2", nodeName: "screen" }),
  ]);

  assert.equal(links.length, 1);
  assert.deepEqual(links[0].nodes, ["screen"]);
  assert.equal(links[0].crossBranch, false);
  assert.deepEqual(links[0].memberIds, ["m1", "m2"]);
});

test("case differences merge, and the first spelling is the display name", () => {
  const links = blackboard.linkEntities([
    entry({ memberId: "m1", key: "COL1A1" }),
    entry({ memberId: "m2", nodeName: "organ_b", key: "col1a1" }),
  ]);

  assert.equal(links.length, 1);
  assert.equal(links[0].key, "COL1A1");
  assert.equal(links[0].displayKey, "COL1A1");
  assert.equal(links[0].crossBranch, true);

  // The stored key is canonical, so the original spelling only survives in the
  // payload; "first spelling wins" must still hold after a write/read cycle.
  const drafts = blackboard.notesFromMember(
    { id: "m1", round: 1 },
    { entities: [{ key: "Col1a1", type: "gene", claim: "bone" }], findings: [] },
  );
  const reread = blackboard.linkEntities([
    { memberId: "m1", nodeName: "a", round: 1, kind: "entity", key: drafts[0].key, text: drafts[0].text },
  ]);
  assert.equal(drafts[0].key, "COL1A1");
  assert.equal(reread[0].displayKey, "Col1a1");
});

test("the digest excludes the caller and puts the widest link first", () => {
  const entries = [
    entry({ memberId: "self", nodeName: "own_node", key: "SELF_ONLY" }),
    entry({ memberId: "m2", nodeName: "a", key: "GENE_WIDE" }),
    entry({ memberId: "m3", nodeName: "b", key: "GENE_WIDE" }),
    entry({ memberId: "m4", nodeName: "c", key: "GENE_WIDE" }),
    entry({ memberId: "m5", nodeName: "a", key: "GENE_NARROW" }),
  ];
  const digest = blackboard.digestForPrompt(entries, "self");

  assert.equal(digest.includes("SELF_ONLY"), false, "a member must not be fed its own note back");
  const lines = digest.split("\n");
  assert.match(lines[0], /GENE_WIDE — 在 3 个分支被提到/);
  assert.ok(digest.indexOf("GENE_WIDE") < digest.indexOf("GENE_NARROW"));
});

const reportRun = {
  id: "swarm_synthetic",
  goal: "找出跨器官系统共有的基因",
  status: "synthesizing",
  maxAgents: 4,
  round: 1,
  maxRounds: 2,
  budgetFen: 100,
  consumedFen: 40,
  errorCode: "",
};

function member(over: Partial<import("../src/lib/agent/swarm/report").ReportMember> = {}) {
  return {
    id: "m1",
    nodeName: "organ_a",
    ordinal: 0,
    suffix: "0",
    role: "researcher",
    round: 1,
    status: "done",
    errorCode: "",
    consumedFen: 10,
    ...over,
  };
}

const roundMetric = {
  members: 2,
  errors: 1,
  failedNodes: [],
  selection: { reason: "ok", metricName: "macro_rmse", higherIsBetter: false, value: 0.72, candidates: 2, unscored: 0 },
  repeat: { repeat: false, reason: "condition_false" },
};

function reportInput(over: Partial<import("../src/lib/agent/swarm/report").BuildSwarmReportInput> = {}) {
  const input: import("../src/lib/agent/swarm/report").BuildSwarmReportInput = {
    run: reportRun,
    plan: {
      tasks: [
        { name: "organ_a", kind: "task", count: 1, builds_on: [], next: [], under: null, role: null, note: null, output: null, stage: null },
        { name: "organ_b", kind: "task", count: 1, builds_on: [], next: [], under: null, role: null, note: null, output: null, stage: null },
      ],
    },
    scope: { organ_systems: 2 },
    rounds: [
      { index: 1, status: "closed", metricJson: JSON.stringify(roundMetric), bestMemberId: "m1", note: "以 macro_rmse 选优" },
    ],
    members: [member(), member({ id: "m2", nodeName: "organ_b", ordinal: 1, suffix: "sample_b", status: "error", errorCode: "provider_error" })],
    links: blackboard.linkEntities([entry({ memberId: "m1" }), entry({ memberId: "m2", nodeName: "organ_b" })]),
    ...over,
  };
  return input;
}

test("the report lists every failed member with node, ordinal, suffix and error code", () => {
  const text = report.buildSwarmReport(reportInput());

  assert.match(text, /## 失败成员/);
  assert.match(text, /organ_b \/ ordinal 1 \/ suffix sample_b \/ 错误码 provider_error/);
  assert.match(text, /1 个成员失败/);
});

test("a ranked report carries the not_experimentally_validated marker", () => {
  const ranked = report.buildSwarmReport(reportInput());
  assert.match(ranked, /not_experimentally_validated/);
  assert.match(ranked, /organ_a#0/);

  const unranked = report.buildSwarmReport(
    reportInput({
      rounds: [{ index: 1, status: "closed", metricJson: JSON.stringify({ ...roundMetric, selection: null, repeat: null }), bestMemberId: null, note: "未选优" }],
    }),
  );
  assert.equal(unranked.includes("not_experimentally_validated"), false);
});

test("budget exhaustion is written as 覆盖 N/M with the reason", () => {
  const text = report.buildSwarmReport(
    reportInput({ run: { ...reportRun, budgetFen: 100, consumedFen: 100, maxAgents: 6 } }),
  );

  assert.match(text, /覆盖 2\/6/);
  assert.match(text, /预算耗尽：已花 100\/100 分/);
  assert.match(text, /## 缺口清单/);
});

test("the same rows build byte-identical reports", () => {
  const first = report.buildSwarmReport(reportInput());
  const second = report.buildSwarmReport(reportInput());
  assert.equal(first, second);
});

test("the report joins named entities across branches", () => {
  const text = report.buildSwarmReport(reportInput());
  assert.match(text, /## 跨支实体连接/);
  assert.match(text, /\[GENE\] COL1A1 — 在 2 个节点被提到：organ_a、organ_b/);
});

/** Owner + project + completed parent run + approved swarm, mirroring the S2 fixture. */
async function approved(input: {
  plan: unknown;
  maxAgents?: number;
  maxRounds?: number;
  budgetFen?: number;
}) {
  const userId = randomUUID();
  await prisma.user.create({ data: { id: userId, phone: userId, nickname: "synthetic", orgName: "test" } });
  const project = await prisma.project.create({ data: { userId, name: "synthetic" } });
  const run = await prisma.agentRun.create({
    data: {
      userId,
      projectId: project.id,
      status: "completed",
      engineVersion: "synthetic-test",
      idempotencyKey: randomUUID(),
      inputHash: "0".repeat(64),
    },
  });
  // The swarm's root session. S2.1 made "a member is a session" true, so a run
  // without a root has nowhere to hang its tree and the pump refuses to dispatch
  // (409 `conversation_missing`). The fixture must therefore own one.
  const conversation = await prisma.conversation.create({
    data: { userId, projectId: project.id, title: "synthetic swarm root" },
  });
  const swarm = await prisma.swarmRun.create({
    data: {
      userId,
      projectId: project.id,
      parentRunId: run.id,
      conversationId: conversation.id,
      status: "running",
      goal: "找出跨器官系统共有的基因",
      scopeJson: JSON.stringify({ organ_systems: 2 }),
      planJson: JSON.stringify(input.plan),
      maxAgents: input.maxAgents ?? 4,
      concurrency: 2,
      maxRounds: input.maxRounds ?? 2,
      round: 1,
      repeatIf: "",
      budgetJson: JSON.stringify({ maxCostFen: input.budgetFen ?? 0 }),
      approvedAt: new Date(),
      startedAt: new Date(),
    },
  });
  await prisma.swarmRound.create({ data: { swarmRunId: swarm.id, index: 1, status: "open" } });
  const { createUserSession } = await import("../src/lib/auth");
  return { userId, run, projectId: project.id, conversationId: conversation.id, swarmId: swarm.id, token: await createUserSession(userId) };
}

test("notes are written once per member even when the same batch is added twice", async () => {
  const { swarmId, userId, projectId, conversationId } = await approved({
    plan: { tasks: [{ name: "a", kind: "task", count: 1 }] },
    maxAgents: 1,
  });
  // A member row without its session is no longer a representable state; the
  // fixture builds the pair the dispatcher would have built.
  const child = await prisma.conversation.create({
    data: { userId, projectId, title: "a", parentSessionId: conversationId, rootSessionId: conversationId },
  });
  const created = await prisma.swarmMember.create({
    data: {
      swarmRunId: swarmId,
      userId,
      conversationId: child.id,
      nodeName: "a",
      ordinal: 0,
      suffix: "0",
      round: 1,
      status: "done",
    },
  });
  const notes = blackboard.notesFromMember(
    { id: created.id, round: 1 },
    { entities: [{ key: "COL1A1", type: "gene", claim: "bone" }], findings: [{ claim: "expressed", evidence: "" }] },
  );

  const first = await store().addNotes({ swarmId, round: 1, memberId: created.id, notes });
  const second = await store().addNotes({ swarmId, round: 1, memberId: created.id, notes });

  assert.equal(first, 2);
  assert.equal(second, 0);
  assert.equal(await prisma.swarmNote.count({ where: { swarmRunId: swarmId } }), 2);
});

test("after the last round closes, the report is saved and the run is done", async () => {
  const { swarmId, userId } = await approved({
    plan: { tasks: [{ name: "organ_a", kind: "task", count: 1 }, { name: "organ_b", kind: "task", count: 1 }] },
    maxAgents: 2,
  });

  const prompts: string[] = [];
  const saved: string[] = [];
  const runner = async (input: { member: { nodeName: string; ordinal: number }; prompt: string }) => {
    prompts.push(input.prompt);
    const key = input.member.nodeName === "organ_a" ? "COL1A1" : "col1a1";
    return {
      ok: true as const,
      text: JSON.stringify({
        finding: [{ claim: `${input.member.nodeName} 提到 ${key}`, evidence: "synthetic" }],
        entities: [{ key, type: "gene", claim: `${input.member.nodeName} 表达` }],
        text: `${input.member.nodeName} 的结论`,
        // A number so the round has a winner: the marker only appears when the
        // report actually ranks something.
        score: { name: "macro_rmse", value: input.member.nodeName === "organ_a" ? 0.72 : 0.8, higher_is_better: false },
      }),
    };
  };

  const outcome = await pumpSwarm(
    {
      store: store(),
      runner,
      caps: swarmCaps(),
      saveReport: async ({ text }) => {
        saved.push(text);
        return "file_synthetic_report";
      },
    },
    { swarmId, userId, maxSteps: 20 },
  );

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.stopped, "round_closed");

  const run = await prisma.swarmRun.findFirstOrThrow({ where: { id: swarmId } });
  assert.equal(run.status, "done");
  assert.equal(run.summaryFileId, "file_synthetic_report");
  assert.equal(saved.length, 1);

  // One note per member per artefact: two nodes, two entities, two findings.
  assert.equal(await prisma.swarmNote.count({ where: { swarmRunId: swarmId, kind: "entity" } }), 2);
  assert.equal(await prisma.swarmNote.count({ where: { swarmRunId: swarmId, kind: "finding" } }), 2);

  const notes = await store().listNotes(swarmId);
  const members = await store().listAllMembers(swarmId);
  const nodeOf = new Map(members.map((m) => [m.id, m.nodeName]));
  const links = blackboard.linkEntities(
    notes.map((note) => ({ ...note, nodeName: note.memberId ? (nodeOf.get(note.memberId) ?? "") : "" })),
  );
  assert.equal(links.length, 1, "COL1A1 and col1a1 are one entity");
  assert.equal(links[0].crossBranch, true);

  const reportRow = JSON.parse(run.consumedJson) as { reportText: string; coverage: string };
  assert.match(reportRow.reportText, /覆盖 2\/2/);
  assert.match(reportRow.reportText, /\[GENE\] COL1A1/);
  assert.match(reportRow.reportText, /not_experimentally_validated/);
  assert.match(reportRow.coverage, /覆盖 2\/2/);

  // The second member saw the first member's entity as a blackboard line, not as a
  // transcript. This is the S4 acceptance "synthesis input contains entities" at the
  // member level: the join is live during the run, not only at the end.
  const second = prompts.find((prompt) => prompt.includes("organ_b"));
  assert.ok(second);
  assert.match(second, /\[黑板 · 跨支实体\]|黑板 · 跨支实体/);
});

test("the report route returns the generated text, its file id and coverage", async () => {
  const { swarmId, run, token } = await approved({ plan: { tasks: [{ name: "a", kind: "task", count: 1 }] }, maxAgents: 1 });
  const pending = await reportRoute(
    new Request(`http://localhost/api/agent-runs/${run.id}/swarm/${swarmId}/report`, {
      headers: { authorization: `Bearer ${token}` },
    }),
    { params: Promise.resolve({ id: run.id, swarmId }) },
  );
  assert.equal(pending.status, 409);
  assert.equal((await pending.json()).error, "report_pending");

  const userId = (await prisma.swarmRun.findUniqueOrThrow({ where: { id: swarmId } })).userId;
  await pumpSwarm(
    {
      store: store(),
      runner: async () => ({ ok: true, text: JSON.stringify({ finding: [], entities: [{ key: "EGFR", type: "gene", claim: "x" }], text: "ok" }) }),
      caps: swarmCaps(),
      saveReport: async () => "file_route",
    },
    { swarmId, userId, maxSteps: 20 },
  );

  const res = await reportRoute(
    new Request(`http://localhost/api/agent-runs/${run.id}/swarm/${swarmId}/report`, {
      headers: { authorization: `Bearer ${token}` },
    }),
    { params: Promise.resolve({ id: run.id, swarmId }) },
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { reportText: string; summaryFileId: string; coverage: string };
  assert.equal(body.summaryFileId, "file_route");
  assert.match(body.reportText, /# Swarm 汇总报告/);
  assert.match(body.coverage, /覆盖 1\/1/);
});

test("another user cannot read the report through their own run id", async () => {
  const mine = await approved({ plan: { tasks: [{ name: "a", kind: "task", count: 1 }] }, maxAgents: 1 });
  const other = await approved({ plan: { tasks: [{ name: "a", kind: "task", count: 1 }] }, maxAgents: 1 });
  const res = await reportRoute(
    new Request(`http://localhost/api/agent-runs/${other.run.id}/swarm/${mine.swarmId}/report`, {
      headers: { authorization: `Bearer ${mine.token}` },
    }),
    { params: Promise.resolve({ id: other.run.id, swarmId: mine.swarmId }) },
  );
  assert.equal(res.status, 404);
});
