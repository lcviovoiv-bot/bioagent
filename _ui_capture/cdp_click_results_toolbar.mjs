import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const TASK = "/projects/proj_8c9b116ac5/tasks/sess_1f66300dc2b1";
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
  await loaded; await sleep(3000);
}
async function pressKey(key) {
  const d = { Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 } }[key] || { key, code: key };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...d });
}
async function dismiss() { await pressKey("Escape"); await sleep(250); }
async function clickAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function collect() {
  return await evalJSON(`(() => {
    const s = getComputedStyle(document.documentElement);
    const rootVars = {};
    for (const k of ["background","foreground","primary","sidebar","radius","font-sans","link"]) rootVars[k] = s.getPropertyValue("--"+k).trim();
    const bodyText = (document.body.innerText||"").replace(/\\s+/g," ").trim().slice(0,4500);
    let rightText = "";
    for (const el of document.querySelectorAll("aside,section,div")) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth*0.52 || r.width<120 || r.height<120) continue;
      const t = (el.innerText||"").replace(/\\s+/g," ").trim();
      if (t.length > rightText.length) rightText = t.slice(0,1800);
    }
    return JSON.stringify({
      title: document.title, realPath: location.pathname+location.search+location.hash,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel=stylesheet]')).map(l=>l.getAttribute("href")).filter(Boolean),
      rootVars, nodeCount: document.querySelectorAll("*").length, classCount: document.querySelectorAll("[class]").length,
      bodyText, rightText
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
  return { data, entry };
}

async function findByLabels(labels) {
  return await evalJSON(`(() => {
    const labels = ${JSON.stringify(labels)};
    const out = [];
    for (const want of labels) {
      let hit = null;
      for (const el of document.querySelectorAll("button,[role=button],input,a,[title],div,span")) {
        const parts = [
          (el.innerText||"").trim().replace(/\\s+/g," "),
          el.getAttribute("aria-label")||"",
          el.getAttribute("title")||"",
          el.getAttribute("placeholder")||"",
        ];
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        if (r.x < window.innerWidth * 0.35) continue;
        const st = getComputedStyle(el);
        if (st.display==="none"||st.visibility==="hidden"||st.opacity==="0") continue;
        const matched = parts.some(p => p === want || p.startsWith(want) || p.includes(want));
        if (!matched) continue;
        // prefer exact / shorter
        const label = parts.find(p => p === want || p.startsWith(want) || p.includes(want)) || want;
        const score = (parts[0]===want?0:1) + (el.tagName==="BUTTON"||el.tagName==="INPUT"?0:2) + r.width/1000;
        if (!hit || score < hit.score) {
          hit = { label: label.slice(0,80), want, tag: el.tagName, score,
            x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
        }
      }
      if (hit) out.push(hit);
    }
    return JSON.stringify({ found: out });
  })()`);
}

const TARGETS = [
  { slug: "ui__results_collapse", labels: ["Collapse", "Expand", "结果 Collapse"], skipIf: null },
  { slug: "ui__results_view_list", labels: ["List view"] },
  { slug: "ui__results_view_grid", labels: ["Column view", "Grid view"] },
  { slug: "ui__results_sort", labels: ["Time", "Sort"] },
  { slug: "ui__results_filter", labels: ["Filter files...", "Filter files"] },
  { slug: "ui__results_home", labels: ["Go to root", "Home"] },
  { slug: "ui__results_refresh", labels: ["Refresh results from storage", "Refresh"] },
  { slug: "ui__results_download", labels: ["Download"], skip: "skipped_download_no_ui" },
];

console.log("goto", TASK);
await goto(TASK);
await dismiss();
await sleep(2000);

// Try to expand results / wait for toolbar
for (let i = 0; i < 5; i++) {
  const probe = await findByLabels(["List view", "Column view", "Filter files...", "Time"]);
  console.log("probe", i, probe);
  if ((probe.found || []).length >= 2) break;
  await evalJSON(`(() => {
    for (const el of document.querySelectorAll("button,div,span,[aria-expanded]")) {
      const t = (el.innerText||"").trim().split("\\n")[0];
      if (t === "结果" || t.startsWith("结果")) { (el.closest("button,[aria-expanded],[role=button]")||el).click(); return 1; }
    }
    return 0;
  })()`);
  await sleep(1500);
}

const report = [];
// baseline
{
  const { data, entry } = await dump("ui__results_list", "results-panel", { note: "baseline" });
  updateIndex(entry);
  report.push({ slug: "ui__results_list", nodes: data.nodeCount, ok: true, label: "baseline" });
}

for (const t of TARGETS) {
  if (t.skip) {
    report.push({ slug: t.slug, label: t.labels[0], nodes: 0, ok: false, failReason: t.skip });
    continue;
  }
  try {
    const hit = await findByLabels(t.labels);
    console.log("find", t.slug, hit);
    const el = (hit.found || [])[0];
    if (!el) {
      report.push({ slug: t.slug, label: t.labels[0], nodes: 0, ok: false, failReason: "not_found" });
      continue;
    }
    await clickAt(el.x + el.w / 2, el.y + el.h / 2);
    await sleep(2000);
    const { data, entry } = await dump(t.slug, "results-tool", { tabLabel: el.label });
    entry.empty = data.nodeCount < 200;
    updateIndex(entry);
    report.push({ slug: t.slug, label: el.label, nodes: data.nodeCount, ok: !entry.empty, retries: 0, xy: [el.x, el.y] });
    console.log("OK", t.slug, data.nodeCount, el.label);
    if (t.slug === "ui__results_filter" || t.slug === "ui__results_sort") {
      await dismiss();
      await sleep(300);
    }
  } catch (e) {
    report.push({ slug: t.slug, label: t.labels[0], nodes: 0, ok: false, failReason: String(e.message||e) });
  }
}

// merge with previous results report
let prev = [];
try { prev = JSON.parse(readFileSync(join(OUT, "_results_toolbar_report.json"), "utf8")).report || []; } catch {}
const bySlug = new Map();
for (const r of prev) bySlug.set(r.slug, r);
for (const r of report) bySlug.set(r.slug, r);
const merged = [...bySlug.values()];
writeFileSync(join(OUT, "_results_toolbar_report.json"), JSON.stringify({ report: merged, latest: report }, null, 2));
updateIndex(null, "lastResultsTools", merged);

console.log("==== SUMMARY RESULTS ====");
console.log(JSON.stringify(merged, null, 2));
cdp.close();
process.exit(0);
