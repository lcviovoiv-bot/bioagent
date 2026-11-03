import { writeFileSync } from "node:fs";
const ENDPOINT = "http://127.0.0.1:9222";
const HOME = "https://biomni.phylo.bio/projects/proj_8c9b116ac5";
const MJFF = HOME + "/tasks/sess_ccfd07a87353";
const TARGET = HOME + "/tasks/sess_c33878a2075a";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url); this.id = 0; this.pending = new Map();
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

async function listTargets() { return await (await fetch(ENDPOINT + "/json/list")).json(); }
async function pickPage() {
  const list = await listTargets();
  return list.find((t) => t.type === "page" && (t.url || "").includes("biomni.phylo.bio"));
}
async function pickBlobIframe() {
  const list = await listTargets();
  return list.find((t) => t.type === "iframe" && (t.url || "").startsWith("blob:https://biomni.phylo.bio/"));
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
    const body = document.body ? (document.body.innerText||"").replace(/\\s+/g," ").trim() : "";
    const buttons = [];
    for (const el of document.querySelectorAll('button,a,[role="button"],[role="tab"],summary')) {
      const t = (el.innerText||el.getAttribute("aria-label")||el.getAttribute("title")||"").replace(/\\s+/g," ").trim();
      if (!t || t.length > 200) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      buttons.push({
        text: t.slice(0,200), tag: el.tagName, role: el.getAttribute("role")||"",
        aria: el.getAttribute("aria-label")||"",
        cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2),
        w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y)
      });
    }
    const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,[role="heading"]'))
      .map(el => (el.innerText||"").replace(/\\s+/g," ").trim()).filter(Boolean).slice(0,50);
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"],[aria-modal="true"],.modal,aside,[data-testid]'))
      .slice(0,30).map(el => ({
        tag: el.tagName, role: el.getAttribute("role")||"", testid: el.getAttribute("data-testid")||"",
        cls: (el.className||"").toString().slice(0,80),
        text: (el.innerText||"").replace(/\\s+/g," ").trim().slice(0,300),
        r: (()=>{const r=el.getBoundingClientRect(); return {w:Math.round(r.width),h:Math.round(r.height),x:Math.round(r.x),y:Math.round(r.y)};})()
      }));
    // look for gene-name like big text
    const geneHints = [];
    for (const el of document.querySelectorAll("*")) {
      const t = (el.childNodes.length === 1 && el.childNodes[0].nodeType === 3) ? (el.textContent||"").trim() : "";
      if (!t || t.length > 40) continue;
      if (/^(TMEM175|APP|LRRK2|GBA|SNCA|PINK1|PARK7|VPS35)$/i.test(t)) {
        const r = el.getBoundingClientRect();
        if (r.width > 2 && r.height > 2) geneHints.push({ t, tag: el.tagName, cls: (el.className||"").toString().slice(0,60), w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y) });
      }
    }
    return JSON.stringify({
      href: location.href, title: document.title,
      nodeCount: document.querySelectorAll("*").length,
      bodyLen: body.length, bodySample: body.slice(0,1500),
      headings, buttons: buttons.slice(0,150), dialogs, geneHints: geneHints.slice(0,40),
      openDetails: buttons.filter(b => /open .*details|details for|view details|target profile|profile/i.test(b.text)),
      detailish: buttons.filter(b => /detail|overview|evidence|genetics|therap|pathway|close/i.test(b.text)).slice(0,40),
    });
  })()`);
}
async function attachReady(minNodes = 800, maxMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const t = await pickBlobIframe();
    if (!t) { await sleep(1500); continue; }
    const icdp = new CDP(t.webSocketDebuggerUrl);
    try {
      await icdp.ready; await icdp.send("Runtime.enable"); await icdp.send("Page.enable");
      const data = await collect(icdp);
      console.log("iframe nodes", data?.nodeCount, "body", data?.bodyLen, "h0", (data?.headings||[])[0]);
      if ((data?.nodeCount||0) >= minNodes && (data?.bodyLen||0) > 200 && !/Loading target evidence/i.test(data?.bodySample||"")) {
        return { icdp, data };
      }
      icdp.close();
    } catch (e) { console.log("attach err", String(e)); try { icdp.close(); } catch {} }
    await sleep(2000);
  }
  return null;
}

const out = { steps: [] };
const pageInfo = await pickPage();
if (!pageInfo) { console.log("NO_BIOMNI_PAGE"); process.exit(1); }
const pcdp = new CDP(pageInfo.webSocketDebuggerUrl);
await pcdp.ready;
await pcdp.send("Page.enable"); await pcdp.send("Runtime.enable");
await pcdp.send("Emulation.setDeviceMetricsOverride", { width: 1680, height: 1050, deviceScaleFactor: 1, mobile: false });

async function probeSession(name, url, preferGene) {
  console.log("=== PROBE", name);
  await pcdp.send("Page.navigate", { url });
  await sleep(4000);
  const ready = await attachReady(800, 100000);
  if (!ready) { out.steps.push({ name, error: "iframe not ready" }); return; }
  let { icdp, data } = ready;
  out.steps.push({ name, phase: "initial", headings: data.headings, openDetails: data.openDetails, detailish: data.detailish, bodySample: data.bodySample.slice(0,400), nodes: data.nodeCount });

  // go 2x2 if needed
  if (!(data.openDetails||[]).length) {
    const b = (data.buttons||[]).find(x => x.text === "2×2 View" || x.text === "2x2 View");
    if (b) {
      console.log("click 2x2", b.cx, b.cy);
      await clickIn(icdp, b.cx, b.cy);
      await sleep(2500);
      data = await collect(icdp);
      out.steps.push({ name, phase: "after2x2", headings: data.headings, openDetails: data.openDetails, detailish: data.detailish, nodes: data.nodeCount, bodySample: data.bodySample.slice(0,400) });
    }
  }

  // try clicking Details tab/button if present
  const detailsTab = (data.buttons||[]).find(b => b.text === "Details" || /^Details$/i.test(b.text));
  if (detailsTab) {
    console.log("click Details tab", detailsTab);
    await clickIn(icdp, detailsTab.cx, detailsTab.cy);
    await sleep(2000);
    const afterTab = await collect(icdp);
    out.steps.push({ name, phase: "afterDetailsTab", headings: afterTab.headings, openDetails: afterTab.openDetails, detailish: afterTab.detailish, geneHints: afterTab.geneHints, bodySample: afterTab.bodySample.slice(0,600), nodes: afterTab.nodeCount });
    data = afterTab;
  }

  // click Open details for preferred gene
  let btn = (data.openDetails||[]).find(b => new RegExp(preferGene, "i").test(b.text))
    || (data.openDetails||[])[0]
    || (data.buttons||[]).find(b => /Open .*details/i.test(b.text));
  console.log("detail btn", btn);
  if (btn) {
    await clickIn(icdp, btn.cx, btn.cy);
    await sleep(3500);
    const after = await collect(icdp);
    out.steps.push({
      name, phase: "afterOpenDetails", clicked: btn.text,
      headings: after.headings, openDetails: after.openDetails, detailish: after.detailish,
      geneHints: after.geneHints, dialogs: after.dialogs,
      bodySample: after.bodySample.slice(0,1200), nodes: after.nodeCount,
      bodyDiffHint: after.bodySample.includes(preferGene)
    });

    // try overview / evidence tabs
    for (const label of ["Overview", "Evidence", "Genetics", "Therapeutics", "Pathways", "Close", "×", "Back"]) {
      const t = (after.detailish||[]).concat(after.buttons||[]).find(b => b.text === label || b.text.includes(label));
      if (!t) continue;
      console.log("click sub", label, t.cx, t.cy);
      await clickIn(icdp, t.cx, t.cy);
      await sleep(2000);
      const sub = await collect(icdp);
      out.steps.push({ name, phase: "sub:"+label, headings: sub.headings, bodySample: sub.bodySample.slice(0,500), nodes: sub.nodeCount, geneHints: sub.geneHints });
    }
  } else {
    // try clicking gene hint itself
    const gh = (data.geneHints||[]).find(g => new RegExp(preferGene,"i").test(g.t)) || (data.geneHints||[])[0];
    if (gh) {
      console.log("click gene hint", gh);
      await clickIn(icdp, Math.round(gh.x+gh.w/2), Math.round(gh.y+gh.h/2));
      await sleep(3000);
      const after = await collect(icdp);
      out.steps.push({ name, phase: "afterGeneClick", clicked: gh.t, headings: after.headings, bodySample: after.bodySample.slice(0,1200), nodes: after.nodeCount, dialogs: after.dialogs, geneHints: after.geneHints });
    } else {
      out.steps.push({ name, phase: "noDetailButton", buttonsSample: (data.buttons||[]).slice(0,40) });
    }
  }
  icdp.close();
}

await probeSession("MJFF", MJFF, "TMEM175");
await probeSession("TARGET", TARGET, "APP");

writeFileSync("D:/Bioserver/_ui_capture/pages/_probe_target_detail.json", JSON.stringify(out, null, 2));
console.log("WROTE probe");
console.log(JSON.stringify(out, null, 2));
pcdp.close();
process.exit(0);
