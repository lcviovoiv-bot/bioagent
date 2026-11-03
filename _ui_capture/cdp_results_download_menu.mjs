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
console.log("target", target.url);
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

async function clickDownloadNow() {
  return await evalJSON(`(() => {
    for (const el of document.querySelectorAll("button,[role=button],a,[title]")) {
      const al = el.getAttribute("aria-label") || "";
      const title = el.getAttribute("title") || "";
      const tx = (el.innerText||"").trim();
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.x < window.innerWidth * 0.4) continue;
      const st = getComputedStyle(el);
      if (st.display==="none"||st.visibility==="hidden") continue;
      if (al === "Download" || title === "Download" || tx === "Download") {
        el.click();
        return JSON.stringify({ ok: true, al, title, tx, x: r.x, y: r.y, w: r.width, h: r.height });
      }
    }
    // inventory what's visible
    const all = [];
    for (const el of document.querySelectorAll("button,[role=button],[title]")) {
      const al = el.getAttribute("aria-label") || "";
      const title = el.getAttribute("title") || "";
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.4 || r.width < 4) continue;
      if (al || title) all.push({ al, title, x: Math.round(r.x), y: Math.round(r.y) });
    }
    return JSON.stringify({ ok: false, all: all.slice(0, 20) });
  })()`);
}

async function probeMenu() {
  return await evalJSON(`(() => {
    const body = document.body.innerText || "";
    const hits = ["All as ZIP", "Execution Trace", "ZIP", "Trace"].filter(h => body.includes(h));
    const menus = [];
    for (const el of document.querySelectorAll('[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper],[data-state="open"]')) {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (st.display==="none"||r.width<20||r.height<20) continue;
      menus.push({ text: (el.innerText||"").replace(/\\s+/g," ").trim().slice(0,300), w: Math.round(r.width), h: Math.round(r.height) });
    }
    return JSON.stringify({ hits, menus, menuCount: menus.length });
  })()`);
}

const report = [];
let success = false;

for (let attempt = 1; attempt <= 4 && !success; attempt++) {
  console.log("attempt", attempt);
  await goto(TASK);
  const start = Date.now();
  let clicked = null;
  while (Date.now() - start < 12000) {
    clicked = await clickDownloadNow();
    if (clicked.ok) break;
    await sleep(200);
  }
  console.log("clicked", clicked);
  if (!clicked?.ok) {
    report.push({ attempt, ok: false, failReason: "download_btn_miss" });
    continue;
  }
  // reinforce CDP click
  if (clicked.x != null) await clickAt(clicked.x + clicked.w / 2, clicked.y + clicked.h / 2);
  await sleep(2000);
  let menu = await probeMenu();
  console.log("menu", menu);
  if (!(menu.hits || []).some(h => /ZIP|Trace/i.test(h)) && menu.menuCount === 0) {
    // retry reinforce once
    await clickAt(clicked.x + clicked.w / 2, clicked.y + clicked.h / 2);
    await sleep(2000);
    menu = await probeMenu();
    console.log("menu2", menu);
  }
  const hasMenu = (menu.hits || []).includes("All as ZIP") || (menu.hits || []).includes("Execution Trace") ||
    (menu.menus || []).some(m => /ZIP|Trace/i.test(m.text));
  const { data, entry } = await dump("ui__results_download_menu", "results-menu", {
    tabLabel: "Download",
    markerHits: menu.hits || [],
    empty: !hasMenu,
  });
  entry.empty = !hasMenu;
  updateIndex(entry);

  // also update legacy slug note
  const legacy = {
    path: (data.realPath||"")+"#ui__results_download",
    realPath: data.realPath, slug: "ui__results_download", title: data.title,
    nodeCount: data.nodeCount, classCount: data.classCount, stylesheets: data.stylesheets,
    rootVars: data.rootVars, kind: "results-menu-alias", empty: !hasMenu,
    note: "alias -> ui__results_download_menu", markerHits: menu.hits || [],
    capturedAt: new Date().toISOString(),
  };
  // don't overwrite html for download; only index note
  updateIndex(legacy);

  report.push({
    slug: "ui__results_download_menu",
    label: "Download",
    nodes: data.nodeCount,
    retries: attempt - 1,
    ok: hasMenu,
    failReason: hasMenu ? null : "menu_not_open",
    hits: menu.hits,
    menuSample: (menu.menus || [])[0]?.text?.slice(0, 160) || null,
  });
  success = hasMenu;
  console.log(hasMenu ? "OK" : "FAIL", "nodes="+data.nodeCount);
}

// merge into results report
let prev = [];
try { prev = JSON.parse(readFileSync(join(OUT, "_results_toolbar_report.json"), "utf8")).report || []; } catch {}
const bySlug = new Map();
for (const r of prev) if (r.slug) bySlug.set(r.slug, r);
bySlug.set("ui__results_download_menu", report[report.length - 1] || { slug: "ui__results_download_menu", ok: false });
bySlug.set("ui__results_download", { slug: "ui__results_download", label: "Download", ok: success, failReason: success ? null : "see_ui__results_download_menu", note: "menu captured as ui__results_download_menu" });
const merged = [...bySlug.values()];
writeFileSync(join(OUT, "_results_toolbar_report.json"), JSON.stringify({ report: merged, downloadAttempts: report }, null, 2));
updateIndex(null, "lastResultsTools", merged);

console.log("==== DOWNLOAD MENU ====");
console.log(JSON.stringify(report, null, 2));
cdp.close();
process.exit(success ? 0 : 1);
