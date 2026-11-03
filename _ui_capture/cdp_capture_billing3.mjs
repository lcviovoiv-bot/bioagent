import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const OUT = "D:/Bioserver/_ui_capture/pages";
const ORIGIN = "https://biomni.phylo.bio";
const VIEW = { width: 1680, height: 1050 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { success: [], failed: [], notes: [] };

async function pickTarget() {
  const list = await (await fetch(ENDPOINT + "/json/list")).json();
  const pages = list.filter((t) => t.type === "page");
  const p = pages.find((t) => (t.url || "").includes("biomni.phylo.bio")) || pages.find((t) => t.type === "page");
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

async function pressKey(key) {
  const d = { Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 } }[key] || { key, code: key };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...d });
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
      for (const kw of ["用量与账单","升级到 Pro","升级到Pro","按月","按年","添加付款方式","Update billing","Billing details","计划","免费","coupon","Have a coupon","查看价格","Stripe","Checkout","Billing","Invoice","Payment method","Phylo","Customer portal"]) {
        if (body.includes(kw) || (document.title||"").includes(kw)) markers.push(kw);
      }
      const dialogText = Array.from(document.querySelectorAll('[role="dialog"]')).map(el => (el.innerText||"").replace(/\\s+/g," ").trim().slice(0,500));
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
        bodyText: body.slice(0, 4000),
        markers,
        dialogText,
      });
    } catch (e) {
      return JSON.stringify({ title:"", realPath:"", href:String(location.href), origin:"", html:"<html></html>", stylesheets:[], rootVars:{}, nodeCount:0, classCount:0, bodyText:"", markers:[], dialogText:[], error:String(e) });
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
    note: "billing capture pass3",
  }, null, 2));
}

async function dump(slug, kind, note, { minNodes = 150 } = {}) {
  let data = await collectFull();
  if (data?.__evalError) { report.failed.push({ slug, reason: "eval" }); return null; }
  let tries = 0;
  while ((data.nodeCount || 0) < minNodes && tries < 3) {
    await sleep(2000);
    data = await collectFull();
    tries++;
  }
  writeFileSync(join(OUT, slug + ".html"), data.html || "", "utf8");
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  // redact stripe secrets from index href
  let hrefSafe = data.href || "";
  if (hrefSafe.includes("stripe.com")) {
    hrefSafe = hrefSafe.replace(/secret=[^&]+/g, "secret=REDACTED");
  }
  const entry = {
    path: "/settings#billing/" + slug,
    realPath: data.realPath,
    href: hrefSafe,
    slug, title: data.title,
    nodeCount: data.nodeCount, classCount: data.classCount,
    stylesheets: data.stylesheets, rootVars: data.rootVars,
    kind, markers: data.markers,
    bodySample: (data.bodyText || "").slice(0, 500),
    dialogText: data.dialogText || [],
    note: note || "",
    empty: (data.nodeCount || 0) < minNodes,
    capturedAt: new Date().toISOString(),
  };
  updateIndex(entry);
  report.success.push({ slug, nodes: data.nodeCount, markers: data.markers, href: hrefSafe, dialogText: data.dialogText, empty: entry.empty });
  console.log("DUMP", slug, "nodes=" + data.nodeCount, "empty=" + entry.empty);
  return data;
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

async function gotoSettingsBilling() {
  const cur = await collectFull();
  if (!(cur?.href || "").includes("biomni.phylo.bio/settings")) {
    await cdp.send("Page.navigate", { url: ORIGIN + "/settings" });
    await sleep(2800);
  }
  await clickExactText(["用量与账单"]);
  await sleep(1800);
}

// A) Upgrade dialog monthly (already know) + yearly toggle — NEVER click 添加付款方式
await gotoSettingsBilling();
{
  const up = await clickExactText(["升级到 Pro · $100/月", "升级到 Pro", "升级到Pro"]);
  console.log("open upgrade", up);
  await sleep(2000);
  await dump("ui__upgrade_pro_monthly", "ui-state", "upgrade dialog monthly selected; did NOT click 添加付款方式");

  // click 按年
  const yearly = await clickExactText(["按年", "按年计费"]);
  console.log("yearly", yearly);
  await sleep(1500);
  // also try clicking text containing $83 or 最超值 nearby
  if (!yearly?.ok) {
    const alt = await evalJSON(`(() => {
      const els = Array.from(document.querySelectorAll('button,[role="radio"],[role="tab"],label,div'));
      const el = els.find(e => /按年|\\$83|1,000\\/年|免费 2 个月/.test((e.innerText||"").replace(/\\s+/g," ")) && (e.innerText||"").length < 80);
      if (!el) return JSON.stringify({ok:false});
      (el.closest('button,[role="radio"],label')||el).click();
      return JSON.stringify({ok:true, text:(el.innerText||"").slice(0,60)});
    })()`);
    console.log("yearly alt", alt);
    await sleep(1500);
  }
  await dump("ui__upgrade_pro_yearly", "ui-state", "upgrade dialog yearly selected; did NOT click 添加付款方式");

  // cancel / close only
  const cancel = await clickExactText(["取消", "Close"]);
  console.log("cancel", cancel);
  if (!cancel?.ok) await pressKey("Escape");
  await sleep(800);
}

// B) Re-open Stripe portal, wait longer, dump with minNodes=100
await gotoSettingsBilling();
{
  const beforeUrl = (await collectFull())?.href;
  const upd = await clickExactText(["Update billing details"]);
  console.log("update billing", upd);
  await sleep(5000);
  let data = await collectFull();
  console.log("portal?", data?.href, data?.nodeCount, data?.title);
  // wait for stripe
  for (let i = 0; i < 6 && !(data?.href || "").includes("stripe"); i++) {
    await sleep(1500);
    data = await collectFull();
  }
  if ((data?.href || "").includes("stripe")) {
    await sleep(3000);
    await dump("ui__billing_details_portal", "billing-external", "Stripe customer portal; no edits; secret redacted in index", { minNodes: 80 });
    // return
    await cdp.send("Page.navigate", { url: ORIGIN + "/settings" });
    await sleep(2800);
    await clickExactText(["用量与账单"]);
    await sleep(1500);
  } else {
    report.notes.push({ portalNotOpened: true, href: data?.href, beforeUrl });
    // maybe opened overlay
    await dump("ui__billing_details", "ui-state", "after Update billing details (same-origin)", { minNodes: 150 });
    await pressKey("Escape");
  }
}

// C) ensure ui__billing_usage exists fresh
await gotoSettingsBilling();
await dump("ui__billing_usage", "ui-state", "usage+billing panel", { minNodes: 200 });

const final = await collectFull();
report.notes.push({ final: { href: final?.href, nodes: final?.nodeCount } });
writeFileSync(join(OUT, "_billing_capture_report.json"), JSON.stringify(report, null, 2), "utf8");
console.log("DONE", JSON.stringify(report, null, 2));
cdp.close();
process.exit(0);
