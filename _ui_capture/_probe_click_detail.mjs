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
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error("timeout "+method)); } }, 30000);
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
async function clickIn(cdp, x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
async function collect(icdp) {
  return await evalJSON(icdp, `(() => {
    const body = (document.body.innerText||"").replace(/\\s+/g," ").trim();
    const buttons = [];
    for (const el of document.querySelectorAll('button,a,[role="button"],[role="tab"],summary,input')) {
      const t = (el.innerText||el.getAttribute("aria-label")||el.getAttribute("title")||el.value||"").replace(/\\s+/g," ").trim();
      if (!t || t.length > 220) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      buttons.push({ text: t.slice(0,220), tag: el.tagName, role: el.getAttribute("role")||"", cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2), w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y) });
    }
    const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,[role="heading"]')).map(el => (el.innerText||"").replace(/\\s+/g," ").trim()).filter(Boolean).slice(0,50);
    // panels that look like detail drawers
    const bigBlocks = [];
    for (const el of document.querySelectorAll('section,aside,dialog,[role="dialog"],[class*="drawer"],[class*="panel"],[class*="detail"],[class*="sheet"]')) {
      const r = el.getBoundingClientRect();
      if (r.width < 80 || r.height < 80) continue;
      bigBlocks.push({ tag: el.tagName, cls: (el.className||"").toString().slice(0,100), text: (el.innerText||"").replace(/\\s+/g," ").trim().slice(0,400), w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y) });
    }
    return JSON.stringify({
      nodes: document.querySelectorAll("*").length, bodyLen: body.length, bodySample: body.slice(0,2000),
      headings, buttons: buttons.slice(0,100),
      openDetails: buttons.filter(b => /open .*details|details for|Open APP|Open TMEM/i.test(b.text)),
      detailish: buttons.filter(b => /detail|overview|evidence|genetic|therap|pathway|close|back|profile/i.test(b.text)).slice(0,50),
      bigBlocks: bigBlocks.slice(0,20),
    });
  })()`);
}
async function pickBlob() {
  const list = await (await fetch(ENDPOINT + "/json/list")).json();
  return list.find((t) => t.type === "iframe" && (t.url || "").startsWith("blob:https://biomni.phylo.bio/"));
}
const iframe = await pickBlob();
const icdp = new CDP(iframe.webSocketDebuggerUrl);
await icdp.ready;
await icdp.send("Runtime.enable");
await icdp.send("Page.enable");
await icdp.send("Input.setIgnoreInputEvents", { ignore: false }).catch(()=>{});
const out = { steps: [] };
let cur = await collect(icdp);
out.steps.push({ phase: "initial", nodes: cur.nodes, headings: cur.headings, openDetails: cur.openDetails, detailish: cur.detailish, bodySample: cur.bodySample.slice(0,500) });

// Click APP gene link
const appBtn = (cur.buttons||[]).find(b => b.text === "APP");
console.log("APP btn", appBtn);
if (appBtn) {
  await clickIn(icdp, appBtn.cx, appBtn.cy);
  await sleep(3500);
  cur = await collect(icdp);
  out.steps.push({ phase: "afterAPP", nodes: cur.nodes, headings: cur.headings, openDetails: cur.openDetails, detailish: cur.detailish, bigBlocks: cur.bigBlocks, bodySample: cur.bodySample.slice(0,1500) });
  console.log("afterAPP nodes", cur.nodes, "headings", cur.headings);
}

// Also try Details button/heading area - find button text Details
const detailsBtn = (cur.buttons||[]).find(b => b.text === "Details");
console.log("Details btn", detailsBtn);
if (detailsBtn) {
  await clickIn(icdp, detailsBtn.cx, detailsBtn.cy);
  await sleep(2500);
  cur = await collect(icdp);
  out.steps.push({ phase: "afterDetailsBtn", nodes: cur.nodes, headings: cur.headings, detailish: cur.detailish, bigBlocks: cur.bigBlocks, bodySample: cur.bodySample.slice(0,1500) });
}

// Go 2x2 and find Open APP details
const x2 = (cur.buttons||[]).find(b => b.text === "2×2 View" || b.text === "2x2 View");
console.log("2x2", x2);
if (x2) {
  await clickIn(icdp, x2.cx, x2.cy);
  await sleep(3000);
  cur = await collect(icdp);
  out.steps.push({ phase: "after2x2", nodes: cur.nodes, headings: cur.headings, openDetails: cur.openDetails, detailish: cur.detailish, bodySample: cur.bodySample.slice(0,800) });
  console.log("openDetails", cur.openDetails);
  const od = (cur.openDetails||[]).find(b => /APP/i.test(b.text)) || (cur.openDetails||[])[0];
  if (od) {
    await clickIn(icdp, od.cx, od.cy);
    await sleep(3500);
    cur = await collect(icdp);
    out.steps.push({ phase: "afterOpenDetails", clicked: od.text, nodes: cur.nodes, headings: cur.headings, detailish: cur.detailish, bigBlocks: cur.bigBlocks, bodySample: cur.bodySample.slice(0,2000) });
    console.log("afterOpenDetails", cur.headings, cur.nodes);
  }
}

writeFileSync("D:/Bioserver/_ui_capture/pages/_probe_click_detail.json", JSON.stringify(out, null, 2));
console.log("WROTE");
console.log(JSON.stringify(out, null, 2));
icdp.close();
process.exit(0);