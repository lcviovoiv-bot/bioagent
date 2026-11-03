import { writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const VIEW = { width: 1680, height: 1050 };
const MAX_PAGES = 55;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

function slugOf(path) {
  const s = String(path).replace(/[^a-zA-Z0-9/_-]+/g, "_").replace(/^\/|\/$/g, "").replace(/\//g, "__");
  return s || "root";
}
function isJunkPath(p) {
  if (!p) return true;
  if (/\.(png|jpe?g|gif|svg|ico|webp|css|js|map|woff2?|txt|pdf)$/i.test(p)) return true;
  if (/\/page-[a-f0-9]+/i.test(p)) return true; // next chunk-ish false positives
  if (/^\/(_next|api|static|assets|favicon)/.test(p)) return true;
  return false;
}

async function pickTarget() {
  const list = await (await fetch(`${ENDPOINT}/json/list`)).json();
  const pages = list.filter((t) => t.type === "page");
  return pages.find((t) => (t.url || "").includes("phylo.bio")) || pages[0];
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0; this.pending = new Map(); this.handlers = new Map();
    this.ready = new Promise((res, rej) => { this.ws.addEventListener("open", () => res()); this.ws.addEventListener("error", (e) => rej(e)); });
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
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  on(method, fn) { if (!this.handlers.has(method)) this.handlers.set(method, []); this.handlers.get(method).push(fn); }
  once(method, timeoutMs) {
    return new Promise((resolve) => { let done=false; const fn=(p)=>{ if(done)return; done=true; resolve(p); }; this.on(method, fn); if (timeoutMs) setTimeout(()=>fn(null), timeoutMs); });
  }
  close() { try { this.ws.close(); } catch {} }
}

const target = await pickTarget();
if (!target?.webSocketDebuggerUrl) { console.error("NO_TARGET"); process.exit(1); }
const cdp = new CDP(target.webSocketDebuggerUrl);
await cdp.ready;
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");
await cdp.send("Emulation.setDeviceMetricsOverride", { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false });

const pages = [];
const failures = [];
const seen = new Set();
// preload existing ui__/meaningful dumps as seen so we don't thrash
for (const f of readdirSync(OUT)) {
  if (f.endsWith(".html")) seen.add(f.replace(/\.html$/, ""));
}

function saveIndex() {
  writeFileSync(join(OUT, "index.json"), JSON.stringify({
    capturedAt: new Date().toISOString(),
    origin: ORIGIN,
    viewport: VIEW,
    total: pages.length,
    target: MAX_PAGES,
    pages,
    failures,
    note: "Routes + no-URL UI (帮助等). Junk asset paths filtered.",
  }, null, 2));
}

async function dump(name, meta = {}) {
  const slug = slugOf(name);
  if (seen.has(slug)) { console.log(`skip dup ${slug}`); return null; }
  seen.add(slug);
  const res = await cdp.send("Runtime.evaluate", {
    expression: `(() => {
      const s = getComputedStyle(document.documentElement);
      const pick = ['background','foreground','primary','sidebar','radius','font-sans','link'];
      const rootVars = {};
      for (const k of pick) rootVars[k] = s.getPropertyValue('--' + k).trim();
      return JSON.stringify({
        title: document.title,
        realPath: location.pathname + location.search + location.hash,
        html: document.documentElement.outerHTML,
        stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute('href')).filter(Boolean),
        rootVars,
        nodeCount: document.querySelectorAll('*').length,
        classCount: document.querySelectorAll('[class]').length,
      });
    })()`,
    returnByValue: true,
  });
  const data = JSON.parse(res.result.value);
  writeFileSync(join(OUT, `${slug}.html`), data.html, "utf8");
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, `${slug}.png`), Buffer.from(shot.data, "base64"));
  const rec = { path: name, realPath: data.realPath, slug, title: data.title, nodeCount: data.nodeCount, classCount: data.classCount, stylesheets: data.stylesheets, rootVars: data.rootVars, kind: meta.kind || "route" };
  pages.push(rec);
  console.log(`ok  ${name}  nodes=${data.nodeCount} url=${data.realPath} kind=${rec.kind}`);
  if (pages.length % 5 === 0) saveIndex();
  return data;
}

async function goto(path) {
  const loaded = cdp.once("Page.loadEventFired", 25000);
  await cdp.send("Page.navigate", { url: ORIGIN + path });
  await loaded;
  await sleep(3000);
}
async function currentPath() {
  const r = await cdp.send("Runtime.evaluate", { expression: "location.pathname", returnByValue: true });
  return r.result.value;
}
async function clickExactSidebar(text) {
  const r = await cdp.send("Runtime.evaluate", {
    expression: `(() => {
      const want = ${JSON.stringify(text)};
      const btns = Array.from(document.querySelectorAll('button,a,[role="button"]'));
      const hit = btns.find(el => ((el.innerText||'').trim() === want) || ((el.getAttribute('aria-label')||'').trim() === want));
      if (!hit) return JSON.stringify({ ok:false, have: btns.map(b=>(b.innerText||'').trim()).filter(Boolean).slice(0,40) });
      hit.click();
      return JSON.stringify({ ok:true, text: want });
    })()`,
    returnByValue: true,
  });
  return JSON.parse(r.result.value);
}
async function collectPathsFromDom() {
  const r = await cdp.send("Runtime.evaluate", {
    expression: `(() => {
      const found = new Set();
      const add = (h) => { if(!h) return; try { const u=new URL(h, location.origin); if(u.origin===location.origin){ let p=u.pathname.replace(/\\/+$/,'')||'/'; found.add(p);} } catch{} };
      document.querySelectorAll('[href]').forEach(el => add(el.getAttribute('href')));
      const html = document.documentElement.outerHTML;
      for (const m of html.matchAll(/\\/(?:projects|skills|pipelines)\\/[a-zA-Z0-9_-]+(?:\\/[a-zA-Z0-9_-]+)*/g)) found.add(m[0]);
      for (const m of html.matchAll(/\\/projects\\/proj_[a-zA-Z0-9]+\\/tasks\\/sess_[a-zA-Z0-9]+/g)) found.add(m[0]);
      return [...found];
    })()`,
    returnByValue: true,
  });
  return r.result?.value || [];
}

const routeQueue = [
  "/", "/new", "/projects", "/projects/proj_8c9b116ac5", "/skills", "/pipelines",
  "/settings", "/files", "/projects/new"
];
const queued = new Set(routeQueue);
function enqueue(p) {
  if (isJunkPath(p) || queued.has(p) || routeQueue.length > 150) return;
  queued.add(p); routeQueue.push(p);
}

console.log("=== routes ===");
for (let i = 0; i < routeQueue.length && pages.length < MAX_PAGES; i++) {
  const path = routeQueue[i];
  if (isJunkPath(path)) continue;
  if (seen.has(slugOf(path))) { console.log("already have", path); 
    // still scan for links
    try { await goto(path); (await collectPathsFromDom()).forEach(enqueue); } catch {}
    continue;
  }
  process.stdout.write(`[${pages.length+1}/${MAX_PAGES}] ${path} -> `);
  try {
    await goto(path);
    await dump(path, { kind: "route" });
    (await collectPathsFromDom()).forEach(enqueue);
  } catch (e) {
    failures.push({ path, error: String(e.message || e) });
    console.log("FAIL", e.message || e);
  }
}

console.log("=== no-url UI ===");
const uiClicks = [
  { name: "ui__help", label: "帮助" },
  { name: "ui__projects_rail", label: "项目" },
  { name: "ui__skills_rail", label: "技能" },
  { name: "ui__pipelines_rail", label: "流水线" },
];
for (const t of uiClicks) {
  if (pages.length >= MAX_PAGES) break;
  if (seen.has(slugOf(t.name))) { console.log("already have", t.name); continue; }
  process.stdout.write(`[${pages.length+1}/${MAX_PAGES}] ${t.name} -> `);
  try {
    await goto("/new"); await sleep(1000);
    const click = await clickExactSidebar(t.label);
    console.log("click", JSON.stringify(click));
    if (!click.ok) { failures.push({ path: t.name, error: "click-miss", sample: click.have }); continue; }
    await sleep(2200);
    await dump(t.name, { kind: "ui-state" });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  } catch (e) {
    failures.push({ path: t.name, error: String(e.message || e) });
    console.log("FAIL", e.message || e);
  }
}

console.log("=== cards via href list ===");
async function listHrefs(substr) {
  const r = await cdp.send("Runtime.evaluate", {
    expression: `JSON.stringify(Array.from(document.querySelectorAll('a[href*="${substr}"]')).map(a=>a.getAttribute('href')).filter(Boolean))`,
    returnByValue: true,
  });
  try { return JSON.parse(r.result?.value || "[]"); } catch { return []; }
}
for (const listPath of ["/skills", "/pipelines", "/projects"]) {
  if (pages.length >= MAX_PAGES) break;
  await goto(listPath); await sleep(1500);
  const hrefs = [...new Set(await listHrefs(listPath + "/"))].map((h) => {
    try { return new URL(h, ORIGIN).pathname.replace(/\/+$/, "") || "/"; } catch { return null; }
  }).filter((p) => p && !isJunkPath(p));
  console.log(listPath, "hrefs", hrefs.length, hrefs.slice(0, 8));
  for (const p of hrefs) {
    if (pages.length >= MAX_PAGES) break;
    enqueue(p);
    if (seen.has(slugOf(p))) continue;
    process.stdout.write(`[${pages.length+1}/${MAX_PAGES}] ${p} -> `);
    try { await goto(p); await dump(p, { kind: "route" }); (await collectPathsFromDom()).forEach(enqueue); }
    catch (e) { failures.push({ path: p, error: String(e.message||e) }); console.log("FAIL", e.message||e); }
  }
}

console.log("=== recent chats ===");
await goto("/new"); await sleep(2000);
const chatEval = await cdp.send("Runtime.evaluate", {
  expression: `(() => {
    const out=[]; const seen=new Set();
    for (const el of document.querySelectorAll('a,button,div[role="button"],li,div')) {
      const t=(el.innerText||'').trim().replace(/\\s+/g,' ');
      if (!t || t.length<6 || t.length>90) continue;
      if (!/ago|Analyze|Explore|Pipeline|GEO|gene|Data|REA|What can/i.test(t)) continue;
      if (seen.has(t)) continue; seen.add(t);
      out.push(t.slice(0,90));
    }
    return JSON.stringify(out.slice(0,25));
  })()`,
  returnByValue: true,
});
let chatList = [];
try { chatList = JSON.parse(chatEval.result?.value || "[]"); } catch { chatList = []; }
console.log("chats", chatList.length);
for (let i = 0; i < chatList.length && pages.length < MAX_PAGES; i++) {
  await goto("/new"); await sleep(900);
  const click = await cdp.send("Runtime.evaluate", {
    expression: `(() => {
      const want = ${JSON.stringify(chatList[i])};
      const els = Array.from(document.querySelectorAll('a,button,div[role="button"],li,div'));
      const hit = els.find(el => ((el.innerText||'').trim().replace(/\\s+/g,' ').slice(0,90) === want));
      if (!hit) return JSON.stringify({ ok:false });
      (hit.closest('a,button,[role="button"]')||hit).click();
      return JSON.stringify({ ok:true });
    })()`,
    returnByValue: true,
  });
  let cr; try { cr = JSON.parse(click.result?.value || '{"ok":false}'); } catch { cr = { ok:false }; }
  if (!cr.ok) continue;
  await sleep(2800);
  const pathNow = await currentPath();
  const name = pathNow && pathNow !== "/new" ? pathNow : `ui__chat_${i}`;
  if (seen.has(slugOf(name))) continue;
  process.stdout.write(`[${pages.length+1}/${MAX_PAGES}] ${name} -> `);
  try { await dump(name, { kind: pathNow && pathNow !== "/new" ? "route" : "ui-state" }); }
  catch (e) { failures.push({ path: name, error: String(e.message||e) }); console.log("FAIL", e.message||e); }
}

// Extra UI: project picker / apps panels if present
console.log("=== extra UI panels ===");
const extra = [
  { name: "ui__project_picker", open: async () => clickExactSidebar("项目") },
  { name: "ui__help_again", open: async () => clickExactSidebar("帮助") },
];
for (const t of extra) {
  if (pages.length >= MAX_PAGES) break;
  if (seen.has(slugOf(t.name))) continue;
  try {
    await goto("/new"); await sleep(800);
    const c = await t.open();
    if (!c.ok) continue;
    await sleep(2000);
    await dump(t.name, { kind: "ui-state" });
  } catch (e) { failures.push({ path: t.name, error: String(e.message||e) }); }
}

saveIndex();
console.log(`\n完成：${pages.length}/${MAX_PAGES} failures=${failures.length}`);
console.log("seen_total_slugs", seen.size);
cdp.close();
process.exit(0);
