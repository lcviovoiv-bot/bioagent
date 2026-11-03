import { writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const API = "https://api.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const VIEW = { width: 1680, height: 1050 };
const MAX_PAGES = 55;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

function slugOf(path) {
  const s = String(path).replace(/[^a-zA-Z0-9/_-]+/g, "_").replace(/^\/|\/$/g, "").replace(/\//g, "__");
  return s || "root";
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
const cdp = new CDP(target.webSocketDebuggerUrl);
await cdp.ready;
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");
await cdp.send("Emulation.setDeviceMetricsOverride", { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false });

const pages = [];
const failures = [];
const seen = new Set(readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\.html$/, "")));
console.log("existing", seen.size);

function saveIndex() {
  // rebuild from disk + this run meta
  const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\.html$/, ""));
  writeFileSync(join(OUT, "index.json"), JSON.stringify({
    capturedAt: new Date().toISOString(),
    origin: ORIGIN,
    viewport: VIEW,
    totalOnDisk: disk.length,
    capturedThisRun: pages.length,
    target: MAX_PAGES,
    pages,
    diskSlugs: disk.sort(),
    failures,
    note: "Includes no-URL UI (ui__help) and task/session detail routes from api.phylo.bio",
  }, null, 2));
}

async function dump(name, meta = {}) {
  const slug = slugOf(name);
  if (seen.has(slug)) { console.log("skip", slug); return null; }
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
  console.log(`ok ${name} nodes=${data.nodeCount} url=${data.realPath}`);
  return data;
}

async function goto(path) {
  const loaded = cdp.once("Page.loadEventFired", 30000);
  await cdp.send("Page.navigate", { url: ORIGIN + path });
  await loaded;
  await sleep(3200);
}

async function apiGet(path) {
  const r = await cdp.send("Runtime.evaluate", {
    expression: `fetch(${JSON.stringify(API + path)},{credentials:'include'}).then(async r=>({status:r.status,t:await r.text()})).catch(e=>({status:0,t:String(e)}))`,
    returnByValue: true,
    awaitPromise: true,
  });
  const v = r.result.value;
  let json = null;
  try { json = JSON.parse(v.t); } catch {}
  return { status: v.status, json, raw: v.t?.slice?.(0, 300) };
}

// Discover resources via API
await goto("/new");
const projects = await apiGet("/v2/projects?limit=100&skip=0");
console.log("projects", projects.status, Array.isArray(projects.json) ? projects.json.length : typeof projects.json);
const skills = await apiGet("/v2/know-how/all-skills?include_user=true");
console.log("skills", skills.status, Array.isArray(skills.json) ? skills.json.length : (skills.json && Object.keys(skills.json).slice(0,5)));

const projList = Array.isArray(projects.json) ? projects.json : (projects.json?.items || projects.json?.data || projects.json?.projects || []);
const skillList = Array.isArray(skills.json) ? skills.json : (skills.json?.items || skills.json?.skills || skills.json?.data || []);

writeFileSync(join(OUT, "_api_projects.json"), JSON.stringify(projects.json, null, 2).slice(0, 200000));
writeFileSync(join(OUT, "_api_skills.json"), JSON.stringify(skills.json, null, 2).slice(0, 200000));

const routes = new Set();
const add = (p) => { if (p) routes.add(p); };

// known + discovered
[
  "/", "/new", "/projects", "/skills", "/pipelines", "/settings", "/files", "/projects/new",
].forEach(add);

for (const p of projList) {
  const id = p.id || p.project_id || p.projectId;
  if (id) {
    add(`/projects/${id}`);
    const sess = await apiGet(`/v2/agent/projects/${id}/sessions?exclude_source=cron_job`);
    const sessList = Array.isArray(sess.json) ? sess.json : (sess.json?.items || sess.json?.sessions || sess.json?.data || []);
    console.log("sessions", id, sess.status, Array.isArray(sessList) ? sessList.length : typeof sessList);
    writeFileSync(join(OUT, `_api_sessions_${id}.json`), JSON.stringify(sess.json, null, 2).slice(0, 200000));
    for (const s of sessList) {
      const sid = s.id || s.session_id || s.sessionId;
      if (sid) add(`/projects/${id}/tasks/${sid}`);
    }
  }
}

for (const sk of skillList) {
  const id = sk.id || sk.skill_id || sk.skillId;
  if (id) add(`/skills/${id.startsWith("skill_") ? id : "skill_" + id}`);
}

// also hardcode ones we already saw in DOM
["sess_1f66300dc2b1","sess_e45bf8311e79","sess_210c5928a7d0","sess_fe126540427e","sess_28e869298616"].forEach((sid) => {
  add(`/projects/proj_8c9b116ac5/tasks/${sid}`);
});

const routeArr = [...routes];
console.log("routes_to_capture", routeArr.length);
writeFileSync(join(OUT, "_routes_plan.json"), JSON.stringify(routeArr, null, 2));

for (const path of routeArr) {
  if (seen.size >= MAX_PAGES && pages.length > 0 && seen.size >= MAX_PAGES) {
    // continue until we have MAX unique on disk
  }
  if (seen.has(slugOf(path))) { console.log("have", path); continue; }
  if (seen.size >= MAX_PAGES) break;
  process.stdout.write(`[${seen.size + 1}/${MAX_PAGES}] ${path} -> `);
  try {
    await goto(path);
    await dump(path, { kind: path.includes("/tasks/") ? "task" : "route" });
  } catch (e) {
    failures.push({ path, error: String(e.message || e) });
    console.log("FAIL", e.message || e);
  }
  await sleep(200);
}

// Ensure help UI if missing
if (!seen.has("ui__help")) {
  await goto("/new"); await sleep(1000);
  await cdp.send("Runtime.evaluate", {
    expression: `(() => { const b=[...document.querySelectorAll('button')].find(el=>(el.innerText||'').trim()==='帮助'); if(b) b.click(); return !!b; })()`,
    returnByValue: true,
  });
  await sleep(2000);
  await dump("ui__help", { kind: "ui-state" });
}

saveIndex();
console.log(`done disk=${seen.size} thisRun=${pages.length} target=${MAX_PAGES} fail=${failures.length}`);
cdp.close();
process.exit(0);
