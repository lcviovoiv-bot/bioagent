import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const TASK = "/projects/proj_8c9b116ac5/tasks/sess_fe126540427e";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pickTarget() {
  const list = await (await fetch(ENDPOINT + "/json/list")).json();
  const p = list.filter((t) => t.type === "page").find((t) => (t.url || "").includes("phylo.bio") && !(t.url || "").includes("signin"));
  if (!p) throw new Error("no logged-in phylo.bio tab");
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
  await sleep(2000);
}
async function pressKey(key) {
  const d = { Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 } }[key] || { key, code: key };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...d });
}
async function dismiss() { await pressKey("Escape"); await sleep(250); await pressKey("Escape"); await sleep(200); }
async function clickAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
async function hoverAt(x, y) { await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); }

async function collect() {
  return await evalJSON(`(() => {
    const s = getComputedStyle(document.documentElement);
    const rootVars = {};
    for (const k of ["background","foreground","primary","sidebar","radius","font-sans","link"]) rootVars[k] = s.getPropertyValue("--"+k).trim();
    let rightText = "";
    for (const el of document.querySelectorAll("aside,section,div")) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.52 || r.width < 120 || r.height < 120) continue;
      const t = (el.innerText || "").replace(/\\s+/g, " ").trim();
      if (t.length > rightText.length) rightText = t.slice(0, 1800);
    }
    return JSON.stringify({
      title: document.title, realPath: location.pathname + location.search + location.hash,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel=stylesheet]')).map(l => l.getAttribute("href")).filter(Boolean),
      rootVars, nodeCount: document.querySelectorAll("*").length, classCount: document.querySelectorAll("[class]").length,
      bodyText: (document.body.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 4500),
      rightText,
    });
  })()`);
}

function updateIndex(entry, sectionKey, sectionVal) {
  const indexPath = join(OUT, "index.json");
  let idx = { pages: [] };
  try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
  const bySlug = new Map((idx.pages || []).map((x) => [x.slug, x]));
  if (entry?.slug) bySlug.set(entry.slug, entry);
  const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\\.html$/, ""));
  const out = {
    capturedAt: new Date().toISOString(), origin: ORIGIN, viewport: { width: 1680, height: 1050 },
    totalOnDisk: disk.length, pages: [...bySlug.values()], diskSlugs: disk.sort(),
    note: "sess_fe126 compute+results+followup",
    lastComputeTabs: idx.lastComputeTabs, lastResultsTools: idx.lastResultsTools,
    lastFollowup: idx.lastFollowup, lastBatch: idx.lastBatch,
  };
  if (sectionKey) out[sectionKey] = sectionVal;
  writeFileSync(indexPath, JSON.stringify(out, null, 2));
}

async function dump(slug, kind, meta = {}) {
  const data = await collect();
  writeFileSync(join(OUT, slug + ".html"), data.html, "utf8");
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  const entry = {
    path: (data.realPath || TASK) + "#" + slug, realPath: data.realPath, slug, title: data.title,
    nodeCount: data.nodeCount, classCount: data.classCount, stylesheets: data.stylesheets,
    rootVars: data.rootVars, kind, empty: false, session: TASK, ...meta, capturedAt: new Date().toISOString(),
  };
  updateIndex(entry);
  return { data, entry };
}

async function confirmPanels() {
  return await evalJSON(`(() => {
    const body = document.body.innerText || "";
    return JSON.stringify({
      path: location.pathname,
      hasCompute: body.includes("计算"),
      hasResults: body.includes("结果"),
      hasMachine: body.includes("机器") || /Machines/i.test(body),
      hasFilter: /Filter files/i.test(body),
      hasListView: /List view/i.test(body),
      hasFollow: body.includes("后续问题"),
      emptyResults: body.includes("暂无结果"),
      snippet: body.replace(/\\s+/g, " ").slice(0, 400),
    });
  })()`);
}

function slugForCompute(label) {
  const base = label.replace(/\\s*\\(\\d+\\)\\s*$/, "").trim();
  if (base.includes("机器") || /^Machines/i.test(base)) return "ui__compute_machines";
  if (base.includes("后台") || /^Background/i.test(base)) return "ui__compute_background";
  if (base.includes("作业") || /^Jobs/i.test(base)) return "ui__compute_jobs";
  if (base.includes("运行") || /^Runs/i.test(base)) return "ui__compute_runs";
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "").slice(0, 40);
  return "ui__compute_" + (slug || "unknown");
}

async function listComputeTabs() {
  return await evalJSON(`(() => {
    const tabs = [];
    for (const el of document.querySelectorAll("button,[role=tab],[role=button],a")) {
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      const al = (el.getAttribute("aria-label") || "").trim();
      const title = (el.getAttribute("title") || "").trim();
      const label = t || al || title;
      if (!label || label.length > 40) continue;
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.45 || r.width < 8) continue;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") continue;
      if (!/^(机器|后台|作业|运行|Machines|Background|Jobs|Runs)/.test(label)) continue;
      tabs.push({ label, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
    }
    // near-row extras for possible 5th
    let computeY = null;
    for (const el of document.querySelectorAll("*")) {
      const t = (el.innerText || "").trim().split("\\n")[0];
      if (t === "计算" || (t.startsWith("计算") && t.length < 12)) {
        const r = el.getBoundingClientRect();
        if (r.x > window.innerWidth * 0.4) { computeY = r.y; break; }
      }
    }
    const near = [];
    if (computeY != null) {
      for (const el of document.querySelectorAll("button,[role=button],a")) {
        const r = el.getBoundingClientRect();
        if (r.x < window.innerWidth * 0.45) continue;
        if (r.y < computeY - 5 || r.y > computeY + 200) continue;
        const label = ((el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim().replace(/\\s+/g, " ")).slice(0, 40);
        if (!label || label === "计算" || label === "关闭") continue;
        near.push({ label, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    return JSON.stringify({ tabs, near, computeY });
  })()`);
}

async function clickRightLabel(label) {
  return await evalJSON(`(() => {
    const want = ${JSON.stringify(label)};
    const base = want.replace(/\\s*\\(\\d+\\)\\s*$/, "").trim();
    for (const el of document.querySelectorAll("button,[role=tab],[role=button],a,[title],input")) {
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      const al = (el.getAttribute("aria-label") || "").trim();
      const title = (el.getAttribute("title") || "").trim();
      const ph = (el.getAttribute("placeholder") || "").trim();
      const label = t || al || title || ph;
      if (!label) continue;
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.40 || r.width < 6) continue;
      if (!(label === want || label.startsWith(base) || al === want || al.startsWith(base) || title === want || ph.startsWith(base))) continue;
      el.scrollIntoView({ block: "nearest" });
      el.click();
      return JSON.stringify({ ok: true, text: label, rect: { x: r.x, y: r.y, w: r.width, h: r.height } });
    }
    return JSON.stringify({ ok: false, want });
  })()`);
}

async function listResultsTools() {
  return await evalJSON(`(() => {
    const keys = ["List view","Column view","Grid view","Time","Filter files","Refresh results","Download","Go to root","Home","Collapse"];
    const found = {};
    for (const el of document.querySelectorAll("button,[role=button],input,a,[title]")) {
      const al = el.getAttribute("aria-label") || "";
      const title = el.getAttribute("title") || "";
      const ph = el.getAttribute("placeholder") || "";
      const tx = (el.innerText || "").trim().replace(/\\s+/g, " ");
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.x < window.innerWidth * 0.4) continue;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") continue;
      for (const k of keys) {
        if (al === k || title === k || ph.startsWith(k) || tx === k || al.startsWith(k) || ph.includes(k)) {
          if (!found[k]) found[k] = { label: k, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), tag: el.tagName };
        }
      }
    }
    const rows = [];
    for (const el of document.querySelectorAll("button,a,[role=button],div,span,li")) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.45 || r.y < 280) continue;
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      if (!t || t.length > 80) continue;
      if (/\\.(csv|tsv|txt|png|json|md|html|pdf)$/i.test(t) || /^Home$/i.test(t)) {
        rows.push({ label: t.slice(0, 60), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    const seen = new Set(); const rowDedup = [];
    for (const n of rows) { if (seen.has(n.label)) continue; seen.add(n.label); rowDedup.push(n); }
    return JSON.stringify({ found, rows: rowDedup.slice(0, 40), count: Object.keys(found).length });
  })()`);
}

async function probeDownloadMenu() {
  return await evalJSON(`(() => {
    const body = document.body.innerText || "";
    const hits = ["All as ZIP", "Execution Trace"].filter((h) => body.includes(h));
    const menus = [];
    for (const el of document.querySelectorAll('[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper],[data-state="open"],div,ul')) {
      const t = (el.innerText || "").replace(/\\s+/g, " ").trim();
      if (!/(All as ZIP|Execution Trace)/.test(t)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 20 || r.height < 20) continue;
      menus.push({ text: t.slice(0, 300), w: Math.round(r.width), h: Math.round(r.height) });
    }
    return JSON.stringify({ hits, menus, ok: hits.length >= 1 || menus.length > 0 });
  })()`);
}

const computeReport = [];
const resultsReport = [];
const followupReport = [];

console.log("goto", TASK);
await goto(TASK);
await dismiss();
await sleep(500);
let panels = await confirmPanels();
console.log("panels", panels);
if (!panels.hasCompute || !panels.hasResults) {
  await sleep(2000);
  panels = await confirmPanels();
  console.log("panels2", panels);
}
writeFileSync(join(OUT, "_sess_fe126_panels.json"), JSON.stringify(panels, null, 2));

// ===== COMPUTE =====
console.log("=== COMPUTE ===");
await evalJSON(`(() => {
  for (const el of document.querySelectorAll("button,div,span,[aria-expanded]")) {
    const t = (el.innerText||"").trim().split("\\n")[0];
    if (t === "计算") {
      const h = el.closest("[aria-expanded],button,[role=button],[data-state]") || el;
      if (h.getAttribute("aria-expanded") === "false" || h.getAttribute("data-state") === "closed") h.click();
      return "ok";
    }
  }
  return "miss";
})()`);
await sleep(1000);

let listed = await listComputeTabs();
console.log("compute tabs", JSON.stringify(listed));
let tabs = (listed.tabs || []).slice();
// add near extras that aren't close/known if look like 5th tab in same row
const rowY = tabs[0]?.y;
for (const n of (listed.near || [])) {
  if (/机器|后台|作业|运行|Machines|Background|Jobs|Runs/.test(n.label)) continue;
  if (rowY != null && Math.abs(n.y - rowY) < 25 && n.w >= 20 && n.label.length <= 16) tabs.push(n);
}
tabs = tabs.sort((a, b) => a.x - b.x);
const seenSlug = new Set();
const unique = [];
for (const t of tabs) {
  const s = slugForCompute(t.label);
  if (seenSlug.has(s)) continue;
  seenSlug.add(s);
  unique.push({ ...t, slug: s });
}
console.log("unique", unique.length, unique.map((t) => t.label + "->" + t.slug));

for (const tab of unique) {
  let retries = 0;
  try {
    let clicked = await clickRightLabel(tab.label);
    if (!clicked?.ok) { await clickAt(tab.x + tab.w / 2, tab.y + tab.h / 2); clicked = { ok: true, via: "coords" }; }
    else if (clicked.rect) await clickAt(clicked.rect.x + clicked.rect.w / 2, clicked.rect.y + clicked.rect.h / 2);
    await sleep(2000);
    let { data, entry } = await dump(tab.slug, "compute-tab", { tabLabel: tab.label });
    const markers = {
      ui__compute_machines: ["机器", "Machine", "CPU", "GPU", "worker"],
      ui__compute_background: ["后台", "Background", "暂无"],
      ui__compute_jobs: ["作业", "Job", "HPC", "暂无"],
      ui__compute_runs: ["运行", "Run", "流水线", "暂无流水线"],
    };
    const ms = markers[tab.slug] || [tab.label];
    let hits = ms.filter((m) => (data.rightText || "").includes(m) || (data.bodyText || "").includes(m));
    let ok = hits.length > 0 || data.nodeCount > 300;
    if (!ok) {
      retries = 1;
      await clickRightLabel(tab.label);
      await sleep(2000);
      ({ data, entry } = await dump(tab.slug, "compute-tab", { tabLabel: tab.label }));
      hits = ms.filter((m) => (data.rightText || "").includes(m) || (data.bodyText || "").includes(m));
      ok = hits.length > 0 || data.nodeCount > 300;
    }
    entry.markerHits = hits; entry.empty = !ok; updateIndex(entry);
    computeReport.push({ slug: tab.slug, label: tab.label, nodes: data.nodeCount, retries, ok, failReason: ok ? null : "weak_content", hits, rightSnippet: (data.rightText || "").slice(0, 160) });
    console.log(ok ? "OK" : "FAIL", tab.slug, data.nodeCount);
  } catch (e) {
    computeReport.push({ slug: tab.slug, label: tab.label, nodes: 0, retries, ok: false, failReason: String(e.message || e) });
  }
}
writeFileSync(join(OUT, "_compute_tabs_report.json"), JSON.stringify({ discovered: unique, report: computeReport, tabCount: unique.length, session: TASK }, null, 2));

// ===== RESULTS =====
console.log("=== RESULTS ===");
await dismiss();
await evalJSON(`(() => {
  for (const el of document.querySelectorAll("button,div,span,[aria-expanded]")) {
    const t = (el.innerText||"").trim().split("\\n")[0];
    if (t === "结果") {
      const h = el.closest("[aria-expanded],button,[role=button],[data-state]") || el;
      if (h.getAttribute("aria-expanded") === "false" || h.getAttribute("data-state") === "closed") h.click();
      return "ok";
    }
  }
  return "miss";
})()`);
await sleep(1500);

let rtools = await listResultsTools();
console.log("results tools", JSON.stringify(rtools).slice(0, 1500));
{
  const { data, entry } = await dump("ui__results_list", "results-panel", { note: "baseline sess_fe126" });
  resultsReport.push({ slug: "ui__results_list", label: "baseline", nodes: data.nodeCount, ok: true, tools: Object.keys(rtools.found || {}) });
}

const resultPlan = [
  { slug: "ui__results_view_list", key: "List view" },
  { slug: "ui__results_view_grid", key: "Column view", alt: "Grid view" },
  { slug: "ui__results_sort", key: "Time" },
  { slug: "ui__results_filter", key: "Filter files" },
  { slug: "ui__results_home", key: "Go to root", alt: "Home" },
  { slug: "ui__results_refresh", key: "Refresh results" },
  { slug: "ui__results_collapse", key: "Collapse" },
];

for (const p of resultPlan) {
  rtools = await listResultsTools();
  const el = rtools.found[p.key] || (p.alt ? rtools.found[p.alt] : null);
  if (!el) {
    resultsReport.push({ slug: p.slug, label: p.key, nodes: 0, ok: false, failReason: "not_found", available: Object.keys(rtools.found || {}) });
    console.log("MISS", p.slug);
    continue;
  }
  await clickAt(el.x + el.w / 2, el.y + el.h / 2);
  await sleep(2000);
  const { data } = await dump(p.slug, "results-tool", { tabLabel: el.label });
  resultsReport.push({ slug: p.slug, label: el.label, nodes: data.nodeCount, ok: true });
  console.log("OK", p.slug, data.nodeCount);
  if (p.slug === "ui__results_filter" || p.slug === "ui__results_sort") { await dismiss(); await sleep(300); }
}

// DOWNLOAD MENU — click Download only once, wait 2s, dump, do NOT click ZIP/Trace
rtools = await listResultsTools();
const dl = rtools.found["Download"];
if (dl) {
  await clickAt(dl.x + dl.w / 2, dl.y + dl.h / 2);
  await sleep(2000);
  let menu = await probeDownloadMenu();
  console.log("download menu", menu);
  if (!menu.ok) {
    // one retry: reopen
    await dismiss(); await sleep(300);
    rtools = await listResultsTools();
    const dl2 = rtools.found["Download"];
    if (dl2) {
      await clickAt(dl2.x + dl2.w / 2, dl2.y + dl2.h / 2);
      await sleep(2000);
      menu = await probeDownloadMenu();
      console.log("download menu2", menu);
    }
  }
  const { data } = await dump("ui__results_download_menu", "results-menu", {
    tabLabel: "Download", markerHits: menu.hits || [], empty: !menu.ok,
  });
  resultsReport.push({
    slug: "ui__results_download_menu", label: "Download", nodes: data.nodeCount,
    ok: !!menu.ok, failReason: menu.ok ? null : "menu_not_open",
    hits: menu.hits, menuSample: (menu.menus || [])[0]?.text?.slice(0, 160) || null,
  });
  console.log(menu.ok ? "OK" : "FAIL", "download_menu", data.nodeCount);
  await dismiss();
} else {
  resultsReport.push({ slug: "ui__results_download_menu", label: "Download", ok: false, failReason: "download_btn_not_found" });
}
resultsReport.push({ slug: "ui__results_close", label: "关闭", ok: false, failReason: "skipped_close_panel" });

// folder/file if present
rtools = await listResultsTools();
const folder = (rtools.rows || []).find((r) => !/\\./.test(r.label.split(/\\s+/).pop()) && !/^Home$/i.test(r.label));
if (folder) {
  await clickAt(folder.x + 16, folder.y + folder.h / 2);
  await sleep(2000);
  const slug = "ui__results_folder_open_" + folder.label.toLowerCase().replace(/[^a-z0-9]+/gi, "_").slice(0, 30);
  const { data } = await dump(slug, "results-folder", { tabLabel: folder.label });
  resultsReport.push({ slug, label: folder.label, nodes: data.nodeCount, ok: true });
}
const fileRow = (rtools.rows || []).find((r) => /\\.(csv|tsv|txt|png|json|md|html)$/i.test(r.label));
if (fileRow) {
  await clickAt(fileRow.x + Math.min(40, fileRow.w / 2), fileRow.y + fileRow.h / 2);
  await sleep(2000);
  const { data } = await dump("ui__results_file_preview", "results-file", { tabLabel: fileRow.label });
  resultsReport.push({ slug: "ui__results_file_preview", label: fileRow.label, nodes: data.nodeCount, ok: true });
  await dismiss();
}

writeFileSync(join(OUT, "_results_toolbar_report.json"), JSON.stringify({ session: TASK, report: resultsReport }, null, 2));
updateIndex(null, "lastResultsTools", resultsReport);
updateIndex(null, "lastComputeTabs", computeReport);

// ===== FOLLOWUP =====
console.log("=== FOLLOWUP ===");
await dismiss();
await evalJSON(`(() => {
  for (const el of document.querySelectorAll("main, [data-radix-scroll-area-viewport], div")) {
    const r = el.getBoundingClientRect();
    if (r.x < 200 || r.x > window.innerWidth * 0.55) continue;
    if (el.scrollHeight > el.clientHeight + 50) el.scrollTop = el.scrollHeight;
  }
  for (const el of document.querySelectorAll("*")) {
    const t = (el.innerText || "").trim();
    if (t === "后续问题" || t.startsWith("后续问题")) { el.scrollIntoView({ block: "center" }); break; }
  }
  return (document.body.innerText||"").includes("后续问题");
})()`);
await sleep(800);

const chips = await evalJSON(`(() => {
  let header = null;
  for (const el of document.querySelectorAll("*")) {
    const t = (el.innerText || "").trim();
    if (t === "后续问题" || (t.startsWith("后续问题") && t.length < 20)) {
      const r = el.getBoundingClientRect();
      if (r.width > 10) { header = el; break; }
    }
  }
  if (!header) return JSON.stringify({ ok: false });
  const hr = header.getBoundingClientRect();
  const chips = [];
  for (const el of document.querySelectorAll("button,div,li,a,span")) {
    const r = el.getBoundingClientRect();
    if (r.y < hr.bottom - 5 || r.y > hr.bottom + 220) continue;
    if (r.x < 280 || r.x > window.innerWidth * 0.65) continue;
    if (r.width < 80 || r.height < 18 || r.height > 100) continue;
    const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
    if (!t || t === "后续问题" || t.length < 10 || t.length > 200) continue;
    if ((el.innerText || "").split("\\n").filter(Boolean).length > 3) continue;
    chips.push({ label: t.slice(0, 120), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
  }
  chips.sort((a, b) => (a.w * a.h) - (b.w * b.h));
  const seen = new Set(); const uniq = [];
  for (const c of chips) { if (seen.has(c.label)) continue; seen.add(c.label); uniq.push(c); }
  return JSON.stringify({ ok: true, chips: uniq.slice(0, 8) });
})()`);
console.log("chips", JSON.stringify(chips));

async function listHoverBtns() {
  return await evalJSON(`(() => {
    const ASK = "在新任务中提问";
    const BRANCH = "从此处新建任务";
    const out = [];
    for (const el of document.querySelectorAll("button,[role=button],a,[title]")) {
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      const al = (el.getAttribute("aria-label") || "").trim();
      const title = (el.getAttribute("title") || "").trim();
      const label = t || al || title;
      if (!label) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0) continue;
      // only on-screen-ish
      if (r.y < 0 || r.y > window.innerHeight) continue;
      const hitAsk = label.includes(ASK) || /Ask in new/i.test(label);
      const hitBranch = label.includes(BRANCH) || /branch|fork|从此处/i.test(label);
      if (hitAsk || hitBranch) out.push({ kind: hitAsk ? "ask" : "branch", label: label.slice(0, 80), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
    }
    return JSON.stringify({ buttons: out });
  })()`);
}

if (chips.ok && (chips.chips || []).length) {
  const first = chips.chips[0];
  await hoverAt(first.x + Math.min(60, first.w / 3), first.y + first.h / 2);
  await sleep(900);
  let btns = await listHoverBtns();
  if (!(btns.buttons || []).length) {
    await hoverAt(first.x + first.w - 28, first.y + first.h / 2);
    await sleep(900);
    btns = await listHoverBtns();
  }
  console.log("hover btns", JSON.stringify(btns));

  const ask = (btns.buttons || []).find((b) => b.kind === "ask");
  if (ask) {
    await hoverAt(first.x + Math.min(60, first.w / 3), first.y + first.h / 2);
    await sleep(500);
    const btns2 = await listHoverBtns();
    const a = (btns2.buttons || []).find((b) => b.kind === "ask") || ask;
    await clickAt(a.x + a.w / 2, a.y + a.h / 2);
    await sleep(2500);
    const { data } = await dump("ui__ask_in_new_task", "followup-action", { tabLabel: a.label, fromChip: first.label });
    followupReport.push({ slug: "ui__ask_in_new_task", label: a.label, nodes: data.nodeCount, ok: true, realPath: data.realPath });
    console.log("OK ask", data.realPath);
    await goto(TASK);
    await sleep(1000);
    await evalJSON(`(() => { for (const el of document.querySelectorAll("*")) { const t=(el.innerText||"").trim(); if (t==="后续问题"||t.startsWith("后续问题")) { el.scrollIntoView({block:"center"}); break; } } return 1; })()`);
    await sleep(500);
  } else {
    followupReport.push({ slug: "ui__ask_in_new_task", ok: false, failReason: "button_not_found_on_hover" });
  }

  const chips2 = await evalJSON(`(() => {
    let header=null;
    for (const el of document.querySelectorAll("*")) {
      const t=(el.innerText||"").trim();
      if (t==="后续问题"||(t.startsWith("后续问题")&&t.length<20)) { header=el; break; }
    }
    if (!header) return JSON.stringify({ chips: [] });
    const hr=header.getBoundingClientRect();
    const chips=[];
    for (const el of document.querySelectorAll("button,div,li,a,span")) {
      const r=el.getBoundingClientRect();
      if (r.y<hr.bottom-5||r.y>hr.bottom+220) continue;
      if (r.x<280||r.x>window.innerWidth*0.65) continue;
      if (r.width<80||r.height<18||r.height>100) continue;
      const t=(el.innerText||"").trim().replace(/\\s+/g," ");
      if (!t||t==="后续问题"||t.length<10||t.length>200) continue;
      chips.push({ label:t.slice(0,120), x:Math.round(r.x), y:Math.round(r.y), w:Math.round(r.width), h:Math.round(r.height) });
    }
    chips.sort((a,b)=>(a.w*a.h)-(b.w*b.h));
    const seen=new Set(); const uniq=[];
    for (const c of chips){ if(seen.has(c.label))continue; seen.add(c.label); uniq.push(c);} 
    return JSON.stringify({ chips: uniq.slice(0,8) });
  })()`);
  const first2 = (chips2.chips || [])[0] || first;
  await hoverAt(first2.x + first2.w - 28, first2.y + first2.h / 2);
  await sleep(900);
  btns = await listHoverBtns();
  const branch = (btns.buttons || []).find((b) => b.kind === "branch");
  if (branch) {
    await clickAt(branch.x + branch.w / 2, branch.y + branch.h / 2);
    await sleep(2500);
    const { data } = await dump("ui__branch_new_task", "followup-action", { tabLabel: branch.label, fromChip: first2.label });
    followupReport.push({ slug: "ui__branch_new_task", label: branch.label, nodes: data.nodeCount, ok: true, realPath: data.realPath });
    console.log("OK branch", data.realPath);
  } else {
    followupReport.push({ slug: "ui__branch_new_task", ok: false, failReason: "button_not_found_on_hover", buttons: btns.buttons });
  }
} else {
  followupReport.push({ slug: "ui__ask_in_new_task", ok: false, failReason: "no_followup_chips" });
  followupReport.push({ slug: "ui__branch_new_task", ok: false, failReason: "no_followup_chips" });
}

writeFileSync(join(OUT, "_followup_report.json"), JSON.stringify({ session: TASK, report: followupReport }, null, 2));
updateIndex(null, "lastFollowup", followupReport);
updateIndex(null, "lastBatch", { session: TASK, compute: computeReport, results: resultsReport, followup: followupReport, computeTabCount: unique.length });

console.log("==== SUMMARY COMPUTE ====");
console.log(JSON.stringify(computeReport, null, 2));
console.log("==== SUMMARY RESULTS ====");
console.log(JSON.stringify(resultsReport, null, 2));
console.log("==== SUMMARY FOLLOWUP ====");
console.log(JSON.stringify(followupReport, null, 2));
console.log("DONE tabs="+unique.length);
cdp.close();
process.exit(0);
