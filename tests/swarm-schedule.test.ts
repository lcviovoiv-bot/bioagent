import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSwarmPlan, type SwarmPlan } from "../src/lib/agent/swarm/plan";
import {
  NODE_FAILURE_THRESHOLD,
  coverageNote,
  nextSchedulingStep,
  roundInstances,
  type SwarmMemberView,
  type SwarmRunView,
} from "../src/lib/agent/swarm/schedule";

function planOf(tasks: unknown[]): SwarmPlan {
  const plan = parseSwarmPlan(JSON.stringify({ tasks }));
  assert.ok(plan, "test plan must parse");
  return plan;
}

function run(overrides: Partial<SwarmRunView> = {}): SwarmRunView {
  return {
    status: "running",
    round: 1,
    maxRounds: 5,
    maxAgents: 60,
    budgetFen: 0,
    consumedFen: 0,
    ...overrides,
  };
}

function member(
  id: string,
  nodeName: string,
  status: SwarmMemberView["status"],
  overrides: Partial<SwarmMemberView> = {},
): SwarmMemberView {
  return { id, nodeName, ordinal: 0, round: 1, status, ...overrides };
}

test("an unapproved run never schedules anything", () => {
  const plan = planOf([{ name: "a" }]);
  assert.deepEqual(nextSchedulingStep({ run: run({ status: "awaiting_approval" }), plan, members: [], totalMembers: 0 }), {
    kind: "halt",
    reason: "not_approved",
  });
  assert.deepEqual(nextSchedulingStep({ run: run({ maxAgents: 0 }), plan, members: [], totalMembers: 0 }), {
    kind: "halt",
    reason: "not_approved",
  });
  assert.deepEqual(nextSchedulingStep({ run: run(), plan: null, members: [], totalMembers: 0 }), {
    kind: "halt",
    reason: "no_plan",
  });
  assert.deepEqual(nextSchedulingStep({ run: run({ status: "paused" }), plan, members: [], totalMembers: 0 }), {
    kind: "halt",
    reason: "not_running",
  });
});

test("the first tick dispatches every independent node at its own fan-out", () => {
  const plan = planOf([
    { name: "a", count: 3 },
    { name: "b", count: 2 },
  ]);
  const step = nextSchedulingStep({ run: run(), plan, members: [], totalMembers: 0 });
  assert.equal(step.kind, "dispatch");
  if (step.kind !== "dispatch") return;
  assert.equal(step.members.length, 5);
  assert.equal(step.clampedFrom, 5);
  assert.deepEqual(
    step.members.map((m) => `${m.nodeName}#${m.ordinal}`),
    ["a#0", "a#1", "a#2", "b#0", "b#1"],
  );
});

test("the approved agent count is a ceiling on the whole run, and truncation is reported", () => {
  const plan = planOf([{ name: "a", count: 5 }]);
  const step = nextSchedulingStep({ run: run({ maxAgents: 3 }), plan, members: [], totalMembers: 0 });
  assert.equal(step.kind, "dispatch");
  if (step.kind !== "dispatch") return;
  assert.equal(step.members.length, 3);
  assert.equal(step.clampedFrom, 5);

  const exhausted = nextSchedulingStep({ run: run({ maxAgents: 3 }), plan, members: [], totalMembers: 3 });
  assert.deepEqual(exhausted, { kind: "synthesize", reason: "budget" });
});

test("a node clipped by the approved ceiling closes instead of waiting for instances it will never get", () => {
  // Five wanted, three approved: once the three exist and are terminal the round is
  // over. Waiting for the other two would hang the run with all its work finished.
  const plan = planOf([{ name: "a", count: 5 }]);
  const step = nextSchedulingStep({
    run: run({ maxAgents: 3 }),
    plan,
    members: [
      member("m1", "a", "done"),
      member("m2", "a", "done", { ordinal: 1 }),
      member("m3", "a", "done", { ordinal: 2 }),
    ],
    totalMembers: 3,
  });
  assert.deepEqual(step, { kind: "close_round", index: 1, failedNodes: [] });

  // Below the ceiling the same three instances are an unfinished round, and the
  // missing ordinals are exactly what gets dispatched (recovery from a partial insert).
  const stillShort = nextSchedulingStep({
    run: run({ maxAgents: 5 }),
    plan,
    members: [
      member("m1", "a", "done"),
      member("m2", "a", "done", { ordinal: 1 }),
      member("m3", "a", "done", { ordinal: 2 }),
    ],
    totalMembers: 3,
  });
  assert.equal(stillShort.kind, "dispatch");
  if (stillShort.kind !== "dispatch") return;
  assert.deepEqual(stillShort.members.map((m) => m.ordinal), [3, 4]);
});

test("a child node waits for its parent's instances to finish", () => {
  const plan = planOf([{ name: "parent" }, { name: "child", count: 2, under: "parent" }]);
  const first = nextSchedulingStep({ run: run(), plan, members: [], totalMembers: 0 });
  assert.equal(first.kind, "dispatch");
  if (first.kind !== "dispatch") return;
  assert.deepEqual(first.members.map((m) => m.nodeName), ["parent"]);

  const second = nextSchedulingStep({
    run: run(),
    plan,
    members: [member("m1", "parent", "done")],
    totalMembers: 1,
  });
  assert.equal(second.kind, "dispatch");
  if (second.kind !== "dispatch") return;
  assert.deepEqual(second.members.map((m) => `${m.nodeName}#${m.ordinal}`), ["child#0", "child#1"]);
});

test("builds_on blocks until the upstream node is done — the build-on-best-so-far rule", () => {
  const plan = planOf([{ name: "baseline" }, { name: "variant", count: 10, builds_on: ["baseline"] }]);
  const blocked = nextSchedulingStep({ run: run(), plan, members: [], totalMembers: 0 });
  assert.equal(blocked.kind, "dispatch");
  if (blocked.kind !== "dispatch") return;
  assert.deepEqual(blocked.members.map((m) => m.nodeName), ["baseline"]);

  const open = nextSchedulingStep({
    run: run(),
    plan,
    members: [member("m1", "baseline", "done")],
    totalMembers: 1,
  });
  assert.equal(open.kind, "dispatch");
  if (open.kind !== "dispatch") return;
  assert.equal(open.members.length, 10);
});

test("in-flight work is always preferred over new dispatch", () => {
  const plan = planOf([{ name: "a", count: 2 }]);
  const queued = nextSchedulingStep({
    run: run(),
    plan,
    members: [member("m1", "a", "queued"), member("m2", "a", "queued", { ordinal: 1 })],
    totalMembers: 2,
  });
  assert.deepEqual(queued, { kind: "run", memberId: "m1" });

  const busy = nextSchedulingStep({
    run: run(),
    plan,
    members: [member("m1", "a", "running"), member("m2", "a", "running", { ordinal: 1 })],
    totalMembers: 2,
  });
  assert.deepEqual(busy, { kind: "wait" });
});

test("a round closes only when every instance is terminal, and failed nodes are named", () => {
  const plan = planOf([
    { name: "healthy", count: 2 },
    { name: "broken", count: 2 },
  ]);
  const partial = nextSchedulingStep({
    run: run(),
    plan,
    members: [member("m1", "healthy", "done"), member("m2", "healthy", "done", { ordinal: 1 })],
    totalMembers: 2,
  });
  // `broken` has not been dispatched yet, so the round is not closable.
  assert.equal(partial.kind, "dispatch");

  const closed = nextSchedulingStep({
    run: run(),
    plan,
    members: [
      member("m1", "healthy", "done"),
      member("m2", "healthy", "done", { ordinal: 1 }),
      member("m3", "broken", "error"),
      member("m4", "broken", "error", { ordinal: 1 }),
    ],
    totalMembers: 4,
  });
  assert.deepEqual(closed, { kind: "close_round", index: 1, failedNodes: ["broken"] });
});

test("one failed instance does not fail its node (threshold is half)", () => {
  const plan = planOf([{ name: "n", count: 3 }]);
  const step = nextSchedulingStep({
    run: run(),
    plan,
    members: [
      member("m1", "n", "done"),
      member("m2", "n", "done", { ordinal: 1 }),
      member("m3", "n", "error", { ordinal: 2 }),
    ],
    totalMembers: 3,
  });
  assert.deepEqual(step, { kind: "close_round", index: 1, failedNodes: [] });
  assert.equal(NODE_FAILURE_THRESHOLD, 0.5);
});

test("budget exhaustion and round limit both end the run in synthesis", () => {
  const plan = planOf([{ name: "a" }]);
  assert.deepEqual(
    nextSchedulingStep({ run: run({ budgetFen: 100, consumedFen: 100 }), plan, members: [], totalMembers: 0 }),
    { kind: "synthesize", reason: "budget" },
  );
  assert.deepEqual(
    nextSchedulingStep({ run: run({ round: 6, maxRounds: 5 }), plan, members: [], totalMembers: 0 }),
    { kind: "synthesize", reason: "rounds" },
  );
  assert.deepEqual(
    nextSchedulingStep({ run: run({ status: "cancelled" }), plan, members: [], totalMembers: 0 }),
    { kind: "synthesize", reason: "cancelled" },
  );
});

test("step and decision nodes never become members", () => {
  const plan = planOf([
    { name: "task a", kind: "task", count: 2 },
    { name: "step b", kind: "step", count: 9, under: "task a" },
    { name: "decision c", kind: "decision", count: 3 },
  ]);
  const specs = roundInstances(plan);
  assert.deepEqual(specs.map((s) => s.nodeName), ["task a", "task a"]);
  assert.deepEqual(specs.map((s) => s.ordinal), [0, 1]);

  const step = nextSchedulingStep({ run: run(), plan, members: [], totalMembers: 0 });
  assert.equal(step.kind, "dispatch");
  if (step.kind !== "dispatch") return;
  assert.deepEqual(step.members.map((m) => m.nodeName), ["task a", "task a"]);
});

test("coverage is stated, not implied, when a plan is truncated", () => {
  assert.equal(coverageNote(60, 60), "覆盖 60/60");
  assert.equal(coverageNote(60, 23), "覆盖 23/60（计划被上限裁剪）");
  assert.equal(coverageNote(0, 7), "覆盖 7/—（未批准上限）");
});
