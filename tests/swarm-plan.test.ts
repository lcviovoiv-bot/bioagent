import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_AGENTS_PER_SWARM,
  MAX_CONCURRENT_AGENTS,
  PLAN_ROOT_ID,
  SWARM_SOURCE,
  buildSwarmEdges,
  concurrencyWaves,
  countPlanTasks,
  effectiveCounts,
  findUnderCycles,
  parseSwarmPlan,
  sizeSwarm,
  stringifySwarmPlan,
  validatePlanForWrite,
} from "../src/lib/agent/swarm/plan";

/** Three levels with fan-out, the rare-disease atlas shape: 10 systems x 10 diseases x 9 aspects. */
function atlasPlan() {
  return {
    tasks: [
      { name: "organ systems", kind: "task", count: 10 },
      { name: "disease", kind: "task", under: "organ systems", count: 10 },
      { name: "aspect", kind: "step", under: "disease", count: 9 },
    ],
  };
}

test("the fence tag and the synthetic root match upstream", () => {
  assert.equal(SWARM_SOURCE, "swarm");
  assert.equal(PLAN_ROOT_ID, "__plan_root__");
});

test("defaults fill in: kind=task, count=1, empty dependency lists", () => {
  const plan = parseSwarmPlan(JSON.stringify({ tasks: [{ name: "Load and QC counts" }] }));
  assert.ok(plan);
  const task = plan.tasks[0];
  assert.equal(task.name, "Load and QC counts");
  assert.equal(task.kind, "task");
  assert.equal(task.count, 1);
  assert.deepEqual(task.builds_on, []);
  assert.deepEqual(task.next, []);
  assert.ok(task.role == null && task.note == null && task.under == null);
});

test("unknown keys fail the whole plan (strict schema, read side included)", () => {
  assert.equal(parseSwarmPlan(JSON.stringify({ tasks: [{ name: "a", extra: 1 }] })), null);
  assert.equal(parseSwarmPlan(JSON.stringify({ tasks: [] })), null);
  assert.equal(parseSwarmPlan("not json"), null);
  assert.equal(parseSwarmPlan(JSON.stringify({ tasks: [{ name: "a", count: 1001 }] })), null);
});

test("string shorthands normalize to objects", () => {
  const plan = parseSwarmPlan(
    JSON.stringify({
      tasks: [
        { name: "a" },
        { name: "b", builds_on: ["a"], next: ["c"] },
        { name: "c" },
      ],
    }),
  );
  assert.ok(plan);
  assert.deepEqual(plan.tasks[1].builds_on, [{ name: "a", label: null }]);
  assert.deepEqual(plan.tasks[1].next, [{ name: "c", when: null }]);
});

test("edge rule 1: a task always hangs off its parent (or the synthetic root)", () => {
  const plan = parseSwarmPlan(
    JSON.stringify({ tasks: [{ name: "parent" }, { name: "child", under: "parent" }] }),
  );
  assert.ok(plan);
  const edges = buildSwarmEdges(plan);
  assert.deepEqual(
    edges.filter((e) => e.kind === "starts").map((e) => [e.source, e.target]),
    [
      [PLAN_ROOT_ID, "parent"],
      ["parent", "child"],
    ],
  );
});

test("edge rule 2: a step gets a starts edge only when it has no upstream", () => {
  const plan = parseSwarmPlan(
    JSON.stringify({
      tasks: [
        { name: "upstream" },
        { name: "orphan step", kind: "step" },
        { name: "linked step", kind: "step", builds_on: ["upstream"] },
      ],
    }),
  );
  assert.ok(plan);
  const onStarts = buildSwarmEdges(plan)
    .filter((e) => e.kind === "starts")
    .map((e) => e.target);
  assert.deepEqual(onStarts, ["upstream", "orphan step"]);
});

test("edge rules 3 and 4: uses carries the label, branch carries `when`", () => {
  const plan = parseSwarmPlan(
    JSON.stringify({
      tasks: [
        { name: "a" },
        { name: "b" },
        { name: "join", kind: "step", builds_on: [{ name: "a", label: "counts" }, { name: "b" }] },
        { name: "pivot", kind: "decision", builds_on: ["join"], next: [{ name: "a", when: "metric > 0.7" }] },
      ],
    }),
  );
  assert.ok(plan);
  const edges = buildSwarmEdges(plan);
  assert.deepEqual(
    edges.filter((e) => e.kind === "uses").map((e) => [e.source, e.target, e.label]),
    [
      ["a", "join", "counts"],
      ["b", "join", null],
      ["join", "pivot", null],
    ],
  );
  assert.deepEqual(
    edges.filter((e) => e.kind === "branch").map((e) => [e.source, e.target, e.label]),
    [["pivot", "a", "metric > 0.7"]],
  );
});

test("read side drops self references and unknown names silently", () => {
  const plan = parseSwarmPlan(
    JSON.stringify({
      tasks: [
        { name: "a", builds_on: ["a", "ghost"], next: ["ghost2"] },
      ],
    }),
  );
  assert.ok(plan);
  const edges = buildSwarmEdges(plan);
  assert.deepEqual(edges.map((e) => e.kind), ["starts"]);
});

test("nested counts multiply: a count 9 step under a count 10 task under a count 10 task", () => {
  const plan = parseSwarmPlan(JSON.stringify(atlasPlan()));
  assert.ok(plan);
  const counts = effectiveCounts(plan);
  assert.equal(counts.get("aspect"), 900);
  assert.equal(counts.get("disease"), 100);
  assert.equal(counts.get("organ systems"), 10);
});

test("the headline number counts task-kind nodes only", () => {
  const plan = parseSwarmPlan(JSON.stringify(atlasPlan()));
  assert.ok(plan);
  // 10 systems (count 1 each) + 100 diseases — the 900 aspects are steps, not agents.
  assert.equal(countPlanTasks(plan), 110);
});

test("an under-cycle cannot hang the counter", () => {
  const plan = parseSwarmPlan(
    JSON.stringify({ tasks: [{ name: "a", under: "b" }, { name: "b", under: "a" }] }),
  );
  assert.ok(plan);
  const counts = effectiveCounts(plan);
  assert.equal(counts.size, 2);
  for (const value of counts.values()) assert.ok(Number.isFinite(value) && value >= 1);
});

test("capacity is the sum of effective task counts against the 1000-agent beta ceiling", () => {
  const ok = parseSwarmPlan(JSON.stringify({ tasks: [{ name: "fan", count: 1000 }] }));
  assert.ok(ok);
  assert.equal(sizeSwarm(ok).exceedsCap, false);

  const over = parseSwarmPlan(
    JSON.stringify({ tasks: [{ name: "root", count: 500 }, { name: "leaf", count: 3, under: "root" }] }),
  );
  assert.ok(over);
  const size = sizeSwarm(over);
  assert.equal(size.effectiveAgents, 500 + 1500);
  assert.equal(size.exceedsCap, true);
  assert.equal(MAX_AGENTS_PER_SWARM, 1000);
});

test("concurrency waves follow the 10-at-a-time limit, including a partial last wave", () => {
  assert.equal(MAX_CONCURRENT_AGENTS, 10);
  assert.deepEqual(concurrencyWaves(500), { waves: 50, lastWave: 10, cap: 10 });
  assert.deepEqual(concurrencyWaves(505), { waves: 51, lastWave: 5, cap: 10 });
  assert.deepEqual(concurrencyWaves(7), { waves: 1, lastWave: 7, cap: 10 });
  assert.deepEqual(concurrencyWaves(0), { waves: 0, lastWave: 0, cap: 10 });
});

test("write side rejects what the read side would silently swallow", () => {
  const duplicate = validatePlanForWrite({ tasks: [{ name: "a" }, { name: "a", kind: "step" }] });
  assert.equal(duplicate.ok, false);
  if (duplicate.ok) return;
  assert.deepEqual(duplicate.errors.map((e) => e.code), ["duplicate_name"]);

  const dangling = validatePlanForWrite({
    tasks: [{ name: "a", under: "ghost", builds_on: ["ghost2"], next: ["ghost3"] }],
  });
  assert.equal(dangling.ok, false);
  if (dangling.ok) return;
  assert.deepEqual(
    dangling.errors.map((e) => e.code).sort(),
    ["dangling_builds_on", "dangling_next", "dangling_under"],
  );

  const selfRef = validatePlanForWrite({ tasks: [{ name: "a", builds_on: ["a"] }] });
  assert.equal(selfRef.ok, false);
  if (selfRef.ok) return;
  assert.deepEqual(selfRef.errors.map((e) => e.code), ["self_reference"]);
});

test("write side reports each under-cycle once, and rejects over-capacity plans", () => {
  const cyclic = validatePlanForWrite({
    tasks: [{ name: "a", under: "b" }, { name: "b", under: "a" }, { name: "c" }],
  });
  assert.equal(cyclic.ok, false);
  if (cyclic.ok) return;
  assert.deepEqual(cyclic.errors.map((e) => e.code), ["under_cycle"]);

  const plan = parseSwarmPlan(
    JSON.stringify({ tasks: [{ name: "root", count: 800 }, { name: "leaf", count: 2, under: "root" }] }),
  );
  assert.ok(plan);
  assert.equal(findUnderCycles(plan).length, 0);
  const over = validatePlanForWrite(plan);
  assert.equal(over.ok, false);
  if (over.ok) return;
  assert.deepEqual(over.errors.map((e) => e.code), ["exceeds_capacity"]);
});

test("a clean plan round-trips through stringify and validates with its size", () => {
  const plan = parseSwarmPlan(JSON.stringify(atlasPlan()));
  assert.ok(plan);
  const validated = validatePlanForWrite(JSON.parse(stringifySwarmPlan(plan)));
  assert.equal(validated.ok, true);
  if (!validated.ok) return;
  assert.equal(validated.size.effectiveAgents, 110);
  assert.equal(validated.size.declaredNodes, 3);

  const empty = validatePlanForWrite({ tasks: [] });
  assert.equal(empty.ok, false);
  if (empty.ok) return;
  assert.equal(empty.errors[0].code, "schema_invalid");
});
