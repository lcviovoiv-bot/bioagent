#!/usr/bin/env node
/**
 * Build docs/biomni-parity/MANIFEST-20261110.json — the 2026-11-10 recomputation
 * of the L1-L5 acceptance source (#496 §4.2, A4 corrections in
 * docs/biomni-1to1-next-phase-20261109.md §3), plus:
 *   docs/biomni-parity/MANIFEST-20261110-COMPARISON.md  (11-09 -> 11-10 delta)
 *   docs/biomni-parity/FLAGS-35-MAP.md                  (35 build flags, #496 §WP1)
 *
 * A4 changes (the earlier script hard-coded `missing` for these three domains):
 *   - api.public is scanned from src/app/api/v1/**\/route.ts (both
 *     `export async function GET` and `export { handler as GET }` styles) and
 *     compared with openapi.json after `[x]` -> `{}` placeholder normalisation;
 *   - flags.* uses the flag -> implementation-file table from
 *     docs/biomni-1to1-next-phase-20261109.md §4 B6 and needs a test;
 *   - billing.trigger detects src/lib/agent/runtime/biomni-cost-guard.ts plus
 *     its test instead of always saying `missing`.
 *
 * Judgement rules (口径)
 * ----------------------
 * Every row is still seeded from a file in this checkout; nothing is invented.
 * Status vocabulary v2: full | partial | missing | fail-closed | n/a.
 *   full          code + contract test (and a capture for UI rows) are present.
 *   partial       code exists but the 1:1 DOM/text/pixel comparison is not done.
 *   missing       no matching route/handler/implementation in src.
 *   fail-closed   upstream tool rejects instead of returning fabricated output.
 *   n/a           deliberately out of parity scope (D3/D4 decision), not a gap.
 * New 2026-11-09 domains (trace, followups, science-review, apps.query,
 * api.public, flags.*, billing.trigger) never use `full` (except api.public,
 * which is `full` only per operation when the contract-test gate in section 2.5
 * passes): they only record "implemented in code / captured evidence" and carry
 * a confidence:
 *   captured            a capture artifact (screenshot / DOM capture / recorded
 *                       snapshot / captured docs page) backs the row;
 *   inferred            code and tests exist but no dedicated capture;
 *   source-insufficient only a flag name or a spec exists; behaviour unverified.
 *
 * MANIFEST-20261105.json (1616 rows) and MANIFEST-20261109.json (1710 rows) are
 * read-only history: 1616 is a strict subset of the 1758-row output, and this
 * script never writes either file. Output is deterministic: rows are sorted by id
 * with code-unit comparison, no timestamps are embedded, and a single
 * `npm run parity:manifest` regenerates all three files byte-identically.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PARITY_DIR = join(ROOT, "docs", "biomni-parity");
// 口径日期只在这一处定义。默认 2026-11-10 与已提交产物逐字节一致；
// 下一轮重生成用 PARITY_AS_OF=YYYY-MM-DD 覆盖，文件名由它派生（不再手抄日期）。
const TODAY = process.env.PARITY_AS_OF || "2026-11-10";
const stamp = (d) => d.replace(/-/g, "");
const OUT = join(PARITY_DIR, "MANIFEST-" + stamp(TODAY) + ".json");
const OUT_COMPARE = join(PARITY_DIR, "MANIFEST-" + stamp(TODAY) + "-COMPARISON.md");
const OUT_FLAGS = join(PARITY_DIR, "FLAGS-35-MAP.md");
// 基线不再写死 2026-11-09：取 < TODAY 的最新一份 MANIFEST-YYYYMMDD.json（只读、不重写）。
const BASELINE = (() => {
  const prior = readdirSync(PARITY_DIR)
    .map((name) => [name, /^MANIFEST-(\d{8})\.json$/.exec(name)])
    .filter(([, m]) => m && m[1] < stamp(TODAY))
    .map(([name]) => join(PARITY_DIR, name))
    .sort();
  if (prior.length === 0) throw new Error("no MANIFEST-*.json older than " + TODAY + " to diff against");
  const picked = prior[prior.length - 1];
  if (picked === OUT) throw new Error("baseline resolves to the output file: " + relative(ROOT, picked));
  return picked;
})();
const CAPTURE = join(ROOT, "_ui_capture", "pages");
// 六态是正确口径（CANONICAL §二）：unverified = 未测量，不得降级为 missing。
const STATUSES = ["full", "partial", "unverified", "missing", "fail-closed", "n/a"];
const BASE_STATUSES = ["full", "partial", "missing", "fail-closed"];
// New 2026-11-09 domains: they record "implemented in code / captured evidence"
// only. Even when code + tests exist they stay `partial` (A4 keeps the rule).
// api.public is the one exception: it can be `full`, but only through the
// per-operation contract gate in section 2.5 (`apiPublicContractGate`).
const NEW_DOMAINS = ["trace", "followups", "science-review", "apps.query", "api.public", "billing.trigger"];
const isNewDomain = (domain) => NEW_DOMAINS.includes(domain) || domain.startsWith("flags.");
const FULL_ALLOWED_NEW_DOMAINS = ["api.public"];

const read = (p) => readFileSync(join(ROOT, p), "utf8");
const readJson = (p) => JSON.parse(read(p).replace(/^\uFEFF/, ""));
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
const codeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const requireFile = (p, id) => {
  if (!existsSync(join(ROOT, p))) throw new Error(id + " references a file this checkout does not ship: " + p);
};
const percent = (n, total) => (total === 0 ? "0.0" : ((100 * n) / total).toFixed(1));

function walk(dir, out, filter) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out, filter);
    else if (filter(e.name)) out.push(p);
  }
  return out;
}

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

/* ------------------------------------------------------------------ *
 * 1. 2026-11-05 row builders (unchanged criteria)
 * ------------------------------------------------------------------ */

const index = readJson("_ui_capture/pages/index.json");
const pages = index.pages;

const srcFiles = walk(join(ROOT, "src"), [], (n) => /\.(ts|tsx)$/.test(n));
const srcTexts = srcFiles.map((f) => ({ file: rel(f), text: readFileSync(f, "utf8") }));
const srcText = srcTexts.map((f) => f.text).join("\n");
/* ------------------------------------------------------------------ *
 * ui.control evidence: runtime DOM only
 * ------------------------------------------------------------------ *
 * A label literal in src — an i18n entry, a labels module, a template
 * string, an archived bundle's snapshot — is a statement about strings, not
 * about the product. It used to promote a control to `partial`, which scored
 * 892 of 998 controls as present while only a fraction had ever been seen
 * rendering. Evidence now comes from scripts/parity-runtime-controls.mjs,
 * which opens the shipped app in Chromium and records what actually renders
 * (same-origin iframes included). A control with no capture for any of its
 * reference pages stays `unverified`: neither present nor absent, unmeasured.
 */
const RUNTIME_DIR = join(ROOT, "docs", "biomni-parity", "evidence", "runtime-controls");
// The reference capture is half-localized: parts of settings/skills/pipelines
// are Chinese, parts stayed English, and a few wordings differ. Every entry here
// was checked by hand against the runtime capture; the manifest still refuses an
// entry whose "ours" name is not actually in the evidence.
const COPY_MAP_FILE = "docs/biomni-parity/copy-map.json";
const COPY_MAP = existsSync(join(ROOT, COPY_MAP_FILE)) ? readJson(COPY_MAP_FILE) : { entries: [] };
const runtimeControls = new Map();
const runtimeFiles = [];
// A page that was captured but produced no usable DOM still says something:
// "we were redirected to /login" is a different fact from "nobody ran the plan".
// Keeping it lets every unmeasured row name the reason it is unmeasured.
const blockedSlugs = new Map();
if (existsSync(RUNTIME_DIR)) {
  for (const name of readdirSync(RUNTIME_DIR).filter((n) => n.endsWith(".json")).sort()) {
    const file = join(RUNTIME_DIR, name);
    const doc = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    runtimeFiles.push(rel(file));
    for (const [key, page] of Object.entries(doc.pages || {})) {
      // A page that errored or redirected recorded no controls: registering an
      // empty set would turn "we never saw this route" into "the control is
      // missing", which is the same false certainty in the other direction.
      // Records carry their own slug because one page can be captured in several
      // states (desktop/mobile, consented/not); the object key only has to be
      // unique. Fall back to the key for evidence written before states existed.
      const slug = page.slug || key.split("@")[0];
      if (page.error) {
        blockedSlugs.set(slug, page.authRequired ? "session required" : "capture failed");
        continue;
      }
      // slug -> (tag|name -> states). Keeping the states apart from the name is
      // what lets a control that exists in another state be told apart from a
      // control that does not exist at all.
      const byName = runtimeControls.get(slug) || new Map();
      for (const c of page.controls || []) {
        const base = c.tag + "|" + c.name;
        const states = byName.get(base) || new Set();
        states.add(c.state);
        byName.set(base, states);
      }
      runtimeControls.set(slug, byName);
    }
  }
}
const RUNTIME_EVIDENCE = runtimeFiles[0] || "";

/**
 * The capture plan is also evidence about *coverage*: it states which reference
 * surfaces this product can be measured on, which need a session, and which
 * cannot be reached by a URL at all. Reading it here means the 900-odd rows
 * nobody has captured stop sharing one shrug ("no runtime capture") and start
 * naming the actual blocker.
 */
const AUTHD_PLAN = join(ROOT, "scripts", "parity-runtime", "plan.authed.json");
const plannedSlugs = new Set();
const excludedSlugs = new Map();
if (existsSync(AUTHD_PLAN)) {
  const plan = JSON.parse(readFileSync(AUTHD_PLAN, "utf8").replace(/^\uFEFF/, ""));
  for (const page of plan.pages || []) plannedSlugs.add(page.slug);
  for (const entry of plan.excluded || []) {
    for (const slug of entry.slugs || []) {
      excludedSlugs.set(slug, { id: entry.id || "excluded", label: entry.label || entry.id || "excluded" });
    }
  }
}

function runtimeEvidenceFor(control) {
  const captured = control.pages.filter((slug) => runtimeControls.has(slug));
  if (!captured.length) {
    const blocked = control.pages.map((slug) => [slug, blockedSlugs.get(slug)]).find(([, why]) => why);
    if (blocked) return { kind: "blocked", slug: blocked[0], reason: blocked[1] };
    const planned = control.pages.find((slug) => plannedSlugs.has(slug));
    if (planned) return { kind: "planned", slug: planned };
    const excluded = control.pages.map((slug) => [slug, excludedSlugs.get(slug)]).find(([, why]) => why);
    if (excluded) return { kind: "excluded", slug: excluded[0], reason: excluded[1].id, label: excluded[1].label };
    return { kind: "none" };
  }
  const base = control.tag + "|" + control.name;
  const exact = captured.find((slug) => runtimeControls.get(slug).get(base)?.has(control.state));
  if (exact) return { kind: "hit", slug: exact, oursKey: base + "|" + control.state };
  // Same accessible name, different state. The reference account had Save,
  // Search, New task and Create disabled because nothing was dirty / no team /
  // quota; ours renders them live. That is a difference in account data, not a
  // control that is missing from the UI, so it is scored `partial` with the
  // direction recorded instead of `missing`.
  const stateHit = captured.find((slug) => runtimeControls.get(slug).has(base));
  if (stateHit) {
    const states = [...runtimeControls.get(stateHit).get(base)].sort();
    return {
      kind: "state",
      slug: stateHit,
      referenceState: control.state,
      ourStates: states,
      oursKey: base + "|" + states[0],
    };
  }
  // The reference renders its settings rail as <button> and its New-skill menu
  // as a <button>; we render the same affordances as <a> and <summary>. The tag
  // is the markup choice, not the control: matching it is what turns a nav item
  // we do have into a phantom gap. Only elements that are clickable affordances
  // are interchangeable here — a <button> never stands in for an <input>.
  const CLICKABLE = new Set(["button", "a", "summary"]);
  const splitKey = (key) => {
    const at = key.indexOf("|");
    return [key.slice(0, at), key.slice(at + 1)];
  };
  const norm = (s) => s.replace(/\d+/g, "#");
  const lookup = (allowNumbers) => {
    if (!CLICKABLE.has(control.tag)) return null;
    for (const slug of captured) {
      for (const [key, states] of runtimeControls.get(slug)) {
        const [tag, name] = splitKey(key);
        if (!CLICKABLE.has(tag)) continue;
        if (name === control.name || (allowNumbers && norm(name) === norm(control.name))) {
          return { slug, tag, name, states: [...states].sort() };
        }
      }
    }
    return null;
  };
  const asOtherTag = lookup(false);
  if (asOtherTag) {
    return {
      kind: "tag",
      slug: asOtherTag.slug,
      ourTag: asOtherTag.tag,
      ourStates: asOtherTag.states,
      oursKey: asOtherTag.tag + "|" + asOtherTag.name + "|" + asOtherTag.states[0],
    };
  }
  // Accessible names that embed a count or an id move with account data:
  // the reference sidebar says All 91 while ours says All 101. Same element,
  // different number — treating it as a missing control would be counting the
  // size of someone else's workspace as a UI gap.
  const nbase = norm(base);
  for (const slug of captured) {
    for (const [key, states] of runtimeControls.get(slug)) {
      if (norm(key) === nbase) {
        return {
          kind: "count",
          slug,
          theirName: control.name,
          ourName: splitKey(key)[1],
          ourStates: [...states].sort(),
          oursKey: key + "|" + [...states].sort()[0],
        };
      }
    }
  }
  // Checked-by-hand copy mapping: same control, different words. Only accepted
  // when our own name for that control is present in the capture, so a stale
  // mapping degrades to `missing` instead of hiding a real gap.
  for (const entry of COPY_MAP.entries || []) {
    const entryPages = entry.pages || [];
    if (!captured.some((slug) => entryPages.includes(slug))) continue;
    if (norm(entry.ref) !== norm(control.name)) continue;
    for (const slug of captured) {
      if (!entryPages.includes(slug)) continue;
      for (const [key, states] of runtimeControls.get(slug)) {
        if (splitKey(key)[1] !== entry.ours) continue;
        return {
          kind: "copy",
          slug,
          theirName: entry.ref,
          ourName: entry.ours,
          copyKind: entry.kind || "wording",
          why: entry.why || "",
          ourStates: [...states].sort(),
          oursKey: key + "|" + [...states].sort()[0],
        };
      }
    }
  }
  return { kind: "absent", slug: captured[0], captured: captured.length };
}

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
for (const c of [...controls.values()].sort((a, b) => codeUnit(a.tag + a.name, b.tag + b.name))) {
  const runtime = runtimeEvidenceFor(c);
  const first = c.pages[0];
  const seen = c.pages.length === 1 ? first : c.pages.slice(0, 3).join(", ") + (c.pages.length > 3 ? ", ..." : "");
  const verdict =
    runtime.kind === "hit"
      ? "runtime capture of " + runtime.slug + " renders it in the same state; pixel/DOM 1:1 diff pending"
      : runtime.kind === "state"
        ? "runtime capture of " + runtime.slug + " renders this control, but in state " + runtime.ourStates.join("/") + " while the reference capture has it " + runtime.referenceState + "; enabled/disabled follows account data (dirty form, team size, quota), so this counts as present and the state difference is recorded"
        : runtime.kind === "tag"
          ? "runtime capture of " + runtime.slug + " renders this affordance as <" + runtime.ourTag + "> while the reference uses another clickable element; same accessible name, state " + runtime.ourStates.join("/") + ", so the markup differs rather than the control"
          : runtime.kind === "copy"
            ? "runtime capture of " + runtime.slug + " renders the same control as \"" + runtime.ourName + "\" (" + runtime.copyKind + "): the reference capture shows \"" + runtime.theirName + "\". " + runtime.why + "; copy diff recorded in docs/biomni-parity/copy-map.json"
            : runtime.kind === "count"
          ? "runtime capture of " + runtime.slug + " renders the same element with a different figure in its accessible name (reference \"" + runtime.theirName + "\", ours \"" + runtime.ourName + "\"); the number follows account data, the control itself is present"
          : runtime.kind === "absent"
            ? "captured " + runtime.slug + " (" + runtime.captured + " page(s)); control absent from DOM: the page was measured and renders no control with this accessible name. Localized copy and a real gap look the same here, so a human classified it as missing"
            : runtime.kind === "blocked"
              ? "capture of " + runtime.slug + " was blocked (" + runtime.reason + "): run plan.authed.json with --cookie-jar, see docs/biomni-parity/COVERAGE-20261113.md"
              : runtime.kind === "planned"
                ? "queued for capture in plan.authed.json but not run yet: needs an authenticated session, see docs/biomni-parity/COVERAGE-20261113.md"
                : runtime.kind === "excluded"
                  ? runtime.reason === "provider-hosted"
                    ? runtime.label
                    : runtime.label + "; not captured, see docs/biomni-parity/COVERAGE-20261113.md"
                  : "no runtime capture for its reference page: a label in src is not evidence";
  // hit/state/count all mean "a capture rendered this element": the row is
  // measured, only the pixel-level 1:1 check is left.
  const rendered =
    runtime.kind === "hit" || runtime.kind === "state" || runtime.kind === "count" ||
    runtime.kind === "tag" || runtime.kind === "copy";
  rows.push({
    id: "ui.control." + c.tag + "." + slugify(c.name) + "-" + sha(c.tag + "|" + c.name + "|" + c.state),
    domain: "ui.control",
    reference: "_ui_capture/pages/" + first + ".html",
    bioagentFile: rendered ? RUNTIME_EVIDENCE : "",
    // The exact triple this row was matched on. For an exact hit it is
    // sha1(tag|name|state) of the row id; for the looser matches it is the
    // triple of the control we did find, so every `partial` row stays
    // reproducible from the committed evidence bytes.
    evidenceKey: rendered ? runtime.oursKey || "" : "",
    // Provider-hosted pages are somebody else's UI: scoring them `unverified`
    // (i.e. "we should look at this") would queue work that cannot be done, and
    // scoring them `missing` would claim a gap this product does not have.
    status:
      rendered ? "partial"
      : runtime.kind === "absent" ? "missing"
      : runtime.kind === "excluded" && runtime.reason === "provider-hosted" ? "n/a"
      : "unverified",
    test: "",
    state: c.state,
    notes: verdict + "; seen in " + c.pages.length + " capture(s): " + seen,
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
      status: BASE_STATUSES.includes(coverage) ? coverage : "missing",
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
    status: BASE_STATUSES.includes(coverage) ? coverage : "missing",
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
  ["executor-runtimes", "plain Python, #!BASH, #!CLI, #!R dispatch", "full", "src/lib/agent/biomni/a1-worker-executor.ts", "tests/a1-worker-executor.test.ts", "all four markers dispatch on the loop path (a1-worker-executor, #!CLI sent as bash) and on the upstream kernel path (services/biomni-worker/test_a1_kernel_runtimes.py: real bash/python through the chat handler and sandbox payload). Two #!R blocks share variables through the Tianhe persistent session, proven against an in-memory transport; without a configured R runtime #!R fails closed as a failed observation. A live yhbatch R session is tracked by kernel.r, not here"],
  ["persistent-python-namespace", "Python namespace persists across <execute> blocks", "full", "services/biomni-worker/a1_sandbox_session.py", "tests/test_a1_sandbox_session.py", "bwrap session, --unshare-net"],
  ["capability-boundary", "boundary JSON injected before the catalog; unknown = fail-closed", "full", "src/lib/agent/biomni/a1-capabilities.ts", "tests/a1-capabilities.test.ts", "boundary JSON is the authority; the catalog only widens what the model knows exists"],
  ["tool-catalog", "22 modules / 82 functions with gpu/data_lake/network/binary/missing_dependency gates", "full", "src/lib/agent/biomni/a1-tool-catalog.ts", "tests/a1-tool-catalog.test.ts", "prompt size guarded at 14.5k"],
  ["stream-events", "SSE thinking/execute/observation/solution/parse_error with round index", "full", "src/lib/agent/biomni/a1-event-groups.ts", "tests/a1-stream.test.ts", "event vocabulary shared by live SSE and persisted replay (A1StreamEvent)"],
  ["persisted-replay", "compact a1Events persisted and replayed unchanged", "full", "src/lib/agent/biomni/a1-turn.ts", "tests/a1-turn.test.ts", "groupA1Events collapses live deltas but replays stored events unchanged"],
  ["upstream-a1-kernel-adapter", "adopt biomni.agent.a1.A1 as the only kernel", "full", "services/biomni-worker/a1_kernel_adapter.py", "services/biomni-worker/test_a1_kernel_parity.py", "BIOMNI_A1_KERNEL=upstream selects the production SSE transport (engine -> a1-turn -> a1-kernel-transport -> a1_kernel_server -> adapter -> upstream A1), fail-closed without URL/token (tests/a1-strict-engine.test.ts, tests/a1-kernel-transport.test.ts). Same scripted prompts on upstream A1 and the local loop: tests/fixtures/a1-kernel-parity.json, 4 of 6 cases identical, 2 documented divergences (untagged text streams as thinking on the loop; loop stops after 2 protocol errors, upstream after 3). go_stream bypass kept as documented G8. Formal systemd unit under deploy/a1-kernel is still an uninstalled draft"],
  ["cancel-timeout", "client abort and executor timeout produce a real observation/abort, never a fake success", "full", "src/lib/agent/biomni/a1-loop.ts", "tests/a1-loop.test.ts", "abort propagates through the loop signal; executor failures become observations, never fake successes"],
  ["solution-display-last-block", "<solution> answer is the last block after the final </think> (divergent-ux)", "full", "services/biomni-worker/a1_kernel_adapter.py", "services/biomni-worker/test_a1_kernel_isolation.py", "divergent-ux: BioAgent returns the LAST <solution> block after the final </think> (display layer only); upstream a1.py:1433/2777/2910 take the FIRST <solution>. Upstream source is unchanged.", "divergent-ux"],
];
for (const [key, ref, status, file, test, note, divergence] of a1) {
  rows.push({
    id: "kernel.a1." + key,
    domain: "kernel.a1",
    reference: ref,
    bioagentFile: file,
    status,
    test: test && existsSync(join(ROOT, test)) ? test : "",
    notes: note,
    ...(divergence ? { divergence } : {}),
  });
}

const rrows = [
  ["marker", "#!R first-line marker selects the R runtime", "partial", "src/lib/agent/exec-observation.ts", "tests/a1-loop.test.ts", "marker parsed; execution lands on the Tianhe bridge"],
  ["rscript-env", "BIOMNI_RSCRIPT points the session at the R runtime", "partial", "services/biomni-worker/a1_sandbox_session.py", "tests/test_a1_r_runtime_config.py", "sandbox injects /r-runtime/<rscript> when configured"],
  // CANONICAL §3.1：撤回"yhbatch 7287133 已验证 R 4.5.3"的声明（版本号与作业号均与
  // docs/tianhe-r-chat-bridge.md 的 R 4.2.2 / 7287076-7287079 不符，且上游 run_r_code
  // 是 tempfile+subprocess、没有作业号概念）。声明撤回但 status 保持 partial。
  ["tianhe-job-submit", "yhbatch job submission + job log polling", "partial", "services/biomni-worker", "", "declaration withdrawn: the bridge pins R 4.2.2 (A1_TIANHE_R_RSCRIPT) and docs/tianhe-r-chat-bridge.md records smoke jobs 7287076-7287079; production session still pending", {
    field: "notes",
    withdrawn: "Tianhe R 4.5.3 validated on yhbatch 7287133",
    conflicts_with: [
      "docs/tianhe-r-chat-bridge.md",
      "upstream/biomni/biomni/utils.py run_r_code (tempfile + subprocess.run, no job id)",
    ],
  }],
  ["persistent-r-session", "persistent per-session R REPL", "partial", "src/lib/agent/biomni/a1-turn.ts", "", "prototype only"],
];
for (const [key, ref, status, file, test, note, conflict] of rrows) {
  rows.push({
    id: "kernel.r." + key,
    domain: "kernel.r",
    reference: ref,
    bioagentFile: file,
    status,
    test: test && existsSync(join(ROOT, test)) ? test : "",
    notes: note,
    ...(conflict ? { evidence_conflict: conflict } : {}),
  });
}

/* ------------------------------------------------------------------ *
 * 2. 2026-11-09 domains (#496 §4.2)
 *    Each row records only "implemented in code / captured evidence".
 * ------------------------------------------------------------------ */

const newRows = [];
function addNew(row) {
  const required = ["id", "domain", "reference", "status", "confidence", "notes"];
  for (const field of required) {
    if (typeof row[field] !== "string" || row[field].length === 0) throw new Error("new row missing " + field + ": " + JSON.stringify(row));
  }
  if (!STATUSES.includes(row.status)) throw new Error("new row bad status: " + row.id);
  if (!["captured", "inferred", "source-insufficient"].includes(row.confidence)) throw new Error("new row bad confidence: " + row.id);
  // #496 §4.2 rule kept by A4: a new domain never claims `full` (api.public is
  // gated per operation instead, see apiPublicContractGate).
  if (isNewDomain(row.domain) && !FULL_ALLOWED_NEW_DOMAINS.includes(row.domain) && row.status === "full") throw new Error("new domain row must not be full: " + row.id);
  const ref = row.reference.split("#")[0];
  if (!ref.startsWith("origin/main:")) requireFile(ref, row.id);
  if (row.bioagentFile) requireFile(row.bioagentFile, row.id);
  if (row.test) requireFile(row.test, row.id);
  newRows.push(row);
}

// 2.1 trace — generic thought/tool trace + persisted traceEvents (WP2 slice).
addNew({
  id: "trace.persisted-events",
  domain: "trace",
  reference: "docs/biomni-rebuild/rea-20261109/evidence/captured-traces-1680.png",
  bioagentFile: "src/lib/agent/chat-trace.ts",
  status: "partial",
  test: "tests/conversation-trace.test.ts",
  confidence: "captured",
  notes: "traceVersion=1/traceEvents persisted on the assistant message and served by both chat routes; captured Biomni session has a 37-step pre-plan and a 130-step final trace (rea-20261109 task10 metrics); 1:1 row diff pending.",
});
addNew({
  id: "trace.renderer",
  domain: "trace",
  reference: "docs/biomni-rebuild/rea-20261109/evidence/captured-traces-1680.png",
  bioagentFile: "src/components/workbench/RunTimeline.tsx",
  status: "partial",
  test: "tests/run-timeline-resource-decisions.test.ts",
  confidence: "captured",
  notes: "generic TraceTimeline renders thought/tool/plan/sources; captured trace screenshots exist; captured user-prompt trace toggle still renders empty by design (see PARITY-VERIFICATION known limitation).",
});
addNew({
  id: "trace.captured-replay",
  domain: "trace",
  reference: "docs/biomni-rebuild/rea-20261109/README.md",
  bioagentFile: "src/lib/biomni/captured-sessions/airway-20261109.ts",
  status: "partial",
  test: "",
  confidence: "captured",
  notes: "captured-airway-20261109 route replays a real Biomni session (5 messages, plan card, 7 todo steps, 43 result metadata, 4 follow-ups); result bytes are unavailable:false, no fake downloads.",
});
addNew({
  id: "trace.subagent-nested",
  domain: "trace",
  reference: "docs/biomni-rebuild/biomni-deep-audit-20261108/data/flags-35.csv#NEXT_PUBLIC_SHOW_SUBAGENT_TRACE",
  bioagentFile: "src/components/workbench/biomni/trace-timeline.tsx",
  status: "partial",
  test: "tests/subagent-trace.test.tsx",
  confidence: "inferred",
  notes: "B6-1: with SHOW_SUBAGENT_TRACE on, SubagentTraceCard (trace-timeline.tsx:235) folds the subagent row open into the child's stored steps — one row per stored step (data-subagent-step, trace-timeline.tsx:356) plus prompt/result — and lazily reads /api/subagents/[id] when the event only carries the child id (trace-timeline.tsx:280-302); with the flag off the row stays one compact record (trace-timeline.tsx:257-278). The prop is threaded from readCapabilities().subagentTrace through TaskShell.tsx:174 into TraceDisplayProvider. tests/subagent-trace.test.tsx renders TraceTimeline via renderToStaticMarkup and asserts 5 nested step rows plus the hidden-when-off case (lines 56-79). Upstream evidence is still the build-flag name only: no upstream nested-trace capture, hence partial + inferred, not captured.",
});

// 2.2 followups — generated follow-up questions + captured action rows.
addNew({
  id: "followups.generate",
  domain: "followups",
  reference: "docs/biomni-rebuild/PARITY-REMAINING-20261109.md",
  bioagentFile: "src/app/api/followups/route.ts",
  status: "partial",
  test: "",
  confidence: "captured",
  notes: "POST /api/followups calls the real LLM; 2026-11-09 live check returned 6 relevant questions (PARITY-REMAINING #11); no unit test, non-LLM failures degrade to an empty list.",
});
addNew({
  id: "followups.ui",
  domain: "followups",
  reference: "_ui_capture/pages/ui__ask_in_new_task.html",
  bioagentFile: "src/components/workbench/biomni/BiomniWorkbench.tsx",
  status: "partial",
  test: "",
  confidence: "captured",
  notes: "FollowUpQuestions renders captured cards and generated questions; clicking fills the composer; upstream follow-up action rows are captured (ui__ask_in_new_task, ui__branch_new_task); click/collapse not screenshot-verified (PARITY-REMAINING #4).",
});
addNew({
  id: "followups.captured-fixture",
  domain: "followups",
  reference: "docs/biomni-rebuild/rea-20261109/README.md",
  bioagentFile: "src/lib/biomni/captured-sessions/airway-20261109.ts",
  status: "partial",
  test: "",
  confidence: "captured",
  notes: "replay fixture ships the 4 captured follow-up questions (authoritative capture has 4, not the 5 mentioned in the task brief); nothing invented.",
});
addNew({
  id: "followups.actions",
  domain: "followups",
  reference: "_ui_capture/pages/ui__ask_in_new_task.html",
  bioagentFile: "src/components/workbench/biomni/task/ChatColumn.tsx",
  status: "partial",
  test: "",
  confidence: "captured",
  notes: "Ask in new task: fork-follow-up copies the question (fork-follow-up-copying) and opens /new?prompt=; Branch new task: fork-from-here shows fork-from-here-copying + fork-cut-marker while POST /api/conversations/[id]/fork runs.",
});
requireFile("_ui_capture/pages/ui__branch_new_task.html", "followups.actions");

// 2.3 science-review — route + dialog; upstream feature captured as a docs page.
addNew({
  id: "science-review.api",
  domain: "science-review",
  reference: "docs/biomni-rebuild/biomni-full-audit-20261107/pages/features/scientific-review.md",
  bioagentFile: "src/app/api/science-review/route.ts",
  status: "partial",
  test: "tests/science-review-parse.test.ts",
  confidence: "captured",
  notes: "POST /api/science-review → runScienceReview; parseScienceReview covered by tests/science-review-parse.test.ts; no upstream UI capture of the full response payload.",
});
addNew({
  id: "science-review.dialog",
  domain: "science-review",
  reference: "docs/biomni-rebuild/biomni-full-audit-20261107/pages/features/scientific-review.md",
  bioagentFile: "src/components/workbench/biomni/ScienceReviewDialog.tsx",
  status: "partial",
  test: "",
  confidence: "captured",
  notes: "ScienceReviewDialog is wired into TaskShell (message Review → four sections); no screenshot capture of the upstream dialog, so 1:1 layout/copy is unverified.",
});

// 2.4 apps.query — parent bridge, recorded snapshots, uncaptured fallback.
addNew({
  id: "apps.query.parent-bridge",
  domain: "apps.query",
  reference: "_ui_capture/pages/ui__app_target_atlas__iframe.html",
  bioagentFile: "src/components/workbench/biomni/atlas/app-bridge.ts",
  status: "partial",
  test: "tests/atlas-app-bridge.test.ts",
  confidence: "captured",
  notes: "parent side of the captured phylo-app-request/response protocol; one listener per app survives panel remounts; snapshots are fetched from /bioagent-apps/<app>/app-query-data.json; app iframe captures exist but bridge messages themselves were not captured.",
});
addNew({
  id: "apps.query.atlas-snapshot",
  domain: "apps.query",
  reference: "public/bioagent-apps/atlas/app-query-data.json",
  bioagentFile: "",
  status: "partial",
  test: "tests/atlas-app-bridge.test.ts",
  confidence: "captured",
  notes: "3 recorded atlas queries (dashboard + profiles, ~12.0 MB committed); licensed raw app-query responses stay outside the repo (rea README data-handling constraints).",
});
addNew({
  id: "apps.query.mjff-snapshot",
  domain: "apps.query",
  reference: "public/bioagent-apps/mjff/app-query-data.json",
  bioagentFile: "",
  status: "partial",
  test: "tests/atlas-app-bridge.test.ts",
  confidence: "captured",
  notes: "recorded MJFF queries (~0.7 MB committed); licensed raw responses stay outside the repo; exact query coverage versus the bundle is not enumerated.",
});
addNew({
  id: "apps.query.uncaptured-error-state",
  domain: "apps.query",
  reference: "_ui_capture/pages/ui__app_target_atlas__iframe.html",
  bioagentFile: "src/components/workbench/biomni/atlas/app-bridge.ts",
  status: "partial",
  test: "tests/atlas-app-bridge.test.ts",
  confidence: "inferred",
  notes: "an unmatched SQL returns ok:false with UNCAPTURED_QUERY_ERROR (no fabricated data); covered by atlas-app-bridge uncaptured-query test.",
});
addNew({
  id: "apps.query.exact-target-match",
  domain: "apps.query",
  reference: "docs/biomni-rebuild/rea-20261109/README.md",
  bioagentFile: "src/components/workbench/biomni/atlas/app-bridge.ts",
  status: "partial",
  test: "tests/atlas-app-bridge.test.ts",
  confidence: "inferred",
  notes: "matchAppSnapshot prefers exact SQL, then dashboard shape, then profile only when the requested target symbol appears in the snapshot SQL; atlas-app-bridge tests pin exact vs cross-target rejection.",
});
addNew({
  id: "apps.query.coverage-report",
  domain: "apps.query",
  reference: "docs/biomni-parity/APP-QUERY-UNCAPTURED-20261110.md",
  bioagentFile: "scripts/apps-query-coverage.mjs",
  status: "partial",
  test: "",
  confidence: "captured",
  notes: "WP6-1: scripts/apps-query-coverage.mjs lists every app.query SQL template and records unmatched parameter states in APP-QUERY-UNCAPTURED-20261110.md (4 templates / 2408 uncaptured states); licensed raw responses stay external.",
});

// 2.5 api.public — every captured openapi operation, compared with the
// src/app/api/v1/**/route.ts handlers that actually export it (A4).
//
// Path normalisation: the filesystem uses `[id]`/`[fileId]`, the captured spec
// uses `{task_id}`/`{file_id}`. Both collapse to `{}`; literal segments and
// segment order still have to match. Exported methods are detected in three
// shapes: `export async function GET`, `export const GET =`, and
// `export { handler as GET }`.
const OPENAPI_REF = "docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json";
const openapi = readJson(OPENAPI_REF);
const publicOps = [];
for (const [path, ops] of Object.entries(openapi.paths || {})) {
  for (const method of Object.keys(ops)) {
    if (!/^(get|post|put|patch|delete|head|options)$/.test(method)) continue;
    publicOps.push({ method: method.toUpperCase(), path, operationId: ops[method]?.operationId || "" });
  }
}
if (publicOps.length !== 24) throw new Error("expected 24 captured public API operations, got " + publicOps.length);

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const normalizeApiPath = (p) => p.replace(/\[[^\]]+\]/g, "{}").replace(/\{[^}]+\}/g, "{}");

function exportHttpMethods(text) {
  const found = new Set();
  for (const method of HTTP_METHODS) {
    if (new RegExp("export\\s+(?:async\\s+)?function\\s+" + method + "\\b").test(text)) found.add(method);
    if (new RegExp("export\\s+const\\s+" + method + "\\s*=").test(text)) found.add(method);
    if (new RegExp("export\\s*\\{[^}]*\\bas\\s+" + method + "\\b[^}]*\\}").test(text)) found.add(method);
  }
  return found;
}

// Module -> tests that import it. An implemented operation can then point at
// the test that covers its helpers; since #551 the direct HTTP/openapi contract
// test (tests/public-api-openapi-contract.test.ts) covers all 24 operations.
const testCoverage = new Map();
function resolveImport(fromFile, spec) {
  let base = "";
  if (spec.startsWith("@/")) base = join(ROOT, "src", spec.slice(2));
  else if (spec.startsWith("./") || spec.startsWith("../")) base = join(ROOT, dirname(fromFile), spec);
  else return "";
  for (const candidate of [base + ".ts", base + ".tsx", join(base, "index.ts")]) {
    if (existsSync(candidate)) return rel(candidate);
  }
  return "";
}
for (const test of testFiles) {
  const text = readFileSync(join(ROOT, test), "utf8");
  for (const m of text.matchAll(/from\s+"(\.[^"]+)"/g)) {
    const mod = resolveImport(test, m[1]);
    if (!mod) continue;
    if (!testCoverage.has(mod)) testCoverage.set(mod, new Set());
    testCoverage.get(mod).add(test);
  }
}
// Every /api/v1 route imports the DB and the shared auth/limiter gate, so a test
// of those shared modules says nothing about the operation itself. Prefer a test
// of the route's own api-keys helper; fall back to the auth gate only when it is
// all there is.
const GENERIC_HELPERS = /^src\/lib\/(?:db|api-keys\/(?:auth|key|limit)|runtime\/maintenance-http)\.(?:ts|tsx)$/;
const CONTRACT_HELPERS = /^src\/lib\/api-keys\/(?:files|projects|public-view|results|skills|task-input)\.(?:ts|tsx)$/;
function helperScore(mod) {
  if (CONTRACT_HELPERS.test(mod)) return 2;
  if (GENERIC_HELPERS.test(mod)) return 0;
  return 1;
}
function coveringTests(routeFile, text) {
  const best = new Map();
  const gate = new Set();
  for (const m of text.matchAll(/from\s+"(@\/[^"]+)"/g)) {
    const mod = resolveImport(routeFile, m[1]);
    if (!mod) continue;
    const score = helperScore(mod);
    for (const test of testCoverage.get(mod) ?? []) {
      if (score > 0) {
        if (!best.has(test) || best.get(test) < score) best.set(test, score);
      } else if (mod === "src/lib/api-keys/key.ts") {
        gate.add(test);
      }
    }
  }
  return {
    specific: [...best.entries()].sort((a, b) => b[1] - a[1] || codeUnit(a[0], b[0])).map(([test]) => test),
    gate: [...gate].sort(codeUnit),
  };
}

const implementedApi = new Map(); // normalised path -> { routePath, file, methods, coverage }
for (const file of walk(join(ROOT, "src", "app", "api", "v1"), [], (n) => n === "route.ts")) {
  const text = readFileSync(file, "utf8");
  const routePath = "/" + rel(file).replace(/^src\/app\/api\/v1\/?/, "").replace(/\/route\.ts$/, "");
  const methods = exportHttpMethods(text);
  if (methods.size === 0) continue;
  const key = normalizeApiPath(routePath);
  if (implementedApi.has(key)) throw new Error("duplicate normalised /api/v1 route: " + key);
  implementedApi.set(key, { routePath, file: rel(file), methods, coverage: coveringTests(file, text) });
}

// api.public may be `full` only when every check below passes for that operation.
// The contract test is static, so this gate re-derives its claims from the same
// sources instead of trusting that the test file exists:
//   1. a route handler exports the method (implemented);
//   2. tests/public-api-openapi-contract.test.ts lists the operation in its
//      RATE_CLASS_BY_OPERATION table, so the test asserts it;
//   3. the handler authenticates (authenticateApiKey), takes the limiter class
//      the contract test lists for it, and fails through the shared envelope;
//   4. the auth / limiter tests the contract refers to exist.
const PUBLIC_CONTRACT_TEST = "tests/public-api-openapi-contract.test.ts";
const PUBLIC_AUTH_LIMIT_TESTS = ["tests/api-key.test.ts", "tests/public-api-limits.test.ts"];
const contractTestText = existsSync(join(ROOT, PUBLIC_CONTRACT_TEST)) ? read(PUBLIC_CONTRACT_TEST) : "";
const contractRateClasses = new Map();
for (const m of contractTestText.matchAll(/^\s*"((?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) [^"]+)":\s*"([a-z]+)",?\s*$/gm)) {
  contractRateClasses.set(m[1], m[2]);
}
const authLimitTestsPresent = PUBLIC_AUTH_LIMIT_TESTS.every((t) => existsSync(join(ROOT, t)));

function exportedHandlerSource(text, method) {
  const m = new RegExp("export\\s+(?:async\\s+)?function\\s+" + method + "\\s*\\(|export\\s+const\\s+" + method + "\\s*[:=]").exec(text);
  if (!m) return null;
  const rest = text.slice(m.index + m[0].length);
  const next = rest.search(/\nexport\s/);
  return rest.slice(0, next === -1 ? undefined : next);
}

/** Returns "" when the operation passes the full gate, otherwise the reason it does not. */
function apiPublicContractGate(op, impl) {
  if (!impl || !impl.methods.has(op.method)) return "no route handler";
  if (!contractTestText) return PUBLIC_CONTRACT_TEST + " is missing";
  const key = op.method + " " + op.path;
  const rateClass = contractRateClasses.get(key);
  if (!rateClass) return "operation is not asserted by " + PUBLIC_CONTRACT_TEST;
  if (!authLimitTestsPresent) return "referenced auth/limit tests are missing";
  const routeText = read(impl.file);
  const handler = exportedHandlerSource(routeText, op.method);
  if (handler === null) return "handler is a re-export; auth/limit/envelope cannot be verified statically";
  if (/NextResponse\.json\(\s*\{\s*(?:error|detail)\s*:/.test(routeText)) return "route builds an ad-hoc error body";
  if (!/authenticateApiKey\(/.test(handler)) return "handler does not authenticate the API key";
  if (!handler.includes('publicApiLimiter(identity.keyId, "' + rateClass + '")')) return "handler does not use the " + rateClass + " rate-limit class";
  if (!/apiError\(|apiRateLimited\(|apiMaintenanceBlocked\(/.test(handler)) return "handler has no shared error envelope helper";
  return "";
}

const publicIds = new Set();
let publicImplemented = 0;
let publicMissing = 0;
let publicFull = 0;
const publicDowngraded = [];
const publicCoverage = [];
for (const op of publicOps) {
  const id = "api.public." + op.method + "." + op.path.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (publicIds.has(id)) throw new Error("duplicate public api id: " + id);
  publicIds.add(id);
  const impl = implementedApi.get(normalizeApiPath(op.path));
  const implemented = Boolean(impl && impl.methods.has(op.method));
  const specific = implemented ? impl.coverage.specific : [];
  const gate = implemented ? impl.coverage.gate : [];
  const gateFailure = apiPublicContractGate(op, impl);
  const full = implemented && gateFailure === "";
  if (implemented && !full) publicDowngraded.push(op.method + " " + op.path + ": " + gateFailure);
  const test = full ? PUBLIC_CONTRACT_TEST : specific[0] || "";
  if (implemented) publicImplemented += 1;
  else publicMissing += 1;
  if (full) publicFull += 1;
  publicCoverage.push({ method: op.method, path: op.path, implemented, test });
  const coverageNote = specific.length
    ? specific.join(", ") + " cover(s) the helper module(s) the route imports"
    : gate.length
      ? "no test covers the inline handler logic; the shared bearer-auth/rate-limit gate is covered by " + gate[0]
      : "no test covers this route or its imported helpers";
  addNew({
    id,
    domain: "api.public",
    reference: OPENAPI_REF + "#" + op.method + " " + op.path,
    bioagentFile: implemented ? impl.file : "",
    status: full ? "full" : implemented ? "partial" : "missing",
    test,
    confidence: full || !implemented ? "captured" : "inferred",
    notes: full
      ? op.method + " " + op.path + " is exported by " + impl.file + "; " + PUBLIC_CONTRACT_TEST +
        " asserts the route, method, shared error envelope and the " + contractRateClasses.get(op.method + " " + op.path) +
        " rate-limit class for it; the handler authenticates via authenticateApiKey; auth and limiter behaviour are covered by " +
        PUBLIC_AUTH_LIMIT_TESTS.join(" and ") + "; " + coverageNote + ". Contract-test level only: no live HTTP/database exercise."
      : implemented
        ? op.method + " " + op.path + " is exported by " + impl.file + " but is not full: " + gateFailure + "; " + coverageNote + "."
        : "captured openapi operation " + (op.operationId || "(no operationId)") + " " + op.method + " " + op.path +
          "; no src/app/api/v1 route.ts exports " + op.method + " for this path (B3 remaining, plan §4 B3).",
  });
}
if (publicImplemented + publicMissing !== 24) throw new Error("public API rows must total 24 captured operations");
// Exported methods that are not part of the captured contract are reported, not
// silently dropped: a handler mounted at a different path is still a gap.
const unmatchedApiMethods = [];
for (const [key, impl] of implementedApi) {
  const wanted = new Set(publicOps.filter((op) => normalizeApiPath(op.path) === key).map((op) => op.method));
  for (const method of [...impl.methods].sort(codeUnit)) {
    if (!wanted.has(method)) unmatchedApiMethods.push(method + " " + impl.routePath);
  }
}
unmatchedApiMethods.sort(codeUnit);

// 2.6 flags.* — one row per build flag (docs/biomni-rebuild/.../flags-35.csv).
const FLAGS_CSV = "docs/biomni-rebuild/biomni-deep-audit-20261108/data/flags-35.csv";
const BUNDLE_FLAGS = "docs/biomni-rebuild/biomni-deep-audit-20261108/data/bundle-flags.json";
const flagsCsv = parseCsv(read(FLAGS_CSV).replace(/^\uFEFF/, ""));
const flagHeader = flagsCsv[0];
if (flagHeader.join(",") !== "flag,group") throw new Error("unexpected flags-35.csv header: " + flagHeader.join(","));
const flags = flagsCsv.slice(1).filter((r) => r.length >= 2 && r[0]).map(([flag, group]) => ({ flag, group }));
if (flags.length !== 35) throw new Error("flags-35.csv must contain exactly 35 flags, got " + flags.length);

/**
 * Per-flag decision/evidence metadata. Implementation files and their tests live
 * in `FLAG_IMPL` below (A4: the mapping from
 * docs/biomni-1to1-next-phase-20261109.md §4 B6). `evidence` is a UI capture
 * path (or "none" = no UI capture; the bundle extraction itself is
 * data/bundle-flags.json). Decision follows #496 §WP1: default replicate (D2),
 * annual billing n/a (D4), third-party observability / deployment vars n/a-infra.
 */
const FLAG_META = {
  NEXT_PUBLIC_ENABLE_ANNUAL_BILLING: {
    evidence: "_ui_capture/pages/ui__upgrade_pro_yearly.html", decision: "n/a",
    rationale: "D4: keep the RMB credit system; do not replicate dollar annual subscriptions. Only the yearly pricing button was captured.",
  },
  NEXT_PUBLIC_API_URL: {
    evidence: "docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json", decision: "replicate",
    rationale: "WP7-b: all 24 captured operations have /api/v1 route handlers and the openapi contract test (see api.public rows). The upstream NEXT_PUBLIC_API_URL build flag itself is not reproduced as a build-time switch.",
  },
  NEXT_PUBLIC_DOCS_URL: {
    evidence: "none", decision: "replicate",
    rationale: "Docs site already exists (51 pages via src/lib/docs/manifest.ts); readCapabilities() reads DOCS_URL / NEXT_PUBLIC_DOCS_URL at request time and validates the value.",
  },
  NEXT_PUBLIC_ENABLE_APPS: {
    evidence: "_ui_capture/pages/ui__app_target_atlas__iframe.html", decision: "replicate",
    rationale: "WP6 app panel + data bridge landed (AppFrame/app-bridge); readCapabilities() gates apps via ENABLE_APPS / NEXT_PUBLIC_ENABLE_APPS.",
  },
  NEXT_PUBLIC_ENABLE_AUTO_MODE: {
    evidence: "none", decision: "replicate",
    rationale: "auto-mode.ts resolves the auto-start default and the capability registry reads AUTO_MODE / NEXT_PUBLIC_ENABLE_AUTO_MODE; the execution path honours the gate, but no upstream Auto Mode UI capture exists.",
  },
  NEXT_PUBLIC_ENABLE_CLOUD_STORAGE: {
    evidence: "_ui_capture/pages/files.html", decision: "replicate",
    rationale: "Project drive / files page exists; readCapabilities() gates cloud upload/storage via ENABLE_CLOUD_STORAGE / NEXT_PUBLIC_ENABLE_CLOUD_STORAGE.",
  },
  NEXT_PUBLIC_ENABLE_CRON_JOBS: {
    evidence: "none", decision: "replicate",
    rationale: "Scheduled-task store + executor exist in src/lib/workflow/scheduled-task.ts and /api/scheduled-tasks; the list/create/settings UI (B6-2) is still pending.",
  },
  NEXT_PUBLIC_ENABLE_CUSTOM_MODEL_PROFILES: {
    evidence: "none", decision: "replicate",
    rationale: "model-profile.ts validates and resolves per-user custom model profiles and /api/settings/model-profiles persists them; no UI capture of the upstream settings page.",
  },
  NEXT_PUBLIC_ENABLE_CUSTOMER_BUCKET_UPLOADS: {
    evidence: "none", decision: "replicate",
    rationale: "No customer-owned bucket upload path or isolated object-store credentials (B6-4, needs the O6 decision).",
  },
  NEXT_PUBLIC_ENABLE_CUSTOMER_BUCKETS_UI: {
    evidence: "none", decision: "replicate",
    rationale: "No customer bucket management UI (B6-4, needs the O6 decision).",
  },
  NEXT_PUBLIC_ENABLE_DRAW_MOLECULE: {
    evidence: "none", decision: "replicate",
    rationale: "readCapabilities() exposes drawMolecule and molecule-input.ts validates/sanitises SMILES input; the Ketcher-class drawing canvas itself is B6-8 (needs the O7 dependency decision).",
  },
  NEXT_PUBLIC_ENABLE_GENERAL_SUBAGENTS: {
    evidence: "none", decision: "replicate",
    rationale: "subagent.ts/subagent-executor.ts implement the subagent runtime and /api/agent-runs/[id]/subagents exposes it; the nested trace UI is B6-1 and settings UI capture is absent.",
  },
  NEXT_PUBLIC_ENABLE_MCP_CONNECTORS: {
    evidence: "_ui_capture/pages/settings__connectors.html", decision: "replicate",
    rationale: "Settings connectors API (settings/connectors.ts + /api/settings/connectors) and mcp-security.ts exist; the kernel-side add_mcp loading stays a divergent-security gap (WP7-c, security review).",
  },
  NEXT_PUBLIC_SESSION_DETAIL_SOURCE: {
    evidence: "none", decision: "replicate",
    rationale: "readCapabilities() reads SESSION_DETAIL_SOURCE / NEXT_PUBLIC_SESSION_DETAIL_SOURCE (a1|trace enum, invalid values fall back).",
  },
  NEXT_PUBLIC_SHOW_MODEL_SELECTOR: {
    evidence: "_ui_capture/pages/ui__model_picker.html", decision: "replicate",
    rationale: "overlays.tsx renders the three-tier model menu and model-profile.ts resolves the selected profile; captured picker has no per-provider UI match yet.",
  },
  NEXT_PUBLIC_SHOW_SUBAGENT_TRACE: {
    evidence: "none", decision: "replicate",
    rationale: "readCapabilities() reads SHOW_SUBAGENT_TRACE / NEXT_PUBLIC_SHOW_SUBAGENT_TRACE into subagentTrace (default off) and TraceTimeline expands the child's stored steps when it is on (B6-1, trace-timeline.tsx:235); no upstream capture of the nested trace exists, so the row is inferred rather than captured.",
  },
  NEXT_PUBLIC_USE_HPC_PIPELINES: {
    evidence: "_ui_capture/pages/pipelines__tab_pipelines.html", decision: "replicate",
    rationale: "Nextflow/HPC runners exist; readCapabilities() gates them via USE_HPC_PIPELINES / NEXT_PUBLIC_USE_HPC_PIPELINES while the hpc-gate keeps its own check.",
  },
  NEXT_PUBLIC_ENABLE_AI_DISCLAIMER: {
    evidence: "none", decision: "replicate",
    rationale: "ai-disclosure.ts resolves the disclosure copy and Message.aiDisclosure persists it; the upstream disclaimer UI has no capture.",
  },
  NEXT_PUBLIC_EU_AI_ACT_CONTROLS: {
    evidence: "none", decision: "replicate",
    rationale: "No EU AI Act regional controls or AI disclosure on export (B6-7).",
  },
  NEXT_PUBLIC_ENABLE_ENTERPRISE_EXTERNAL_INTEGRATIONS: {
    evidence: "none", decision: "replicate",
    rationale: "No enterprise external integration implementation (B6-6, source-insufficient: no evidence beyond the flag name).",
  },
  NEXT_PUBLIC_ENABLE_ORG_SWITCHER: {
    evidence: "none", decision: "replicate",
    rationale: "active-organization.ts + /api/organizations/active expose the organization list and switch; the top-bar switcher UI has no capture.",
  },
  NEXT_PUBLIC_ENTERPRISE_ONBOARDING_NOTICE: {
    evidence: "none", decision: "replicate",
    rationale: "Enterprise customers were served from separate subdomains/builds upstream; no onboarding notice in BioAgent (B6-5).",
  },
  NEXT_PUBLIC_ENTERPRISE_SIGNAL_SOURCE: {
    evidence: "none", decision: "replicate",
    rationale: "No documentdb/clickhouse signal source implementation (B6-5).",
  },
  NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE: {
    evidence: "none", decision: "replicate",
    rationale: "No enterprise upload notice (B6-5).",
  },
  NEXT_PUBLIC_ENTERPRISE_UPLOAD_NOTICE_MODE: {
    evidence: "none", decision: "replicate",
    rationale: "No per-customer upload notice mode (B6-5; upstream appears to be a per-customer build).",
  },
  NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE: {
    evidence: "none", decision: "replicate",
    rationale: "analytics.ts reads the raw-token-usage switch and sanitises events; the internal-only token usage view (B6-9) is still pending, so only the config substrate exists.",
  },
  NEXT_PUBLIC_ENABLE_PRODUCT_ANALYTICS: {
    evidence: "none", decision: "replicate",
    rationale: "analytics.ts is the internal event bus with a swappable sink (B6-10 vendor decision pending); no third-party analytics SDK is installed.",
  },
  NEXT_PUBLIC_METICULOUS_RECORDING_TOKEN: {
    evidence: "none", decision: "n/a-infra",
    rationale: "Third-party session-replay config (Meticulous); BioAgent does not adopt this vendor.",
  },
  NEXT_PUBLIC_PYLON_APP_ID: {
    evidence: "none", decision: "n/a-infra",
    rationale: "Third-party support-chat config (Pylon); BioAgent does not adopt this vendor.",
  },
  NEXT_PUBLIC_SENTRY_DSN: {
    evidence: "none", decision: "n/a-infra",
    rationale: "Third-party error-monitoring config (Sentry); BioAgent does not adopt this vendor.",
  },
  NEXT_PUBLIC_ENVIRONMENT: {
    evidence: "none", decision: "n/a-infra",
    rationale: "Deployment environment marker used for Vercel/enterprise deployment detection; not a user-facing feature.",
  },
  NEXT_PUBLIC_MAINTENANCE_END_TIME: {
    evidence: "none", decision: "replicate",
    rationale: "WP7-i runtime maintenance config: maintenance.ts/maintenance-gate.ts read mode/message/end time at request time and the banner + health route render it.",
  },
  NEXT_PUBLIC_MAINTENANCE_MESSAGE: {
    evidence: "none", decision: "replicate",
    rationale: "WP7-i runtime maintenance config: maintenance.ts/maintenance-gate.ts read mode/message/end time at request time and the banner + health route render it.",
  },
  NEXT_PUBLIC_MAINTENANCE_MODE: {
    evidence: "none", decision: "replicate",
    rationale: "WP7-i runtime maintenance config: maintenance.ts/maintenance-gate.ts read mode/message/end time at request time and the banner + health route render it.",
  },
  NEXT_PUBLIC_VERCEL_ENV: {
    evidence: "none", decision: "n/a-infra",
    rationale: "Third-party deployment-platform variable (used to derive the Sentry environment); BioAgent deploys on Tencent Cloud.",
  },
};

/**
 * Flag -> implementation file(s) + test(s) mapping (A4).
 *
 * Source: docs/biomni-1to1-next-phase-20261109.md §4 B6 "已有实现的位置". A
 * replicate flag is `partial` only when every mapped file and at least one
 * mapped test exist in this checkout; otherwise it stays `missing`. The mapping
 * is deliberately a table (not a `NEXT_PUBLIC_*` grep): the runtime reads the
 * plain env name with the NEXT_PUBLIC_* spelling as a fallback, so a literal
 * grep would still report `none`.
 */
const FLAG_IMPL = {
  NEXT_PUBLIC_API_URL: {
    files: ["src/app/api/v1/experimental/tasks/route.ts"],
    tests: ["tests/api-key.test.ts"],
    rationale: "WP7-b: all 24 openapi operations are exported by src/app/api/v1 route.ts handlers (api.public rows) and tests/public-api-openapi-contract.test.ts asserts route, method, error envelope and rate-limit class for each one; api-key.test.ts covers the bearer auth + rate limiter every route runs.",
  },
  NEXT_PUBLIC_DOCS_URL: {
    files: ["src/lib/runtime/capabilities.ts"],
    tests: ["tests/runtime-capabilities.test.ts"],
    rationale: "readCapabilities() reads DOCS_URL / NEXT_PUBLIC_DOCS_URL and accepts only a site-relative path or http(s) URL.",
  },
  NEXT_PUBLIC_ENABLE_AI_DISCLAIMER: {
    files: ["src/lib/agent/ai-disclosure.ts"],
    tests: ["tests/ai-disclosure.test.ts"],
    rationale: "ai-disclosure.ts resolves the disclosure copy used by Message.aiDisclosure; the upstream disclaimer UI has no capture.",
  },
  NEXT_PUBLIC_ENABLE_APPS: {
    files: ["src/lib/runtime/capabilities.ts", "src/lib/runtime/capability-gate.ts"],
    tests: ["tests/runtime-capabilities.test.ts", "tests/capability-gate.test.ts"],
    rationale: "readCapabilities() gates apps (ENABLE_APPS / NEXT_PUBLIC_ENABLE_APPS) and capability-gate.ts returns the 503 body when off.",
  },
  NEXT_PUBLIC_ENABLE_AUTO_MODE: {
    files: ["src/lib/runtime/auto-mode.ts", "src/lib/runtime/capabilities.ts"],
    tests: ["tests/auto-mode.test.ts", "tests/runtime-capabilities.test.ts"],
    rationale: "auto-mode.ts resolves the auto-start default and readCapabilities() reads AUTO_MODE / NEXT_PUBLIC_ENABLE_AUTO_MODE.",
  },
  NEXT_PUBLIC_ENABLE_CLOUD_STORAGE: {
    files: ["src/lib/runtime/capabilities.ts", "src/lib/runtime/capability-gate.ts"],
    tests: ["tests/runtime-capabilities.test.ts", "tests/capability-gate.test.ts"],
    rationale: "readCapabilities() gates cloud upload/storage and capability-gate.ts returns the 503 body when off.",
  },
  NEXT_PUBLIC_ENABLE_CRON_JOBS: {
    files: ["src/lib/workflow/scheduled-task.ts"],
    tests: ["tests/scheduled-task.test.ts", "tests/scheduled-task-executor.test.ts"],
    rationale: "scheduled-task.ts is the scheduled-job store with budget + failure-disable fields and /api/scheduled-tasks exposes it; the management UI is the settings scheduled-tasks panel (B6-2, #553).",
  },
  NEXT_PUBLIC_ENABLE_CUSTOM_MODEL_PROFILES: {
    files: ["src/lib/agent/biomni/model-profile.ts"],
    tests: ["tests/model-profile.test.ts"],
    rationale: "model-profile.ts validates/resolves per-user profiles and /api/settings/model-profiles persists them; no UI capture of the upstream settings page.",
  },
  NEXT_PUBLIC_ENABLE_DRAW_MOLECULE: {
    files: ["src/lib/runtime/molecule-input.ts", "src/lib/runtime/capabilities.ts"],
    tests: ["tests/molecule-input.test.ts", "tests/runtime-capabilities.test.ts"],
    rationale: "molecule-input.ts sanitises SMILES and readCapabilities() gates drawMolecule; the Ketcher-class canvas is B6-8 (O7 dependency decision pending).",
  },
  NEXT_PUBLIC_ENABLE_GENERAL_SUBAGENTS: {
    files: ["src/lib/agent/subagent.ts"],
    tests: ["tests/subagent.test.ts", "tests/subagent-executor.test.ts"],
    rationale: "subagent.ts/subagent-executor.ts implement the subagent runtime and /api/agent-runs/[id]/subagents exposes it; the nested trace UI is B6-1.",
  },
  NEXT_PUBLIC_ENABLE_MCP_CONNECTORS: {
    files: ["src/lib/settings/connectors.ts", "src/lib/agent/biomni/mcp-security.ts"],
    tests: ["tests/mcp-security.test.ts", "tests/settings-api.test.ts"],
    rationale: "settings/connectors.ts + /api/settings/connectors manage servers and mcp-security.ts guards them; kernel-side add_mcp loading stays a divergent-security gap (WP7-c).",
  },
  NEXT_PUBLIC_ENABLE_ORG_SWITCHER: {
    files: ["src/app/api/organizations/active/route.ts", "src/lib/organizations/active-organization.ts"],
    tests: ["tests/active-organization.test.ts"],
    rationale: "/api/organizations/active exposes the organization list + switch and active-organization.ts holds the cookie/membership rules; the top-bar switcher UI has no capture.",
  },
  NEXT_PUBLIC_ENABLE_PRODUCT_ANALYTICS: {
    files: ["src/lib/runtime/analytics.ts"],
    tests: ["tests/analytics.test.ts"],
    rationale: "analytics.ts is the internal event bus with a swappable sink (B6-10 vendor decision pending); no third-party SDK is installed.",
  },
  NEXT_PUBLIC_ENABLE_DEV_RAW_TOKEN_USAGE: {
    files: ["src/lib/runtime/analytics.ts"],
    tests: ["tests/analytics.test.ts"],
    rationale: "analytics.ts reads the raw-token-usage switch and sanitises events; the internal-only token usage view is /admin/token-usage behind the same switch (B6-9, #557).",
  },
  NEXT_PUBLIC_MAINTENANCE_END_TIME: {
    files: ["src/lib/runtime/maintenance.ts", "src/lib/runtime/maintenance-gate.ts"],
    tests: ["tests/maintenance-config.test.ts", "tests/maintenance-gate.test.ts"],
    rationale: "maintenance.ts/maintenance-gate.ts read mode/message/end time at request time; the banner and /api/health surface it.",
  },
  NEXT_PUBLIC_MAINTENANCE_MESSAGE: {
    files: ["src/lib/runtime/maintenance.ts", "src/lib/runtime/maintenance-gate.ts"],
    tests: ["tests/maintenance-config.test.ts", "tests/maintenance-gate.test.ts"],
    rationale: "maintenance.ts/maintenance-gate.ts read mode/message/end time at request time; the banner and /api/health surface it.",
  },
  NEXT_PUBLIC_MAINTENANCE_MODE: {
    files: ["src/lib/runtime/maintenance.ts", "src/lib/runtime/maintenance-gate.ts"],
    tests: ["tests/maintenance-config.test.ts", "tests/maintenance-gate.test.ts"],
    rationale: "maintenance.ts/maintenance-gate.ts read mode/message/end time at request time; the banner and /api/health surface it.",
  },
  NEXT_PUBLIC_SESSION_DETAIL_SOURCE: {
    files: ["src/lib/runtime/capabilities.ts"],
    tests: ["tests/runtime-capabilities.test.ts"],
    rationale: "readCapabilities() reads SESSION_DETAIL_SOURCE / NEXT_PUBLIC_SESSION_DETAIL_SOURCE (a1|trace enum, invalid values fall back).",
  },
  NEXT_PUBLIC_SHOW_MODEL_SELECTOR: {
    files: ["src/components/workbench/biomni/overlays.tsx", "src/lib/agent/biomni/model-profile.ts"],
    tests: ["tests/model-profile.test.ts"],
    rationale: "overlays.tsx renders the three-tier model menu and model-profile.ts resolves the selected profile (tested); the captured picker is not pixel-compared yet.",
  },
  NEXT_PUBLIC_SHOW_SUBAGENT_TRACE: {
    files: ["src/components/workbench/biomni/trace-timeline.tsx", "src/lib/runtime/capabilities.ts"],
    tests: ["tests/subagent-trace.test.tsx"],
    rationale: "subagentTrace comes from readCapabilities() and TraceTimeline folds a subagent row open into the child's stored steps (SubagentTraceCard); tested through renderToStaticMarkup, with no upstream capture of the nested trace yet.",
  },
  NEXT_PUBLIC_USE_HPC_PIPELINES: {
    files: ["src/lib/runtime/capabilities.ts", "src/lib/references/nextflow/hpc-gate.ts"],
    tests: ["tests/runtime-capabilities.test.ts", "tests/capability-gate.test.ts"],
    rationale: "readCapabilities() gates HPC pipelines and the nextflow hpc-gate keeps its own check; making it a build flag is not done.",
  },
};

const flagNames = new Set(flags.map((f) => f.flag));
for (const name of Object.keys(FLAG_META)) if (!flagNames.has(name)) throw new Error("FLAG_META has an unknown flag: " + name);
for (const name of flagNames) if (!Object.prototype.hasOwnProperty.call(FLAG_META, name)) throw new Error("flags-35.csv has an unmapped flag: " + name);
for (const name of Object.keys(FLAG_IMPL)) if (!flagNames.has(name)) throw new Error("FLAG_IMPL has an unknown flag: " + name);

const DECISIONS = ["replicate", "n/a", "n/a-infra"];
const flagRows = flags.map(({ flag, group }) => {
  const meta = FLAG_META[flag];
  if (!DECISIONS.includes(meta.decision)) throw new Error("bad decision for " + flag);
  const impl = FLAG_IMPL[flag] ?? { files: [], tests: [], rationale: "" };
  const evidence = meta.evidence || "none";
  if (evidence !== "none") requireFile(evidence, flag);
  const missingImplFiles = impl.files.filter((f) => !existsSync(join(ROOT, f)));
  const presentTests = impl.tests.filter((f) => existsSync(join(ROOT, f)));
  const hasImpl = impl.files.length > 0 && missingImplFiles.length === 0;
  const hasTest = presentTests.length > 0;
  const implemented = hasImpl && hasTest;
  // A4 rule from §4 B6: file exists + has a test => partial; otherwise missing.
  const status = meta.decision === "replicate" ? (implemented ? "partial" : "missing") : "n/a";
  const confidence = evidence !== "none" ? "captured" : implemented ? "inferred" : "source-insufficient";
  return {
    id: "flags." + group + "." + flag.replace(/^NEXT_PUBLIC_/, "").toLowerCase().replace(/_/g, "-"),
    domain: "flags." + group,
    reference: FLAGS_CSV + "#" + flag,
    flag,
    group,
    bioagentImpl: hasImpl ? impl.files[0] : "none",
    evidence,
    decision: meta.decision,
    bioagentFile: hasImpl ? impl.files[0] : "",
    status,
    test: hasTest ? presentTests[0] : "",
    confidence,
    notes: [impl.rationale || meta.rationale, missingImplFiles.length ? "mapped implementation file(s) missing: " + missingImplFiles.join(", ") : ""]
      .filter(Boolean)
      .join(" "),
  };
});
for (const row of flagRows) addNew(row);
if (flagRows.length !== 35) throw new Error("expected exactly 35 flag rows, got " + flagRows.length);

// 2.7 billing.trigger — D4 says trigger timing follows Biomni (per turn/usage).
// A4 detects the WP2-2 cost guard instead of hard-coding `missing`: the guard
// carries the per-turn/per-session ceilings and the pre-submit wallet floor.
// The *trigger* is still run-terminal, so the rows stay `partial`, not `full`.
const COST_GUARD = "src/lib/agent/runtime/biomni-cost-guard.ts";
const COST_GUARD_TEST = "tests/biomni-cost-guard.test.ts";
const costGuardPresent = existsSync(join(ROOT, COST_GUARD)) && existsSync(join(ROOT, COST_GUARD_TEST));
const billingRows = [
  {
    id: "billing.trigger.usage-settlement",
    bioagentFile: "src/lib/agent/runtime/terminal-billing.ts",
    test: "tests/settle-usage.test.ts",
    note: "biomni gate settles metered actualFen at terminal status through settle-usage.ts (TaskBill, usage_settled event, one settle per run, no wallet freeze); the trigger is run-terminal, not per turn.",
  },
  {
    id: "billing.trigger.per-turn",
    bioagentFile: costGuardPresent ? COST_GUARD : "",
    test: costGuardPresent ? COST_GUARD_TEST : "",
    note: costGuardPresent
      ? "per-turn ceiling (BIOMNI_A1_TURN_COST_LIMIT_FEN, default ¥200) and the wallet floor are enforced by biomni-cost-guard.ts before any financial write; the settlement trigger is still run-terminal, so this is partial rather than per-turn charging."
      : "D4 target: charge per turn / usage. Current settlement is per run terminal; no turn-boundary hook and no biomni-cost-guard.ts were found.",
  },
  {
    id: "billing.trigger.cost-cap",
    bioagentFile: costGuardPresent ? COST_GUARD : "",
    test: costGuardPresent ? COST_GUARD_TEST : "",
    note: costGuardPresent
      ? "per-turn and per-session ceilings plus the minimum wallet balance are implemented in biomni-cost-guard.ts with code defaults and env overrides; tests/biomni-cost-guard.test.ts pins the refusal codes, the Chinese payment_required copy and no-write-before-refusal."
      : "WP2-2 per-turn and per-session cost caps are not implemented (no TURN_COST/SESSION_COST/COST_CAP env or code).",
  },
  {
    id: "billing.trigger.balance-precheck",
    bioagentFile: costGuardPresent ? COST_GUARD : "",
    test: costGuardPresent ? COST_GUARD_TEST : "",
    note: costGuardPresent
      ? "assertHpcWalletPrecheck() refuses a Tianhe/HPC submit under the biomni gate when the available balance is below the estimate; the authoritative freeze stays in the ledger and the frozen gate is a no-op."
      : "No pre-submit balance precheck before Tianhe/HPC jobs on the biomni usage path; only the wallet-freeze path raises InsufficientBalanceError (billing.ts).",
  },
];
for (const row of billingRows) {
  row.domain = "billing.trigger";
  row.reference = "origin/main:docs/biomni-1to1-agent-handoff-20261109.md#WP2-2";
  row.status = row.bioagentFile && row.test ? "partial" : "missing";
  row.confidence = row.bioagentFile && row.test ? "inferred" : "source-insufficient";
  row.notes = row.note;
  delete row.note;
  addNew(row);
}

for (const row of newRows) rows.push(row);

/* ------------------------------------------------------------------ *
 * 3. Sort, validate, summarise
 * ------------------------------------------------------------------ */

rows.sort((a, b) => codeUnit(a.id, b.id));
const ids = new Set();
for (const r of rows) {
  if (ids.has(r.id)) throw new Error("duplicate id: " + r.id);
  ids.add(r.id);
}

// Self-check (same heuristic as tests/biomni-parity-manifest.test.ts): every
// repo-rooted file that a row points at must exist in this checkout.
const missingRefs = [];
for (const r of rows) {
  for (const ref of [r.reference, r.bioagentFile, r.test]) {
    if (!ref || ref.startsWith("origin/main:")) continue;
    const paths = ref.match(/[A-Za-z0-9_\-./\[\]]+\.(tsx|ts|json|md|py|csv|css|mjs)/g) ?? [];
    for (const file of paths) {
      if (!/^(src|services|docs|tests|prisma|control|config|scripts|deploy|public|data|upstream)\//.test(file)) continue;
      if (!existsSync(join(ROOT, file))) missingRefs.push(r.id + " -> " + file);
    }
  }
}
if (missingRefs.length) throw new Error("manifest references missing files:\n" + missingRefs.slice(0, 20).join("\n"));

const byStatus = Object.fromEntries(STATUSES.filter((s) => rows.some((r) => r.status === s)).map((s) => [s, rows.filter((r) => r.status === s).length]));
const byDomain = {};
for (const r of rows) byDomain[r.domain] = (byDomain[r.domain] || 0) + 1;

const baseline = JSON.parse(readFileSync(BASELINE, "utf8").replace(/^\uFEFF/, ""));
if (!(baseline.generatedFor < TODAY)) throw new Error("baseline " + baseline.generatedFor + " is not older than " + TODAY);
const baseStatusIds = new Map(baseline.rows.map((r) => [r.id, r.status]));
const curStatusIds = new Map(rows.map((r) => [r.id, r.status]));
// 新清单必须是旧清单的超集：删 id 等于靠缩小分母抬分（LEDGER-VERDICT §8.5.2）。
//
// 唯一例外是「产品决策主动删除的能力」：它必须在这里具名登记（id + 日期 + 原因），
// 登记项原样渲染进 MANIFEST-<date>-COMPARISON.md §5，分母缩水因此可见、可审计。
// 未登记的删除仍然直接失败；登记了但实际仍在清单里也失败（名单过期）。
const RETIRED = [
  {
    date: "2026-11-17",
    reason:
      "AnalysisPlan 契约清除（用户裁决）：/api/plans* 与 POST /api/agent-runs 随计划层一并删除。2026-11-23 起 /api/runs 与其审批路由也已删除——提交与派发合并为一次 POST /api/agent-runs（提交即派发）。",
    ids: [
      "api.route.GET.api-plans",
      "api.route.GET.api-plans-id",
      "api.route.POST.api-agent-runs",
      "api.route.POST.api-plans",
      "api.route.POST.api-plans-id-attach-conversation",
      "api.route.POST.api-plans-id-confirm",
      "api.route.POST.api-plans-id-lock",
    ],
  },
];
const RETIRED_BY_ID = new Map(RETIRED.flatMap((g) => g.ids.map((id) => [id, g])));
const removedIds = [...baseStatusIds.keys()].filter((id) => !curStatusIds.has(id)).sort(codeUnit);
const retiredIds = removedIds.filter((id) => RETIRED_BY_ID.has(id));
const unregisteredRemovals = removedIds.filter((id) => !RETIRED_BY_ID.has(id));
if (unregisteredRemovals.length) throw new Error("manifest drops " + unregisteredRemovals.length + " unregistered id(s) present in baseline " + baseline.generatedFor + ": " + unregisteredRemovals.slice(0, 10).join(", "));
const staleRetired = [...RETIRED_BY_ID.keys()].filter((id) => curStatusIds.has(id)).sort(codeUnit);
if (staleRetired.length) throw new Error("RETIRED lists " + staleRetired.length + " id(s) that still exist in this manifest: " + staleRetired.slice(0, 10).join(", "));
const addedIds = [...curStatusIds.keys()].filter((id) => !baseStatusIds.has(id)).sort(codeUnit);
const statusChanged = [...curStatusIds.keys()]
  .filter((id) => baseStatusIds.has(id) && baseStatusIds.get(id) !== curStatusIds.get(id))
  .sort(codeUnit)
  .map((id) => ({ id, from: baseStatusIds.get(id), to: curStatusIds.get(id) }));
const allStatuses = [...new Set([...STATUSES, ...Object.keys(byStatus), ...baseline.rows.map((r) => r.status)])];
const baseByStatus = Object.fromEntries(allStatuses.map((s) => [s, baseline.rows.filter((r) => r.status === s).length]));
const curByStatus = Object.fromEntries(allStatuses.map((s) => [s, rows.filter((r) => r.status === s).length]));
const byStatusDelta = Object.fromEntries(allStatuses.map((s) => [s, curByStatus[s] - baseByStatus[s]]));
const baseByDomain = {};
for (const r of baseline.rows) baseByDomain[r.domain] = (baseByDomain[r.domain] || 0) + 1;
const allDomains = [...new Set([...Object.keys(baseByDomain), ...Object.keys(byDomain)])].sort(codeUnit);
const newDomainCounts = Object.fromEntries(
  [...new Set(newRows.map((r) => r.domain))].sort(codeUnit).map((d) => [d, newRows.filter((r) => r.domain === d).length]),
);

const summary = { total: rows.length, byStatus, byDomain };
const comparison = {
  baseline: { file: rel(BASELINE), generatedFor: baseline.generatedFor, total: baseline.rows.length, byStatus: baseByStatus, byDomain: baseByDomain },
  current: { file: rel(OUT), generatedFor: TODAY, total: rows.length, byStatus: curByStatus, byDomain },
  byStatusDelta,
  addedIds,
  removedIds,
  retiredIds,
  statusChanged,
  newDomains: newDomainCounts,
};

writeFileSync(OUT, JSON.stringify({
  schema: "bioagent.biomni-parity-manifest/v2",
  generatedFor: TODAY,
  generator: "scripts/biomni-parity-manifest.mjs",
  sources: {
    captureIndex: "_ui_capture/pages/index.json",
    matrix: "docs/biomni-parity/matrix.csv",
    plan: "docs/biomni-1to1-master-plan.md",
    catalog: "src/lib/agent/biomni/a1-tool-catalog.ts",
    boundary: "src/lib/agent/biomni/a1-capabilities.ts",
    flags: FLAGS_CSV,
    flagBundle: BUNDLE_FLAGS,
    flagImpl: "docs/biomni-1to1-next-phase-20261109.md#§4 B6 (A4 flag -> implementation mapping)",
    openapi: OPENAPI_REF,
    apiV1Routes: "src/app/api/v1/**/route.ts",
    costGuard: COST_GUARD,
    reaCapture: "docs/biomni-rebuild/rea-20261109/README.md",
    handoff: "origin/main:docs/biomni-1to1-agent-handoff-20261109.md (§4.2 manifest, §WP1 flags, §WP2-2 billing trigger)",
  },
  summary,
  comparison,
  rows,
}, null, 1) + "\n");

/* ------------------------------------------------------------------ *
 * 4. FLAGS-35-MAP.md (exactly 35 data rows, #496 §WP1)
 * ------------------------------------------------------------------ */
const mapLines = [];
mapLines.push("# 35 个构建期开关映射（#496 §WP1，A4 映射表）", "");
mapLines.push("生成: `npm run parity:manifest`（scripts/biomni-parity-manifest.mjs）。**不要手改。**", "");
mapLines.push("来源: `docs/biomni-rebuild/biomni-deep-audit-20261108/data/flags-35.csv`；bundle 抽取证据在");
mapLines.push("`docs/biomni-rebuild/biomni-deep-audit-20261108/data/bundle-flags.json`（只证明开关存在，不含取值）。", "");
mapLines.push("列说明：");
mapLines.push("- `bioagentImpl`：BioAgent 里最接近该开关能力的实现文件，来自 #496 下一阶段方案 §4 B6 的映射表；`none` = 无实现。路径存在不等于开关化。");
mapLines.push("- `test`：覆盖该实现文件的测试（存在才计）；`file exists + test exists` 才把 replicate 行标 `partial`，否则 `missing`。");
mapLines.push("- `evidence`：UI 抓取路径；`none` = 只有 bundle 开关名、没有界面抓取（#496 §WP7 只能做到“入口与行为对齐”，无像素参照）。");
mapLines.push("- `decision`：`replicate` / `n/a` / `n/a-infra`，按 #496 §WP1：D2 默认 replicate；`ENABLE_ANNUAL_BILLING` 按 D4 标 `n/a`；第三方观测/部署配置标 `n/a-infra`。", "");
mapLines.push("| # | flag | group | bioagentImpl | test | evidence | decision | rationale |");
mapLines.push("|---|---|---|---|---|---|---|---|");
flags.forEach(({ flag }, i) => {
  const row = flagRows.find((r) => r.flag === flag);
  mapLines.push(`| ${i + 1} | \`${flag}\` | ${row.group} | ${row.bioagentImpl === "none" ? "none" : "`" + row.bioagentImpl + "`"} | ${row.test === "" ? "none" : "`" + row.test + "`"} | ${row.evidence === "none" ? "none" : "`" + row.evidence + "`"} | ${row.decision} | ${row.notes} |`);
});
mapLines.push("");
mapLines.push("## 汇总");
mapLines.push("");
const decisionCounts = {};
for (const r of flagRows) decisionCounts[r.decision] = (decisionCounts[r.decision] || 0) + 1;
const groupCounts = {};
for (const r of flagRows) groupCounts[r.group] = (groupCounts[r.group] || 0) + 1;
mapLines.push("- 数据行: **" + flagRows.length + "**（status: " + ["partial", "missing", "n/a"].map((s) => s + "=" + flagRows.filter((r) => r.status === s).length).join(", ") + "）");
mapLines.push("- decision: " + Object.keys(decisionCounts).sort(codeUnit).map((d) => d + "=" + decisionCounts[d]).join(", "));
mapLines.push("- group: " + Object.keys(groupCounts).sort(codeUnit).map((g) => g + "=" + groupCounts[g]).join(", "));
mapLines.push("- 有 BioAgent 实现路径: " + flagRows.filter((r) => r.bioagentImpl !== "none").length + "；有测试: " + flagRows.filter((r) => r.test !== "").length + "；有 UI 抓取: " + flagRows.filter((r) => r.evidence !== "none").length);
mapLines.push("- replicate 且有实现+测试（status=partial）: " + flagRows.filter((r) => r.decision === "replicate" && r.status === "partial").length);
mapLines.push("- replicate 但仍无实现（status=missing）: " + flagRows.filter((r) => r.decision === "replicate" && r.status === "missing").length);
mapLines.push("");
const flagsMd = mapLines.join("\n");
if ((flagsMd.match(/^\| \d+ \|/gm) || []).length !== 35) throw new Error("FLAGS-35-MAP.md must contain exactly 35 data rows");
writeFileSync(OUT_FLAGS, flagsMd);

/* ------------------------------------------------------------------ *
 * 5. MANIFEST-<AS_OF>-COMPARISON.md
 * ------------------------------------------------------------------ */
const statusCount = (list, status) => list.filter((r) => r.status === status).length;
const domainRows = (list, domain) => list.filter((r) => r.domain === domain);
const flagsRowsOf = (list) => list.filter((r) => r.domain.startsWith("flags."));
const fmtCounts = (list, statuses) => statuses.map((s) => s + "=" + statusCount(list, s)).join(" / ");
const baseApiPublic = domainRows(baseline.rows, "api.public");
const curApiPublic = domainRows(rows, "api.public");
const baseFlags = flagsRowsOf(baseline.rows);
const curFlags = flagsRowsOf(rows);
const baseBilling = domainRows(baseline.rows, "billing.trigger");
const curBilling = domainRows(rows, "billing.trigger");
const extraMethodsNote = unmatchedApiMethods.length
  ? "另有 " + unmatchedApiMethods.length + " 个导出方法不在 24 个抓取操作内：" + unmatchedApiMethods.join("、") + "（路径与 openapi 不一致，按 `missing` 计）。"
  : "所有导出的 /api/v1 方法都对应抓取到的一个 openapi 操作。";
const md = [];
md.push("# MANIFEST 重算对比：" + baseline.generatedFor + " → " + TODAY, "");
md.push("生成: `npm run parity:manifest`（`scripts/biomni-parity-manifest.mjs`）。输出稳定，无时间戳。", "");
md.push("- 基线（只读，不改）: `" + rel(BASELINE) + "`（" + baseline.rows.length + " 行，generatedFor " + baseline.generatedFor + "）");
md.push("- 新文件: `" + rel(OUT) + "`（" + rows.length + " 行，generatedFor " + TODAY + "）");
md.push("- 开关映射: `docs/biomni-parity/FLAGS-35-MAP.md`（35 行，含 A4 实现/测试映射）", "");
md.push("## 0. A4 目标域前后对比（本 PR 的核心数字）", "");
md.push("| domain | " + baseline.generatedFor + " | " + TODAY + " |");
md.push("|---|---|---|");
md.push("| api.public（24 个 openapi 操作） | " + fmtCounts(baseApiPublic, ["full", "partial", "missing"]) + " | **" + fmtCounts(curApiPublic, ["full", "partial", "missing"]) + "** |");
md.push("| flags.*（35 个开关） | " + fmtCounts(baseFlags, ["partial", "missing", "n/a"]) + " | **" + fmtCounts(curFlags, ["partial", "missing", "n/a"]) + "** |");
md.push("| billing.trigger（4 行） | " + fmtCounts(baseBilling, ["partial", "missing"]) + " | **" + fmtCounts(curBilling, ["partial", "missing"]) + "** |", "");
md.push("## 1. 判定口径（脚本实际执行的规则）", "");
md.push("- 基线域按代码/抓取重算，不沿用旧清单的行内容：`ui.page` 每个 `_ui_capture/pages/index.json` 页面一行；`ui.control` 按抓取 DOM 里的控件（tag|label|state 去重）一行；`ui.state` 8 条固定状态；`api.route` 每个 `route.ts` 的每个导出方法一行；`api.sse` 每个 `send()/event:` 帧一行 + durable run stream；`tool.matrix` / `tool.audit` 按 `matrix.csv` 264 行拆分；`tool.offline` 按 `A1_CAPABILITY_BOUNDARY` 前 OFFLINE_TOOLKIT 的 52 项；`kernel.a1` 13 条、`kernel.r` 4 条固定行为。");
md.push("- `full` 只给“代码 + 契约测试”都存在的行（UI 行还需要抓取）；`partial` = 代码在但 1:1 DOM/文本/像素对比未做；`missing` = src 里找不到对应路由/实现；`fail-closed` = 上游工具明确拒绝而不是编造结果。");
md.push("- **A4 / `api.public`**：遍历 `src/app/api/v1/**/route.ts`，路径 `[x]` 换成 `{x}` 后与 openapi 占位符一起归一为 `{}`；识别 `export async function GET`、`export const GET =`、`export { handler as GET }` 三种写法；没有导出该方法的处理器 ⇒ `missing`。有处理器时，只有同时满足以下全部条件才记 `full`（契约测试级，不是线上 HTTP/数据库演练）：① `tests/public-api-openapi-contract.test.ts` 的 `RATE_CLASS_BY_OPERATION` 表列出该操作（即该测试断言了它的路由/方法/错误体/限流档）；② 处理器调用 `authenticateApiKey(`；③ 处理器使用契约测试里该操作对应的 `publicApiLimiter(identity.keyId, <class>)`；④ 处理器走共享错误信封（`apiError`/`apiRateLimited`/`apiMaintenanceBlocked`），路由文件没有手写 `{error:…}`；⑤ 契约引用的 `tests/api-key.test.ts` 与 `tests/public-api-limits.test.ts` 存在。`full` 行 confidence 为 `captured`（openapi.json 与 errors.md 是抓取文档）；有处理器但任一条件不满足 ⇒ 降为 `partial`，confidence `inferred`，notes 写明原因。");
md.push("- **A4 / `flags.*`**：按 #496 下一阶段方案 §4 B6 的“开关 → 实现文件”映射表判定；映射文件存在 + 至少一个映射测试存在 ⇒ `partial`，否则 `missing`。运行时读 plain env 名并以 `NEXT_PUBLIC_*` 为回退，所以不再靠 `NEXT_PUBLIC_*` 字面量 grep。");
md.push("- **A4 / `billing.trigger`**：检测 `src/lib/agent/runtime/biomni-cost-guard.ts` 与 `tests/biomni-cost-guard.test.ts` 存在 ⇒ `partial`；触发时机仍是 run-terminal，不是 full。");
md.push("- 新增域（trace / followups / science-review / apps.query / flags.* / billing.trigger）只用 `partial` / `missing` / `n/a`，`api.public` 只在上面的契约门槛通过时才可用 `full`；每行都带 `confidence`: `captured`（有抓取/快照/录制文档）/ `inferred`（只有代码+测试，没有专门抓取）/ `source-insufficient`（只有开关名或规格，行为未验证）。**除 `api.public` 外，新增域没有任何一行标 `full`**，脚本对这些域的 `full` 直接抛错。", "");
md.push("## 2. 各状态行数变化", "");
md.push("| status | " + baseline.generatedFor + " | " + TODAY + " | delta |");
md.push("|---|---:|---:|---:|");
for (const s of allStatuses) md.push("| " + s + " | " + baseByStatus[s] + " | " + curByStatus[s] + " | " + (byStatusDelta[s] >= 0 ? "+" : "") + byStatusDelta[s] + " |");
md.push("| **total** | **" + baseline.rows.length + "** | **" + rows.length + "** | **+" + (rows.length - baseline.rows.length) + "** |", "");
md.push("> 基线文件（11-09 manifest）生成于早于本分支 base 的 checkout：API 路由等行数差异来自 11-09 之后合入 main 的提交，不是本次 A4 改动。A4 只改 `api.public` / `flags.*` / `billing.trigger` 三段的判定与生成文件。", "");
md.push("## 3. 各域行数变化", "");
md.push("| domain | " + baseline.generatedFor + " | " + TODAY + " | delta |");
md.push("|---|---:|---:|---:|");
for (const d of allDomains) {
  const before = baseByDomain[d] || 0;
  const after = byDomain[d] || 0;
  md.push("| " + d + " | " + before + " | " + after + " | " + (after - before >= 0 ? "+" : "") + (after - before) + " |");
}
md.push("");
md.push("新增域行数: " + Object.keys(newDomainCounts).map((d) => d + "=" + newDomainCounts[d]).join(", ") + "。", "");
md.push("## 4. 新增 id（" + addedIds.length + "）", "");
md.push("```text");
for (const id of addedIds) md.push(id);
md.push("```", "");
md.push("## 5. 消失 id（" + removedIds.length + "）", "");
if (removedIds.length === 0) md.push("无。");
else {
  md.push("全部为脚本 `RETIRED` 表登记的主动退休项，分母因此缩小 " + removedIds.length + " 行；未登记的删除会让生成直接失败。", "");
  for (const g of RETIRED) {
    const inGroup = g.ids.filter((id) => removedIds.includes(id)).sort(codeUnit);
    if (!inGroup.length) continue;
    md.push("**" + g.date + "**　" + g.reason, "");
    md.push("```text");
    for (const id of inGroup) md.push(id);
    md.push("```", "");
  }
}
md.push("");
md.push("## 6. 状态变化 id（" + statusChanged.length + "）", "");
if (statusChanged.length === 0) md.push("无。");
else {
  md.push("| id | " + baseline.generatedFor + " | " + TODAY + " |");
  md.push("|---|---|---|");
  for (const c of statusChanged) md.push("| " + c.id + " | " + c.from + " | " + c.to + " |");
}
md.push("");
md.push("## 7. 缺口（本脚本不覆盖 / 没证据）", "");
md.push("1. 逐像素对比不在此脚本：UI 行即使被重算也仍是 `partial`，像素/DOM 双门槛在 WP1-c 的 Docker 环境里做（#496 §4.3）。");
md.push("2. `ui.page` / `ui.control` 的 1:1 DOM/文本 diff 未做；只能证明路由/控件标签对应关系。");
md.push("3. 没有付费账号（U1 未决）：写操作、运行中状态、付费功能没有抓取，相关行只能 `source-insufficient`。");
md.push("4. `api.public`：按代码和契约门槛重算后为 " + statusCount(curApiPublic, "full") + " `full` / " + statusCount(curApiPublic, "partial") + " `partial` / " + statusCount(curApiPublic, "missing") + " `missing`（24/24 已由 B3 落地，契约测试见 `tests/public-api-openapi-contract.test.ts`）。`full` 只代表契约测试级：路由/方法/错误信封/限流档/鉴权调用都被静态断言，没有起 Next 与数据库做真实 HTTP 演练。" + (publicDowngraded.length ? "被门槛降级为 `partial`：" + publicDowngraded.join("；") + "。" : "") + extraMethodsNote);
md.push("5. `flags.*`：按 §4 B6 映射后 " + statusCount(curFlags, "partial") + " 个 replicate 开关有实现文件+测试（`partial`），" + statusCount(curFlags, "missing") + " 个仍 `missing`，" + statusCount(curFlags, "n/a") + " 个按 D4/第三方观测标 `n/a`；“src 里没有 `NEXT_PUBLIC_*` 字面量”不再等于无实现。");
md.push("6. app.query 的 licensed 原始响应不在仓库（只有录制快照和 rea README 的 hash 清单）；未录制查询清单已由 `scripts/apps-query-coverage.mjs` 产出到 `docs/biomni-parity/APP-QUERY-UNCAPTURED-20261110.md`（4 条模板 / 2408 个参数态）。");
md.push("7. `billing.trigger`：usage-settlement / per-turn / cost-cap / balance-precheck 四行均为 `partial`——`biomni-cost-guard.ts` + `tests/biomni-cost-guard.test.ts` 覆盖单回合/单会话上限、钱包下限和 HPC 提交前预检；计费触发时机仍是 run-terminal，不是 per-turn 计费。");
md.push("8. 上一版 `MANIFEST-20261109-COMPARISON.md` §7 的“公开 API 全部 missing”“WP2-2 尚未合并”“35 个开关大多 missing”是按旧 checkout/旧脚本写的，本版已按代码重算，见 §0 与第 4–7 条。");
md.push("");
writeFileSync(OUT_COMPARE, md.join("\n"));

console.log("rows", rows.length, "| byStatus", JSON.stringify(byStatus), "| byDomain", JSON.stringify(byDomain));
console.log("baseline", baseline.rows.length, JSON.stringify(baseByStatus), "-> current", rows.length, JSON.stringify(curByStatus));
console.log("api.public", publicFull, "full /", publicImplemented - publicFull, "partial /", publicMissing, "missing | unmatched methods", unmatchedApiMethods.length);
console.log("flags", JSON.stringify({ partial: statusCount(curFlags, "partial"), missing: statusCount(curFlags, "missing"), na: statusCount(curFlags, "n/a") }), "| billing", JSON.stringify({ partial: statusCount(curBilling, "partial"), missing: statusCount(curBilling, "missing") }));
console.log("added", addedIds.length, "removed", removedIds.length, "statusChanged", statusChanged.length, "| wrote", rel(OUT) + ", " + rel(OUT_COMPARE) + ", " + rel(OUT_FLAGS));
