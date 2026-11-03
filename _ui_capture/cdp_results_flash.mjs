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

// Single evaluate: find toolbar AND click a given label immediately (no round-trip delay)
async function findAndClick(labelSubstrings) {
  return await evalJSON(`(() => {
    const wants = ${JSON.stringify(labelSubstrings)};
    const keys = ["List view","Column view","Grid view","Time","Filter files","Refresh results","Download","Go to root","Home","Collapse"];
    const all = {};
    let clickTarget = null;
    for (const el of document.querySelectorAll("button,[role=button],input,a,[title]")) {
      const al = el.getAttribute("aria-label") || "";
      const title = el.getAttribute("title") || "";
      const ph = el.getAttribute("placeholder") || "";
      const tx = (el.innerText||"").trim().replace(/\\s+/g," ");
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.x < window.innerWidth * 0.4) continue;
      const st = getComputedStyle(el);
      if (st.display==="none"||st.visibility==="hidden"||Number(st.opacity)===0) continue;
      const blob = al + "|" + title + "|" + ph + "|" + tx;
      for (const k of keys) {
        if (al === k || title === k || ph.startsWith(k) || tx === k || al.startsWith(k) || ph.includes(k)) {
          if (!all[k]) all[k] = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), tag: el.tagName };
        }
      }
      for (const w of wants) {
        if (al === w || title === w || ph.startsWith(w) || tx === w || al.includes(w) || ph.includes(w) || title.includes(w)) {
          if (!clickTarget) clickTarget = { el, w, x: r.x, y: r.y, wdt: r.width, h: r.height, al, title, ph, tx };
        }
      }
    }
    if (clickTarget) {
      clickTarget.el.scrollIntoView({ block: "nearest" });
      clickTarget.el.click();
      // also return center for CDP click reinforcement
      return JSON.stringify({
        ok: true, clicked: clickTarget.w, all,
        rect: { x: clickTarget.x, y: clickTarget.y, w: clickTarget.wdt, h: clickTarget.h },
        meta: { al: clickTarget.al, title: clickTarget.title, ph: clickTarget.ph, tx: clickTarget.tx }
      });
    }
    return JSON.stringify({ ok: false, all, count: Object.keys(all).length });
  })()`);
}

async function waitToolbarAndClick(labels, maxMs = 10000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < maxMs) {
    last = await findAndClick(labels);
    if (last.ok) return last;
    if (last.count > 0) {
      // toolbar visible but label miss — try CDP click on known key
      const key = labels.find((l) => last.all[l]) || Object.keys(last.all || {})[0];
      if (key && last.all[key]) {
        const r = last.all[key];
        await clickAt(r.x + r.w / 2, r.y + r.h / 2);
        return { ok: true, clicked: key, all: last.all, rect: r, via: "cdp_coords" };
      }
    }
    await sleep(250);
  }
  return last || { ok: false };
}

const plan = [
  { slug: "ui__results_list", labels: null, baseline: true },
  { slug: "ui__results_view_list", labels: ["List view"] },
  { slug: "ui__results_view_grid", labels: ["Column view", "Grid view"] },
  { slug: "ui__results_sort", labels: ["Time"] },
  { slug: "ui__results_filter", labels: ["Filter files...", "Filter files"] },
  { slug: "ui__results_home", labels: ["Go to root", "Home"] },
  { slug: "ui__results_refresh", labels: ["Refresh results from storage", "Refresh results"] },
];

const report = [];

for (const p of plan) {
  console.log("===", p.slug);
  await goto(TASK);
  if (p.baseline) {
    // wait until toolbar flash, dump immediately (no click)
    const start = Date.now();
    let snap = null;
    while (Date.now() - start < 10000) {
      snap = await findAndClick(["__none__"]);
      if (snap.count >= 3) break;
      await sleep(250);
    }
    console.log("baseline snap", snap?.count, Object.keys(snap?.all || {}));
    const { data } = await dump(p.slug, "results-panel", { note: "baseline during/after flash", tools: Object.keys(snap?.all || {}) });
    report.push({ slug: p.slug, ok: true, nodes: data.nodeCount, tools: Object.keys(snap?.all || {}) });
    continue;
  }
  const clicked = await waitToolbarAndClick(p.labels, 12000);
  console.log("click", p.slug, JSON.stringify(clicked));
  if (!clicked?.ok) {
    report.push({ slug: p.slug, label: p.labels[0], ok: false, failReason: "toolbar_or_label_miss", available: Object.keys(clicked?.all || {}) });
    continue;
  }
  // reinforce with CDP click on rect
  if (clicked.rect) {
    const r = clicked.rect;
    await clickAt((r.x || 0) + (r.w || r.width || 20) / 2, (r.y || 0) + (r.h || 20) / 2);
  }
  await sleep(2000);
  const { data } = await dump(p.slug, "results-tool", { tabLabel: clicked.clicked || p.labels[0] });
  report.push({ slug: p.slug, label: clicked.clicked || p.labels[0], nodes: data.nodeCount, ok: true, via: clicked.via || "dom_click" });
  console.log("OK", p.slug, data.nodeCount);
  if (p.slug === "ui__results_filter" || p.slug === "ui__results_sort") {
    await pressKey("Escape"); await sleep(200);
  }
}

report.push({ slug: "ui__results_download", label: "Download", ok: false, failReason: "skipped_download_no_ui" });
report.push({ slug: "ui__results_close", label: "关闭", ok: false, failReason: "skipped_close_panel" });

let prev = [];
try { prev = JSON.parse(readFileSync(join(OUT, "_results_toolbar_report.json"), "utf8")).report || []; } catch {}
const bySlug = new Map();
for (const r of prev) if (r.slug) bySlug.set(r.slug, r);
for (const r of report) if (r.slug) bySlug.set(r.slug, r);
// keep prior collapse if ok
const merged = [...bySlug.values()];
writeFileSync(join(OUT, "_results_toolbar_report.json"), JSON.stringify({ report: merged, latest: report }, null, 2));
updateIndex(null, "lastResultsTools", merged);

console.log("==== SUMMARY RESULTS ====");
console.log(JSON.stringify(merged, null, 2));
cdp.close();
process.exit(0);
