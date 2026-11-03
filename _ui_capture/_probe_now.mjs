import { writeFileSync } from "node:fs";
const ENDPOINT = "http://127.0.0.1:9222";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
class CDP {
  constructor(url) {
    this.ws = new WebSocket(url); this.id = 0; this.pending = new Map();
    this.ready = new Promise((res, rej) => { this.ws.addEventListener("open", () => res()); this.ws.addEventListener("error", (e) => rej(e)); });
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
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error("timeout "+method)); } }, 20000);
    });
  }
  close() { try { this.ws.close(); } catch {} }
}
async function evalJSON(cdp, expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) return { __evalError: true, detail: res.exceptionDetails };
  const v = res.result?.value;
  if (typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
  return v;
}
const list = await (await fetch(ENDPOINT + "/json/list")).json();
const iframe = list.find((t) => t.type === "iframe" && (t.url || "").startsWith("blob:https://biomni.phylo.bio/"));
const page = list.find((t) => t.type === "page" && (t.url || "").includes("biomni.phylo.bio"));
console.log("page", page?.url);
console.log("iframe", iframe?.url?.slice(0,80));
if (!iframe) { console.log("NO_IFRAME"); process.exit(1); }
const icdp = new CDP(iframe.webSocketDebuggerUrl);
await icdp.ready;
await icdp.send("Runtime.enable");
const data = await evalJSON(icdp, `(() => {
  const body = (document.body.innerText||"").replace(/\\s+/g," ").trim();
  const buttons = [];
  for (const el of document.querySelectorAll('button,a,[role="button"],[role="tab"]')) {
    const t = (el.innerText||el.getAttribute("aria-label")||"").replace(/\\s+/g," ").trim();
    if (!t || t.length > 200) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    buttons.push({ text: t.slice(0,200), cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2), w: Math.round(r.width), h: Math.round(r.height) });
  }
  const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,[role="heading"]')).map(el => (el.innerText||"").replace(/\\s+/g," ").trim()).filter(Boolean).slice(0,40);
  return JSON.stringify({ nodes: document.querySelectorAll("*").length, bodyLen: body.length, bodySample: body.slice(0,1200), headings, buttons: buttons.slice(0,80), openDetails: buttons.filter(b => /open .*details|details for/i.test(b.text)) });
})()`);
writeFileSync("D:/Bioserver/_ui_capture/pages/_probe_now.json", JSON.stringify(data, null, 2));
console.log(JSON.stringify(data, null, 2));
icdp.close();
process.exit(0);