/**
 * S4 — the synthesis report.
 *
 * Three layers, each with a claim that is easy to get wrong:
 *
 *   - the pure renderer: every number is quoted from the ledger, a round with no
 *     winner says 未选优 instead of promoting a failed member, and the stop reason
 *     is one of the closed set or an explicit 未记录;
 *   - the orchestrator: `summaryFileId` makes a replay free (one artifact, one CAS),
 *     and a run that has not finished its rounds is refused rather than rendered;
 *   - the route on a real SQLite file: the same answers over HTTP, with the report
 *     bytes actually staged and read back.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { removeTempDir } from "./support/temp-cleanup";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const root = mkdtempSync(join(tmpdir(), "swarm-synthesis-"));
const artifactRoot = join(root, "artifacts");
process.env.DATABASE_URL = `file:${join(root, "test.db").replaceAll("\\", "/")}`;
process.env.BIOMNI_ARTIFACT_ROOT = artifactRoot;
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.BIOMNI_CHAT_LLM = "0";
process.env.BIOMNI_POLLER_ENABLED = "0";
process.env.SESSION_SECRET = "synthetic-swarm-synthesis-test-session";

import {
  MAX_RESULT_CHARS,
  REPEAT_REASON_TEXT,
  deriveStopReason,
  readRoundMetric,
  synthesizeReport,
  type SynthesisInput,
  type SynthesisMember,
  type SynthesisRound,
} from "../src/lib/agent/swarm/synthesis";
import type { RepeatReason } from "../src/lib/agent/swarm/select";
import { buildSynthesisInput, createPrismaArtifactPort, synthesizeSwarm, type SwarmArtifactPort } from "../src/lib/agent/swarm/synthesize";
import { pumpSwarm, type PumpSynthesis, type SwarmLedger, type SwarmMemberRunner } from "../src/lib/agent/swarm/pump";
import { createPrismaSwarmStore } from "../src/lib/agent/swarm/prisma-store";
import { swarmCaps } from "../src/lib/agent/swarm/config";

/* ------------------------------------------------------------------ */
/* fixtures                                                            */
/* ------------------------------------------------------------------ */

const plan = {
  tasks: [
    {
      name: "fit",
      kind: "task" as const,
      role: null,
      note: null,
      output: null,
      stage: null,
      builds_on: [],
      under: null,
      count: 2,
      next: [],
    },
  ],
};

function scoreTrace(name: string, value: number, higher = false): string {
  return JSON.stringify([
    { kind: "parse", text: "structured" },
    { kind: "score", text: JSON.stringify({ name, value, higher_is_better: higher }) },
  ]);
}

function member(overrides: Partial<SynthesisMember> & { id: string }): SynthesisMember {
  return {
    nodeName: "fit",
    ordinal: 0,
    round: 1,
    status: "done",
    resultText: `result of ${overrides.id}`,
    errorCode: "",
    consumedFen: 20,
    traceJson: scoreTrace("macro_rmse", 0.72),
    ...overrides,
  };
}

function round(overrides: Partial<SynthesisRound> = {}, metric: Partial<SynthesisRound["metric"]> = {}): SynthesisRound {
  return {
    index: 1,
    status: "closed",
    note: "本轮 2 个成员，失败 0 个；所有节点完成；本轮以 macro_rmse（越小越好）选优：fit#1 = 0.72（2 个候选）；已到批准轮数上限",
    bestMemberId: "m1",
    metric: {
      members: 2,
      errors: 0,
      failedNodes: [],
      selection: {
        reason: "ok",
        metricName: "macro_rmse",
        higherIsBetter: false,
        value: 0.72,
        candidates: 2,
        unscored: 0,
      },
      repeat: { repeat: false, reason: "rounds_exhausted" },
      ...metric,
    },
    ...overrides,
  };
}

function input(overrides: Partial<SynthesisInput> = {}): SynthesisInput {
  const members = overrides.members ?? [
    member({ id: "m0", ordinal: 0, resultText: "worse", traceJson: scoreTrace("macro_rmse", 0.8) }),
    member({ id: "m1", ordinal: 1, resultText: "the better model", traceJson: scoreTrace("macro_rmse", 0.72) }),
  ];
  return {
    goal: "Rank the candidate targets",
    plan,
    approved: { maxAgents: 2, maxRounds: 3, concurrency: 2, budgetFen: 100 },
    repeatIf: "macro_rmse > 0.7",
    errorCode: "",
    rounds: [round()],
    members,
    instantiated: members.length,
    consumedFen: 40,
    ...overrides,
  };
}

/* ------------------------------------------------------------------ */
/* pure renderer                                                       */
/* ------------------------------------------------------------------ */

test("the header states coverage, rounds and spend from the ledger", () => {
  const { markdown, summary } = synthesizeReport(
    input({ rounds: [round({ index: 1 }), round({ index: 2, bestMemberId: "m1" })], consumedFen: 40 }),
  );
  assert.match(markdown, /^# Rank the candidate targets/);
  assert.ok(markdown.includes("覆盖 2/2｜2 轮｜花费 40/100 分"), markdown.split("\n").slice(0, 4).join("\n"));
  assert.equal(summary.rounds, 2);
  assert.equal(summary.consumedFen, 40);
  assert.equal(summary.budgetFen, 100);
});

test("a trimmed plan says so in the coverage line and lists the gap", () => {
  const { markdown } = synthesizeReport(
    input({ approved: { maxAgents: 4, maxRounds: 3, concurrency: 2, budgetFen: 0 }, instantiated: 2 }),
  );
  assert.ok(markdown.includes("覆盖 2/4（计划被上限裁剪）"));
  assert.ok(markdown.includes("花费 40/— 分（未设运行预算）"), "no run budget must not be rendered as 0");
  assert.ok(markdown.includes("计划缺口：fit 计划 2 个实例，实际 2 个") === false, "2 of 2 is not a gap");
});

test("a round with no winner says 未选优 and never promotes a failed member", () => {
  const { markdown, summary } = synthesizeReport(
    input({
      rounds: [
        round(
          { bestMemberId: null, note: "本轮 2 个成员，失败 1 个；未选优" },
          {
            selection: {
              reason: "no_candidates",
              metricName: null,
              higherIsBetter: null,
              value: null,
              candidates: 0,
              unscored: 1,
            },
          },
        ),
      ],
      members: [member({ id: "good", ordinal: 0, traceJson: "[]" }), member({ id: "dead", ordinal: 1, status: "error", errorCode: "provider_error" })],
    }),
  );
  assert.match(markdown, /本轮未选出胜者：no_candidates/);
  assert.match(markdown, /未选优/);
  assert.match(markdown, /没有可以展示的最终结果（未用其它轮次或失败成员补齐）/);
  assert.doesNotMatch(markdown, /轮胜者：/);
  assert.equal(summary.best, null);
  assert.equal(summary.selection?.reason, "no_candidates");
});

test("an ambiguous metric is reported with its own reason", () => {
  const { markdown, summary } = synthesizeReport(
    input({
      rounds: [
        round(
          { bestMemberId: null },
          {
            selection: {
              reason: "ambiguous_metric",
              metricName: null,
              higherIsBetter: null,
              value: null,
              candidates: 2,
              unscored: 0,
            },
          },
        ),
      ],
    }),
  );
  assert.match(markdown, /本轮未选出胜者：ambiguous_metric/);
  assert.match(markdown, /指标名不一致，未选优/);
  assert.equal(summary.stopReason, "rounds_exhausted");
});

test("failed nodes, failed members and trimmed plan nodes are all listed", () => {
  const { markdown } = synthesizeReport(
    input({
      plan: { tasks: [{ ...plan.tasks[0], count: 4 }] },
      rounds: [round({ status: "failed" }, { failedNodes: ["fit"], errors: 2 })],
      members: [
        member({ id: "m0", ordinal: 0 }),
        member({ id: "m1", ordinal: 1 }),
        member({ id: "dead", ordinal: 2, status: "error", errorCode: "provider_error" }),
      ],
    }),
  );
  assert.match(markdown, /失败节点：第 1 轮 fit（失败率过半）/);
  assert.match(markdown, /失败成员：第 1 轮 fit#2（errorCode=provider_error）/);
  assert.match(markdown, /计划缺口：fit 计划 4 个实例，实际 3 个/);
});

test("every mechanically possible stop reason is written with its code", () => {
  // Kept as an explicit list on purpose: `Record<RepeatReason, string>` makes the
  // compiler reject a *missing* label, but nothing forces a newly added reason to
  // be exercised here. Adding one to `RepeatReason` must extend this list too.
  const reasons: RepeatReason[] = [
    "budget_exhausted",
    "rounds_exhausted",
    "round_failed",
    "no_selection",
    "repeat_if_missing",
    "repeat_if_unparsed",
    "condition_metric_mismatch",
    "condition_false",
    "agents_exhausted",
  ];
  for (const reason of reasons) {
    const { markdown, summary } = synthesizeReport(
      input({ rounds: [round({}, { repeat: { repeat: false, reason } })] }),
    );
    assert.equal(summary.stopReason, reason);
    assert.ok(markdown.includes(`${REPEAT_REASON_TEXT[reason]}（${reason}）`), `${reason} label missing`);
  }
  assert.equal(Object.keys(REPEAT_REASON_TEXT).length, 10, "the closed set has ten entries");
});

test("a run that wanted another round but stopped anyway blames money or the round ceiling", () => {
  const repeatRound = round({}, { repeat: { repeat: true, reason: "repeat" } });

  const budget = synthesizeReport(input({ rounds: [repeatRound], errorCode: "budget_exhausted" }));
  assert.equal(budget.summary.stopReason, "budget_exhausted");

  const ceiling = synthesizeReport(
    input({ rounds: [{ ...repeatRound, index: 3 }], approved: { maxAgents: 2, maxRounds: 3, concurrency: 2, budgetFen: 100 } }),
  );
  assert.equal(ceiling.summary.stopReason, "rounds_exhausted");
  assert.match(ceiling.markdown, /3\/3/);

  const unknown = synthesizeReport(input({ rounds: [repeatRound] }));
  assert.equal(unknown.summary.stopReason, null);
  assert.match(unknown.markdown, /未记录：第 1 轮账本要求继续/);
});

test("a long result is truncated and the cut is stated with the real length", () => {
  const long = "甲".repeat(MAX_RESULT_CHARS + 1234);
  const { markdown } = synthesizeReport(input({ members: [member({ id: "m1", ordinal: 1, resultText: long })] }));
  assert.match(markdown, /已截断：显示前 4000 字，原文 5234 字/);
  assert.ok(markdown.length < long.length, "the report must not carry the whole text");
  assert.ok(markdown.includes("完整内容见成员 m1"));
});

test("no number appears that the ledger did not record", () => {
  const { markdown, summary } = synthesizeReport(
    input({
      members: [
        member({ id: "m0", ordinal: 0, traceJson: scoreTrace("macro_rmse", 0.98765) }),
        member({ id: "m1", ordinal: 1, resultText: "the better model" }),
      ],
    }),
  );
  assert.equal(summary.best?.value, 0.72);
  assert.doesNotMatch(markdown, /0\.98765/, "a non-winning trace score must never be quoted");
  assert.doesNotMatch(markdown, /0\.8\b/, "the loser's value comes from a trace, not the ledger");
});

test("a malformed metric ledger degrades to 未记录 instead of throwing", () => {
  const metric = readRoundMetric("not json");
  assert.equal(metric.selection.reason, "unknown");
  assert.equal(metric.repeat.reason, "unknown");
  assert.deepEqual(metric.failedNodes, []);

  const { markdown, summary } = synthesizeReport(
    input({ rounds: [{ ...round(), metric }], members: [member({ id: "m0" })] }),
  );
  assert.match(markdown, /本轮未选出胜者：unknown/);
  assert.match(markdown, /账本记录的选优结果无法识别/);
  assert.equal(summary.stopReason, null);
});

test("an open final round is not a winner, and an earlier round's best is not promoted", () => {
  const { markdown, summary } = synthesizeReport(
    input({
      rounds: [round({ index: 1 }), { ...round({ index: 2, status: "open", bestMemberId: null }), metric: readRoundMetric("{}") }],
      errorCode: "budget_exhausted",
    }),
  );
  assert.match(markdown, /本轮未选出胜者：轮次尚未结算/);
  assert.match(markdown, /第 2 轮尚未结算，账本没有选优记录（未选优）/);
  assert.doesNotMatch(markdown, /第 2 轮胜者：/);
  assert.equal(summary.best, null, "round 1's winner must not be substituted");
  assert.equal(summary.stopReason, "budget_exhausted");
});

test("a ledger winner whose member row is not done is flagged, not hidden", () => {
  const { markdown } = synthesizeReport(
    input({ members: [member({ id: "m1", ordinal: 1, status: "error", errorCode: "provider_error" })] }),
  );
  assert.match(markdown, /该成员在账本中的状态是 error/);
});

test("deriveStopReason says 未记录 rather than inventing a reason for an empty ledger", () => {
  const stop = deriveStopReason(input({ rounds: [] }));
  assert.equal(stop.reason, null);
  assert.match(stop.detail, /没有已结算的轮次/);
});

/* ------------------------------------------------------------------ */
/* orchestrator, fake store                                            */
/* ------------------------------------------------------------------ */

function ledgerFixture(overrides: Partial<SwarmLedger> = {}): SwarmLedger {
  return {
    id: "swarm_1",
    userId: "user_1",
    projectId: "project_1",
    parentRunId: "run_1",
    conversationId: null,
    status: "synthesizing",
    goal: "Rank the candidate targets",
    round: 1,
    maxRounds: 3,
    maxAgents: 2,
    concurrency: 2,
    planJson: JSON.stringify(plan),
    budgetFen: 100,
    consumedFen: 40,
    repeatIf: "macro_rmse > 0.7",
    errorCode: "",
    summaryFileId: null,
    rounds: [
      {
        index: 1,
        status: "closed",
        bestMemberId: "m1",
        note: "本轮 2 个成员，失败 0 个",
        metricJson: JSON.stringify(round().metric),
      },
    ],
    members: [
      member({ id: "m0", ordinal: 0 }),
      member({ id: "m1", ordinal: 1 }),
    ],
    instantiated: 2,
    ...overrides,
  };
}

function fakeDeps(ledger: SwarmLedger) {
  const state = { ...ledger };
  const calls = { stage: 0, record: 0, finish: 0 };
  const store = {
    async loadLedger(id: string, userId: string) {
      return state.id === id && state.userId === userId ? { ...state } : null;
    },
    async finishSynthesis(input: { summaryFileId: string }) {
      calls.finish += 1;
      if (state.status !== "synthesizing" || state.summaryFileId) return false;
      state.summaryFileId = input.summaryFileId;
      state.status = "done";
      return true;
    },
  };
  const artifacts: SwarmArtifactPort = {
    async stage(input) {
      calls.stage += 1;
      return { uri: `biomni-artifact://sha256/${"a".repeat(64)}`, sha256: "a".repeat(64), sizeBytes: input.bytes.byteLength };
    },
    async record() {
      calls.record += 1;
      return { id: "artifact_1" };
    },
  };
  return { deps: { store, artifacts, now: () => new Date("2026-01-01T00:00:00Z") }, calls, state };
}

test("a synthesizing run is rendered once, then replayed from its pointer", async () => {
  const { deps, calls, state } = fakeDeps(ledgerFixture());

  const first = await synthesizeSwarm(deps, { swarmId: "swarm_1", userId: "user_1" });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.reused, false);
  assert.equal(first.status, "done");
  assert.equal(first.summaryFileId, "artifact_1");
  assert.ok(first.report?.coverage.includes("覆盖 2/2"));
  assert.equal(state.status, "done");

  const second = await synthesizeSwarm(deps, { swarmId: "swarm_1", userId: "user_1" });
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.equal(second.reused, true);
  assert.equal(second.summaryFileId, "artifact_1");
  assert.equal(second.report, undefined, "a replay must not re-render the report");
  assert.equal(calls.stage, 1, "a replay must not stage a second artifact");
  assert.equal(calls.record, 1);
  assert.equal(calls.finish, 1);
});

test("a run that has not finished its rounds is refused, and nothing is staged", async () => {
  for (const status of ["running", "planning", "awaiting_approval", "paused"]) {
    const { deps, calls } = fakeDeps(ledgerFixture({ status }));
    const result = await synthesizeSwarm(deps, { swarmId: "swarm_1", userId: "user_1" });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.status, 409);
    assert.equal(result.code, "not_synthesizing");
    assert.equal(result.detail, status);
    assert.equal(calls.stage, 0, `${status} must not produce an artifact`);
    assert.equal(calls.finish, 0);
  }
});

test("a done run without a report pointer is a conflict, not something to overwrite", async () => {
  const { deps, calls } = fakeDeps(ledgerFixture({ status: "done", summaryFileId: null }));
  const result = await synthesizeSwarm(deps, { swarmId: "swarm_1", userId: "user_1" });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.status, 409);
  assert.equal(result.code, "already_synthesized");
  assert.equal(calls.stage, 0);
});

test("a lost compare-and-set reports the state that actually won", async () => {
  const lost = fakeDeps(ledgerFixture());
  lost.deps.store.finishSynthesis = async () => false;
  const conflict = await synthesizeSwarm(lost.deps, { swarmId: "swarm_1", userId: "user_1" });
  assert.equal(conflict.ok, false);
  if (conflict.ok) return;
  assert.equal(conflict.code, "not_synthesizing");

  const raced = fakeDeps(ledgerFixture());
  raced.deps.store.finishSynthesis = async () => false;
  // The state the first read saw is already stale: another worker closed the run
  // between our write attempt and our re-read.
  raced.deps.store.loadLedger = (() => {
    let reads = 0;
    return async () => {
      reads += 1;
      return reads === 1 ? { ...raced.state } : { ...raced.state, status: "done", summaryFileId: "artifact_other" };
    };
  })();
  const already = await synthesizeSwarm(raced.deps, { swarmId: "swarm_1", userId: "user_1" });
  assert.equal(already.ok, false);
  if (already.ok) return;
  assert.equal(already.code, "already_synthesized");
  assert.equal(already.detail, "artifact_other");
});

test("an artifact storage failure is a 503, not a half-written pointer", async () => {
  const { deps, calls, state } = fakeDeps(ledgerFixture());
  deps.artifacts.stage = async () => {
    const error = new Error("disk full") as Error & { code: string };
    error.code = "storage_unavailable";
    throw error;
  };
  const result = await synthesizeSwarm(deps, { swarmId: "swarm_1", userId: "user_1" });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.status, 503);
  assert.equal(result.code, "artifact_storage_unavailable");
  assert.equal(calls.finish, 0);
  assert.equal(state.summaryFileId, null, "a failed stage must not leave a pointer");
  assert.equal(state.status, "synthesizing");
});

test("the ledger mapping quotes the ledger rather than re-selecting", () => {
  const built = buildSynthesisInput(ledgerFixture());
  assert.equal(built.rounds[0].metric.selection.value, 0.72);
  assert.equal(built.rounds[0].bestMemberId, "m1");
  assert.equal(built.instantiated, 2);
  assert.equal(built.approved.budgetFen, 100);
  assert.equal(built.plan?.tasks.length, 1);
});

test("an unknown swarm is a 404", async () => {
  const { deps } = fakeDeps(ledgerFixture());
  const result = await synthesizeSwarm(deps, { swarmId: "swarm_1", userId: "someone-else" });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.status, 404);
  assert.equal(result.code, "not_found");
});

/* ------------------------------------------------------------------ */
/* route + real SQLite + real artifact bytes                           */
/* ------------------------------------------------------------------ */

let prisma: typeof import("../src/lib/db").prisma;
let synthesizeRoute: typeof import("../src/app/api/agent-runs/[id]/swarm/[swarmId]/synthesize/route").POST;
let pumpRoute: typeof import("../src/app/api/agent-runs/[id]/swarm/[swarmId]/pump/route").POST;
let resolveRunArtifactBytes: typeof import("../src/lib/agent/runtime/artifact-storage").resolveRunArtifactBytes;

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(join(root, "test.db")).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: process.env,
    stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  ({ POST: synthesizeRoute } = await import("../src/app/api/agent-runs/[id]/swarm/[swarmId]/synthesize/route"));
  ({ POST: pumpRoute } = await import("../src/app/api/agent-runs/[id]/swarm/[swarmId]/pump/route"));
  ({ resolveRunArtifactBytes } = await import("../src/lib/agent/runtime/artifact-storage"));
});

after(async () => {
  await prisma?.$disconnect();
  await removeTempDir(root);
});

/** One owned run with a swarm parked in `synthesizing` (or another status). */
async function swarmFixture(status = "synthesizing") {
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
  const swarm = await prisma.swarmRun.create({
    data: {
      userId,
      projectId: project.id,
      parentRunId: run.id,
      status,
      goal: "Rank the candidate targets",
      planJson: JSON.stringify(plan),
      maxAgents: 2,
      concurrency: 2,
      maxRounds: 3,
      round: 1,
      repeatIf: "macro_rmse > 0.7",
      budgetJson: JSON.stringify({ maxCostFen: 100 }),
      consumedJson: JSON.stringify({ actualFen: 40 }),
      approvedAt: new Date(),
      startedAt: new Date(),
    },
  });
  const worse = await prisma.swarmMember.create({
    data: {
      swarmRunId: swarm.id,
      userId,
      nodeName: "fit",
      ordinal: 0,
      suffix: "0",
      role: "researcher",
      round: 1,
      status: "done",
      resultText: "worse",
      traceJson: scoreTrace("macro_rmse", 0.8),
      consumedFen: 20,
    },
  });
  const better = await prisma.swarmMember.create({
    data: {
      swarmRunId: swarm.id,
      userId,
      nodeName: "fit",
      ordinal: 1,
      suffix: "1",
      role: "researcher",
      round: 1,
      status: "done",
      resultText: "the better model",
      traceJson: scoreTrace("macro_rmse", 0.72),
      consumedFen: 20,
    },
  });
  await prisma.swarmRound.create({
    data: {
      swarmRunId: swarm.id,
      index: 1,
      status: "closed",
      bestMemberId: better.id,
      note: "本轮 2 个成员，失败 0 个；所有节点完成；已到批准轮数上限",
      metricJson: JSON.stringify({
        ...round({ bestMemberId: better.id }).metric,
        selection: {
          reason: "ok",
          metricName: "macro_rmse",
          higherIsBetter: false,
          value: 0.72,
          candidates: 2,
          unscored: 0,
        },
        repeat: { repeat: false, reason: "rounds_exhausted" },
      }),
      startedAt: new Date(),
      endedAt: new Date(),
    },
  });
  const { createUserSession } = await import("../src/lib/auth");
  return { userId, projectId: project.id, run, swarm, worse, better, token: await createUserSession(userId) };
}

function post(token: string, runId: string, swarmId: string): Request {
  return new Request(`http://localhost/api/agent-runs/${runId}/swarm/${swarmId}/synthesize`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
  });
}

test("route: the report is staged once, published as one artifact, and the run becomes done", async () => {
  const fx = await swarmFixture();

  const first = await synthesizeRoute(post(fx.token, fx.run.id, fx.swarm.id), {
    params: Promise.resolve({ id: fx.run.id, swarmId: fx.swarm.id }),
  });
  assert.equal(first.status, 200);
  const body = await first.json();
  assert.equal(body.ok, true);
  assert.equal(body.reused, false);
  assert.equal(body.status, "done");
  assert.equal(typeof body.summaryFileId, "string");

  const run = await prisma.swarmRun.findFirstOrThrow({ where: { id: fx.swarm.id } });
  assert.equal(run.status, "done");
  assert.equal(run.summaryFileId, body.summaryFileId);
  assert.ok(run.endedAt, "closing the run records when it ended");

  const artifacts = await prisma.agentArtifact.findMany({ where: { runId: fx.run.id } });
  assert.equal(artifacts.length, 1, "exactly one report artifact");
  const artifact = artifacts[0];
  assert.equal(artifact.id, body.summaryFileId);
  assert.equal(artifact.ownerUserId, fx.userId);
  assert.equal(artifact.projectId, fx.projectId);
  assert.equal(artifact.mediaType, "text/markdown");
  assert.equal(artifact.name, `swarm-report-${fx.swarm.id}.md`);
  const metadata = JSON.parse(artifact.metadataJson) as Record<string, unknown>;
  assert.equal(metadata.kind, "swarm-report");
  assert.equal(metadata.stopReason, "rounds_exhausted");
  assert.equal(metadata.best instanceof Object, true);

  const bytes = await resolveRunArtifactBytes({
    runId: fx.run.id,
    uri: artifact.uri,
    sha256: artifact.sha256,
    sizeBytes: artifact.sizeBytes,
  });
  const markdown = bytes.toString("utf8");
  assert.match(markdown, /^# Rank the candidate targets/);
  assert.ok(markdown.includes("覆盖 2/2｜1 轮｜花费 40/100 分"));
  assert.ok(markdown.includes("第 1 轮胜者：fit#1，macro_rmse=0.72，越小越好"));
  assert.ok(markdown.includes("the better model"));

  const second = await synthesizeRoute(post(fx.token, fx.run.id, fx.swarm.id), {
    params: Promise.resolve({ id: fx.run.id, swarmId: fx.swarm.id }),
  });
  assert.equal(second.status, 200);
  const replay = await second.json();
  assert.equal(replay.reused, true);
  assert.equal(replay.summaryFileId, body.summaryFileId);
  assert.equal(await prisma.agentArtifact.count({ where: { runId: fx.run.id } }), 1, "a replay creates no second artifact");
  assert.equal((await prisma.swarmRun.findFirstOrThrow({ where: { id: fx.swarm.id } })).summaryFileId, body.summaryFileId);
});

test("route: a running swarm answers 409 and writes nothing", async () => {
  const fx = await swarmFixture("running");
  const res = await synthesizeRoute(post(fx.token, fx.run.id, fx.swarm.id), {
    params: Promise.resolve({ id: fx.run.id, swarmId: fx.swarm.id }),
  });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.error, "not_synthesizing");
  assert.equal(body.detail, "running");
  assert.equal(await prisma.agentArtifact.count({ where: { runId: fx.run.id } }), 0);
  assert.equal((await prisma.swarmRun.findFirstOrThrow({ where: { id: fx.swarm.id } })).status, "running");
});

test("route: someone else's swarm looks missing", async () => {
  const mine = await swarmFixture();
  const other = await swarmFixture();
  const res = await synthesizeRoute(post(mine.token, other.run.id, other.swarm.id), {
    params: Promise.resolve({ id: other.run.id, swarmId: other.swarm.id }),
  });
  assert.equal(res.status, 404);
  assert.equal(await prisma.agentArtifact.count({ where: { runId: other.run.id } }), 0);
});

/* ------------------------------------------------------------------ */
/* pump -> synthesis: the chain closes inside one request              */
/* ------------------------------------------------------------------ */

/** A bare run the pump will dispatch itself: no members, no rounds yet. */
async function runningSwarmFixture(overrides: { plan?: unknown; maxAgents?: number; repeatIf?: string } = {}) {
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
  const swarm = await prisma.swarmRun.create({
    data: {
      userId,
      projectId: project.id,
      parentRunId: run.id,
      status: "running",
      goal: "Rank the candidate targets",
      planJson: JSON.stringify(overrides.plan ?? { tasks: [{ ...plan.tasks[0], count: 1 }] }),
      maxAgents: overrides.maxAgents ?? 1,
      concurrency: 1,
      maxRounds: 2,
      round: 1,
      repeatIf: overrides.repeatIf ?? "",
      budgetJson: JSON.stringify({ maxCostFen: 100 }),
      approvedAt: new Date(),
      startedAt: new Date(),
    },
  });
  const { createUserSession } = await import("../src/lib/auth");
  return { userId, projectId: project.id, run, swarm, token: await createUserSession(userId) };
}

const singleRoundRunner: SwarmMemberRunner = async () => ({
  ok: true,
  text: JSON.stringify({ finding: [], entities: [], text: "synthetic result" }),
});

/** The production adapter's shape, over whichever artifact port the test wants. */
function pumpSynthesis(artifacts?: SwarmArtifactPort): PumpSynthesis {
  const store = createPrismaSwarmStore(prisma);
  return {
    async run({ swarmId, userId }) {
      const outcome = await synthesizeSwarm({ store, artifacts: artifacts ?? createPrismaArtifactPort() }, { swarmId, userId });
      return outcome.ok
        ? { ok: true, artifactId: outcome.artifactId, reused: outcome.reused }
        : { ok: false, code: outcome.code };
    },
  };
}

test("pump: one call takes a running single-round swarm to done with exactly one report", async () => {
  const fx = await runningSwarmFixture();
  const outcome = await pumpSwarm(
    { store: createPrismaSwarmStore(prisma), runner: singleRoundRunner, caps: swarmCaps(), synthesis: pumpSynthesis() },
    { swarmId: fx.swarm.id, userId: fx.userId, maxSteps: 20 },
  );

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.status, "done", "the returned status is the post-synthesis one");
  const synthesized = outcome.steps.find((step) => step.kind === "synthesized");
  assert.ok(synthesized && synthesized.kind === "synthesized", "the report must be visible in the trace");

  const run = await prisma.swarmRun.findFirstOrThrow({ where: { id: fx.swarm.id } });
  assert.equal(run.status, "done");
  assert.ok(run.summaryFileId, "the pointer is written by the same request");
  assert.equal(synthesized.artifactId, run.summaryFileId);
  assert.ok(run.endedAt);

  assert.equal(await prisma.agentArtifact.count({ where: { runId: fx.run.id } }), 1);
  const rounds = await prisma.swarmRound.findMany({ where: { swarmRunId: fx.swarm.id } });
  assert.equal(rounds.length, 1);
  assert.equal(rounds[0].status, "closed");

  const artifact = await prisma.agentArtifact.findFirstOrThrow({ where: { runId: fx.run.id } });
  const markdown = (
    await resolveRunArtifactBytes({
      runId: fx.run.id,
      uri: artifact.uri,
      sha256: artifact.sha256,
      sizeBytes: artifact.sizeBytes,
    })
  ).toString("utf8");
  assert.ok(markdown.includes("覆盖 1/1"), "the report is real bytes, not a placeholder");
});

test("pump: pumping a finished run again stages no second artifact", async () => {
  const fx = await runningSwarmFixture();
  const deps = {
    store: createPrismaSwarmStore(prisma),
    runner: singleRoundRunner,
    caps: swarmCaps(),
    synthesis: pumpSynthesis(),
  };
  const first = await pumpSwarm(deps, { swarmId: fx.swarm.id, userId: fx.userId, maxSteps: 20 });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.status, "done");
  const pointer = (await prisma.swarmRun.findFirstOrThrow({ where: { id: fx.swarm.id } })).summaryFileId;
  assert.ok(pointer);

  const second = await pumpSwarm(deps, { swarmId: fx.swarm.id, userId: fx.userId, maxSteps: 20 });
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.equal(second.status, "done");
  assert.equal(second.steps.some((step) => step.kind === "synthesized"), false, "a done run is not re-synthesised");
  assert.equal(await prisma.agentArtifact.count({ where: { runId: fx.run.id } }), 1);
  assert.equal((await prisma.swarmRun.findFirstOrThrow({ where: { id: fx.swarm.id } })).summaryFileId, pointer);
});

test("pump: a report that cannot be stored leaves the run in synthesizing, not faked done", async () => {
  const fx = await runningSwarmFixture();
  const failing: SwarmArtifactPort = {
    async stage() {
      throw Object.assign(new Error("no disk"), { code: "storage_unavailable" });
    },
    async record() {
      throw new Error("stage failed, record must not run");
    },
  };
  const outcome = await pumpSwarm(
    { store: createPrismaSwarmStore(prisma), runner: singleRoundRunner, caps: swarmCaps(), synthesis: pumpSynthesis(failing) },
    { swarmId: fx.swarm.id, userId: fx.userId, maxSteps: 20 },
  );

  assert.equal(outcome.ok, true, "a failed report must not turn the pump into a 500");
  if (!outcome.ok) return;
  assert.equal(outcome.status, "synthesizing");
  const failed = outcome.steps.find((step) => step.kind === "synthesize_failed");
  assert.ok(failed && failed.kind === "synthesize_failed");
  assert.equal(failed.code, "artifact_storage_unavailable");

  const run = await prisma.swarmRun.findFirstOrThrow({ where: { id: fx.swarm.id } });
  assert.equal(run.status, "synthesizing");
  assert.equal(run.summaryFileId, null);
  assert.equal(await prisma.agentArtifact.count({ where: { runId: fx.run.id } }), 0);

  // The next pump retries and succeeds; idempotency makes that safe.
  const retry = await pumpSwarm(
    { store: createPrismaSwarmStore(prisma), runner: singleRoundRunner, caps: swarmCaps(), synthesis: pumpSynthesis() },
    { swarmId: fx.swarm.id, userId: fx.userId, maxSteps: 20 },
  );
  assert.equal(retry.ok, true);
  if (!retry.ok) return;
  assert.equal(retry.status, "done");
  assert.equal(await prisma.agentArtifact.count({ where: { runId: fx.run.id } }), 1);
});

test("pump: a throwing synthesis stage is recorded, not propagated", async () => {
  const fx = await runningSwarmFixture();
  const throwing: PumpSynthesis = {
    async run() {
      throw new Error("synthesis exploded");
    },
  };
  const outcome = await pumpSwarm(
    { store: createPrismaSwarmStore(prisma), runner: singleRoundRunner, caps: swarmCaps(), synthesis: throwing },
    { swarmId: fx.swarm.id, userId: fx.userId, maxSteps: 20 },
  );
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  const failed = outcome.steps.find((step) => step.kind === "synthesize_failed");
  assert.ok(failed && failed.kind === "synthesize_failed");
  assert.equal(failed.code, "synthesize_threw");
  assert.equal((await prisma.swarmRun.findFirstOrThrow({ where: { id: fx.swarm.id } })).status, "synthesizing");
});

test("pump: with no synthesis injected the run is parked in synthesizing", async () => {
  const fx = await runningSwarmFixture();
  const outcome = await pumpSwarm(
    { store: createPrismaSwarmStore(prisma), runner: singleRoundRunner, caps: swarmCaps() },
    { swarmId: fx.swarm.id, userId: fx.userId, maxSteps: 20 },
  );
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;
  assert.equal(outcome.status, "synthesizing");
  assert.equal(outcome.steps.some((step) => step.kind === "synthesized"), false);
  const run = await prisma.swarmRun.findFirstOrThrow({ where: { id: fx.swarm.id } });
  assert.equal(run.status, "synthesizing");
  assert.equal(run.summaryFileId, null);
  assert.equal(await prisma.agentArtifact.count({ where: { runId: fx.run.id } }), 0);
});

test("route: /pump finishes a synthesizing swarm without a model runner", async () => {
  const fx = await swarmFixture("synthesizing");
  const res = await pumpRoute(
    new Request(`http://localhost/api/agent-runs/${fx.run.id}/swarm/${fx.swarm.id}/pump`, {
      method: "POST",
      headers: { authorization: `Bearer ${fx.token}`, "content-type": "application/json" },
      body: "{}",
    }),
    { params: Promise.resolve({ id: fx.run.id, swarmId: fx.swarm.id }) },
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, "done");
  assert.ok(body.steps.some((step: { kind: string }) => step.kind === "synthesized"));

  const run = await prisma.swarmRun.findFirstOrThrow({ where: { id: fx.swarm.id } });
  assert.equal(run.status, "done");
  assert.ok(run.summaryFileId);
  assert.equal(await prisma.agentArtifact.count({ where: { runId: fx.run.id } }), 1);
});
