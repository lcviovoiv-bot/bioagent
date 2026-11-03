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
  const pages = list.filter((t) => t.type === "page");
  const p = pages.find((t) => (t.url || "").includes("phylo.bio") && !(t.url || "").includes("signin"));
  if (!p) throw new Error("no logged-in phylo.bio tab");
  return p;
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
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
  await sleep(2800);
}

async function pressKey(key) {
  const d = { Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 } }[key] || { key, code: key };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...d });
}

async function dismiss() {
  await pressKey("Escape"); await sleep(300);
  await pressKey("Escape"); await sleep(250);
}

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
    for (const el of document.querySelectorAll("aside, [class*='panel'], [class*='sidebar'], section, div")) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.52) continue;
      if (r.width < 120 || r.height < 120) continue;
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
      bodyText,
      rightText,
    });
  })()`);
}

function updateIndex(entry, sectionKey, sectionVal) {
  const indexPath = join(OUT, "index.json");
  let idx = { pages: [] };
  try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
  const bySlug = new Map((idx.pages || []).map((x) => [x.slug, x]));
  if (entry && entry.slug) bySlug.set(entry.slug, entry);
  const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\\.html$/, ""));
  const out = {
    capturedAt: new Date().toISOString(),
    origin: ORIGIN,
    viewport: { width: 1680, height: 1050 },
    totalOnDisk: disk.length,
    pages: [...bySlug.values()],
    diskSlugs: disk.sort(),
    note: "compute + results + followup captures",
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
    path: (data.realPath || "") + "#" + slug,
    realPath: data.realPath,
    slug,
    title: data.title,
    nodeCount: data.nodeCount,
    classCount: data.classCount,
    stylesheets: data.stylesheets,
    rootVars: data.rootVars,
    kind,
    empty: false,
    ...meta,
    capturedAt: new Date().toISOString(),
  };
  return { data, entry };
}

async function probeSession() {
  return await evalJSON(`(() => {
    const body = document.body.innerText || "";
    const hasResultsEmpty = body.includes("暂无结果");
    const hasFilter = body.includes("Filter files") || body.includes("Filter");
    const hasFollow = body.includes("后续问题");
    const hasAsk = body.includes("在新任务中提问");
    const fileHits = (body.match(/\\.(csv|tsv|png|json|html|md|txt)\\b/gi) || []).slice(0, 10);
    // results panel tools
    let resultsY = null;
    for (const el of document.querySelectorAll("*")) {
      const t = (el.innerText || "").trim().split("\\n")[0];
      if (t === "结果") {
        const r = el.getBoundingClientRect();
        if (r.x > window.innerWidth * 0.4) { resultsY = r.y; break; }
      }
    }
    const tools = [];
    for (const el of document.querySelectorAll("button,[role=button],input,[title]")) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.45) continue;
      if (resultsY != null && (r.y < resultsY - 5 || r.y > resultsY + 120)) continue;
      const label = ((el.innerText || "") + " " + (el.getAttribute("aria-label") || "") + " " + (el.getAttribute("title") || "") + " " + (el.getAttribute("placeholder") || "")).trim().replace(/\\s+/g, " ").slice(0, 60);
      if (!label || label === "结果") continue;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") continue;
      if (r.width < 6 || r.height < 6) continue;
      tools.push({ label, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), tag: el.tagName });
    }
    return JSON.stringify({
      path: location.pathname,
      hasResultsEmpty, hasFilter, hasFollow, hasAsk, fileHits,
      resultsY, tools,
      bodySnippet: body.replace(/\\s+/g, " ").slice(0, 500),
    });
  })()`);
}

async function expandResults() {
  return await evalJSON(`(() => {
    for (const el of document.querySelectorAll("button,div,span,[aria-expanded]")) {
      const t = (el.innerText || "").trim().split("\\n")[0];
      if (t === "结果") {
        const h = el.closest("[aria-expanded],button,[role=button],[data-state]") || el;
        const expanded = h.getAttribute("aria-expanded");
        const state = h.getAttribute("data-state");
        if (expanded === "false" || state === "closed") { h.click(); return "opened"; }
        // also click to ensure focus
        return "already:" + (expanded || state || "unk");
      }
    }
    return "miss";
  })()`);
}

async function scrollChatToBottom() {
  return await evalJSON(`(() => {
    // scroll main chat column
    const mains = Array.from(document.querySelectorAll("main, [class*='chat'], [class*='message'], [data-radix-scroll-area-viewport], div"));
    let scrolled = 0;
    for (const el of mains) {
      const r = el.getBoundingClientRect();
      if (r.x < 200 || r.x > window.innerWidth * 0.55) continue;
      if (el.scrollHeight > el.clientHeight + 50) {
        el.scrollTop = el.scrollHeight;
        scrolled++;
      }
    }
    // also window
    window.scrollTo(0, document.body.scrollHeight);
    // look for 后续问题 and scroll into view
    let found = null;
    for (const el of document.querySelectorAll("*")) {
      const t = (el.innerText || "").trim();
      if (t === "后续问题" || t.startsWith("后续问题")) {
        el.scrollIntoView({ block: "center" });
        found = t.slice(0, 40);
        break;
      }
    }
    return JSON.stringify({ scrolled, found, hasFollow: (document.body.innerText||"").includes("后续问题") });
  })()`);
}

async function findFollowupFirstChip() {
  return await evalJSON(`(() => {
    let header = null;
    for (const el of document.querySelectorAll("*")) {
      const t = (el.innerText || "").trim();
      if (t === "后续问题" || (t.startsWith("后续问题") && t.length < 20)) {
        const r = el.getBoundingClientRect();
        if (r.width > 10 && r.height > 5) { header = el; break; }
      }
    }
    if (!header) return JSON.stringify({ ok: false, reason: "no_header" });
    const hr = header.getBoundingClientRect();
    // Find clickable/hoverable suggestion rows just below header in center column
    const chips = [];
    for (const el of document.querySelectorAll("button,div,li,a,span")) {
      const r = el.getBoundingClientRect();
      if (r.y < hr.bottom - 5 || r.y > hr.bottom + 220) continue;
      if (r.x < 280 || r.x > window.innerWidth * 0.65) continue;
      if (r.width < 80 || r.height < 18 || r.height > 100) continue;
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      if (!t || t === "后续问题" || t.length < 10 || t.length > 200) continue;
      // skip if it's a big container holding many lines
      if ((el.innerText || "").split("\\n").filter(Boolean).length > 3) continue;
      chips.push({ label: t.slice(0, 120), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), tag: el.tagName });
    }
    // prefer deeper/smaller elements: sort by area ascending
    chips.sort((a, b) => (a.w * a.h) - (b.w * b.h));
    const seen = new Set();
    const uniq = [];
    for (const c of chips) {
      if (seen.has(c.label)) continue;
      seen.add(c.label);
      uniq.push(c);
    }
    return JSON.stringify({ ok: true, header: { x: hr.x, y: hr.y }, chips: uniq.slice(0, 8) });
  })()`);
}

async function listHoverActions(chip) {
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
      const hitAsk = label.includes(ASK) || /Ask in new/i.test(label);
      const hitBranch = label.includes(BRANCH) || /branch|fork|分支|从此处/i.test(label);
      if (hitAsk || hitBranch) {
        out.push({ kind: hitAsk ? "ask" : "branch", label: label.slice(0, 80),
          x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    // also small icon buttons near chip
    const cx = ${chip ? chip.x : 0}, cy = ${chip ? chip.y : 0}, cw = ${chip ? chip.w : 0}, ch = ${chip ? chip.h : 0};
    const near = [];
    if (cw) {
      for (const el of document.querySelectorAll("button,[role=button]")) {
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4 || r.width > 120) continue;
        if (Math.abs((r.y + r.height/2) - (cy + ch/2)) > 36) continue;
        if (r.x < cx - 20 || r.x > cx + cw + 80) continue;
        const st = getComputedStyle(el);
        if (st.display === "none" || st.visibility === "hidden") continue;
        const label = ((el.innerText||"") + " " + (el.getAttribute("aria-label")||"") + " " + (el.getAttribute("title")||"")).trim().slice(0,60);
        near.push({ label, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    return JSON.stringify({ buttons: out, near });
  })()`);
}

async function listResultsFull() {
  return await evalJSON(`(() => {
    let resultsY = null, resultsBottom = window.innerHeight;
    for (const el of document.querySelectorAll("*")) {
      const t = (el.innerText || "").trim().split("\\n")[0];
      if (t === "结果") {
        const r = el.getBoundingClientRect();
        if (r.x > window.innerWidth * 0.4) {
          resultsY = r.y;
          // find next accordion header below
          for (const el2 of document.querySelectorAll("*")) {
            const t2 = (el2.innerText || "").trim().split("\\n")[0];
            if ((t2 === "计算" || t2 === "笔记" || t2 === "待办") && el2 !== el) {
              const r2 = el2.getBoundingClientRect();
              if (r2.x > window.innerWidth * 0.4 && r2.y > r.y + 20) {
                resultsBottom = Math.min(resultsBottom, r2.y);
              }
            }
          }
          break;
        }
      }
    }
    const tools = [];
    for (const el of document.querySelectorAll("button,[role=button],a,input,[title]")) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.45) continue;
      if (resultsY == null) continue;
      if (r.y < resultsY - 5 || r.y > resultsBottom - 5) continue;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") continue;
      if (r.width < 6 || r.height < 6) continue;
      const label = ((el.innerText || "").trim() || el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("placeholder") || "").replace(/\\s+/g, " ").slice(0, 60);
      if (!label || label === "结果") continue;
      tools.push({ label, tag: el.tagName, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
    }
    const rows = [];
    for (const el of document.querySelectorAll("button,a,[role=button],div,li,span")) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.45) continue;
      if (resultsY == null || r.y < resultsY + 30 || r.y > resultsBottom) continue;
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      if (!t || t.length > 80) continue;
      if (/\\.(csv|tsv|txt|png|jpg|pdf|json|html|md)$/i.test(t) || /^Home$/i.test(t) || /\\/$/.test(t)) {
        rows.push({ label: t.slice(0, 60), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    const seen = new Set(); const rowDedup = [];
    for (const n of rows) { if (seen.has(n.label)) continue; seen.add(n.label); rowDedup.push(n); }
    // also capture breadcrumb / path text in results
    return JSON.stringify({ resultsY, resultsBottom, tools, rows: rowDedup.slice(0, 40),
      bodyHasFilter: (document.body.innerText||"").includes("Filter"),
      bodyHasTime: /\\bTime\\b/.test(document.body.innerText||"") });
  })()`);
}

const resultsReport = [];
const followupReport = [];

// Find best session for results
let bestSession = null;
let bestProbe = null;
for (const sess of SESSIONS) {
  console.log("probe", sess);
  await goto(sess);
  await dismiss();
  await expandResults();
  await sleep(1000);
  const p = await probeSession();
  console.log("probe result", JSON.stringify(p));
  if (!bestProbe) { bestProbe = p; bestSession = sess; }
  if (p.hasFilter || (!p.hasResultsEmpty && (p.fileHits || []).length > 0) || (p.tools || []).length > 3) {
    bestSession = sess;
    bestProbe = p;
    break;
  }
  // prefer one with more tools
  if ((p.tools || []).length > (bestProbe.tools || []).length) {
    bestSession = sess;
    bestProbe = p;
  }
}
console.log("bestSession", bestSession, "tools", (bestProbe.tools || []).length);

await goto(bestSession);
await dismiss();
await expandResults();
await sleep(1500);

// If still empty, try clicking left-sidebar cloud files or task that has files - also try maximizing results by collapsing compute
await evalJSON(`(() => {
  // collapse 计算 to give results more room? click its header if expanded
  for (const el of document.querySelectorAll("button,[aria-expanded]")) {
    const t = (el.innerText || "").trim().split("\\n")[0];
    if (t === "计算") {
      const h = el.closest("[aria-expanded],button") || el;
      if (h.getAttribute("aria-expanded") === "true" || h.getAttribute("data-state") === "open") {
        // leave open - user wants both
      }
    }
  }
  return "ok";
})()`);

let rtools = await listResultsFull();
console.log("results full", JSON.stringify(rtools).slice(0, 2500));
writeFileSync(join(OUT, "_results_toolbar_probe2.json"), JSON.stringify({ session: bestSession, probe: bestProbe, rtools }, null, 2));

// baseline
{
  const { data, entry } = await dump("ui__results_list", "results-panel", { note: "baseline", session: bestSession });
  const ok = !(data.bodyText || "").includes("暂无结果") || (rtools.tools || []).length > 2;
  entry.empty = !ok;
  updateIndex(entry);
  resultsReport.push({ slug: "ui__results_list", label: "baseline", nodes: data.nodeCount, ok, session: bestSession, rightSnippet: (data.rightText || "").slice(0, 200) });
}

function classify(label) {
  if (/filter/i.test(label)) return { slug: "ui__results_filter", action: "focus" };
  if (/^home$/i.test(label)) return { slug: "ui__results_home", action: "click" };
  if (/grid|网格|Gallery/i.test(label)) return { slug: "ui__results_view_grid", action: "click" };
  if (/list|列表/i.test(label)) return { slug: "ui__results_view_list", action: "click" };
  if (/\\bTime\\b|sort|排序/i.test(label)) return { slug: "ui__results_sort", action: "click" };
  if (/download|下载/i.test(label)) return { slug: "ui__results_download", action: "download" };
  if (/refresh|刷新|Refresh results/i.test(label)) return { slug: "ui__results_refresh", action: "click" };
  if (/collapse|折叠|Expand|Collapse/i.test(label)) return { slug: "ui__results_collapse", action: "click" };
  if (/^关闭$|^Close$/i.test(label)) return { slug: "ui__results_close", action: "skip" };
  if (/delete|删除/i.test(label)) return { slug: "ui__results_delete_confirm", action: "delete_probe" };
  return null;
}

const planned = [];
const seen = new Set();
for (const t of (rtools.tools || [])) {
  const c = classify(t.label);
  if (!c || seen.has(c.slug)) continue;
  seen.add(c.slug);
  planned.push({ ...t, ...c });
}
console.log("planned", planned.map((p) => p.slug + ":" + p.label));

// If view/sort missing, map icon-only buttons in header row by position (skip 关闭/refresh known)
const headerRow = (rtools.tools || []).filter((t) => rtools.resultsY != null && Math.abs(t.y - rtools.resultsY) < 40)
  .sort((a, b) => a.x - b.x);
console.log("headerRow", headerRow.map((t) => t.label + "@" + t.x));

for (const tool of planned) {
  try {
    if (tool.action === "download") {
      resultsReport.push({ slug: tool.slug, label: tool.label, nodes: 0, ok: false, failReason: "skipped_download_no_ui" });
      continue;
    }
    if (tool.action === "skip") {
      resultsReport.push({ slug: tool.slug, label: tool.label, nodes: 0, ok: false, failReason: "skipped_close_panel" });
      continue;
    }
    if (tool.action === "delete_probe") {
      await clickAt(tool.x + tool.w / 2, tool.y + tool.h / 2);
      await sleep(1500);
      const dlg = await evalJSON(`(() => {
        const visible = [];
        for (const el of document.querySelectorAll('[role=dialog],[role=alertdialog],[data-state=open]')) {
          const r = el.getBoundingClientRect();
          const st = getComputedStyle(el);
          if (st.display==='none'||r.width<40) continue;
          visible.push((el.innerText||'').replace(/\\s+/g,' ').slice(0,200));
        }
        return JSON.stringify({ count: visible.length, text: visible[0] || "" });
      })()`);
      if (dlg.count > 0) {
        const { data, entry } = await dump("ui__results_delete_confirm", "results-dialog", { tabLabel: tool.label });
        updateIndex(entry);
        resultsReport.push({ slug: "ui__results_delete_confirm", label: tool.label, nodes: data.nodeCount, ok: true, dialog: dlg.text });
      } else {
        resultsReport.push({ slug: "ui__results_delete_confirm", label: tool.label, nodes: 0, ok: false, failReason: "no_confirm_dialog" });
      }
      await dismiss();
      continue;
    }
    await clickAt(tool.x + tool.w / 2, tool.y + tool.h / 2);
    await sleep(2000);
    const { data, entry } = await dump(tool.slug, "results-tool", { tabLabel: tool.label });
    updateIndex(entry);
    resultsReport.push({ slug: tool.slug, label: tool.label, nodes: data.nodeCount, ok: true, rightSnippet: (data.rightText || "").slice(0, 160) });
    console.log("OK", tool.slug, data.nodeCount);
    if (tool.action === "focus") await dismiss();
  } catch (e) {
    resultsReport.push({ slug: tool.slug, label: tool.label, nodes: 0, ok: false, failReason: String(e.message || e) });
  }
}

// Icon-position fallback for list/grid/sort/collapse if missing and we have enough header icons
async function dumpIcon(slug, tool) {
  await clickAt(tool.x + tool.w / 2, tool.y + tool.h / 2);
  await sleep(2000);
  const { data, entry } = await dump(slug, "results-tool", { tabLabel: tool.label, via: "icon_pos" });
  updateIndex(entry);
  resultsReport.push({ slug, label: tool.label, nodes: data.nodeCount, ok: true, via: "icon_pos" });
  console.log("OK icon", slug, tool.label);
}

const needed = [
  ["ui__results_collapse", 0],
  ["ui__results_view_list", null],
  ["ui__results_view_grid", null],
  ["ui__results_sort", null],
];
// Heuristic: header icons left-to-right often: collapse, refresh?, list, grid, sort/Time, download, close
// Use labels when possible; else pick non-close/non-refresh icons
const actionable = headerRow.filter((t) => !/^关闭$|^Close$/i.test(t.label) && !/Refresh/i.test(t.label));
if (!resultsReport.some((r) => r.slug === "ui__results_view_grid" && r.ok) && actionable[1]) {
  await dumpIcon("ui__results_view_grid", actionable[1]);
}
if (!resultsReport.some((r) => r.slug === "ui__results_view_list" && r.ok) && actionable[0]) {
  await dumpIcon("ui__results_view_list", actionable[0]);
}
if (!resultsReport.some((r) => r.slug === "ui__results_sort" && r.ok)) {
  const timeBtn = headerRow.find((t) => /Time|排序|Sort/i.test(t.label)) || actionable[2];
  if (timeBtn) await dumpIcon("ui__results_sort", timeBtn);
}
if (!resultsReport.some((r) => r.slug === "ui__results_collapse" && r.ok) && actionable[0]) {
  // only if label suggests collapse
  const col = headerRow.find((t) => /collapse|折叠|Expand|Chevron/i.test(t.label));
  if (col) await dumpIcon("ui__results_collapse", col);
}

// folder + file
const folder = (rtools.rows || []).find((r) => !/\\./.test(r.label.split(/\\s+/).pop()) && !/^Home$/i.test(r.label));
if (folder) {
  await clickAt(folder.x + 16, folder.y + folder.h / 2);
  await sleep(2000);
  const slug = "ui__results_folder_open_" + folder.label.toLowerCase().replace(/[^a-z0-9]+/gi, "_").slice(0, 30);
  const { data, entry } = await dump(slug, "results-folder", { tabLabel: folder.label });
  updateIndex(entry);
  resultsReport.push({ slug, label: folder.label, nodes: data.nodeCount, ok: true });
}
const fileRow = (rtools.rows || []).find((r) => /\\.(csv|tsv|txt|png|json|md|html)$/i.test(r.label));
if (fileRow) {
  await clickAt(fileRow.x + Math.min(40, fileRow.w / 2), fileRow.y + fileRow.h / 2);
  await sleep(2000);
  const { data, entry } = await dump("ui__results_file_preview", "results-file", { tabLabel: fileRow.label });
  updateIndex(entry);
  resultsReport.push({ slug: "ui__results_file_preview", label: fileRow.label, nodes: data.nodeCount, ok: true });
  await dismiss();
}

// Hover file row for action icons (locate/open/download/delete) — delete only confirm
if (fileRow) {
  await hoverAt(fileRow.x + fileRow.w - 40, fileRow.y + fileRow.h / 2);
  await sleep(800);
  const rowActs = await evalJSON(`(() => {
    const out = [];
    for (const el of document.querySelectorAll("button,[role=button],[title]")) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.45) continue;
      const label = ((el.innerText||"")+" "+(el.getAttribute("aria-label")||"")+" "+(el.getAttribute("title")||"")).trim().slice(0,60);
      if (!label) continue;
      if (/delete|删除|download|下载|open|打开|locate|定位|reveal|preview/i.test(label)) {
        out.push({ label, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    return JSON.stringify({ acts: out });
  })()`);
  console.log("file row acts", JSON.stringify(rowActs));
  for (const act of (rowActs.acts || [])) {
    if (/download|下载/i.test(act.label)) {
      resultsReport.push({ slug: "ui__results_file_download", label: act.label, nodes: 0, ok: false, failReason: "skipped_download_no_ui" });
      continue;
    }
    if (/delete|删除/i.test(act.label)) {
      await clickAt(act.x + act.w / 2, act.y + act.h / 2);
      await sleep(1500);
      const dlg = await evalJSON(`(() => {
        const visible = [];
        for (const el of document.querySelectorAll('[role=dialog],[role=alertdialog]')) {
          const r = el.getBoundingClientRect(); if (r.width<40) continue;
          visible.push((el.innerText||'').replace(/\\s+/g,' ').slice(0,200));
        }
        return JSON.stringify({ count: visible.length, text: visible[0]||"" });
      })()`);
      if (dlg.count > 0) {
        const { data, entry } = await dump("ui__results_delete_confirm", "results-dialog", { tabLabel: act.label });
        updateIndex(entry);
        resultsReport.push({ slug: "ui__results_delete_confirm", label: act.label, nodes: data.nodeCount, ok: true, dialog: dlg.text });
      } else {
        resultsReport.push({ slug: "ui__results_delete_confirm", label: act.label, nodes: 0, ok: false, failReason: "no_confirm_dialog" });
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
      resultsReport.push({ slug, label: act.label, nodes: data.nodeCount, ok: true });
      await dismiss();
    }
  }
}

writeFileSync(join(OUT, "_results_toolbar_report.json"), JSON.stringify({ session: bestSession, rtools, report: resultsReport }, null, 2));
updateIndex(null, "lastResultsTools", resultsReport);

// ===== FOLLOWUP =====
console.log("=== FOLLOWUP ===");
// Prefer session that has 后续问题
let followSession = bestSession;
for (const sess of SESSIONS) {
  await goto(sess);
  await sleep(1000);
  const sc = await scrollChatToBottom();
  console.log("scroll", sess, sc);
  await sleep(800);
  const sc2 = await scrollChatToBottom();
  if (sc2.found || sc2.hasFollow) { followSession = sess; break; }
}
await goto(followSession);
await sleep(1000);
await scrollChatToBottom();
await sleep(800);
await scrollChatToBottom();
await sleep(500);

let chipInfo = await findFollowupFirstChip();
console.log("chipInfo", JSON.stringify(chipInfo));
writeFileSync(join(OUT, "_followup_probe.json"), JSON.stringify(chipInfo, null, 2));

if (!chipInfo.ok || !(chipInfo.chips || []).length) {
  // try clicking task list items that look completed
  followupReport.push({ slug: "ui__ask_in_new_task", ok: false, failReason: "no_followup_chips", session: followSession });
  followupReport.push({ slug: "ui__branch_new_task", ok: false, failReason: "no_followup_chips", session: followSession });
} else {
  const first = chipInfo.chips[0];
  // hover center then right edge
  await hoverAt(first.x + Math.min(60, first.w / 3), first.y + first.h / 2);
  await sleep(1000);
  let acts = await listHoverActions(first);
  console.log("acts1", JSON.stringify(acts));
  if (!(acts.buttons || []).length) {
    await hoverAt(first.x + first.w - 28, first.y + first.h / 2);
    await sleep(1000);
    acts = await listHoverActions(first);
    console.log("acts2", JSON.stringify(acts));
  }

  // ASK
  let ask = (acts.buttons || []).find((b) => b.kind === "ask");
  if (!ask && (acts.near || []).length) {
    ask = (acts.near || []).find((n) => /新任务中提问|Ask in new/i.test(n.label));
  }
  if (ask) {
    await hoverAt(first.x + Math.min(60, first.w / 3), first.y + first.h / 2);
    await sleep(600);
    await clickAt(ask.x + ask.w / 2, ask.y + ask.h / 2);
    await sleep(2500);
    const { data, entry } = await dump("ui__ask_in_new_task", "followup-action", { tabLabel: ask.label, fromChip: first.label });
    updateIndex(entry);
    followupReport.push({ slug: "ui__ask_in_new_task", label: ask.label, nodes: data.nodeCount, ok: true, realPath: data.realPath });
    console.log("OK ask", data.realPath);
    await goto(followSession);
    await sleep(1200);
    await scrollChatToBottom();
    await sleep(500);
  } else {
    followupReport.push({ slug: "ui__ask_in_new_task", ok: false, failReason: "button_not_found_on_hover", near: acts.near });
  }

  // BRANCH — only once
  chipInfo = await findFollowupFirstChip();
  const first2 = (chipInfo.chips || [])[0] || first;
  await hoverAt(first2.x + first2.w - 28, first2.y + first2.h / 2);
  await sleep(1000);
  acts = await listHoverActions(first2);
  console.log("acts branch", JSON.stringify(acts));
  let branch = (acts.buttons || []).find((b) => b.kind === "branch");
  if (!branch) {
    branch = (acts.near || []).find((n) => /从此处|branch|fork|分支/i.test(n.label));
  }
  if (!branch) {
    // rightmost small icon near chip that isn't ask
    const icons = (acts.near || []).filter((n) => n.w <= 40 && n.h <= 40).sort((a, b) => b.x - a.x);
    branch = icons[0];
    if (branch) branch = { ...branch, kind: "branch_guess" };
  }
  if (branch) {
    await clickAt(branch.x + branch.w / 2, branch.y + branch.h / 2);
    await sleep(2500);
    const { data, entry } = await dump("ui__branch_new_task", "followup-action", { tabLabel: branch.label || "branch", fromChip: first2.label });
    updateIndex(entry);
    followupReport.push({ slug: "ui__branch_new_task", label: branch.label || "branch", nodes: data.nodeCount, ok: true, realPath: data.realPath });
    console.log("OK branch", data.realPath);
  } else {
    followupReport.push({ slug: "ui__branch_new_task", ok: false, failReason: "button_not_found_on_hover", near: acts.near });
  }
}

writeFileSync(join(OUT, "_followup_report.json"), JSON.stringify({ session: followSession, report: followupReport }, null, 2));
updateIndex(null, "lastFollowup", followupReport);
updateIndex(null, "lastResultsTools", resultsReport);

console.log("==== SUMMARY RESULTS ====");
console.log(JSON.stringify(resultsReport, null, 2));
console.log("==== SUMMARY FOLLOWUP ====");
console.log(JSON.stringify(followupReport, null, 2));
cdp.close();
process.exit(0);
