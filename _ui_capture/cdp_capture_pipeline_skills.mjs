import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const VIEW = { width: 1680, height: 1050 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CARDS = [
  {
    title: "从分析开始",
    titleEn: "Start from analysis",
    slugBase: "pipelines__skill_from_analysis",
    expectOverview: ["pipeline-from-analysis", "Primary markdown", "Nextflow", "Turn this session"],
    expectFiles: ["SKILL.md", "scripts", "Files", "extract_trace"],
  },
  {
    title: "创建可复用模块",
    titleEn: "Create reusable modules",
    slugBase: "pipelines__skill_reusable_modules",
    expectOverview: ["pipeline-module", "Primary markdown", "module", "Nextflow"],
    expectFiles: ["SKILL.md", "scripts", "Files"],
  },
  {
    title: "为 HPC 验证",
    titleEn: "Validate for HPC",
    slugBase: "pipelines__skill_hpc_validate",
    expectOverview: ["pipeline-hpc", "Primary markdown", "HPC", "validate"],
    expectFiles: ["SKILL.md", "scripts", "Files"],
  },
];

const OPEN_SKILL = "打开技能";
const BACK = "返回中心";
const TAB_OVERVIEW = "Overview";
const TAB_FILES = "Files";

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
  await sleep(2000);
}

async function pressKey(key) {
  const d = { Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 } }[key] || { key, code: key };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...d });
}

async function clickAt(x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

async function openSkillCard(cardTitle, cardTitleEn) {
  return await evalJSON(`(() => {
    const titles = ${JSON.stringify([cardTitle, cardTitleEn])};
    const openLabel = ${JSON.stringify(OPEN_SKILL)};
    // Find cards / sections containing the title, then click "打开技能" inside
    const all = Array.from(document.querySelectorAll("a,button,[role='button'],div,section,article,li"));
    for (const title of titles) {
      // Prefer containers that include both title and open link
      const containers = all.filter(el => {
        const t = (el.innerText || "").replace(/\\s+/g, " ");
        return t.includes(title) && t.includes(openLabel) && t.length < 600;
      });
      // Prefer smallest container
      containers.sort((a, b) => (a.innerText||"").length - (b.innerText||"").length);
      for (const box of containers.slice(0, 8)) {
        const link = Array.from(box.querySelectorAll("a,button,[role='button'],span")).find(el => {
          const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
          return t.includes(openLabel);
        });
        if (!link) continue;
        let target = link.tagName === "SPAN"
          ? (link.closest("a,button,[role='button']") || link)
          : link;
        target.scrollIntoView({ block: "center", inline: "nearest" });
        const r = target.getBoundingClientRect();
        target.click();
        return JSON.stringify({
          ok: true,
          title,
          text: (target.innerText || "").trim().slice(0, 80),
          tag: target.tagName,
          href: target.getAttribute && target.getAttribute("href"),
          rect: { x: r.x, y: r.y, w: r.width, h: r.height },
        });
      }
    }
    // Fallback: any "打开技能" whose nearest heading-ish sibling matches
    const opens = Array.from(document.querySelectorAll("a,button,[role='button'],span")).filter(el =>
      (el.innerText || "").includes(openLabel)
    );
    return JSON.stringify({
      ok: false,
      openCount: opens.length,
      openTexts: opens.slice(0, 6).map(el => (el.innerText || "").trim().slice(0, 40)),
      tried: titles,
    });
  })()`);
}

async function clickByText(matchers, exact = false) {
  return await evalJSON(`(() => {
    const matchers = ${JSON.stringify(matchers)};
    const exact = ${exact ? "true" : "false"};
    const els = Array.from(document.querySelectorAll('button,a,[role="button"],[role="tab"],[role="menuitem"],span'));
    for (const m of matchers) {
      for (const el of els) {
        const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
        const al = (el.getAttribute("aria-label") || "").trim();
        const hit = exact
          ? (t === m || al === m)
          : (t === m || al === m || t.startsWith(m) || (t.includes(m) && t.length < 60));
        if (!hit) continue;
        let target = el.tagName === "SPAN"
          ? (el.closest('button,a,[role="button"],[role="tab"]') || el)
          : el;
        target.scrollIntoView({ block: "center", inline: "nearest" });
        const r = target.getBoundingClientRect();
        target.click();
        return JSON.stringify({ ok: true, text: t || al, tag: target.tagName, rect: { x: r.x, y: r.y, w: r.width, h: r.height } });
      }
    }
    return JSON.stringify({ ok: false, tried: matchers });
  })()`);
}

async function collect() {
  return await evalJSON(`(() => {
    const s = getComputedStyle(document.documentElement);
    const pick = ["background","foreground","primary","sidebar","radius","font-sans","link"];
    const rootVars = {};
    for (const k of pick) rootVars[k] = s.getPropertyValue("--" + k).trim();
    const bodyText = (document.body && document.body.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 4000);
    const activeTab = (() => {
      const tabs = Array.from(document.querySelectorAll('[role="tab"],button,a')).filter(el => {
        const t = (el.innerText || "").trim();
        return t === "Overview" || t === "Files";
      });
      for (const el of tabs) {
        const aria = el.getAttribute("aria-selected");
        const cls = String(el.className || "");
        if (aria === "true" || /active|selected|underline|border-b/.test(cls)) {
          return (el.innerText || "").trim();
        }
      }
      return null;
    })();
    return JSON.stringify({
      title: document.title,
      realPath: location.pathname + location.search + location.hash,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute("href")).filter(Boolean),
      rootVars,
      nodeCount: document.querySelectorAll("*").length,
      classCount: document.querySelectorAll("[class]").length,
      bodyText,
      activeTab,
    });
  })()`);
}

function isEmptyShell(data) {
  const bodyTextLen = (data.bodyText || "").trim().length;
  return data.nodeCount <= 25 || bodyTextLen < 40;
}

function validateTab(kind, bodyText, expectMarkers) {
  const text = bodyText || "";
  const hits = (expectMarkers || []).filter((m) => text.includes(m));
  if (kind === "overview") {
    const rich =
      hits.length >= 1 ||
      /Primary markdown|SKILL\.md|Turn this|pipeline-|Nextflow|markdown/i.test(text);
    return { ok: rich && text.length > 200, hits, sample: text.slice(0, 180) };
  }
  // files
  const rich =
    hits.length >= 1 ||
    /SKILL\.md|scripts\/|\.py|\.md|file tree|Directory|文件夹|文件/.test(text) ||
    (text.includes("Files") && (text.includes(".md") || text.includes("scripts")));
  return { ok: rich && text.length > 80, hits, sample: text.slice(0, 180) };
}

function upsertIndex(entry, report) {
  const indexPath = join(OUT, "index.json");
  let idx = { pages: [] };
  try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
  const bySlug = new Map((idx.pages || []).map((x) => [x.slug, x]));
  bySlug.set(entry.slug, entry);
  const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\.html$/, ""));
  writeFileSync(
    indexPath,
    JSON.stringify(
      {
        capturedAt: new Date().toISOString(),
        origin: ORIGIN,
        viewport: VIEW,
        totalOnDisk: disk.length,
        pages: [...bySlug.values()],
        diskSlugs: disk.sort(),
        lastPipelineSkills: report,
        note: "pipeline skill Overview/Files captures",
      },
      null,
      2
    )
  );
}

async function dumpPage(slug, meta) {
  let data = await collect();
  let retries = 0;
  if (isEmptyShell(data)) {
    retries = 1;
    console.log("EMPTY shell, wait+retry", slug, "nodes=" + data.nodeCount);
    await sleep(2000);
    data = await collect();
  }
  const v = validateTab(meta.tab, data.bodyText, meta.expect);
  if (!v.ok && retries === 0) {
    retries = 1;
    console.log("WEAK content, wait+retry", slug, v);
    await sleep(2000);
    data = await collect();
  }
  const v2 = validateTab(meta.tab, data.bodyText, meta.expect);
  writeFileSync(join(OUT, slug + ".html"), data.html, "utf8");
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  const entry = {
    path: data.realPath,
    realPath: data.realPath,
    slug,
    title: data.title,
    nodeCount: data.nodeCount,
    classCount: data.classCount,
    stylesheets: data.stylesheets,
    rootVars: data.rootVars,
    kind: "pipeline_skill_" + meta.tab,
    tab: meta.tab,
    card: meta.card,
    empty: !v2.ok,
    markerHits: v2.hits,
    capturedAt: new Date().toISOString(),
  };
  return {
    entry,
    report: {
      slug,
      nodes: data.nodeCount,
      tab: meta.tab,
      card: meta.card,
      retries,
      ok: v2.ok,
      failReason: v2.ok ? null : "weak_or_wrong_tab",
      activeTab: data.activeTab,
      realPath: data.realPath,
      markerHits: v2.hits,
      bodySnippet: (data.bodyText || "").slice(0, 220),
    },
  };
}

const report = [];

console.log("goto /pipelines");
await goto("/pipelines");
await sleep(500);

for (const card of CARDS) {
  console.log("=== CARD", card.title, "===");
  // Ensure we are on pipelines center
  const cur = await evalJSON(`JSON.stringify({ path: location.pathname, text: (document.body.innerText||"").slice(0,80) })`);
  if (!(cur.path || "").includes("/pipelines") || (cur.text || "").includes("返回中心")) {
    console.log("re-nav pipelines, was", cur);
    await goto("/pipelines");
  }

  let opened = await openSkillCard(card.title, card.titleEn);
  console.log("open", card.title, opened);
  if (!opened?.ok) {
    // try again after short wait
    await sleep(1000);
    opened = await openSkillCard(card.title, card.titleEn);
    console.log("open2", card.title, opened);
  }
  if (!opened?.ok) {
    for (const tab of ["overview", "files"]) {
      const slug = card.slugBase + "__" + tab;
      report.push({
        slug, nodes: 0, tab, card: card.title, retries: 0, ok: false,
        failReason: "open_skill_miss", openDetail: opened,
      });
    }
    continue;
  }
  if (opened.rect) {
    await clickAt(opened.rect.x + opened.rect.w / 2, opened.rect.y + opened.rect.h / 2);
  }
  await sleep(2000);

  // Overview (default)
  {
    // Make sure Overview tab is active
    const ov = await clickByText([TAB_OVERVIEW], true);
    console.log("tab Overview click", ov);
    await sleep(2000);
    const slug = card.slugBase + "__overview";
    const { entry, report: r } = await dumpPage(slug, {
      tab: "overview",
      card: card.title,
      expect: card.expectOverview,
    });
    report.push(r);
    upsertIndex(entry, report);
    console.log(r.ok ? "OK" : "FAIL", slug, "nodes=" + r.nodes, "retries=" + r.retries, r.realPath);
  }

  // Files
  {
    const fl = await clickByText([TAB_FILES], true);
    console.log("tab Files click", fl);
    if (fl?.ok && fl.rect) await clickAt(fl.rect.x + fl.rect.w / 2, fl.rect.y + fl.rect.h / 2);
    await sleep(2000);
    const slug = card.slugBase + "__files";
    const { entry, report: r } = await dumpPage(slug, {
      tab: "files",
      card: card.title,
      expect: card.expectFiles,
    });
    report.push(r);
    upsertIndex(entry, report);
    console.log(r.ok ? "OK" : "FAIL", slug, "nodes=" + r.nodes, "retries=" + r.retries, r.realPath);
  }

  // Back to center
  let back = await clickByText([BACK, "Back to hub", "Back"], false);
  console.log("back", back);
  if (back?.ok && back.rect) await clickAt(back.rect.x + back.rect.w / 2, back.rect.y + back.rect.h / 2);
  await sleep(2000);
  const after = await evalJSON(`JSON.stringify({ path: location.pathname })`);
  if (!(after.path || "").includes("/pipelines") || (after.path || "").includes("skill")) {
    console.log("back miss, force goto /pipelines", after);
    await goto("/pipelines");
  }
}

writeFileSync(join(OUT, "_pipeline_skills_report.json"), JSON.stringify(report, null, 2), "utf8");
console.log("DONE");
console.log(JSON.stringify(report, null, 2));
cdp.close();
process.exit(0);
