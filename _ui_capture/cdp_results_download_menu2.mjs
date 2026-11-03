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

async function findDownloadRect() {
  return await evalJSON(`(() => {
    const hits = [];
    for (const el of document.querySelectorAll("button,[role=button],a,[title]")) {
      const al = el.getAttribute("aria-label") || "";
      const title = el.getAttribute("title") || "";
      const tx = (el.innerText||"").trim();
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.x < window.innerWidth * 0.4) continue;
      const st = getComputedStyle(el);
      if (st.display==="none"||st.visibility==="hidden") continue;
      if (al === "Download" || title === "Download" || tx === "Download") {
        hits.push({ al, title, tx, x: r.x, y: r.y, w: r.width, h: r.height,
          disabled: el.disabled || el.getAttribute("aria-disabled"),
          dataState: el.getAttribute("data-state") });
      }
    }
    // also list neighbors on same row
    const row = [];
    if (hits[0]) {
      for (const el of document.querySelectorAll("button,[role=button],[title]")) {
        const r = el.getBoundingClientRect();
        if (Math.abs(r.y - hits[0].y) > 20) continue;
        if (r.x < window.innerWidth * 0.4) continue;
        const label = (el.getAttribute("aria-label")||el.getAttribute("title")||el.innerText||"").trim().slice(0,40);
        row.push({ label, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    return JSON.stringify({ hits, row });
  })()`);
}

async function probeMenu() {
  return await evalJSON(`(() => {
    const body = document.body.innerText || "";
    const hits = ["All as ZIP", "Execution Trace", "All as", "ZIP", "Execution", "Trace"].filter(h => body.includes(h));
    const menus = [];
    for (const el of document.querySelectorAll('[role="menu"],[role="listbox"],[role="menuitem"],[data-radix-popper-content-wrapper],[data-state="open"],div')) {
      const t = (el.innerText||"").replace(/\\s+/g," ").trim();
      if (!/(All as ZIP|Execution Trace)/.test(t)) continue;
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (st.display==="none"||r.width<20||r.height<20) continue;
      menus.push({ text: t.slice(0,300), w: Math.round(r.width), h: Math.round(r.height), role: el.getAttribute("role"), tag: el.tagName });
    }
    return JSON.stringify({ hits, menus, menuCount: menus.length, bodyHasZip: body.includes("All as ZIP"), bodyHasTrace: body.includes("Execution Trace") });
  })()`);
}

const report = [];
let success = false;

for (let attempt = 1; attempt <= 5 && !success; attempt++) {
  console.log("attempt", attempt);
  await goto(TASK);
  let found = null;
  const start = Date.now();
  while (Date.now() - start < 12000) {
    found = await findDownloadRect();
    if ((found.hits || []).length) break;
    await sleep(200);
  }
  console.log("found", JSON.stringify(found));
  if (!(found.hits || []).length) {
    report.push({ attempt, ok: false, failReason: "download_btn_miss" });
    continue;
  }
  const btn = found.hits[0];
  // ONLY CDP click once — no DOM click + reinforce
  await clickAt(btn.x + btn.w / 2, btn.y + btn.h / 2);
  await sleep(2000);
  let menu = await probeMenu();
  console.log("menu", menu);

  if (!menu.bodyHasZip && !menu.bodyHasTrace) {
    // try pointer down/up with slight offset center
    await clickAt(btn.x + btn.w / 2, btn.y + btn.h / 2);
    await sleep(2000);
    menu = await probeMenu();
    console.log("menu retry", menu);
  }

  const hasMenu = !!(menu.bodyHasZip || menu.bodyHasTrace || (menu.menus || []).length);
  const { data, entry } = await dump("ui__results_download_menu", "results-menu", {
    tabLabel: "Download",
    markerHits: [menu.bodyHasZip ? "All as ZIP" : null, menu.bodyHasTrace ? "Execution Trace" : null].filter(Boolean),
    empty: !hasMenu,
    menuSample: (menu.menus || [])[0]?.text || null,
  });
  report.push({
    slug: "ui__results_download_menu",
    label: "Download",
    nodes: data.nodeCount,
    retries: attempt - 1,
    ok: hasMenu,
    failReason: hasMenu ? null : "menu_not_open",
    hits: menu.hits,
    bodyHasZip: menu.bodyHasZip,
    bodyHasTrace: menu.bodyHasTrace,
    menuSample: (menu.menus || [])[0]?.text?.slice(0, 200) || null,
    row: found.row,
  });
  success = hasMenu;
  console.log(hasMenu ? "OK" : "FAIL", data.nodeCount);
}

let prev = [];
try { prev = JSON.parse(readFileSync(join(OUT, "_results_toolbar_report.json"), "utf8")).report || []; } catch {}
const bySlug = new Map();
for (const r of prev) if (r.slug) bySlug.set(r.slug, r);
const last = report.filter(r => r.slug).pop() || { slug: "ui__results_download_menu", ok: false };
bySlug.set("ui__results_download_menu", last);
bySlug.set("ui__results_download", { slug: "ui__results_download", label: "Download", ok: success, note: "see ui__results_download_menu", failReason: success ? null : last.failReason });
const merged = [...bySlug.values()];
writeFileSync(join(OUT, "_results_toolbar_report.json"), JSON.stringify({ report: merged, downloadAttempts: report }, null, 2));
updateIndex(null, "lastResultsTools", merged);

console.log(JSON.stringify(report, null, 2));
cdp.close();
process.exit(success ? 0 : 1);
