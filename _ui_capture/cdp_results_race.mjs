import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pickTarget() {
  const list = await (await fetch(ENDPOINT + "/json/list")).json();
  const p = list.filter((t) => t.type === "page").find((t) => (t.url || "").includes("phylo.bio") && !(t.url || "").includes("signin"));
  if (!p) throw new Error("no tab");
  return p;
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url); this.id = 0; this.pending = new Map(); this.handlers = new Map();
    this.ready = new Promise((res, rej) => { this.ws.addEventListener("open", () => res()); this.ws.addEventListener("error", (e) => rej(e)); });
    this.ws.addEventListener("message", (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id); this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      } else if (msg.method && this.handlers.has(msg.method)) {
        for (const fn of this.handlers.get(msg.method)) fn(msg.params);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  once(method, timeoutMs) {
    return new Promise((resolve) => { let done = false; const fn = (p) => { if (done) return; done = true; resolve(p); }; this.on(method, fn); if (timeoutMs) setTimeout(() => fn(null), timeoutMs); });
  }
  close() { try { this.ws.close(); } catch {} }
}

const target = await pickTarget();
const cdp = new CDP(target.webSocketDebuggerUrl);
await cdp.ready;
await cdp.send("Page.enable"); await cdp.send("Runtime.enable"); await cdp.send("DOM.enable");
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1680, height: 1050, deviceScaleFactor: 1, mobile: false });

async function evalJSON(expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
  const v = res.result?.value;
  if (typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
  return v;
}
async function goto(path) {
  const loaded = cdp.once("Page.loadEventFired", 30000);
  await cdp.send("Page.navigate", { url: ORIGIN + path });
  await loaded;
}
async function clickAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
async function pressKey(key) {
  const d = { Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 } }[key] || { key, code: key };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...d });
}

async function collect() {
  return await evalJSON(`(() => {
    const s = getComputedStyle(document.documentElement);
    const rootVars = {};
    for (const k of ["background","foreground","primary","sidebar","radius","font-sans","link"]) rootVars[k] = s.getPropertyValue("--"+k).trim();
    return JSON.stringify({
      title: document.title, realPath: location.pathname+location.search+location.hash,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel=stylesheet]')).map(l=>l.getAttribute("href")).filter(Boolean),
      rootVars, nodeCount: document.querySelectorAll("*").length, classCount: document.querySelectorAll("[class]").length,
      bodyText: (document.body.innerText||"").replace(/\\s+/g," ").trim().slice(0,4500),
    });
  })()`);
}

function updateIndex(entry, sectionKey, sectionVal) {
  const indexPath = join(OUT, "index.json");
  let idx = { pages: [] };
  try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
  const bySlug = new Map((idx.pages||[]).map(x => [x.slug, x]));
  if (entry?.slug) bySlug.set(entry.slug, entry);
  const disk = readdirSync(OUT).filter(f => f.endsWith(".html")).map(f => f.replace(/\\.html$/, ""));
  const out = {
    capturedAt: new Date().toISOString(), origin: ORIGIN, viewport: { width: 1680, height: 1050 },
    totalOnDisk: disk.length, pages: [...bySlug.values()], diskSlugs: disk.sort(),
    note: "compute + results + followup",
    lastComputeTabs: idx.lastComputeTabs, lastResultsTools: idx.lastResultsTools,
    lastFollowup: idx.lastFollowup, lastBatch: idx.lastBatch,
  };
  if (sectionKey) out[sectionKey] = sectionVal;
  writeFileSync(indexPath, JSON.stringify(out, null, 2));
}

async function dump(slug, kind, meta={}) {
  const data = await collect();
  writeFileSync(join(OUT, slug+".html"), data.html, "utf8");
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug+".png"), Buffer.from(shot.data, "base64"));
  const entry = {
    path: (data.realPath||"")+"#"+slug, realPath: data.realPath, slug, title: data.title,
    nodeCount: data.nodeCount, classCount: data.classCount, stylesheets: data.stylesheets,
    rootVars: data.rootVars, kind, empty: false, ...meta, capturedAt: new Date().toISOString(),
  };
  updateIndex(entry);
  return { data, entry };
}

async function listTasks() {
  return await evalJSON(`(() => {
    const out = [];
    for (const a of document.querySelectorAll("a[href*='/tasks/sess_']")) {
      const href = a.getAttribute("href");
      const t = (a.innerText||"").replace(/\\s+/g," ").trim().slice(0,80);
      out.push({ href, t });
    }
    // also buttons that navigate
    return JSON.stringify({ tasks: out.slice(0, 30), path: location.pathname });
  })()`);
}

async function snapshotToolbar() {
  return await evalJSON(`(() => {
    const keys = ["List view","Column view","Grid view","Time","Filter files","Refresh results","Download","Go to root","Home"];
    const found = {};
    for (const el of document.querySelectorAll("button,[role=button],input,a,[title]")) {
      const al = el.getAttribute("aria-label") || "";
      const title = el.getAttribute("title") || "";
      const ph = el.getAttribute("placeholder") || "";
      const tx = (el.innerText||"").trim().replace(/\\s+/g," ");
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.x < window.innerWidth * 0.4) continue;
      const st = getComputedStyle(el);
      if (st.display==="none"||st.visibility==="hidden") continue;
      for (const k of keys) {
        if (al === k || title === k || ph.startsWith(k) || tx === k || al.startsWith(k) || ph.includes(k)) {
          if (!found[k]) found[k] = { label: k, al, title, ph, tx: tx.slice(0,40), tag: el.tagName,
            x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
        }
      }
    }
    return JSON.stringify({
      found, count: Object.keys(found).length,
      hasEmpty: (document.body.innerText||"").includes("暂无结果"),
      hasFilter: !!found["Filter files"] || (document.body.innerText||"").includes("Filter files"),
    });
  })()`);
}

// Enumerate tasks from sidebar
await goto("/projects/proj_8c9b116ac5/tasks/sess_1f66300dc2b1");
await sleep(2500);
const tasks = await listTasks();
console.log("tasks", JSON.stringify(tasks));
writeFileSync(join(OUT, "_tasks_list.json"), JSON.stringify(tasks, null, 2));

const paths = [];
const seen = new Set();
for (const t of (tasks.tasks || [])) {
  const m = (t.href || "").match(/\/projects\/[^/]+\/tasks\/sess_[a-z0-9]+/);
  if (m && !seen.has(m[0])) { seen.add(m[0]); paths.push(m[0]); }
}
if (!paths.length) {
  paths.push(
    "/projects/proj_8c9b116ac5/tasks/sess_1f66300dc2b1",
    "/projects/proj_8c9b116ac5/tasks/sess_210c5928a7d0",
    "/projects/proj_8c9b116ac5/tasks/sess_28e869298616",
    "/projects/proj_8c9b116ac5/tasks/sess_e45bf8311e79",
    "/projects/proj_8c9b116ac5/tasks/sess_fe126540427e",
  );
}
console.log("paths", paths);

let best = null;
for (const path of paths) {
  console.log("nav", path);
  await goto(path);
  // poll rapidly for toolbar for up to ~8s
  for (let i = 0; i < 16; i++) {
    await sleep(500);
    const snap = await snapshotToolbar();
    if (i === 0 || snap.count > 0) console.log("snap", i, "count="+snap.count, "empty="+snap.hasEmpty, Object.keys(snap.found||{}));
    if (snap.count >= 3 && (snap.found["List view"] || snap.found["Filter files"])) {
      best = { path, snap };
      break;
    }
  }
  if (best) break;
}

const report = [];
if (!best) {
  console.log("NO_TOOLBAR_FOUND");
  // still dump current
  const snap = await snapshotToolbar();
  report.push({ ok: false, failReason: "toolbar_never_appeared", lastSnap: snap });
  writeFileSync(join(OUT, "_results_toolbar_report.json"), JSON.stringify({ report }, null, 2));
  console.log(JSON.stringify(report, null, 2));
  cdp.close();
  process.exit(0);
}

console.log("BEST", best.path, Object.keys(best.snap.found));
// DO NOT click collapse. Immediately dump baseline then click each tool using fresh coords each time.
await dump("ui__results_list", "results-panel", { session: best.path, note: "baseline with toolbar" });
report.push({ slug: "ui__results_list", ok: true, label: "baseline", tools: Object.keys(best.snap.found) });

const plan = [
  { slug: "ui__results_view_list", key: "List view" },
  { slug: "ui__results_view_grid", key: "Column view", alt: "Grid view" },
  { slug: "ui__results_sort", key: "Time" },
  { slug: "ui__results_filter", key: "Filter files" },
  { slug: "ui__results_home", key: "Go to root", alt: "Home" },
  { slug: "ui__results_refresh", key: "Refresh results" },
];

for (const p of plan) {
  // refresh coords
  const snap = await snapshotToolbar();
  const el = snap.found[p.key] || (p.alt ? snap.found[p.alt] : null);
  if (!el) {
    // partial key match
    const k = Object.keys(snap.found || {}).find((x) => x.includes(p.key) || (p.alt && x.includes(p.alt)));
    if (!k) {
      report.push({ slug: p.slug, label: p.key, ok: false, failReason: "not_found_now", available: Object.keys(snap.found||{}) });
      console.log("MISS", p.slug, Object.keys(snap.found||{}));
      continue;
    }
    var use = snap.found[k];
  } else {
    var use = el;
  }
  await clickAt(use.x + use.w / 2, use.y + use.h / 2);
  await sleep(2000);
  const { data } = await dump(p.slug, "results-tool", { tabLabel: use.label || p.key, session: best.path });
  report.push({ slug: p.slug, label: use.label || p.key, nodes: data.nodeCount, ok: true, xy: [use.x, use.y] });
  console.log("OK", p.slug, data.nodeCount);
  if (p.slug === "ui__results_filter" || p.slug === "ui__results_sort") {
    await pressKey("Escape"); await sleep(300);
  }
}

// download skip
report.push({ slug: "ui__results_download", label: "Download", ok: false, failReason: "skipped_download_no_ui" });
report.push({ slug: "ui__results_close", label: "关闭", ok: false, failReason: "skipped_close_panel" });

// merge
let prev = [];
try { prev = JSON.parse(readFileSync(join(OUT, "_results_toolbar_report.json"), "utf8")).report || []; } catch {}
const bySlug = new Map();
for (const r of prev) if (r.slug) bySlug.set(r.slug, r);
for (const r of report) if (r.slug) bySlug.set(r.slug, r);
const merged = [...bySlug.values()];
writeFileSync(join(OUT, "_results_toolbar_report.json"), JSON.stringify({ session: best.path, snap: best.snap, report: merged, latest: report }, null, 2));
updateIndex(null, "lastResultsTools", merged);

console.log("==== SUMMARY RESULTS ====");
console.log(JSON.stringify(merged, null, 2));
cdp.close();
process.exit(0);
