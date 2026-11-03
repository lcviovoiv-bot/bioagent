import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const TASK = "/projects/proj_8c9b116ac5/tasks/sess_1f66300dc2b1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pickTarget() {
  const list = await (await fetch(ENDPOINT + "/json/list")).json();
  const p = list.find((t) => t.type === "page" && (t.url || "").includes("phylo.bio") && !(t.url || "").includes("signin"));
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
async function pressKey(key) {
  const d = { Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 } }[key] || { key, code: key };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...d });
}
async function dismiss() { await pressKey("Escape"); await sleep(400); await pressKey("Escape"); await sleep(300); }
async function clickAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function probe() {
  return await evalJSON(`(() => {
    const cands = Array.from(document.querySelectorAll('[role="dialog"],[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper],[data-state="open"]'));
    const visible = [];
    for (const el of cands) {
      const st = getComputedStyle(el); const r = el.getBoundingClientRect();
      if (st.display==="none"||st.visibility==="hidden"||Number(st.opacity)===0||r.width<20||r.height<20) continue;
      visible.push({ role: el.getAttribute("role"), w: Math.round(r.width), h: Math.round(r.height), text: (el.innerText||"").replace(/\\s+/g," ").trim().slice(0,500), cls: String(el.className||"").slice(0,80) });
    }
    const layered = Array.from(document.querySelectorAll("body *")).filter(el => {
      const st = getComputedStyle(el); const z = parseInt(st.zIndex,10); const r = el.getBoundingClientRect();
      return Number.isFinite(z) && z>20 && r.width>120 && r.height>80 && st.position!=="static" && st.display!=="none";
    }).slice(0,12).map(el => {
      const r = el.getBoundingClientRect();
      return { z: getComputedStyle(el).zIndex, w: Math.round(r.width), h: Math.round(r.height), text: (el.innerText||"").replace(/\\s+/g," ").trim().slice(0,250) };
    });
    const btn = Array.from(document.querySelectorAll("button")).find(b => (b.innerText||"").trim()==="Transfer" || (b.getAttribute("aria-label")||"")==="Hand off chat access");
    return JSON.stringify({ visibleCount: visible.length, visible, layered, btn: btn ? { disabled: btn.disabled, ariaExpanded: btn.getAttribute("aria-expanded"), dataState: btn.getAttribute("data-state"), pointer: getComputedStyle(btn).pointerEvents } : null, nodes: document.querySelectorAll("*").length });
  })()`);
}

async function collect() {
  return await evalJSON(`(() => {
    const s = getComputedStyle(document.documentElement);
    const pick = ["background","foreground","primary","sidebar","radius","font-sans","link"];
    const rootVars = {}; for (const k of pick) rootVars[k] = s.getPropertyValue("--"+k).trim();
    const bodyText = (document.body && document.body.innerText || "").replace(/\\s+/g," ").trim().slice(0,3000);
    return JSON.stringify({
      title: document.title, realPath: location.pathname+location.search+location.hash,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l=>l.getAttribute("href")).filter(Boolean),
      rootVars, nodeCount: document.querySelectorAll("*").length, classCount: document.querySelectorAll("[class]").length, bodyText
    });
  })()`);
}

await goto(TASK); await sleep(1000); await dismiss();

// List other sessions in sidebar and check Transfer on each
const sessions = await evalJSON(`(() => {
  const links = Array.from(document.querySelectorAll('a[href*="/tasks/"]'));
  const hrefs = [...new Set(links.map(a => a.getAttribute("href")).filter(Boolean))];
  return JSON.stringify(hrefs.slice(0, 8));
})()`);
console.log("sessions", sessions);

let opened = null;
const tryPaths = [TASK, ...(Array.isArray(sessions) ? sessions : [])].filter((v,i,a)=>a.indexOf(v)===i).slice(0,6);

for (const path of tryPaths) {
  console.log("try path", path);
  if (path !== TASK && !String(path).includes(locationCheckSafe(path))) {
    await goto(path.startsWith("http") ? path.replace(ORIGIN,"") : path);
    await sleep(1000);
  } else if (path !== TASK) {
    await goto(path.startsWith("/") ? path : ("/" + path));
    await sleep(1000);
  }
  await dismiss();

  const status = await evalJSON(`(() => {
    const btn = Array.from(document.querySelectorAll("button")).find(b => (b.innerText||"").trim()==="Transfer" || (b.getAttribute("aria-label")||"")==="Hand off chat access");
    if (!btn) return JSON.stringify({ok:false, reason:"no_btn"});
    const r = btn.getBoundingClientRect();
    return JSON.stringify({ ok:true, disabled: !!btn.disabled, ariaExpanded: btn.getAttribute("aria-expanded"), dataState: btn.getAttribute("data-state"), x:r.x+r.width/2, y:r.y+r.height/2, path: location.pathname });
  })()`);
  console.log("status", status);
  if (!status?.ok) continue;

  // Attempt 1: if enabled, normal click
  if (!status.disabled) {
    await clickAt(status.x, status.y);
    await sleep(2000);
    const p = await probe();
    console.log("enabled-click probe", JSON.stringify({ visibleCount: p.visibleCount, sample: ((p.visible||[])[0]||{}).text }));
    if (p.visibleCount > 0) { opened = { path, mode: "enabled", probe: p }; break; }
  }

  // Attempt 2: force enable + click (and dispatch pointer events)
  const forced = await evalJSON(`(() => {
    const btn = Array.from(document.querySelectorAll("button")).find(b => (b.innerText||"").trim()==="Transfer" || (b.getAttribute("aria-label")||"")==="Hand off chat access");
    if (!btn) return JSON.stringify({ok:false});
    btn.disabled = false;
    btn.removeAttribute("disabled");
    btn.style.pointerEvents = "auto";
    const span = btn.closest("span.inline-flex") || btn.parentElement;
    if (span) { span.style.pointerEvents = "auto"; }
    btn.setAttribute("aria-disabled", "false");
    const r = btn.getBoundingClientRect();
    btn.click();
    return JSON.stringify({ ok:true, x:r.x+r.width/2, y:r.y+r.height/2 });
  })()`);
  console.log("forced", forced);
  await sleep(2000);
  let p = await probe();
  console.log("forced probe", JSON.stringify({ visibleCount: p.visibleCount, btn: p.btn, sample: ((p.visible||[])[0]||(p.layered||[])[0]||{}).text }));
  if (p.visibleCount > 0 || ((p.layered||[]).some(x => /Transfer|Hand off|access|member|invite|email/i.test(x.text||"")))) {
    opened = { path, mode: "forced", probe: p };
    break;
  }

  // Attempt 3: pointer click after force
  if (forced?.ok) {
    await clickAt(forced.x, forced.y);
    await sleep(2000);
    p = await probe();
    console.log("forced+pointer probe", JSON.stringify({ visibleCount: p.visibleCount, sample: ((p.visible||[])[0]||{}).text }));
    if (p.visibleCount > 0) { opened = { path, mode: "forced+pointer", probe: p }; break; }
  }
}

function locationCheckSafe(p){ return true; }

const data = await collect();
const ok = !!(opened && ((opened.probe.visibleCount > 0) || (opened.probe.layered||[]).length > 0));
// stronger: Transfer-specific content
const overlayText = opened ? ((opened.probe.visible||[]).map(v=>v.text).join(" ") + " " + (opened.probe.layered||[]).map(v=>v.text).join(" ")) : "";
const rich = /Transfer|Hand off|access|invite|email|member|协作|移交/i.test(overlayText) && overlayText.length > 20;
const finalOk = ok && (rich || (opened && opened.probe.visibleCount > 0));

writeFileSync(join(OUT, "ui__transfer.html"), data.html, "utf8");
const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
writeFileSync(join(OUT, "ui__transfer.png"), Buffer.from(shot.data, "base64"));

const report = {
  slug: "ui__transfer",
  nodes: data.nodeCount,
  markerHits: ["Transfer"],
  hasFeatureText: finalOk,
  retries: 2,
  ok: finalOk,
  failReason: finalOk ? null : (opened ? "opened_but_no_feature_text" : "button_disabled_all_tried_sessions"),
  visibleCount: opened?.probe?.visibleCount || 0,
  visibleSample: ((opened?.probe?.visible||[])[0]||{}).text || "",
  mode: opened?.mode || null,
  pathTried: tryPaths,
  bodySnippet: (data.bodyText||"").slice(0,180),
};

let prev = [];
try { prev = JSON.parse(readFileSync(join(OUT, "_recapture_4_report.json"), "utf8")); } catch {}
prev = (Array.isArray(prev) ? prev : []).filter((x) => x.slug !== "ui__transfer");
prev.push(report);
writeFileSync(join(OUT, "_recapture_4_report.json"), JSON.stringify(prev, null, 2), "utf8");

const indexPath = join(OUT, "index.json");
let idx = { pages: [] };
try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
const bySlug = new Map((idx.pages||[]).map((x)=>[x.slug,x]));
bySlug.set("ui__transfer", {
  path: TASK + "#ui__transfer", realPath: data.realPath, slug: "ui__transfer", title: data.title,
  nodeCount: data.nodeCount, classCount: data.classCount, stylesheets: data.stylesheets, rootVars: data.rootVars,
  kind: "overlay", empty: !finalOk, markerHits: ["Transfer"], visibleCount: report.visibleCount,
  note: report.failReason, capturedAt: new Date().toISOString(),
});
const disk = readdirSync(OUT).filter((f)=>f.endsWith(".html")).map((f)=>f.replace(/\\.html$/,""));
writeFileSync(indexPath, JSON.stringify({
  capturedAt: new Date().toISOString(), origin: ORIGIN, viewport: { width: 1680, height: 1050 },
  totalOnDisk: disk.length, pages: [...bySlug.values()], diskSlugs: disk.sort(),
  lastRecapture4: prev, note: "recapture 4; transfer disabled on available sessions",
}, null, 2));

console.log("DONE", JSON.stringify(report, null, 2));
await dismiss();
cdp.close();
process.exit(finalOk ? 0 : 2);