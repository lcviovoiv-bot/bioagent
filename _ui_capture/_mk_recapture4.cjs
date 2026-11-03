const fs = require("fs");
const content = String.raw`
import { writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const VIEW = { width: 1680, height: 1050 };
const TASK = "/projects/proj_8c9b116ac5/tasks/sess_1f66300dc2b1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const HELP = "\u5e2e\u52a9";
const DOCS = "\u6587\u6863";
const SHORTCUTS = "\u5feb\u6377\u952e";
const LAYOUT = "\u5e03\u5c40";
const MODEL_ZH = "\u6a21\u578b";

const report = [];

async function pickTarget() {
  const list = await (await fetch(ENDPOINT + "/json/list")).json();
  const pages = list.filter((t) => t.type === "page");
  const p = pages.find((t) => (t.url || "").includes("phylo.bio") && !(t.url || "").includes("signin"));
  if (!p) throw new Error("no logged-in phylo.bio tab");
  return p;
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener("open", () => res());
      this.ws.addEventListener("error", (e) => rej(e));
    });
    this.ws.addEventListener("message", (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      } else if (msg.method && this.handlers.has(msg.method)) {
        for (const fn of this.handlers.get(msg.method)) fn(msg.params);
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
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  once(method, timeoutMs) {
    return new Promise((resolve) => {
      let done = false;
      const fn = (p) => { if (done) return; done = true; resolve(p); };
      this.on(method, fn);
      if (timeoutMs) setTimeout(() => fn(null), timeoutMs);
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

async function evalJSON(expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
  const v = res.result?.value;
  if (typeof v === "string") {
    try { return JSON.parse(v); } catch { return v; }
  }
  return v;
}

async function goto(path) {
  const loaded = cdp.once("Page.loadEventFired", 30000);
  await cdp.send("Page.navigate", { url: ORIGIN + path });
  await loaded;
  await sleep(2500);
}

async function pressKey(key) {
  const defs = { Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 } };
  const d = defs[key] || { key, code: key };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...d });
}

async function dismiss() {
  await pressKey("Escape");
  await sleep(400);
  await pressKey("Escape");
  await sleep(300);
}

async function clickByText(matchers, opts = {}) {
  const exact = !!opts.exact;
  const expr = "(() => {\n" +
    "  const matchers = " + JSON.stringify(matchers) + ";\n" +
    "  const exact = " + (exact ? "true" : "false") + ";\n" +
    "  const els = Array.from(document.querySelectorAll('button,a,[role=\"button\"],[role=\"tab\"],[role=\"menuitem\"],div[role=\"option\"],span'));\n" +
    "  for (const m of matchers) {\n" +
    "    for (const el of els) {\n" +
    "      const t = (el.innerText || '').trim().replace(/\\s+/g, ' ');\n" +
    "      const al = (el.getAttribute('aria-label') || '').trim();\n" +
    "      const title = (el.getAttribute('title') || '').trim();\n" +
    "      const hit = exact\n" +
    "        ? (t === m || al === m || title === m)\n" +
    "        : ((t === m || al === m || title === m) || t.startsWith(m) || al.startsWith(m) || title.includes(m) || (t.includes(m) && t.length < 80));\n" +
    "      if (!hit) continue;\n" +
    "      let target = el;\n" +
    "      if (el.tagName === 'SPAN') target = el.closest('button,a,[role=\"button\"],[role=\"tab\"],[role=\"menuitem\"]') || el;\n" +
    "      target.scrollIntoView({ block: 'center', inline: 'nearest' });\n" +
    "      target.click();\n" +
    "      return JSON.stringify({ ok: true, text: t || al || title, tag: target.tagName });\n" +
    "    }\n" +
    "  }\n" +
    "  return JSON.stringify({ ok: false, tried: matchers });\n" +
    "})()";
  return await evalJSON(expr);
}

async function collect() {
  return await evalJSON("(() => {\n" +
    "  const s = getComputedStyle(document.documentElement);\n" +
    "  const pick = ['background','foreground','primary','sidebar','radius','font-sans','link'];\n" +
    "  const rootVars = {};\n" +
    "  for (const k of pick) rootVars[k] = s.getPropertyValue('--' + k).trim();\n" +
    "  const bodyText = (document.body && document.body.innerText || '').replace(/\\s+/g,' ').trim().slice(0, 2000);\n" +
    "  return JSON.stringify({\n" +
    "    title: document.title,\n" +
    "    realPath: location.pathname + location.search + location.hash,\n" +
    "    html: document.documentElement.outerHTML,\n" +
    "    stylesheets: Array.from(document.querySelectorAll('link[rel=\"stylesheet\"]')).map(l => l.getAttribute('href')).filter(Boolean),\n" +
    "    rootVars,\n" +
    "    nodeCount: document.querySelectorAll('*').length,\n" +
    "    classCount: document.querySelectorAll('[class]').length,\n" +
    "    bodyText,\n" +
    "  });\n" +
    "})()");
}

function hasMarkers(html, bodyText, markers) {
  const blob = (html || "") + "\n" + (bodyText || "");
  const hits = markers.filter((m) => blob.includes(m));
  return { ok: hits.length > 0, hits };
}

async function dumpValidated(slug, markers, meta = {}) {
  let data = await collect();
  let check = hasMarkers(data.html, data.bodyText, markers);
  let retries = 0;
  const lowNodes = data.nodeCount < 80;
  if (!check.ok || lowNodes) {
    retries = 1;
    console.log("RETRY wait 2s", slug, "nodes="+data.nodeCount, "hits="+JSON.stringify(check.hits));
    await sleep(2000);
    data = await collect();
    check = hasMarkers(data.html, data.bodyText, markers);
  }
  writeFileSync(join(OUT, slug + ".html"), data.html, "utf8");
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  const ok = check.ok && data.nodeCount >= 80;
  const rec = {
    path: meta.path || slug,
    realPath: data.realPath,
    slug,
    title: data.title,
    nodeCount: data.nodeCount,
    classCount: data.classCount,
    stylesheets: data.stylesheets,
    rootVars: data.rootVars,
    kind: "overlay",
    empty: !ok,
    markerHits: check.hits,
    capturedAt: new Date().toISOString(),
  };
  const entry = {
    slug,
    nodes: data.nodeCount,
    markerHits: check.hits,
    hasFeatureText: check.ok,
    retries,
    ok,
    failReason: ok ? null : (!check.ok ? "missing_feature_text" : "low_nodes"),
    bodySnippet: (data.bodyText || "").slice(0, 160),
  };
  report.push(entry);
  console.log(ok ? "OK" : "FAIL", JSON.stringify(entry));
  return rec;
}

function updateIndex(newRecs) {
  const indexPath = join(OUT, "index.json");
  let idx = { pages: [] };
  if (existsSync(indexPath)) {
    try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
  }
  const bySlug = new Map((idx.pages || []).map((p) => [p.slug, p]));
  for (const r of newRecs) if (r) bySlug.set(r.slug, r);
  const pages = [...bySlug.values()];
  const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\.html$/, ""));
  writeFileSync(indexPath, JSON.stringify({
    capturedAt: new Date().toISOString(),
    origin: ORIGIN,
    viewport: VIEW,
    totalOnDisk: disk.length,
    pages,
    diskSlugs: disk.sort(),
    lastRecapture4: report,
    note: "recapture 4 overlays: help/transfer/layout/model_picker",
  }, null, 2));
}

const panels = [
  { slug: "ui__help", openMatchers: [HELP, "Help"], exact: true, markers: [HELP, DOCS, SHORTCUTS, "Help", "Docs", "Shortcuts", "Keyboard"] },
  { slug: "ui__transfer", openMatchers: ["Transfer"], exact: true, markers: ["Transfer"] },
  { slug: "ui__layout", openMatchers: [LAYOUT, "Layout"], exact: true, markers: [LAYOUT, "Layout"] },
  { slug: "ui__model_picker", openMatchers: ["Standard"], exact: true, markers: ["Standard", "Claude", "GPT", "Gemini", MODEL_ZH] },
];

console.log("=== navigate to task page ===");
await goto(TASK);
await sleep(1500);

const labels = await evalJSON("(() => {\n" +
  "  const els = Array.from(document.querySelectorAll('button,a,[role=\"button\"],[role=\"menuitem\"],aside *,nav *,header *'));\n" +
  "  const labels = els.map(el => (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '').trim().replace(/\\s+/g,' '))\n" +
  "    .filter(t => t && t.length < 40)\n" +
  "    .filter((v,i,a) => a.indexOf(v) === i)\n" +
  "    .slice(0, 120);\n" +
  "  return JSON.stringify({ labels, path: location.pathname });\n" +
  "})()");
console.log("LABELS", JSON.stringify(labels));

const newRecs = [];
for (const p of panels) {
  try {
    await dismiss();
    await sleep(300);
    const opened = await clickByText(p.openMatchers, { exact: p.exact });
    console.log("open", p.slug, opened);
    if (!opened?.ok) {
      report.push({ slug: p.slug, nodes: 0, markerHits: [], hasFeatureText: false, retries: 0, ok: false, failReason: "open_miss", openDetail: opened });
      console.log("FAIL open_miss", p.slug);
      continue;
    }
    await sleep(2000);
    newRecs.push(await dumpValidated(p.slug, p.markers, { path: TASK + "#" + p.slug }));
    await dismiss();
  } catch (e) {
    report.push({ slug: p.slug, nodes: 0, markerHits: [], hasFeatureText: false, retries: 0, ok: false, failReason: String(e.message || e) });
    console.log("FAIL", p.slug, e.message || e);
    await dismiss();
  }
}

updateIndex(newRecs.filter(Boolean));
writeFileSync(join(OUT, "_recapture_4_report.json"), JSON.stringify(report, null, 2), "utf8");
console.log("DONE");
console.log(JSON.stringify(report, null, 2));
cdp.close();
process.exit(0);
`;
fs.writeFileSync("D:/Bioserver/_ui_capture/cdp_recapture_4.mjs", content.trimStart(), "utf8");
console.log("wrote", fs.statSync("D:/Bioserver/_ui_capture/cdp_recapture_4.mjs").size);