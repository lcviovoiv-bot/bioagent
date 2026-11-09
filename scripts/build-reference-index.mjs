#!/usr/bin/env node
/**
 * Build docs/biomni-parity/REFERENCE-INDEX.json from committed capture artefacts.
 *
 * Scope: "route + state" references for the Biomni web UI (biomni.phylo.bio), merged
 * and de-duplicated from:
 *   - _ui_capture/pages/                     (index.json metadata + html/png)
 *   - docs/biomni-rebuild/biomni-full-audit-20261107/app/          (progress.json + pages + shots)
 *   - docs/biomni-rebuild/biomni-full-audit-20261107/site-click-tour-20261108/
 *   - docs/biomni-rebuild/biomni-full-audit-20261107/phylo-biomni/ (marketing snapshots, DOM only)
 *   - PR #492 branch cursor/biomni-fullpage-capabilities-20261108-0498 (read via git show, never merged)
 *   - PR #485 branch cursor/biomni-upstream-app-captures-890a          (read via git show, never merged)
 *   - docs/biomni-rebuild/biomni-deep-audit-20261108/ (cross-check only; no first-hand DOM/PNG)
 *
 * Hard rules implemented here:
 *   - only rows whose DOM/PNG files really exist (locally or on the pinned PR branch refs) are registered;
 *   - every id/state/route is derived from a committed file, never invented;
 *   - missing evidence => confidence "source-insufficient" with null fields, listed in the README;
 *   - deterministic output: no wall-clock timestamps, stable source order, stable sorting, LF newline.
 *
 * Usage:
 *   node scripts/build-reference-index.mjs            # write JSON + README
 *   node scripts/build-reference-index.mjs --check    # exit 1 if committed outputs are stale
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_JSON = "docs/biomni-parity/REFERENCE-INDEX.json";
const OUT_README = "docs/biomni-parity/REFERENCE-INDEX-README.md";
const CHECK = process.argv.includes("--check");

const TARGET_492 = "origin/cursor/biomni-fullpage-capabilities-20261108-0498";
const TARGET_485 = "origin/cursor/biomni-upstream-app-captures-890a";

const UI = "_ui_capture";
const FA = "docs/biomni-rebuild/biomni-full-audit-20261107";
const FA_APP = `${FA}/app`;
const TOUR = `${FA}/site-click-tour-20261108`;
const MARKETING = `${FA}/phylo-biomni`;
const PR492_DIR = "docs/biomni-rebuild/biomni-fullpage-capabilities-20261108/app-audit-20261107";
const PR485_DIR = "_ui_capture/upstream-apps";
const DEEP = "docs/biomni-rebuild/biomni-deep-audit-20261108";

const SOURCE_ORDER = [
  "_ui_capture",
  "biomni-full-audit-20261107-app",
  "site-click-tour-20261108",
  "biomni-fullpage-capabilities-20261108",
  "pr485-upstream-app-captures",
  "biomni-full-audit-20261107-marketing",
];
const SOURCE_PRIORITY = new Map(SOURCE_ORDER.map((id, i) => [id, i]));
const CONFIDENCE_ORDER = ["captured", "inferred", "source-insufficient"];
const CONFIDENCE_RANK = new Map(CONFIDENCE_ORDER.map((id, i) => [id, i]));
const PNG_KIND_RANK = { viewport: 0, fullpage: 1, none: 2 };

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------
const posix = (p) => p.split(sep).join("/");
const readText = (rel) => readFileSync(join(ROOT, rel), "utf8").replace(/^\uFEFF/, "");
const readJson = (rel) => JSON.parse(readText(rel));
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sha1 = (s) => createHash("sha1").update(String(s)).digest("hex");

function slug(text, max = 72) {
  const out = String(text)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max);
  return out || "x";
}

function firstLine(text) {
  return String(text || "").split(/\r?\n/)[0].trim();
}

function normalizeIso(value) {
  if (!value) return null;
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T00:00:00Z`;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** "2026-11-07 23:05:55 Asia/Shanghai (UTC+8)" -> "2026-11-07T15:05:55Z" */
function parseShanghai(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) Asia\/Shanghai \(UTC\+8\)$/.exec(String(value || "").trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  return new Date(Date.UTC(y, mo - 1, d, h - 8, mi, s)).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function routeFromUrl(url) {
  if (!url) return null;
  const s = String(url).trim();
  if (s.startsWith("/")) return s;
  if (s.startsWith("blob:")) return s;
  const m = /^https?:\/\/[^/]+/i.exec(s);
  if (!m) return null;
  const rest = s.slice(m[0].length);
  return rest.startsWith("/") ? rest : `/${rest}`;
}

function pathnameOf(route) {
  if (!route) return null;
  return route.split("#")[0].split("?")[0] || "/";
}

function queryOf(route) {
  if (!route) return "";
  const rest = route.split("#")[0];
  const i = rest.indexOf("?");
  return i === -1 ? "" : rest.slice(i + 1);
}

function safeSeg(seg) {
  return String(seg).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "x";
}

const ID_LIKE = /^(sess_|proj_|skill_|[0-9a-f]{16,})/;

/** State tokens that are explicitly encoded in the captured URL query string. */
function queryStateTokens(route) {
  let params;
  try {
    params = new URLSearchParams(queryOf(route));
  } catch {
    return [];
  }
  const tokens = [];
  const section = params.get("section");
  if (section) tokens.push(slug(section));
  const tab = params.get("tab");
  if (tab) tokens.push(slug(tab));
  const view = params.get("view");
  if (view) tokens.push(slug(view));
  const previewFile = params.get("previewFile");
  if (previewFile) tokens.push(`preview-${slug(basename(previewFile))}`);
  const hub = params.get("hub_entry_point");
  if (hub) tokens.push(`hub-entry-point-${slug(hub)}`);
  const pipeline = params.get("pipelineName");
  if (pipeline) tokens.push(`pipeline-${slug(pipeline)}`);
  const prompt = params.get("prompt");
  if (prompt) tokens.push(`prompt-prefill-${sha1(prompt).slice(0, 8)}`);
  if (tokens.length === 0) {
    // /files captures are scoped by drive + projectId even when no tab/view is selected.
    const drive = params.get("drive");
    if (drive) tokens.push(slug(drive));
    const projectId = params.get("projectId");
    if (projectId) tokens.push(`project-${slug(projectId)}`);
  }
  return tokens;
}

function pngDimsFromBuffer(buf) {
  if (buf && buf.length >= 24 && buf.toString("ascii", 1, 4) === "PNG") {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  return null;
}

const dimsCache = new Map();
function localPngDims(rel) {
  if (dimsCache.has(rel)) return dimsCache.get(rel);
  const abs = join(ROOT, rel);
  let dims = null;
  if (existsSync(abs)) dims = pngDimsFromBuffer(readFileSync(abs));
  dimsCache.set(rel, dims);
  return dims;
}

// ---------------------------------------------------------------------------
// git helpers (read-only; PR branches are never merged)
// ---------------------------------------------------------------------------
const gitCache = new Map();
function gitRaw(args) {
  const key = args.join("\u0000");
  if (gitCache.has(key)) return gitCache.get(key);
  const res = spawnSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd: ROOT,
    maxBuffer: 128 * 1024 * 1024,
    timeout: 300000,
    // The checkout is a blobless partial clone. Without this, any missing object
    // triggers an on-demand promisor fetch that can block on network access.
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
  });
  if (res.error) throw new Error(`git ${args.join(" ")} failed: ${res.error.message}`);
  const out = res.status === 0 ? res.stdout : null;
  gitCache.set(key, out);
  return out;
}

function gitText(ref, path) {
  const buf = gitRaw(["show", `${ref}:${path}`]);
  return buf ? buf.toString("utf8").replace(/^\uFEFF/, "") : null;
}

/** Path-limited tree listing. Never run a full-tree walk in this blobless clone. */
function gitTree(ref, dir) {
  const buf = gitRaw(["ls-tree", "-r", "--name-only", ref, "--", dir]);
  if (!buf) return null;
  return new Set(
    buf
      .toString("utf8")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

const branchCache = new Map();
/** One git spawn per ref: commit sha + commit time (also proves the ref exists). */
function branchInfo(ref) {
  if (branchCache.has(ref)) return branchCache.get(ref);
  let info = { available: false, tip: null, capturedAt: null };
  const buf = gitRaw(["show", "-s", "--format=%H%x09%cI", ref]);
  if (buf) {
    const [tip, iso] = buf.toString("utf8").trim().split("\t");
    info = { available: Boolean(tip), tip: tip || null, capturedAt: normalizeIso(iso) };
  }
  branchCache.set(ref, info);
  return info;
}

const fileCommitCache = new Map();
/** Commit time for every file under one directory, from a single `git log` spawn. */
function batchFileCommitTimes(dirRel) {
  const buf = gitRaw(["log", "--format=%x01%cI", "--name-only", "--", dirRel]);
  const map = new Map();
  if (!buf) return map;
  let current = null;
  for (const rawLine of buf.toString("utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("\u0001")) {
      current = normalizeIso(line.slice(1).trim());
      continue;
    }
    if (current && !map.has(line)) map.set(line, current);
  }
  return map;
}

const fileCommitTimes = batchFileCommitTimes(`${UI}/pages`);
function gitFileCommitIso(rel) {
  if (fileCommitCache.has(rel)) return fileCommitCache.get(rel);
  const iso = fileCommitTimes.get(rel) || null;
  fileCommitCache.set(rel, iso);
  return iso;
}

// ---------------------------------------------------------------------------
// candidate model
// ---------------------------------------------------------------------------
const candidates = [];
const unparsed = [];
const branchMeta = {};

function addCandidate(entry) {
  candidates.push(entry);
}

function decideConfidence({ route, domExists, pngExists, capturedAt, capturedAtFromRecord, routeFromRecord }) {
  if (!route || !domExists || !pngExists || !capturedAt) return "source-insufficient";
  if (capturedAtFromRecord && routeFromRecord) return "captured";
  return "inferred";
}

function rankTuple(c) {
  return [
    CONFIDENCE_RANK.get(c.confidence) ?? 9,
    c.dom && c.png ? 0 : 1,
    PNG_KIND_RANK[c.pngKind] ?? 2,
    SOURCE_PRIORITY.get(c.source) ?? 99,
    c.capturedAt ? 0 : 1,
  ];
}

function cmpTuple(a, b) {
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function stableCandidateString(c) {
  return JSON.stringify([c.route, c.state, c.viewport, c.dom, c.png, c.capturedAt, c.source, c.confidence]);
}

// ---------------------------------------------------------------------------
// route keys / ids
// ---------------------------------------------------------------------------
function blobRouteKey(slugValue) {
  const parts = String(slugValue).split("__");
  if (parts[0] === "ui") parts.shift();
  let app = null;
  if (parts[0] && parts[0].startsWith("app_")) app = parts.shift().slice(4).replace(/_/g, "-");
  return app ? `iframe.${safeSeg(app)}` : "iframe";
}

function routeKey(route, slugForBlob) {
  if (!route) return "unknown";
  if (String(route).startsWith("blob:")) return blobRouteKey(slugForBlob);
  const pathname = pathnameOf(route) || "/";
  let m;
  if (pathname === "/") return "root";
  if ((m = /^\/projects\/([^/]+)\/tasks\/([^/]+)$/.exec(pathname))) return `task.${safeSeg(m[1])}.${safeSeg(m[2])}`;
  if ((m = /^\/projects\/([^/]+)\/tasks$/.exec(pathname))) return `project.${safeSeg(m[1])}.tasks`;
  if (pathname === "/projects/new") return "projects.new";
  if ((m = /^\/projects\/([^/]+)$/.exec(pathname))) return `project.${safeSeg(m[1])}`;
  if ((m = /^\/skills\/([^/]+)$/.exec(pathname))) return `skill.${safeSeg(m[1])}`;
  if (pathname === "/workspaces/new") return "workspaces.new";
  if (pathname === "/p/session") return "p.session";
  const segs = pathname.split("/").filter(Boolean).map(safeSeg);
  return segs.length ? segs.join(".") : "root";
}

function makeId(route, state, slugForBlob) {
  return `${routeKey(route, slugForBlob)}.${slug(state, 80)}`;
}

// ---------------------------------------------------------------------------
// state derivation
// ---------------------------------------------------------------------------
function uiCaptureState(page, route) {
  if (page.slug === "root") return "default";
  const pathname = pathnameOf(route) || "";
  const routeSegs = pathname.startsWith("blob:") ? [] : pathname.split("/").filter(Boolean);
  let parts = String(page.slug).split("__");
  if (parts[0] === "ui") parts = parts.slice(1);
  if (parts[0] && parts[0].startsWith("app_")) parts.shift();
  if (parts.length && routeSegs.length && (parts[0] === routeSegs[0] || routeSegs[0].startsWith(parts[0]))) parts.shift();
  const rest = parts.filter((p) => !routeSegs.includes(p) && !ID_LIKE.test(p));
  let state = rest.length ? rest.join("-").replace(/_/g, "-") : queryStateTokens(route).join("-") || "default";
  if (page.empty) state = `${state}-empty`;
  return state;
}

function urlRecordState(route, { finalUrl = null, sourceKind = "generic", name = "", before = null, clicked = "" } = {}) {
  const finalRoute = routeFromUrl(finalUrl);
  if (finalRoute && pathnameOf(finalRoute) !== pathnameOf(route)) {
    const target = pathnameOf(finalRoute) || "/";
    return `redirected-${target === "/" ? "root" : safeSeg(target.split("/").filter(Boolean).join("-"))}`;
  }
  const tokens = queryStateTokens(route);
  if (sourceKind === "tour" && name.startsWith("click_")) {
    const beforeRoute = routeFromUrl(before);
    const clickedLabel = firstLine(clicked) || name.slice("click_".length);
    if (beforeRoute && beforeRoute === route) return `after-click-${slug(clickedLabel, 48)}`;
    return tokens.join("-") || "default";
  }
  if (sourceKind === "tour" && (name.startsWith("seed_") || name.startsWith("preview_") || name.startsWith("extra_"))) {
    return tokens.join("-") || "default";
  }
  return tokens.join("-") || "default";
}

// ---------------------------------------------------------------------------
// source adapters
// ---------------------------------------------------------------------------

// 1) _ui_capture/pages/index.json (capture metadata + html/png)
const uiIndex = readJson(`${UI}/pages/index.json`);
const uiIndexViewport = `${uiIndex.viewport.width}x${uiIndex.viewport.height}`;
const uiIndexSlugs = new Set();
for (const page of uiIndex.pages) {
  uiIndexSlugs.add(page.slug);
  const domRel = `${UI}/pages/${page.slug}.html`;
  const pngRel = `${UI}/pages/${page.slug}.png`;
  const domExists = existsSync(join(ROOT, domRel));
  const pngExists = existsSync(join(ROOT, pngRel));
  const route = page.realPath || page.path || null;
  const state = uiCaptureState(page, route);
  const capturedAt = normalizeIso(page.capturedAt || uiIndex.capturedAt);
  const confidence = decideConfidence({
    route,
    domExists,
    pngExists,
    capturedAt,
    capturedAtFromRecord: Boolean(page.capturedAt),
    routeFromRecord: Boolean(page.realPath || page.path),
  });
  addCandidate({
    id: makeId(route, state, page.slug),
    route,
    state,
    viewport: uiIndexViewport,
    dom: domExists ? domRel : null,
    png: pngExists ? pngRel : null,
    capturedAt,
    source: "_ui_capture",
    confidence,
    pngKind: pngExists ? "viewport" : "none",
    slugForId: page.slug,
  });
}

// 1b) _ui_capture/pages artefacts without index.json metadata: decode the route from
// the file name only where the mapping is unambiguous and matches a captured Biomni route.
function decodeUiDiskRoute(slugValue) {
  if (slugValue === "root") return "/";
  if (["new", "pipelines", "projects", "settings", "skills"].includes(slugValue)) return `/${slugValue}`;
  if (/^pipelines__page-[0-9a-f]+$/.test(slugValue)) return "/pipelines";
  if (/^projects__new__page-[0-9a-f]+$/.test(slugValue)) return "/projects/new";
  if (/^skills__page-[0-9a-f]+$/.test(slugValue)) return "/skills";
  let m;
  if ((m = /^projects__(proj_[0-9a-f]+)$/.exec(slugValue))) return `/projects/${m[1]}`;
  if ((m = /^projects__(proj_[0-9a-f]+)__tasks__(sess_[0-9a-f]+)$/.exec(slugValue))) {
    return `/projects/${m[1]}/tasks/${m[2]}`;
  }
  if ((m = /^skills__(skill_[0-9a-f]+)$/.exec(slugValue))) return `/skills/${m[1]}`;
  return null;
}

function classifyExcludedUiFile(slugValue) {
  if (/logo|favicon/.test(slugValue)) return "asset capture (not a page route)";
  if (["account", "billing", "help", "hpc-jobs", "sessions", "workbench"].includes(slugValue)) {
    return "route name not present in the captured Biomni IA and no capture metadata";
  }
  return "no capture metadata and file name does not encode a route";
}

const uiDiskHtml = readdirSync(join(ROOT, UI, "pages"))
  .filter((f) => f.endsWith(".html"))
  .map((f) => f.slice(0, -5))
  .sort(cmpStr);
const uiDiskOnly = uiDiskHtml.filter((s) => !uiIndexSlugs.has(s));
for (const slugValue of uiDiskOnly) {
  const route = decodeUiDiskRoute(slugValue);
  if (!route) continue;
  const domRel = `${UI}/pages/${slugValue}.html`;
  const pngRel = `${UI}/pages/${slugValue}.png`;
  const domExists = existsSync(join(ROOT, domRel));
  const pngExists = existsSync(join(ROOT, pngRel));
  const dims = localPngDims(pngRel);
  const viewport = dims ? `${dims.width}x${dims.height}` : null;
  const capturedAt = gitFileCommitIso(domRel);
  const state = uiCaptureState({ slug: slugValue, empty: false }, route);
  const confidence = decideConfidence({
    route,
    domExists,
    pngExists,
    capturedAt,
    capturedAtFromRecord: false,
    routeFromRecord: false,
  });
  addCandidate({
    id: makeId(route, state, slugValue),
    route,
    state,
    viewport,
    dom: domExists ? domRel : null,
    png: pngExists ? pngRel : null,
    capturedAt,
    source: "_ui_capture",
    confidence,
    pngKind: pngExists ? "viewport" : "none",
    slugForId: slugValue,
  });
}
const uiExcluded = uiDiskOnly.filter((s) => decodeUiDiskRoute(s) === null);
unparsed.push({
  source: `${UI}/pages (html/png without index.json metadata)`,
  count: uiExcluded.length,
  files: uiExcluded.map((s) => `${s} (${classifyExcludedUiFile(s)})`),
  reason: "route cannot be decoded from the committed file name; not registered (routes are not invented).",
});

// 2) biomni-full-audit-20261107/app (109 app pages; DOM text + 1920x897 shots)
const faReport = readJson(`${FA}/REPORT.json`);
const faCapturedAt = parseShanghai(faReport.generated_at);
const faApp = readJson(`${FA_APP}/progress.json`);
const faAppByUrl = new Map();
const faAppPngNull = [];
for (const record of faApp.results) {
  faAppByUrl.set(record.url, record);
  const route = routeFromUrl(record.url);
  const state = urlRecordState(route, { finalUrl: record.final_url });
  const txtBase = record.txt ? basename(record.txt) : null;
  const domRel = txtBase ? `${FA_APP}/pages/${txtBase}` : null;
  const pngBase = record.png ? basename(record.png) : null;
  const pngRel = pngBase ? `${FA_APP}/shots/${pngBase}` : null;
  const domExists = Boolean(domRel) && existsSync(join(ROOT, domRel));
  const pngExists = Boolean(pngRel) && existsSync(join(ROOT, pngRel));
  const dims = pngExists ? localPngDims(pngRel) : null;
  const viewport = dims ? `${dims.width}x${dims.height}` : null;
  const confidence = decideConfidence({
    route,
    domExists,
    pngExists,
    capturedAt: faCapturedAt,
    capturedAtFromRecord: false,
    routeFromRecord: true,
  });
  addCandidate({
    id: makeId(route, state, null),
    route,
    state,
    viewport,
    dom: domExists ? domRel : null,
    png: pngExists ? pngRel : null,
    capturedAt: faCapturedAt,
    source: "biomni-full-audit-20261107-app",
    confidence,
    pngKind: pngExists ? "viewport" : "none",
  });
  if (!pngExists) faAppPngNull.push({ url: record.url, txt: txtBase, pngField: record.png });
}

// 3) site-click-tour-20261108 (43 captures: DOM text + shots, per-capture click log)
const tourCapturedAt = normalizeIso(gitRaw(["log", "-1", "--format=%cI", "--", TOUR])?.toString("utf8").trim());
const tourProgress = readJson(`${TOUR}/progress.json`);
const tourPageFiles = new Set(readdirSync(join(ROOT, TOUR, "pages")));
const tourShotFiles = new Set(readdirSync(join(ROOT, TOUR, "shots")));

function findTourArtifact(record, kind) {
  const declared = kind === "png" ? record.png : record.txt;
  const folder = kind === "png" ? "shots" : "pages";
  const files = kind === "png" ? tourShotFiles : tourPageFiles;
  if (declared) {
    const name = basename(declared);
    if (files.has(name)) return `${TOUR}/${folder}/${name}`;
  }
  const prefix = `${String(record.i).padStart(3, "0")}_`;
  const hit = [...files].filter((f) => f.startsWith(prefix)).sort(cmpStr)[0];
  return hit ? `${TOUR}/${folder}/${hit}` : null;
}

for (const record of tourProgress.results) {
  const route = routeFromUrl(record.url);
  const state = urlRecordState(route, {
    sourceKind: "tour",
    name: record.name || "",
    before: record.before || null,
    clicked: record.clicked || "",
  });
  const domRel = findTourArtifact(record, "txt");
  const pngRel = findTourArtifact(record, "png");
  const domExists = Boolean(domRel) && existsSync(join(ROOT, domRel));
  const pngExists = Boolean(pngRel) && existsSync(join(ROOT, pngRel));
  const dims = pngExists ? localPngDims(pngRel) : null;
  const viewport = dims ? `${dims.width}x${dims.height}` : null;
  const confidence = decideConfidence({
    route,
    domExists,
    pngExists,
    capturedAt: tourCapturedAt,
    capturedAtFromRecord: false,
    routeFromRecord: true,
  });
  addCandidate({
    id: makeId(route, state, null),
    route,
    state,
    viewport,
    dom: domExists ? domRel : null,
    png: pngExists ? pngRel : null,
    capturedAt: tourCapturedAt,
    source: "site-click-tour-20261108",
    confidence,
    pngKind: pngExists ? "viewport" : "none",
  });
}

// 4) PR #492 branch: fullpage shots + copied DOM text (git show only; PR not merged)
const pr492Info = branchInfo(TARGET_492);
const pr492Available = pr492Info.available;
let pr492Stats = { urls: 0, shots: 0, shotsPresent: 0, domPresent: 0, pngMissing: 0, capturedAt: null };
if (pr492Available) {
  branchMeta[TARGET_492] = { tip: pr492Info.tip, capturedAt: pr492Info.capturedAt };
  pr492Stats.capturedAt = branchMeta[TARGET_492].capturedAt;
  const tree = gitTree(TARGET_492, PR492_DIR);
  const reportText = gitText(TARGET_492, `${PR492_DIR}/repair_fullpage_report.json`);
  const report = reportText ? JSON.parse(reportText) : null;
  if (report && tree) {
    pr492Stats.urls = report.urls || report.results.length;
    pr492Stats.shots = report.results.length;
    for (const record of report.results) {
      const route = routeFromUrl(record.url);
      if (!route) continue;
      const appRecord = faAppByUrl.get(record.url);
      const state = urlRecordState(route, { finalUrl: appRecord ? appRecord.final_url : null });
      let domRel = null;
      // PR #492 pages/ copies the same file names as the full-audit app pages.
      const domBase = appRecord && appRecord.txt ? basename(appRecord.txt) : null;
      const candidateDom = domBase ? `${PR492_DIR}/pages/${domBase}` : null;
      if (candidateDom && tree.has(candidateDom)) domRel = candidateDom;
      const shotName = record.name ? `${record.name}.png` : null;
      const candidatePng = shotName ? `${PR492_DIR}/shots_fullpage/${shotName}` : null;
      const pngExists = Boolean(candidatePng) && tree.has(candidatePng);
      const pngRel = pngExists ? candidatePng : null;
      if (domRel) pr492Stats.domPresent += 1;
      if (pngExists) pr492Stats.shotsPresent += 1;
      else pr492Stats.pngMissing += 1;
      const viewport = pngExists && record.width && record.height ? `${record.width}x${record.height}` : null;
      const confidence = decideConfidence({
        route,
        domExists: Boolean(domRel),
        pngExists,
        capturedAt: pr492Stats.capturedAt,
        capturedAtFromRecord: false,
        routeFromRecord: true,
      });
      addCandidate({
        id: makeId(route, state, null),
        route,
        state,
        viewport,
        dom: domRel ? `git:${TARGET_492}:${domRel}` : null,
        png: pngRel ? `git:${TARGET_492}:${pngRel}` : null,
        capturedAt: pr492Stats.capturedAt,
        source: "biomni-fullpage-capabilities-20261108",
        confidence,
        pngKind: pngExists ? "fullpage" : "none",
      });
    }
  }
} else {
  unparsed.push({
    source: `PR #492 branch ${TARGET_492}`,
    count: 0,
    reason: "git ref not available in this checkout; nothing read from the branch (run git fetch to reproduce).",
  });
}

// 5) PR #485 branch: Atlas / MJFF upstream app captures (iframe DOM + app.query log; no PNG)
const pr485Info = branchInfo(TARGET_485);
const pr485Available = pr485Info.available;
let pr485Stats = { sessions: 0, dom: 0, png: 0, capturedAt: null };
if (pr485Available) {
  branchMeta[TARGET_485] = { tip: pr485Info.tip, capturedAt: pr485Info.capturedAt };
  const tree = gitTree(TARGET_485, PR485_DIR);
  const readme = gitText(TARGET_485, `${PR485_DIR}/README.md`) || "";
  const urlsText = gitText(TARGET_485, `${PR485_DIR}/urls.txt`) || "";
  const sessions = [];
  for (const m of readme.matchAll(/Session:\s*`?([^`\s]+)`?/g)) {
    const raw = m[1];
    if (!/^https:\/\//.test(raw)) continue;
    const route = routeFromUrl(raw);
    const sess = ((route || "").match(/tasks\/(sess_[0-9a-f]+)/) || [])[1];
    if (route && sess) sessions.push({ route, sess });
  }
  sessions.sort((a, b) => cmpStr(a.sess, b.sess));
  pr485Stats.sessions = sessions.length;
  for (const session of sessions) {
    const domRel = `${PR485_DIR}/${session.sess}/index__${session.sess}.html`;
    const domExists = Boolean(tree) && tree.has(domRel);
    if (domExists) pr485Stats.dom += 1;
    const captureText = gitText(TARGET_485, `${PR485_DIR}/${session.sess}/app-query-capture.json`);
    let state = "default";
    if (captureText) {
      const capture = JSON.parse(captureText);
      const phases = [...new Set((capture || []).map((e) => e && e.phase).filter(Boolean))];
      if (phases.length) state = slug(phases[0]);
    }
    const dateMatch = new RegExp(
      `# index\\.html \\(${session.sess}\\) status=200[^\\r\\n]*X-Amz-Date=(\\d{8}T\\d{6}Z)`,
    ).exec(urlsText);
    let capturedAt = null;
    if (dateMatch) {
      const raw = dateMatch[1];
      capturedAt = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T${raw.slice(9, 11)}:${raw.slice(11, 13)}:${raw.slice(13, 15)}Z`;
    }
    if (!capturedAt) capturedAt = branchMeta[TARGET_485].capturedAt;
    const confidence = decideConfidence({
      route: session.route,
      domExists,
      pngExists: false,
      capturedAt,
      capturedAtFromRecord: false,
      routeFromRecord: true,
    });
    addCandidate({
      id: makeId(session.route, state, null),
      route: session.route,
      state,
      viewport: null,
      dom: domExists ? `git:${TARGET_485}:${domRel}` : null,
      png: null,
      capturedAt,
      source: "pr485-upstream-app-captures",
      confidence,
      pngKind: "none",
    });
  }
} else {
  unparsed.push({
    source: `PR #485 branch ${TARGET_485}`,
    count: 0,
    reason: "git ref not available in this checkout; nothing read from the branch (run git fetch to reproduce).",
  });
}

// 6) biomni-full-audit-20261107/phylo-biomni (marketing HTML snapshots; DOM only, no PNG)
const marketingRows = [
  { route: "/", file: `${MARKETING}/biomni-phylo-bio-home.html` },
  { route: "/biomni", file: `${MARKETING}/phylo-bio-biomni.html` },
];
for (const row of marketingRows) {
  const domExists = existsSync(join(ROOT, row.file));
  const confidence = decideConfidence({
    route: row.route,
    domExists,
    pngExists: false,
    capturedAt: faCapturedAt,
    capturedAtFromRecord: false,
    routeFromRecord: true,
  });
  addCandidate({
    id: makeId(row.route, "default", null),
    route: row.route,
    state: "default",
    viewport: null,
    dom: domExists ? row.file : null,
    png: null,
    capturedAt: faCapturedAt,
    source: "biomni-full-audit-20261107-marketing",
    confidence,
    pngKind: "none",
  });
}

// ---------------------------------------------------------------------------
// de-duplicate: one row per (route, state); keep the strongest evidence
// ---------------------------------------------------------------------------
function dedupeRouteKey(route) {
  if (!route || String(route).startsWith("blob:")) return route;
  const qIdx = route.indexOf("?");
  if (qIdx === -1) return route;
  const path = route.slice(0, qIdx);
  let query = route.slice(qIdx + 1);
  let hash = "";
  const hIdx = query.indexOf("#");
  if (hIdx >= 0) {
    hash = query.slice(hIdx);
    query = query.slice(0, hIdx);
  }
  // Drop empty-valued parameters (e.g. `path=`) so the same UI state is not split in two.
  const params = query.split("&").filter((p) => p && !/^[^=]+=$/.test(p));
  return params.length ? `${path}?${params.join("&")}${hash}` : `${path}${hash}`;
}

const merged = new Map();
for (const candidate of candidates) {
  const key = `${dedupeRouteKey(candidate.route)}\u0000${candidate.state}`;
  const existing = merged.get(key);
  if (!existing) {
    merged.set(key, candidate);
    continue;
  }
  const cmp = cmpTuple(rankTuple(candidate), rankTuple(existing));
  if (cmp < 0 || (cmp === 0 && cmpStr(stableCandidateString(candidate), stableCandidateString(existing)) < 0)) {
    merged.set(key, candidate);
  }
}

let entries = [...merged.values()].map((c) => ({
  id: c.id,
  route: c.route,
  state: c.state,
  viewport: c.viewport,
  dom: c.dom,
  png: c.png,
  capturedAt: c.capturedAt,
  source: c.source,
  confidence: c.confidence,
}));

function sortEntries(list) {
  return list.sort(
    (a, b) =>
      cmpStr(a.id, b.id) ||
      cmpStr(a.route || "", b.route || "") ||
      cmpStr(a.state, b.state) ||
      cmpStr(a.source, b.source),
  );
}

entries = sortEntries(entries);
// deterministic id collision suffix (different route/state can map to the same id)
const idSeen = new Map();
for (const entry of entries) {
  const base = entry.id;
  const n = (idSeen.get(base) || 0) + 1;
  idSeen.set(base, n);
  if (n > 1) entry.id = `${base}-${n}`;
}
entries = sortEntries(entries);

// ---------------------------------------------------------------------------
// statistics for the README (same in-memory data as the JSON)
// ---------------------------------------------------------------------------
const countBy = (list, keyFn) => {
  const map = new Map();
  for (const item of list) {
    const key = keyFn(item);
    map.set(key, (map.get(key) || 0) + 1);
  }
  return map;
};

function routeFamily(route) {
  if (!route) return "(none)";
  if (String(route).startsWith("blob:")) return "blob: iframe document";
  const pathname = pathnameOf(route) || "/";
  if (pathname === "/") return "/";
  if (/^\/projects\/[^/]+\/tasks\/[^/]+$/.test(pathname)) return "/projects/[project]/tasks/[session]";
  if (/^\/projects\/[^/]+\/tasks$/.test(pathname)) return "/projects/[project]/tasks";
  if (/^\/projects\/[^/]+$/.test(pathname)) return "/projects/[project]";
  if (pathname === "/projects/new") return "/projects/new";
  if (pathname === "/skills") return "/skills";
  if (/^\/skills\/[^/]+$/.test(pathname)) return "/skills/[skill]";
  if (pathname === "/pipelines") return "/pipelines";
  if (pathname === "/settings") return "/settings";
  if (pathname === "/files") return "/files";
  if (pathname === "/new") return "/new";
  if (pathname === "/workspaces/new") return "/workspaces/new";
  if (pathname === "/p/session") return "/p/session";
  return pathname;
}

const byConfidence = countBy(entries, (e) => e.confidence);
const bySource = countBy(entries, (e) => e.source);
const byFamily = countBy(entries, (e) => routeFamily(e.route));
const byArtifacts = countBy(entries, (e) => {
  if (e.dom && e.png) return "dom + png";
  if (e.dom) return "dom only";
  if (e.png) return "png only";
  return "neither";
});
const byState = countBy(entries, (e) => e.state);
const insufficientBySource = countBy(
  entries.filter((e) => e.confidence === "source-insufficient"),
  (e) => e.source,
);
const insufficientByReason = countBy(
  entries.filter((e) => e.confidence === "source-insufficient"),
  (e) => {
    const missing = [];
    if (!e.dom) missing.push("dom");
    if (!e.png) missing.push("png");
    if (!e.capturedAt) missing.push("capturedAt");
    if (!e.route) missing.push("route");
    return missing.length ? missing.join("+") : "other";
  },
);

const sourceRows = [
  {
    id: "_ui_capture",
    origin: `${UI}/pages/index.json + ${UI}/pages/*.html|png`,
    capturedAtBasis:
      "per-page capturedAt when present, else index.capturedAt; artefacts without index metadata use the file's git commit time",
  },
  {
    id: "biomni-full-audit-20261107-app",
    origin: `${FA_APP}/progress.json + pages/ + shots/`,
    capturedAtBasis: `${FA}/REPORT.json generated_at (Asia/Shanghai UTC+8 converted to UTC); audit-level timestamp`,
  },
  {
    id: "site-click-tour-20261108",
    origin: `${TOUR}/progress.json + pages/ + shots/`,
    capturedAtBasis: "git commit time of the capture directory (upper bound; the tour README only records the date)",
  },
  {
    id: "biomni-fullpage-capabilities-20261108",
    origin: `git:${TARGET_492}:${PR492_DIR} (PR #492, read via git show, never merged)`,
    capturedAtBasis: "commit time of the PR branch tip (upper bound)",
  },
  {
    id: "pr485-upstream-app-captures",
    origin: `git:${TARGET_485}:${PR485_DIR} (PR #485, read via git show, never merged)`,
    capturedAtBasis: "X-Amz-Date of the captured session index.html in urls.txt",
  },
  {
    id: "biomni-full-audit-20261107-marketing",
    origin: `${MARKETING}/*.html (marketing snapshots)`,
    capturedAtBasis: `${FA}/REPORT.json generated_at`,
  },
];

const unparsedRows = unparsed.map((u) => ({
  source: u.source,
  count: u.count,
  reason: u.reason,
  examples: (u.files || []).slice(0, 12).join(", "),
}));

// _ui_capture trees / verify / auxiliary files
const treesDir = `${UI}/trees`;
const verifyDir = `${UI}/verify`;
const treeCount = existsSync(join(ROOT, treesDir))
  ? readdirSync(join(ROOT, treesDir)).filter((f) => f.endsWith(".txt")).length
  : 0;
const verifyCount = existsSync(join(ROOT, verifyDir))
  ? readdirSync(join(ROOT, verifyDir)).filter((f) => f.endsWith(".png")).length
  : 0;
const uiRootFiles = existsSync(join(ROOT, UI))
  ? readdirSync(join(ROOT, UI)).filter((f) => statSync(join(ROOT, UI, f)).isFile()).length
  : 0;
unparsedRows.push({
  source: `${UI}/trees/*.txt`,
  count: treeCount,
  reason: "DOM text trees only (no PNG, no route capture record); cannot form a route+state DOM/PNG pair.",
  examples: "",
});
unparsedRows.push({
  source: `${UI}/verify/*.png`,
  count: verifyCount,
  reason: "verification screenshots only (no DOM, no route capture record).",
  examples: "",
});
unparsedRows.push({
  source: `${UI}/*.{mjs,cjs,js,py,json,log,txt} (root level)`,
  count: uiRootFiles,
  reason: "capture scripts, logs and probe reports, not route+state captures.",
  examples: "",
});

function countFiles(rel) {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) return 0;
  let n = 0;
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(dir, e.name));
      else n += 1;
    }
  };
  walk(abs);
  return n;
}
const faDocsPages = countFiles(`${FA}/pages`);
unparsedRows.push({
  source: `${FA}/pages/ (docs.biomni.phylo.bio content snapshots)`,
  count: faDocsPages,
  reason:
    "markdown content snapshots of the docs site: no DOM+PNG pair; docs parity is tracked separately (docs/biomni-rebuild/phylo-lab-docs*, blog-archive).",
  examples: "",
});

// deep-audit cross-check (no first-hand DOM/PNG)
const deepCsv = join(ROOT, DEEP, "data", "app-ia.csv");
let deepRows = 0;
let deepMatched = 0;
if (existsSync(deepCsv)) {
  const lines = readFileSync(deepCsv, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
  const header = lines[0].split(",");
  const pageIdx = header.indexOf("page");
  for (const line of lines.slice(1)) {
    const page = line.split(",")[pageIdx >= 0 ? pageIdx : 0];
    if (!page) continue;
    deepRows += 1;
    if (existsSync(join(ROOT, FA_APP, "pages", `${page}.txt`))) deepMatched += 1;
  }
}
unparsedRows.push({
  source: DEEP,
  count: deepRows,
  reason:
    `analysis-only audit: app-ia.csv has ${deepRows} route rows (${deepMatched} map 1:1 to the full-audit app page captures already registered above), ` +
    "but it has no first-hand DOM/PNG captures of its own, so it adds no independent rows (merged into source biomni-full-audit-20261107-app).",
  examples: "",
});

if (pr492Available) {
  unparsedRows.push({
    source: `PR #492 ${TARGET_492}`,
    count: pr492Stats.pngMissing,
    reason:
      `repair_fullpage_report.json references ${pr492Stats.shots} fullpage shots but only ${pr492Stats.shotsPresent} are present on the branch ` +
      `(${pr492Stats.domPresent}/${pr492Stats.shots} DOM text copies present); missing shots are not invented.`,
    examples: "",
  });
}
if (pr485Available) {
  unparsedRows.push({
    source: `PR #485 ${TARGET_485}`,
    count: pr485Stats.sessions,
    reason:
      `Atlas/MJFF upstream app captures: ${pr485Stats.dom}/${pr485Stats.sessions} iframe DOM files present, ${pr485Stats.png} PNG files ` +
      "(no screenshots were committed on the branch); the Atlas row is therefore source-insufficient and the MJFF row is merged into the stronger `_ui_capture` row for the same route+state.",
    examples: "",
  });
}

// ---------------------------------------------------------------------------
// JSON document
// ---------------------------------------------------------------------------
const sourcesDoc = sourceRows.map((row) => ({
  id: row.id,
  origin: row.origin,
  capturedAtBasis: row.capturedAtBasis,
  entries: bySource.get(row.id) || 0,
}));
if (pr492Available) {
  sourcesDoc.push({
    id: "pr492-branch-pin",
    origin: `${TARGET_492} @ ${branchMeta[TARGET_492].tip}`,
    capturedAtBasis: `tip commit time ${branchMeta[TARGET_492].capturedAt}`,
    entries: 0,
  });
}
if (pr485Available) {
  sourcesDoc.push({
    id: "pr485-branch-pin",
    origin: `${TARGET_485} @ ${branchMeta[TARGET_485].tip}`,
    capturedAtBasis: `tip commit time ${branchMeta[TARGET_485].capturedAt}`,
    entries: 0,
  });
}

const doc = {
  schema: "bioagent.biomni-parity-reference-index/v1",
  generatedBy: "scripts/build-reference-index.mjs",
  confidenceLevels: CONFIDENCE_ORDER,
  note:
    "One row per captured (route, state). PR #492 / #485 are read via git show and are never merged. " +
    "Missing evidence is marked source-insufficient, never invented.",
  sources: sourcesDoc,
  entriesCount: entries.length,
  entries,
};

const jsonText = `${JSON.stringify(doc, null, 2)}\n`;

// ---------------------------------------------------------------------------
// README (generated from the same in-memory data; numbers are computed, not typed)
// ---------------------------------------------------------------------------
function mdTable(headers, rows) {
  const esc = (v) => String(v ?? "").replace(/\|/g, "\\|");
  const lines = [
    `| ${headers.map(esc).join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${r.map(esc).join(" | ")} |`),
  ];
  return lines.join("\n");
}

function pct(n) {
  return entries.length ? `${((n / entries.length) * 100).toFixed(1)}%` : "0.0%";
}

function sortedDistribution(map, dir = "desc") {
  return [...map.entries()].sort((a, b) => (dir === "desc" ? b[1] - a[1] || cmpStr(a[0], b[0]) : a[1] - b[1] || cmpStr(a[0], b[0])));
}

const readmeLines = [];
const push = (...lines) => readmeLines.push(...lines);

push(
  "# REFERENCE-INDEX - captured route + state references",
  "",
  "> Generated by `scripts/build-reference-index.mjs`. Do not edit by hand: the numbers below and `REFERENCE-INDEX.json` are computed from the same in-memory rows.",
  "> Rebuild: `node scripts/build-reference-index.mjs`. Staleness check: `node scripts/build-reference-index.mjs --check`.",
  "",
  "## 1. Purpose and scope",
  "",
  "A traceable **route + state** capture index for the BioAgent x Biomni 1:1 replication (#496 section 4.1): every row points at DOM and/or PNG files that really exist in this repository (or on the pinned open PR branch refs), or is explicitly marked `source-insufficient`.",
  "It is meant to replace claims such as \"route returns 200 / page audit found 0 gaps\" with evidence-based references for WP2 (task-page state matrix), WP5 (pixel parity) and WP7.",
  "",
  "Scope: routes and in-page states of the `biomni.phylo.bio` web app (settings tabs, pipelines tabs, results/compute panels, task sessions, Atlas/MJFF app iframe states, ...), plus two marketing page snapshots from `phylo.bio/biomni` (DOM only, marked `source-insufficient`). Docs-site content pages, `_ui_capture/trees`, `_ui_capture/verify`, capture scripts and logs are not part of the index (see section 7).",
  "",
  "Hard constraints:",
  "",
  "- Only committed capture files are registered. PR #492 / #485 branch content is read with `git show <branch>:<path>`; no merge, no cherry-pick, no push.",
  "- `id` / `state` / `route` are deterministically derived from fields recorded in the captures (page URL, `realPath`, file name, click log, app-query phase). Nothing is invented.",
  "- If DOM, PNG or capture time is missing, the row stays with `confidence: \"source-insufficient\"` and `null` fields, and is listed in sections 6 and 7.",
  "- No wall-clock timestamp is written: two runs produce byte-identical output (stable sorting, LF newlines, no `generatedAt`).",
  "",
  `**Total rows: ${entries.length}** (captured ${byConfidence.get("captured") || 0} / inferred ${byConfidence.get("inferred") || 0} / source-insufficient ${byConfidence.get("source-insufficient") || 0})`,
  "",
  "## 2. Fields (#496 section 4.1)",
  "",
  mdTable(
    ["field", "type", "meaning"],
    [
      ["`id`", "string", "Unique stable id; built from route key + state (section 4), with `-2`, `-3` suffixes only when different route/state values collide."],
      ["`route`", "string", "Original captured URL path+query (`blob:` values are in-iframe documents and are kept as recorded)."],
      ["`state`", "string", "The page/panel state exercised by that capture; derivation rules in section 4."],
      ["`viewport`", "string|null", "Capture viewport (`WIDTHxHEIGHT`). `_ui_capture` is mostly 1680x1050; full-audit/tour shots are 1920x897; fullpage rows are stitched canvas sizes; `null` when there is no PNG."],
      ["`dom`", "string|null", "DOM text/HTML path (repo-relative; branch files are prefixed with `git:<ref>:`); `null` when not captured."],
      ["`png`", "string|null", "Screenshot path (same path convention); `null` when not captured/committed."],
      ["`capturedAt`", "string|null", "Capture time, UTC ISO8601 (second precision). When the source only provides a commit time, that commit time is used and labelled in section 3."],
      ["`source`", "string", "Source id; values in section 3."],
      ["`confidence`", "enum", "`captured` = DOM+PNG exist and the time comes from that capture record's own metadata; `inferred` = DOM+PNG exist but time/viewport/route is derived (batch time, commit time, decoded file name, PNG size); `source-insufficient` = route/DOM/PNG/capturedAt missing."],
    ],
  ),
  "",
  "`state` is not separately downgraded: every state is derived from recorded capture fields (URL query, click log, capture slug, app-query phase), not from a Biomni internal state machine. Section 4 lists the exact rules.",
  "",
  "The JSON file is an object with `schema`, `generatedBy`, `confidenceLevels`, `sources`, `entriesCount` and `entries`. Every element of `entries` has exactly the nine fields below.",
  "",
  "## 3. Sources and capturedAt basis",
  "",
  mdTable(
    ["source", "entry point", "rows", "capturedAt basis"],
    sourceRows.map((row) => [row.id, row.origin, String(bySource.get(row.id) || 0), row.capturedAtBasis]),
  ),
  "",
);
if (pr492Available || pr485Available) {
  push("Pinned branch refs:");
  push("");
  if (pr492Available) {
    push(`- PR #492 \`${TARGET_492}\` @ \`${branchMeta[TARGET_492].tip}\` (tip commit time ${branchMeta[TARGET_492].capturedAt})`);
  }
  if (pr485Available) {
    push(`- PR #485 \`${TARGET_485}\` @ \`${branchMeta[TARGET_485].tip}\` (tip commit time ${branchMeta[TARGET_485].capturedAt})`);
  }
  push("");
  push("Both PRs stay open. The index only reads their branch files via `git show`; the script never merges, cherry-picks or pushes.");
  push("");
  if (pr485Available) {
    push(
      `PR #485 has ${pr485Stats.sessions} sessions (Atlas, MJFF). The MJFF row (route \`/projects/proj_8c9b116ac5/tasks/sess_ccfd07a87353\`, state \`default\`) is merged into the stronger \`_ui_capture\` row for the same route+state, so ${bySource.get("pr485-upstream-app-captures") || 0} independent PR #485 row(s) remain (Atlas dashboard-load, DOM only).`,
    );
    push("");
  }
  push(
    "The marketing `/` snapshot is merged into the stronger `_ui_capture` root capture (same route+state); only `/biomni` remains an independent marketing row.",
  );
  push("");
}
push(
  "Branch files are referenced with a `git:<ref>:` prefix so they can be re-read directly:",
  "",
  "```powershell",
  `git show ${TARGET_492}:${PR492_DIR}/repair_fullpage_report.json`,
  `git show ${TARGET_485}:${PR485_DIR}/urls.txt`,
  "```",
  "",
  "## 4. id / state derivation rules",
  "",
  "### 4.1 id",
  "",
  "- route key: `/` -> `root`; `/projects/<p>/tasks/<s>` -> `task.<p>.<s>`; `/projects/<p>/tasks` -> `project.<p>.tasks`; `/projects/<p>` -> `project.<p>`; `/skills/<id>` -> `skill.<id>`; `/workspaces/new` -> `workspaces.new`; `/p/session` -> `p.session`; anything else joins path segments with `.`.",
  "- `blob:` routes: `iframe.<app>` where `<app>` is the `app_*` token of the capture slug.",
  "- `id = <route key>.<slug(state)>`; if different route/state pairs produce the same id, a deterministic `-2`, `-3` suffix is appended after sorting.",
  "",
  "### 4.2 state",
  "",
  "- URL query tokens first: `section`, `tab`, `view`, `previewFile`, `hub_entry_point`, `pipelineName`, `prompt` (prompt is shortened with the first 8 hex chars of its sha1 to avoid collisions); tokens are joined with `-`. When none of them exists, `/files` route context `drive` and `projectId` are used.",
  "- For `_ui_capture` pages, the capture slug is preferred after dropping `ui`, an `app_*` token and the first route segment: `settings__profile` -> `profile`, `ui__results_download_menu` -> `results-download-menu`, `ui__app_target_atlas__target_detail__genetics` -> `target-detail-genetics`.",
  "- site-click-tour: `click_*` where the URL did not change -> `after-click-<clicked label>`; navigation to a new URL -> query tokens; `seed_*` / `preview_*` / `extra_*` -> query tokens; otherwise `default`.",
  "- URL pathname differs from `final_url` pathname (an explicit redirect in the record) -> `redirected-<target>`.",
  "- Otherwise -> `default`; captures with `empty: true` get an `-empty` suffix.",
  "",
  "### 4.3 merge / de-duplication",
  "",
  "At most one row per `(route, state)`. The strongest evidence wins, compared in this order: confidence (captured > inferred > source-insufficient) -> DOM+PNG completeness -> PNG kind (viewport before fullpage) -> source priority (`_ui_capture` > full-audit app > tour > PR #492 > PR #485 > marketing) -> whether capturedAt exists.",
  "That is why the 109 same-URL records from full-audit app and PR #492 do not produce 218 rows: viewport shots win where the app capture has one and fullpage shots fill the rest. Some of those rows are then merged again with a stronger `_ui_capture` row for the same route+state.",
  "",
  "## 5. Statistics",
  "",
  "### 5.1 By confidence",
  "",
  mdTable(
    ["confidence", "rows", "share"],
    CONFIDENCE_ORDER.map((c) => [c, String(byConfidence.get(c) || 0), pct(byConfidence.get(c) || 0)]),
  ),
  "",
  "### 5.2 By route (aggregated by route family; raw per-row routes are in the JSON)",
  "",
  mdTable(
    ["route family", "rows", "share"],
    sortedDistribution(byFamily).map(([k, v]) => [k, String(v), pct(v)]),
  ),
  "",
  "### 5.3 By DOM/PNG completeness",
  "",
  mdTable(
    ["evidence", "rows"],
    sortedDistribution(byArtifacts).map(([k, v]) => [k, String(v)]),
  ),
  "",
  "### 5.4 By source",
  "",
  mdTable(
    ["source", "rows"],
    SOURCE_ORDER.map((id) => [id, String(bySource.get(id) || 0)]),
  ),
  "",
  "### 5.5 By state (top 20)",
  "",
  mdTable(
    ["state", "rows"],
    sortedDistribution(byState).slice(0, 20).map(([k, v]) => [k, String(v)]),
  ),
  "",
  "## 6. source-insufficient details",
  "",
  `Rows: ${byConfidence.get("source-insufficient") || 0}. Route/state are kept; missing DOM/PNG/time fields are \`null\` and are never filled in by guesswork.`,
  "",
  "### 6.1 By source",
  "",
  mdTable(
    ["source", "source-insufficient rows"],
    sortedDistribution(insufficientBySource).map(([k, v]) => [k, String(v)]),
  ),
  "",
  "### 6.2 By missing field",
  "",
  mdTable(
    ["missing fields", "rows"],
    sortedDistribution(insufficientByReason).map(([k, v]) => [k, String(v)]),
  ),
  "",
  `Common reasons: PR #492 has ${pr492Stats.shots} result records and only ${pr492Stats.shotsPresent} fullpage shots committed on the branch; PR #485 committed no screenshots (${pr485Stats.dom}/${pr485Stats.sessions} DOM files present); the full-audit app progress.json has ${faAppPngNull.length} rows with \`png: null\`; marketing snapshots have no PNG. \`app/settings-probe.png\` exists, but its record's \`png\` field is \`null\`, so it is not used as evidence for that row.`,
  "",
  "## 7. Sources that are not registered / cannot be parsed",
  "",
  mdTable(
    ["source", "count", "reason"],
    unparsedRows.map((r) => [r.source, String(r.count), r.reason + (r.examples ? ` examples: ${r.examples}` : "")]),
  ),
  "",
  "These sources either have no route+state metadata or no paired DOM+PNG evidence. Forcing them into the index would violate the \"never invent id/state\" rule, so they are listed here instead of becoming fake rows.",
  "",
  "## 8. Known limitations (must be read with the index)",
  "",
  "- **Viewport mismatch**: `_ui_capture` is 1680x1050; full-audit app and site-click-tour PNGs are actually 1920x897; PR #492 is 1920-wide stitched fullpage. The pixel environment (#496 section 4.3) requires 1680x1050 and 390-wide tiers; this index records what was really captured and does not promise one viewport.",
  "- **capturedAt precision**: several sources have no per-capture timestamp; the batch timestamp or commit time is used (labelled in section 3) and is an upper bound, not the exact capture instant.",
  "- **State naming**: derived from capture records (URL query / slug / click log / app-query phase), not from Biomni's internal state enum. The default/streaming/empty/error/aborted/replayed/retry/insufficient-balance/402 matrix from #496 still has to be completed by WP2 with real session captures.",
  "- **App iframe**: `blob:` rows describe the iframe document itself; the parent session route is recorded on the matching parent-shell row.",
  "- **Redirects / empty states**: `redirected-*` and `*-empty` are real captured states, not claims that a separate product page exists.",
  "- **Open PRs drift**: the index is pinned to the commit ids above. Re-running the script after a PR branch changes will show the change in the diff.",
  "",
  "## 9. Reproduce and verify",
  "",
  "```powershell",
  "node scripts/build-reference-index.mjs          # write the JSON + this README",
  "node scripts/build-reference-index.mjs --check  # fail if the committed outputs are stale",
  "```",
  "",
  "The script only performs read-only git operations (`show`, `ls-tree`, `log`) with `GIT_NO_LAZY_FETCH=1` (the checkout is a blobless partial clone; branch blobs must already be present, e.g. after a `git fetch`). It writes no git objects, changes no branch and merges no PR. Because no wall-clock data is embedded, two consecutive runs on the same checkout (with the same origin refs) are byte-identical. `docs/biomni-parity/.gitattributes` pins LF for the two generated files so a Windows checkout cannot silently convert them to CRLF.",
  "",
);

while (readmeLines.length && readmeLines[readmeLines.length - 1] === "") readmeLines.pop();
const readmeText = `${readmeLines.join("\n")}\n`;

// ---------------------------------------------------------------------------
// write or check
// ---------------------------------------------------------------------------
if (CHECK) {
  const failures = [];
  for (const [rel, expected] of [
    [OUT_JSON, jsonText],
    [OUT_README, readmeText],
  ]) {
    const abs = join(ROOT, rel);
    if (!existsSync(abs)) {
      failures.push(`${rel}: missing`);
      continue;
    }
    const actual = readFileSync(abs, "utf8");
    if (actual !== expected) {
      const a = createHash("sha256").update(actual).digest("hex");
      const e = createHash("sha256").update(expected).digest("hex");
      failures.push(`${rel}: stale (committed sha256=${a.slice(0, 16)} calculated=${e.slice(0, 16)})`);
    }
  }
  if (failures.length) {
    process.stderr.write(`REFERENCE-INDEX: check failed\n${failures.map((f) => `- ${f}`).join("\n")}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(`REFERENCE-INDEX: up to date (${entries.length} entries)\n`);
  }
} else {
  mkdirSync(join(ROOT, "docs", "biomni-parity"), { recursive: true });
  writeFileSync(join(ROOT, OUT_JSON), jsonText, "utf8");
  writeFileSync(join(ROOT, OUT_README), readmeText, "utf8");
  process.stdout.write(
    `REFERENCE-INDEX: wrote ${OUT_JSON} + ${OUT_README}\n` +
      `entries=${entries.length} captured=${byConfidence.get("captured") || 0} inferred=${byConfidence.get("inferred") || 0} ` +
      `source-insufficient=${byConfidence.get("source-insufficient") || 0}\n`,
  );
}
