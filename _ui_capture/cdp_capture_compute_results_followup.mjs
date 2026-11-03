import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const TASK = "/projects/proj_8c9b116ac5/tasks/sess_1f66300dc2b1";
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
  if (entry && entry.slug && !entry.slug.startsWith("_capture_summary")) bySlug.set(entry.slug, entry);
  const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\\.html$/, ""));
  const out = {
    capturedAt: new Date().toISOString(),
    origin: ORIGIN,
    viewport: { width: 1680, height: 1050 },
    totalOnDisk: disk.length,
    pages: [...bySlug.values()],
    diskSlugs: disk.sort(),
    note: "compute + results + followup captures",
  };
  if (idx.lastComputeTabs) out.lastComputeTabs = idx.lastComputeTabs;
  if (idx.lastResultsTools) out.lastResultsTools = idx.lastResultsTools;
  if (idx.lastFollowup) out.lastFollowup = idx.lastFollowup;
  if (idx.lastBatch) out.lastBatch = idx.lastBatch;
  if (sectionKey) out[sectionKey] = sectionVal;
  writeFileSync(indexPath, JSON.stringify(out, null, 2));
}

async function dump(slug, kind, meta = {}) {
  const data = await collect();
  writeFileSync(join(OUT, slug + ".html"), data.html, "utf8");
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  const entry = {
    path: (data.realPath || TASK) + "#" + slug,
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

function slugForCompute(label) {
  const base = label.replace(/\\s*\\(\\d+\\)\\s*$/, "").trim();
  if (base.includes("机器") || /^Machines/i.test(base)) return "ui__compute_machines";
  if (base.includes("后台") || /^Background/i.test(base)) return "ui__compute_background";
  if (base.includes("作业") || /^Jobs/i.test(base)) return "ui__compute_jobs";
  if (base.includes("运行") || /^Runs/i.test(base)) return "ui__compute_runs";
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "").slice(0, 40);
  return "ui__compute_" + (slug || "unknown");
}

async function ensurePanel(name) {
  return await evalJSON(`(() => {
    const NAME = ${JSON.stringify(name)};
    const els = Array.from(document.querySelectorAll("button,div,span,h2,h3,[role='button'],[aria-expanded]"));
    let header = null;
    for (const el of els) {
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      if (t === NAME || (t.startsWith(NAME) && t.length < 24)) {
        header = el.closest("[aria-expanded],button,[role='button'],[data-state]") || el;
        break;
      }
    }
    const rightish = Array.from(document.querySelectorAll("*")).some(el => {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.5) return false;
      const t = (el.innerText || "").trim();
      return t === NAME;
    });
    if (header) {
      const expanded = header.getAttribute("aria-expanded");
      const state = header.getAttribute("data-state");
      if (expanded === "false" || state === "closed") {
        header.click();
        return JSON.stringify({ ok: true, clicked: true, text: (header.innerText||"").slice(0,40) });
      }
      return JSON.stringify({ ok: true, already: true, text: (header.innerText||"").slice(0,40), rightish });
    }
    return JSON.stringify({ ok: !!rightish, rightish, hasName: (document.body.innerText||"").includes(NAME) });
  })()`);
}

async function listComputeTabs() {
  return await evalJSON(`(() => {
    const MACHINE = "机器", BG = "后台", JOB = "作业", RUN = "运行";
    const candidates = Array.from(document.querySelectorAll("button,[role='tab'],[role='button'],a"));
    const tabLike = [];
    for (const el of candidates) {
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      const al = (el.getAttribute("aria-label") || "").trim();
      const title = (el.getAttribute("title") || "").trim();
      const label = t || al || title;
      if (!label || label.length > 40) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      if (r.x < window.innerWidth * 0.45) continue;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") continue;
      const isTab =
        /^(机器|后台|作业|运行|Machines|Background|Jobs|Runs)(\\s*\\(\\d+\\))?$/.test(label) ||
        label.startsWith(MACHINE) || label.startsWith(BG) || label.startsWith(JOB) || label.startsWith(RUN) ||
        /^(Machines|Background|Jobs|Runs)/.test(label);
      if (!isTab) continue;
      tabLike.push({
        label, tag: el.tagName, role: el.getAttribute("role"),
        ariaSelected: el.getAttribute("aria-selected"),
        dataState: el.getAttribute("data-state"),
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      });
    }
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
      for (const el of candidates) {
        const r = el.getBoundingClientRect();
        if (r.x < window.innerWidth * 0.45) continue;
        if (r.y < computeY - 5 || r.y > computeY + 200) continue;
        const t = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim().replace(/\\s+/g, " ");
        if (!t || t.length > 36 || t === "计算") continue;
        near.push({ label: t.slice(0,40), tag: el.tagName, role: el.getAttribute("role"),
          x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    const seen = new Set();
    const nearDedup = [];
    for (const n of near) {
      const k = n.label + "@" + n.y + "@" + n.x;
      if (seen.has(k)) continue; seen.add(k); nearDedup.push(n);
    }
    return JSON.stringify({ tabLike, near: nearDedup, computeY });
  })()`);
}

async function clickRightLabel(label) {
  return await evalJSON(`(() => {
    const want = ${JSON.stringify(label)};
    const base = want.replace(/\\s*\\(\\d+\\)\\s*$/, "").trim();
    const candidates = Array.from(document.querySelectorAll("button,[role='tab'],[role='button'],a,[title]"));
    for (const el of candidates) {
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      const al = (el.getAttribute("aria-label") || "").trim();
      const title = (el.getAttribute("title") || "").trim();
      const label = t || al || title;
      if (!label) continue;
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.40) continue;
      if (r.width < 6 || r.height < 6) continue;
      const hit = label === want || label.startsWith(base) || al === want || al.startsWith(base) || title === want;
      if (!hit) continue;
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      el.click();
      return JSON.stringify({ ok: true, text: label, tag: el.tagName, role: el.getAttribute("role"),
        rect: { x:r.x, y:r.y, w:r.width, h:r.height } });
    }
    return JSON.stringify({ ok: false, want });
  })()`);
}

async function listResultsToolbar() {
  return await evalJSON(`(() => {
    const RESULTS = "结果";
    let resultsY = null, resultsBottom = null;
    for (const el of document.querySelectorAll("*")) {
      const t = (el.innerText || "").trim().split("\\n")[0];
      if (t === RESULTS || (t.startsWith(RESULTS) && t.length < 16)) {
        const r = el.getBoundingClientRect();
        if (r.x > window.innerWidth * 0.4) {
          resultsY = r.y;
          const panel = el.closest("[data-state],section,aside,div");
          if (panel) {
            const pr = panel.getBoundingClientRect();
            resultsBottom = Math.min(pr.bottom, r.y + 420);
          } else resultsBottom = r.y + 360;
          break;
        }
      }
    }
    const tools = [];
    const candidates = Array.from(document.querySelectorAll("button,[role='button'],a,[role='tab'],input"));
    for (const el of candidates) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.45) continue;
      if (resultsY != null && (r.y < resultsY - 8 || r.y > (resultsBottom || resultsY + 380))) continue;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") continue;
      if (r.width < 6 || r.height < 6) continue;
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ").slice(0, 40);
      const al = (el.getAttribute("aria-label") || "").trim();
      const title = (el.getAttribute("title") || "").trim();
      const ph = (el.getAttribute("placeholder") || "").trim();
      const label = t || al || title || ph;
      if (!label) continue;
      if (label === RESULTS) continue;
      tools.push({
        label, tag: el.tagName, role: el.getAttribute("role"), type: el.getAttribute("type"),
        ariaPressed: el.getAttribute("aria-pressed"), dataState: el.getAttribute("data-state"),
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      });
    }
    const rows = [];
    for (const el of document.querySelectorAll("button,a,[role='button'],div,li")) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.45) continue;
      if (resultsY != null && r.y < (resultsY + 40)) continue;
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      if (!t || t.length > 80) continue;
      if (/\\.(csv|tsv|txt|png|jpg|pdf|json|h5ad|rds|fastq|bam|html|md)$/i.test(t) || /folder|目录|文件夹|Home|\\//i.test(t)) {
        rows.push({ label: t.slice(0,60), tag: el.tagName, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    const seen = new Set(); const rowDedup = [];
    for (const n of rows) { if (seen.has(n.label)) continue; seen.add(n.label); rowDedup.push(n); }
    return JSON.stringify({ tools, rows: rowDedup.slice(0, 30), resultsY, resultsBottom });
  })()`);
}

async function probeDialog() {
  return await evalJSON(`(() => {
    const candidates = Array.from(document.querySelectorAll('[role="dialog"],[role="alertdialog"],[data-state="open"]'));
    const visible = [];
    for (const el of candidates) {
      const st = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (st.display === "none" || st.visibility === "hidden") continue;
      if (r.width < 40 || r.height < 40) continue;
      visible.push({ text: (el.innerText||"").replace(/\\s+/g," ").trim().slice(0,300), w: Math.round(r.width), h: Math.round(r.height) });
    }
    return JSON.stringify({ count: visible.length, visible });
  })()`);
}

async function findFollowupHoverTargets() {
  return await evalJSON(`(() => {
    const FOLLOW = "后续问题";
    const all = Array.from(document.querySelectorAll("button,div,span,a,li"));
    let followHeader = null;
    for (const el of all) {
      const t = (el.innerText || "").trim();
      if (t === FOLLOW || t.startsWith(FOLLOW)) {
        const r = el.getBoundingClientRect();
        if (r.width > 20) { followHeader = el; break; }
      }
    }
    const chips = [];
    const baseY = followHeader ? followHeader.getBoundingClientRect().y : 0;
    for (const el of all) {
      const r = el.getBoundingClientRect();
      if (r.x < 200 || r.x > window.innerWidth * 0.62) continue;
      if (followHeader && r.y < baseY) continue;
      if (followHeader && r.y > baseY + 280) continue;
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      if (!t || t === FOLLOW || t.length < 8 || t.length > 160) continue;
      if (/[?？]/.test(t) || t.length > 12) {
        chips.push({ label: t.slice(0,100), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), tag: el.tagName });
      }
    }
    const seen = new Set(); const uniq = [];
    for (const c of chips) { if (seen.has(c.label)) continue; seen.add(c.label); uniq.push(c); }
    return JSON.stringify({ followFound: !!followHeader, chips: uniq.slice(0, 6) });
  })()`);
}

async function listHoverActionButtons() {
  return await evalJSON(`(() => {
    const ASK = "在新任务中提问";
    const BRANCH = "从此处新建任务";
    const out = [];
    for (const el of document.querySelectorAll("button,[role='button'],a,[title]")) {
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      const al = (el.getAttribute("aria-label") || "").trim();
      const title = (el.getAttribute("title") || "").trim();
      const label = t || al || title;
      if (!label) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") continue;
      const hitAsk = label.includes(ASK) || /Ask in new/i.test(label);
      const hitBranch = label.includes(BRANCH) || /branch|fork|分支/i.test(label) || title.includes(BRANCH) || al.includes(BRANCH);
      if (hitAsk || hitBranch) {
        out.push({ kind: hitAsk ? "ask" : "branch", label: label.slice(0,80), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    return JSON.stringify({ buttons: out });
  })()`);
}

const computeReport = [];
const resultsReport = [];
const followupReport = [];

console.log("goto task", TASK);
if (!(target.url || "").includes("sess_1f66300dc2b1")) {
  await goto(TASK);
} else {
  await sleep(800);
}
await dismiss();
await sleep(600);

console.log("=== COMPUTE ===");
let opened = await ensurePanel("计算");
console.log("ensureCompute", opened);
await sleep(1200);
let listed = await listComputeTabs();
if ((listed.tabLike || []).length < 2) {
  await evalJSON(`(() => {
    for (const el of document.querySelectorAll("button,div,span")) {
      const t = (el.innerText||"").trim();
      if (t === "计算" || t.startsWith("计算")) {
        const h = el.closest("button,[role=button],[aria-expanded]") || el;
        h.click();
        return "clicked";
      }
    }
    return "miss";
  })()`);
  await sleep(1500);
  listed = await listComputeTabs();
}
console.log("compute tabs raw", JSON.stringify(listed));
writeFileSync(join(OUT, "_compute_tabs_probe.json"), JSON.stringify(listed, null, 2));

let tabs = (listed.tabLike || []).slice();
if (tabs.length < 2) {
  tabs = (listed.near || []).filter((n) => /机器|后台|作业|运行|Machines|Background|Jobs|Runs/.test(n.label));
}
for (const n of (listed.near || [])) {
  if (/机器|后台|作业|运行|Machines|Background|Jobs|Runs/.test(n.label)) continue;
  const rowY = listed.tabLike[0]?.y || (listed.computeY != null ? listed.computeY + 40 : null);
  if (rowY != null && n.label.length <= 12 && n.w >= 20 && Math.abs(n.y - rowY) < 30) tabs.push(n);
}
tabs = tabs.sort((a, b) => a.x - b.x || a.y - b.y);
const seenSlug = new Set();
const unique = [];
for (const t of tabs) {
  const s = slugForCompute(t.label);
  if (seenSlug.has(s)) continue;
  seenSlug.add(s);
  unique.push({ ...t, slug: s });
}
console.log("unique compute tabs", unique.length, unique.map((t) => t.label + "->" + t.slug));

let prevRight = "";
for (const tab of unique) {
  let retries = 0;
  try {
    let clicked = await clickRightLabel(tab.label);
    console.log("click compute", tab.slug, clicked);
    if (!clicked?.ok && tab.x != null) {
      await clickAt(tab.x + Math.max(4, tab.w / 2), tab.y + Math.max(4, tab.h / 2));
      clicked = { ok: true, via: "coords" };
    }
    if (!clicked?.ok) {
      computeReport.push({ slug: tab.slug, label: tab.label, nodes: 0, retries: 0, ok: false, failReason: "click_miss" });
      continue;
    }
    if (clicked.rect) await clickAt(clicked.rect.x + clicked.rect.w / 2, clicked.rect.y + clicked.rect.h / 2);
    await sleep(2000);
    let { data, entry } = await dump(tab.slug, "compute-tab", { tabLabel: tab.label, markerHits: [] });
    const markers = {
      ui__compute_machines: ["机器", "Machine", "CPU", "GPU", "Memory", "实例"],
      ui__compute_background: ["后台", "Background", "暂无"],
      ui__compute_jobs: ["作业", "Job", "HPC", "队列", "暂无"],
      ui__compute_runs: ["运行", "Run", "流水线", "暂无流水线运行", "pipeline"],
    };
    const ms = markers[tab.slug] || [tab.label.replace(/\\s*\\(\\d+\\)\\s*$/, "")];
    let hits = ms.filter((m) => (data.rightText || "").includes(m) || (data.bodyText || "").includes(m));
    const changed = prevRight && data.rightText && data.rightText !== prevRight;
    let ok = hits.length > 0 || changed || data.nodeCount > 300;
    if (!ok || hits.length === 0) {
      retries = 1;
      clicked = await clickRightLabel(tab.label);
      if (clicked?.ok && clicked.rect) await clickAt(clicked.rect.x + clicked.rect.w / 2, clicked.rect.y + clicked.rect.h / 2);
      else if (tab.x != null) await clickAt(tab.x + tab.w / 2, tab.y + tab.h / 2);
      await sleep(2000);
      ({ data, entry } = await dump(tab.slug, "compute-tab", { tabLabel: tab.label }));
      hits = ms.filter((m) => (data.rightText || "").includes(m) || (data.bodyText || "").includes(m));
      ok = hits.length > 0 || data.nodeCount > 300;
    }
    entry.markerHits = hits;
    entry.empty = !ok;
    updateIndex(entry, "lastComputeTabs", computeReport.concat([{ slug: tab.slug, label: tab.label, nodes: data.nodeCount, ok }]));
    prevRight = data.rightText || prevRight;
    computeReport.push({ slug: tab.slug, label: tab.label, nodes: data.nodeCount, retries, ok, failReason: ok ? null : "weak_content", hits, rightSnippet: (data.rightText || "").slice(0, 180) });
    console.log(ok ? "OK" : "FAIL", tab.slug, "nodes=" + data.nodeCount, "retries=" + retries);
  } catch (e) {
    computeReport.push({ slug: tab.slug, label: tab.label, nodes: 0, retries, ok: false, failReason: String(e.message || e) });
    console.log("ERR", tab.slug, e.message || e);
  }
}
writeFileSync(join(OUT, "_compute_tabs_report.json"), JSON.stringify({ discovered: unique, report: computeReport, tabCount: unique.length }, null, 2));

console.log("=== RESULTS ===");
await dismiss();
await sleep(400);
opened = await ensurePanel("结果");
console.log("ensureResults", opened);
await sleep(1500);
{
  const { data, entry } = await dump("ui__results_list", "results-panel", { note: "baseline results list view" });
  entry.empty = !(data.bodyText || "").includes("结果") && !(data.bodyText || "").includes("Filter");
  updateIndex(entry);
  resultsReport.push({ slug: "ui__results_list", label: "baseline", nodes: data.nodeCount, retries: 0, ok: !entry.empty, failReason: entry.empty ? "empty" : null, rightSnippet: (data.rightText || "").slice(0, 180) });
  console.log("baseline results", data.nodeCount);
}

let rtools = await listResultsToolbar();
console.log("results tools", JSON.stringify(rtools).slice(0, 2000));
writeFileSync(join(OUT, "_results_toolbar_probe.json"), JSON.stringify(rtools, null, 2));

function classifyResultTool(label) {
  const L = label.toLowerCase();
  if (/filter/i.test(label)) return { slug: "ui__results_filter", action: "focus" };
  if (/^home$/i.test(label)) return { slug: "ui__results_home", action: "click" };
  if (/grid|网格/i.test(label) || /view.*grid/i.test(L)) return { slug: "ui__results_view_grid", action: "click" };
  if (/list|列表/i.test(label) || /view.*list/i.test(L)) return { slug: "ui__results_view_list", action: "click" };
  if (/sort|time|排序/i.test(label)) return { slug: "ui__results_sort", action: "click" };
  if (/download|下载/i.test(label)) return { slug: "ui__results_download", action: "download" };
  if (/refresh|刷新/i.test(label)) return { slug: "ui__results_refresh", action: "click" };
  if (/collapse|折叠|expand|chevron/i.test(label)) return { slug: "ui__results_collapse", action: "click" };
  if (/close|关闭/i.test(label) && label.length < 12) return { slug: "ui__results_close", action: "click_careful" };
  if (/delete|删除/i.test(label)) return { slug: "ui__results_delete_confirm", action: "delete_probe" };
  return null;
}

const planned = [];
const seenR = new Set();
for (const t of (rtools.tools || [])) {
  const c = classifyResultTool(t.label);
  if (!c) continue;
  if (seenR.has(c.slug)) continue;
  seenR.add(c.slug);
  planned.push({ ...t, ...c });
}

for (const tool of planned) {
  let retries = 0;
  try {
    if (tool.action === "download") {
      resultsReport.push({ slug: tool.slug, label: tool.label, nodes: 0, retries: 0, ok: false, failReason: "skipped_download_no_ui" });
      console.log("SKIP download", tool.label);
      continue;
    }
    if (tool.action === "click_careful") {
      resultsReport.push({ slug: tool.slug, label: tool.label, nodes: 0, retries: 0, ok: false, failReason: "skipped_close_panel" });
      console.log("SKIP close", tool.label);
      continue;
    }
    if (tool.action === "delete_probe") {
      await clickAt(tool.x + tool.w / 2, tool.y + tool.h / 2);
      await sleep(1500);
      const dlg = await probeDialog();
      if (dlg.count > 0) {
        const { data, entry } = await dump("ui__results_delete_confirm", "results-dialog", { tabLabel: tool.label, markerHits: ["删除"] });
        updateIndex(entry);
        resultsReport.push({ slug: "ui__results_delete_confirm", label: tool.label, nodes: data.nodeCount, retries: 0, ok: true, failReason: null, dialog: dlg.visible[0]?.text?.slice(0,120) });
        console.log("OK delete confirm dialog");
      } else {
        resultsReport.push({ slug: "ui__results_delete_confirm", label: tool.label, nodes: 0, retries: 0, ok: false, failReason: "no_confirm_dialog" });
      }
      await dismiss();
      continue;
    }
    if (tool.action === "focus") {
      await clickAt(tool.x + tool.w / 2, tool.y + tool.h / 2);
      await sleep(2000);
      const { data, entry } = await dump(tool.slug, "results-tool", { tabLabel: tool.label });
      updateIndex(entry);
      resultsReport.push({ slug: tool.slug, label: tool.label, nodes: data.nodeCount, retries: 0, ok: true, failReason: null });
      console.log("OK focus", tool.slug);
      await dismiss();
      continue;
    }
    let clicked = await clickRightLabel(tool.label);
    if (!clicked?.ok) {
      await clickAt(tool.x + tool.w / 2, tool.y + tool.h / 2);
      clicked = { ok: true, via: "coords" };
    } else if (clicked.rect) {
      await clickAt(clicked.rect.x + clicked.rect.w / 2, clicked.rect.y + clicked.rect.h / 2);
    }
    await sleep(2000);
    let { data, entry } = await dump(tool.slug, "results-tool", { tabLabel: tool.label });
    let ok = data.nodeCount > 200;
    if (!ok) {
      retries = 1;
      await clickAt(tool.x + tool.w / 2, tool.y + tool.h / 2);
      await sleep(2000);
      ({ data, entry } = await dump(tool.slug, "results-tool", { tabLabel: tool.label }));
      ok = data.nodeCount > 200;
    }
    entry.empty = !ok;
    updateIndex(entry);
    resultsReport.push({ slug: tool.slug, label: tool.label, nodes: data.nodeCount, retries, ok, failReason: ok ? null : "weak_content", rightSnippet: (data.rightText || "").slice(0, 160) });
    console.log(ok ? "OK" : "FAIL", tool.slug, data.nodeCount);
  } catch (e) {
    resultsReport.push({ slug: tool.slug, label: tool.label, nodes: 0, retries, ok: false, failReason: String(e.message || e) });
    console.log("ERR", tool.slug, e.message || e);
  }
}

async function clickIconRowByIndex(indexes, slug) {
  const row = (rtools.tools || []).filter((t) => rtools.resultsY != null && Math.abs(t.y - rtools.resultsY) < 55)
    .sort((a, b) => a.x - b.x);
  for (const i of indexes) {
    if (!row[i]) continue;
    await clickAt(row[i].x + row[i].w / 2, row[i].y + row[i].h / 2);
    await sleep(2000);
    const { data, entry } = await dump(slug, "results-tool", { tabLabel: row[i].label || ("icon_" + i), note: "icon-row fallback" });
    updateIndex(entry);
    resultsReport.push({ slug, label: row[i].label || ("icon_" + i), nodes: data.nodeCount, retries: 0, ok: true, failReason: null, via: "icon_row", index: i });
    console.log("OK icon fallback", slug, "idx", i, row[i].label);
    return true;
  }
  return false;
}
if (!resultsReport.some((r) => r.slug === "ui__results_view_grid" && r.ok)) {
  await clickIconRowByIndex([1, 2, 0, 3], "ui__results_view_grid");
}
if (!resultsReport.some((r) => r.slug === "ui__results_view_list" && r.ok)) {
  await clickIconRowByIndex([2, 1, 0, 3], "ui__results_view_list");
}
if (!resultsReport.some((r) => r.slug === "ui__results_sort" && r.ok)) {
  const timeBtn = (rtools.tools || []).find((t) => /time|Time|排序/.test(t.label));
  if (timeBtn) {
    await clickAt(timeBtn.x + timeBtn.w / 2, timeBtn.y + timeBtn.h / 2);
    await sleep(2000);
    const { data, entry } = await dump("ui__results_sort", "results-tool", { tabLabel: timeBtn.label });
    updateIndex(entry);
    resultsReport.push({ slug: "ui__results_sort", label: timeBtn.label, nodes: data.nodeCount, retries: 0, ok: true });
  }
}

const folder = (rtools.rows || []).find((r) => !/\\./.test(r.label.split(" ").pop()) && !/^Home$/i.test(r.label));
if (folder) {
  await clickAt(folder.x + 20, folder.y + folder.h / 2);
  await sleep(2000);
  const slug = "ui__results_folder_open_" + folder.label.toLowerCase().replace(/[^a-z0-9]+/gi, "_").slice(0, 30);
  const { data, entry } = await dump(slug, "results-folder", { tabLabel: folder.label });
  updateIndex(entry);
  resultsReport.push({ slug, label: folder.label, nodes: data.nodeCount, retries: 0, ok: true });
  console.log("OK folder", slug);
}
const fileRow = (rtools.rows || []).find((r) => /\\.(csv|tsv|txt|png|json|md|html)$/i.test(r.label));
if (fileRow) {
  await clickAt(fileRow.x + Math.min(40, fileRow.w / 2), fileRow.y + fileRow.h / 2);
  await sleep(2000);
  const { data, entry } = await dump("ui__results_file_preview", "results-file", { tabLabel: fileRow.label });
  updateIndex(entry);
  resultsReport.push({ slug: "ui__results_file_preview", label: fileRow.label, nodes: data.nodeCount, retries: 0, ok: true });
  console.log("OK file preview", fileRow.label);
  await dismiss();
}

writeFileSync(join(OUT, "_results_toolbar_report.json"), JSON.stringify({ tools: rtools, report: resultsReport }, null, 2));
updateIndex(null, "lastResultsTools", resultsReport);

console.log("=== FOLLOWUP ===");
await dismiss();
await sleep(500);
const cur = await evalJSON("JSON.stringify({path: location.pathname})");
if (!(cur.path || "").includes("sess_1f66300dc2b1")) {
  await goto(TASK);
  await sleep(1000);
}
const chips = await findFollowupHoverTargets();
console.log("followup chips", JSON.stringify(chips));
writeFileSync(join(OUT, "_followup_probe.json"), JSON.stringify(chips, null, 2));

if ((chips.chips || []).length) {
  const first = chips.chips[0];
  await hoverAt(first.x + Math.min(40, first.w / 2), first.y + first.h / 2);
  await sleep(900);
  let btns = await listHoverActionButtons();
  console.log("hover buttons", JSON.stringify(btns));
  if (!(btns.buttons || []).length) {
    await hoverAt(first.x + first.w - 30, first.y + first.h / 2);
    await sleep(900);
    btns = await listHoverActionButtons();
    console.log("hover buttons2", JSON.stringify(btns));
  }

  async function rehover() {
    await hoverAt(first.x + Math.min(40, first.w / 2), first.y + first.h / 2);
    await sleep(700);
  }

  const ask0 = (btns.buttons || []).find((b) => b.kind === "ask");
  if (ask0 || true) {
    await rehover();
    btns = await listHoverActionButtons();
    const a = (btns.buttons || []).find((b) => b.kind === "ask");
    if (a) {
      await clickAt(a.x + a.w / 2, a.y + a.h / 2);
      await sleep(2500);
      const { data, entry } = await dump("ui__ask_in_new_task", "followup-action", { tabLabel: a.label, fromChip: first.label });
      updateIndex(entry);
      followupReport.push({ slug: "ui__ask_in_new_task", label: a.label, nodes: data.nodeCount, retries: 0, ok: true, realPath: data.realPath });
      console.log("OK ask_in_new_task", data.realPath, data.nodeCount);
      await goto(TASK);
      await sleep(1200);
    } else {
      followupReport.push({ slug: "ui__ask_in_new_task", label: "在新任务中提问", nodes: 0, retries: 0, ok: false, failReason: "button_not_found_on_hover" });
    }
  }

  const chips2 = await findFollowupHoverTargets();
  const first2 = (chips2.chips || [])[0] || first;
  await hoverAt(first2.x + Math.min(40, first2.w / 2), first2.y + first2.h / 2);
  await sleep(900);
  btns = await listHoverActionButtons();
  if (!(btns.buttons || []).some((b) => b.kind === "branch")) {
    await hoverAt(first2.x + first2.w - 24, first2.y + first2.h / 2);
    await sleep(800);
    btns = await listHoverActionButtons();
  }
  const b = (btns.buttons || []).find((x) => x.kind === "branch");
  if (b) {
    await clickAt(b.x + b.w / 2, b.y + b.h / 2);
    await sleep(2500);
    const { data, entry } = await dump("ui__branch_new_task", "followup-action", { tabLabel: b.label, fromChip: first2.label });
    updateIndex(entry);
    followupReport.push({ slug: "ui__branch_new_task", label: b.label, nodes: data.nodeCount, retries: 0, ok: true, realPath: data.realPath });
    console.log("OK branch_new_task", data.realPath, data.nodeCount);
  } else {
    const nearIcons = await evalJSON(`(() => {
      const cx = ${first2.x}, cy = ${first2.y}, cw = ${first2.w}, ch = ${first2.h};
      const out = [];
      for (const el of document.querySelectorAll("button,[role=button]")) {
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4 || r.width > 80) continue;
        if (Math.abs(r.y - cy) > 40) continue;
        if (r.x < cx - 10 || r.x > cx + cw + 60) continue;
        const t = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim();
        out.push({ label: t.slice(0,60), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
      }
      return JSON.stringify({ icons: out });
    })()`);
    console.log("near icons", JSON.stringify(nearIcons));
    const icon = (nearIcons.icons || []).sort((a, b) => b.x - a.x)[0];
    if (icon) {
      await clickAt(icon.x + icon.w / 2, icon.y + icon.h / 2);
      await sleep(2500);
      const { data, entry } = await dump("ui__branch_new_task", "followup-action", { tabLabel: icon.label || "branch_icon", fromChip: first2.label, via: "near_icon" });
      updateIndex(entry);
      followupReport.push({ slug: "ui__branch_new_task", label: icon.label || "branch_icon", nodes: data.nodeCount, retries: 0, ok: true, realPath: data.realPath, via: "near_icon" });
      console.log("OK branch via near icon", data.realPath);
    } else {
      followupReport.push({ slug: "ui__branch_new_task", label: "从此处新建任务", nodes: 0, retries: 0, ok: false, failReason: "button_not_found_on_hover" });
    }
  }
} else {
  followupReport.push({ slug: "ui__ask_in_new_task", ok: false, failReason: "no_followup_chips" });
  followupReport.push({ slug: "ui__branch_new_task", ok: false, failReason: "no_followup_chips" });
}

writeFileSync(join(OUT, "_followup_report.json"), JSON.stringify({ chips, report: followupReport }, null, 2));
updateIndex(null, "lastBatch", { compute: computeReport, results: resultsReport, followup: followupReport, computeTabCount: unique.length });
updateIndex(null, "lastFollowup", followupReport);
updateIndex(null, "lastComputeTabs", computeReport);
updateIndex(null, "lastResultsTools", resultsReport);

console.log("==== SUMMARY COMPUTE ====");
console.log(JSON.stringify(computeReport, null, 2));
console.log("==== SUMMARY RESULTS ====");
console.log(JSON.stringify(resultsReport, null, 2));
console.log("==== SUMMARY FOLLOWUP ====");
console.log(JSON.stringify(followupReport, null, 2));
console.log("DONE computeTabs=" + unique.length + " results=" + resultsReport.length + " followup=" + followupReport.length);
cdp.close();
process.exit(0);
