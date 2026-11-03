import { writeFileSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const TASK = "/projects/proj_8c9b116ac5/tasks/sess_1f66300dc2b1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LABEL = {
  "\u673a\u5668": "machines",
  "Machines": "machines",
  "\u540e\u53f0": "background",
  "Background": "background",
  "\u4f5c\u4e1a": "jobs",
  "Jobs": "jobs",
  "\u8fd0\u884c": "runs",
  "Runs": "runs",
};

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
  await sleep(2800);
}

async function pressKey(key) {
  const d = { Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 } }[key] || { key, code: key };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...d });
}

async function dismiss() {
  await pressKey("Escape"); await sleep(300);
  await pressKey("Escape"); await sleep(250);
}

async function clickAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function ensureComputeOpen() {
  return await evalJSON(`(() => {
    const COMPUTE = "\u8ba1\u7b97";
    // Find header containing 计算
    const all = Array.from(document.querySelectorAll("button,div,span,h2,h3,[role='button']"));
    let header = null;
    for (const el of all) {
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      if (t === COMPUTE || t.startsWith(COMPUTE + " ") || (t.includes(COMPUTE) && t.length < 20)) {
        header = el.closest("button,[role='button'],[data-state]") || el;
        // Prefer an ancestor that looks like accordion header
        const acc = el.closest("[data-state],[aria-expanded]");
        if (acc) header = acc;
        break;
      }
    }
    if (!header) {
      // try aria-label
      header = all.find(el => (el.getAttribute("aria-label")||"").includes(COMPUTE));
    }
    const body = (document.body.innerText || "");
    const hasCompute = body.includes(COMPUTE);
    const hasMachine = body.includes("\u673a\u5668") || body.includes("Machines");
    const hasBg = body.includes("\u540e\u53f0") || body.includes("Background");
    if (hasMachine && hasBg) {
      return JSON.stringify({ ok: true, already: true, hasCompute, headerText: header ? (header.innerText||"").slice(0,40) : null });
    }
    if (header) {
      header.scrollIntoView({ block: "center" });
      header.click();
      return JSON.stringify({ ok: true, clicked: true, text: (header.innerText||"").slice(0,40) });
    }
    return JSON.stringify({ ok: false, hasCompute, bodySnippet: body.slice(0,400) });
  })()`);
}

async function listComputeTabs() {
  return await evalJSON(`(() => {
    const COMPUTE = "\u8ba1\u7b97";
    const MACHINE = "\u673a\u5668";
    const BG = "\u540e\u53f0";
    const JOB = "\u4f5c\u4e1a";
    const RUN = "\u8fd0\u884c";
    // Find a container that has several of these labels close together
    const candidates = Array.from(document.querySelectorAll("button,[role='tab'],[role='button'],a"));
    const tabLike = [];
    for (const el of candidates) {
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      const al = (el.getAttribute("aria-label") || "").trim();
      const title = (el.getAttribute("title") || "").trim();
      const label = t || al || title;
      if (!label || label.length > 40) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden") continue;
      // right-side panel roughly
      if (r.x < window.innerWidth * 0.45) continue;
      const isTab =
        /^(机器|后台|作业|运行|Machines|Background|Jobs|Runs)(\\s*\\(\\d+\\))?$/.test(label) ||
        label.startsWith(MACHINE) || label.startsWith(BG) || label.startsWith(JOB) || label.startsWith(RUN) ||
        /^(Machines|Background|Jobs|Runs)/.test(label);
      if (!isTab) continue;
      tabLike.push({
        label,
        tag: el.tagName,
        role: el.getAttribute("role"),
        ariaSelected: el.getAttribute("aria-selected"),
        dataState: el.getAttribute("data-state"),
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
      });
    }
    // Also scan for any right-panel buttons near 计算 header
    const near = [];
    let computeY = null;
    for (const el of Array.from(document.querySelectorAll("*"))) {
      const t = (el.childNodes.length && el.childNodes[0].nodeType === 3) ? (el.textContent||"").trim() : (el.innerText||"").trim();
      if (t === COMPUTE || (t.startsWith(COMPUTE) && t.length < 12)) {
        const r = el.getBoundingClientRect();
        if (r.x > window.innerWidth * 0.4) { computeY = r.y; break; }
      }
    }
    if (computeY != null) {
      for (const el of candidates) {
        const r = el.getBoundingClientRect();
        if (r.x < window.innerWidth * 0.45) continue;
        if (r.y < computeY - 10 || r.y > computeY + 220) continue;
        const t = (el.innerText || el.getAttribute("aria-label") || "").trim().replace(/\\s+/g, " ");
        if (!t || t.length > 30) continue;
        if (t === COMPUTE) continue;
        near.push({
          label: t.slice(0, 40),
          tag: el.tagName,
          role: el.getAttribute("role"),
          ariaSelected: el.getAttribute("aria-selected"),
          dataState: el.getAttribute("data-state"),
          x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        });
      }
    }
    // Dedup near by label+y
    const seen = new Set();
    const nearDedup = [];
    for (const n of near) {
      const k = n.label + "@" + n.y;
      if (seen.has(k)) continue;
      seen.add(k);
      nearDedup.push(n);
    }
    return JSON.stringify({ tabLike, near: nearDedup, computeY, vw: window.innerWidth, vh: window.innerHeight });
  })()`);
}

async function clickTabByLabel(label) {
  return await evalJSON(`(() => {
    const want = ${JSON.stringify(label)};
    const base = want.replace(/\\s*\\(\\d+\\)\\s*$/, "").trim();
    const candidates = Array.from(document.querySelectorAll("button,[role='tab'],[role='button'],a"));
    for (const el of candidates) {
      const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
      const al = (el.getAttribute("aria-label") || "").trim();
      const title = (el.getAttribute("title") || "").trim();
      const label = t || al || title;
      if (!label) continue;
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.45) continue;
      if (r.width < 8 || r.height < 8) continue;
      const hit = label === want || label.startsWith(base) || al === want || al.startsWith(base);
      if (!hit) continue;
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      el.click();
      return JSON.stringify({ ok: true, text: label, tag: el.tagName, role: el.getAttribute("role"), rect: { x:r.x, y:r.y, w:r.width, h:r.height } });
    }
    return JSON.stringify({ ok: false, want });
  })()`);
}

async function collect() {
  return await evalJSON(`(() => {
    const s = getComputedStyle(document.documentElement);
    const pick = ["background","foreground","primary","sidebar","radius","font-sans","link"];
    const rootVars = {};
    for (const k of pick) rootVars[k] = s.getPropertyValue("--" + k).trim();
    const bodyText = (document.body && document.body.innerText || "").replace(/\\s+/g," ").trim().slice(0, 4000);
    // right panel snippet: elements in right third
    let rightText = "";
    const rights = Array.from(document.querySelectorAll("aside, [class*='right'], [class*='panel'], [class*='sidebar']"));
    for (const el of rights) {
      const r = el.getBoundingClientRect();
      if (r.x < window.innerWidth * 0.5) continue;
      if (r.width < 80 || r.height < 80) continue;
      const t = (el.innerText || "").replace(/\\s+/g, " ").trim();
      if (t.length > rightText.length) rightText = t.slice(0, 1500);
    }
    if (!rightText) {
      // fallback: collect text from right half
      const chunks = [];
      for (const el of document.querySelectorAll("button,div,p,span,h1,h2,h3,li")) {
        const r = el.getBoundingClientRect();
        if (r.x < window.innerWidth * 0.55) continue;
        if (r.width < 20 || r.height < 10) continue;
        const t = (el.innerText || "").trim();
        if (t && t.length < 120) chunks.push(t);
      }
      rightText = [...new Set(chunks)].slice(0, 40).join(" | ").slice(0, 1500);
    }
    return JSON.stringify({
      title: document.title,
      realPath: location.pathname + location.search + location.hash,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute("href")).filter(Boolean),
      rootVars,
      nodeCount: document.querySelectorAll("*").length,
      classCount: document.querySelectorAll("[class]").length,
      bodyText,
      rightText,
    });
  })()`);
}

function slugFor(label) {
  const base = label.replace(/\\s*\\(\\d+\\)\\s*$/, "").trim();
  if (LABEL[base]) return "ui__compute_" + LABEL[base];
  // chinese map
  if (base.includes("\u673a\u5668") || /^Machines/i.test(base)) return "ui__compute_machines";
  if (base.includes("\u540e\u53f0") || /^Background/i.test(base)) return "ui__compute_background";
  if (base.includes("\u4f5c\u4e1a") || /^Jobs/i.test(base)) return "ui__compute_jobs";
  if (base.includes("\u8fd0\u884c") || /^Runs/i.test(base)) return "ui__compute_runs";
  const slug = base.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/gi, "_").replace(/^_|_$/g, "").slice(0, 40);
  return "ui__compute_" + (slug || "unknown");
}

function validate(slug, label, data, prevRight) {
  const right = data.rightText || "";
  const body = data.bodyText || "";
  const base = label.replace(/\\s*\\(\\d+\\)\\s*$/, "").trim();
  const markers = {
    ui__compute_machines: ["\u673a\u5668", "Machine", "CPU", "GPU", "\u6838", "memory", "Memory", "\u5b9e\u4f8b"],
    ui__compute_background: ["\u540e\u53f0", "Background", "\u4efb\u52a1", "pending", "\u6682\u65e0"],
    ui__compute_jobs: ["\u4f5c\u4e1a", "Job", "HPC", "queue", "\u961f\u5217", "\u6682\u65e0"],
    ui__compute_runs: ["\u8fd0\u884c", "Run", "\u6d41\u6c34\u7ebf", "pipeline", "\u6682\u65e0\u6d41\u6c34\u7ebf\u8fd0\u884c"],
  };
  const ms = markers[slug] || [base];
  const hits = ms.filter((m) => right.includes(m) || body.includes(m));
  const changed = prevRight && right && right !== prevRight;
  const ok = hits.length > 0 || changed || (data.nodeCount > 200);
  return { ok, hits, changed: !!changed };
}

console.log("goto task", TASK);
await goto(TASK);
await dismiss();
await sleep(800);

let opened = await ensureComputeOpen();
console.log("ensureCompute", opened);
await sleep(1500);
opened = await ensureComputeOpen();
console.log("ensureCompute2", opened);
await sleep(1000);

let listed = await listComputeTabs();
console.log("tabs", JSON.stringify(listed, null, 2));
writeFileSync(join(OUT, "_compute_tabs_probe.json"), JSON.stringify(listed, null, 2), "utf8");

// Prefer tabLike; if empty use near filtered
let tabs = listed.tabLike || [];
if (tabs.length < 2 && listed.near) {
  const known = listed.near.filter((n) =>
    /机器|后台|作业|运行|Machines|Background|Jobs|Runs/.test(n.label)
  );
  if (known.length) tabs = known;
}

// Dedup by slug-ish label base, keep order left-to-right
tabs = tabs.sort((a, b) => a.x - b.x || a.y - b.y);
const seenSlug = new Set();
const unique = [];
for (const t of tabs) {
  const s = slugFor(t.label);
  if (seenSlug.has(s)) continue;
  seenSlug.add(s);
  unique.push({ ...t, slug: s });
}
console.log("unique tabs", unique.length, unique.map((t) => t.label + "->" + t.slug));

const report = [];
let prevRight = "";
for (const tab of unique) {
  let retries = 0;
  let finalOk = false;
  let failReason = null;
  let data = null;
  let v = null;
  try {
    let clicked = await clickTabByLabel(tab.label);
    console.log("click1", tab.slug, clicked);
    if (!clicked?.ok && tab.x != null) {
      await clickAt(tab.x + Math.max(4, tab.w / 2), tab.y + Math.max(4, tab.h / 2));
      clicked = { ok: true, via: "coords", text: tab.label, rect: { x: tab.x, y: tab.y, w: tab.w, h: tab.h } };
    }
    if (!clicked?.ok) {
      report.push({ slug: tab.slug, label: tab.label, nodes: 0, retries: 0, ok: false, failReason: "click_miss" });
      continue;
    }
    if (clicked.rect) await clickAt(clicked.rect.x + clicked.rect.w / 2, clicked.rect.y + clicked.rect.h / 2);
    await sleep(2000);
    data = await collect();
    v = validate(tab.slug, tab.label, data, prevRight);
    console.log("probe1", tab.slug, "nodes="+data.nodeCount, "hits="+JSON.stringify(v.hits), "changed="+v.changed, "right=", (data.rightText||"").slice(0,120));

    if (!v.ok || v.hits.length === 0) {
      retries = 1;
      console.log("RETRY", tab.slug);
      clicked = await clickTabByLabel(tab.label);
      if (clicked?.ok && clicked.rect) await clickAt(clicked.rect.x + clicked.rect.w / 2, clicked.rect.y + clicked.rect.h / 2);
      else if (tab.x != null) await clickAt(tab.x + tab.w / 2, tab.y + tab.h / 2);
      await sleep(2000);
      data = await collect();
      v = validate(tab.slug, tab.label, data, prevRight);
      console.log("probe2", tab.slug, "nodes="+data.nodeCount, "hits="+JSON.stringify(v.hits), "ok="+v.ok);
    }

    writeFileSync(join(OUT, tab.slug + ".html"), data.html, "utf8");
    const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    writeFileSync(join(OUT, tab.slug + ".png"), Buffer.from(shot.data, "base64"));
    prevRight = data.rightText || prevRight;
    finalOk = v.ok;
    failReason = v.ok ? null : "weak_content";

    // update index
    const { readFileSync, existsSync, readdirSync } = await import("node:fs");
    const indexPath = join(OUT, "index.json");
    let idx = { pages: [] };
    try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
    const entry = {
      path: TASK + "#" + tab.slug,
      realPath: data.realPath,
      slug: tab.slug,
      title: data.title,
      nodeCount: data.nodeCount,
      classCount: data.classCount,
      stylesheets: data.stylesheets,
      rootVars: data.rootVars,
      kind: "compute-tab",
      tabLabel: tab.label,
      empty: !finalOk,
      markerHits: v.hits,
      capturedAt: new Date().toISOString(),
    };
    const bySlug = new Map((idx.pages || []).map((x) => [x.slug, x]));
    bySlug.set(tab.slug, entry);
    const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\\.html$/, ""));
    writeFileSync(indexPath, JSON.stringify({
      capturedAt: new Date().toISOString(),
      origin: ORIGIN,
      viewport: { width: 1680, height: 1050 },
      totalOnDisk: disk.length,
      pages: [...bySlug.values()],
      diskSlugs: disk.sort(),
      lastComputeTabs: report.concat([{ slug: tab.slug, label: tab.label, nodes: data.nodeCount, retries, ok: finalOk, failReason, hits: v.hits, rightSnippet: (data.rightText||"").slice(0,200) }]),
      note: "compute panel tabs capture",
    }, null, 2));

    report.push({
      slug: tab.slug,
      label: tab.label,
      nodes: data.nodeCount,
      retries,
      ok: finalOk,
      failReason,
      hits: v.hits,
      rightSnippet: (data.rightText || "").slice(0, 220),
    });
    console.log(finalOk ? "OK" : "FAIL", tab.slug, "nodes="+data.nodeCount, "retries="+retries);
  } catch (e) {
    report.push({ slug: tab.slug, label: tab.label, nodes: 0, retries, ok: false, failReason: String(e.message || e) });
    console.log("ERR", tab.slug, e.message || e);
  }
}

writeFileSync(join(OUT, "_compute_tabs_report.json"), JSON.stringify({ discovered: unique, report, tabCount: unique.length }, null, 2), "utf8");
console.log("DONE tabCount="+unique.length);
console.log(JSON.stringify(report, null, 2));
cdp.close();
process.exit(0);
