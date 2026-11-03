import { writeFileSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const TASK = "/projects/proj_8c9b116ac5/tasks/sess_fe126540427e";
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
// Don't force viewport smaller - previous successful probe was at 1920
// await cdp.send("Emulation.setDeviceMetricsOverride", ...);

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
  await sleep(4000);
}

await goto(TASK);
await sleep(3000);

const info = await evalJSON(`(() => {
  const body = (document.body.innerText || "").replace(/\\s+/g, " ").trim();
  const buttons = Array.from(document.querySelectorAll("button")).map(b => {
    const t = (b.innerText || b.getAttribute("aria-label") || b.getAttribute("title") || "").trim().replace(/\\s+/g," ").slice(0,40);
    const r = b.getBoundingClientRect();
    return { t, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w||r.width), h: Math.round(r.h||r.height) };
  }).filter(b => b.w > 4 && b.h > 4 && b.t).slice(0, 80);
  return JSON.stringify({
    url: location.href,
    title: document.title,
    nodes: document.querySelectorAll("*").length,
    hasCompute: body.includes("\u8ba1\u7b97"),
    hasResults: body.includes("\u7ed3\u679c"),
    hasMachine: body.includes("\u673a\u5668"),
    bodySlice: body.slice(0, 800),
    rightButtons: buttons.filter(b => b.x > window.innerWidth * 0.5).slice(0, 40),
    topButtons: buttons.filter(b => b.y < 80).slice(0, 30),
    vw: window.innerWidth, vh: window.innerHeight,
  });
})()`);

console.log(JSON.stringify(info, null, 2));
writeFileSync(join(OUT, "_sess_fe126_page_probe.json"), JSON.stringify(info, null, 2), "utf8");

// Try clicking anything that opens results/compute
const clickTry = await evalJSON(`(() => {
  const labels = ["\u7ed3\u679c", "\u8ba1\u7b97", "Results", "Compute", "Files", "\u6587\u4ef6"];
  const hits = [];
  for (const el of document.querySelectorAll("button, [role='button'], a, div[title]")) {
    const t = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim().replace(/\\s+/g," ");
    if (!t || t.length > 30) continue;
    if (!labels.some(l => t === l || t.startsWith(l))) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    hits.push({ t: t.slice(0,40), tag: el.tagName, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
  }
  return JSON.stringify({ hits });
})()`);
console.log("click candidates", JSON.stringify(clickTry, null, 2));

cdp.close();
process.exit(0);
