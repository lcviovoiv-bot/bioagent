/**
 * Headless verification of the reconstructed model + layout.
 *
 * No browser needed: zod and dagre are pure JS. This script bundles the
 * TypeScript sources with esbuild (already present as a Vite dependency),
 * then asserts the four edge rules from README §4 and the layout demotions
 * from §6 against a hand-written sample plan.
 *
 *   npm run verify
 */
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import esbuild from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const demoRoot = resolve(here, "..");
const repoRoot = resolve(demoRoot, "..");
const outDir = resolve(demoRoot, ".verify");

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

await esbuild.build({
  entryPoints: {
    model: resolve(repoRoot, "src/swarm-plan-model.ts"),
    layout: resolve(repoRoot, "src/task-graph-layout.ts"),
    tree: resolve(repoRoot, "src/child-task-graph.ts"),
    sample: resolve(demoRoot, "src/sample-plan.ts"),
    treeSample: resolve(demoRoot, "src/sample-tree.ts"),
  },
  outdir: outDir,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node18",
  logLevel: "warning",
  // the entry points live one level up in ../src, outside this package, so
  // bare specifiers (zod, dagre) must be resolved against demo/node_modules
  nodePaths: [resolve(demoRoot, "node_modules")],
  // `child-task-graph` -> `task-graph-node` -> next-intl; swap in the shim
  alias: { "next-intl": resolve(demoRoot, "src/i18n-shim.tsx") },
  // ../src is outside this package, so esbuild does not read its tsconfig —
  // tell it to use the automatic JSX runtime explicitly
  jsx: "automatic",
  jsxImportSource: "react",
});

const load = (name) => import(pathToFileURL(resolve(outDir, `${name}.js`)).href);
const {
  buildSwarmEdges,
  countPlanTasks,
  effectiveCounts,
  parseSwarmPlan,
  PLAN_ROOT_ID,
} = await load("model");
const { layoutTaskGraph } = await load("layout");
const { SAMPLE_PLAN } = await load("sample");
const { buildChildTaskGraph, commonLabelPrefix, stripLabelPrefix, pairFanOut, CHILD_ROOT_ID, PLANNED_ID_PREFIX } =
  await load("tree");
const { TREE_PLAN, TREE_SESSIONS, ROOT_ID } = await load("treeSample");

let passed = 0;
const check = (label, fn) => {
  fn();
  passed += 1;
  console.log(`  ok  ${label}`);
};

console.log("\n[1] parse");
const plan = parseSwarmPlan(JSON.stringify(SAMPLE_PLAN));
check("sample plan satisfies the strict schema", () => assert.ok(plan));
check("strict() rejects unknown top-level keys", () =>
  assert.equal(parseSwarmPlan(JSON.stringify({ ...SAMPLE_PLAN, nope: 1 })), null),
);
check("string shorthand is normalised to {name, label:null}", () => {
  const t = plan.tasks.find((x) => x.name === "Marker gene panel");
  assert.deepEqual(t.builds_on, [{ name: "Cluster and annotate", label: null }]);
});

console.log("\n[2] edges");
const edges = buildSwarmEdges(plan).map((e) => ({ ...e, id: `${e.kind}:${e.source}->${e.target}` }));
const byKind = edges.reduce((acc, e) => ({ ...acc, [e.kind]: (acc[e.kind] ?? 0) + 1 }), {});
const starts = edges.filter((e) => e.kind === "starts");

check("rule 1 — each task-kind node gets exactly one starts edge", () => assert.equal(starts.length, 3));
check("rule 1 — a top-level task attaches to the synthetic root", () =>
  assert.ok(starts.some((e) => e.source === PLAN_ROOT_ID && e.target === "Load and QC counts")),
);
check("rule 2 — a step with builds_on gets no redundant starts edge", () =>
  assert.ok(!starts.some((e) => e.target === "Normalize per sample")),
);
check("rule 3 — one uses edge per builds_on entry", () => assert.equal(byKind.uses, 7));
check("rule 4 — one branch edge per next entry", () => assert.equal(byKind.branch, 3));
check("rule 4 — branch label comes from `when`", () =>
  assert.equal(
    edges.find((e) => e.kind === "branch" && e.target === "Rerun normalization").label,
    "mito fraction > 0.2",
  ),
);

console.log("\n[3] counts");
const counts = effectiveCounts(plan);
check("nested count multiplies its parent (6 x 1)", () =>
  assert.equal(counts.get("Normalize per sample"), 6),
);
check("headline # tasks counts only kind=task", () => assert.equal(countPlanTasks(plan), 3));

console.log("\n[4] layout");
const graph = layoutTaskGraph(
  [
    {
      id: PLAN_ROOT_ID,
      data: { kind: "root", label: "This task", fullName: "This task", isRoot: true },
      height: 72,
    },
    ...plan.tasks.map((t) => ({
      id: t.name,
      data: {
        kind: t.kind,
        label: t.name,
        fullName: t.name,
        role: t.role ?? null,
        stage: t.stage ?? null,
        count: t.count,
      },
      height: 72,
    })),
  ],
  edges,
  "LR",
);

check("every node receives a finite position", () => {
  assert.equal(graph.nodes.length, plan.tasks.length + 1);
  assert.ok(graph.nodes.every((n) => Number.isFinite(n.position.x) && Number.isFinite(n.position.y)));
});

const hidden = graph.edges.filter((e) => e.hidden);
check("containment edge is hidden when the node has a real dependency", () => {
  assert.equal(hidden.length, 2);
  assert.deepEqual(
    hidden.map((e) => e.target).sort(),
    ["Cluster and annotate", "Compose report"],
  );
});

const backEdges = graph.edges.filter((e) => e.animated);
check("cycle-closing branch becomes an animated straight edge", () => {
  assert.equal(backEdges.length, 1);
  assert.equal(backEdges[0].type, "default");
  assert.equal(backEdges[0].target, "Normalize per sample");
});

check("a branch suppresses the uses edge for the same pair", () =>
  assert.ok(
    !graph.edges.some(
      (e) => e.source === "QC gate" && e.target === "Rerun normalization" && e.data?.kind === "uses",
    ),
  ),
);

check("stage lanes are emitted per contiguous rank run", () => assert.ok(graph.stages.length >= 2));

const dupLabels = new Map();
for (const e of graph.edges) {
  if (!e.label || e.hidden) continue;
  const key = `${e.source}->${e.target}:${e.label}`;
  dupLabels.set(key, (dupLabels.get(key) ?? 0) + 1);
}
check("edge labels are de-duplicated", () => assert.ok([...dupLabels.values()].every((n) => n === 1)));

console.log("\n[5] child task graph");

check("common prefix only fires when every sibling shares it", () => {
  assert.equal(commonLabelPrefix(["Cohort A: QC", "Cohort A: cluster"]), "Cohort A: ");
  assert.equal(commonLabelPrefix(["Cohort A: QC", "Cohort B: cluster"]), null);
  assert.equal(commonLabelPrefix(["solo"]), null);
  assert.equal(commonLabelPrefix(["Cohort A: ", "Cohort A: cluster"]), null);
});

check("prefix stripping keeps the distinguishing part", () => {
  assert.equal(stripLabelPrefix("Cohort A: cluster", "Cohort A: "), "cluster");
  assert.equal(stripLabelPrefix("Cohort A: cluster", null), "Cohort A: cluster");
});

check("1xN fans out to a full cross product", () => {
  const pairs = pairFanOut(["a"], ["x", "y"], new Map());
  assert.deepEqual(pairs, [["a", "x"], ["a", "y"]]);
});

const treePlan = parseSwarmPlan(JSON.stringify(TREE_PLAN));
assert.ok(treePlan, "tree fixture must parse");

const build = (overrides = {}) =>
  buildChildTaskGraph({
    sessions: TREE_SESSIONS,
    rootId: ROOT_ID,
    rootLabel: "This task",
    plan: treePlan,
    rootStatus: "running",
    ...overrides,
  });

const tree = build();
const nodeIds = new Set(tree.nodes.map((n) => n.id));
const byId = new Map(tree.nodes.map((n) => [n.id, n]));
const hasEdge = (id) => tree.edges.some((e) => e.id === id);

check("root + 8 sessions + 1 placeholder + 2 process nodes", () => {
  assert.equal(tree.nodes.length, 12);
  assert.equal(byId.get(CHILD_ROOT_ID).data.label, "This task");
  assert.equal(byId.get(CHILD_ROOT_ID).data.childCount, 7, "root counts direct children only");
});

check("a completed session with a running child is promoted to running", () => {
  assert.equal(byId.get("s1").data.status, "running");
  assert.equal(byId.get("s2").data.status, "running");
  assert.equal(byId.get("s5").data.status, "completed");
});

check("nested child hangs off its real parent", () => assert.ok(hasEdge("s1->s8")));

check("a plan task with no sessions emits one placeholder", () => {
  const placeholder = byId.get(`${PLANNED_ID_PREFIX}Write summary`);
  assert.ok(placeholder, "placeholder node exists");
  assert.equal(placeholder.data.planned, true);
  assert.equal(placeholder.data.count, 2, "count is what is still missing, not the plan total");
  assert.ok(hasEdge(`s5->${PLANNED_ID_PREFIX}Write summary`), "placeholder hangs off its `under` task");
});

check("step and decision never absorb sessions, so both stay synthetic", () => {
  assert.equal(byId.get(`${PLANNED_ID_PREFIX}Normalize per sample`).data.kind, "step");
  assert.equal(byId.get(`${PLANNED_ID_PREFIX}QC gate`).data.kind, "decision");
});

check("fan-out pairs by suffix instead of going all-to-all", () => {
  assert.ok(hasEdge("uses:s3->s5"), "sample_a pairs with sample_a");
  assert.ok(hasEdge("uses:s4->s6"), "sample_b pairs with sample_b");
  assert.ok(!hasEdge("uses:s3->s6"), "no cross pairing");
  assert.ok(!hasEdge("uses:s4->s5"), "no cross pairing");
});

check("an unmatched suffix falls back to round-robin", () => assert.ok(hasEdge("uses:s3->s7")));

check("session-level builds_on resolves against sibling task names", () => {
  assert.ok(hasEdge("uses:s1->s3"));
  assert.ok(hasEdge("uses:s2->s4"));
});

check("process status is inferred from upstream/downstream sessions", () => {
  const normalize = byId.get(`${PLANNED_ID_PREFIX}Normalize per sample`);
  assert.equal(normalize.data.status, "completed", "a downstream session already exists");
  assert.equal(normalize.data.planned, false);
  const gate = byId.get(`${PLANNED_ID_PREFIX}QC gate`);
  assert.equal(gate.data.status, null, "upstream is not finished yet");
  assert.equal(gate.data.planned, true);
});

check("no dangling edges", () =>
  assert.ok(tree.edges.every((e) => nodeIds.has(e.source) && nodeIds.has(e.target))),
);

check("collapsing the root leaves only the root node", () => {
  const collapsed = build({ collapse: { collapsedByDefault: false, toggled: new Set([CHILD_ROOT_ID]) } });
  assert.equal(collapsed.nodes.length, 1);
  assert.equal(collapsed.edges.length, 0);
  assert.equal(collapsed.nodes[0].data.childrenCollapsed, true);
});

check("collapsing a session hides its subtree", () => {
  const collapsed = build({ collapse: { collapsedByDefault: true, toggled: new Set() } });
  const ids = new Set(collapsed.nodes.map((n) => n.id));
  assert.ok(ids.has("s1"));
  assert.ok(!ids.has("s8"), "nested child is hidden");
  assert.ok(!collapsed.edges.some((e) => e.target === "s8"));
});

console.log(`\n${passed} checks passed\n`);
console.log("stages:", graph.stages.map((s) => `${s.data.label} ${Math.round(s.data.width)}x${Math.round(s.data.height)}`).join("  "));
console.log("child graph:", tree.nodes.length, "nodes /", tree.edges.length, "edges");
