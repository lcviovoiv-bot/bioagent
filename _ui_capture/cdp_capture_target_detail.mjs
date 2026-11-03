import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

const ENDPOINT = "http://127.0.0.1:9222";
const OUT = "D:/Bioserver/_ui_capture/pages";
const ORIGIN = "https://biomni.phylo.bio";
const HOME = ORIGIN + "/projects/proj_8c9b116ac5";
const MJFF = HOME + "/tasks/sess_ccfd07a87353";
const TARGET = HOME + "/tasks/sess_c33878a2075a";
const VIEW = { width: 1680, height: 1050 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { success: [], notes: [], failures: [] };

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
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error("timeout " + method)); } }, 45000);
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
function hashText(t) { return createHash("sha1").update(String(t || "")).digest("hex").slice(0, 12); }
function updateIndex(entry) {
  const indexPath = join(OUT, "index.json");
  let idx = { pages: [] };
  try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
  const bySlug = new Map((idx.pages || []).map((x) => [x.slug, x]));
  bySlug.set(entry.slug, entry);
  const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\.html$/, ""));
  writeFileSync(indexPath, JSON.stringify({
    capturedAt: new Date().toISOString(), origin: ORIGIN, totalOnDisk: disk.length,
    pages: [...bySlug.values()], diskSlugs: disk.sort(),
    note: "biomni apps target detail capture",
  }, null, 2));
}
async function collectIframe(icdp) {
  return await evalJSON(icdp, `(() => {
    const body = document.body ? (document.body.innerText||"").replace(/\\s+/g," ").trim() : "";
    const markers = [];
    for (const kw of ["MJFF","Parkinson","Atlas","Target","T2T","2\\u00d72","Disease","Gene","Evidence","Rank","Score","Therapies","Details","Dashboard","Swap axes","Alzheimer","APP","TMEM175","Column","Weight","Executive Summary","TARGET SUMMARY","Open APP profile","Open TMEM175 profile","Genetics","Overview"]) {
      if (body.includes(kw)) markers.push(kw);
    }
    const buttons = [];
    for (const el of document.querySelectorAll('button,a,[role="button"],[role="tab"]')) {
      const t = (el.innerText||el.getAttribute("aria-label")||"").replace(/\\s+/g," ").trim();
      if (!t || t.length > 220) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      buttons.push({ text: t.slice(0,220), cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2), w: Math.round(r.width), h: Math.round(r.height) });
    }
    const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,[role="heading"]')).map(el => (el.innerText||"").replace(/\\s+/g," ").trim()).filter(Boolean).slice(0,50);
    return JSON.stringify({
      title: document.title, href: location.href, html: document.documentElement.outerHTML,
      nodeCount: document.querySelectorAll("*").length, classCount: document.querySelectorAll("[class]").length,
      bodyText: body.slice(0, 16000), markers, buttons: buttons.slice(0,160), headings,
    });
  })()`);
}
async function collectPage(cdp) {
  return await evalJSON(cdp, `(() => {
    const s = getComputedStyle(document.documentElement);
    const pick = ["background","foreground","primary","sidebar","radius","font-sans","link"];
    const rootVars = {};
    for (const k of pick) rootVars[k] = s.getPropertyValue("--" + k).trim();
    const body = (document.body.innerText||"").replace(/\\s+/g," ").trim();
    const markers = [];
    for (const kw of ["MJFF","Parkinson","Atlas","Target Atlas","T2T","beta","2\\u00d72","Filter","Welcome","Therapies","disease","Alzheimer","APP","TMEM175"]) {
      if (body.includes(kw)) markers.push(kw);
    }
    return JSON.stringify({
      title: document.title, realPath: location.pathname + location.search + location.hash, href: location.href,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute("href")).filter(Boolean),
      rootVars, nodeCount: document.querySelectorAll("*").length, classCount: document.querySelectorAll("[class]").length,
      bodyText: body.slice(0, 8000), markers,
    });
  })()`);
}
async function dump(slug, kind, note, data, pngFrom, extra = {}) {
  if (!data || data.__evalError) throw new Error("bad data for " + slug);
  writeFileSync(join(OUT, slug + ".html"), data.html || "", "utf8");
  const shot = await pngFrom.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  updateIndex({
    path: (data.realPath || data.href || "") + "#" + slug, realPath: data.realPath || "", href: data.href || "",
    slug, title: data.title || "", nodeCount: data.nodeCount, classCount: data.classCount,
    stylesheets: data.stylesheets || [], rootVars: data.rootVars || {},
    kind, markers: data.markers || [], headings: data.headings || [],
    bodySample: (data.bodyText || "").slice(0, 1500), bodyHash: hashText(data.bodyText || ""),
    note, empty: (data.nodeCount || 0) < 50, capturedAt: new Date().toISOString(), ...extra,
  });
  report.success.push({ slug, nodes: data.nodeCount, hash: hashText(data.bodyText||""), headings: data.headings, markers: data.markers, bodySample: (data.bodyText||"").slice(0,280) });
  console.log("DUMP", slug, data.nodeCount, (data.headings||[]).slice(0,5).join(" | "));
}
async function clickIn(cdp, x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
async function openPage(url) {
  const pageInfo = await pickPage();
  if (!pageInfo) throw new Error("no biomni page");
  const pcdp = new CDP(pageInfo.webSocketDebuggerUrl);
  await pcdp.ready;
  await pcdp.send("Page.enable"); await pcdp.send("Runtime.enable");
  await pcdp.send("Emulation.setDeviceMetricsOverride", { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false });
  await pcdp.send("Page.navigate", { url });
  await sleep(4500);
  return pcdp;
}
async function attachReady(minNodes = 800, maxMs = 120000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const t = await pickBlobIframe();
    if (!t) { await sleep(1500); continue; }
    const icdp = new CDP(t.webSocketDebuggerUrl);
    try {
      await icdp.ready; await icdp.send("Runtime.enable"); await icdp.send("Page.enable");
      const data = await collectIframe(icdp);
      const body = data?.bodyText || "";
      console.log("iframe", data?.nodeCount, body.length, (data?.headings||[])[0]);
      if ((data?.nodeCount || 0) >= minNodes && body.length > 200 && !body.trimStart().startsWith("/*") && !/Loading target evidence/i.test(body) && !/Loading app/i.test(body)) {
        return { icdp, data };
      }
      icdp.close();
    } catch (e) { console.log("attach err", String(e)); try { icdp.close(); } catch {} }
    await sleep(2500);
  }
  return null;
}
function findBtn(buttons, pred) {
  return (buttons || []).find(pred);
}
async function ensure2x2(icdp, cur) {
  const hasOpen = (cur.buttons || []).some((b) => /Open .+ details/i.test(b.text));
  const hasSwap = (cur.buttons || []).some((b) => b.text === "Swap axes");
  if (hasOpen || hasSwap) return cur;
  const b = findBtn(cur.buttons, (x) => x.text === "2×2 View" || x.text === "2x2 View");
  if (!b) return cur;
  console.log("click 2x2");
  await clickIn(icdp, b.cx, b.cy);
  await sleep(3000);
  return await collectIframe(icdp);
}
async function waitDetail(icdp, gene, maxMs = 20000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < maxMs) {
    last = await collectIframe(icdp);
    const h = (last.headings || []).join(" | ");
    const body = last.bodyText || "";
    const ok =
      new RegExp(gene, "i").test(h) &&
      (/Executive Summary|TARGET SUMMARY|Open .+ profile|How this target entered/i.test(body) || /TARGET SUMMARY/i.test(h));
    console.log("waitDetail", last.nodeCount, h.slice(0,120), "ok="+ok);
    if (ok && (last.nodeCount || 0) > 200) return last;
    await sleep(1500);
  }
  return last;
}

// ---- TARGET ATLAS: APP detail (may already be open) ----
{
  console.log("=== TARGET APP detail");
  let pcdp = await openPage(TARGET);
  let ready = await attachReady(1000, 120000);
  if (!ready) {
    report.failures.push({ app: "target", error: "iframe not ready" });
  } else {
    let { icdp, data: cur } = ready;
    // If already showing APP detail, capture; else open via 2x2
    const already = /APP in AD|Executive Summary/i.test((cur.headings||[]).join(" ")) || /TARGET SUMMARY.*APP/i.test(cur.bodyText||"");
    if (!already) {
      cur = await ensure2x2(icdp, cur);
      let detailBtn = findBtn(cur.buttons, (b) => /Open APP details/i.test(b.text))
        || findBtn(cur.buttons, (b) => /Open .+ details/i.test(b.text));
      console.log("detailBtn", detailBtn?.text?.slice(0,100));
      if (!detailBtn) {
        report.failures.push({ app: "target", error: "no Open details button", buttons: (cur.buttons||[]).slice(0,30).map(b=>b.text) });
      } else {
        await clickIn(icdp, detailBtn.cx, detailBtn.cy);
        await sleep(2000);
        cur = await waitDetail(icdp, "APP");
      }
    } else {
      console.log("already open APP detail");
      cur = await waitDetail(icdp, "APP", 5000);
    }

    if (cur && (/APP in AD|Executive Summary|TARGET SUMMARY/i.test((cur.headings||[]).join(" ") + " " + (cur.bodyText||"")))) {
      await dump("ui__app_target_atlas__target_detail__iframe", "app-iframe-substate", "Target Atlas APP target detail aside", cur, pcdp, { frame: true, gene: "APP" });
      await dump("ui__app_target_atlas__target_detail", "app-substate", "Target Atlas parent with APP target detail", await collectPage(pcdp), pcdp, { gene: "APP" });
      report.notes.push({ targetDetail: { headings: cur.headings, markers: cur.markers, bodySample: (cur.bodyText||"").slice(0,500) } });

      // Try Open APP profile if present
      const profileBtn = findBtn(cur.buttons, (b) => /Open APP profile/i.test(b.text))
        || findBtn(cur.buttons, (b) => /Open .+ profile/i.test(b.text));
      if (profileBtn) {
        console.log("click profile", profileBtn.text);
        await clickIn(icdp, profileBtn.cx, profileBtn.cy);
        await sleep(3500);
        const after = await collectIframe(icdp);
        const changed = hashText(after.bodyText) !== hashText(cur.bodyText) || JSON.stringify(after.headings) !== JSON.stringify(cur.headings);
        report.notes.push({ targetProfileClick: { clicked: profileBtn.text, changed, headings: after.headings, bodySample: (after.bodyText||"").slice(0,500), nodes: after.nodeCount } });
        if (changed && (after.nodeCount||0) > 200) {
          await dump("ui__app_target_atlas__target_detail_profile__iframe", "app-iframe-substate", "Target Atlas APP Open profile state", after, pcdp, { frame: true, gene: "APP" });
          await dump("ui__app_target_atlas__target_detail_profile", "app-substate", "Target Atlas parent after Open APP profile", await collectPage(pcdp), pcdp, { gene: "APP" });
        }
      }

      // Sub-tabs if any
      for (const label of ["Overview", "Evidence", "Genetics", "Therapeutics", "Pathways", "Expression"]) {
        const latest = await collectIframe(icdp);
        const tab = findBtn(latest.buttons, (b) => b.text === label || b.text.startsWith(label + " "));
        if (!tab) continue;
        console.log("subtab", label);
        await clickIn(icdp, tab.cx, tab.cy);
        await sleep(2000);
        const sub = await collectIframe(icdp);
        if ((sub.nodeCount||0) > 200) {
          const slug = "ui__app_target_atlas__target_detail__" + label.toLowerCase();
          await dump(slug + "__iframe", "app-iframe-substate", "Target Atlas APP detail tab " + label, sub, pcdp, { frame: true, gene: "APP", tab: label });
          await dump(slug, "app-substate", "Target Atlas parent APP detail tab " + label, await collectPage(pcdp), pcdp, { gene: "APP", tab: label });
        }
      }
    } else {
      report.failures.push({ app: "target", error: "detail content not detected", headings: cur?.headings, bodySample: (cur?.bodyText||"").slice(0,400) });
    }
    icdp.close();
  }
  pcdp.close();
}

// ---- MJFF: TMEM175 detail ----
{
  console.log("=== MJFF TMEM175 detail");
  let pcdp = await openPage(MJFF);
  let ready = await attachReady(800, 120000);
  if (!ready) {
    report.failures.push({ app: "mjff", error: "iframe not ready" });
  } else {
    let { icdp, data: cur } = ready;
    cur = await ensure2x2(icdp, cur);
    let detailBtn = findBtn(cur.buttons, (b) => /Open details for TMEM175/i.test(b.text))
      || findBtn(cur.buttons, (b) => /Open TMEM175 details/i.test(b.text))
      || findBtn(cur.buttons, (b) => /Open details for /i.test(b.text))
      || findBtn(cur.buttons, (b) => /Open .+ details/i.test(b.text));
    console.log("mjff detailBtn", detailBtn?.text?.slice(0,120));
    if (!detailBtn) {
      // try gene button TMEM175
      const geneBtn = findBtn(cur.buttons, (b) => b.text === "TMEM175");
      if (geneBtn) {
        await clickIn(icdp, geneBtn.cx, geneBtn.cy);
        await sleep(2500);
        cur = await collectIframe(icdp);
        detailBtn = findBtn(cur.buttons, (b) => /Open details for TMEM175|Open TMEM175|details/i.test(b.text));
      }
    }
    if (!detailBtn) {
      report.failures.push({ app: "mjff", error: "no detail button", sampleButtons: (cur.buttons||[]).slice(0,40).map(b=>b.text) });
    } else {
      await clickIn(icdp, detailBtn.cx, detailBtn.cy);
      await sleep(2000);
      cur = await waitDetail(icdp, "TMEM175");
      // MJFF may use slightly different copy — also accept Details + TMEM175 in body
      const ok = cur && (
        /TMEM175/i.test((cur.headings||[]).join(" ") + (cur.bodyText||"")) &&
        (/Executive Summary|TARGET SUMMARY|Open .+ profile|Details/i.test(cur.bodyText||"") || /TMEM175/i.test((cur.headings||[]).join(" ")))
      );
      if (ok && (cur.nodeCount||0) > 200) {
        await dump("ui__app_mjff_t2t_parkinsons__target_detail__iframe", "app-iframe-substate", "MJFF TMEM175 target detail", cur, pcdp, { frame: true, gene: "TMEM175" });
        await dump("ui__app_mjff_t2t_parkinsons__target_detail", "app-substate", "MJFF parent with TMEM175 target detail", await collectPage(pcdp), pcdp, { gene: "TMEM175" });
        report.notes.push({ mjffDetail: { headings: cur.headings, markers: cur.markers, bodySample: (cur.bodyText||"").slice(0,500) } });

        const profileBtn = findBtn(cur.buttons, (b) => /Open TMEM175 profile|Open .+ profile/i.test(b.text));
        if (profileBtn) {
          await clickIn(icdp, profileBtn.cx, profileBtn.cy);
          await sleep(3500);
          const after = await collectIframe(icdp);
          const changed = hashText(after.bodyText) !== hashText(cur.bodyText);
          report.notes.push({ mjffProfileClick: { clicked: profileBtn.text, changed, headings: after.headings, nodes: after.nodeCount, bodySample: (after.bodyText||"").slice(0,400) } });
          if (changed && (after.nodeCount||0) > 200) {
            await dump("ui__app_mjff_t2t_parkinsons__target_detail_profile__iframe", "app-iframe-substate", "MJFF TMEM175 Open profile", after, pcdp, { frame: true, gene: "TMEM175" });
            await dump("ui__app_mjff_t2t_parkinsons__target_detail_profile", "app-substate", "MJFF parent after Open profile", await collectPage(pcdp), pcdp, { gene: "TMEM175" });
          }
        }
        for (const label of ["Overview", "Evidence", "Genetics", "Therapeutics", "Pathways", "Expression"]) {
          const latest = await collectIframe(icdp);
          const tab = findBtn(latest.buttons, (b) => b.text === label || b.text.startsWith(label + " "));
          if (!tab) continue;
          await clickIn(icdp, tab.cx, tab.cy);
          await sleep(2000);
          const sub = await collectIframe(icdp);
          if ((sub.nodeCount||0) > 200) {
            const slug = "ui__app_mjff_t2t_parkinsons__target_detail__" + label.toLowerCase();
            await dump(slug + "__iframe", "app-iframe-substate", "MJFF TMEM175 detail tab " + label, sub, pcdp, { frame: true, gene: "TMEM175", tab: label });
            await dump(slug, "app-substate", "MJFF parent TMEM175 tab " + label, await collectPage(pcdp), pcdp, { gene: "TMEM175", tab: label });
          }
        }
      } else {
        report.failures.push({ app: "mjff", error: "detail not detected after click", headings: cur?.headings, bodySample: (cur?.bodyText||"").slice(0,500), nodes: cur?.nodeCount });
      }
    }
    icdp.close();
  }
  pcdp.close();
}

writeFileSync(join(OUT, "_target_detail_capture_report.json"), JSON.stringify(report, null, 2), "utf8");
console.log("DONE");
console.log(JSON.stringify(report, null, 2));
process.exit(0);