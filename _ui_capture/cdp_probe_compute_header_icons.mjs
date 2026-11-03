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

async function ensureComputeOpen() {
  return await evalJSON(`(() => {
    const COMPUTE = "\u8ba1\u7b97";
    const body = (document.body.innerText || "");
    const hasMachine = body.includes("\u673a\u5668") || body.includes("Machines");
    const hasBg = body.includes("\u540e\u53f0") || body.includes("Background");
    if (hasMachine && hasBg) return JSON.stringify({ ok: true, already: true });
    const all = Array.from(document.querySelectorAll("button,div,span,h2,h3,[role='button']"));
    for (const el of all) {
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      if (t === COMPUTE || (t.startsWith(COMPUTE) && t.length < 20)) {
        const header = el.closest("[data-state],[aria-expanded],button,[role='button']") || el;
        header.scrollIntoView({ block: "center" });
        header.click();
        return JSON.stringify({ ok: true, clicked: true, text: t.slice(0,40) });
      }
    }
    return JSON.stringify({ ok: false, hasCompute: body.includes(COMPUTE) });
  })()`);
}

async function probeHeaderIcons() {
  return await evalJSON(`(() => {
    const COMPUTE = "\u8ba1\u7b97";
    // Find the compute header text node / element on the right side
    let computeEl = null;
    for (const el of document.querySelectorAll("*")) {
      // prefer leaf-ish with exact text
      const own = Array.from(el.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join("");
      const t = (own || (el.childElementCount === 0 ? (el.textContent||"").trim() : "")).replace(/\\s+/g, " ");
      if (t !== COMPUTE) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      if (r.x < window.innerWidth * 0.4) continue;
      computeEl = el;
      break;
    }
    if (!computeEl) {
      for (const el of document.querySelectorAll("button,div,span,h2,h3")) {
        const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
        if (t !== COMPUTE && !(t.startsWith(COMPUTE) && t.length < 16)) continue;
        const r = el.getBoundingClientRect();
        if (r.x < window.innerWidth * 0.4) continue;
        computeEl = el;
        break;
      }
    }
    if (!computeEl) return JSON.stringify({ ok: false, reason: "no_compute_label" });

    // Climb to a header row container
    let row = computeEl;
    for (let i = 0; i < 8 && row.parentElement; i++) {
      const p = row.parentElement;
      const pr = p.getBoundingClientRect();
      // header row: wide-ish, short height
      if (pr.width > 180 && pr.height < 80 && pr.height > 16) { row = p; break; }
      row = p;
    }
    const rowR = row.getBoundingClientRect();

    // Collect clickable / icon-like elements inside the row
    const icons = [];
    const els = row.querySelectorAll("button, a, [role='button'], svg, [aria-label], [title]");
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      if (r.y + r.height < rowR.y - 4 || r.y > rowR.y + rowR.height + 4) continue;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") continue;
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ").slice(0, 40);
      const al = (el.getAttribute("aria-label") || "").trim();
      const title = (el.getAttribute("title") || "").trim();
      const role = el.getAttribute("role") || "";
      const hasSvg = !!el.querySelector("svg") || el.tagName === "SVG" || el.tagName.toLowerCase() === "svg";
      // skip the big compute toggle itself if it's huge
      icons.push({
        tag: el.tagName,
        text: t,
        ariaLabel: al,
        title,
        role,
        hasSvg,
        dataState: el.getAttribute("data-state"),
        ariaExpanded: el.getAttribute("aria-expanded"),
        ariaPressed: el.getAttribute("aria-pressed"),
        className: (el.className && typeof el.className === "string" ? el.className : "").slice(0, 120),
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        cx: Math.round(r.x + r.width/2), cy: Math.round(r.y + r.height/2),
      });
    }

    // Also siblings of computeEl in same row
    const near = [];
    const parent = computeEl.parentElement;
    if (parent) {
      for (const el of parent.querySelectorAll("button, [role='button'], svg, a")) {
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        const al = (el.getAttribute("aria-label") || "").trim();
        const title = (el.getAttribute("title") || "").trim();
        const t = (el.innerText || "").trim().slice(0, 30);
        near.push({
          tag: el.tagName, text: t, ariaLabel: al, title,
          x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
          cx: Math.round(r.x + r.width/2), cy: Math.round(r.y + r.height/2),
        });
      }
    }

    return JSON.stringify({
      ok: true,
      computeText: (computeEl.innerText || "").slice(0, 40),
      computeRect: (() => { const r = computeEl.getBoundingClientRect(); return { x:r.x,y:r.y,w:r.width,h:r.height }; })(),
      rowTag: row.tagName,
      rowClass: (row.className && typeof row.className === "string" ? row.className : "").slice(0, 160),
      rowRect: { x: rowR.x, y: rowR.y, w: rowR.width, h: rowR.height },
      icons,
      near,
      vw: window.innerWidth,
      vh: window.innerHeight,
    });
  })()`);
}

console.log("goto", TASK);
await goto(TASK);
await dismiss();
await sleep(800);
let opened = await ensureComputeOpen();
console.log("ensure1", opened);
await sleep(1500);
opened = await ensureComputeOpen();
console.log("ensure2", opened);
await sleep(800);

const probe = await probeHeaderIcons();
console.log(JSON.stringify(probe, null, 2));
writeFileSync(join(OUT, "_compute_header_icons_probe.json"), JSON.stringify(probe, null, 2), "utf8");
cdp.close();
process.exit(0);
