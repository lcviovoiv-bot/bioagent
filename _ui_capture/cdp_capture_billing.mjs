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
  const p = pages.find((t) => (t.url || "").includes("biomni.phylo.bio") && !(t.url || "").includes("signin"));
  if (!p) throw new Error("no logged-in biomni tab");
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
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
  const v = res.result?.value;
  if (typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
  return v;
}

async function pressKey(key) {
  const map = {
    Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
    Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 },
  };
  const d = map[key] || { key, code: key };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...d });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...d });
}

async function dismiss() {
  await pressKey("Escape"); await sleep(250);
  await pressKey("Escape"); await sleep(200);
}

async function collectFull() {
  return await evalJSON(`(() => {
    const s = getComputedStyle(document.documentElement);
    const pick = ["background","foreground","primary","sidebar","radius","font-sans","link"];
    const rootVars = {};
    for (const k of pick) rootVars[k] = s.getPropertyValue("--" + k).trim();
    const body = (document.body.innerText || "").replace(/\\s+/g, " ").trim();
    const markers = [];
    for (const kw of ["用量与账单","升级到 Pro","Update billing","Billing details","计划","免费","coupon","Have a coupon","查看价格","Stripe","Checkout","Subscribe","Pay","支付","订阅","确认付款"]) {
      if (body.includes(kw)) markers.push(kw);
    }
    return JSON.stringify({
      title: document.title,
      realPath: location.pathname + location.search + location.hash,
      href: location.href,
      html: document.documentElement.outerHTML,
      stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute("href")).filter(Boolean),
      rootVars,
      nodeCount: document.querySelectorAll("*").length,
      classCount: document.querySelectorAll("[class]").length,
      bodyText: body.slice(0, 4000),
      markers,
      origin: location.origin,
    });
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
    note: "billing/usage capture (no payment submit)",
  }, null, 2));
}

async function dump(slug, kind, note) {
  let data = await collectFull();
  let tries = 0;
  while (data.nodeCount < 200 && tries < 3) {
    report.notes.push({ slug, emptyRetry: tries + 1, nodes: data.nodeCount });
    await sleep(2000);
    data = await collectFull();
    tries++;
  }
  writeFileSync(join(OUT, slug + ".html"), data.html, "utf8");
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
    bodySample: data.bodyText.slice(0, 500),
    note: note || "",
    empty: data.nodeCount < 200,
    capturedAt: new Date().toISOString(),
  };
  updateIndex(entry);
  const rec = { slug, nodes: data.nodeCount, markers: data.markers, href: data.href, empty: entry.empty };
  if (entry.empty) report.failed.push(rec);
  else report.success.push(rec);
  console.log("DUMP", slug, "nodes=" + data.nodeCount, "markers=" + data.markers.join("|"));
  return { data, entry };
}

async function clickExactText(texts, { tagHint } = {}) {
  return await evalJSON(`(() => {
    const want = ${JSON.stringify(texts)};
    const els = Array.from(document.querySelectorAll('button,a,[role="button"],[role="tab"],li,span,div'));
    for (const t of want) {
      for (const el of els) {
        const own = (el.innerText || "").replace(/\\s+/g, " ").trim();
        if (own !== t && !(el.childElementCount === 0 && own === t)) continue;
        // prefer leaf-ish controls
        const clickable = el.closest('button,a,[role="button"],[role="tab"]') || el;
        if (${tagHint ? JSON.stringify(tagHint) : "null"} && clickable.tagName.toLowerCase() !== ${tagHint ? JSON.stringify(tagHint) : "''"}) {
          // still allow
        }
        const r = clickable.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        clickable.click();
        return JSON.stringify({ ok:true, text:t, tag: clickable.tagName, cx: Math.round(r.x+r.width/2), cy: Math.round(r.y+r.height/2) });
      }
    }
    return JSON.stringify({ ok:false, reason: "not_found", want });
  })()`);
}

async function ensureBillingTab() {
  const state = await evalJSON(`(() => {
    const body = (document.body.innerText||"");
    return JSON.stringify({
      href: location.href,
      hasBilling: body.includes("用量与账单") && (body.includes("Billing details") || body.includes("升级到 Pro") || body.includes("计划")),
      onSettings: location.pathname.includes("/settings"),
    });
  })()`);
  if (!state.onSettings) {
    await cdp.send("Page.navigate", { url: ORIGIN + "/settings" });
    await sleep(2500);
  }
  // click 用量与账单 if needed
  const still = await evalJSON(`(() => {
    const body = (document.body.innerText||"");
    return JSON.stringify({ ready: body.includes("Billing details") || body.includes("升级到 Pro") });
  })()`);
  if (!still.ready) {
    const r = await clickExactText(["用量与账单"]);
    console.log("click billing tab", r);
    await sleep(2000);
  }
}

async function returnFromExternalIfNeeded(slugHint) {
  const loc = await evalJSON(`(() => JSON.stringify({ href: location.href, origin: location.origin, host: location.host }))`);
  if (loc.origin !== ORIGIN && !String(loc.href).includes("biomni.phylo.bio")) {
    report.notes.push({ external: loc.href, after: slugHint });
    console.log("EXTERNAL", loc.href, "- capturing then returning");
    await dump(slugHint || "ui__billing_external", "billing-external", "external payment/pricing page; returning without submit");
    // prefer history back; if fails navigate settings
    await cdp.send("Runtime.evaluate", { expression: "history.back()" });
    await sleep(2000);
    const again = await evalJSON(`(() => JSON.stringify({ href: location.href }))`);
    if (!(again.href || "").includes("biomni.phylo.bio")) {
      await cdp.send("Page.navigate", { url: ORIGIN + "/settings" });
      await sleep(2500);
      await ensureBillingTab();
    }
    return true;
  }
  return false;
}

// ========== MAIN ==========
await ensureBillingTab();
await sleep(2000);

// 1) main billing settings panel
await dump("settings__billing", "settings-tab", "用量与账单 main panel");

// 2) also alias-style ui__billing_usage
await dump("ui__billing_usage", "ui-state", "same panel snapshot as usage+billing");

// 3) coupon area if expandable - look for coupon input/open
{
  const coupon = await evalJSON(`(() => {
    const body = document.body.innerText || "";
    const els = Array.from(document.querySelectorAll('button,a,[role="button"],input,label,span'));
    const hit = els.find(el => /coupon|优惠码|兑换码/i.test((el.innerText||"") + " " + (el.getAttribute("placeholder")||"") + " " + (el.getAttribute("aria-label")||"")));
    if (!hit) return JSON.stringify({ ok:false, hasText: /coupon|优惠码/i.test(body) });
    const r = hit.getBoundingClientRect();
    // do NOT submit coupon; only open expander if button
    if (hit.tagName === "BUTTON" || hit.getAttribute("role") === "button") {
      hit.click();
      return JSON.stringify({ ok:true, clicked:true, text:(hit.innerText||"").slice(0,60) });
    }
    return JSON.stringify({ ok:true, clicked:false, tag: hit.tagName, text:(hit.innerText||hit.getAttribute("placeholder")||"").slice(0,60) });
  })()`);
  console.log("coupon", coupon);
  if (coupon?.ok && coupon.clicked) {
    await sleep(2000);
    await dump("ui__billing_coupon", "ui-state", "coupon expander opened; not submitted");
    await dismiss();
  } else if (coupon?.hasText) {
    report.notes.push({ coupon: "text present but no clickable expander" });
  }
}

// 4) Upgrade to Pro button - open overlay/checkout UI but NEVER confirm pay
{
  await ensureBillingTab();
  await sleep(500);
  const up = await clickExactText(["升级到 Pro · $100/月", "升级到 Pro"]);
  console.log("upgrade click", up);
  if (up?.ok) {
    await sleep(2500);
    const external = await returnFromExternalIfNeeded("ui__upgrade_external");
    if (!external) {
      // check for dialog / stripe iframe / checkout
      const overlay = await evalJSON(`(() => {
        const dialogs = Array.from(document.querySelectorAll('[role="dialog"],[data-state="open"]')).map(el => ({
          role: el.getAttribute("role"),
          text: (el.innerText||"").replace(/\\s+/g," ").trim().slice(0,400),
          w: Math.round(el.getBoundingClientRect().width),
          h: Math.round(el.getBoundingClientRect().height),
        })).filter(d => d.w > 50 && d.h > 50);
        const iframes = Array.from(document.querySelectorAll("iframe")).map(f => f.src).filter(Boolean);
        const body = (document.body.innerText||"").replace(/\\s+/g," ").slice(0,800);
        const dangerous = /确认付款|Pay now|Subscribe|Complete payment|Add payment method|卡号|card number/i.test(body);
        return JSON.stringify({ dialogs, iframes, dangerous, href: location.href, nodes: document.querySelectorAll("*").length });
      })()`);
      console.log("upgrade overlay", JSON.stringify(overlay));
      await dump("ui__upgrade_pro", "ui-state", "after clicking 升级到 Pro; no pay/submit clicked");
      if (overlay?.dangerous) {
        report.notes.push({ dangerStop: true, reason: "payment UI visible; not interacting further" });
      }
      // also try capturing any open dialog-focused alias
      if ((overlay?.dialogs || []).length) {
        await dump("ui__upgrade_dialog", "ui-state", "upgrade dialog/overlay");
      }
      await dismiss();
      await sleep(500);
      // if still on dialog, navigate back to settings
      await ensureBillingTab();
    }
  } else {
    report.failed.push({ slug: "ui__upgrade_pro", reason: "upgrade button not found" });
  }
}

// 5) Update billing details - often opens Stripe Customer Portal; capture + return, no edits
{
  await ensureBillingTab();
  await sleep(500);
  // record current tabs count
  const beforeTabs = (await (await fetch(ENDPOINT + "/json/list")).json()).filter((t) => t.type === "page").map((t) => t.id);
  const upd = await clickExactText(["Update billing details"]);
  console.log("update billing", upd);
  if (upd?.ok) {
    await sleep(3000);
    // new tab?
    const list = await (await fetch(ENDPOINT + "/json/list")).json();
    const pages = list.filter((t) => t.type === "page");
    const newPage = pages.find((t) => !beforeTabs.includes(t.id) && (t.url || "").includes("http"));
    if (newPage) {
      console.log("new tab", newPage.url);
      // connect to new tab briefly, dump, close
      const cdp2 = new CDP(newPage.webSocketDebuggerUrl);
      await cdp2.ready;
      await cdp2.send("Page.enable");
      await cdp2.send("Runtime.enable");
      await sleep(2000);
      const data2 = await cdp2.send("Runtime.evaluate", {
        expression: `(() => {
          const s = getComputedStyle(document.documentElement);
          const pick = ["background","foreground","primary","sidebar","radius","font-sans","link"];
          const rootVars = {};
          for (const k of pick) rootVars[k] = s.getPropertyValue("--" + k).trim();
          const body = (document.body.innerText||"").replace(/\\s+/g," ").trim();
          return JSON.stringify({
            title: document.title,
            realPath: location.pathname + location.search + location.hash,
            href: location.href,
            html: document.documentElement.outerHTML,
            stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute("href")).filter(Boolean),
            rootVars,
            nodeCount: document.querySelectorAll("*").length,
            classCount: document.querySelectorAll("[class]").length,
            bodyText: body.slice(0, 4000),
            markers: ["Update billing details","external-tab"],
          });
        })()`,
        returnByValue: true,
        awaitPromise: true,
      });
      const parsed = JSON.parse(data2.result.value);
      const slug = "ui__billing_details_portal";
      writeFileSync(join(OUT, slug + ".html"), parsed.html, "utf8");
      const shot = await cdp2.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
      updateIndex({
        path: "/settings#billing/" + slug,
        realPath: parsed.realPath,
        href: parsed.href,
        slug,
        title: parsed.title,
        nodeCount: parsed.nodeCount,
        classCount: parsed.classCount,
        stylesheets: parsed.stylesheets,
        rootVars: parsed.rootVars,
        kind: "billing-external",
        markers: parsed.markers,
        bodySample: parsed.bodyText.slice(0, 500),
        note: "Stripe/customer portal or billing details tab; closed without edits",
        empty: parsed.nodeCount < 200,
        capturedAt: new Date().toISOString(),
      });
      report.success.push({ slug, nodes: parsed.nodeCount, href: parsed.href });
      console.log("DUMP", slug, "nodes=" + parsed.nodeCount, parsed.href);
      // close the new tab via Target.closeTarget if possible; else Page.close
      try {
        await cdp2.send("Page.close");
      } catch (e) {
        report.notes.push({ closeTabError: String(e.message || e) });
      }
      cdp2.close();
    } else {
      // same-tab navigation or overlay
      const external = await returnFromExternalIfNeeded("ui__billing_details_portal");
      if (!external) {
        await dump("ui__billing_details", "ui-state", "after Update billing details; no edits");
        await dismiss();
        await ensureBillingTab();
      }
    }
  } else {
    report.failed.push({ slug: "ui__billing_details", reason: "button not found" });
  }
}

// 6) pricing link - open carefully (phylo.bio/pricing), capture, return. Prefer same-tab ctrl? Use click then return.
{
  await ensureBillingTab();
  await sleep(400);
  const beforeTabs = (await (await fetch(ENDPOINT + "/json/list")).json()).filter((t) => t.type === "page").map((t) => t.id);
  const price = await clickExactText(["查看价格。", "查看价格"]);
  console.log("pricing link", price);
  if (price?.ok) {
    await sleep(3000);
    const list = await (await fetch(ENDPOINT + "/json/list")).json();
    const pages = list.filter((t) => t.type === "page");
    const newPage = pages.find((t) => !beforeTabs.includes(t.id));
    const pricingTab = newPage || pages.find((t) => (t.url || "").includes("pricing"));
    if (pricingTab && (pricingTab.url || "").includes("pricing")) {
      const cdp3 = new CDP(pricingTab.webSocketDebuggerUrl);
      await cdp3.ready;
      await cdp3.send("Page.enable");
      await cdp3.send("Runtime.enable");
      await sleep(2000);
      const data3 = await cdp3.send("Runtime.evaluate", {
        expression: `(() => {
          const s = getComputedStyle(document.documentElement);
          const pick = ["background","foreground","primary","sidebar","radius","font-sans","link"];
          const rootVars = {};
          for (const k of pick) rootVars[k] = s.getPropertyValue("--" + k).trim();
          const body = (document.body.innerText||"").replace(/\\s+/g," ").trim();
          return JSON.stringify({
            title: document.title,
            realPath: location.pathname + location.search + location.hash,
            href: location.href,
            html: document.documentElement.outerHTML,
            stylesheets: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute("href")).filter(Boolean),
            rootVars,
            nodeCount: document.querySelectorAll("*").length,
            classCount: document.querySelectorAll("[class]").length,
            bodyText: body.slice(0, 4000),
            markers: ["pricing"],
          });
        })()`,
        returnByValue: true,
        awaitPromise: true,
      });
      const parsed = JSON.parse(data3.result.value);
      const slug = "ui__pricing";
      writeFileSync(join(OUT, slug + ".html"), parsed.html, "utf8");
      const shot = await cdp3.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      writeFileSync(join(OUT, slug + ".png"), Buffer.from(shot.data, "base64"));
      updateIndex({
        path: "/pricing#" + slug,
        realPath: parsed.realPath,
        href: parsed.href,
        slug,
        title: parsed.title,
        nodeCount: parsed.nodeCount,
        classCount: parsed.classCount,
        stylesheets: parsed.stylesheets,
        rootVars: parsed.rootVars,
        kind: "pricing-page",
        markers: parsed.markers,
        bodySample: parsed.bodyText.slice(0, 500),
        note: "phylo.bio/pricing; no purchase clicked",
        empty: parsed.nodeCount < 200,
        capturedAt: new Date().toISOString(),
      });
      report.success.push({ slug, nodes: parsed.nodeCount, href: parsed.href });
      console.log("DUMP", slug, "nodes=" + parsed.nodeCount, parsed.href);
      if (newPage) {
        try { await cdp3.send("Page.close"); } catch {}
      } else {
        // navigated same tab - go back to settings
        await cdp3.send("Runtime.evaluate", { expression: "history.back()" });
        await sleep(2000);
      }
      cdp3.close();
    } else {
      await returnFromExternalIfNeeded("ui__pricing");
    }
  } else {
    report.skipped.push({ slug: "ui__pricing", reason: "link not found" });
  }
}

// Final: ensure back on billing tab for user
await dismiss();
await ensureBillingTab();
await sleep(500);
const finalLoc = await evalJSON(`(() => JSON.stringify({ href: location.href, title: document.title }))`);
report.notes.push({ finalLoc });

writeFileSync(join(OUT, "_billing_capture_report.json"), JSON.stringify(report, null, 2), "utf8");
console.log("DONE", JSON.stringify(report, null, 2));
cdp.close();
process.exit(0);
