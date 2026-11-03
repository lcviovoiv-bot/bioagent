import { writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const TASK = "/projects/proj_8c9b116ac5/tasks/sess_1f66300dc2b1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HELP = "\u5e2e\u52a9", DOCS = "\u6587\u6863", SC = "\u5feb\u6377\u952e", LAY = "\u5e03\u5c40", MOD = "\u6a21\u578b";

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
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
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
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1680, height: 1050, deviceScaleFactor: 1, mobile: false });

async function evalJSON(expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
  const v = res.result?.value;
  if (typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
  return v;
}

async function goto(path) {
  const loaded = cdp.once("Page.loadEventFired", 30000);
  await cdp.send("Page.navigate", { url: ORIGIN + path });
  await loaded;
  await sleep(2500);
}

async function pressKey(key) {
  const d = { Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 } }[key] || { key, code: key };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...d });
}

async function dismiss() {
  await pressKey("Escape"); await sleep(400);
  await pressKey("Escape"); await sleep(300);
}

async function clickByText(matchers, exact) {
  return await evalJSON(`(() => {
    const matchers = ${JSON.stringify(matchers)};
    const exact = ${exact ? "true" : "false"};
    const els = Array.from(document.querySelectorAll('button,a,[role="button"],[role="tab"],[role="menuitem"],div[role="option"],span'));
    for (const m of matchers) {
      for (const el of els) {
        const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
        const al = (el.getAttribute("aria-label") || "").trim();
        const title = (el.getAttribute("title") || "").trim();
        const hit = exact ? (t === m || al === m || title === m)
          : (t === m || al === m || title === m || t.startsWith(m) || al.startsWith(m) || (t.includes(m) && t.length < 80));
        if (!hit) continue;
        let target = el.tagName === "SPAN" ? (el.closest('button,a,[role="button"],[role="tab"],[role="menuitem"]') || el) : el;
        target.scrollIntoView({ block: "center", inline: "nearest" });
        const r = target.getBoundingClientRect();
        target.click();
        return JSON.stringify({ ok: true, text: t || al || title, tag: target.tagName, rect: {x:r.x,y:r.y,w:r.width,h:r.height} });
      }
    }
    return JSON.stringify({ ok: false, tried: matchers });
  })()`);
}

async function clickAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function probeOverlay(expectMarkers) {
  return await evalJSON(`(() => {
    const markers = ${JSON.stringify(expectMarkers)};
    const candidates = Array.from(document.querySelectorAll('[role="dialog"],[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper],[data-state="open"],[cmdk-root]'));
    const visible = [];
    for (const el of candidates) {
      const st = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") continue;
      if (r.width < 20 || r.height < 20) continue;
      const text = (el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 500);
      visible.push({ tag: el.tagName, role: el.getAttribute("role"), cls: String(el.className||"").slice(0,80), w: Math.round(r.width), h: Math.round(r.height), text });
    }
    const layered = Array.from(document.querySelectorAll("body *")).filter(el => {
      const st = getComputedStyle(el);
      const z = parseInt(st.zIndex, 10);
      const r = el.getBoundingClientRect();
      return Number.isFinite(z) && z > 20 && r.width > 100 && r.height > 60 && st.position !== "static" && st.display !== "none" && st.visibility !== "hidden";
    }).slice(0, 20).map(el => {
      const r = el.getBoundingClientRect();
      return { tag: el.tagName, z: getComputedStyle(el).zIndex, w: Math.round(r.width), h: Math.round(r.height), text: (el.innerText||"").replace(/\\s+/g," ").trim().slice(0,220), cls: String(el.className||"").slice(0,60) };
    });
    const body = (document.body.innerText || "").replace(/\\s+/g, " ");
    const hits = markers.filter(m => body.includes(m));
    return JSON.stringify({ visibleCount: visible.length, visible: visible.slice(0,8), layered: layered.slice(0,12), hits });
  })()`);
}

async function collect() {
  return await evalJSON(`(() => {
    const s = getComputedStyle(document.documentElement);
    const pick = ["background","foreground","primary","sidebar","radius","font-sans","link"];
    const rootVars = {};
    for (const k of pick) rootVars[k] = s.getPropertyValue("--" + k).trim();
    const bodyText = (document.body && document.body.innerText || "").replace(/\\s+/g," ").trim().slice(0, 3000);
    return JSON.stringify({
      title: document.title,
      realPath: location.pathname + location.search + location.hash,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute("href")).filter(Boolean),
      rootVars,
      nodeCount: document.querySelectorAll("*").length,
      classCount: document.querySelectorAll("[class]").length,
      bodyText,
    });
  })()`);
}

function strongValidate(slug, bodyText, probe) {
  const overlayText = ((probe.visible || []).map(v => v.text).join(" ") + " " + (probe.layered || []).map(v => v.text).join(" "));
  if (slug === "ui__help") {
    const rich = overlayText.includes(DOCS) || overlayText.includes(SC) || /FAQ|Docs|Documentation|Keyboard|Shortcuts/.test(overlayText);
    return { ok: rich || (probe.visibleCount > 0 && (bodyText || "").includes(SC)), detail: { rich, visibleCount: probe.visibleCount, sample: overlayText.slice(0,160) } };
  }
  if (slug === "ui__transfer") {
    const rich = /Transfer/.test(overlayText) && overlayText.length > 30;
    return { ok: rich || probe.visibleCount > 0, detail: { rich, visibleCount: probe.visibleCount, sample: overlayText.slice(0,160) } };
  }
  if (slug === "ui__layout") {
    const rich = overlayText.includes(LAY) || /Layout|Split|Columns|Sidebar|pane/.test(overlayText);
    return { ok: rich || probe.visibleCount > 0, detail: { rich, visibleCount: probe.visibleCount, sample: overlayText.slice(0,160) } };
  }
  if (slug === "ui__model_picker") {
    const rich = /Claude|GPT|Gemini|Opus|Sonnet|Haiku/.test(overlayText) || (/Standard/.test(overlayText) && overlayText.includes(MOD));
    const pageRich = /Claude|GPT|Gemini|Sonnet|Opus/.test(bodyText || "");
    return { ok: rich || pageRich, detail: { rich, pageRich, visibleCount: probe.visibleCount, sample: overlayText.slice(0,160) } };
  }
  return { ok: false, detail: {} };
}

const panels = [
  { slug: "ui__help", matchers: [HELP, "Help"], exact: true, markers: [HELP, DOCS, SC, "Help", "Docs", "Shortcuts"] },
  { slug: "ui__transfer", matchers: ["Transfer"], exact: true, markers: ["Transfer"] },
  { slug: "ui__layout", matchers: [LAY, "Layout"], exact: true, markers: [LAY, "Layout"] },
  { slug: "ui__model_picker", matchers: ["Standard"], exact: true, markers: ["Standard", "Claude", "GPT", "Gemini", MOD] },
];

const report = [];
console.log("goto task");
await goto(TASK);
await sleep(1500);

for (const p of panels) {
  let retries = 0;
  let final = null;
  try {
    await dismiss();
    await sleep(400);
    let opened = await clickByText(p.matchers, p.exact);
    console.log("open1", p.slug, opened);
    if (!opened?.ok) {
      report.push({ slug: p.slug, nodes: 0, markerHits: [], hasFeatureText: false, retries: 0, ok: false, failReason: "open_miss", openDetail: opened });
      continue;
    }
    if (opened.rect) await clickAt(opened.rect.x + opened.rect.w / 2, opened.rect.y + opened.rect.h / 2);
    await sleep(2000);
    let probe = await probeOverlay(p.markers);
    console.log("probe1", p.slug, JSON.stringify({ visibleCount: probe.visibleCount, hits: probe.hits, layeredN: (probe.layered||[]).length, sample: ((probe.visible||[])[0]||(probe.layered||[])[0]||{}).text }));
    let data = await collect();
    let v = strongValidate(p.slug, data.bodyText, probe);

    if (!v.ok) {
      retries = 1;
      console.log("RETRY", p.slug, v.detail);
      await dismiss();
      await sleep(500);
      opened = await clickByText(p.matchers, p.exact);
      if (opened?.ok && opened.rect) await clickAt(opened.rect.x + opened.rect.w / 2, opened.rect.y + opened.rect.h / 2);
      await sleep(2000);
      probe = await probeOverlay(p.markers);
      data = await collect();
      v = strongValidate(p.slug, data.bodyText, probe);
      console.log("probe2", p.slug, JSON.stringify({ visibleCount: probe.visibleCount, ok: v.ok, detail: v.detail }));
    }

    writeFileSync(join(OUT, p.slug + ".html"), data.html, "utf8");
    const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    writeFileSync(join(OUT, p.slug + ".png"), Buffer.from(shot.data, "base64"));

    final = {
      path: TASK + "#" + p.slug,
      realPath: data.realPath,
      slug: p.slug,
      title: data.title,
      nodeCount: data.nodeCount,
      classCount: data.classCount,
      stylesheets: data.stylesheets,
      rootVars: data.rootVars,
      kind: "overlay",
      empty: !v.ok,
      markerHits: probe.hits || [],
      visibleCount: probe.visibleCount,
      validateDetail: v.detail,
      capturedAt: new Date().toISOString(),
    };
    report.push({
      slug: p.slug,
      nodes: data.nodeCount,
      markerHits: probe.hits || [],
      hasFeatureText: v.ok,
      retries,
      ok: v.ok,
      failReason: v.ok ? null : "panel_not_really_open",
      visibleCount: probe.visibleCount,
      detail: v.detail,
      bodySnippet: (data.bodyText || "").slice(0, 200),
      visibleSample: ((probe.visible||[])[0]||{}).text || ((probe.layered||[])[0]||{}).text || "",
    });
    console.log(v.ok ? "OK" : "FAIL", p.slug, "nodes="+data.nodeCount, "retries="+retries);
    await dismiss();
  } catch (e) {
    report.push({ slug: p.slug, nodes: 0, markerHits: [], hasFeatureText: false, retries, ok: false, failReason: String(e.message || e) });
    console.log("ERR", p.slug, e.message || e);
    await dismiss();
  }
  if (final) {
    const indexPath = join(OUT, "index.json");
    let idx = { pages: [] };
    try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
    const bySlug = new Map((idx.pages || []).map((x) => [x.slug, x]));
    bySlug.set(final.slug, final);
    const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\\.html$/, ""));
    writeFileSync(indexPath, JSON.stringify({
      capturedAt: new Date().toISOString(),
      origin: ORIGIN,
      viewport: { width: 1680, height: 1050 },
      totalOnDisk: disk.length,
      pages: [...bySlug.values()],
      diskSlugs: disk.sort(),
      lastRecapture4: report,
      note: "recapture 4 overlays with visibility probe",
    }, null, 2));
  }
}

writeFileSync(join(OUT, "_recapture_4_report.json"), JSON.stringify(report, null, 2), "utf8");
console.log("DONE");
console.log(JSON.stringify(report, null, 2));
cdp.close();
process.exit(0);