import { writeFileSync, readFileSync, readdirSync, renameSync, existsSync, unlinkSync } from "node:fs";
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
const report = { success: [], notes: [] };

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
  // rename alias cleanup
  bySlug.delete("ui__app_target_atlas__2_2_view");
  bySlug.delete("ui__app_target_atlas__2_2_view__iframe");
  const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\\.html$/, ""));
  writeFileSync(indexPath, JSON.stringify({
    capturedAt: new Date().toISOString(), origin: ORIGIN, totalOnDisk: disk.length,
    pages: [...bySlug.values()], diskSlugs: disk.sort(),
    note: "biomni apps MJFF + Target Atlas final",
  }, null, 2));
}

async function collectIframe(icdp) {
  return await evalJSON(icdp, `(() => {
    const body = document.body ? (document.body.innerText||"").replace(/\\s+/g," ").trim() : "";
    const markers = [];
    for (const kw of ["MJFF","Parkinson","Atlas","Target","T2T","2\u00d72","Disease","Gene","Evidence","Rank","Score","Therapies","Details","Dashboard","Swap axes","Alzheimer","APP","TMEM175","Column","Weight"]) {
      if (body.includes(kw)) markers.push(kw);
    }
    const buttons = [];
    for (const el of document.querySelectorAll('button,a,[role="button"]')) {
      const t = (el.innerText||el.getAttribute("aria-label")||"").replace(/\\s+/g," ").trim();
      if (!t || t.length > 180) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      buttons.push({ text: t.slice(0,180), cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2), w: Math.round(r.width), h: Math.round(r.height) });
    }
    const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,[role="heading"]')).map(el => (el.innerText||"").replace(/\\s+/g," ").trim()).filter(Boolean).slice(0,40);
    return JSON.stringify({
      title: document.title, href: location.href, html: document.documentElement.outerHTML,
      nodeCount: document.querySelectorAll("*").length, classCount: document.querySelectorAll("[class]").length,
      bodyText: body.slice(0, 12000), markers, buttons: buttons.slice(0,120), headings,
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
    for (const kw of ["MJFF","Parkinson","Atlas","Target Atlas","T2T","beta","2\u00d72","Filter","Welcome","Therapies","disease","Alzheimer"]) {
      if (body.includes(kw)) markers.push(kw);
    }
    return JSON.stringify({
      title: document.title, realPath: location.pathname + location.search + location.hash, href: location.href,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute("href")).filter(Boolean),
      rootVars, nodeCount: document.querySelectorAll("*").length, classCount: document.querySelectorAll("[class]").length,
      bodyText: body.slice(0, 6000), markers,
    });
  })()`);
}
async function dump(slug, kind, note, data, pngFrom, extra = {}) {
  writeFileSync(join(OUT, slug + ".html"), data.html || "", "utf8");
  const shot = await pngFrom.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  updateIndex({
    path: (data.realPath || data.href || "") + "#" + slug, realPath: data.realPath || "", href: data.href || "",
    slug, title: data.title || "", nodeCount: data.nodeCount, classCount: data.classCount,
    stylesheets: data.stylesheets || [], rootVars: data.rootVars || {},
    kind, markers: data.markers || [], headings: data.headings || [],
    bodySample: (data.bodyText || "").slice(0, 1200), bodyHash: hashText(data.bodyText || ""),
    note, empty: (data.nodeCount || 0) < 50, capturedAt: new Date().toISOString(), ...extra,
  });
  report.success.push({ slug, nodes: data.nodeCount, hash: hashText(data.bodyText||""), headings: data.headings, markers: data.markers, bodySample: (data.bodyText||"").slice(0,220) });
  console.log("DUMP", slug, data.nodeCount, hashText(data.bodyText||""));
}
async function clickIn(cdp, x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
async function openPage(url) {
  const pageInfo = await pickPage();
  const pcdp = new CDP(pageInfo.webSocketDebuggerUrl);
  await pcdp.ready;
  await pcdp.send("Page.enable"); await pcdp.send("Runtime.enable");
  await pcdp.send("Emulation.setDeviceMetricsOverride", { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false });
  await pcdp.send("Page.navigate", { url });
  await sleep(4000);
  return pcdp;
}
async function attachReady(minNodes = 1000, maxMs = 120000) {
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
      if ((data?.nodeCount || 0) >= minNodes && body.length > 200 && !body.trimStart().startsWith("/*") && !/Loading target evidence/i.test(body)) {
        return { icdp, data };
      }
      icdp.close();
    } catch { try { icdp.close(); } catch {} }
    await sleep(2500);
  }
  return null;
}

// rename target 2_2_view -> 2x2_view if present
for (const [from, to] of [
  ["ui__app_target_atlas__2_2_view", "ui__app_target_atlas__2x2_view"],
  ["ui__app_target_atlas__2_2_view__iframe", "ui__app_target_atlas__2x2_view__iframe"],
]) {
  for (const ext of [".html", ".png"]) {
    const a = join(OUT, from + ext), b = join(OUT, to + ext);
    if (existsSync(a)) {
      if (existsSync(b)) unlinkSync(a); else { renameSync(a, b); console.log("renamed", from + ext); }
    }
  }
}

// MJFF open details via coordinate click
{
  console.log("=== MJFF profile");
  const pcdp = await openPage(MJFF);
  const ready = await attachReady(1000, 90000);
  if (ready) {
    const { icdp } = ready;
    // ensure 2x2
    let cur = await collectIframe(icdp);
    const hasSwap = (cur.buttons || []).some((b) => b.text === "Swap axes");
    if (!hasSwap) {
      const b = (cur.buttons || []).find((x) => x.text === "2×2 View");
      if (b) { await clickIn(icdp, b.cx, b.cy); await sleep(2500); cur = await collectIframe(icdp); }
    }
    const detailBtn = (cur.buttons || []).find((b) => b.text.startsWith("Open details for TMEM175"));
    console.log("detailBtn", detailBtn?.text?.slice(0,80), detailBtn?.cx, detailBtn?.cy);
    if (detailBtn) {
      await clickIn(icdp, detailBtn.cx, detailBtn.cy);
      await sleep(3500);
      const after = await collectIframe(icdp);
      report.notes.push({ mjffProfile: { headings: after.headings, markers: after.markers, bodySample: (after.bodyText||"").slice(0,400), hash: hashText(after.bodyText) } });
      await dump("ui__app_mjff_t2t_parkinsons__target_profile__iframe", "app-iframe-substate", "MJFF TMEM175 details panel", after, pcdp, { frame: true, gene: "TMEM175" });
      await dump("ui__app_mjff_t2t_parkinsons__target_profile", "app-substate", "MJFF parent with TMEM175 details", await collectPage(pcdp), pcdp);
    }
    // refresh parent+main iframe
    await dump("ui__app_mjff_t2t_parkinsons", "app-detail", "MJFF parent shell", await collectPage(pcdp), pcdp);
    icdp.close();
  }
  pcdp.close();
}

// Target Atlas open APP details
{
  console.log("=== TARGET profile");
  const pcdp = await openPage(TARGET);
  const ready = await attachReady(1000, 120000);
  if (ready) {
    const { icdp } = ready;
    let cur = await collectIframe(icdp);
    // go 2x2 for open details buttons
    if (!(cur.buttons || []).some((b) => b.text.startsWith("Open APP"))) {
      const b = (cur.buttons || []).find((x) => x.text === "2×2 View");
      if (b) { await clickIn(icdp, b.cx, b.cy); await sleep(2500); cur = await collectIframe(icdp); }
    }
    // dump 2x2 under consistent name
    if ((cur.buttons || []).some((b) => b.text === "Swap axes" || /Open APP/i.test(b.text))) {
      await dump("ui__app_target_atlas__2x2_view__iframe", "app-iframe-substate", "Target Atlas 2x2 View", cur, pcdp, { frame: true });
      await dump("ui__app_target_atlas__2x2_view", "app-substate", "Target Atlas parent 2x2", await collectPage(pcdp), pcdp);
    }
    const detailBtn = (cur.buttons || []).find((b) => b.text.startsWith("Open APP details"));
    console.log("APP detail", detailBtn?.text?.slice(0,100));
    if (detailBtn) {
      await clickIn(icdp, detailBtn.cx, detailBtn.cy);
      await sleep(3500);
      const after = await collectIframe(icdp);
      report.notes.push({ targetProfile: { headings: after.headings, markers: after.markers, bodySample: (after.bodyText||"").slice(0,400), hash: hashText(after.bodyText) } });
      await dump("ui__app_target_atlas__target_profile__iframe", "app-iframe-substate", "Target Atlas APP details", after, pcdp, { frame: true, gene: "APP" });
      await dump("ui__app_target_atlas__target_profile", "app-substate", "Target Atlas parent APP details", await collectPage(pcdp), pcdp);
    }
    // ensure main iframe/dashboard
    const dash = (await collectIframe(icdp));
    const dbtn = (dash.buttons || []).find((b) => b.text === "Dashboard");
    if (dbtn) { await clickIn(icdp, dbtn.cx, dbtn.cy); await sleep(2500); }
    const main = await collectIframe(icdp);
    await dump("ui__app_target_atlas__iframe", "app-iframe", "Target Atlas main dashboard (Alzheimer's)", main, pcdp, { frame: true });
    await dump("ui__app_target_atlas", "app-detail", "Target Atlas parent shell", await collectPage(pcdp), pcdp);
    icdp.close();
  }
  pcdp.close();
}

writeFileSync(join(OUT, "_apps_capture_report7.json"), JSON.stringify(report, null, 2), "utf8");
const apps = readdirSync(OUT).filter((f) => f.startsWith("ui__app_") && (f.endsWith(".html") || f.endsWith(".png"))).sort();
console.log("FILES", apps.join("\\n"));
console.log("DONE", JSON.stringify(report, null, 2));
process.exit(0);
