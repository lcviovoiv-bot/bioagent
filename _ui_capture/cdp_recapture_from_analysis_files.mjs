import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const VIEW = { width: 1680, height: 1050 };
const SKILL = "/skills/skill_3b0f28f5e91e373bd891d0fcc1078bde";
const SLUG = "pipelines__skill_from_analysis__files";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
await cdp.send("Emulation.setDeviceMetricsOverride", {
  width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false,
});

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
  await sleep(2000);
}

async function clickAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function clickFilesTabNearOverview() {
  return await evalJSON(`(() => {
    const tabs = Array.from(document.querySelectorAll('button,[role="tab"],a'));
    const overview = tabs.find(el => (el.innerText || "").trim() === "Overview");
    if (!overview) return JSON.stringify({ ok: false, reason: "no_overview_tab" });
    // Prefer sibling Files next to Overview
    const parent = overview.parentElement;
    let files = null;
    if (parent) {
      files = Array.from(parent.querySelectorAll('button,[role="tab"],a')).find(el => (el.innerText || "").trim() === "Files");
    }
    if (!files) {
      // nearest Files by Y position
      const or = overview.getBoundingClientRect();
      const candidates = tabs.filter(el => (el.innerText || "").trim() === "Files");
      candidates.sort((a, b) => {
        const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect();
        return Math.abs(ar.y - or.y) - Math.abs(br.y - or.y) || Math.abs(ar.x - or.x) - Math.abs(br.x - or.x);
      });
      files = candidates[0];
    }
    if (!files) return JSON.stringify({ ok: false, reason: "no_files_tab" });
    files.scrollIntoView({ block: "center" });
    const r = files.getBoundingClientRect();
    files.click();
    return JSON.stringify({ ok: true, text: (files.innerText||"").trim(), tag: files.tagName, rect: { x:r.x, y:r.y, w:r.width, h:r.height }, parentTag: parent && parent.tagName });
  })()`);
}

async function collect() {
  return await evalJSON(`(() => {
    const s = getComputedStyle(document.documentElement);
    const pick = ["background","foreground","primary","sidebar","radius","font-sans","link"];
    const rootVars = {};
    for (const k of pick) rootVars[k] = s.getPropertyValue("--" + k).trim();
    const bodyText = (document.body && document.body.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 4000);
    return JSON.stringify({
      title: document.title,
      realPath: location.pathname + location.search + location.hash,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute("href")).filter(Boolean),
      rootVars,
      nodeCount: document.querySelectorAll("*").length,
      classCount: document.querySelectorAll("[class]").length,
      bodyText,
      hasPrimary: bodyText.includes("Primary markdown"),
      hasSkillMd: bodyText.includes("SKILL.md"),
      hasScripts: /scripts\\//.test(bodyText) || bodyText.includes("scripts"),
      hasFilesTab: bodyText.includes("Files"),
      hasOverviewTab: bodyText.includes("Overview"),
    });
  })()`);
}

console.log("goto skill", SKILL);
await goto(SKILL);
await sleep(500);

let click = await clickFilesTabNearOverview();
console.log("files tab", click);
if (!click?.ok) {
  console.log("FAIL open files tab", click);
  cdp.close();
  process.exit(1);
}
if (click.rect) await clickAt(click.rect.x + click.rect.w / 2, click.rect.y + click.rect.h / 2);
await sleep(2000);

let data = await collect();
let retries = 0;
const weak = () => !data.hasSkillMd && !data.hasScripts || data.hasPrimary || data.nodeCount < 100 || (data.realPath || "").includes("/new");
if (weak()) {
  retries = 1;
  console.log("weak1", { nodes: data.nodeCount, path: data.realPath, hasPrimary: data.hasPrimary, hasSkillMd: data.hasSkillMd });
  await sleep(2000);
  // re-click if navigated away
  if (!(data.realPath || "").includes("/skills/")) {
    await goto(SKILL);
    click = await clickFilesTabNearOverview();
    if (click?.ok && click.rect) await clickAt(click.rect.x + click.rect.w / 2, click.rect.y + click.rect.h / 2);
    await sleep(2000);
  } else {
    click = await clickFilesTabNearOverview();
    if (click?.ok && click.rect) await clickAt(click.rect.x + click.rect.w / 2, click.rect.y + click.rect.h / 2);
    await sleep(2000);
  }
  data = await collect();
}

const ok = data.hasSkillMd && !data.hasPrimary && (data.realPath || "").includes("/skills/");
writeFileSync(join(OUT, SLUG + ".html"), data.html, "utf8");
const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
writeFileSync(join(OUT, SLUG + ".png"), Buffer.from(shot.data, "base64"));

const entry = {
  path: data.realPath,
  realPath: data.realPath,
  slug: SLUG,
  title: data.title,
  nodeCount: data.nodeCount,
  classCount: data.classCount,
  stylesheets: data.stylesheets,
  rootVars: data.rootVars,
  kind: "pipeline_skill_files",
  tab: "files",
  card: "从分析开始",
  empty: !ok,
  markerHits: [data.hasSkillMd && "SKILL.md", data.hasScripts && "scripts", data.hasFilesTab && "Files"].filter(Boolean),
  capturedAt: new Date().toISOString(),
};

const indexPath = join(OUT, "index.json");
let idx = { pages: [] };
try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
const bySlug = new Map((idx.pages || []).map((x) => [x.slug, x]));
bySlug.set(SLUG, entry);
const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\\.html$/, ""));
const reportItem = {
  slug: SLUG,
  nodes: data.nodeCount,
  tab: "files",
  card: "从分析开始",
  retries,
  ok,
  failReason: ok ? null : "weak_or_wrong_tab",
  realPath: data.realPath,
  hasPrimary: data.hasPrimary,
  hasSkillMd: data.hasSkillMd,
  hasScripts: data.hasScripts,
  bodySnippet: (data.bodyText || "").slice(0, 300),
};
writeFileSync(indexPath, JSON.stringify({
  capturedAt: new Date().toISOString(),
  origin: ORIGIN,
  viewport: VIEW,
  totalOnDisk: disk.length,
  pages: [...bySlug.values()],
  diskSlugs: disk.sort(),
  lastFromAnalysisFiles: reportItem,
  note: idx.note || "pipeline skill captures",
}, null, 2));

// also patch report file
try {
  const rp = join(OUT, "_pipeline_skills_report.json");
  let arr = JSON.parse(readFileSync(rp, "utf8"));
  arr = arr.map((x) => x.slug === SLUG ? reportItem : x);
  writeFileSync(rp, JSON.stringify(arr, null, 2));
} catch {}

console.log(ok ? "OK" : "FAIL", JSON.stringify(reportItem, null, 2));
cdp.close();
process.exit(ok ? 0 : 2);
