import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

const ENDPOINT = "http://127.0.0.1:9222";
const OUT = "D:/Bioserver/_ui_capture/pages";
const ORIGIN = "https://biomni.phylo.bio";
const HOME = ORIGIN + "/projects/proj_8c9b116ac5";
const SESS = {
  mjff: { url: HOME + "/tasks/sess_ccfd07a87353", slug: "ui__app_mjff_t2t_parkinsons" },
  target: { url: HOME + "/tasks/sess_c33878a2075a", slug: "ui__app_target_atlas" },
};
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

async function listTargets() {
  return await (await fetch(ENDPOINT + "/json/list")).json();
}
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
function hashText(t) {
  return createHash("sha1").update(String(t || "")).digest("hex").slice(0, 12);
}
function updateIndex(entry) {
  const indexPath = join(OUT, "index.json");
  let idx = { pages: [] };
  try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
  const bySlug = new Map((idx.pages || []).map((x) => [x.slug, x]));
  bySlug.set(entry.slug, entry);
  const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\\.html$/, ""));
  writeFileSync(indexPath, JSON.stringify({
    capturedAt: new Date().toISOString(),
    origin: ORIGIN,
    totalOnDisk: disk.length,
    pages: [...bySlug.values()],
    diskSlugs: disk.sort(),
    note: "biomni apps MJFF + Target Atlas pass5",
  }, null, 2));
}

async function collectIframe(icdp) {
  return await evalJSON(icdp, `(() => {
    try {
      const body = document.body ? (document.body.innerText||"").replace(/\\s+/g," ").trim() : "";
      const markers = [];
      for (const kw of ["MJFF","Parkinson","Atlas","Target","T2T","2\u00d72","2x2","Filter","Resources","disease","Disease","Gene","Variant","Evidence","Rank","Score","Therapies","Welcome","Loading","Search","Compare","Profile","Table","Targets","Overview","Weight","Column","Equal weights","Select a disease","Alzheimer","Cancer"]) {
        if (body.includes(kw) || (document.title||"").includes(kw)) markers.push(kw);
      }
      const buttons = [];
      for (const el of document.querySelectorAll('button,a,[role="button"],[role="tab"],[role="menuitem"],[role="combobox"],[role="option"],label')) {
        const t = (el.innerText||el.getAttribute("aria-label")||"").replace(/\\s+/g," ").trim();
        if (!t || t.length > 120) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        buttons.push({
          text: t.slice(0,120), role: el.getAttribute("role"), tag: el.tagName,
          ariaSelected: el.getAttribute("aria-selected"),
          dataState: el.getAttribute("data-state"),
          cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2),
          x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        });
      }
      const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,[role="heading"]'))
        .map(el => (el.innerText||"").replace(/\\s+/g," ").trim()).filter(Boolean).slice(0,40);
      // streamlit selectboxes etc
      const selects = Array.from(document.querySelectorAll('[data-baseweb="select"],[data-testid="stSelectbox"],div[role="listbox"],input')).slice(0,40).map(el => {
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName,
          testid: el.getAttribute("data-testid")||"",
          role: el.getAttribute("role")||"",
          text: (el.innerText||el.placeholder||"").replace(/\\s+/g," ").trim().slice(0,80),
          cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2),
          w: Math.round(r.width), h: Math.round(r.height),
        };
      }).filter(x => x.w > 10 && x.h > 5);
      return JSON.stringify({
        title: document.title,
        href: location.href,
        html: document.documentElement ? document.documentElement.outerHTML : "<html></html>",
        nodeCount: document.querySelectorAll("*").length,
        classCount: document.querySelectorAll("[class]").length,
        bodyText: body.slice(0, 12000),
        markers, buttons: buttons.slice(0,120), headings, selects,
        loading: /Loading app|Please wait|Spinner/i.test(body) && body.length < 500,
        bodyHash: body.slice(0,2000).length,
      });
    } catch (e) {
      return JSON.stringify({ error: String(e), html:"", nodeCount:0, bodyText:"", markers:[], buttons:[], headings:[], selects:[] });
    }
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
    // iframe rect
    let iframe = null;
    const el = Array.from(document.querySelectorAll('iframe')).find(f => (f.src||'').startsWith('blob:'));
    if (el) {
      const r = el.getBoundingClientRect();
      iframe = { x:r.x, y:r.y, w:r.width, h:r.height, src:(el.src||'').slice(0,80) };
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
      bodyText: body.slice(0, 6000),
      markers, iframe,
    });
  })()`);
}

async function dump(slug, kind, note, data, pngFrom, extra = {}) {
  writeFileSync(join(OUT, slug + ".html"), data.html || "", "utf8");
  if (pngFrom) {
    const shot = await pngFrom.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  }
  updateIndex({
    path: (data.realPath || data.href || "") + "#" + slug,
    realPath: data.realPath || "",
    href: data.href || "",
    slug, title: data.title || "",
    nodeCount: data.nodeCount, classCount: data.classCount,
    stylesheets: data.stylesheets || [], rootVars: data.rootVars || {},
    kind, markers: data.markers || [],
    bodySample: (data.bodyText || "").slice(0, 1200),
    headings: data.headings || [],
    bodyHash: hashText(data.bodyText || ""),
    note, empty: (data.nodeCount || 0) < 50,
    capturedAt: new Date().toISOString(),
    ...extra,
  });
  report.success.push({
    slug, nodes: data.nodeCount, markers: data.markers, headings: data.headings,
    bodyHash: hashText(data.bodyText || ""),
    bodySample: (data.bodyText || "").slice(0, 300),
    buttons: (data.buttons || []).slice(0, 12).map((b) => b.text),
  });
  console.log("DUMP", slug, "nodes=" + data.nodeCount, "hash=" + hashText(data.bodyText || ""));
}

async function clickIn(cdp, x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function clickByText(icdp, texts) {
  return await evalJSON(icdp, `(() => {
    const want = ${JSON.stringify(texts)};
    const els = Array.from(document.querySelectorAll('button,a,[role="button"],[role="tab"],label,div,span,p'));
    for (const t of want) {
      for (const el of els) {
        const own = (el.innerText||"").replace(/\\s+/g," ").trim();
        if (own !== t && !own.startsWith(t)) continue;
        if (own.length > t.length + 30) continue;
        const clickable = el.closest('button,a,[role="button"],[role="tab"],label') || el;
        const r = clickable.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        clickable.click();
        return JSON.stringify({ ok:true, text: own.slice(0,80), x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2) });
      }
    }
    return JSON.stringify({ ok:false, want });
  })()`);
}

async function openSession(url) {
  const pageInfo = await pickPage();
  const pcdp = new CDP(pageInfo.webSocketDebuggerUrl);
  await pcdp.ready;
  await pcdp.send("Page.enable");
  await pcdp.send("Runtime.enable");
  await pcdp.send("Emulation.setDeviceMetricsOverride", {
    width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false,
  });
  await pcdp.send("Page.navigate", { url });
  await sleep(4000);
  return pcdp;
}

async function attachIframe(minNodes = 200, maxMs = 180000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const t = await pickBlobIframe();
    if (!t) { await sleep(1500); continue; }
    const icdp = new CDP(t.webSocketDebuggerUrl);
    try {
      await icdp.ready;
      await icdp.send("Runtime.enable");
      await icdp.send("Page.enable");
      const data = await collectIframe(icdp);
      console.log("iframe", data?.nodeCount, "bodyLen", (data?.bodyText||"").length, "loading", data?.loading, (data?.markers||[]).slice(0,10));
      // reject CSS-only shells (body starts with /* or @font-face)
      const body = data?.bodyText || "";
      const cssShell = body.trimStart().startsWith("/*") || body.trimStart().startsWith("@font-face");
      if (!cssShell && (data?.nodeCount || 0) >= minNodes && body.length > 200 && !data.loading) {
        return { icdp, data, target: t };
      }
      // Target Atlas may show disease picker with fewer nodes
      if (!cssShell && (data?.nodeCount || 0) >= 100 && /Select a disease|Target Atlas|disease menu|Column Weights|2\u00d72/i.test(body) && !/Loading app/i.test(body)) {
        return { icdp, data, target: t };
      }
      icdp.close();
    } catch (e) {
      try { icdp.close(); } catch {}
      console.log("attach err", String(e).slice(0,180));
    }
    await sleep(2500);
  }
  return null;
}

// ---- Target Atlas: wait fully, capture, disease menu, resources ----
{
  console.log("=== TARGET ATLAS full wait");
  const pcdp = await openSession(SESS.target.url);
  const ready = await attachIframe(300, 180000);
  const parent = await collectPage(pcdp);
  await dump("ui__app_target_atlas", "app-detail", "Target Atlas parent shell", parent, pcdp);
  if (!ready) {
    report.failed.push({ key: "target", reason: "iframe_not_ready" });
  } else {
    const { icdp, data } = ready;
    report.notes.push({ key: "target", headings: data.headings, markers: data.markers, buttons: (data.buttons||[]).slice(0,40), selects: data.selects });
    await dump("ui__app_target_atlas__iframe", "app-iframe", "Target Atlas embedded DOM", data, pcdp, { frame: true });

    // try disease select
    let sel = (data.selects || []).find((s) => /select|disease|Disease/i.test(s.text + s.testid + s.role)) || (data.selects || [])[0];
    if (!sel) {
      const byBtn = (data.buttons || []).find((b) => /disease|Select|Choose/i.test(b.text));
      if (byBtn) sel = byBtn;
    }
    if (sel) {
      console.log("click select", sel);
      await clickIn(icdp, sel.cx, sel.cy);
      await sleep(1500);
      let open = await collectIframe(icdp);
      await dump("ui__app_target_atlas__disease_menu__iframe", "app-iframe-substate", "Target Atlas disease menu open", open, pcdp, { frame: true });
      // pick first option-like
      const opt = (open.buttons || []).find((b) => b.role === "option" || /Parkinson|Alzheimer|Cancer|Diabetes|Disease/i.test(b.text));
      if (opt) {
        console.log("pick disease", opt.text);
        await clickIn(icdp, opt.cx, opt.cy);
        await sleep(4000);
        open = await collectIframe(icdp);
        await dump("ui__app_target_atlas__disease_selected__iframe", "app-iframe-substate", "Target Atlas after disease: " + opt.text, open, pcdp, { frame: true });
        const parent2 = await collectPage(pcdp);
        await dump("ui__app_target_atlas__disease_selected", "app-substate", "parent after disease selected", parent2, pcdp);
      }
    }

    // Resources
    const resClick = await clickByText(icdp, ["Resources", "Visit the Resources page", "Browse"]);
    console.log("resources click", resClick);
    if (resClick?.ok) {
      await sleep(3000);
      const resData = await collectIframe(icdp);
      await dump("ui__app_target_atlas__resources__iframe", "app-iframe-substate", "Target Atlas Resources", resData, pcdp, { frame: true });
    }

    // 2x2 / column weights if present after disease
    const again = await collectIframe(icdp);
    for (const label of ["2×2 View", "2x2 View", "Column Weights"]) {
      const b = (again.buttons || []).find((x) => x.text === label || x.text.includes(label));
      if (!b) continue;
      const before = hashText((await collectIframe(icdp)).bodyText);
      await clickIn(icdp, b.cx, b.cy);
      await sleep(2500);
      const afterData = await collectIframe(icdp);
      const after = hashText(afterData.bodyText);
      console.log("toggle", label, before, after, before !== after);
      const suffix = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
      if (before !== after || label.includes("2")) {
        await dump("ui__app_target_atlas__" + suffix + "__iframe", "app-iframe-substate", "Target Atlas " + label, afterData, pcdp, { frame: true });
        const parent3 = await collectPage(pcdp);
        await dump("ui__app_target_atlas__" + suffix, "app-substate", "parent " + label, parent3, pcdp);
      }
    }
    icdp.close();
  }
  pcdp.close();
}

// ---- MJFF: ensure distinct 2x2 + target profile ----
{
  console.log("=== MJFF substates refine");
  const pcdp = await openSession(SESS.mjff.url);
  const ready = await attachIframe(1000, 90000);
  if (!ready) {
    report.failed.push({ key: "mjff", reason: "iframe_not_ready" });
    pcdp.close();
  } else {
    const { icdp, data } = ready;
    // re-dump main iframe if needed
    await dump("ui__app_mjff_t2t_parkinsons__iframe", "app-iframe", "MJFF atlas iframe main", data, pcdp, { frame: true });
    const parent = await collectPage(pcdp);
    await dump("ui__app_mjff_t2t_parkinsons", "app-detail", "MJFF parent shell", parent, pcdp);

    // 2x2 view - click and verify hash change
    {
      const before = await collectIframe(icdp);
      const bh = hashText(before.bodyText);
      let clicked = await clickByText(icdp, ["2×2 View", "2x2 View"]);
      if (!clicked?.ok) {
        const b = (before.buttons || []).find((x) => /2\u00d72|2x2/i.test(x.text));
        if (b) { await clickIn(icdp, b.cx, b.cy); clicked = { ok: true, text: b.text }; }
      }
      console.log("2x2 click", clicked);
      await sleep(3000);
      const after = await collectIframe(icdp);
      console.log("2x2 hash", bh, hashText(after.bodyText), "markers", after.markers);
      await dump("ui__app_mjff_t2t_parkinsons__2x2_view__iframe", "app-iframe-substate", "MJFF 2x2 View iframe", after, pcdp, { frame: true });
      const parent2 = await collectPage(pcdp);
      await dump("ui__app_mjff_t2t_parkinsons__2x2_view", "app-substate", "MJFF 2x2 View parent", parent2, pcdp);
    }

    // Column Weights panel
    {
      const before = await collectIframe(icdp);
      let clicked = await clickByText(icdp, ["Column Weights"]);
      if (!clicked?.ok) {
        const b = (before.buttons || []).find((x) => /Column Weights/i.test(x.text));
        if (b) { await clickIn(icdp, b.cx, b.cy); clicked = { ok: true }; }
      }
      console.log("weights click", clicked);
      await sleep(2500);
      const after = await collectIframe(icdp);
      await dump("ui__app_mjff_t2t_parkinsons__column_weights__iframe", "app-iframe-substate", "MJFF Column Weights iframe", after, pcdp, { frame: true });
      const parent2 = await collectPage(pcdp);
      await dump("ui__app_mjff_t2t_parkinsons__column_weights", "app-substate", "MJFF Column Weights parent", parent2, pcdp);
    }

    // Open a target gene profile
    {
      const before = await collectIframe(icdp);
      const gene = (before.buttons || []).find((x) => /^(TMEM175|OGA|NOD2|USP30|GPNMB|MAPT)$/.test(x.text));
      if (gene) {
        console.log("open gene", gene.text);
        await clickIn(icdp, gene.cx, gene.cy);
        await sleep(3500);
        const after = await collectIframe(icdp);
        await dump("ui__app_mjff_t2t_parkinsons__target_profile__iframe", "app-iframe-substate", "MJFF target profile " + gene.text, after, pcdp, { frame: true, gene: gene.text });
        const parent2 = await collectPage(pcdp);
        await dump("ui__app_mjff_t2t_parkinsons__target_profile", "app-substate", "MJFF parent target profile " + gene.text, parent2, pcdp);
      } else {
        report.notes.push({ mjffGeneMissing: true, sampleButtons: (before.buttons||[]).slice(0,20).map(b=>b.text) });
      }
    }
    icdp.close();
    pcdp.close();
  }
}

writeFileSync(join(OUT, "_apps_capture_report5.json"), JSON.stringify(report, null, 2), "utf8");
console.log("DONE");
console.log(JSON.stringify({
  success: report.success.map(s => ({ slug:s.slug, nodes:s.nodes, hash:s.bodyHash, headings:s.headings, markers:s.markers, buttons:s.buttons, bodySample:(s.bodySample||"").slice(0,160) })),
  failed: report.failed,
  notes: report.notes,
}, null, 2));
process.exit(0);
