import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ENDPOINT = "http://127.0.0.1:9222";
const OUT = "D:/Bioserver/_ui_capture/pages";
const ORIGIN = "https://biomni.phylo.bio";
const VIEW = { width: 1680, height: 1050 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { success: [], failed: [], skipped: [], notes: [] };

async function pickTarget() {
  const list = await (await fetch(ENDPOINT + "/json/list")).json();
  const pages = list.filter((t) => t.type === "page");
  // prefer current page tab (even stripe)
  const p = pages.find((t) => t.type === "page" && !(t.url || "").startsWith("chrome")) || pages[0];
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
console.log("target", target.url, target.title);
const cdp = new CDP(target.webSocketDebuggerUrl);
await cdp.ready;
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");
await cdp.send("Emulation.setDeviceMetricsOverride", {
  width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false,
});

async function evalJSON(expression) {
  const res = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) {
    return { __evalError: true, detail: res.exceptionDetails };
  }
  const v = res.result?.value;
  if (typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
  return v;
}

async function pressKey(key) {
  const map = { Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 } };
  const d = map[key] || { key, code: key };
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
      const bodyEl = document.body;
      const body = bodyEl ? (bodyEl.innerText || "").replace(/\\s+/g, " ").trim() : "";
      const markers = [];
      for (const kw of ["用量与账单","升级到 Pro","Update billing","Billing details","计划","免费","coupon","Have a coupon","查看价格","Stripe","Checkout","Subscribe","Pay","支付","订阅","Customer portal","Billing","Invoice","Payment method","Phylo"]) {
        if (body.includes(kw) || (document.title||"").includes(kw)) markers.push(kw);
      }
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
      });
    } catch (e) {
      return JSON.stringify({ title:"", realPath:"", href: location.href, origin: location.origin, html:"<html></html>", stylesheets:[], rootVars:{}, nodeCount:0, classCount:0, bodyText:"", markers:[], error: String(e) });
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
    note: "billing/usage capture cont (no payment submit)",
  }, null, 2));
}

async function dump(slug, kind, note) {
  let data = await collectFull();
  if (data?.__evalError) {
    report.failed.push({ slug, reason: "eval error", detail: data.detail });
    return null;
  }
  let tries = 0;
  while ((data.nodeCount || 0) < 200 && tries < 4) {
    report.notes.push({ slug, emptyRetry: tries + 1, nodes: data.nodeCount, href: data.href });
    await sleep(2000);
    data = await collectFull();
    tries++;
  }
  writeFileSync(join(OUT, slug + ".html"), data.html || "", "utf8");
  const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
  const entry = {
    path: "/settings#billing/" + slug,
    realPath: data.realPath,
    href: data.href,
    slug,
    title: data.title,
    nodeCount: data.nodeCount,
    classCount: data.classCount,
    stylesheets: data.stylesheets,
    rootVars: data.rootVars,
    kind,
    markers: data.markers,
    bodySample: (data.bodyText || "").slice(0, 500),
    note: note || "",
    empty: (data.nodeCount || 0) < 200,
    capturedAt: new Date().toISOString(),
  };
  updateIndex(entry);
  const rec = { slug, nodes: data.nodeCount, markers: data.markers, href: data.href, empty: entry.empty, title: data.title };
  if (entry.empty) report.failed.push(rec); else report.success.push(rec);
  console.log("DUMP", slug, "nodes=" + data.nodeCount, "href=" + data.href, "markers=" + (data.markers||[]).join("|"));
  return { data, entry };
}

async function clickExactText(texts) {
  return await evalJSON(`(() => {
    const want = ${JSON.stringify(texts)};
    const els = Array.from(document.querySelectorAll('button,a,[role="button"],[role="tab"],li,span,div'));
    for (const t of want) {
      for (const el of els) {
        const own = (el.innerText || "").replace(/\\s+/g, " ").trim();
        if (own !== t) continue;
        const clickable = el.closest('button,a,[role="button"],[role="tab"]') || el;
        const r = clickable.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        clickable.click();
        return JSON.stringify({ ok:true, text:t, tag: clickable.tagName, href: clickable.getAttribute && clickable.getAttribute("href"), cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2) });
      }
    }
    return JSON.stringify({ ok:false, reason: "not_found", want });
  })()`);
}

async function gotoSettingsBilling() {
  await cdp.send("Page.navigate", { url: ORIGIN + "/settings" });
  await sleep(2800);
  const r = await clickExactText(["用量与账单"]);
  console.log("billing tab", r);
  await sleep(2000);
}

// 1) Capture current Stripe billing portal (NO edits)
{
  const loc = await collectFull();
  console.log("current", loc?.href, loc?.title, "nodes=" + loc?.nodeCount);
  if ((loc?.href || "").includes("stripe.com") || (loc?.title || "").includes("Billing")) {
    await sleep(1500);
    await dump("ui__billing_details_portal", "billing-external", "Stripe customer portal after Update billing details; no edits made");
  } else {
    report.notes.push({ skipPortal: true, href: loc?.href });
  }
}

// 2) Return to biomni settings billing
await gotoSettingsBilling();
await dump("settings__billing", "settings-tab", "用量与账单 main panel (reconfirm)");

// 3) Upgrade to Pro - capture whatever opens; if stripe checkout, dump and return WITHOUT paying
{
  const up = await clickExactText(["升级到 Pro · $100/月", "升级到 Pro"]);
  console.log("upgrade", up);
  if (up?.ok) {
    await sleep(3500);
    let data = await collectFull();
    console.log("after upgrade", data?.href, data?.title, data?.nodeCount);
    // wait a bit more if still loading
    if ((data?.nodeCount || 0) < 200 || (data?.href || "").includes("stripe")) {
      await sleep(2500);
      data = await collectFull();
    }
    if ((data?.href || "").includes("stripe") || (data?.origin || "").includes("stripe")) {
      await dump("ui__upgrade_stripe_checkout", "billing-external", "Stripe checkout/session after 升级到 Pro; NO pay/submit");
      await gotoSettingsBilling();
    } else {
      await dump("ui__upgrade_pro", "ui-state", "after 升级到 Pro on-site overlay/page; no pay");
      // check dialogs
      const overlay = await evalJSON(`(() => {
        const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).map(el => (el.innerText||"").replace(/\\s+/g," ").trim().slice(0,300));
        return JSON.stringify({ dialogs, href: location.href });
      })()`);
      console.log("overlay", overlay);
      if ((overlay?.dialogs || []).length) {
        await dump("ui__upgrade_dialog", "ui-state", "upgrade dialog");
      }
      await pressKey("Escape");
      await sleep(400);
      await gotoSettingsBilling();
    }
  } else {
    report.failed.push({ slug: "ui__upgrade_pro", reason: "button missing" });
  }
}

// 4) Pricing page (phylo.bio/pricing) - open via link, capture, return
{
  await gotoSettingsBilling();
  // Prefer navigate directly to pricing URL we already know from probe (safer than relying on target=_blank)
  const before = await collectFull();
  const priceNav = await evalJSON(`(() => {
    const a = Array.from(document.querySelectorAll("a")).find(el => (el.getAttribute("href")||"").includes("pricing") || (el.innerText||"").includes("查看价格"));
    if (!a) return JSON.stringify({ ok:false });
    const href = a.href || a.getAttribute("href");
    // force same-tab
    location.href = href;
    return JSON.stringify({ ok:true, href });
  })()`);
  console.log("pricing nav", priceNav);
  if (priceNav?.ok) {
    await sleep(3500);
    let data = await collectFull();
    if ((data?.nodeCount || 0) < 200) { await sleep(2500); data = await collectFull(); }
    await dump("ui__pricing", "pricing-page", "phylo.bio/pricing; no purchase");
    await gotoSettingsBilling();
  } else {
    // fallback direct
    await cdp.send("Page.navigate", { url: "https://phylo.bio/pricing" });
    await sleep(3500);
    await dump("ui__pricing", "pricing-page", "direct navigate phylo.bio/pricing");
    await gotoSettingsBilling();
  }
}

// 5) Coupon expander again if useful
{
  const coupon = await clickExactText(["Have a coupon code?"]);
  console.log("coupon", coupon);
  if (coupon?.ok) {
    await sleep(2000);
    await dump("ui__billing_coupon", "ui-state", "coupon expander; not submitted");
    await pressKey("Escape");
  }
}

const finalLoc = await collectFull();
report.notes.push({ final: { href: finalLoc?.href, title: finalLoc?.title, nodes: finalLoc?.nodeCount } });
writeFileSync(join(OUT, "_billing_capture_report.json"), JSON.stringify(report, null, 2), "utf8");
console.log("DONE", JSON.stringify(report, null, 2));
cdp.close();
process.exit(0);
