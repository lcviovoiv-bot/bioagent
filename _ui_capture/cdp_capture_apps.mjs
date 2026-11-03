import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const OUT = "D:/Bioserver/_ui_capture/pages";
const ORIGIN = "https://biomni.phylo.bio";
const HOME = ORIGIN + "/projects/proj_8c9b116ac5";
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

async function pressEsc() {
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
}

async function clickAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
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
        "T2T","beta","Explore","Launch","Open","App","BIOMNI APPS","Parkinson's",
        "\u6982\u89c8","\u57fa\u56e0","\u53d8\u5f02","\u76ee\u6807","\u641c\u7d22","\u5e94\u7528"
      ]) {
        if (body.includes(kw) || (document.title||"").includes(kw)) markers.push(kw);
      }
      const tabs = Array.from(document.querySelectorAll('[role="tab"],button,a'))
        .map(el => ({
          text: (el.innerText||"").replace(/\\s+/g," ").trim().slice(0,80),
          role: el.getAttribute("role"),
          ariaSelected: el.getAttribute("aria-selected"),
          dataState: el.getAttribute("data-state"),
        }))
        .filter(t => t.text && t.text.length < 60 && t.text.length > 0);
      const dialogText = Array.from(document.querySelectorAll('[role="dialog"]')).map(el => (el.innerText||"").replace(/\\s+/g," ").trim().slice(0,800));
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
        bodyText: body.slice(0, 5000),
        markers,
        dialogText,
        tabs: tabs.slice(0, 40),
      });
    } catch (e) {
      return JSON.stringify({ title:"", realPath:"", href:String(location.href), origin:"", html:"<html></html>", stylesheets:[], rootVars:{}, nodeCount:0, classCount:0, bodyText:"", markers:[], dialogText:[], tabs:[], error:String(e) });
    }
  })()`);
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
    note: "biomni apps MJFF + Target Atlas capture",
  }, null, 2));
}

async function dump(slug, kind, note, { minNodes = 200 } = {}) {
  let data = await collectFull();
  if (data?.__evalError) { report.failed.push({ slug, reason: "eval" }); return null; }
  let tries = 0;
  while ((data.nodeCount || 0) < minNodes && tries < 4) {
    await sleep(2000);
    data = await collectFull();
    tries++;
  }
  // also wait if body very short
  tries = 0;
  while (((data.bodyText || "").length < 80) && tries < 3) {
    await sleep(1500);
    data = await collectFull();
    tries++;
  }
  writeFileSync(join(OUT, slug + ".html"), data.html || "", "utf8");
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  const entry = {
    path: HOME.replace(ORIGIN, "") + "#" + slug,
    realPath: data.realPath,
    href: data.href,
    slug, title: data.title,
    nodeCount: data.nodeCount, classCount: data.classCount,
    stylesheets: data.stylesheets, rootVars: data.rootVars,
    kind, markers: data.markers,
    bodySample: (data.bodyText || "").slice(0, 600),
    dialogText: data.dialogText || [],
    note: note || "",
    empty: (data.nodeCount || 0) < minNodes,
    capturedAt: new Date().toISOString(),
  };
  updateIndex(entry);
  report.success.push({
    slug, nodes: data.nodeCount, empty: entry.empty,
    markers: data.markers, href: data.href,
    bodySample: (data.bodyText || "").slice(0, 300),
    dialogText: data.dialogText,
  });
  console.log("DUMP", slug, "nodes=" + data.nodeCount, "empty=" + entry.empty, "href=" + data.href);
  return data;
}

async function findAppButtons() {
  return await evalJSON(`(() => {
    const out = [];
    for (const el of document.querySelectorAll('button,a,[role="button"]')) {
      const own = (el.innerText || "").replace(/\\s+/g, " ").trim();
      let kind = null;
      if (own === "MJFF T2T Parkinson's Atlas" || (own.startsWith("MJFF T2T") && own.length < 50)) kind = "mjff";
      else if (own === "Target Atlas (beta)" || own === "Target Atlas" || (own.includes("Target Atlas") && own.length < 40)) kind = "target";
      if (!kind) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 20 || r.height < 10) continue;
      // prefer cards in main area (not sidebar task list)
      if (r.x < 400) continue;
      out.push({
        kind, text: own.slice(0, 80), tag: el.tagName,
        href: el.getAttribute && el.getAttribute("href"),
        cx: Math.round(r.x + r.width/2), cy: Math.round(r.y + r.height/2),
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      });
    }
    return JSON.stringify({ href: location.href, buttons: out, hasApps: (document.body.innerText||"").includes("BIOMNI APPS") });
  })()`);
}

async function goHome() {
  const cur = await collectFull();
  if (!(cur?.href || "").startsWith(HOME) || (cur?.href || "").includes("/tasks/")) {
    await cdp.send("Page.navigate", { url: HOME });
    await sleep(3000);
  }
  // dismiss overlays
  await pressEsc(); await sleep(200);
  let btns = await findAppButtons();
  if (!btns?.buttons?.length) {
    await cdp.send("Page.navigate", { url: HOME });
    await sleep(3500);
    btns = await findAppButtons();
  }
  return btns;
}

async function clickExactText(texts) {
  return await evalJSON(`(() => {
    const want = ${JSON.stringify(texts)};
    const els = Array.from(document.querySelectorAll('button,a,[role="button"],[role="tab"],li,span,div,label'));
    for (const t of want) {
      for (const el of els) {
        const own = (el.innerText || "").replace(/\\s+/g, " ").trim();
        if (own !== t && !own.startsWith(t)) continue;
        if (own.length > t.length + 40) continue;
        const clickable = el.closest('button,a,[role="button"],[role="tab"],label') || el;
        const r = clickable.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        clickable.click();
        return JSON.stringify({ ok:true, text: own.slice(0,80), tag: clickable.tagName });
      }
    }
    return JSON.stringify({ ok:false, want });
  })()`);
}

async function listMeaningfulTabs() {
  return await evalJSON(`(() => {
    const out = [];
    const els = Array.from(document.querySelectorAll('[role="tab"],nav a,nav button,[data-state]'));
    for (const el of els) {
      const t = (el.innerText || "").replace(/\\s+/g, " ").trim();
      if (!t || t.length > 40) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      // skip sidebar far-left
      if (r.x < 60) continue;
      const role = el.getAttribute("role");
      const selected = el.getAttribute("aria-selected") === "true" || el.getAttribute("data-state") === "active";
      if (role === "tab" || selected || /Overview|Genes|Variants|Targets|Explore|Search|Files|Chat|Results|\u6982\u89c8|\u57fa\u56e0|\u53d8\u5f02|\u76ee\u6807|\u6587\u4ef6|\u7ed3\u679c/i.test(t)) {
        out.push({
          text: t, role, selected,
          dataState: el.getAttribute("data-state"),
          cx: Math.round(r.x + r.width/2), cy: Math.round(r.y + r.height/2),
        });
      }
    }
    // dedupe
    const seen = new Set();
    const uniq = [];
    for (const o of out) {
      if (seen.has(o.text)) continue;
      seen.add(o.text);
      uniq.push(o);
    }
    return JSON.stringify(uniq.slice(0, 20));
  })()`);
}

async function captureApp(kind, baseSlug, label) {
  console.log("=== CAPTURE", kind, baseSlug);
  const btns = await goHome();
  console.log("home buttons", btns);
  const btn = (btns?.buttons || []).find((b) => b.kind === kind);
  if (!btn) {
    report.failed.push({ slug: baseSlug, reason: "button_not_found", home: btns });
    return;
  }
  const beforeHref = (await collectFull())?.href;
  await clickAt(btn.cx, btn.cy);
  await sleep(2500);

  // wait for navigation or content change
  let data = await collectFull();
  for (let i = 0; i < 8; i++) {
    const changed = data.href !== beforeHref || (data.bodyText || "").includes(label.split(" ")[0]) || (data.nodeCount || 0) > 200;
    if (changed && (data.nodeCount || 0) >= 200 && (data.bodyText || "").length > 100) break;
    await sleep(1500);
    data = await collectFull();
  }

  // external site?
  const external = data.origin && !String(data.origin).includes("biomni.phylo.bio");
  if (external) {
    report.notes.push({ slug: baseSlug, external: true, href: data.href });
    await dump(baseSlug, "app-external", label + " opened external; screenshot then return", { minNodes: 50 });
    await cdp.send("Page.navigate", { url: HOME });
    await sleep(3000);
    return;
  }

  await dump(baseSlug, "app-detail", label + " main view after click", { minNodes: 200 });

  // sub-states: tabs
  const tabs = await listMeaningfulTabs();
  console.log("tabs", tabs);
  report.notes.push({ slug: baseSlug, tabs });

  const interesting = (tabs || []).filter((t) =>
    /Overview|Genes|Variants|Targets|Explore|Search|Files|Chat|Results|Atlas|\u6982\u89c8|\u57fa\u56e0|\u53d8\u5f02|\u76ee\u6807|\u6587\u4ef6|\u7ed3\u679c/i.test(t.text)
  ).slice(0, 5);

  for (const tab of interesting) {
    const suffix = tab.text.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/gi, "_").replace(/^_|_$/g, "").slice(0, 40);
    const slug = baseSlug + "__" + (suffix || "tab");
    await clickAt(tab.cx, tab.cy);
    await sleep(2000);
    await dump(slug, "app-substate", label + " tab: " + tab.text, { minNodes: 200 });
  }

  // return home for next
  await cdp.send("Page.navigate", { url: HOME });
  await sleep(2800);
}

await captureApp("mjff", "ui__app_mjff_t2t_parkinsons", "MJFF T2T Parkinson's Atlas");
await captureApp("target", "ui__app_target_atlas", "Target Atlas (beta)");

writeFileSync(join(OUT, "_apps_capture_report.json"), JSON.stringify(report, null, 2), "utf8");
console.log("DONE", JSON.stringify(report, null, 2));
cdp.close();
process.exit(0);
