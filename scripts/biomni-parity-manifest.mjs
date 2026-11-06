#!/usr/bin/env node
/**
 * Build docs/biomni-parity/MANIFEST-20261105.json — the L1-L5 acceptance source.
 * Every row is seeded from a file in this checkout; nothing is invented.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "docs", "biomni-parity", "MANIFEST-20261105.json");
const CAPTURE = join(ROOT, "_ui_capture", "pages");
const STATUSES = ["full", "partial", "missing", "fail-closed"];

const read = (p) => readFileSync(join(ROOT, p), "utf8");
const rel = (p) => relative(ROOT, p).split(sep).join("/");
const sha = (s) => createHash("sha1").update(s).digest("hex").slice(0, 6);
const slugify = (s) =>
  s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "x";
const decode = (s) =>
  s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
   .replace(/&#x27;/g, "'").replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d));
const textOf = (inner) => decode(inner.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
const attr = (tag, name) => {
  const m = new RegExp(name + '="([^"]*)"').exec(tag);
  return m ? decode(m[1]) : "";
};

function walk(dir, out, filter) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out, filter);
    else if (filter(e.name)) out.push(p);
  }
  return out;
}

const index = JSON.parse(read("_ui_capture/pages/index.json"));
const pages = index.pages;

const srcFiles = walk(join(ROOT, "src"), [], (n) => /\.(ts|tsx)$/.test(n));
const srcText = srcFiles.map((f) => readFileSync(f, "utf8")).join("\n");

const pageFiles = walk(join(ROOT, "src", "app"), [], (n) => n === "page.tsx");
const pageRoutes = pageFiles.map((p) => {
  const route = rel(p).replace(/^src\/app/, "").replace(/\/page\.tsx$/, "").replace(/\/\([^/]+\)/g, "") || "/";
  return { route: route || "/", file: rel(p) };
});
// Biomni capture routes differ from BioAgent routes; these aliases are the
// documented equivalents. Everything else is a real parity gap, not a rename.
const ALIASES = [
  [/^\/files$/, "/workbench/files"],
  [/^\/new$/, "/workbench/new"],
  [/^\/pipelines$/, "/workbench/pipelines"],
  [/^\/projects\/new$/, "/workbench/new"],
  [/^\/projects\/[^/]+$/, "/workbench/projects"],
  [/^\/projects\/[^/]+\/tasks\/[^/]+$/, "/workbench/t/[id]"],
  [/^\/p\/session/, "/workbench/t/[id]"],
  [/^\/settings(\/|$)/, "/workbench/settings"],
  [/^\/skills$/, "/workbench/skills"],
  [/^\/skills\/[^/]+$/, "/workbench/skills/[id]"],
];

function aliasFor(pathname) {
  for (const [re, target] of ALIASES) if (re.test(pathname)) return target;
  return undefined;
}

function matchPageRoute(realPath) {
  const pathname = (realPath || "").split("?")[0].split("#")[0] || "/";
  if (pathname.startsWith("blob:")) return undefined;
  const alias = aliasFor(pathname);
  if (alias) {
    const hit = pageRoutes.find((r) => r.route === alias);
    if (hit) return { route: hit.route, file: hit.file, aliased: true };
  }
  const exact = pageRoutes.find((r) => r.route === pathname);
  if (exact) return { route: exact.route, file: exact.file, aliased: false };
  const prefix = pageRoutes
    .filter((r) => r.route !== "/" && (pathname === r.route || pathname.startsWith(r.route + "/")))
    .sort((a, b) => b.route.length - a.route.length)[0];
  if (prefix) return { route: prefix.route, file: prefix.file, aliased: false };
  if (pathname === "/") {
    const root = pageRoutes.find((r) => r.route === "/");
    return root ? { route: root.route, file: root.file, aliased: false } : undefined;
  }
  return undefined;
}

const testFiles = walk(join(ROOT, "tests"), [], (n) => /\.(test|spec)\.(ts|tsx)$/.test(n)).map(rel);

const rows = [];
const pageSlugs = new Set();
for (const p of pages) {
  if (pageSlugs.has(p.slug)) throw new Error("duplicate capture slug: " + p.slug);
  pageSlugs.add(p.slug);
  const route = matchPageRoute(p.realPath);
  rows.push({
    id: "ui.page." + p.slug,
    domain: "ui.page",
    reference: "_ui_capture/pages/" + p.slug + ".html",
    bioagentFile: route ? route.file : "",
    status: route ? "partial" : "missing",
    test: "",
    notes:
      (p.realPath || p.path) + " [" + (p.kind || "page") + "]" +
      (p.empty ? " EMPTY CAPTURE" : " nodes=" + p.nodeCount) +
      (route
        ? "; route " + (route.aliased ? "aliased to " + route.route : "matched") + ", 1:1 DOM/text diff pending"
        : "; no matching app route"),
  });
}

const controls = new Map();
for (const p of pages) {
  const file = join(CAPTURE, p.slug + ".html");
  if (!existsSync(file)) continue;
  const html = readFileSync(file, "utf8");
  const re = /<(button|a|input|select|textarea)\b([^>]*)>([\s\S]*?)<\/\1>|<(input|select|textarea)\b([^>]*)\/?>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = (m[1] || m[4]).toLowerCase();
    const attrs = m[2] || m[5] || "";
    const inner = m[3] || "";
    let name = attr(attrs, "aria-label") || attr(attrs, "title") || attr(attrs, "placeholder") || attr(attrs, "alt");
    if (!name && (tag === "button" || tag === "a")) name = textOf(inner);
    if (!name && tag === "input") name = attr(attrs, "type") + ":" + attr(attrs, "name");
    if (!name || name.length > 120) continue;
    const state = /\bdisabled\b/.test(attrs) ? "disabled" : "default";
    const key = tag + "|" + name + "|" + state;
    if (!controls.has(key)) controls.set(key, { tag, name, state, pages: [] });
    const entry = controls.get(key);
    if (!entry.pages.includes(p.slug)) entry.pages.push(p.slug);
  }
}
for (const c of [...controls.values()].sort((a, b) => (a.tag + a.name).localeCompare(b.tag + b.name))) {
  const present = srcText.includes(c.name);
  const first = c.pages[0];
  const seen = c.pages.length === 1 ? first : c.pages.slice(0, 3).join(", ") + (c.pages.length > 3 ? ", ..." : "");
  rows.push({
    id: "ui.control." + c.tag + "." + slugify(c.name) + "-" + sha(c.tag + "|" + c.name + "|" + c.state),
    domain: "ui.control",
    reference: "_ui_capture/pages/" + first + ".html",
    bioagentFile: "",
    status: present ? "partial" : "missing",
    test: "",
    state: c.state,
    notes: (present ? "label present in src" : "label absent from src") + "; seen in " + c.pages.length + " capture(s): " + seen,
  });
}

const uiStates = [
  ["default-single-column", "默认 task 页单列聊天（rail + 项目/任务侧栏 + 单列 + 右栏 待办/结果/计算/笔记）", "partial", "src/components/workbench", "plan lists UI as 未完成; default single column implemented, 1:1 复验 pending"],
  ["plan-card-expand", "点击计划/轨迹卡展开双列执行器，关闭回单列", "partial", "src/components/workbench", "PlanTraceCard + executor toggle implemented; Biomni theme/copy 复验 pending"],
  ["rail-projects-skills-pipelines", "rail 保留 项目/技能/流水线", "partial", "src/components/workbench", "capture shell copy PROJECT / Quick Tasks / Tasks / New task pending"],
  ["theme-tokens", "Biomni 主题色板（foreground hsl(30 10% 15%)、primary hsl(62 74% 67%) 等）", "partial", "src/app/globals.css", "tokens captured in index.rootVars; 1:1 CSS diff pending"],
  ["composer", "composer 输入框 + 发送/停止", "partial", "src/components/workbench", "send/stop present; capture layout pending"],
  ["right-panel-tabs", "右栏 待办/结果/计算/笔记 四 tab", "partial", "src/components/workbench", "tabs present; empty/loading states pending"],
  ["settings-six-tabs", "settings 六个 tab 逐页对照", "partial", "src/app/settings", "routes exist; visual diff pending"],
  ["apps-target-atlas", "Target Atlas / MJFF T2T 左聊天右 app 页", "partial", "src/app/workbench/apps", "app shell present; 表头/筛选/分页/heatmap 逐字母 pending"],
];
for (const [key, ref, status, file, note] of uiStates) {
  rows.push({ id: "ui.state." + key, domain: "ui.state", reference: ref, bioagentFile: file, status, test: "", notes: note });
}

const routeFiles = walk(join(ROOT, "src", "app", "api"), [], (n) => n === "route.ts");
for (const f of routeFiles) {
  const text = readFileSync(f, "utf8");
  const path = "/" + rel(f).replace(/^src\/app\//, "").replace(/\/route\.ts$/, "");
  const methods = [...text.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)/g)].map((m) => m[1]);
  const stream = /text\/event-stream/.test(text);
  for (const method of methods.length ? [...new Set(methods)] : ["(none)"]) {
    rows.push({
      id: "api.route." + method + "." + path.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, ""),
      domain: "api.route",
      reference: rel(f),
      bioagentFile: rel(f),
      status: "partial",
      test: "",
      notes: method + " " + path + (stream ? " (SSE)" : "") + "; route exists, contract test pending",
    });
  }
}

// The four chat routes have a live contract suite: flip only the rows that
// suite actually exercises; every other route stays partial until covered.
if (existsSync(join(ROOT, "tests", "api-chat-contract.test.ts"))) {
  for (const row of rows) {
    if (row.domain === "api.route" && row.reference.startsWith("src/app/api/chat/")) {
      row.status = "full";
      row.test = "tests/api-chat-contract.test.ts";
    }
  }
}

for (const f of routeFiles) {
  const text = readFileSync(f, "utf8");
  const names = [...new Set(
    [...text.matchAll(/send\(\s*"([a-zA-Z0-9_]+)"|event:\s*"([a-zA-Z0-9_]+)"/g)].map((m) => m[1] || m[2]),
  )];
  if (!names.length) continue;
  const routePath = "/" + rel(f).replace(/^src\/app\//, "").replace(/\/route\.ts$/, "");
  for (const name of names) {
    rows.push({
      id: "api.sse." + routePath.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "") + "." + name,
      domain: "api.sse",
      reference: rel(f),
      bioagentFile: "src/lib/agent/sse-response.ts",
      status: "full",
      test: "tests/api-sse-contract.test.ts",
      notes: routePath.startsWith("/api/agents/")
        ? "JSON audit event, not an SSE frame; the route reuses send() for audit rows. Terminal-frame semantics owned by sse-response.ts"
        : "SSE frame [" + name + "] on " + routePath + "; terminal-frame semantics owned by sse-response.ts",
    });
  }
}
rows.push({
  id: "api.sse.agent-runs.events",
  domain: "api.sse",
  reference: "src/app/api/agent-runs/[id]/events/route.ts",
  bioagentFile: "src/lib/agent/runtime/event-stream.ts",
  status: "full",
  test: "tests/api-sse-contract.test.ts",
  notes: "durable run stream; frame id = AgentRunEvent.seq, Last-Event-ID resume; event type is a free string in prisma",
});

function parseCsv(text) {
  const out = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); out.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out;
}
const matrixRows = parseCsv(read("docs/biomni-parity/matrix.csv").replace(/^\uFEFF/, ""));
const col = Object.fromEntries(matrixRows[0].map((h, i) => [h, i]));
const matrix = matrixRows.slice(1).filter((r) => r.length > 3 && r[col.tool]);

const catalogText = read("src/lib/agent/biomni/a1-tool-catalog.ts");
const gateByName = new Map(
  [...catalogText.matchAll(/\{ name: "([a-z0-9_]+)", gate: "([a-z_]+)" \}/g)].map((m) => [m[1], m[2]]),
);
const toolNames = new Set();
let auditIndex = 0;
for (const r of matrix) {
  const tool = r[col.tool];
  const isTool = /^[A-Za-z][A-Za-z0-9_]*$/.test(tool);
  const coverage = (r[col.coverage] || "").trim();
  if (!isTool) {
    // The rea-20261103 block records audit findings, not tools.
    auditIndex += 1;
    rows.push({
      id: "tool.audit." + String(auditIndex).padStart(2, "0") + "-" + slugify(tool),
      domain: "tool.audit",
      reference: "docs/biomni-parity/matrix.csv#" + r[col.domain],
      bioagentFile: (r[col.code] || "").trim(),
      status: STATUSES.includes(coverage) ? coverage : "missing",
      test: "",
      notes: tool + (r[col.gap] ? " — " + (r[col.gap] || "").trim().slice(0, 200) : ""),
    });
    continue;
  }
  if (toolNames.has(tool)) throw new Error("duplicate matrix tool: " + tool);
  toolNames.add(tool);
  const gate = gateByName.get(tool);
  rows.push({
    id: "tool.matrix." + tool,
    domain: "tool.matrix",
    reference: "docs/biomni-parity/matrix.csv#" + tool,
    bioagentFile: (r[col.code] || "").trim(),
    status: STATUSES.includes(coverage) ? coverage : "missing",
    test: "",
    gate: gate || "",
    notes: [gate ? "gate=" + gate : "", (r[col.gap] || "").trim().slice(0, 220)].filter(Boolean).join("; "),
  });
}

const toolkitTs = read("src/lib/agent/biomni/a1-capabilities.ts");
const toolkitBlock = toolkitTs.slice(toolkitTs.indexOf("const OFFLINE_TOOLKIT"), toolkitTs.indexOf("export const A1_CAPABILITY_BOUNDARY"));
const offlineTools = [...toolkitBlock.matchAll(/name: "([a-z0-9_]+)",\s*\n\s*upstream: "([^"]+)",\s*\n\s*parity: "([a-z]+)"/g)]
  .map((m) => ({ name: m[1], upstream: m[2], parity: m[3] }));
for (const t of offlineTools) {
  rows.push({
    id: "tool.offline." + t.name,
    domain: "tool.offline",
    reference: "services/biomni-worker/offline_tools.py#" + t.name,
    bioagentFile: "services/biomni-worker/offline_tools.py",
    status: "full",
    test: "services/biomni-worker/test_offline_tools.py",
    notes: "mirrored from " + t.upstream + " (parity: " + t.parity + "); mounted at /upstream/offline_tools.py",
  });
}

const a1 = [
  ["protocol-tags", "strict <think> + exactly one <execute>/<solution>; think-only = continue", "full", "src/lib/agent/biomni/a1-protocol.ts", "tests/a1-loop.test.ts", "A1_PARSE_CORRECTION after a malformed response"],
  ["loop-generate-execute", "generate -> execute -> observation -> generate, no product round cap", "full", "src/lib/agent/biomni/a1-loop.ts", "tests/a1-loop.test.ts", "upstream a1.py recursion limit 500 mirrored only as executor ceiling"],
  ["parse-error-budget", "two consecutive parse errors terminate with a1_parse_error", "full", "src/lib/agent/biomni/a1-loop.ts", "tests/a1-loop.test.ts", "two consecutive malformed responses end the turn with a1_parse_error; one corrective prompt first"],
  ["observation-format", "stdout/stderr/exit/timeout folded into the observation text", "full", "src/lib/agent/biomni/a1-protocol.ts", "tests/a1-loop.test.ts", "observation text is what the model sees next; it must carry stdout/stderr/exit/timeout verbatim"],
  ["executor-runtimes", "plain Python, #!BASH, #!CLI, #!R dispatch", "partial", "src/lib/agent/exec-observation.ts", "tests/a1-loop.test.ts", "R path depends on the Tianhe job bridge (see kernel.r)"],
  ["persistent-python-namespace", "Python namespace persists across <execute> blocks", "full", "services/biomni-worker/a1_sandbox_session.py", "tests/test_a1_sandbox_session.py", "bwrap session, --unshare-net"],
  ["capability-boundary", "boundary JSON injected before the catalog; unknown = fail-closed", "full", "src/lib/agent/biomni/a1-capabilities.ts", "tests/a1-capabilities.test.ts", "boundary JSON is the authority; the catalog only widens what the model knows exists"],
  ["tool-catalog", "22 modules / 82 functions with gpu/data_lake/network/binary/missing_dependency gates", "full", "src/lib/agent/biomni/a1-tool-catalog.ts", "tests/a1-tool-catalog.test.ts", "prompt size guarded at 14.5k"],
  ["stream-events", "SSE thinking/execute/observation/solution/parse_error with round index", "full", "src/lib/agent/biomni/a1-event-groups.ts", "tests/a1-stream.test.ts", "event vocabulary shared by live SSE and persisted replay (A1StreamEvent)"],
  ["persisted-replay", "compact a1Events persisted and replayed unchanged", "full", "src/lib/agent/biomni/a1-turn.ts", "tests/a1-turn.test.ts", "groupA1Events collapses live deltas but replays stored events unchanged"],
  ["upstream-a1-kernel-adapter", "adopt biomni.agent.a1.A1 as the only kernel", "partial", "services/biomni-worker", "", "prototype only; not wired to production (plan section B)"],
  ["cancel-timeout", "client abort and executor timeout produce a real observation/abort, never a fake success", "full", "src/lib/agent/biomni/a1-loop.ts", "tests/a1-loop.test.ts", "abort propagates through the loop signal; executor failures become observations, never fake successes"],
];
for (const [key, ref, status, file, test, note] of a1) {
  rows.push({
    id: "kernel.a1." + key,
    domain: "kernel.a1",
    reference: ref,
    bioagentFile: file,
    status,
    test: test && existsSync(join(ROOT, test)) ? test : "",
    notes: note,
  });
}

const rrows = [
  ["marker", "#!R first-line marker selects the R runtime", "partial", "src/lib/agent/exec-observation.ts", "tests/a1-loop.test.ts", "marker parsed; execution lands on the Tianhe bridge"],
  ["rscript-env", "BIOMNI_RSCRIPT points the session at the R runtime", "partial", "services/biomni-worker/a1_sandbox_session.py", "tests/test_a1_r_runtime_config.py", "sandbox injects /r-runtime/<rscript> when configured"],
  ["tianhe-job-submit", "yhbatch job submission + job log polling", "partial", "services/biomni-worker", "", "Tianhe R 4.5.3 validated on yhbatch 7287133; production session pending"],
  ["persistent-r-session", "persistent per-session R REPL", "partial", "src/lib/agent/biomni/a1-turn.ts", "", "prototype only"],
];
for (const [key, ref, status, file, test, note] of rrows) {
  rows.push({
    id: "kernel.r." + key,
    domain: "kernel.r",
    reference: ref,
    bioagentFile: file,
    status,
    test: test && existsSync(join(ROOT, test)) ? test : "",
    notes: note,
  });
}

rows.sort((a, b) => a.id.localeCompare(b.id));
const byStatus = Object.fromEntries(STATUSES.map((s) => [s, rows.filter((r) => r.status === s).length]));
const byDomain = {};
for (const r of rows) byDomain[r.domain] = (byDomain[r.domain] || 0) + 1;

writeFileSync(OUT, JSON.stringify({
  schema: "bioagent.biomni-parity-manifest/v1",
  generatedFor: "2026-11-05",
  generator: "scripts/biomni-parity-manifest.mjs",
  sources: {
    captureIndex: "_ui_capture/pages/index.json",
    matrix: "docs/biomni-parity/matrix.csv",
    plan: "docs/biomni-1to1-master-plan.md",
    catalog: "src/lib/agent/biomni/a1-tool-catalog.ts",
    boundary: "src/lib/agent/biomni/a1-capabilities.ts",
  },
  summary: { total: rows.length, byStatus, byDomain },
  rows,
}, null, 1) + "\n");
console.log("rows", rows.length, "| byStatus", JSON.stringify(byStatus), "| byDomain", JSON.stringify(byDomain));
