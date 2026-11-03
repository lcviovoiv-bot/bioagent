import { writeFileSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const OUT = "D:/Bioserver/_ui_capture/pages";
const ORIGIN = "https://biomni.phylo.bio";
const HOME = ORIGIN + "/projects/proj_8c9b116ac5";
const SESS = {
  mjff: HOME + "/tasks/sess_ccfd07a87353",
  target: HOME + "/tasks/sess_c33878a2075a",
};
const VIEW = { width: 1680, height: 1050 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { success: [], failed: [], notes: [], probes: [] };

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

async function clickAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function pressEsc() {
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
}

async function collectFull() {
  return await evalJSON(`(() => {
    try {
      const s = getComputedStyle(document.documentElement);
      const pick = ["background","foreground","primary","sidebar","radius","font-sans","link"];
      const rootVars = {};
      for (const k of pick) rootVars[k] = s.getPropertyValue("--" + k).trim();
      const body = document.body ? (document.body.innerText || "").replace(/\\s+/g, " ").trim() : "";
      const markers = [];
      for (const kw of [
        "MJFF","Parkinson","Atlas","Target Atlas","Overview","Genes","Variants","Targets","Search",
        "T2T","beta","Explore","Loading app","2\u00d72","2x2","Filter","re-rank","Resources",
        "disease","Welcome","profile","evidence","Parkinson's","Therapies"
      ]) {
        if (body.includes(kw) || (document.title||"").includes(kw)) markers.push(kw);
      }
      return JSON.stringify({
        title: document.title,
        realPath: location.pathname + location.search + location.hash,
        href: location.href,
        origin: location.origin,
        html: document.documentElement ? document.documentElement.outerHTML : "<html></html>",
        stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute("href")).filter(Boolean),
        rootVars,
        nodeCount: document.querySelectorAll("*").length,
        classCount: document.querySelectorAll("[class]").length,
        bodyText: body.slice(0, 6000),
        markers,
        loading: body.includes("Loading app"),
      });
    } catch (e) {
      return JSON.stringify({ title:"", realPath:"", href:String(location.href), origin:"", html:"<html></html>", stylesheets:[], rootVars:{}, nodeCount:0, classCount:0, bodyText:"", markers:[], loading:false, error:String(e) });
    }
  })()`);
}

function updateIndex(entry) {
  const indexPath = join(OUT, "index.json");
  let idx = { pages: [] };
  try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
  const bySlug = new Map((idx.pages || []).map((x) => [x.slug, x]));
  bySlug.set(entry.slug, entry);
  // remove bogus slugs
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
    note: "biomni apps MJFF + Target Atlas capture (loaded)",
  }, null, 2));
}

async function dump(slug, kind, note, { minNodes = 200 } = {}) {
  let data = await collectFull();
  if (data?.__evalError) { report.failed.push({ slug, reason: "eval" }); return null; }
  writeFileSync(join(OUT, slug + ".html"), data.html || "", "utf8");
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  const entry = {
    path: (data.realPath || "") + "#" + slug,
    realPath: data.realPath,
    href: data.href,
    slug, title: data.title,
    nodeCount: data.nodeCount, classCount: data.classCount,
    stylesheets: data.stylesheets, rootVars: data.rootVars,
    kind, markers: data.markers,
    bodySample: (data.bodyText || "").slice(0, 800),
    note: note || "",
    empty: (data.nodeCount || 0) < minNodes,
    loading: !!data.loading,
    capturedAt: new Date().toISOString(),
  };
  updateIndex(entry);
  report.success.push({
    slug, nodes: data.nodeCount, empty: entry.empty, loading: entry.loading,
    markers: data.markers, href: data.href,
    bodySample: (data.bodyText || "").slice(0, 500),
  });
  console.log("DUMP", slug, "nodes=" + data.nodeCount, "loading=" + data.loading);
  return data;
}

async function probeUI() {
  return await evalJSON(`(() => {
    const body = (document.body.innerText||"").replace(/\\s+/g," ").trim();
    const buttons = [];
    for (const el of document.querySelectorAll('button,a,[role="button"],[role="tab"],[role="menuitem"]')) {
      const t = (el.innerText||"").replace(/\\s+/g," ").trim();
      if (!t || t.length > 80) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      // main content area roughly
      if (r.x < 360) continue;
      buttons.push({
        text: t.slice(0,80),
        tag: el.tagName,
        role: el.getAttribute("role"),
        ariaSelected: el.getAttribute("aria-selected"),
        dataState: el.getAttribute("data-state"),
        cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2),
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      });
    }
    // look for embedded app containers / canvases / tables
    const embeds = [];
    for (const el of document.querySelectorAll('iframe,canvas,[data-testid],table,[class*="atlas"],[class*="Atlas"],[class*="ag-"],[class*="grid"]')) {
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) continue;
      embeds.push({
        tag: el.tagName,
        id: el.id || "",
        cls: (typeof el.className === "string" ? el.className : "").slice(0,120),
        src: el.getAttribute && el.getAttribute("src"),
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      });
    }
    // find panel titles in right side
    const titles = [];
    for (const el of document.querySelectorAll('h1,h2,h3,h4,[class*="title"],[class*="Title"]')) {
      const t = (el.innerText||"").replace(/\\s+/g," ").trim();
      if (!t || t.length > 100) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.x < 360) continue;
      titles.push({ text: t.slice(0,100), x: Math.round(r.x), y: Math.round(r.y) });
    }
    return JSON.stringify({
      href: location.href,
      nodeCount: document.querySelectorAll("*").length,
      loading: body.includes("Loading app"),
      hasWelcome: /Welcome to/.test(body),
      bodyTail: body.slice(-1500),
      buttons: buttons.slice(0, 60),
      embeds: embeds.slice(0, 30),
      titles: titles.slice(0, 30),
    });
  })()`);
}

async function waitLoaded(maxMs = 90000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < maxMs) {
    last = await collectFull();
    const body = last.bodyText || "";
    const stillLoading = body.includes("Loading app");
    // loaded if no Loading app, or body has table-like content / Filter / 2x2
    const rich = /Filter|re-rank|2\u00d72|2x2|Resources|disease menu|evidence column|Open a target/i.test(body)
      && !stillLoading;
    // also accept: Loading gone and nodeCount grew a lot
    if (!stillLoading && (last.nodeCount || 0) > 700) return last;
    if (rich) return last;
    if (!stillLoading && Date.now() - start > 12000) return last; // give up waiting after 12s if not loading
    await sleep(2000);
  }
  return last;
}

async function captureSession(key, baseSlug, label) {
  console.log("===", key, SESS[key]);
  await cdp.send("Page.navigate", { url: SESS[key] });
  await sleep(3500);
  let data = await waitLoaded(100000);
  console.log("after wait", { nodes: data?.nodeCount, loading: data?.loading, href: data?.href });
  const probe = await probeUI();
  console.log("probe buttons", (probe?.buttons || []).slice(0, 25));
  console.log("probe embeds", probe?.embeds);
  console.log("probe titles", probe?.titles);
  report.probes.push({ key, probe });

  await dump(baseSlug, "app-detail", label + " session main (after wait for app load)", { minNodes: 200 });

  // Try clicking meaningful in-app controls
  const candidates = (probe?.buttons || []).filter((b) =>
    /2\u00d72|2x2|Filter|Resources|Overview|Targets|Genes|Variants|disease|Disease|View|Table|Rank|Compare|profile|Profile|Search|Browse/i.test(b.text)
    && b.y > 80
  );

  // also try text clicks for known welcome CTAs
  const wantClicks = [
    ...candidates.slice(0, 6),
  ];

  // If still loading, try clicking the app panel area / "index" chip
  if (probe?.loading) {
    const indexBtn = (probe?.buttons || []).find((b) => /index|Atlas|MJFF|Target/i.test(b.text));
    if (indexBtn) wantClicks.unshift(indexBtn);
  }

  const clicked = new Set();
  for (const btn of wantClicks) {
    const keyT = btn.text;
    if (clicked.has(keyT)) continue;
    clicked.add(keyT);
    const suffix = keyT.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 36) || "sub";
    console.log("click sub", keyT, btn.cx, btn.cy);
    await clickAt(btn.cx, btn.cy);
    await sleep(2500);
    await waitLoaded(20000);
    await dump(baseSlug + "__" + suffix, "app-substate", label + " after click: " + keyT, { minNodes: 200 });
    await pressEsc();
    await sleep(400);
  }

  // Disease menu for Target Atlas: look for select/combobox
  if (key === "target") {
    const menu = await evalJSON(`(() => {
      const out = [];
      for (const el of document.querySelectorAll('button,[role="combobox"],select,[aria-haspopup="listbox"]')) {
        const t = (el.innerText||"").replace(/\\s+/g," ").trim();
        const r = el.getBoundingClientRect();
        if (r.width < 20 || r.height < 10 || r.x < 400) continue;
        if (/disease|Disease|Select|Parkinson|Alzheimer|Cancer|menu/i.test(t) || el.getAttribute("role")==="combobox") {
          out.push({ text: t.slice(0,80), role: el.getAttribute("role"), cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2), w: Math.round(r.width), h: Math.round(r.height) });
        }
      }
      return JSON.stringify(out.slice(0,15));
    })()`);
    console.log("diseaseMenu", menu);
    report.notes.push({ key, diseaseMenu: menu });
    if (menu?.[0]) {
      await clickAt(menu[0].cx, menu[0].cy);
      await sleep(1500);
      await dump(baseSlug + "__disease_menu", "app-substate", label + " disease menu open", { minNodes: 200 });
      await pressEsc();
    }
  }
}

// remove bogus files
for (const bad of [
  "ui__app_mjff_t2t_parkinsons__explore_a_geo_dataset",
  "ui__app_mjff_t2t_parkinsons__published_results_new",
  "ui__app_target_atlas__explore_a_geo_dataset",
  "ui__app_target_atlas__published_results_new",
]) {
  for (const ext of [".html", ".png"]) {
    try { unlinkSync(join(OUT, bad + ext)); console.log("removed", bad + ext); } catch {}
  }
}

await captureSession("mjff", "ui__app_mjff_t2t_parkinsons", "MJFF T2T Parkinson's Atlas");
await captureSession("target", "ui__app_target_atlas", "Target Atlas (beta)");

writeFileSync(join(OUT, "_apps_capture_report2.json"), JSON.stringify(report, null, 2), "utf8");
console.log("DONE");
console.log(JSON.stringify({ success: report.success, failed: report.failed, notes: report.notes }, null, 2));
cdp.close();
process.exit(0);
