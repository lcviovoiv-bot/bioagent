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
    note: "sess_fe126 compute+results+followup",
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
    rootVars: data.rootVars, kind, empty: false, session: TASK, ...meta, capturedAt: new Date().toISOString(),
  };
  updateIndex(entry);
  return { data, entry };
}

if (!(target.url||"").includes("sess_fe126540427e")) await goto(TASK);
else await sleep(1000);

const probe = await evalJSON(`(() => {
  const body = document.body.innerText || "";
  // scroll chat
  for (const el of document.querySelectorAll("main,[data-radix-scroll-area-viewport],div")) {
    const r = el.getBoundingClientRect();
    if (r.x < 200 || r.x > window.innerWidth * 0.55) continue;
    if (el.scrollHeight > el.clientHeight + 40) el.scrollTop = el.scrollHeight;
  }
  return JSON.stringify({
    path: location.pathname,
    hasFollow: body.includes("后续问题"),
    hasAskText: body.includes("在新任务中提问"),
    hasBranchText: body.includes("从此处新建任务"),
    hasResults: body.includes("结果"),
    hasCsv: /\\.csv/.test(body),
    bodyTail: body.replace(/\\s+/g," ").slice(-800),
  });
})()`);
console.log("probe1", probe);
await sleep(500);

// scroll follow into view and re-probe
await evalJSON(`(() => {
  for (const el of document.querySelectorAll("*")) {
    const t=(el.innerText||"").trim();
    if (t==="后续问题" || t.startsWith("后续问题")) { el.scrollIntoView({block:"center"}); return t.slice(0,40); }
  }
  return null;
})()`);
await sleep(800);

const inventory = await evalJSON(`(() => {
  const interesting = [];
  for (const el of document.querySelectorAll("button,[role=button],a,[title],input")) {
    const al = el.getAttribute("aria-label")||"";
    const title = el.getAttribute("title")||"";
    const tx = (el.innerText||"").trim().replace(/\\s+/g," ").slice(0,60);
    const label = al || title || tx;
    if (!label) continue;
    if (!/(提问|新建任务|Ask|branch|Download|Refresh|List view|Filter|\\\\.csv|\\\\.md|后续)/i.test(label) && !label.includes("在新任务") && !label.includes("从此处")) continue;
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    interesting.push({
      label: label.slice(0,80), tag: el.tagName,
      x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      vis: st.display!=="none" && st.visibility!=="hidden" && r.width>2,
      yIn: r.y >= -40 && r.y <= window.innerHeight + 40,
    });
  }
  // file rows right
  const files = [];
  for (const el of document.querySelectorAll("button,a,div,span,li")) {
    const t=(el.innerText||"").trim().replace(/\\s+/g," ");
    const r=el.getBoundingClientRect();
    if (r.x < window.innerWidth*0.45) continue;
    if (/\\.(csv|md|txt|json)$/i.test(t) && r.height>=18 && r.height<=48 && r.width>80) {
      files.push({ label:t.slice(0,60), x:Math.round(r.x), y:Math.round(r.y), w:Math.round(r.width), h:Math.round(r.height) });
    }
  }
  return JSON.stringify({ interesting: interesting.slice(0,40), files: files.slice(0,15), hasFollow: (document.body.innerText||"").includes("后续问题") });
})()`);
console.log("inventory", JSON.stringify(inventory, null, 2));
writeFileSync(join(OUT, "_fe126_inventory.json"), JSON.stringify(inventory, null, 2));

const report = { ask: null, file: null };

// File preview
if ((inventory.files||[]).length) {
  const f = inventory.files[0];
  await clickAt(f.x + Math.min(50, f.w/2), f.y + f.h/2);
  await sleep(2000);
  const { data } = await dump("ui__results_file_preview", "results-file", { tabLabel: f.label });
  report.file = { slug: "ui__results_file_preview", label: f.label, nodes: data.nodeCount, ok: true };
  console.log("OK file", f.label, data.nodeCount);
}

// Ask: find button, or hover chip then find
let ask = (inventory.interesting||[]).find(i => i.label.includes("在新任务中提问") && i.vis);
if (!ask) {
  // find a follow-up question chip-like element
  const chip = await evalJSON(`(() => {
    const body = document.body.innerText||"";
    if (!body.includes("后续问题")) return JSON.stringify({ ok:false, reason:"no_follow_text" });
    // get all text nodes areas under 后续问题
    let header=null;
    for (const el of document.querySelectorAll("h1,h2,h3,div,span,p")) {
      const t=(el.innerText||"").trim();
      if (t==="后续问题") { header=el; break; }
    }
    if (!header) return JSON.stringify({ ok:false, reason:"no_header_el" });
    const hr=header.getBoundingClientRect();
    const candidates=[];
    for (const el of document.querySelectorAll("div,button,li,span,a")) {
      const r=el.getBoundingClientRect();
      if (r.y < hr.bottom || r.y > hr.bottom + 280) continue;
      if (r.x < 300 || r.x > 1100) continue;
      if (r.width < 100 || r.height < 16 || r.height > 90) continue;
      const t=(el.innerText||"").trim().replace(/\\s+/g," ");
      if (t.length < 15 || t.length > 140) continue;
      if (t==="后续问题") continue;
      candidates.push({ t:t.slice(0,100), x:r.x, y:r.y, w:r.width, h:r.height, tag:el.tagName });
    }
    candidates.sort((a,b)=> (a.w*a.h)-(b.w*b.h));
    return JSON.stringify({ ok: candidates.length>0, headerY: hr.y, candidates: candidates.slice(0,6) });
  })()`);
  console.log("chip search", chip);
  if (chip.ok && chip.candidates?.length) {
    const c = chip.candidates[0];
    await hoverAt(c.x + Math.min(30, c.w/3), c.y + c.h/2);
    await sleep(1200);
    // also hover right edge
    await hoverAt(c.x + c.w - 20, c.y + c.h/2);
    await sleep(800);
  }
  ask = await evalJSON(`(() => {
    const ASK="在新任务中提问";
    for (const el of document.querySelectorAll("button,[role=button],a,[title]")) {
      const label=((el.innerText||"")+" "+(el.getAttribute("aria-label")||"")+" "+(el.getAttribute("title")||"")).trim();
      if (!label.includes(ASK)) continue;
      const r=el.getBoundingClientRect();
      const st=getComputedStyle(el);
      if (st.display==="none"||st.visibility==="hidden"||r.width<4) continue;
      return JSON.stringify({ ok:true, label:ASK, x:r.x, y:r.y, w:r.width, h:r.height });
    }
    // any title containing 提问
    for (const el of document.querySelectorAll("button,[title]")) {
      const title=el.getAttribute("title")||"";
      const al=el.getAttribute("aria-label")||"";
      if (!/提问|Ask in new/i.test(title+al)) continue;
      const r=el.getBoundingClientRect();
      if (r.width<4) continue;
      return JSON.stringify({ ok:true, label:title||al, x:r.x, y:r.y, w:r.width, h:r.height });
    }
    return JSON.stringify({ ok:false });
  })()`);
  console.log("ask after hover", ask);
} else {
  ask = { ok: true, ...ask };
}

if (ask?.ok) {
  await clickAt(ask.x + ask.w/2, ask.y + ask.h/2);
  await sleep(2500);
  const { data } = await dump("ui__ask_in_new_task", "followup-action", { tabLabel: ask.label || "在新任务中提问" });
  report.ask = { slug: "ui__ask_in_new_task", label: ask.label, nodes: data.nodeCount, ok: true, realPath: data.realPath };
  console.log("OK ask", data.realPath, data.nodeCount);
} else {
  report.ask = { slug: "ui__ask_in_new_task", ok: false, failReason: "not_found" };
}

// merge
let prevF = [];
try { prevF = JSON.parse(readFileSync(join(OUT, "_followup_report.json"), "utf8")).report || []; } catch {}
const byF = new Map(prevF.map(r => [r.slug, r]));
if (report.ask) byF.set(report.ask.slug, report.ask);
writeFileSync(join(OUT, "_followup_report.json"), JSON.stringify({ session: TASK, report: [...byF.values()] }, null, 2));
updateIndex(null, "lastFollowup", [...byF.values()]);

let prevR = [];
try { prevR = JSON.parse(readFileSync(join(OUT, "_results_toolbar_report.json"), "utf8")).report || []; } catch {}
const byR = new Map(prevR.map(r => [r.slug, r]));
if (report.file) byR.set(report.file.slug, report.file);
writeFileSync(join(OUT, "_results_toolbar_report.json"), JSON.stringify({ session: TASK, report: [...byR.values()] }, null, 2));
updateIndex(null, "lastResultsTools", [...byR.values()]);

console.log("REPORT", JSON.stringify(report, null, 2));
cdp.close();
process.exit(0);
