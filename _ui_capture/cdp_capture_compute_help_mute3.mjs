import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const OUT = "D:/Bioserver/_ui_capture/pages";
const ORIGIN = "https://biomni.phylo.bio";
const TASK = "/projects/proj_8c9b116ac5/tasks/sess_fe126540427e";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pickTarget() {
  const list = await (await fetch(ENDPOINT + "/json/list")).json();
  const pages = list.filter((t) => t.type === "page");
  for (const t of pages) {
    if ((t.url || "").includes("sess_fe126540427e") && !(t.url || "").includes("chrome-error")) return t;
  }
  throw new Error("no sess tab");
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
  close() { try { this.ws.close(); } catch {} }
}

const target = await pickTarget();
console.log("target", target.url);
const cdp = new CDP(target.webSocketDebuggerUrl);
await cdp.ready;
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");

async function evalJSON(expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
  const v = res.result?.value;
  if (typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
  return v;
}
async function pressKey(key) {
  const d = { Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 } }[key] || { key, code: key };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...d });
}
async function dismiss() {
  await pressKey("Escape"); await sleep(250);
  await pressKey("Escape"); await sleep(200);
  // move mouse away
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 100, y: 100 });
  await sleep(200);
}
async function clickAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
async function hoverAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
}

async function findIcons() {
  return await evalJSON(`(() => {
    const COMPUTE = "\u8ba1\u7b97";
    let computeEl = null;
    for (const el of document.querySelectorAll("*")) {
      const own = Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join("");
      const t = (own || (el.childElementCount === 0 ? (el.textContent||"").trim() : "")).replace(/\\s+/g, " ");
      if (t !== COMPUTE) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.x < window.innerWidth * 0.4) continue;
      computeEl = el; break;
    }
    if (!computeEl) return JSON.stringify({ ok:false });
    let header = computeEl;
    for (let i = 0; i < 12 && header.parentElement; i++) {
      const p = header.parentElement;
      const pr = p.getBoundingClientRect();
      if (pr.width > 300 && pr.height < 60 && pr.height > 20 && pr.x > window.innerWidth * 0.4) {
        header = p;
        const gp = p.parentElement;
        if (gp) {
          const gr = gp.getBoundingClientRect();
          if (gr.width >= pr.width && gr.height < 70 && gr.height > 20) header = gp;
        }
        break;
      }
      header = p;
    }
    let help=null, mute=null;
    for (const el of header.querySelectorAll("button")) {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      const svg = el.querySelector("svg");
      const cls = svg ? (svg.getAttribute("class") || "") : "";
      const info = {
        cx: Math.round(r.x + r.width/2), cy: Math.round(r.y + r.height/2),
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        dataState: el.getAttribute("data-state"),
        svgClass: cls,
        title: el.getAttribute("title") || "",
        ariaLabel: el.getAttribute("aria-label") || "",
        cls: (typeof el.className === "string" ? el.className : "").slice(0,200),
      };
      if (cls.includes("circle-help")) help = info;
      else if (cls.includes("bell")) mute = info;
    }
    return JSON.stringify({ ok: !!(help&&mute), help, mute });
  })()`);
}

async function nearLayers(anchor) {
  return await evalJSON(`(() => {
    const ax = ${anchor.cx}, ay = ${anchor.cy};
    const out = [];
    const sel = '[role="tooltip"],[data-radix-popper-content-wrapper],[data-state="open"],[data-state="delayed-open"],[role="dialog"]';
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0) continue;
      const t = (el.innerText || "").replace(/\\s+/g, " ").trim();
      // near anchor: within 400px
      const cx = r.x + r.width/2, cy = r.y + r.height/2;
      const dist = Math.hypot(cx - ax, cy - ay);
      if (dist > 450 && r.y > ay + 200) continue;
      out.push({
        role: el.getAttribute("role"),
        dataState: el.getAttribute("data-state"),
        text: t.slice(0, 500),
        dist: Math.round(dist),
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        cls: (typeof el.className === "string" ? el.className : "").slice(0, 120),
      });
    }
    out.sort((a,b) => a.dist - b.dist);
    return JSON.stringify(out.slice(0, 10));
  })()`);
}

async function collectFull() {
  return await evalJSON(`(() => {
    const s = getComputedStyle(document.documentElement);
    const pick = ["background","foreground","primary","sidebar","radius","font-sans","link"];
    const rootVars = {};
    for (const k of pick) rootVars[k] = s.getPropertyValue("--" + k).trim();
    return JSON.stringify({
      title: document.title,
      realPath: location.pathname + location.search + location.hash,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute("href")).filter(Boolean),
      rootVars,
      nodeCount: document.querySelectorAll("*").length,
      classCount: document.querySelectorAll("[class]").length,
      bodyText: (document.body.innerText||"").replace(/\\s+/g," ").trim().slice(0,3000),
    });
  })()`);
}

function updateIndex(entry) {
  const indexPath = join(OUT, "index.json");
  let idx = { pages: [] };
  try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
  const bySlug = new Map((idx.pages || []).map((x) => [x.slug, x]));
  bySlug.set(entry.slug, entry);
  const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\\.html$/, ""));
  writeFileSync(indexPath, JSON.stringify({
    capturedAt: new Date().toISOString(),
    origin: ORIGIN,
    totalOnDisk: disk.length,
    pages: [...bySlug.values()],
    diskSlugs: disk.sort(),
    note: "compute header help+mute (refined)",
  }, null, 2));
}

async function dump(slug, kind, data, meta) {
  writeFileSync(join(OUT, slug + ".html"), data.html, "utf8");
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  updateIndex({
    path: TASK + "#" + slug,
    realPath: data.realPath,
    slug, title: data.title,
    nodeCount: data.nodeCount, classCount: data.classCount,
    stylesheets: data.stylesheets, rootVars: data.rootVars,
    kind, empty: !meta.ok, markerHits: meta.hits || [],
    nearLayers: meta.nearLayers || [],
    iconBefore: meta.iconBefore || null,
    iconAfter: meta.iconAfter || null,
    capturedAt: new Date().toISOString(),
  });
}

const report = [];

// ---- HELP: hover until delayed-open, dump ----
{
  await dismiss();
  let icons = await findIcons();
  console.log("icons", icons);
  const slug = "ui__compute_help";
  let retries = 0;
  let ok = false;
  let near = [];
  let data = null;
  let hits = [];

  for (let attempt = 0; attempt < 2; attempt++) {
    retries = attempt;
    await dismiss();
    icons = await findIcons();
    await hoverAt(icons.help.cx, icons.help.cy);
    // wait for delayed-open
    for (let w = 0; w < 8; w++) {
      await sleep(400);
      icons = await findIcons();
      if (icons.help?.dataState === "delayed-open" || icons.help?.dataState === "open") break;
    }
    // also click once
    await clickAt(icons.help.cx, icons.help.cy);
    await sleep(2000);
    near = await nearLayers(icons.help);
    icons = await findIcons();
    data = await collectFull();
    const texts = near.map(n => n.text || "").join(" | ");
    const markers = ["\u5e2e\u52a9","Help","help","\u8bf4\u660e","Compute","\u8ba1\u7b97","machine","Machine","\u673a\u5668","Jobs","\u4f5c\u4e1a","Background","\u540e\u53f0","panel","Panel","notification","\u901a\u77e5","status","Status"];
    hits = markers.filter(m => texts.includes(m));
    const hasTooltip = near.some(n => n.role === "tooltip" || n.dataState === "delayed-open" || n.dataState === "open");
    const helpOpen = icons.help?.dataState === "delayed-open" || icons.help?.dataState === "open";
    // Prefer short tooltip-like layers near help (not huge chat panels)
    const tipLike = near.filter(n => n.w < 480 && n.h < 300 && (n.text||"").length > 0);
    ok = helpOpen || hasTooltip || tipLike.length > 0 || hits.length > 0;
    console.log("help attempt", attempt, { helpState: icons.help?.dataState, near: near.slice(0,3), tipLike: tipLike.slice(0,2), hits, ok });
    if (ok) break;
  }
  await dump(slug, "compute-header-help", data, { ok, hits, nearLayers: near.slice(0,5), iconAfter: icons.help });
  report.push({ slug, nodes: data.nodeCount, retries, ok, hits, helpState: icons.help?.dataState, nearSnippet: near.slice(0,3).map(n=>({text:n.text?.slice(0,160), role:n.role, state:n.dataState, dist:n.dist, w:n.w,h:n.h})), failReason: ok ? null : "no_help_tooltip" });
}

// ---- MUTE: hover for tooltip + click for toggle ----
{
  await dismiss();
  let icons = await findIcons();
  const slug = "ui__compute_mute";
  let retries = 0;
  let ok = false;
  let near = [];
  let data = null;
  let hits = [];
  let before = icons.mute;
  let after = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    retries = attempt;
    await dismiss();
    icons = await findIcons();
    before = icons.mute;
    // hover first to catch tooltip
    await hoverAt(icons.mute.cx, icons.mute.cy);
    for (let w = 0; w < 8; w++) {
      await sleep(400);
      icons = await findIcons();
      if (icons.mute?.dataState === "delayed-open" || icons.mute?.dataState === "open") break;
    }
    near = await nearLayers(icons.mute);
    // then click to toggle
    await clickAt(icons.mute.cx, icons.mute.cy);
    await sleep(2000);
    icons = await findIcons();
    after = icons.mute;
    const near2 = await nearLayers(icons.mute);
    near = [...near, ...near2];
    data = await collectFull();

    const texts = near.map(n => n.text || "").join(" | ");
    const markers = ["mute","Mute","unmute","Unmute","\u9759\u97f3","\u901a\u77e5","notification","Notification","\u63d0\u9192","Enable","Disable","\u5f00\u542f","\u5173\u95ed","alert","Alert"];
    hits = markers.filter(m => texts.includes(m) || (after && (after.title + after.ariaLabel).includes(m)));
    const iconFlip = before && after && (
      (before.svgClass.includes("bell-off") && !after.svgClass.includes("bell-off") && after.svgClass.includes("bell")) ||
      (!before.svgClass.includes("bell-off") && after.svgClass.includes("bell-off"))
    );
    const stateChanged = before && after && (
      before.svgClass !== after.svgClass || before.dataState !== after.dataState || before.title !== after.title || before.cls !== after.cls
    );
    const tipLike = near.filter(n => (n.role === "tooltip" || n.dataState === "delayed-open" || n.dataState === "open") && (n.text||"").length > 0 && n.w < 420);
    ok = !!(iconFlip || stateChanged || tipLike.length > 0 || hits.length > 0);
    console.log("mute attempt", attempt, { before: before?.svgClass, after: after?.svgClass, afterState: after?.dataState, iconFlip, stateChanged, tipLike: tipLike.slice(0,2), hits, ok });
    if (ok) break;
  }
  await dump(slug, "compute-header-mute", data, { ok, hits, nearLayers: near.slice(0,5), iconBefore: before, iconAfter: after });
  report.push({ slug, nodes: data.nodeCount, retries, ok, hits, iconFlip: before && after && before.svgClass !== after.svgClass, before, after, nearSnippet: near.slice(0,3).map(n=>({text:n.text?.slice(0,160), role:n.role, state:n.dataState, dist:n.dist})), failReason: ok ? null : "no_mute_tooltip_or_toggle" });
}

writeFileSync(join(OUT, "_compute_help_mute_report.json"), JSON.stringify({ task: TASK, report }, null, 2));
console.log("DONE");
console.log(JSON.stringify(report, null, 2));
cdp.close();
process.exit(0);
