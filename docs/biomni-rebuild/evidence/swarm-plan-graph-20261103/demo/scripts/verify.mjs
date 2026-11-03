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
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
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
    api: resolve(repoRoot, "src/agent-api.ts"),
    md: resolve(repoRoot, "src/markdown-swarm-block.ts"),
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
const { createApiClient, readSwarmPlan, shouldRedirectOnUnauthorized, RETRY_DELAYS } = await load("api");
const md = await load("md");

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

console.log("\n[6] agent api");

/** Minimal stand-in for the browser fetch, with a scripted response queue. */
const makeClient = (script, overrides = {}) => {
  const calls = [];
  const slept = [];
  const runtime = {
    baseUrl: "https://api.example.test",
    fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      const next = script.shift() ?? { status: 200, body: {} };
      if (next instanceof Error) throw next;
      return new Response(JSON.stringify(next.body ?? {}), {
        status: next.status ?? 200,
        headers: { "content-type": "application/json" },
      });
    },
    sleep: async (ms) => {
      slept.push(ms);
    },
    ...overrides,
  };
  return { client: createApiClient(runtime), calls, slept };
};

{
  const { client, calls } = makeClient([{ status: 200, body: { nodes: [], swarm_plan: null } }]);
  const tree = await client.childTree("s 1");
  check("child-tree hits the right path and encodes the id", () =>
    assert.equal(calls[0].url, "https://api.example.test/v2/agent/s%201/child-tree"),
  );
  check("every request is cookie-authenticated and tagged X-Platform", () => {
    assert.equal(calls[0].init.credentials, "include");
    assert.equal(calls[0].init.headers["X-Platform"], "web");
  });
  check("child-tree response is passed through untouched", () => assert.deepEqual(tree.nodes, []));
}

{
  const { client, calls, slept } = makeClient([{ status: 500 }, { status: 200 }]);
  await client.fetch("https://api.example.test/x", { retryTransientFailures: true });
  check("a 5xx is retried once, then succeeds", () => {
    assert.equal(calls.length, 2);
    assert.deepEqual(slept, [250]);
  });
}

{
  const { client, calls, slept } = makeClient([{ status: 429 }, { status: 429 }, { status: 408 }, { status: 503 }]);
  const res = await client.fetch("https://api.example.test/x", { retryTransientFailures: true });
  check("the retry ladder is 250/1000/3000 and then gives up with the response", () => {
    assert.equal(calls.length, 4, "1 attempt + 3 retries");
    assert.deepEqual(slept, [...RETRY_DELAYS]);
    assert.equal(res.status, 503);
  });
}

{
  const { client, calls } = makeClient([{ status: 500 }, { status: 200 }]);
  await client.fetch("https://api.example.test/x");
  check("without the opt-in flag a 5xx is returned immediately", () => assert.equal(calls.length, 1));
}

{
  const { client, calls, slept } = makeClient([new Error("boom"), new Error("boom"), { status: 200 }]);
  await client.fetch("https://api.example.test/x", { retryTransientFailures: true });
  check("network failures ride the same ladder", () => {
    assert.equal(calls.length, 3);
    assert.deepEqual(slept, [250, 1000]);
  });
}

{
  const failures = [];
  const { client } = makeClient([new Error("boom"), new Error("boom"), new Error("boom"), new Error("boom")], {
    onNetworkFailure: (info) => failures.push(info),
  });
  let thrown = null;
  try {
    await client.fetch("https://api.example.test/v2/agent/s1/child-tree?x=1", { retryTransientFailures: true });
  } catch (error) {
    thrown = error;
  }
  check("an exhausted ladder throws and reports the endpoint path only", () => {
    assert.ok(thrown);
    assert.equal(failures.length, 1);
    assert.equal(failures[0].endpoint, "/v2/agent/s1/child-tree");
    assert.equal(failures[0].method, "GET");
  });
}

{
  let redirects = 0;
  const { client } = makeClient([{ status: 401 }, { status: 401 }], {
    onUnauthorized: () => {
      redirects += 1;
    },
  });
  await client.fetch("https://api.example.test/x");
  await client.fetch("https://api.example.test/x");
  check("a 401 redirects to WorkOS at most once per client", () => assert.equal(redirects, 1));
}

{
  let redirects = 0;
  const { client } = makeClient([{ status: 401 }, { status: 401 }], {
    currentPath: () => "/login",
    onUnauthorized: () => {
      redirects += 1;
    },
  });
  await client.fetch("https://api.example.test/x");
  await client.fetch("https://api.example.test/x", { skipSessionExpiryRedirect: true });
  check("auth pages and background pollers never redirect", () => assert.equal(redirects, 0));
}

check("public replay pages are exempt only outside enterprise", () => {
  assert.equal(shouldRedirectOnUnauthorized("/replay/abc", false), false);
  assert.equal(shouldRedirectOnUnauthorized("/replay/abc", true), true);
  assert.equal(shouldRedirectOnUnauthorized("/projects/p1", false), true);
});

{
  const { client, calls } = makeClient([{ status: 200, body: { session_id: "s9" } }]);
  await client.createSession("p1", { name: "QC run", autoMode: true });
  const body = JSON.parse(calls[0].init.body);
  check("session creation never carries a plan", () => {
    assert.equal(calls[0].init.method, "POST");
    assert.deepEqual(Object.keys(body).sort(), ["auto_mode", "project_id", "session_mode", "session_name"]);
    assert.equal(body.project_id, "p1");
    assert.equal(body.session_mode, "agent");
    assert.ok(!("swarm_plan" in body) && !("plan" in body));
  });
}

check("readSwarmPlan tolerates a missing, malformed, or invalid plan", () => {
  assert.equal(readSwarmPlan(null), null);
  assert.equal(readSwarmPlan({ nodes: [] }), null);
  assert.equal(readSwarmPlan({ nodes: [], swarm_plan: "not json" }), null);
  assert.equal(readSwarmPlan({ nodes: [], swarm_plan: JSON.stringify({ tasks: [] }) }), null);
});

check("readSwarmPlan parses a well-formed plan", () => {
  const plan = readSwarmPlan({ nodes: [], swarm_plan: JSON.stringify(TREE_PLAN) });
  assert.ok(plan);
  assert.equal(plan.tasks.length, TREE_PLAN.tasks.length);
});

console.log("\n[7] markdown swarm fence");

const fenceBody = JSON.stringify(TREE_PLAN);

check("the language tag is read with a regex, not by prefix", () => {
  assert.equal(md.fenceLanguage("language-swarm"), "swarm");
  assert.equal(md.fenceLanguage("language-ts extra"), "ts");
  assert.equal(md.fenceLanguage("language-"), "");
  assert.equal(md.fenceLanguage(null), "");
});

check("exactly one trailing newline is stripped before parsing", () => {
  assert.equal(md.fenceSource(`${fenceBody}\n`), fenceBody);
  assert.equal(md.fenceSource(`${fenceBody}\n\n`), `${fenceBody}\n`);
});

check("a bare single-line span stays inline", () => {
  assert.equal(md.isInlineCode(null, "npm run verify"), true);
  assert.equal(md.isInlineCode(null, "line one\nline two"), false);
  assert.equal(md.isInlineCode("language-swarm", "{}"), false);
});

check("only the swarm tag with a parseable body becomes a graph", () => {
  assert.equal(md.shouldRenderPlanGraph("language-swarm", fenceBody), true);
  assert.equal(md.shouldRenderPlanGraph("language-swarm", `${fenceBody}\n`), true, "trailing newline is fine");
  assert.equal(md.shouldRenderPlanGraph("language-json", fenceBody), false, "a plain json fence is not a plan");
  assert.equal(md.shouldRenderPlanGraph("language-swarm", "not json"), false);
  assert.equal(md.shouldRenderPlanGraph("language-swarm", JSON.stringify({ tasks: [] })), false);
});

check("an invalid swarm fence degrades to a code block instead of vanishing", () => {
  const broken = JSON.stringify({ tasks: [{ name: "x", nope: 1 }] });
  assert.equal(md.shouldRenderPlanGraph("language-swarm", broken), false);
  assert.equal(md.readFencePlan("language-swarm", broken), null);
});

check("the pre renderer passes a rendered graph through untouched", () => {
  const child = { props: { className: "language-swarm", children: `${fenceBody}\n` } };
  assert.equal(md.preShouldPassThrough(child), true);
});

check("the pre renderer compares the class name exactly", () => {
  const withExtra = { props: { className: "language-swarm extra", children: fenceBody } };
  assert.equal(md.preShouldPassThrough(withExtra), false, "the code renderer would still draw a graph, but pre re-wraps it");
  assert.equal(md.preShouldPassThrough({ props: { className: "language-json", children: fenceBody } }), false);
  assert.equal(md.preShouldPassThrough({ props: { className: "language-swarm", children: "not json" } }), false);
  assert.equal(md.preShouldPassThrough("plain string"), false);
  assert.equal(md.preShouldPassThrough(null), false);
});

console.log("\n[8] i18n coverage");

{
  const i18nDir = resolve(repoRoot, "i18n");
  const readJson = (name) => JSON.parse(readFileSync(resolve(i18nDir, name), "utf8"));
  const added = readJson("taskView.swarm.new-keys.json");
  const preexistingKeys = readJson("taskView.taskGraph.preexisting.json");
  const borrowed = readJson("taskView.borrowed-by-swarm.json");
  const catalogue = { ...borrowed, ...preexistingKeys, ...added };

  const srcDir = resolve(repoRoot, "src");
  const used = new Map();
  for (const file of readdirSync(srcDir).filter((f) => /\.tsx?$/.test(f))) {
    const text = readFileSync(resolve(srcDir, file), "utf8");
    for (const m of text.matchAll(/\bt\(\s*"([a-z][A-Za-z0-9_]*)"\s*[,)]/g)) {
      if (!used.has(m[1])) used.set(m[1], file);
    }
  }

  check("every literal i18n key the components call exists in the catalogue", () => {
    const missing = [...used.keys()].filter((k) => !(k in catalogue));
    assert.deepEqual(missing, [], `missing: ${missing.join(", ")}`);
  });

  check("the three key files do not overlap", () => {
    const sets = [Object.keys(added), Object.keys(preexistingKeys), Object.keys(borrowed)].map((k) => new Set(k));
    for (let i = 0; i < sets.length; i += 1) {
      for (let j = i + 1; j < sets.length; j += 1) {
        const overlap = [...sets[i]].filter((k) => sets[j].has(k));
        assert.deepEqual(overlap, []);
      }
    }
  });

  check("template-built families cover every value they can be called with", () => {
    for (const status of ["all", "running", "done", "failed", "planned"]) {
      assert.ok(`taskGraphFilter_${status}` in catalogue, `taskGraphFilter_${status}`);
    }
    for (const kind of ["root", "task", "step", "decision"]) {
      assert.ok(`swarmKind_${kind}` in catalogue, `swarmKind_${kind}`);
    }
  });

  check("swarmLegendStarts ships but nothing calls it", () => {
    assert.ok("swarmLegendStarts" in catalogue, "the key exists upstream");
    assert.equal(used.has("swarmLegendStarts"), false, "and no component asks for it");
  });

  console.log(`      ${used.size} literal keys in use, ${Object.keys(catalogue).length} in the catalogue`);
}

console.log(`\n${passed} checks passed\n`);
console.log("stages:", graph.stages.map((s) => `${s.data.label} ${Math.round(s.data.width)}x${Math.round(s.data.height)}`).join("  "));
console.log("child graph:", tree.nodes.length, "nodes /", tree.edges.length, "edges");
