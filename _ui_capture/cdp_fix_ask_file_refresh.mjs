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
  await loaded; await sleep(2500);
}
async function clickAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
async function hoverAt(x, y) { await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); }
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

const followupReport = [];
const resultsExtra = [];

console.log("goto", TASK);
await goto(TASK);

// --- file preview ---
const fileHit = await evalJSON(`(() => {
  for (const el of document.querySelectorAll("button,a,[role=button],div,span,li")) {
    const t = (el.innerText||"").trim().replace(/\\s+/g," ");
    const r = el.getBoundingClientRect();
    if (r.x < window.innerWidth*0.45) continue;
    if (/\\.(csv|md|txt|json)$/i.test(t) && r.width > 100 && r.height >= 20 && r.height <= 40) {
      return JSON.stringify({ ok:true, label:t.slice(0,60), x:r.x, y:r.y, w:r.width, h:r.height });
    }
  }
  return JSON.stringify({ ok:false });
})()`);
console.log("file", fileHit);
if (fileHit.ok) {
  await clickAt(fileHit.x + Math.min(40, fileHit.w/2), fileHit.y + fileHit.h/2);
  await sleep(2000);
  const { data } = await dump("ui__results_file_preview", "results-file", { tabLabel: fileHit.label });
  resultsExtra.push({ slug: "ui__results_file_preview", label: fileHit.label, nodes: data.nodeCount, ok: true });
  console.log("OK file_preview", data.nodeCount);
  await pressKey("Escape"); await sleep(300);
}

// --- refresh ---
const refresh = await evalJSON(`(() => {
  for (const el of document.querySelectorAll("button,[role=button],[title]")) {
    const al = el.getAttribute("aria-label")||"";
    const title = el.getAttribute("title")||"";
    const r = el.getBoundingClientRect();
    if (r.x < window.innerWidth*0.4 || r.width<4) continue;
    if (/Refresh/i.test(al) || /Refresh/i.test(title)) {
      return JSON.stringify({ ok:true, label: al||title, x:r.x, y:r.y, w:r.width, h:r.height });
    }
  }
  return JSON.stringify({ ok:false });
})()`);
console.log("refresh", refresh);
if (refresh.ok) {
  await clickAt(refresh.x + refresh.w/2, refresh.y + refresh.h/2);
  await sleep(2000);
  const { data } = await dump("ui__results_refresh", "results-tool", { tabLabel: refresh.label });
  resultsExtra.push({ slug: "ui__results_refresh", label: refresh.label, nodes: data.nodeCount, ok: true });
  console.log("OK refresh", data.nodeCount);
} else {
  resultsExtra.push({ slug: "ui__results_refresh", ok: false, failReason: "not_found_on_sess_fe126" });
}

// --- ask in new task ---
await evalJSON(`(() => {
  for (const el of document.querySelectorAll("*")) {
    const t=(el.innerText||"").trim();
    if (t==="后续问题"||t.startsWith("后续问题")) { el.scrollIntoView({block:"center"}); break; }
  }
  return 1;
})()`);
await sleep(600);

// Prefer explicit button by aria/title/text, may be visible without hover on this session
let askBtn = await evalJSON(`(() => {
  const ASK = "在新任务中提问";
  const out = [];
  for (const el of document.querySelectorAll("button,[role=button],a,[title]")) {
    const t=(el.innerText||"").trim();
    const al=el.getAttribute("aria-label")||"";
    const title=el.getAttribute("title")||"";
    const label=t||al||title;
    if (!label.includes(ASK) && !/Ask in new/i.test(label)) continue;
    const r=el.getBoundingClientRect();
    const st=getComputedStyle(el);
    if (st.display==="none"||st.visibility==="hidden") continue;
    out.push({ label: label.slice(0,80), x:Math.round(r.x), y:Math.round(r.y), w:Math.round(r.width), h:Math.round(r.height), visible: r.y>=0 && r.y<window.innerHeight });
  }
  return JSON.stringify({ buttons: out });
})()`);
console.log("ask visible", askBtn);

if (!(askBtn.buttons||[]).some(b => b.visible)) {
  // hover first follow-up chip
  const chip = await evalJSON(`(() => {
    let header=null;
    for (const el of document.querySelectorAll("*")) {
      const t=(el.innerText||"").trim();
      if (t==="后续问题"||(t.startsWith("后续问题")&&t.length<20)) { header=el; break; }
    }
    if (!header) return JSON.stringify({ ok:false });
    const hr=header.getBoundingClientRect();
    for (const el of document.querySelectorAll("button,div,li,a,span")) {
      const r=el.getBoundingClientRect();
      if (r.y<hr.bottom-5||r.y>hr.bottom+200) continue;
      if (r.x<280||r.x>window.innerWidth*0.65) continue;
      if (r.width<80||r.height<18||r.height>80) continue;
      const t=(el.innerText||"").trim().replace(/\\s+/g," ");
      if (!t||t==="后续问题"||t.length<12) continue;
      return JSON.stringify({ ok:true, label:t.slice(0,100), x:r.x, y:r.y, w:r.width, h:r.height });
    }
    return JSON.stringify({ ok:false });
  })()`);
  console.log("chip", chip);
  if (chip.ok) {
    await hoverAt(chip.x + Math.min(40, chip.w/3), chip.y + chip.h/2);
    await sleep(1000);
    askBtn = await evalJSON(`(() => {
      const ASK = "在新任务中提问";
      const out = [];
      for (const el of document.querySelectorAll("button,[role=button],a,[title]")) {
        const t=(el.innerText||"").trim();
        const al=el.getAttribute("aria-label")||"";
        const title=el.getAttribute("title")||"";
        const label=t||al||title;
        if (!label.includes(ASK) && !/Ask in new/i.test(label)) continue;
        const r=el.getBoundingClientRect();
        const st=getComputedStyle(el);
        if (st.display==="none"||st.visibility==="hidden"||Number(st.opacity)===0) continue;
        if (r.width<4||r.height<4) continue;
        out.push({ label: label.slice(0,80), x:Math.round(r.x), y:Math.round(r.y), w:Math.round(r.width), h:Math.round(r.height), visible: r.y>=-20 && r.y<window.innerHeight+20 });
      }
      return JSON.stringify({ buttons: out });
    })()`);
    console.log("ask after hover", askBtn);
  }
}

const ask = (askBtn.buttons || []).find(b => b.visible) || (askBtn.buttons || [])[0];
if (ask) {
  await clickAt(ask.x + ask.w/2, ask.y + ask.h/2);
  await sleep(2500);
  const { data } = await dump("ui__ask_in_new_task", "followup-action", { tabLabel: ask.label });
  followupReport.push({ slug: "ui__ask_in_new_task", label: ask.label, nodes: data.nodeCount, ok: true, realPath: data.realPath });
  console.log("OK ask", data.realPath, data.nodeCount);
} else {
  followupReport.push({ slug: "ui__ask_in_new_task", ok: false, failReason: "button_not_found_on_hover" });
  console.log("FAIL ask");
}

// merge reports
let prevF = [];
try { prevF = JSON.parse(readFileSync(join(OUT, "_followup_report.json"), "utf8")).report || []; } catch {}
const byF = new Map(prevF.map(r => [r.slug, r]));
for (const r of followupReport) byF.set(r.slug, r);
const mergedF = [...byF.values()];
writeFileSync(join(OUT, "_followup_report.json"), JSON.stringify({ session: TASK, report: mergedF }, null, 2));
updateIndex(null, "lastFollowup", mergedF);

let prevR = [];
try { prevR = JSON.parse(readFileSync(join(OUT, "_results_toolbar_report.json"), "utf8")).report || []; } catch {}
const byR = new Map(prevR.map(r => [r.slug, r]));
for (const r of resultsExtra) byR.set(r.slug, r);
// remove bogus folder_open csv
byR.delete("ui__results_folder_open_rnaseq_samplesheet_csv");
const mergedR = [...byR.values()];
writeFileSync(join(OUT, "_results_toolbar_report.json"), JSON.stringify({ session: TASK, report: mergedR }, null, 2));
updateIndex(null, "lastResultsTools", mergedR);

console.log("==== FOLLOWUP ====");
console.log(JSON.stringify(mergedF, null, 2));
console.log("==== RESULTS EXTRA ====");
console.log(JSON.stringify(resultsExtra, null, 2));
cdp.close();
process.exit(0);
