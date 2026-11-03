import { writeFileSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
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
const report = { success: [], failed: [], notes: [] };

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

async function listTargets() { return await (await fetch(ENDPOINT + "/json/list")).json(); }
async function pickPage() {
  const list = await listTargets();
  const p = list.find((t) => t.type === "page" && (t.url || "").includes("biomni.phylo.bio"));
  if (!p) throw new Error("no page");
  return p;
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
  // prune near-duplicate / misleading slugs
  for (const bad of [
    "ui__app_mjff_t2t_parkinsons__targets_to_therapies_t2t",
    "ui__app_mjff_t2t_parkinsons__targets_to_therapies_t2t__iframe",
    "ui__app_mjff_t2t_parkinsons__equal_weights",
    "ui__app_mjff_t2t_parkinsons__equal_weights__iframe",
    "ui__app_mjff_t2t_parkinsons__2_2_view",
    "ui__app_mjff_t2t_parkinsons__2_2_view__iframe",
  ]) bySlug.delete(bad);
  const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\\.html$/, ""));
  writeFileSync(indexPath, JSON.stringify({
    capturedAt: new Date().toISOString(),
    origin: ORIGIN,
    totalOnDisk: disk.length,
    pages: [...bySlug.values()],
    diskSlugs: disk.sort(),
    note: "biomni apps MJFF + Target Atlas pass6",
  }, null, 2));
}

async function collectIframe(icdp) {
  return await evalJSON(icdp, `(() => {
    const body = document.body ? (document.body.innerText||"").replace(/\\s+/g," ").trim() : "";
    const markers = [];
    for (const kw of ["MJFF","Parkinson","Atlas","Target","T2T","2\u00d72","Filter","Resources","disease","Disease","Gene","Variant","Evidence","Rank","Score","Therapies","Loading","Search","Profile","Targets","Weight","Column","Equal weights","Dashboard","Swap axes","Details","Select"]) {
      if (body.includes(kw)) markers.push(kw);
    }
    const buttons = [];
    for (const el of document.querySelectorAll('button,a,[role="button"],[role="tab"],[role="menuitem"],[role="combobox"],[role="option"]')) {
      const t = (el.innerText||el.getAttribute("aria-label")||"").replace(/\\s+/g," ").trim();
      if (!t || t.length > 160) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      buttons.push({ text: t.slice(0,160), role: el.getAttribute("role"), cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2), w: Math.round(r.width), h: Math.round(r.height) });
    }
    const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,[role="heading"]')).map(el => (el.innerText||"").replace(/\\s+/g," ").trim()).filter(Boolean).slice(0,40);
    return JSON.stringify({
      title: document.title, href: location.href,
      html: document.documentElement.outerHTML,
      nodeCount: document.querySelectorAll("*").length,
      classCount: document.querySelectorAll("[class]").length,
      bodyText: body.slice(0, 12000), markers, buttons: buttons.slice(0,120), headings,
      loadingEvidence: /Loading target evidence/i.test(body),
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
    for (const kw of ["MJFF","Parkinson","Atlas","Target Atlas","T2T","beta","2\u00d72","Filter","Welcome","Therapies","Resources","disease"]) {
      if (body.includes(kw)) markers.push(kw);
    }
    return JSON.stringify({
      title: document.title,
      realPath: location.pathname + location.search + location.hash,
      href: location.href,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute("href")).filter(Boolean),
      rootVars,
      nodeCount: document.querySelectorAll("*").length,
      classCount: document.querySelectorAll("[class]").length,
      bodyText: body.slice(0, 6000), markers,
    });
  })()`);
}

async function dump(slug, kind, note, data, pngFrom, extra = {}) {
  writeFileSync(join(OUT, slug + ".html"), data.html || "", "utf8");
  const shot = await pngFrom.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  updateIndex({
    path: (data.realPath || data.href || "") + "#" + slug,
    realPath: data.realPath || "", href: data.href || "",
    slug, title: data.title || "",
    nodeCount: data.nodeCount, classCount: data.classCount,
    stylesheets: data.stylesheets || [], rootVars: data.rootVars || {},
    kind, markers: data.markers || [], headings: data.headings || [],
    bodySample: (data.bodyText || "").slice(0, 1200),
    bodyHash: hashText(data.bodyText || ""),
    note, empty: (data.nodeCount || 0) < 50,
    capturedAt: new Date().toISOString(), ...extra,
  });
  report.success.push({ slug, nodes: data.nodeCount, hash: hashText(data.bodyText||""), markers: data.markers, headings: data.headings, bodySample: (data.bodyText||"").slice(0,250), buttons: (data.buttons||[]).slice(0,10).map(b=>b.text) });
  console.log("DUMP", slug, data.nodeCount, hashText(data.bodyText||""));
}

async function clickIn(cdp, x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function clickExact(icdp, text) {
  return await evalJSON(icdp, `(() => {
    const want = ${JSON.stringify(text)};
    const els = Array.from(document.querySelectorAll('button,a,[role="button"],[role="tab"]'));
    for (const el of els) {
      const own = (el.innerText||el.getAttribute("aria-label")||"").replace(/\\s+/g," ").trim();
      if (own !== want) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      el.click();
      return JSON.stringify({ ok:true, text: own, cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2) });
    }
    // fallback: aria-label includes
    for (const el of els) {
      const own = (el.getAttribute("aria-label")||"").replace(/\\s+/g," ").trim();
      if (!own.includes(want)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      el.click();
      return JSON.stringify({ ok:true, text: own.slice(0,120), cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2), via:"aria" });
    }
    return JSON.stringify({ ok:false, want });
  })()`);
}

async function openPage(url) {
  const pageInfo = await pickPage();
  const pcdp = new CDP(pageInfo.webSocketDebuggerUrl);
  await pcdp.ready;
  await pcdp.send("Page.enable");
  await pcdp.send("Runtime.enable");
  await pcdp.send("Emulation.setDeviceMetricsOverride", { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false });
  await pcdp.send("Page.navigate", { url });
  await sleep(4000);
  return pcdp;
}

async function attachIframe({ minNodes = 200, maxMs = 180000, acceptLoadingEvidence = false } = {}) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < maxMs) {
    const t = await pickBlobIframe();
    if (!t) { await sleep(1500); continue; }
    const icdp = new CDP(t.webSocketDebuggerUrl);
    try {
      await icdp.ready;
      await icdp.send("Runtime.enable");
      await icdp.send("Page.enable");
      const data = await collectIframe(icdp);
      last = data;
      const body = data?.bodyText || "";
      const cssShell = body.trimStart().startsWith("/*") || body.trimStart().startsWith("@font-face");
      console.log("iframe", data?.nodeCount, "len", body.length, "loadingEv", data?.loadingEvidence, (data?.markers||[]).slice(0,8));
      if (cssShell) { icdp.close(); await sleep(2000); continue; }
      if (data.loadingEvidence && !acceptLoadingEvidence) {
        // keep waiting
        icdp.close();
        await sleep(3000);
        continue;
      }
      if ((data.nodeCount || 0) >= minNodes && body.length > 80) return { icdp, data };
      icdp.close();
    } catch (e) {
      try { icdp.close(); } catch {}
      console.log("attach", String(e).slice(0,160));
    }
    await sleep(2500);
  }
  return last ? { icdp: null, data: last, timedOut: true } : null;
}

// prune bad files
for (const bad of [
  "ui__app_mjff_t2t_parkinsons__targets_to_therapies_t2t",
  "ui__app_mjff_t2t_parkinsons__targets_to_therapies_t2t__iframe",
  "ui__app_mjff_t2t_parkinsons__equal_weights",
  "ui__app_mjff_t2t_parkinsons__equal_weights__iframe",
  "ui__app_mjff_t2t_parkinsons__2_2_view",
  "ui__app_mjff_t2t_parkinsons__2_2_view__iframe",
]) {
  for (const ext of [".html", ".png"]) {
    try { unlinkSync(join(OUT, bad + ext)); console.log("rm", bad + ext); } catch {}
  }
}

// MJFF: dashboard table, column weights, target profile
{
  console.log("=== MJFF refine");
  const pcdp = await openPage(MJFF);
  const ready = await attachIframe({ minNodes: 1000, maxMs: 120000 });
  if (!ready?.icdp) {
    report.failed.push({ key: "mjff", reason: "no iframe" });
  } else {
    const { icdp } = ready;
    // ensure Dashboard (table) view
    let cur = await collectIframe(icdp);
    let c = await clickExact(icdp, "Dashboard");
    if (!c?.ok) c = await clickExact(icdp, "Column Weights"); // may toggle
    console.log("to dashboard/table", c);
    await sleep(2500);
    // if still on 2x2 (has Swap axes), click Dashboard again or leave 2x2
    cur = await collectIframe(icdp);
    if ((cur.buttons || []).some((b) => b.text === "Swap axes" || b.text === "Dashboard")) {
      const d = await clickExact(icdp, "Dashboard");
      console.log("dashboard", d);
      await sleep(2500);
      cur = await collectIframe(icdp);
    }
    // Main table dump already exists; refresh iframe main if on table (has gene short names)
    if ((cur.buttons || []).some((b) => b.text === "TMEM175")) {
      await dump("ui__app_mjff_t2t_parkinsons__iframe", "app-iframe", "MJFF main table/ranking view", cur, pcdp, { frame: true });
    }

    // Column Weights exact
    c = await clickExact(icdp, "Column Weights");
    console.log("column weights", c);
    await sleep(2500);
    cur = await collectIframe(icdp);
    await dump("ui__app_mjff_t2t_parkinsons__column_weights__iframe", "app-iframe-substate", "MJFF Column Weights panel", cur, pcdp, { frame: true });
    await dump("ui__app_mjff_t2t_parkinsons__column_weights", "app-substate", "MJFF parent during Column Weights", await collectPage(pcdp), pcdp);

    // Back to dashboard / table then open TMEM175 details
    c = await clickExact(icdp, "Dashboard");
    if (!c?.ok) {
      // maybe already table; try 2x2 then open details from there
    }
    await sleep(1500);
    cur = await collectIframe(icdp);
    // Prefer Open details for TMEM175 from 2x2, or gene button
    let geneClick = await clickExact(icdp, "Open details for TMEM175: Expert Rank 1, DA Expr. 59.23, therapeutic direction Activate");
    if (!geneClick?.ok) {
      // go 2x2 first
      await clickExact(icdp, "2×2 View");
      await sleep(2500);
      geneClick = await clickExact(icdp, "Open details for TMEM175: Expert Rank 1, DA Expr. 59.23, therapeutic direction Activate");
    }
    if (!geneClick?.ok) {
      geneClick = await clickExact(icdp, "TMEM175");
    }
    console.log("gene", geneClick);
    await sleep(3500);
    cur = await collectIframe(icdp);
    await dump("ui__app_mjff_t2t_parkinsons__target_profile__iframe", "app-iframe-substate", "MJFF target profile TMEM175", cur, pcdp, { frame: true, gene: "TMEM175" });
    await dump("ui__app_mjff_t2t_parkinsons__target_profile", "app-substate", "MJFF parent target profile", await collectPage(pcdp), pcdp);

    // ensure 2x2 dump still good
    await clickExact(icdp, "2×2 View");
    await sleep(2500);
    cur = await collectIframe(icdp);
    if ((cur.buttons || []).some((b) => /Swap axes/i.test(b.text))) {
      await dump("ui__app_mjff_t2t_parkinsons__2x2_view__iframe", "app-iframe-substate", "MJFF 2x2 View", cur, pcdp, { frame: true });
      await dump("ui__app_mjff_t2t_parkinsons__2x2_view", "app-substate", "MJFF parent 2x2", await collectPage(pcdp), pcdp);
    }

    icdp.close();
  }
  pcdp.close();
}

// Target Atlas: long wait for evidence load; if stuck, reload once
{
  console.log("=== TARGET ATLAS long wait");
  let pcdp = await openPage(TARGET);
  let ready = await attachIframe({ minNodes: 300, maxMs: 120000, acceptLoadingEvidence: false });
  if (!ready?.icdp) {
    console.log("reload target session once");
    await pcdp.send("Page.reload", { ignoreCache: true });
    await sleep(5000);
    ready = await attachIframe({ minNodes: 300, maxMs: 180000, acceptLoadingEvidence: false });
  }
  if (!ready?.icdp) {
    // accept loading state as best effort
    ready = await attachIframe({ minNodes: 100, maxMs: 30000, acceptLoadingEvidence: true });
    report.notes.push({ target: "still_loading_or_partial", data: ready?.data ? { nodes: ready.data.nodeCount, body: (ready.data.bodyText||"").slice(0,300), markers: ready.data.markers } : null });
  }
  await dump("ui__app_target_atlas", "app-detail", "Target Atlas parent shell", await collectPage(pcdp), pcdp);
  if (ready?.icdp) {
    const { icdp, data } = ready;
    await dump("ui__app_target_atlas__iframe", "app-iframe", data.loadingEvidence ? "Target Atlas iframe still loading evidence" : "Target Atlas iframe loaded", data, pcdp, { frame: true, loadingEvidence: !!data.loadingEvidence });
    report.notes.push({ targetButtons: (data.buttons||[]).slice(0,40), headings: data.headings, markers: data.markers });

    // if loaded, try disease / 2x2 / resources
    if (!data.loadingEvidence) {
      for (const label of ["Column Weights", "2×2 View", "Resources", "Dashboard"]) {
        const c = await clickExact(icdp, label);
        if (!c?.ok) continue;
        console.log("target click", label, c);
        await sleep(2500);
        const after = await collectIframe(icdp);
        const suffix = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
        await dump("ui__app_target_atlas__" + suffix + "__iframe", "app-iframe-substate", "Target Atlas " + label, after, pcdp, { frame: true });
        await dump("ui__app_target_atlas__" + suffix, "app-substate", "Target Atlas parent " + label, await collectPage(pcdp), pcdp);
      }
    }
    icdp.close();
  } else {
    report.failed.push({ key: "target", reason: "iframe_unavailable" });
  }
  pcdp.close();
}

writeFileSync(join(OUT, "_apps_capture_report6.json"), JSON.stringify(report, null, 2), "utf8");
console.log("DONE");
console.log(JSON.stringify({ success: report.success.map(s=>({slug:s.slug,nodes:s.nodes,hash:s.hash,headings:s.headings,markers:s.markers,buttons:s.buttons,bodySample:(s.bodySample||"").slice(0,180)})), failed: report.failed, notes: report.notes }, null, 2));
process.exit(0);
