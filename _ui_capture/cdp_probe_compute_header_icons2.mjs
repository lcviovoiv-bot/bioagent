import { writeFileSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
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

const probe = await evalJSON(`(() => {
  const COMPUTE = "\u8ba1\u7b97";
  let computeEl = null;
  for (const el of document.querySelectorAll("*")) {
    const own = Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join("");
    const t = (own || (el.childElementCount === 0 ? (el.textContent||"").trim() : "")).replace(/\\s+/g, " ");
    if (t !== COMPUTE) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (r.x < window.innerWidth * 0.4) continue;
    computeEl = el;
    break;
  }
  if (!computeEl) return JSON.stringify({ ok: false });

  // climb to panel header that spans most of right panel width
  let header = computeEl;
  for (let i = 0; i < 12 && header.parentElement; i++) {
    const p = header.parentElement;
    const pr = p.getBoundingClientRect();
    if (pr.width > 300 && pr.height < 60 && pr.height > 20 && pr.x > window.innerWidth * 0.4) {
      header = p;
      // keep climbing if next is still a thin header bar
      const gp = p.parentElement;
      if (gp) {
        const gr = gp.getBoundingClientRect();
        if (gr.width >= pr.width && gr.height < 70 && gr.height > 20) header = gp;
      }
      break;
    }
    header = p;
  }

  // dump ancestors
  const ancs = [];
  let cur = computeEl;
  for (let i = 0; i < 10 && cur; i++) {
    const r = cur.getBoundingClientRect();
    ancs.push({
      i, tag: cur.tagName,
      cls: (typeof cur.className === "string" ? cur.className : "").slice(0, 140),
      x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
    });
    cur = cur.parentElement;
  }

  const hr = header.getBoundingClientRect();
  const btns = [];
  for (const el of header.querySelectorAll("button, [role='button'], a, svg")) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    // within header vertical band
    if (Math.abs((r.y + r.height/2) - (hr.y + hr.height/2)) > 30) continue;
    const svg = el.tagName.toLowerCase() === "svg" ? el : el.querySelector("svg");
    let svgHtml = svg ? svg.outerHTML.slice(0, 400) : "";
    let pathD = "";
    if (svg) {
      const p = svg.querySelector("path");
      if (p) pathD = (p.getAttribute("d") || "").slice(0, 200);
    }
    btns.push({
      tag: el.tagName,
      text: (el.innerText||"").trim().slice(0,30),
      ariaLabel: (el.getAttribute("aria-label")||"").trim(),
      title: (el.getAttribute("title")||"").trim(),
      dataState: el.getAttribute("data-state"),
      cls: (typeof el.className === "string" ? el.className : "").slice(0, 140),
      x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2),
      pathD,
      svgHint: svgHtml.includes("circle") ? "has-circle" : (svgHtml.includes("line") ? "has-line" : "other"),
      svgHtml: svgHtml.slice(0, 280),
    });
  }

  // Also search ALL buttons in right panel near compute Y
  const cy = computeEl.getBoundingClientRect().y;
  const rightIcons = [];
  for (const el of document.querySelectorAll("button, [role='button']")) {
    const r = el.getBoundingClientRect();
    if (r.x < window.innerWidth * 0.55) continue;
    if (r.y < cy - 20 || r.y > cy + 40) continue;
    if (r.width < 4 || r.height < 4 || r.width > 80) continue;
    const svg = el.querySelector("svg");
    let pathD = "";
    if (svg) {
      const p = svg.querySelector("path");
      if (p) pathD = (p.getAttribute("d") || "").slice(0, 180);
    }
    rightIcons.push({
      tag: el.tagName,
      ariaLabel: (el.getAttribute("aria-label")||"").trim(),
      title: (el.getAttribute("title")||"").trim(),
      dataState: el.getAttribute("data-state"),
      cls: (typeof el.className === "string" ? el.className : "").slice(0, 140),
      text: (el.innerText||"").trim().slice(0,20),
      x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2),
      pathD,
      svgOuter: svg ? svg.outerHTML.slice(0, 300) : "",
    });
  }

  return JSON.stringify({ ancs, headerCls: (typeof header.className === "string" ? header.className : "").slice(0,160), headerRect: {x:hr.x,y:hr.y,w:hr.width,h:hr.height}, btns, rightIcons });
})()`);

console.log(JSON.stringify(probe, null, 2));
writeFileSync(join(OUT, "_compute_header_icons_probe2.json"), JSON.stringify(probe, null, 2), "utf8");
cdp.close();
process.exit(0);
