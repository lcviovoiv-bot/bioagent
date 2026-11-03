import { writeFileSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const OUT = "D:/Bioserver/_ui_capture/pages";
const ORIGIN = "https://biomni.phylo.bio";
const HOME = ORIGIN + "/projects/proj_8c9b116ac5";
const VIEW = { width: 1680, height: 1050 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pickTarget() {
  const list = await (await fetch(ENDPOINT + "/json/list")).json();
  const pages = list.filter((t) => t.type === "page");
  const p = pages.find((t) => (t.url || "").includes("biomni.phylo.bio")) || pages[0];
  if (!p) throw new Error("no page");
  return p;
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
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
await cdp.send("Emulation.setDeviceMetricsOverride", {
  width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false,
});

async function evalJSON(expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) return { __evalError: true, detail: res.exceptionDetails };
  const v = res.result?.value;
  if (typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
  return v;
}

async function pressKey(key) {
  const d = { Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 } }[key] || { key, code: key };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d });
  await cdp.send("Input.dispatchMouseEvent".replace("Mouse","Key") /* noop keep */, {});
}

async function pressEsc() {
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
}

async function clickAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function findAppCards() {
  return await evalJSON(`(() => {
    const want = ["MJFF T2T Parkinson's Atlas", "Target Atlas (beta)", "Target Atlas"];
    const out = [];
    const els = Array.from(document.querySelectorAll('button,a,[role="button"],div,span'));
    for (const el of els) {
      const own = (el.innerText || "").replace(/\\s+/g, " ").trim();
      for (const t of want) {
        if (own === t || (own.includes(t) && own.length < t.length + 60)) {
          const clickable = el.closest('button,a,[role="button"]') || el;
          const r = clickable.getBoundingClientRect();
          if (r.width < 2 || r.height < 2) continue;
          out.push({
            text: own.slice(0, 120),
            match: t,
            tag: clickable.tagName,
            href: clickable.getAttribute && clickable.getAttribute("href"),
            cx: Math.round(r.x + r.width/2),
            cy: Math.round(r.y + r.height/2),
            x: Math.round(r.x), y: Math.round(r.y),
            w: Math.round(r.width), h: Math.round(r.height),
            cls: (typeof clickable.className === "string" ? clickable.className : "").slice(0, 160),
          });
        }
      }
    }
    // dedupe by text
    const seen = new Set();
    const uniq = [];
    for (const o of out) {
      const k = o.match + "|" + o.cx + "," + o.cy;
      if (seen.has(k)) continue;
      seen.add(k);
      uniq.push(o);
    }
    return JSON.stringify({
      href: location.href,
      title: document.title,
      nodeCount: document.querySelectorAll("*").length,
      bodySample: (document.body.innerText||"").replace(/\\s+/g," ").trim().slice(0,800),
      cards: uniq,
      hasBiomniApps: (document.body.innerText||"").includes("BIOMNI APPS") || (document.body.innerText||"").includes("Biomni Apps"),
    });
  })()`);
}

// Navigate home if needed
{
  const cur = await evalJSON(`(() => JSON.stringify({href:location.href, path:location.pathname}))()`);
  console.log("cur", cur);
  if (!(cur?.href || "").includes("/projects/proj_8c9b116ac5") || (cur?.href || "").includes("/tasks/")) {
    await cdp.send("Page.navigate", { url: HOME });
    await sleep(3000);
  }
}

let probe = await findAppCards();
console.log("probe1", JSON.stringify(probe, null, 2));

if (!probe?.cards?.length) {
  // scroll main area or click logo / new task to get home
  await cdp.send("Page.navigate", { url: HOME });
  await sleep(3500);
  probe = await findAppCards();
  console.log("probe2", JSON.stringify(probe, null, 2));
}

if (!probe?.cards?.length) {
  // try clicking Biomni / new session entry
  const nav = await evalJSON(`(() => {
    const cands = [];
    for (const el of document.querySelectorAll('a,button,[role="button"]')) {
      const t = (el.innerText||"").replace(/\\s+/g," ").trim();
      const href = el.getAttribute && el.getAttribute("href");
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      if (/新任务|New|快速任务|Home|工作台|proj_/.test(t) || (href && /\\/projects\\/proj_/.test(href) && !/tasks/.test(href||""))) {
        cands.push({ text: t.slice(0,60), href, cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2) });
      }
    }
    return JSON.stringify(cands.slice(0,20));
  })()`);
  console.log("navCands", nav);
}

writeFileSync(join(OUT, "_apps_probe.json"), JSON.stringify(probe, null, 2), "utf8");
console.log("DONE_PROBE");
cdp.close();
process.exit(0);
