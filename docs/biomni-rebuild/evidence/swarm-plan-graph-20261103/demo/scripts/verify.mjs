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
    sample: resolve(demoRoot, "src/sample-plan.ts"),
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

console.log(`\n${passed} checks passed\n`);
console.log("stages:", graph.stages.map((s) => `${s.data.label} ${Math.round(s.data.width)}x${Math.round(s.data.height)}`).join("  "));
