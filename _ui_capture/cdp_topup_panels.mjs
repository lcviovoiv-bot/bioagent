import { writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const ORIGIN = "https://biomni.phylo.bio";
const OUT = "D:/Bioserver/_ui_capture/pages";
const VIEW = { width: 1680, height: 1050 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = { success: [], failed: [], skipped: [], emptyRetries: 0 };
const BAN = /^(account|billing|help|hpc-jobs|sessions|workbench|pipelines__page-|projects__new__page-)/;

function slugOf(path) {
  const s = String(path).replace(/[^a-zA-Z0-9/_-]+/g, "_").replace(/^\/|\/$/g, "").replace(/\//g, "__");
  return s || "root";
}

async function pickTarget() {
  const list = await (await fetch(`${ENDPOINT}/json/list`)).json();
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
console.log("target", target.url, target.title);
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

async function evalRaw(expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
  return res.result?.value;
}

async function goto(path) {
  const loaded = cdp.once("Page.loadEventFired", 30000);
  await cdp.send("Page.navigate", { url: ORIGIN + path });
  await loaded;
  await sleep(2500);
}

async function pressKey(key, opts = {}) {
  const defs = {
    Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
    Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 },
    k: { key: "k", code: "KeyK", windowsVirtualKeyCode: 75 },
  };
  const d = defs[key] || { key, code: key };
  const mods = opts.ctrl ? 2 : 0;
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d, modifiers: mods });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...d, modifiers: mods });
}

async function clickByText(matchers, opts = {}) {
  const exact = !!opts.exact;
  const expr = `(() => {
    const matchers = ${JSON.stringify(matchers)};
    const exact = ${exact ? "true" : "false"};
    const els = Array.from(document.querySelectorAll('button,a,[role="button"],[role="tab"],[role="menuitem"],div[role="option"],span'));
    for (const m of matchers) {
      for (const el of els) {
        const t = (el.innerText || "").trim().replace(/\\s+/g, " ");
        const al = (el.getAttribute("aria-label") || "").trim();
        const title = (el.getAttribute("title") || "").trim();
        const hit = exact
          ? (t === m || al === m || title === m)
          : ((t === m || al === m || title === m) || t.startsWith(m) || al.startsWith(m) || title.includes(m) || (t.includes(m) && t.length < 80));
        if (!hit) continue;
        // prefer clickable ancestors for nested text
        let target = el;
        if (el.tagName === "SPAN") {
          target = el.closest('button,a,[role="button"],[role="tab"],[role="menuitem"]') || el;
        }
        target.scrollIntoView({ block: "center", inline: "nearest" });
        target.click();
        return JSON.stringify({ ok: true, text: t || al || title, tag: target.tagName });
      }
    }
    return JSON.stringify({ ok: false });
  })()`;
  return await evalJSON(expr);
}

async function clickByTitle(titles) {
  const expr = `(() => {
    const titles = ${JSON.stringify(titles)};
    const els = Array.from(document.querySelectorAll('button,a,[role="button"]'));
    for (const t of titles) {
      const el = els.find(e => (e.getAttribute('title')||'') === t || (e.getAttribute('aria-label')||'') === t);
      if (el) { el.scrollIntoView({block:'center'}); el.click(); return JSON.stringify({ok:true, text:t}); }
    }
    return JSON.stringify({ok:false});
  })()`;
  return await evalJSON(expr);
}

async function dismiss() {
  await pressKey("Escape");
  await sleep(400);
  await pressKey("Escape");
  await sleep(300);
  // click blank-ish area
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 900, y: 80, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 900, y: 80, button: "left", clickCount: 1 });
  await sleep(300);
}

function isEmptyShell(data) {
  const bodyTextLen = (data.bodyText || "").trim().length;
  return data.nodeCount <= 25 || bodyTextLen < 40;
}

async function collect() {
  return await evalJSON(`(() => {
    const s = getComputedStyle(document.documentElement);
    const pick = ['background','foreground','primary','sidebar','radius','font-sans','link'];
    const rootVars = {};
    for (const k of pick) rootVars[k] = s.getPropertyValue('--' + k).trim();
    const bodyText = (document.body && document.body.innerText || '').replace(/\\s+/g,' ').trim().slice(0, 500);
    return JSON.stringify({
      title: document.title,
      realPath: location.pathname + location.search + location.hash,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute('href')).filter(Boolean),
      rootVars,
      nodeCount: document.querySelectorAll('*').length,
      classCount: document.querySelectorAll('[class]').length,
      bodyText,
    });
  })()`);
}

async function dump(slug, meta = {}) {
  if (BAN.test(slug)) {
    results.skipped.push({ slug, reason: "banned" });
    console.log("SKIP banned", slug);
    return null;
  }
  let data = await collect();
  if (isEmptyShell(data)) {
    results.emptyRetries += 1;
    console.log("empty shell, retry wait 2s", slug, "nodes="+data.nodeCount);
    await sleep(2000);
    data = await collect();
  }
  writeFileSync(join(OUT, `${slug}.html`), data.html, "utf8");
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, `${slug}.png`), Buffer.from(shot.data, "base64"));
  const rec = {
    path: meta.path || slug,
    realPath: data.realPath,
    slug,
    title: data.title,
    nodeCount: data.nodeCount,
    classCount: data.classCount,
    stylesheets: data.stylesheets,
    rootVars: data.rootVars,
    kind: meta.kind || "ui-state",
    empty: isEmptyShell(data),
  };
  if (rec.empty) {
    results.failed.push({ slug, reason: "empty_after_retry", nodes: data.nodeCount, body: data.bodyText?.slice(0,80) });
    console.log("FAIL empty", slug, "nodes="+data.nodeCount);
  } else {
    results.success.push({ slug, nodes: data.nodeCount, realPath: data.realPath, kind: rec.kind });
    console.log("OK", slug, "nodes="+data.nodeCount, data.realPath);
  }
  return rec;
}

function updateIndex(newRecs) {
  const indexPath = join(OUT, "index.json");
  let idx = { pages: [], diskSlugs: [] };
  if (existsSync(indexPath)) {
    try { idx = JSON.parse(readFileSync(indexPath, "utf8")); } catch {}
  }
  const bySlug = new Map((idx.pages || []).map((p) => [p.slug, p]));
  for (const r of newRecs) {
    if (r) bySlug.set(r.slug, r);
  }
  const pages = [...bySlug.values()];
  const disk = readdirSync(OUT).filter((f) => f.endsWith(".html")).map((f) => f.replace(/\.html$/, ""));
  writeFileSync(indexPath, JSON.stringify({
    capturedAt: new Date().toISOString(),
    origin: ORIGIN,
    viewport: VIEW,
    totalOnDisk: disk.length,
    capturedThisRun: results.success.length,
    pages,
    diskSlugs: disk.sort(),
    failures: results.failed,
    skipped: results.skipped,
    emptyRetries: results.emptyRetries,
    note: "topup panels A settings / B overlays / C skill details / D files+new",
  }, null, 2));
}

const newRecs = [];

// ===================== A: settings 6 tabs =====================
console.log("=== A settings tabs ===");
await goto("/settings");
await sleep(1500);
const settingsTabs = [
  { label: "个人资料", slug: "settings__profile" },
  { label: "个性化", slug: "settings__personalization" },
  { label: "团队", slug: "settings__team" },
  { label: "连接器", slug: "settings__connectors" },
  { label: "外部集成", slug: "settings__integrations" },
  { label: "隐私", slug: "settings__privacy" },
];
for (const tab of settingsTabs) {
  try {
    const clicked = await clickByText([tab.label], { exact: true });
    console.log("click", tab.label, clicked);
    if (!clicked?.ok) {
      results.failed.push({ slug: tab.slug, reason: "click_miss", label: tab.label });
      continue;
    }
    await sleep(2000);
    newRecs.push(await dump(tab.slug, { path: "/settings#" + tab.label, kind: "settings-tab" }));
  } catch (e) {
    results.failed.push({ slug: tab.slug, reason: String(e.message || e) });
    console.log("FAIL", tab.slug, e.message || e);
  }
}

// ===================== B: overlays =====================
console.log("=== B overlays ===");
await goto("/projects/proj_8c9b116ac5/tasks/sess_1f66300dc2b1");
await sleep(2000);

async function captureOverlay(slug, openFn) {
  try {
    await dismiss();
    const opened = await openFn();
    console.log("open", slug, opened);
    if (!opened?.ok && opened !== true) {
      results.failed.push({ slug, reason: "open_miss", detail: opened });
      await dismiss();
      return;
    }
    await sleep(2000);
    newRecs.push(await dump(slug, { kind: "overlay" }));
    await dismiss();
  } catch (e) {
    results.failed.push({ slug, reason: String(e.message || e) });
    console.log("FAIL", slug, e.message || e);
    await dismiss();
  }
}

// 1 Ctrl+K / search
await captureOverlay("ui__cmdk", async () => {
  // try button first, then Ctrl+K
  let r = await clickByText(["搜索 Ctrl+K", "搜索"], { exact: false });
  if (r?.ok) return r;
  await pressKey("k", { ctrl: true });
  await sleep(800);
  const open = await evalJSON(`(() => {
    const dlg = document.querySelector('[role="dialog"],[cmdk-root],[data-cmdk],input[placeholder*="Search"],input[placeholder*="搜索"]');
    const text = (document.body.innerText||'');
    return JSON.stringify({ ok: !!(dlg || /Command|命令|Jump|跳转|Search/.test(text)), hasDlg:!!dlg });
  })()`);
  return open;
});

// 2 help
await captureOverlay("ui__help", async () => {
  return await clickByText(["帮助"], { exact: true });
});

// 3 project picker
await captureOverlay("ui__project_picker", async () => {
  let r = await clickByText(["选择项目"], { exact: true });
  if (r?.ok) return r;
  return await clickByText(["PROJECT 快速任务", "快速任务"], { exact: false });
});

// 4 task menu - hover task then find more button
await captureOverlay("ui__task_menu", async () => {
  const r = await evalJSON(`(() => {
    // find a task row in sidebar
    const candidates = Array.from(document.querySelectorAll('button,a,div')).filter(el => {
      const t=(el.innerText||'').trim();
      return /ago|天前|小时|分钟/.test(t) && t.length < 80 && t.length > 5;
    });
    const row = candidates[0];
    if (!row) return JSON.stringify({ok:false, reason:'no_task_row'});
    row.dispatchEvent(new MouseEvent('mouseenter', {bubbles:true}));
    row.dispatchEvent(new MouseEvent('mouseover', {bubbles:true}));
    // look nearby for more/⋯
    const scope = row.closest('li,div,article') || row.parentElement || document;
    const more = Array.from(scope.querySelectorAll('button')).find(b => {
      const t=(b.innerText||'').trim();
      const al=(b.getAttribute('aria-label')||'');
      const title=(b.getAttribute('title')||'');
      return t==='⋯' || t==='…' || t==='...' || /more|菜单|More options|Open menu/i.test(al+title);
    });
    if (more) { more.click(); return JSON.stringify({ok:true, via:'more_btn'}); }
    // try right-click context
    const rect = row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, clientX: rect.left+20, clientY: rect.top+10}));
    return JSON.stringify({ok:true, via:'contextmenu', text: (row.innerText||'').slice(0,40)});
  })()`);
  if (!r?.ok) return r;
  await sleep(500);
  // if still no menu, try clicking a known task then look for ⋯ in header
  const menuVisible = await evalJSON(`(() => {
    const items = Array.from(document.querySelectorAll('[role="menuitem"],[role="menu"] button, [data-radix-menu-content] *'));
    const texts = items.map(el=>(el.innerText||'').trim()).filter(Boolean);
    const has = texts.some(t=>/重命名|删除|从此处|Rename|Delete|New from/i.test(t));
    return JSON.stringify({ok: has || items.length>0, texts: texts.slice(0,10)});
  })()`);
  if (menuVisible?.ok) return menuVisible;
  // fallback: open task header menus via any button with ⋯ near title
  const again = await evalJSON(`(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const more = btns.find(b => {
      const t=(b.innerText||'').trim();
      const al=(b.getAttribute('aria-label')||'')+(b.getAttribute('title')||'');
      return t==='⋯'||t==='…'||/More|菜单|options/i.test(al);
    });
    if (more) { more.click(); return JSON.stringify({ok:true, via:'global_more'}); }
    return JSON.stringify({ok:false, reason:'no_more'});
  })()`);
  return again;
});

// 5 share / transfer / layout
await captureOverlay("ui__share", async () => clickByText(["分享"], { exact: true }));
await captureOverlay("ui__transfer", async () => clickByText(["Transfer"], { exact: true }));
await captureOverlay("ui__layout", async () => clickByText(["布局"], { exact: true }));

// 6 model picker
await captureOverlay("ui__model_picker", async () => clickByText(["Standard"], { exact: true }));

// 7 file preview
await captureOverlay("ui__file_preview", async () => {
  let r = await clickByTitle(["Preview file"]);
  if (r?.ok) return r;
  // try clicking a filename in results
  r = await evalJSON(`(() => {
    const els = Array.from(document.querySelectorAll('button,a,[role="button"],span'));
    const file = els.find(el => /\\.(png|jpg|jpeg|pdf|csv|tsv|txt|json|html|md|xlsx|py)\\b/i.test((el.innerText||'').trim()) && (el.innerText||'').trim().length < 80);
    if (file) {
      const t = file.closest('button,a,[role="button"]') || file;
      t.click();
      return JSON.stringify({ok:true, text:(file.innerText||'').trim().slice(0,60)});
    }
    return JSON.stringify({ok:false, reason:'no_file'});
  })()`);
  return r;
});

// Also overwrite ui__help_again as a deliberate second help open for completeness? Task says overwrite old empty ui__help / ui__help_again / ui__project_picker — help and picker done. Optionally refresh help_again:
await captureOverlay("ui__help_again", async () => clickByText(["帮助"], { exact: true }));

// ===================== C: 6 skill details =====================
console.log("=== C skill details ===");
const skillIds = [
  "30b65ae0dee54a929017fbc760aefe01",
  "7e75edebba727a083edbcd1a1f58de11",
  "b65a07539d1b4f5e8955b98c7aaca5fe",
  "3a9f742f9ccb071b1720a6c41dfdbb38",
  "57ac6963ab7d26bdd50823638a00473e",
  "99b62aa3fd5ef6688b599c2a76b92313",
];

// Prefer opening from skills rail if present
await goto("/new");
await sleep(1000);
const rail = await clickByText(["技能"], { exact: true });
console.log("skills rail", rail);
await sleep(2000);
newRecs.push(await dump("ui__skills_rail", { kind: "ui-state" })); // refresh rail while here

for (const id of skillIds) {
  const slug = `skills__skill_${id}`;
  try {
    // try click card containing id or navigate directly
    let opened = await evalJSON(`(() => {
      const id = ${JSON.stringify(id)};
      const els = Array.from(document.querySelectorAll('a,button,[role="button"],div'));
      const el = els.find(e => (e.getAttribute('href')||'').includes(id) || (e.innerText||'').includes(id.slice(0,8)));
      if (el) { (el.closest('a,button')||el).click(); return JSON.stringify({ok:true, via:'click'}); }
      return JSON.stringify({ok:false});
    })()`);
    if (!opened?.ok) {
      await goto(`/skills/skill_${id}`);
    } else {
      await sleep(2000);
    }
    await sleep(2000);
    newRecs.push(await dump(slug, { path: `/skills/skill_${id}`, kind: "skill-detail" }));
    // go back to rail for next if possible
    await goto("/new");
    await sleep(800);
    await clickByText(["技能"], { exact: true });
    await sleep(1500);
  } catch (e) {
    results.failed.push({ slug, reason: String(e.message || e) });
    console.log("FAIL", slug, e.message || e);
  }
}

// ===================== D: low priority =====================
console.log("=== D files + projects/new ===");
try {
  await goto("/files");
  await sleep(2000);
  newRecs.push(await dump("files", { path: "/files", kind: "route" }));
} catch (e) {
  results.failed.push({ slug: "files", reason: String(e.message || e) });
}

try {
  // Do NOT submit real project creation; capture form page only
  await goto("/projects/new");
  await sleep(2000);
  newRecs.push(await dump("projects__new", { path: "/projects/new", kind: "route", note: "form only, not submitted" }));
  results.skipped.push({ slug: "projects__new_submitted", reason: "not submitted to avoid mutating real data; captured form page projects__new instead" });
} catch (e) {
  results.failed.push({ slug: "projects__new", reason: String(e.message || e) });
}

updateIndex(newRecs.filter(Boolean));
writeFileSync(join(OUT, "_topup_panels_report.json"), JSON.stringify(results, null, 2));
console.log("DONE success="+results.success.length+" failed="+results.failed.length+" skipped="+results.skipped.length+" emptyRetries="+results.emptyRetries);
console.log(JSON.stringify(results, null, 2));
cdp.close();
process.exit(0);