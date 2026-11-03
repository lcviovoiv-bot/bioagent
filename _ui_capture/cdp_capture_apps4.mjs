import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const OUT = "D:/Bioserver/_ui_capture/pages";
const ORIGIN = "https://biomni.phylo.bio";
const HOME = ORIGIN + "/projects/proj_8c9b116ac5";
const SESS = {
  mjff: { url: HOME + "/tasks/sess_ccfd07a87353", slug: "ui__app_mjff_t2t_parkinsons", label: "MJFF T2T Parkinson's Atlas" },
  target: { url: HOME + "/tasks/sess_c33878a2075a", slug: "ui__app_target_atlas", label: "Target Atlas (beta)" },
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

function updateIndex(entry) {
  const indexPath = join(OUT, "index.json");
  let idx = { pages: [] };
  try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
  const bySlug = new Map((idx.pages || []).map((x) => [x.slug, x]));
  bySlug.set(entry.slug, entry);
  for (const bad of [
    "ui__app_mjff_t2t_parkinsons__explore_a_geo_dataset",
    "ui__app_mjff_t2t_parkinsons__published_results_new",
    "ui__app_target_atlas__explore_a_geo_dataset",
    "ui__app_target_atlas__published_results_new",
  ]) bySlug.delete(bad);
  const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\\.html$/, ""));
  writeFileSync(indexPath, JSON.stringify({
    capturedAt: new Date().toISOString(),
    origin: ORIGIN,
    totalOnDisk: disk.length,
    pages: [...bySlug.values()],
    diskSlugs: disk.sort(),
    note: "biomni apps MJFF + Target Atlas (iframe target)",
  }, null, 2));
}

async function collectPage(cdp) {
  return await evalJSON(cdp, `(() => {
    const s = getComputedStyle(document.documentElement);
    const pick = ["background","foreground","primary","sidebar","radius","font-sans","link"];
    const rootVars = {};
    for (const k of pick) rootVars[k] = s.getPropertyValue("--" + k).trim();
    const body = (document.body.innerText||"").replace(/\\s+/g," ").trim();
    const markers = [];
    for (const kw of ["MJFF","Parkinson","Atlas","Target Atlas","T2T","beta","2\u00d72","Filter","Welcome","Therapies","Resources","disease","Loading app"]) {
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
      bodyText: body.slice(0, 6000),
      markers,
    });
  })()`);
}

async function collectIframe(icdp) {
  return await evalJSON(icdp, `(() => {
    try {
      const body = document.body ? (document.body.innerText||"").replace(/\\s+/g," ").trim() : "";
      const markers = [];
      for (const kw of ["MJFF","Parkinson","Atlas","Target","T2T","2\u00d72","2x2","Filter","Resources","disease","Disease","Gene","Variant","Evidence","Rank","Score","Therapies","Welcome","Loading","Search","Compare","Profile","Table","Targets","Overview","Weight","Column"]) {
        if (body.includes(kw) || (document.title||"").includes(kw)) markers.push(kw);
      }
      const buttons = [];
      for (const el of document.querySelectorAll('button,a,[role="button"],[role="tab"],[role="menuitem"],[role="combobox"],[role="option"]')) {
        const t = (el.innerText||el.getAttribute("aria-label")||"").replace(/\\s+/g," ").trim();
        if (!t || t.length > 100) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        buttons.push({
          text: t.slice(0,100), role: el.getAttribute("role"),
          ariaSelected: el.getAttribute("aria-selected"),
          dataState: el.getAttribute("data-state"),
          cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2),
          x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        });
      }
      const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,[role="heading"]'))
        .map(el => (el.innerText||"").replace(/\\s+/g," ").trim()).filter(Boolean).slice(0,40);
      const inputs = Array.from(document.querySelectorAll('input,select')).map(el => ({
        type: el.tagName + (el.type?(":"+el.type):""),
        placeholder: el.placeholder||"",
        ariaLabel: el.getAttribute("aria-label")||"",
        value: (el.value||"").slice(0,60),
      })).slice(0,30);
      return JSON.stringify({
        title: document.title,
        href: location.href,
        html: document.documentElement ? document.documentElement.outerHTML : "<html></html>",
        nodeCount: document.querySelectorAll("*").length,
        classCount: document.querySelectorAll("[class]").length,
        bodyText: body.slice(0, 10000),
        markers, buttons: buttons.slice(0,100), headings, inputs,
        loading: /^\\s*Loading/i.test(body) || (body.includes("Loading") && body.length < 120),
      });
    } catch (e) {
      return JSON.stringify({ error: String(e), html:"", nodeCount:0, bodyText:"", markers:[], buttons:[], headings:[], inputs:[] });
    }
  })()`);
}

async function dump(slug, kind, note, data, { pngFrom, extra = {} } = {}) {
  writeFileSync(join(OUT, slug + ".html"), data.html || "", "utf8");
  if (pngFrom) {
    const shot = await pngFrom.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  }
  const entry = {
    path: (data.realPath || data.href || "") + "#" + slug,
    realPath: data.realPath || "",
    href: data.href || "",
    slug, title: data.title || "",
    nodeCount: data.nodeCount, classCount: data.classCount,
    stylesheets: data.stylesheets || [], rootVars: data.rootVars || {},
    kind, markers: data.markers || [],
    bodySample: (data.bodyText || "").slice(0, 1200),
    headings: data.headings || [],
    note, empty: (data.nodeCount || 0) < 50,
    capturedAt: new Date().toISOString(),
    ...extra,
  };
  updateIndex(entry);
  report.success.push({
    slug, nodes: data.nodeCount, markers: data.markers, headings: data.headings,
    bodySample: (data.bodyText || "").slice(0, 400),
    buttons: (data.buttons || []).slice(0, 15).map((b) => b.text),
  });
  console.log("DUMP", slug, "nodes=" + data.nodeCount);
}

async function clickIn(cdp, x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function waitIframeReady(maxMs = 120000) {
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
      const n = data?.nodeCount || 0;
      const body = data?.bodyText || "";
      console.log("iframe ready check", n, body.length, data?.loading, (data?.markers||[]).slice(0,8));
      if (n >= 80 && body.length > 100 && !data.loading) return { icdp, target: t, data };
      if (n >= 200 && !data.loading) return { icdp, target: t, data };
      icdp.close();
    } catch (e) {
      try { icdp.close(); } catch {}
      console.log("iframe connect err", String(e).slice(0,200));
    }
    await sleep(2000);
  }
  return null;
}

async function captureOne(key) {
  const cfg = SESS[key];
  console.log("===", key, cfg.url);
  const pageInfo = await pickPage();
  const pcdp = new CDP(pageInfo.webSocketDebuggerUrl);
  await pcdp.ready;
  await pcdp.send("Page.enable");
  await pcdp.send("Runtime.enable");
  await pcdp.send("Emulation.setDeviceMetricsOverride", {
    width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false,
  });
  await pcdp.send("Page.navigate", { url: cfg.url });
  await sleep(4000);

  const ready = await waitIframeReady(120000);
  const parent = await collectPage(pcdp);
  await dump(cfg.slug, "app-detail", cfg.label + " parent shell (chat welcome + atlas panel)", parent, { pngFrom: pcdp });

  if (!ready) {
    report.failed.push({ key, reason: "iframe_not_ready" });
    pcdp.close();
    return;
  }

  const { icdp, data: iframeData } = ready;
  report.notes.push({ key, iframeButtons: (iframeData.buttons||[]).slice(0,30), headings: iframeData.headings, markers: iframeData.markers });
  await dump(cfg.slug + "__iframe", "app-iframe", cfg.label + " embedded atlas DOM via iframe CDP target", iframeData, {
    pngFrom: pcdp,
    extra: { frame: true, buttonSample: (iframeData.buttons||[]).slice(0,40) },
  });
  // also pure iframe screenshot
  try {
    const shot = await icdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    writeFileSync(join(OUT, cfg.slug + "__iframe_only.png"), Buffer.from(shot.data, "base64"));
  } catch (e) {
    console.log("iframe shot fail", e);
  }

  // substates inside iframe
  const interesting = (iframeData.buttons || []).filter((b) =>
    /2\u00d72|2x2|Filter|Resources|Overview|Targets|Compare|View|Table|Rank|disease|Disease|Search|Profile|Evidence|Score|Gene|Browse|Weight|Column|Therap/i.test(b.text)
  );
  // unique by text
  const seen = new Set();
  const picks = [];
  for (const b of interesting) {
    if (seen.has(b.text)) continue;
    seen.add(b.text);
    picks.push(b);
    if (picks.length >= 6) break;
  }
  // also disease combobox-like
  for (const b of iframeData.buttons || []) {
    if (b.role === "combobox" && !seen.has(b.text)) { picks.push(b); seen.add(b.text); }
  }

  for (const b of picks) {
    const suffix = b.text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 36) || "sub";
    console.log("click iframe", b.text, b.cx, b.cy);
    await clickIn(icdp, b.cx, b.cy);
    await sleep(2500);
    const again = await collectIframe(icdp);
    const parent2 = await collectPage(pcdp);
    await dump(cfg.slug + "__" + suffix, "app-substate", cfg.label + " UI after: " + b.text, parent2, { pngFrom: pcdp });
    await dump(cfg.slug + "__" + suffix + "__iframe", "app-iframe-substate", cfg.label + " iframe after: " + b.text, again, {
      pngFrom: pcdp,
      extra: { frame: true, clicked: b.text },
    });
  }

  icdp.close();
  pcdp.close();
}

await captureOne("mjff");
await captureOne("target");

writeFileSync(join(OUT, "_apps_capture_report4.json"), JSON.stringify(report, null, 2), "utf8");
console.log("DONE");
console.log(JSON.stringify({
  success: report.success.map((s) => ({ slug: s.slug, nodes: s.nodes, markers: s.markers, headings: s.headings, buttons: s.buttons, bodySample: (s.bodySample||"").slice(0,180) })),
  failed: report.failed,
  notes: report.notes,
}, null, 2));
process.exit(0);
