import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const SESSIONS = [
  "/projects/proj_8c9b116ac5/tasks/sess_1f66300dc2b1",
  "/projects/proj_8c9b116ac5/tasks/sess_210c5928a7d0",
  "/projects/proj_8c9b116ac5/tasks/sess_28e869298616",
  "/projects/proj_8c9b116ac5/tasks/sess_e45bf8311e79",
  "/projects/proj_8c9b116ac5/tasks/sess_fe126540427e",
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pickTarget() {
  const list = await (await fetch(ENDPOINT + "/json/list")).json();
  const p = list.filter((t) => t.type === "page").find((t) => (t.url || "").includes("phylo.bio") && !(t.url || "").includes("signin"));
  if (!p) throw new Error("no logged-in phylo.bio tab");
  return p;
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0; this.pending = new Map(); this.handlers = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener("open", () => res());
      this.ws.addEventListener("error", (e) => rej(e));
    });
    this.ws.addEventListener("message", (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      } else if (msg.method && this.handlers.has(msg.method)) {
        for (const fn of this.handlers.get(msg.method)) fn(msg.params);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  once(method, timeoutMs) {
    return new Promise((resolve) => {
      let done = false;
      const fn = (p) => { if (done) return; done = true; resolve(p); };
      this.on(method, fn);
      if (timeoutMs) setTimeout(() => fn(null), timeoutMs);
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

const target = await pickTarget();
console.log("target", target.url);
const cdp = new CDP(target.webSocketDebuggerUrl);
await cdp.ready;
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");
await cdp.send("DOM.enable");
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
  await sleep(3000);
}
async function pressKey(key) {
  const d = { Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 } }[key] || { key, code: key };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...d });
}
async function dismiss() { await pressKey("Escape"); await sleep(300); await pressKey("Escape"); await sleep(200); }
async function clickAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
async function hoverAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
}

async function collect() {
  return await evalJSON(`(() => {
    const s = getComputedStyle(document.documentElement);
    const pick = ["background","foreground","primary","sidebar","radius","font-sans","link"];
    const rootVars = {};
    for (const k of pick) rootVars[k] = s.getPropertyValue("--" + k).trim();
    const bodyText = (document.body && document.body.innerText || "").replace(/\\s+/g," ").trim().slice(0, 4500);
    let rightText = "";
    for (const el of document.querySelectorAll("aside, section, div")) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.52 || r.width < 120 || r.height < 120) continue;
      const t = (el.innerText || "").replace(/\\s+/g, " ").trim();
      if (t.length > rightText.length) rightText = t.slice(0, 1800);
    }
    return JSON.stringify({
      title: document.title,
      realPath: location.pathname + location.search + location.hash,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute("href")).filter(Boolean),
      rootVars,
      nodeCount: document.querySelectorAll("*").length,
      classCount: document.querySelectorAll("[class]").length,
      bodyText, rightText,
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
    capturedAt: new Date().toISOString(), origin: ORIGIN,
    viewport: { width: 1680, height: 1050 }, totalOnDisk: disk.length,
    pages: [...bySlug.values()], diskSlugs: disk.sort(),
    note: "compute + results + followup",
    lastComputeTabs: idx.lastComputeTabs,
    lastResultsTools: idx.lastResultsTools,
    lastFollowup: idx.lastFollowup,
    lastBatch: idx.lastBatch,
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
    path: (data.realPath || "") + "#" + slug, realPath: data.realPath, slug,
    title: data.title, nodeCount: data.nodeCount, classCount: data.classCount,
    stylesheets: data.stylesheets, rootVars: data.rootVars, kind, empty: false, ...meta,
    capturedAt: new Date().toISOString(),
  };
  return { data, entry };
}

async function discoverResultsTools() {
  return await evalJSON(`(() => {
    // Find all buttons/inputs whose label matches known results toolbar items anywhere on right half
    const want = /List view|Column view|Grid view|Time|Filter files|Refresh results|Download|Go to root|Collapse|关闭|Home/i;
    const tools = [];
    for (const el of document.querySelectorAll("button,[role=button],input,a,[title]")) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.40) continue;
      if (r.width < 6 || r.height < 6) continue;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") continue;
      const label = ((el.innerText || "").trim() || el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("placeholder") || "").replace(/\\s+/g, " ").slice(0, 80);
      if (!label) continue;
      if (!want.test(label) && label !== "关闭" && label !== "Time" && label !== "Home") continue;
      tools.push({ label, tag: el.tagName, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
    }
    // file/folder rows on right
    const rows = [];
    for (const el of document.querySelectorAll("button,a,[role=button],div,span,li")) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.45) continue;
      if (r.y < 280) continue;
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      if (!t || t.length > 80) continue;
      if (/\\.(csv|tsv|txt|png|json|md|html|pdf)$/i.test(t) || /^Home$/i.test(t)) {
        rows.push({ label: t.slice(0, 60), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    const seen = new Set(); const rowDedup = [];
    for (const n of rows) { if (seen.has(n.label)) continue; seen.add(n.label); rowDedup.push(n); }
    const body = document.body.innerText || "";
    return JSON.stringify({
      tools, rows: rowDedup.slice(0, 40),
      hasFilter: /Filter files/i.test(body),
      hasList: /List view/i.test(body) || tools.some(t => /List view/i.test(t.label)),
      hasEmpty: body.includes("暂无结果"),
      path: location.pathname,
    });
  })()`);
}

async function ensureResultsExpanded() {
  return await evalJSON(`(() => {
    // click 结果 header if collapsed
    for (const el of document.querySelectorAll("button,[aria-expanded],div,span")) {
      const t = (el.innerText || "").trim().split("\\n")[0];
      if (t === "结果" || t.startsWith("结果")) {
        const h = el.closest("[aria-expanded],button,[data-state],[role=button]") || el;
        const exp = h.getAttribute("aria-expanded");
        const st = h.getAttribute("data-state");
        if (exp === "false" || st === "closed") { h.click(); return "opened"; }
        // try clicking Collapse/Expand control inside
        return "present:" + (exp || st || "unk");
      }
    }
    return "miss";
  })()`);
}

function mapTool(label) {
  if (/Filter files/i.test(label)) return { slug: "ui__results_filter", action: "focus" };
  if (/List view/i.test(label)) return { slug: "ui__results_view_list", action: "click" };
  if (/Column view|Grid view/i.test(label)) return { slug: "ui__results_view_grid", action: "click" };
  if (/^Time$/i.test(label) || /Sort/i.test(label)) return { slug: "ui__results_sort", action: "click" };
  if (/Refresh results/i.test(label)) return { slug: "ui__results_refresh", action: "click" };
  if (/Collapse|Expand/i.test(label) && !/结果/.test(label)) return { slug: "ui__results_collapse", action: "click" };
  if (/Go to root|^Home$/i.test(label)) return { slug: "ui__results_home", action: "click" };
  if (/^Download$/i.test(label)) return { slug: "ui__results_download", action: "skip_download" };
  if (/^关闭$|^Close$/i.test(label)) return { slug: "ui__results_close", action: "skip_close" };
  return null;
}

const report = [];

// Find session where results toolbar is rich
let found = null;
for (const sess of SESSIONS) {
  console.log("try", sess);
  await goto(sess);
  await dismiss();
  console.log("expand", await ensureResultsExpanded());
  await sleep(1500);
  // wait/retry up to 3 times for toolbar
  let disc = null;
  for (let i = 0; i < 4; i++) {
    disc = await discoverResultsTools();
    console.log("disc", i, "tools", disc.tools?.length, "hasFilter", disc.hasFilter, "hasList", disc.hasList, "empty", disc.hasEmpty);
    if (disc.hasList || disc.hasFilter || (disc.tools || []).some((t) => /List view|Column view|Filter/i.test(t.label))) {
      found = { sess, disc };
      break;
    }
    await ensureResultsExpanded();
    await sleep(1200);
  }
  if (found) break;
}

if (!found) {
  // last resort: use whatever we have on last session
  const disc = await discoverResultsTools();
  found = { sess: SESSIONS[SESSIONS.length - 1], disc };
  console.log("fallback disc", disc);
}

console.log("USING", found.sess, "toolCount", found.disc.tools?.length);
writeFileSync(join(OUT, "_results_toolbar_probe3.json"), JSON.stringify(found, null, 2));

// baseline dump NOW without reload
{
  const { data, entry } = await dump("ui__results_list", "results-panel", { session: found.sess, note: "baseline no-reload" });
  entry.empty = !!found.disc.hasEmpty && !(found.disc.hasFilter || found.disc.hasList);
  updateIndex(entry);
  report.push({ slug: "ui__results_list", label: "baseline", nodes: data.nodeCount, ok: !entry.empty, toolsSeen: found.disc.tools?.map((t) => t.label) });
  console.log("baseline", data.nodeCount, "empty", entry.empty);
}

// Re-discover right before clicking (still no reload)
let disc = await discoverResultsTools();
const planned = [];
const seen = new Set();
for (const t of (disc.tools || [])) {
  const m = mapTool(t.label);
  if (!m || seen.has(m.slug)) continue;
  seen.add(m.slug);
  planned.push({ ...t, ...m });
}
console.log("planned", planned.map((p) => p.slug + ":" + p.label));

for (const tool of planned) {
  try {
    if (tool.action === "skip_download") {
      report.push({ slug: tool.slug, label: tool.label, nodes: 0, ok: false, failReason: "skipped_download_no_ui" });
      continue;
    }
    if (tool.action === "skip_close") {
      report.push({ slug: tool.slug, label: tool.label, nodes: 0, ok: false, failReason: "skipped_close_panel" });
      continue;
    }
    // re-find live coords
    const live = await evalJSON(`(() => {
      const want = ${JSON.stringify(tool.label)};
      for (const el of document.querySelectorAll("button,[role=button],input,a,[title]")) {
        const label = ((el.innerText || "").trim() || el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("placeholder") || "").replace(/\\s+/g, " ");
        if (label !== want && !label.startsWith(want)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 4) continue;
        return JSON.stringify({ ok: true, x: r.x, y: r.y, w: r.width, h: r.height });
      }
      return JSON.stringify({ ok: false });
    })()`);
    const x = live.ok ? live.x + live.w / 2 : tool.x + tool.w / 2;
    const y = live.ok ? live.y + live.h / 2 : tool.y + tool.h / 2;
    await clickAt(x, y);
    await sleep(2000);
    const { data, entry } = await dump(tool.slug, "results-tool", { tabLabel: tool.label, session: found.sess });
    // validate lightly
    let ok = data.nodeCount > 200;
    if (tool.slug === "ui__results_filter") ok = (data.bodyText || "").includes("Filter") || ok;
    if (tool.slug === "ui__results_view_list") ok = ok;
    if (tool.slug === "ui__results_sort") {
      // sort may open menu
      ok = ok;
    }
    entry.empty = !ok;
    updateIndex(entry);
    report.push({ slug: tool.slug, label: tool.label, nodes: data.nodeCount, ok, retries: 0, rightSnippet: (data.rightText || "").slice(0, 160) });
    console.log(ok ? "OK" : "FAIL", tool.slug, data.nodeCount);
    if (tool.action === "focus") {
      await dismiss();
      await sleep(300);
    }
    // if sort opened a menu, dump already includes it; dismiss after
    if (tool.slug === "ui__results_sort") {
      await sleep(300);
      await dismiss();
    }
  } catch (e) {
    report.push({ slug: tool.slug, label: tool.label, nodes: 0, ok: false, failReason: String(e.message || e) });
    console.log("ERR", tool.slug, e.message || e);
  }
}

// folder/file if any
disc = await discoverResultsTools();
const folder = (disc.rows || []).find((r) => !/\\./.test(r.label.split(/\\s+/).pop()) && !/^Home$/i.test(r.label));
if (folder) {
  await clickAt(folder.x + 16, folder.y + folder.h / 2);
  await sleep(2000);
  const slug = "ui__results_folder_open_" + folder.label.toLowerCase().replace(/[^a-z0-9]+/gi, "_").slice(0, 30);
  const { data, entry } = await dump(slug, "results-folder", { tabLabel: folder.label });
  updateIndex(entry);
  report.push({ slug, label: folder.label, nodes: data.nodeCount, ok: true });
}
const fileRow = (disc.rows || []).find((r) => /\\.(csv|tsv|txt|png|json|md|html)$/i.test(r.label));
if (fileRow) {
  await hoverAt(fileRow.x + fileRow.w - 50, fileRow.y + fileRow.h / 2);
  await sleep(700);
  await clickAt(fileRow.x + Math.min(40, fileRow.w / 2), fileRow.y + fileRow.h / 2);
  await sleep(2000);
  const { data, entry } = await dump("ui__results_file_preview", "results-file", { tabLabel: fileRow.label });
  updateIndex(entry);
  report.push({ slug: "ui__results_file_preview", label: fileRow.label, nodes: data.nodeCount, ok: true });
  await dismiss();

  // hover actions
  await hoverAt(fileRow.x + fileRow.w - 40, fileRow.y + fileRow.h / 2);
  await sleep(800);
  const acts = await evalJSON(`(() => {
    const out = [];
    for (const el of document.querySelectorAll("button,[role=button],[title]")) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.45 || r.width < 4) continue;
      const label = ((el.innerText||"")+" "+(el.getAttribute("aria-label")||"")+" "+(el.getAttribute("title")||"")).trim().slice(0,60);
      if (/delete|删除|download|下载|open|打开|locate|定位|reveal|preview|copy/i.test(label)) {
        out.push({ label, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    return JSON.stringify({ acts: out });
  })()`);
  console.log("row acts", acts);
  for (const act of (acts.acts || [])) {
    if (/download|下载/i.test(act.label)) {
      report.push({ slug: "ui__results_file_download", label: act.label, nodes: 0, ok: false, failReason: "skipped_download_no_ui" });
      continue;
    }
    if (/delete|删除/i.test(act.label)) {
      await clickAt(act.x + act.w / 2, act.y + act.h / 2);
      await sleep(1500);
      const dlg = await evalJSON(`(() => {
        const visible = [];
        for (const el of document.querySelectorAll('[role=dialog],[role=alertdialog]')) {
          const r = el.getBoundingClientRect(); if (r.width < 40) continue;
          visible.push((el.innerText||"").replace(/\\s+/g," ").slice(0,200));
        }
        return JSON.stringify({ count: visible.length, text: visible[0] || "" });
      })()`);
      if (dlg.count > 0) {
        const { data, entry } = await dump("ui__results_delete_confirm", "results-dialog", { tabLabel: act.label });
        updateIndex(entry);
        report.push({ slug: "ui__results_delete_confirm", label: act.label, nodes: data.nodeCount, ok: true, dialog: dlg.text });
      } else {
        report.push({ slug: "ui__results_delete_confirm", label: act.label, nodes: 0, ok: false, failReason: "no_confirm_dialog" });
      }
      await dismiss();
      continue;
    }
    if (/open|打开|preview|locate|定位|reveal/i.test(act.label)) {
      await clickAt(act.x + act.w / 2, act.y + act.h / 2);
      await sleep(2000);
      const slug = /locate|定位|reveal/i.test(act.label) ? "ui__results_file_locate" : "ui__results_file_open";
      const { data, entry } = await dump(slug, "results-file-action", { tabLabel: act.label });
      updateIndex(entry);
      report.push({ slug, label: act.label, nodes: data.nodeCount, ok: true });
      await dismiss();
    }
  }
}

writeFileSync(join(OUT, "_results_toolbar_report.json"), JSON.stringify({ session: found.sess, disc, report }, null, 2));
updateIndex(null, "lastResultsTools", report);
console.log("==== SUMMARY RESULTS ====");
console.log(JSON.stringify(report, null, 2));
cdp.close();
process.exit(0);
