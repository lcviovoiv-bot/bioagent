import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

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
    this.events = [];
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
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      this.ws.send(JSON.stringify(payload));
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
await cdp.send("DOM.enable");
await cdp.send("Emulation.setDeviceMetricsOverride", {
  width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false,
});

async function evalIn(expression, contextId) {
  const params = { expression, returnByValue: true, awaitPromise: true };
  if (contextId != null) params.contextId = contextId;
  const res = await cdp.send("Runtime.evaluate", params);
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
    note: "biomni apps MJFF + Target Atlas (incl iframe)",
  }, null, 2));
}

async function dumpParent(slug, kind, note) {
  const data = await evalIn(`(() => {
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
      bodyText: body.slice(0, 6000),
      markers,
    });
  })()`);
  writeFileSync(join(OUT, slug + ".html"), data.html || "", "utf8");
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  updateIndex({
    path: (data.realPath || "") + "#" + slug,
    realPath: data.realPath, href: data.href, slug, title: data.title,
    nodeCount: data.nodeCount, classCount: data.classCount,
    stylesheets: data.stylesheets, rootVars: data.rootVars,
    kind, markers: data.markers, bodySample: (data.bodyText||"").slice(0,800),
    note, empty: (data.nodeCount||0) < 200, capturedAt: new Date().toISOString(),
  });
  report.success.push({ slug, nodes: data.nodeCount, markers: data.markers, href: data.href, bodySample: (data.bodyText||"").slice(0,400) });
  console.log("DUMP parent", slug, data.nodeCount);
  return data;
}

async function findAppFrame() {
  const tree = await cdp.send("Page.getFrameTree");
  const frames = [];
  function walk(f) {
    frames.push({ id: f.frame.id, url: f.frame.url, name: f.frame.name, securityOrigin: f.frame.securityOrigin });
    for (const c of f.childFrames || []) walk(c);
  }
  walk(tree.frameTree);
  const app = frames.find((f) => (f.url || "").startsWith("blob:https://biomni.phylo.bio/"));
  return { frames, app };
}

async function contextForFrame(frameId) {
  // create isolated world in frame
  const world = await cdp.send("Page.createIsolatedWorld", {
    frameId,
    worldName: "capture_" + Date.now(),
    grantUniveralAccess: true,
  }).catch((e) => null);
  // typo fix - grantUniversalAccess
  if (!world) {
    return await cdp.send("Page.createIsolatedWorld", {
      frameId,
      worldName: "capture_" + Date.now(),
      grantUniversalAccess: true,
    });
  }
  return world;
}

async function collectFrame(frameId) {
  const world = await cdp.send("Page.createIsolatedWorld", {
    frameId,
    worldName: "capture_" + Date.now(),
    grantUniversalAccess: true,
  });
  const contextId = world.executionContextId;
  const data = await evalIn(`(() => {
    try {
      const body = document.body ? (document.body.innerText||"").replace(/\\s+/g," ").trim() : "";
      const markers = [];
      for (const kw of ["MJFF","Parkinson","Atlas","Target","T2T","2\u00d72","2x2","Filter","Resources","disease","Gene","Variant","Evidence","Rank","Score","Therapies","Welcome","Loading","Search","Compare","Profile","Table","Targets"]) {
        if (body.includes(kw) || (document.title||"").includes(kw)) markers.push(kw);
      }
      const buttons = [];
      for (const el of document.querySelectorAll('button,a,[role="button"],[role="tab"],[role="menuitem"],[role="combobox"]')) {
        const t = (el.innerText||el.getAttribute("aria-label")||"").replace(/\\s+/g," ").trim();
        if (!t || t.length > 80) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        buttons.push({
          text: t.slice(0,80), role: el.getAttribute("role"),
          ariaSelected: el.getAttribute("aria-selected"),
          dataState: el.getAttribute("data-state"),
          cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2),
          x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        });
      }
      const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,[role="heading"]'))
        .map(el => (el.innerText||"").replace(/\\s+/g," ").trim()).filter(Boolean).slice(0,30);
      return JSON.stringify({
        title: document.title,
        href: location.href,
        html: document.documentElement ? document.documentElement.outerHTML : "<html></html>",
        nodeCount: document.querySelectorAll("*").length,
        classCount: document.querySelectorAll("[class]").length,
        bodyText: body.slice(0, 8000),
        markers,
        buttons: buttons.slice(0, 80),
        headings,
        loading: /Loading/i.test(body) && body.length < 200,
      });
    } catch (e) {
      return JSON.stringify({ error: String(e), html: "", nodeCount: 0, bodyText: "", markers: [], buttons: [], headings: [] });
    }
  })()`, contextId);
  return { data, contextId };
}

async function dumpFrame(slug, kind, note, frameData, parentHref) {
  const data = frameData;
  writeFileSync(join(OUT, slug + ".html"), data.html || "", "utf8");
  // screenshot of full page still useful (shows iframe visually)
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  // also try Element screenshot of iframe if possible
  updateIndex({
    path: (parentHref || "").replace(ORIGIN, "") + "#" + slug,
    realPath: parentHref ? new URL(parentHref).pathname : "",
    href: data.href || parentHref,
    slug, title: data.title || "Atlas iframe",
    nodeCount: data.nodeCount, classCount: data.classCount,
    stylesheets: [], rootVars: {},
    kind, markers: data.markers,
    bodySample: (data.bodyText || "").slice(0, 1000),
    headings: data.headings || [],
    note, empty: (data.nodeCount || 0) < 50,
    frame: true,
    capturedAt: new Date().toISOString(),
  });
  report.success.push({
    slug, nodes: data.nodeCount, markers: data.markers, headings: data.headings,
    bodySample: (data.bodyText || "").slice(0, 500), buttons: (data.buttons || []).slice(0, 20),
  });
  console.log("DUMP frame", slug, "nodes=" + data.nodeCount, "markers=" + JSON.stringify(data.markers));
}

async function captureOne(key) {
  const cfg = SESS[key];
  console.log("===", key, cfg.url);
  await cdp.send("Page.navigate", { url: cfg.url });
  await sleep(4000);

  // wait for blob iframe
  let app = null;
  for (let i = 0; i < 30; i++) {
    const fr = await findAppFrame();
    report.notes.push({ key, try: i, frames: fr.frames.map((f) => ({ id: f.id, url: (f.url||"").slice(0,80) })) });
    app = fr.app;
    if (app) break;
    await sleep(1500);
  }
  if (!app) {
    report.failed.push({ key, reason: "no_blob_iframe" });
    await dumpParent(cfg.slug, "app-detail", key + " parent only; iframe missing");
    return;
  }
  console.log("app frame", app);

  // wait for iframe content rich
  let framePack = null;
  for (let i = 0; i < 40; i++) {
    try {
      framePack = await collectFrame(app.id);
    } catch (e) {
      console.log("collect err", String(e));
      await sleep(1500);
      continue;
    }
    const n = framePack?.data?.nodeCount || 0;
    const body = framePack?.data?.bodyText || "";
    console.log("frame wait", i, "nodes", n, "bodyLen", body.length, "loading", framePack?.data?.loading);
    if (n >= 50 && body.length > 80 && !framePack.data.loading) break;
    if (n >= 200) break;
    await sleep(2000);
  }

  await dumpParent(cfg.slug, "app-detail", key + " parent shell with welcome + iframe panel");
  if (framePack?.data) {
    await dumpFrame(cfg.slug + "__iframe", "app-iframe", key + " embedded atlas DOM", framePack.data, cfg.url);
  } else {
    report.failed.push({ key, reason: "iframe_empty" });
  }

  // click meaningful buttons inside iframe via coordinates offset by iframe rect
  const iframeRect = await evalIn(`(() => {
    const el = document.querySelector('iframe.w-full.h-full.border-0.bg-white, iframe[src^="blob:"]');
    if (!el) {
      const all = Array.from(document.querySelectorAll('iframe')).map(f => ({src:(f.src||"").slice(0,60), w:f.getBoundingClientRect().width}));
      return JSON.stringify({ ok:false, all });
    }
    const r = el.getBoundingClientRect();
    return JSON.stringify({ ok:true, x:r.x, y:r.y, w:r.width, h:r.height });
  })()`);
  console.log("iframeRect", iframeRect);
  report.notes.push({ key, iframeRect });

  const buttons = framePack?.data?.buttons || [];
  const interesting = buttons.filter((b) =>
    /2\u00d72|2x2|Filter|Resources|Overview|Targets|Compare|View|Table|Rank|disease|Disease|Search|Profile|Evidence|Score|Gene|Browse|menu/i.test(b.text)
  ).slice(0, 6);

  if (iframeRect?.ok) {
    for (const b of interesting) {
      const pageX = Math.round(iframeRect.x + b.cx);
      const pageY = Math.round(iframeRect.y + b.cy);
      const suffix = b.text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 36) || "sub";
      console.log("click iframe btn", b.text, pageX, pageY);
      await clickAt(pageX, pageY);
      await sleep(2500);
      // refresh frame content
      let again = null;
      try { again = await collectFrame(app.id); } catch (e) { console.log("recollect", e); }
      await dumpParent(cfg.slug + "__" + suffix, "app-substate", key + " after iframe click: " + b.text);
      if (again?.data) {
        await dumpFrame(cfg.slug + "__" + suffix + "__iframe", "app-iframe-substate", key + " iframe after: " + b.text, again.data, cfg.url);
      }
      await pressEsc();
      await sleep(400);
    }
  }
}

await captureOne("mjff");
await captureOne("target");

writeFileSync(join(OUT, "_apps_capture_report3.json"), JSON.stringify(report, null, 2), "utf8");
console.log("DONE");
console.log(JSON.stringify({ success: report.success.map(s => ({ slug:s.slug, nodes:s.nodes, markers:s.markers, headings:s.headings, bodySample:(s.bodySample||"").slice(0,200) })), failed: report.failed }, null, 2));
cdp.close();
process.exit(0);
