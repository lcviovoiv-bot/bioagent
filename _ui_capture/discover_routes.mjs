const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const list = await (await fetch(`${ENDPOINT}/json/list`)).json();
const page = list.find((t) => t.type === "page" && (t.url || "").includes("phylo.bio")) || list.find((t) => t.type === "page");
if (!page) { console.error("NO_PAGE"); process.exit(1); }

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
  }
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params }));
});

await send("Page.enable");
await send("Runtime.enable");
await send("Network.enable");

const routes = new Set();
const add = (p) => {
  try {
    const u = new URL(p, ORIGIN);
    if (u.origin !== ORIGIN) return;
    let path = u.pathname.replace(/\/+$/, "") || "/";
    if (/^\/(_next|api|static|assets|favicon)/.test(path)) return;
    if (/\.(js|css|png|jpg|jpeg|svg|webp|ico|woff2?|map|json|txt|pdf)$/i.test(path)) return;
    routes.add(path);
  } catch {}
};

const seedPages = [
  "/", "/new", "/projects", "/projects/proj_8c9b116ac5", "/skills", "/pipelines",
  "/settings", "/files", "/sessions", "/hpc-jobs", "/workbench", "/help", "/account", "/billing"
];

for (const path of seedPages) {
  await send("Page.navigate", { url: ORIGIN + path });
  await sleep(3500);
  const r = await send("Runtime.evaluate", {
    expression: `(() => {
      const found = new Set();
      const add = (h) => { if (!h) return; try { const u=new URL(h, location.origin); if(u.origin===location.origin) found.add(u.pathname.replace(/\\/+$/,'')||'/'); } catch{} };
      document.querySelectorAll('[href]').forEach(el => add(el.getAttribute('href')));
      document.querySelectorAll('[to],[data-href],[data-to],[data-path],[data-url]').forEach(el => {
        ['to','data-href','data-to','data-path','data-url'].forEach(a => add(el.getAttribute(a)));
      });
      // next/link and router
      document.querySelectorAll('a').forEach(a => add(a.getAttribute('href')));
      // scrape raw HTML for path-like strings
      const html = document.documentElement.outerHTML;
      for (const m of html.matchAll(/\\/(?:projects|skills|pipelines|sessions|tasks|files|settings|account|billing|help|workbench|hpc-jobs|new|org|teams|agents|tools|datasets|jobs|runs|workflow)[\\w\\/-]*/g)) found.add(m[0].replace(/\\/+$/,'')||'/');
      for (const m of html.matchAll(/\\/(?:projects|skills|pipelines)\\/[a-zA-Z0-9_-]+(?:\\/[a-zA-Z0-9_-]+)*/g)) found.add(m[0]);
      // next data
      const nd = document.getElementById('__NEXT_DATA__');
      let nextPaths = [];
      if (nd) {
        try {
          const j = JSON.parse(nd.textContent);
          const s = JSON.stringify(j);
          for (const m of s.matchAll(/"(\\/(?:projects|skills|pipelines|sessions|tasks)[^"\\\\]*)"/g)) nextPaths.push(m[1]);
        } catch {}
      }
      nextPaths.forEach(p => found.add(p));
      // buttons/text that look like routes? skip
      return JSON.stringify({
        url: location.href,
        nodes: document.querySelectorAll('*').length,
        found: [...found],
        nextHas: !!nd,
        title: document.title
      });
    })()`,
    returnByValue: true,
  });
  const data = JSON.parse(r.result.value);
  console.log("SCAN", path, "nodes="+data.nodes, "found="+data.found.length, "next="+data.nextHas);
  data.found.forEach(add);
  add(path);
}

// Probe Next.js build manifests for routes
for (const manifest of ["/_next/static/chunks/app-build-manifest.json", "/_next/static/development/_buildManifest.js"]) {
  try {
    const r = await send("Runtime.evaluate", {
      expression: `fetch(${JSON.stringify(manifest)}).then(r=>r.ok?r.text():null).then(t=>t?t.slice(0,5000):null).catch(()=>null)`,
      returnByValue: true,
      awaitPromise: true,
    });
    const t = r.result.value;
    if (t) {
      console.log("MANIFEST", manifest, "len="+t.length);
      for (const m of t.matchAll(/\/(?:projects|skills|pipelines|sessions|tasks|files|settings|account|billing|help|workbench|hpc-jobs|new|org)[\w\/-]*/g)) add(m[0]);
      for (const m of t.matchAll(/"(\/[^"]+)"/g)) add(m[1]);
    } else console.log("MANIFEST miss", manifest);
  } catch (e) { console.log("MANIFEST err", manifest, e.message); }
}

// Try to find RSC/flight or app router path list from loaded scripts
const scripts = await send("Runtime.evaluate", {
  expression: `JSON.stringify(Array.from(document.querySelectorAll('script[src]')).map(s=>s.src).filter(s=>/_next/.test(s)).slice(0,30))`,
  returnByValue: true,
});
console.log("SCRIPTS", scripts.result.value);

// Visit project detail and try clicking task rows / expand links via DOM attributes
await send("Page.navigate", { url: ORIGIN + "/projects/proj_8c9b116ac5" });
await sleep(4000);
const proj = await send("Runtime.evaluate", {
  expression: `(() => {
    const out = { texts: [], hrefs: [], clickables: [] };
    document.querySelectorAll('a[href]').forEach(a => out.hrefs.push(a.getAttribute('href')));
    // rows / cards
    const els = Array.from(document.querySelectorAll('[class*="task"],[class*="session"],[class*="job"],tr,li,button,a,div[role="link"],div[role="button"]'));
    for (const el of els.slice(0, 200)) {
      const t = (el.innerText||'').trim().replace(/\\s+/g,' ').slice(0,80);
      if (t && /task|session|sess_|job|run|pipeline/i.test(t + (el.className||''))) out.texts.push(t);
      const href = el.getAttribute('href') || el.getAttribute('data-href');
      if (href) out.hrefs.push(href);
    }
    // any sess_ or task ids in HTML
    const html = document.documentElement.outerHTML;
    out.ids = [...html.matchAll(/sess_[a-zA-Z0-9]+/g)].map(m=>m[0]);
    out.taskUrls = [...html.matchAll(/\\/projects\\/proj_[a-zA-Z0-9]+\\/tasks\\/sess_[a-zA-Z0-9]+/g)].map(m=>m[0]);
    out.projIds = [...new Set([...html.matchAll(/proj_[a-zA-Z0-9]+/g)].map(m=>m[0]))];
    return JSON.stringify(out);
  })()`,
  returnByValue: true,
});
console.log("PROJ", proj.result.value);
const projData = JSON.parse(proj.result.value);
(projData.hrefs||[]).forEach(add);
(projData.taskUrls||[]).forEach(add);
(projData.projIds||[]).forEach((id) => add("/projects/" + id));

// Also scan /skills page for all skill ids more carefully
await send("Page.navigate", { url: ORIGIN + "/skills" });
await sleep(4000);
const skills = await send("Runtime.evaluate", {
  expression: `JSON.stringify({
    skillUrls: [...document.documentElement.outerHTML.matchAll(/\\/skills\\/skill_[a-zA-Z0-9]+/g)].map(m=>m[0]),
    hrefs: Array.from(document.querySelectorAll('a[href]')).map(a=>a.getAttribute('href'))
  })`,
  returnByValue: true,
});
console.log("SKILLS", skills.result.value);
const sk = JSON.parse(skills.result.value);
(sk.skillUrls||[]).forEach(add);
(sk.hrefs||[]).forEach(add);

await send("Page.navigate", { url: ORIGIN + "/pipelines" });
await sleep(4000);
const pipes = await send("Runtime.evaluate", {
  expression: `JSON.stringify({
    urls: [...document.documentElement.outerHTML.matchAll(/\\/pipelines\\/[a-zA-Z0-9_-]+/g)].map(m=>m[0]),
    hrefs: Array.from(document.querySelectorAll('a[href]')).map(a=>a.getAttribute('href')),
    ids: [...document.documentElement.outerHTML.matchAll(/pipe[_-][a-zA-Z0-9]+|pipeline_[a-zA-Z0-9]+/g)].map(m=>m[0]).slice(0,50)
  })`,
  returnByValue: true,
});
console.log("PIPES", pipes.result.value);
const pi = JSON.parse(pipes.result.value);
(pi.urls||[]).forEach(add);
(pi.hrefs||[]).forEach(add);

// Try API endpoints that might list resources
for (const api of ["/api/projects", "/api/skills", "/api/pipelines", "/api/sessions", "/api/me"]) {
  const r = await send("Runtime.evaluate", {
    expression: `fetch(${JSON.stringify(api)},{credentials:'include'}).then(async r=>({ok:r.ok,status:r.status,t:(await r.text()).slice(0,2000)})).catch(e=>({ok:false,err:String(e)}))`,
    returnByValue: true,
    awaitPromise: true,
  });
  console.log("API", api, JSON.stringify(r.result.value).slice(0,300));
  const v = r.result.value;
  if (v && v.t) {
    for (const m of v.t.matchAll(/\/(?:projects|skills|pipelines|sessions|tasks)[\w\/-]*/g)) add(m[0]);
    for (const m of v.t.matchAll(/proj_[a-zA-Z0-9]+/g)) add("/projects/" + m[0]);
    for (const m of v.t.matchAll(/skill_[a-zA-Z0-9]+/g)) add("/skills/" + m[0]);
    for (const m of v.t.matchAll(/sess_[a-zA-Z0-9]+/g)) {
      add("/sessions/" + m[0]);
      add("/projects/proj_8c9b116ac5/tasks/" + m[0]);
    }
  }
}

const sorted = [...routes].sort();
console.log("TOTAL_ROUTES", sorted.length);
console.log(JSON.stringify(sorted, null, 2));
ws.close();
