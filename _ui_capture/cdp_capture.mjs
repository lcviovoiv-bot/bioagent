/**
 * CDP 全站采集（由我这边跑，不需要你操作）
 * 前置：你先双击 start_debug_chrome.bat，Chrome 里 biomni 处于已登录状态。
 *
 * node D:/Bioserver/_ui_capture/cdp_capture.mjs
 *
 * 产出：D:/Bioserver/_ui_capture/pages/<slug>.html / .png  +  index.json
 */

import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const MAX_PAGES = 90;
const VIEW = { width: 1680, height: 1050 };

const SEEDS = [
  "/",
  "/workbench",
  "/projects",
  "/skills",
  "/pipelines",
  "/help",
  "/account",
  "/billing",
  "/settings",
  "/files",
  "/hpc-jobs",
  "/sessions",
];

mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function slugOf(path) {
  const s = path.replace(/[^a-zA-Z0-9/_-]+/g, "_").replace(/^\/|\/$/g, "").replace(/\//g, "__");
  return s || "root";
}

function normPath(href) {
  try {
    const u = new URL(href, ORIGIN);
    if (u.origin !== ORIGIN) return null;
    const p = u.pathname.replace(/\/+$/, "") || "/";
    if (/^\/(_next|api|static|assets|favicon)/.test(p)) return null;
    if (/\.(js|css|png|jpg|jpeg|svg|webp|ico|woff2?|map|json|txt|pdf)$/i.test(p)) return null;
    return p;
  } catch {
    return null;
  }
}

/* ── 找页面 target ──────────────────────────────────────────────── */

async function pickTarget() {
  const list = await (await fetch(`${ENDPOINT}/json/list`)).json();
  const pages = list.filter((t) => t.type === "page");
  const match = pages.find((t) => (t.url || "").includes("phylo.bio"));
  if (match) return match;
  const created = await (await fetch(`${ENDPOINT}/json/new?about:blank`, { method: "PUT" })).json();
  return created;
}

/* ── 极简 CDP 客户端 ───────────────────────────────────────────── */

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
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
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
      const fn = (p) => {
        if (done) return;
        done = true;
        resolve(p);
      };
      this.on(method, fn);
      if (timeoutMs) setTimeout(() => fn(null), timeoutMs);
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* noop */
    }
  }
}

/* ── 主流程 ────────────────────────────────────────────────────── */

const target = await pickTarget();
if (!target?.webSocketDebuggerUrl) {
  console.error("找不到可用的调试 target。请先运行 start_debug_chrome.bat");
  process.exit(1);
}

const cdp = new CDP(target.webSocketDebuggerUrl);
await cdp.ready;
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");
await cdp.send("Emulation.setDeviceMetricsOverride", {
  width: VIEW.width,
  height: VIEW.height,
  deviceScaleFactor: 1,
  mobile: false,
});

const seen = new Set();
const queue = [];
const pages = [];
const failures = [];

function enqueue(p) {
  if (!p || seen.has(p) || pages.length + queue.length >= MAX_PAGES) return;
  seen.add(p);
  queue.push(p);
}
SEEDS.map(normPath).forEach(enqueue);

while (queue.length && pages.length < MAX_PAGES) {
  const path = queue.shift();
  const idx = pages.length + 1;
  process.stdout.write(`[${idx}] ${path} … `);

  try {
    const loaded = cdp.once("Page.loadEventFired", 25000);
    await cdp.send("Page.navigate", { url: ORIGIN + path });
    await loaded;
    await sleep(3200); // 等客户端渲染 + 数据请求

    const res = await cdp.send("Runtime.evaluate", {
      expression: `(() => {
        const out = {
          title: document.title,
          realPath: location.pathname,
          h1: (document.querySelector('h1') || {}).textContent || '',
          html: document.documentElement.outerHTML,
          stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute('href')).filter(Boolean),
          rootVars: (() => {
            const s = getComputedStyle(document.documentElement);
            const pick = ['background','foreground','primary','sidebar','radius','font-sans','link'];
            const o = {};
            for (const k of pick) o[k] = s.getPropertyValue('--' + k).trim();
            return o;
          })(),
          nodeCount: document.querySelectorAll('*').length,
          classCount: document.querySelectorAll('[class]').length,
          links: Array.from(document.querySelectorAll('a[href]')).map(a => a.getAttribute('href')),
        };
        return JSON.stringify(out);
      })()`,
      returnByValue: true,
      awaitPromise: false,
    });

    const data = JSON.parse(res.result.value);
    const slug = slugOf(data.realPath || path);

    writeFileSync(join(OUT, `${slug}.html`), data.html, "utf8");

    const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    writeFileSync(join(OUT, `${slug}.png`), Buffer.from(shot.data, "base64"));

    pages.push({
      path,
      realPath: data.realPath,
      slug,
      title: data.title,
      h1: data.h1,
      nodeCount: data.nodeCount,
      classCount: data.classCount,
      stylesheets: data.stylesheets,
      rootVars: data.rootVars,
    });

    data.links.map(normPath).forEach(enqueue);
    console.log(`ok  ${data.title || "(无标题)"}  nodes=${data.nodeCount} class=${data.classCount}`);
  } catch (e) {
    failures.push({ path, error: String(e && e.message ? e.message : e) });
    console.log(`FAIL ${e && e.message ? e.message : e}`);
  }

  await sleep(400);
}

writeFileSync(
  join(OUT, "index.json"),
  JSON.stringify(
    { capturedAt: new Date().toISOString(), origin: ORIGIN, viewport: VIEW, total: pages.length, pages, failures },
    null,
    2,
  ),
  "utf8",
);

console.log(`\n完成：${pages.length} 页 → ${OUT}`);
if (failures.length) console.log(`失败 ${failures.length}：`, failures);

cdp.close();
process.exit(0);
