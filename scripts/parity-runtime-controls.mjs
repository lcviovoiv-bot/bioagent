#!/usr/bin/env node
/**
 * Runtime control inventory for the Biomni parity manifest.
 *
 * `scripts/biomni-parity-manifest.mjs` used to flip a `ui.control` row to
 * `partial` when the label appeared anywhere in src: an i18n dictionary, a
 * labels module, a template literal, an archived bundle's snapshot. That is a
 * statement about strings, not about the product, and it scored 892 of 998
 * controls as present while only a fraction of them were ever seen rendering.
 *
 * This script is the only source of `ui.control` evidence: it opens the shipped
 * app in Chromium over CDP, walks the live DOM (same-origin iframes included),
 * and records the controls that actually render — tag, accessible name, state
 * and frame. Output lands in docs/biomni-parity/evidence/runtime-controls/,
 * one file per run, and the manifest merges every file it finds.
 *
 * Usage
 *   node scripts/parity-runtime-controls.mjs --plan scripts/parity-runtime/plan.json \
 *     --endpoint http://127.0.0.1:9222 --out docs/biomni-parity/evidence/runtime-controls/windows-local.json
 *
 * Plan (see scripts/parity-runtime/plan.example.json)
 *   { "schema": "bioagent.parity-runtime-plan/v1",
 *     "pages": [ { "slug": "ui__pricing", "url": "http://127.0.0.1:43127/pricing",
 *                  "waitMs": 1500, "readySelector": "main",
 *                  "cookies": [ { "name": "bioagent.locale", "value": "en" } ],
 *                  "storage": { "bioagent.cookie-consent": "declined" },
 *                  "viewport": { "width": 390, "height": 844 }, "mobile": true,
 *                  "note": "why this state matters" } ] }
 *
 * A row can only be judged against a page rendered in the reference's language
 * and state: `cookies` puts the locale and the consent decision in place before
 * navigation, `storage` seeds localStorage at document start, and `mobile` turns
 * on touch emulation so the hamburger menu is part of the DOM rather than a
 * media-query casualty.
 *
 * `slug` is the capture slug the manifest row references, so evidence joins
 * back onto `ui.control` rows without a second mapping table.
 *
 * A page that fails to load is recorded with `error` and no controls: the
 * manifest then reports its rows as `missing`, which is the honest reading of
 * "we asked the app for it and it did not render".
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CDP, createTarget, closeTarget, waitForEndpoint, sleep } from "./pixel-diff/lib/cdp.mjs";

// A loopback CDP endpoint must never be routed through an HTTP proxy. Node 22
// honours HTTP(S)_PROXY for fetch(), which turns /json/version into a proxy
// CONNECT and times out even though Chrome is listening.
for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) {
  delete process.env[key];
}

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf("--" + name);
  if (i === -1) return fallback;
  const value = args[i + 1];
  return value && !value.startsWith("--") ? value : fallback;
};
const has = (name) => args.includes("--" + name);

const planPath = flag("plan");
if (!planPath) {
  console.error("缺少 --plan <plan.json>");
  process.exit(2);
}
const endpoint = flag("endpoint", "http://127.0.0.1:9222");
const outPath = flag("out", "docs/biomni-parity/evidence/runtime-controls/runtime.json");
const defaultWait = Number(flag("wait", "1500"));
const only = flag("only", "");

const plan = JSON.parse(readFileSync(resolve(planPath), "utf8").replace(/^\uFEFF/, ""));
if (!Array.isArray(plan.pages) || plan.pages.length === 0) {
  console.error("plan.pages 为空");
  process.exit(2);
}

/** Runs in the page. Mirrors the reference extractor's name precedence so a
 *  control is comparable across capture and runtime. */
const EXTRACT = `(() => {
  const MAX = 120;
  const clean = (s) => (s || "").replace(/\\s+/g, " ").trim();
  const nameOf = (el) => {
    const attr = el.getAttribute("aria-label") || el.getAttribute("title") ||
      el.getAttribute("placeholder") || el.getAttribute("alt") || el.getAttribute("data-testid");
    if (attr && clean(attr)) return clean(attr);
    const text = clean(el.innerText || el.textContent || "");
    if (text) return text;
    if (el.tagName === "INPUT") return (el.type || "") + ":" + (el.name || "");
    return "";
  };
  const out = [];
  const seen = new Set();
  const scan = (doc, frameUrl, depth) => {
    if (!doc || depth > 2) return;
    for (const el of doc.querySelectorAll("button,a,input,select,textarea")) {
      if (el.closest("[aria-hidden='true']")) continue;
      let visible = true;
      try { visible = el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }); } catch { visible = el.offsetParent !== null; }
      if (!visible) continue;
      const name = nameOf(el);
      if (!name || name.length > MAX) continue;
      const tag = el.tagName.toLowerCase();
      const state = el.disabled || el.getAttribute("aria-disabled") === "true" ? "disabled" : "default";
      const key = tag + "|" + name + "|" + state;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ tag, name, state, frameUrl: frameUrl || location.href, depth });
    }
    for (const frame of doc.querySelectorAll("iframe")) {
      try {
        const inner = frame.contentDocument;
        if (inner) scan(inner, frame.src || frameUrl, depth + 1);
      } catch { /* cross-origin frame: not part of this document */ }
    }
  };
  scan(document, location.href, 0);
  return JSON.stringify({
    title: document.title,
    url: location.href,
    lang: document.documentElement.lang || "",
    viewport: { width: innerWidth, height: innerHeight },
    controls: out,
    fonts: (() => {
      const probe = (family) => {
        const ctx = document.createElement("canvas").getContext("2d");
        if (!ctx) return 0;
        ctx.font = '16px "' + family + '"';
        return Math.round(ctx.measureText("Biomni parity 0123 WWW").width * 100) / 100;
      };
      return { system: probe("system-ui"), segoe: probe("Segoe UI"), noto: probe("Noto Sans"), arimo: probe("Arimo") };
    })(),
  });
})()`;

const env = async (cdp) => {
  const res = await cdp.send("Runtime.evaluate", {
    expression: `JSON.stringify({
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      devicePixelRatio: devicePixelRatio,
      innerWidth: innerWidth,
      innerHeight: innerHeight,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      locale: navigator.language,
    })`,
    returnByValue: true,
  });
  return JSON.parse(res.result.value);
};

const result = {
  schema: "bioagent.parity-runtime-controls/v1",
  capturedAt: new Date().toISOString(),
  tool: "scripts/parity-runtime-controls.mjs",
  plan: resolve(planPath),
  env: {},
  pages: {},
};

await waitForEndpoint(endpoint);
const browser = await (await fetch(endpoint + "/json/version")).json();
result.browser = { product: browser.Browser, protocol: browser["Protocol-Version"] };

const selected = plan.pages.filter((p) => !only || p.slug.includes(only));
// One page can have several states (desktop, mobile, consented) and each state is
// its own record: overwriting the previous one would silently drop the chrome that
// only renders in the other state. Records keep `slug` so the manifest can join
// them back, and the key is made unique when the same slug appears more than once.
const slugCounts = selected.reduce((acc, page) => acc.set(page.slug, (acc.get(page.slug) || 0) + 1), new Map());
const seenStates = new Map();
for (const page of selected) {
  const target = await createTarget(endpoint, "about:blank");
  const cdp = new CDP(target.webSocketDebuggerUrl);
  let record;
  try {
    await cdp.ready;
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    await cdp.send("Network.enable");
    if (page.viewport) {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: page.viewport.width,
        height: page.viewport.height,
        deviceScaleFactor: page.viewport.deviceScaleFactor || 1,
        mobile: Boolean(page.mobile || page.viewport.mobile),
      });
    }
    if (page.mobile) await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });

    // The reference capture is the upstream English UI. A page served in another
    // language cannot match its accessible names, so the locale has to be part of
    // the plan — otherwise every translated label reads as "missing control".
    // Cookies go in before navigation (`bioagent.locale=en`, consent state);
    // localStorage is injected at document start because it needs an origin.
    const origin = new URL(page.url).origin;
    for (const cookie of page.cookies || []) {
      await cdp.send("Network.setCookie", {
        name: cookie.name,
        value: cookie.value,
        url: cookie.url || origin + "/",
        ...(cookie.path ? { path: cookie.path } : {}),
      });
    }
    if (page.storage && Object.keys(page.storage).length) {
      // `null` means remove: a state that depends on the *absence* of a record
      // (a first visit, i.e. the consent banner) cannot be captured by writing a
      // value, and a reused browser profile will still hold the previous run's.
      const script = Object.entries(page.storage)
        .map(([key, value]) =>
          value === null
            ? `try { localStorage.removeItem(${JSON.stringify(key)}); } catch (e) {}`
            : `try { localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(String(value))}); } catch (e) {}`,
        )
        .join("\n");
      await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: script });
    }
    await cdp.send("Page.navigate", { url: page.url });
    await sleep(page.waitMs ?? defaultWait);
    if (page.readySelector) {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        const probe = await cdp.send("Runtime.evaluate", {
          expression: `!!document.querySelector(${JSON.stringify(page.readySelector)})`,
          returnByValue: true,
        });
        if (probe.result.value) break;
        await sleep(250);
      }
    }
    // Give client-rendered rows one more frame cycle before reading the DOM.
    await sleep(400);
    const pageEnv = await env(cdp);
    if (!Object.keys(result.env).length) result.env = pageEnv;
    const res = await cdp.send("Runtime.evaluate", { expression: EXTRACT, returnByValue: true });
    const payload = JSON.parse(res.result.value);
    // A redirect lands the browser on a different page: recording what it shows
    // would attribute another route's controls to this slug, which is exactly
    // the kind of silent false evidence this tool exists to prevent.
    const wanted = new URL(page.url);
    const landed = new URL(payload.url);
    const samePath = landed.pathname.replace(/\/$/, "") === wanted.pathname.replace(/\/$/, "");
    if (!samePath) {
      record = {
        slug: page.slug,
        url: page.url,
        requestedPath: wanted.pathname,
        finalUrl: payload.url,
        redirected: true,
        error: "redirected to " + landed.pathname + landed.search + " (no controls recorded)",
        controls: [],
      };
      console.log(`skip ${page.slug}  redirected to ${landed.pathname}`);
    } else {
      record = {
        slug: page.slug,
        url: page.url,
        title: payload.title,
        finalUrl: payload.url,
        lang: payload.lang,
        viewport: payload.viewport,
        note: page.note,
        controls: payload.controls,
        fonts: payload.fonts,
      };
      const lang = payload.lang || "-";
      console.log(`ok   ${page.slug}  ${payload.controls.length} controls  lang=${lang}  ${payload.title}`);
    }
  } catch (error) {
    record = { slug: page.slug, url: page.url, error: String(error && error.message ? error.message : error), controls: [] };
    console.log(`fail ${page.slug}  ${record.error}`);
  } finally {
    try { await closeTarget(endpoint, target.id); } catch { /* target already gone */ }
  }
  let key = page.slug;
  if (slugCounts.get(page.slug) > 1) {
    const n = (seenStates.get(page.slug) || 0) + 1;
    seenStates.set(page.slug, n);
    const label = page.state || (n === 1 ? "desktop" : "state" + n);
    key = page.slug + "@" + label;
  }
  result.pages[key] = record;
}

result.summary = {
  pages: Object.keys(result.pages).length,
  failed: Object.values(result.pages).filter((p) => p.error).length,
  controls: Object.values(result.pages).reduce((sum, p) => sum + p.controls.length, 0),
};

if (!existsSync(dirname(resolve(outPath)))) mkdirSync(dirname(resolve(outPath)), { recursive: true });
writeFileSync(resolve(outPath), JSON.stringify(result, null, 1) + "\n");
console.log(`wrote ${outPath}  pages=${result.summary.pages} failed=${result.summary.failed} controls=${result.summary.controls}`);
if (has("strict") && result.summary.failed > 0) process.exit(1);
