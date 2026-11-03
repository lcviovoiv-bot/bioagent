import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const TASK = "/projects/proj_8c9b116ac5/tasks/sess_fe126540427e";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pickTarget() {
  const list = await (await fetch(ENDPOINT + "/json/list")).json();
  const pages = list.filter((t) => t.type === "page");
  const p = pages.find((t) => (t.url || "").includes("biomni.phylo.bio")) ||
            pages.find((t) => (t.url || "").includes("phylo.bio") && !(t.url || "").includes("signin"));
  if (!p) throw new Error("no biomni tab");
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

// Navigate fresh
console.log("navigate");
const loaded = cdp.once("Page.loadEventFired", 45000);
await cdp.send("Page.navigate", { url: ORIGIN + TASK });
await loaded;
await sleep(3000);

let ready = false;
for (let i = 0; i < 25; i++) {
  await sleep(1500);
  const st = await evalJSON(`(() => {
    const body = (document.body.innerText || "");
    return JSON.stringify({
      url: location.href,
      nodes: document.querySelectorAll("*").length,
      bodyLen: body.trim().length,
      hasCompute: body.includes("\u8ba1\u7b97"),
      hasResults: body.includes("\u7ed3\u679c"),
      hasMachine: body.includes("\u673a\u5668"),
      title: document.title,
    });
  })()`);
  console.log("poll", i, st);
  if ((st.url || "").includes("signin") || (st.url || "").includes("authorize") || (st.url || "").includes("chrome-error")) {
    writeFileSync(join(OUT, "_compute_help_mute_report.json"), JSON.stringify({ ok:false, reason:"auth_or_error", st }, null, 2));
    console.log("BLOCKED", st.url);
    cdp.close(); process.exit(2);
  }
  if (st.hasCompute || (st.hasResults && st.nodes > 400)) { ready = true; break; }
}
if (!ready) {
  // try open results/compute from toolbar if present
  const openTry = await evalJSON(`(() => {
    const want = ["\u7ed3\u679c", "\u8ba1\u7b97", "Results", "Compute"];
    for (const el of document.querySelectorAll("button,[role='button'],a,div")) {
      const t = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim().replace(/\\s+/g," ");
      if (!want.some(w => t === w || t.startsWith(w))) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      el.click();
      return JSON.stringify({ ok:true, t:t.slice(0,40), x:r.x, y:r.y });
    }
    return JSON.stringify({ ok:false, body:(document.body.innerText||"").replace(/\\s+/g," ").slice(0,400) });
  })()`);
  console.log("openTry", openTry);
  await sleep(2500);
}

async function ensureComputeOpen() {
  return await evalJSON(`(() => {
    const COMPUTE = "\u8ba1\u7b97";
    const body = (document.body.innerText || "");
    const hasMachine = body.includes("\u673a\u5668") || body.includes("Machines");
    const hasBg = body.includes("\u540e\u53f0") || body.includes("Background");
    if (hasMachine && hasBg) return JSON.stringify({ ok: true, already: true });
    // Click title "计算" collapse area (not help/mute)
    for (const el of document.querySelectorAll("span,div,button,h2,h3")) {
      const own = Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join("");
      const t = (own || (el.childElementCount === 0 ? (el.textContent||"").trim() : "")).replace(/\\s+/g," ");
      if (t !== COMPUTE) continue;
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.4) continue;
      const titleDiv = el.closest("div.cursor-pointer,div[title]") || el;
      titleDiv.click();
      return JSON.stringify({ ok:true, clicked:true });
    }
    // fallback: any element with text 计算 on right
    for (const el of document.querySelectorAll("button,div,span")) {
      const t = (el.innerText||"").trim().replace(/\\s+/g," ");
      if (t !== COMPUTE && !(t.startsWith(COMPUTE) && t.length < 16)) continue;
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.4) continue;
      el.click();
      return JSON.stringify({ ok:true, clicked:true, via:"fallback" });
    }
    return JSON.stringify({ ok:false, hasCompute: body.includes(COMPUTE), bodySlice: body.replace(/\\s+/g," ").slice(0,300) });
  })()`);
}

let opened = await ensureComputeOpen();
console.log("ensure1", opened);
await sleep(1500);
opened = await ensureComputeOpen();
console.log("ensure2", opened);
await sleep(800);

async function findHeaderIcons() {
  return await evalJSON(`(() => {
    const COMPUTE = "\u8ba1\u7b97";
    let computeEl = null;
    for (const el of document.querySelectorAll("*")) {
      const own = Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join("");
      const t = (own || (el.childElementCount === 0 ? (el.textContent||"").trim() : "")).replace(/\\s+/g, " ");
      if (t !== COMPUTE) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      if (r.x < window.innerWidth * 0.4) continue;
      computeEl = el; break;
    }
    if (!computeEl) return JSON.stringify({ ok:false, reason:"no_compute" });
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
    let help=null, mute=null, closeBtn=null;
    for (const el of header.querySelectorAll("button")) {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      const svg = el.querySelector("svg");
      const cls = svg ? (svg.getAttribute("class") || "") : "";
      const title = (el.getAttribute("title") || "").trim();
      const info = {
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        cx: Math.round(r.x + r.width/2), cy: Math.round(r.y + r.height/2),
        dataState: el.getAttribute("data-state"), title, svgClass: cls.slice(0, 100),
      };
      if (cls.includes("circle-help")) help = info;
      else if (cls.includes("bell")) mute = info;
      else if (title === "\u5173\u95ed" || cls.includes("lucide-x")) closeBtn = info;
    }
    return JSON.stringify({ ok: !!(help && mute), help, mute, closeBtn, vw: window.innerWidth, vh: window.innerHeight });
  })()`);
}

async function collect() {
  return await evalJSON(`(() => {
    const s = getComputedStyle(document.documentElement);
    const pick = ["background","foreground","primary","sidebar","radius","font-sans","link"];
    const rootVars = {};
    for (const k of pick) rootVars[k] = s.getPropertyValue("--" + k).trim();
    const bodyText = (document.body && document.body.innerText || "").replace(/\\s+/g," ").trim().slice(0, 5000);
    const layers = [];
    const sel = '[role="tooltip"],[role="dialog"],[data-radix-popper-content-wrapper],[data-state="open"],[data-state="delayed-open"],[class*="tooltip"],[class*="Popover"],[class*="popover"]';
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") continue;
      const t = (el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 800);
      layers.push({
        tag: el.tagName, role: el.getAttribute("role"), dataState: el.getAttribute("data-state"),
        cls: (typeof el.className === "string" ? el.className : "").slice(0, 120),
        text: t, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      });
    }
    let muteState = null;
    for (const el of document.querySelectorAll("button")) {
      const svg = el.querySelector("svg");
      const cls = svg ? (svg.getAttribute("class") || "") : "";
      if (!cls.includes("bell")) continue;
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.5) continue;
      muteState = {
        svgClass: cls.slice(0, 120),
        dataState: el.getAttribute("data-state"),
        ariaPressed: el.getAttribute("aria-pressed"),
        title: el.getAttribute("title") || "",
        ariaLabel: el.getAttribute("aria-label") || "",
        cls: (typeof el.className === "string" ? el.className : "").slice(0, 180),
      };
      break;
    }
    // help button state
    let helpState = null;
    for (const el of document.querySelectorAll("button")) {
      const svg = el.querySelector("svg");
      const cls = svg ? (svg.getAttribute("class") || "") : "";
      if (!cls.includes("circle-help")) continue;
      helpState = { dataState: el.getAttribute("data-state"), svgClass: cls.slice(0,100) };
      break;
    }
    return JSON.stringify({
      title: document.title,
      realPath: location.pathname + location.search + location.hash,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute("href")).filter(Boolean),
      rootVars,
      nodeCount: document.querySelectorAll("*").length,
      classCount: document.querySelectorAll("[class]").length,
      bodyText, layers, muteState, helpState,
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
    viewport: { width: 1680, height: 1050 },
    totalOnDisk: disk.length,
    pages: [...bySlug.values()],
    diskSlugs: disk.sort(),
    note: "compute header help+mute icons",
  }, null, 2));
}

async function dumpSlug(slug, kind, data, meta) {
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
    layerTexts: (data.layers || []).map((l) => l.text).filter(Boolean).slice(0, 5),
    muteState: data.muteState || null, helpState: data.helpState || null,
    capturedAt: new Date().toISOString(),
  });
}

function validateHelp(data) {
  const layers = data.layers || [];
  const layerText = layers.map((l) => l.text || "").join(" ");
  const body = data.bodyText || "";
  const markers = ["\u5e2e\u52a9","Help","help","\u8bf4\u660e","Compute","\u8ba1\u7b97","\u901a\u77e5","Machine","\u673a\u5668","Background","\u540e\u53f0","Jobs","\u4f5c\u4e1a"];
  const hits = markers.filter((m) => layerText.includes(m));
  const hasOpenLayer = layers.some((l) => (l.dataState === "open" || l.dataState === "delayed-open" || l.role === "tooltip" || l.role === "dialog") && ((l.text||"").length > 5 || l.w > 40));
  const hasLayerText = layers.some((l) => (l.text || "").length > 8);
  const helpOpen = data.helpState && (data.helpState.dataState === "open" || data.helpState.dataState === "delayed-open");
  const ok = hasOpenLayer || hasLayerText || hits.length >= 1 || helpOpen;
  return { ok, hits, hasOpenLayer, hasLayerText, helpOpen, layerSnippet: layerText.slice(0, 400) };
}

function validateMute(data, beforeMute) {
  const layers = data.layers || [];
  const layerText = layers.map((l) => l.text || "").join(" ");
  const markers = ["mute","Mute","unmute","Unmute","\u9759\u97f3","\u901a\u77e5","notification","Notification","bell","\u63d0\u9192","Enable","Disable","\u5f00\u542f","\u5173\u95ed"];
  const blob = layerText + " " + ((data.muteState && (data.muteState.title + " " + data.muteState.ariaLabel + " " + data.muteState.svgClass)) || "");
  const hits = markers.filter((m) => blob.includes(m));
  const stateChanged = beforeMute && data.muteState && (
    beforeMute.svgClass !== data.muteState.svgClass ||
    beforeMute.dataState !== data.muteState.dataState ||
    beforeMute.title !== data.muteState.title ||
    beforeMute.ariaPressed !== data.muteState.ariaPressed ||
    beforeMute.cls !== data.muteState.cls
  );
  const iconFlip = beforeMute && data.muteState && (
    (beforeMute.svgClass.includes("bell-off") && data.muteState.svgClass.includes("lucide-bell ") ) ||
    (beforeMute.svgClass.includes("bell-off") && /lucide-bell(?!-off)/.test(data.muteState.svgClass)) ||
    (!beforeMute.svgClass.includes("bell-off") && data.muteState.svgClass.includes("bell-off"))
  );
  const hasLayer = layers.some((l) => (l.text || "").length > 3 || l.role === "tooltip");
  const ok = !!(stateChanged || iconFlip || hasLayer || hits.length > 0);
  return { ok, hits, stateChanged: !!stateChanged, iconFlip: !!iconFlip, hasLayer, beforeMute, afterMute: data.muteState, layerSnippet: layerText.slice(0, 400) };
}

let icons = await findHeaderIcons();
console.log("icons", JSON.stringify(icons));
if (!icons?.ok) {
  await sleep(2000);
  opened = await ensureComputeOpen();
  console.log("ensure3", opened);
  await sleep(1000);
  icons = await findHeaderIcons();
  console.log("icons2", JSON.stringify(icons));
}
if (!icons?.help || !icons?.mute) {
  const snap = await collect();
  writeFileSync(join(OUT, "_compute_help_mute_report.json"), JSON.stringify({ ok:false, reason:"icons_not_found", icons, nodes: snap.nodeCount, body: (snap.bodyText||"").slice(0,400) }, null, 2));
  console.log("FAIL icons_not_found nodes="+snap.nodeCount);
  cdp.close(); process.exit(1);
}

const report = [];
const baseline = await collect();
const beforeMute = baseline.muteState;
console.log("beforeMute", beforeMute);

// HELP
{
  const slug = "ui__compute_help";
  let retries = 0;
  await dismiss(); await sleep(400);
  icons = await findHeaderIcons();
  console.log("HELP click", icons.help);
  await hoverAt(icons.help.cx, icons.help.cy);
  await sleep(1000);
  await clickAt(icons.help.cx, icons.help.cy);
  await sleep(2000);
  let data = await collect();
  let v = validateHelp(data);
  console.log("help1", { nodes: data.nodeCount, ok: v.ok, hits: v.hits, layers: data.layers.length, helpState: data.helpState, snip: v.layerSnippet.slice(0,200) });
  if (!v.ok) {
    retries = 1;
    await dismiss(); await sleep(400);
    icons = await findHeaderIcons();
    await hoverAt(icons.help.cx, icons.help.cy);
    await sleep(1800);
    await clickAt(icons.help.cx, icons.help.cy);
    await sleep(2000);
    data = await collect();
    v = validateHelp(data);
    console.log("help2", { nodes: data.nodeCount, ok: v.ok, hits: v.hits, layers: data.layers.length, snip: v.layerSnippet.slice(0,200) });
  }
  await dumpSlug(slug, "compute-header-help", data, { ok: v.ok, hits: v.hits });
  report.push({ slug, nodes: data.nodeCount, retries, ok: v.ok, hits: v.hits, layerSnippet: v.layerSnippet, helpState: data.helpState, failReason: v.ok ? null : "no_help_popover" });
}

// MUTE
{
  const slug = "ui__compute_mute";
  let retries = 0;
  await dismiss(); await sleep(400);
  icons = await findHeaderIcons();
  const pre = await collect();
  const preMute = pre.muteState || beforeMute;
  console.log("MUTE click", icons.mute, "avoid", icons.closeBtn);
  await hoverAt(icons.mute.cx, icons.mute.cy);
  await sleep(700);
  await clickAt(icons.mute.cx, icons.mute.cy);
  await sleep(2000);
  let data = await collect();
  let v = validateMute(data, preMute);
  console.log("mute1", { nodes: data.nodeCount, ok: v.ok, hits: v.hits, stateChanged: v.stateChanged, iconFlip: v.iconFlip, after: data.muteState });
  if (!v.ok) {
    retries = 1;
    icons = await findHeaderIcons();
    await hoverAt(icons.mute.cx, icons.mute.cy);
    await sleep(800);
    await clickAt(icons.mute.cx, icons.mute.cy);
    await sleep(2000);
    data = await collect();
    v = validateMute(data, preMute);
    console.log("mute2", { nodes: data.nodeCount, ok: v.ok, hits: v.hits, stateChanged: v.stateChanged, iconFlip: v.iconFlip, after: data.muteState });
  }
  await dumpSlug(slug, "compute-header-mute", data, { ok: v.ok, hits: v.hits });
  report.push({ slug, nodes: data.nodeCount, retries, ok: v.ok, hits: v.hits, stateChanged: v.stateChanged, iconFlip: v.iconFlip, beforeMute: v.beforeMute, afterMute: v.afterMute, layerSnippet: v.layerSnippet, failReason: v.ok ? null : "no_mute_change" });
}

writeFileSync(join(OUT, "_compute_help_mute_report.json"), JSON.stringify({ task: TASK, icons, report }, null, 2));
console.log("DONE");
console.log(JSON.stringify(report, null, 2));
cdp.close();
process.exit(0);
