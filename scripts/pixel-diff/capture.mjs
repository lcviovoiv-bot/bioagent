#!/usr/bin/env node
/**
 * 按 plan 抓取截图 + DOM 指标，供 pixel-diff 使用。
 *
 * 用法：
 *   node scripts/pixel-diff/capture.mjs --help
 *   node scripts/pixel-diff/capture.mjs --plan states/plan.example.json --check-plan
 *   node scripts/pixel-diff/capture.mjs --plan states/plan.example.json --out _scratch/pixel/current \
 *        --endpoint http://127.0.0.1:9222 --base-url https://biomni.phylo.bio
 *
 * 前置：有一个暴露 CDP 的 Chromium（本仓库推荐用 docs/biomni-parity/pixel-env 镜像）。
 * 无第三方依赖；CDP 思路复用 _ui_capture/*.mjs。
 *
 * 产物：<out>/<viewport>/<state>.png / .json + <out>/capture-summary.json + <out>/plan.json
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs, getString, getNumber, getBoolean, getList, helpRequested } from "./lib/args.mjs";
import { sleep, withTimeout } from "./lib/util.mjs";
import { CDP, createTarget, closeTarget, getBrowserInfo, waitForEndpoint } from "./lib/cdp.mjs";
import { collectMetrics } from "./lib/metrics.mjs";
import { DEFAULT_MAX_DIFF_PCT, DEFAULT_PIXEL_THRESHOLD } from "./lib/diff.mjs";
import {
  PlanValidationError,
  resolveStateUrl,
  statesForViewport,
  validatePlan,
  parseViewportSpec,
} from "./lib/plan.mjs";

const SPEC = {
  plan: { type: "string" },
  out: { type: "string" },
  endpoint: { type: "string" },
  "base-url": { type: "string" },
  auth: { type: "string" },
  viewport: { type: "list" },
  state: { type: "list" },
  settle: { type: "number" },
  "load-timeout": { type: "number" },
  "state-timeout": { type: "number" },
  "endpoint-timeout": { type: "number" },
  timezone: { type: "string" },
  locale: { type: "string" },
  "color-scheme": { type: "string" },
  "full-page": { type: "boolean" },
  "include-text": { type: "boolean" },
  "no-freeze-animations": { type: "boolean" },
  "check-plan": { type: "boolean" },
  help: { type: "boolean" },
  h: { type: "boolean" },
};

const USAGE = `按 plan 抓取截图与 DOM 指标（CDP）

用法：
  node scripts/pixel-diff/capture.mjs --plan <plan.json> [选项]

必填：
  --plan <path>            抓取计划 JSON（结构见 docs/biomni-parity/pixel-env/README.md）
  --out <dir>              产物目录；--check-plan 时不需要

常用：
  --endpoint <url>         CDP 地址，默认 http://127.0.0.1:9222（或环境变量 PIXEL_CDP_ENDPOINT）
  --base-url <url>         覆盖 plan.baseUrl
  --auth <path>            登录态 JSON（cookies / localStorage；不要提交到仓库）
  --viewport <spec>        覆盖视口，可重复：1680x1050 或 desktop=1680x1050
  --state <name>           只抓指定 state，可重复
  --settle <ms>            动作执行后的额外等待，默认 3000
  --load-timeout <ms>      页面 load 事件超时，默认 45000
  --state-timeout <ms>     单个 state 总超时，默认 120000
  --endpoint-timeout <ms>  等待 CDP 就绪，默认 60000
  --timezone <id>          CDP 时区覆盖，默认 Asia/Shanghai
  --locale <locale>        CDP 语言覆盖，默认 zh-CN
  --color-scheme <mode>    light / dark / no-preference，默认 light
  --full-page              抓整页（默认只抓视口）
  --include-text           在 metrics 里保存完整归一化文本（默认只存 hash/长度）
  --no-freeze-animations   不暂停 CSS/WAAPI 动画（默认暂停，保证可重复）
  --check-plan             只校验 plan 并打印解析结果，不连浏览器
  --help                   显示本帮助

退出码：0 成功；1 有 state 抓取失败；2 参数/环境/计划错误。
`;

function log(message) {
  process.stdout.write(`${message}\n`);
}

function logError(message) {
  process.stderr.write(`${message}\n`);
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/* ── 登录态 ───────────────────────────────────────────────────── */

const KNOWN_COOKIE_FIELDS = [
  "name",
  "value",
  "domain",
  "path",
  "secure",
  "httpOnly",
  "sameSite",
  "expires",
  "priority",
  "sameParty",
  "sourceScheme",
  "sourcePort",
  "url",
];

function loadAuth(path) {
  if (!path) return null;
  if (!existsSync(path)) throw new Error(`登录态文件不存在：${path}`);
  const raw = readJson(path);
  const warnings = [];
  const cookies = Array.isArray(raw.cookies) ? raw.cookies : [];
  const validCookies = [];
  for (const cookie of cookies) {
    if (
      !cookie ||
      typeof cookie.name !== "string" ||
      typeof cookie.value !== "string" ||
      (typeof cookie.domain !== "string" && typeof cookie.url !== "string")
    ) {
      warnings.push(`忽略非法 cookie：${JSON.stringify(cookie && cookie.name)}`);
      continue;
    }
    const normalized = {};
    for (const field of KNOWN_COOKIE_FIELDS) {
      if (cookie[field] !== undefined) normalized[field] = cookie[field];
    }
    validCookies.push(normalized);
  }
  const localStorage =
    raw.localStorage && typeof raw.localStorage === "object" && !Array.isArray(raw.localStorage)
      ? raw.localStorage
      : {};
  if (Object.keys(localStorage).length && validCookies.length === 0) {
    warnings.push("登录态只有 localStorage，没有 cookies；首次导航可能落在登录页，随后会再次导航");
  }
  return { cookies: validCookies, localStorage, warnings };
}

/* ── 动作执行 ─────────────────────────────────────────────────── */

const KEY_DEFINITIONS = {
  Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
  Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  Backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
  Space: { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " },
  Home: { key: "Home", code: "Home", windowsVirtualKeyCode: 36 },
  End: { key: "End", code: "End", windowsVirtualKeyCode: 35 },
  PageUp: { key: "PageUp", code: "PageUp", windowsVirtualKeyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", windowsVirtualKeyCode: 34 },
};

const MODIFIER_BITS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };

function selectorExpression(selector) {
  return JSON.stringify(selector);
}

async function waitForSelector(cdp, selector, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const expression = `!!document.querySelector(${selectorExpression(selector)})`;
  while (Date.now() < deadline) {
    if (await cdp.evaluate(expression)) return;
    await sleep(100);
  }
  throw new Error(`等待选择器超时（${timeoutMs}ms）：${selector}`);
}

async function elementCenter(cdp, selector) {
  const raw = await cdp.evaluate(`(() => {
    const el = document.querySelector(${selectorExpression(selector)});
    if (!el) return null;
    if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center", inline: "center" });
    const rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width, height: rect.height };
  })()`);
  if (!raw) throw new Error(`找不到元素：${selector}`);
  if (raw.width < 1 || raw.height < 1) throw new Error(`元素尺寸为 0，无法交互：${selector}（${raw.width}x${raw.height}）`);
  return raw;
}

async function clickElement(cdp, selector) {
  const point = await elementCenter(cdp, selector);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y, button: "none" });
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: point.x,
    y: point.y,
    button: "left",
    clickCount: 1,
  });
  await cdp.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: point.x,
    y: point.y,
    button: "left",
    clickCount: 1,
  });
}

async function hoverElement(cdp, selector) {
  const point = await elementCenter(cdp, selector);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y, button: "none" });
}

async function fillElement(cdp, selector, value) {
  const ok = await cdp.evaluate(`(() => {
    const el = document.querySelector(${selectorExpression(selector)});
    if (!el) return false;
    el.focus();
    const value = ${JSON.stringify(String(value))};
    if (el.isContentEditable) {
      el.textContent = value;
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: value, inputType: "insertText" }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor && descriptor.set) descriptor.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  if (!ok) throw new Error(`填充失败，找不到元素：${selector}`);
}

async function selectOption(cdp, selector, value) {
  const ok = await cdp.evaluate(`(() => {
    const el = document.querySelector(${selectorExpression(selector)});
    if (!el) return false;
    el.focus();
    const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
    if (descriptor && descriptor.set) descriptor.set.call(el, ${JSON.stringify(String(value))});
    else el.value = ${JSON.stringify(String(value))};
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  if (!ok) throw new Error(`选择失败，找不到元素：${selector}`);
}

async function pressKey(cdp, key, modifiers = []) {
  const definition = KEY_DEFINITIONS[key];
  if (!definition) throw new Error(`不支持的按键：${key}（支持：${Object.keys(KEY_DEFINITIONS).join(", ")}）`);
  let bits = 0;
  for (const modifier of modifiers || []) bits |= MODIFIER_BITS[modifier] || 0;
  const base = {
    modifiers: bits,
    key: definition.key,
    code: definition.code,
    windowsVirtualKeyCode: definition.windowsVirtualKeyCode,
    nativeVirtualKeyCode: definition.windowsVirtualKeyCode,
  };
  await cdp.send("Input.dispatchKeyEvent", {
    type: definition.text ? "keyDown" : "rawKeyDown",
    ...base,
    ...(definition.text ? { text: definition.text } : {}),
  });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

async function scrollPage(cdp, action) {
  if (action.selector) {
    const ok = await cdp.evaluate(`(() => {
      const el = document.querySelector(${selectorExpression(action.selector)});
      if (!el) return false;
      el.scrollIntoView({ block: "start", inline: "nearest" });
      return true;
    })()`);
    if (!ok) throw new Error(`滚动失败，找不到元素：${action.selector}`);
    return;
  }
  await cdp.evaluate(`window.scrollTo({ top: ${Number(action.y) || 0}, left: 0, behavior: "auto" })`);
}

async function applyAction(cdp, action, options) {
  switch (action.type) {
    case "wait":
      await sleep(action.ms);
      break;
    case "waitFor":
      await waitForSelector(cdp, action.selector, action.timeoutMs ?? options.loadTimeout);
      break;
    case "click":
      await waitForSelector(cdp, action.selector, action.timeoutMs ?? options.loadTimeout);
      await clickElement(cdp, action.selector);
      break;
    case "hover":
      await waitForSelector(cdp, action.selector, action.timeoutMs ?? options.loadTimeout);
      await hoverElement(cdp, action.selector);
      break;
    case "fill":
      await waitForSelector(cdp, action.selector, action.timeoutMs ?? options.loadTimeout);
      await fillElement(cdp, action.selector, action.value);
      break;
    case "select":
      await waitForSelector(cdp, action.selector, action.timeoutMs ?? options.loadTimeout);
      await selectOption(cdp, action.selector, action.value);
      break;
    case "press":
      await pressKey(cdp, action.key, action.modifiers);
      break;
    case "scroll":
      await scrollPage(cdp, action);
      break;
    case "evaluate":
      await cdp.evaluate(action.script, { awaitPromise: true });
      break;
    default:
      throw new Error(`不支持的动作类型：${action.type}`);
  }
  if (Number.isFinite(action.afterMs) && action.afterMs > 0) await sleep(action.afterMs);
}

/* ── 页面状态处理 ─────────────────────────────────────────────── */

async function applyMasks(cdp, maskSelectors) {
  if (!maskSelectors || maskSelectors.length === 0) return 0;
  return cdp.evaluate(`(() => {
    const selectors = ${JSON.stringify(maskSelectors)};
    let count = 0;
    for (const selector of selectors) {
      let nodes;
      try {
        nodes = document.querySelectorAll(selector);
      } catch {
        continue;
      }
      for (const node of nodes) {
        node.setAttribute("data-pixel-mask", "1");
        count += 1;
      }
    }
    if (!document.getElementById("pixel-diff-mask-style")) {
      const style = document.createElement("style");
      style.id = "pixel-diff-mask-style";
      style.textContent = "[data-pixel-mask] { visibility: hidden !important; }";
      (document.head || document.documentElement).appendChild(style);
    }
    return count;
  })()`);
}

async function freezeAnimations(cdp) {
  return cdp.evaluate(`(() => {
    if (!document.getElementById("pixel-diff-freeze-style")) {
      const style = document.createElement("style");
      style.id = "pixel-diff-freeze-style";
      style.textContent = "*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; scroll-behavior: auto !important; }";
      (document.head || document.documentElement).appendChild(style);
    }
    let paused = 0;
    try {
      for (const animation of document.getAnimations()) {
        try {
          // Jump to the END frame, not t=0. Enter animations use fill-mode both
          // (e.g. followup-enter opacity 0->1); freezing at 0 hides chrome.
          if (typeof animation.finish === "function") {
            animation.finish();
          } else {
            const end =
              animation.effect && typeof animation.effect.getComputedTiming === "function"
                ? animation.effect.getComputedTiming().endTime
                : null;
            animation.currentTime = typeof end === "number" ? end : animation.currentTime;
            animation.pause();
          }
          paused += 1;
        } catch {
          /* 单条动画暂停失败不致命 */
        }
      }
    } catch {
      /* 老浏览器没有 getAnimations */
    }
    return paused;
  })()`);
}

async function waitForFonts(cdp) {
  try {
    await withTimeout(cdp.evaluate("document.fonts.ready.then(() => true)", { awaitPromise: true }), 8000, "等待字体");
  } catch {
    // 字体加载超时不阻塞截图，但会在 warnings 里体现
    throw new Error("字体加载超时");
  }
}

async function captureScreenshot(cdp, fullPage) {
  if (!fullPage) {
    return cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false });
  }
  const metrics = await cdp.send("Page.getLayoutMetrics");
  const size = metrics.cssContentSize || metrics.contentSize;
  const width = Math.max(1, Math.ceil(size.width));
  const height = Math.max(1, Math.ceil(size.height));
  return cdp.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width, height, scale: 1 },
  });
}

async function safeCommand(cdp, method, params, warnings, label) {
  try {
    await cdp.send(method, params);
  } catch (error) {
    warnings.push(`${label} 不受支持或失败：${error.message}`);
  }
}

async function captureState({ endpoint, browser, viewport, state, auth, options }) {
  const warnings = [];
  const url = resolveStateUrl(options.plan, state);
  const startedAt = Date.now();
  const target = await createTarget(endpoint);
  let cdp;
  try {
    cdp = new CDP(target.webSocketDebuggerUrl);
    await withTimeout(cdp.ready, 15000, "连接 CDP target");
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");

    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: viewport.mobile === true,
      screenWidth: viewport.width,
      screenHeight: viewport.height,
    });
    await safeCommand(
      cdp,
      "Emulation.setTimezoneOverride",
      { timezoneId: options.timezone },
      warnings,
      "时区覆盖",
    );
    await safeCommand(cdp, "Emulation.setLocaleOverride", { locale: options.locale }, warnings, "语言覆盖");
    await safeCommand(
      cdp,
      "Emulation.setEmulatedMedia",
      {
        features: [
          { name: "prefers-reduced-motion", value: "reduce" },
          { name: "prefers-color-scheme", value: options.colorScheme },
        ],
      },
      warnings,
      "媒体特性覆盖",
    );
    await safeCommand(cdp, "Emulation.setScrollbarsHidden", { hidden: true }, warnings, "隐藏滚动条");

    if (auth && auth.cookies.length) {
      try {
        await cdp.send("Network.setCookies", { cookies: auth.cookies });
      } catch (error) {
        warnings.push(`写入登录 cookie 失败：${error.message}`);
      }
    }

    const loadTimedOut = await cdp.navigate(url, options.loadTimeout);
    if (loadTimedOut) warnings.push(`load 事件等待超时（${options.loadTimeout}ms），按 settle 继续`);

    try {
      await waitForFonts(cdp);
    } catch (error) {
      warnings.push(error.message);
    }

    if (auth && Object.keys(auth.localStorage).length) {
      await cdp.evaluate(`(() => {
        const values = ${JSON.stringify(auth.localStorage)};
        for (const [key, value] of Object.entries(values)) localStorage.setItem(key, String(value));
        return true;
      })()`);
      const reloadTimedOut = await cdp.navigate(url, options.loadTimeout);
      if (reloadTimedOut) warnings.push("登录态二次导航 load 超时");
      try {
        await waitForFonts(cdp);
      } catch (error) {
        warnings.push(error.message);
      }
    }

    for (const action of state.actions) {
      await applyAction(cdp, action, options);
    }

    let pausedAnimations = 0;
    if (!options.noFreezeAnimations) {
      try {
        pausedAnimations = (await freezeAnimations(cdp)) || 0;
      } catch (error) {
        warnings.push(`暂停动画失败：${error.message}`);
      }
    }

    let maskedCount = 0;
    try {
      maskedCount = (await applyMasks(cdp, state.maskSelectors)) || 0;
    } catch (error) {
      warnings.push(`遮罩失败：${error.message}`);
    }

    await sleep(state.settleMs ?? options.settle);
    // Re-pin chat scroll + wait for dock empty art after settle (fonts/images can
    // shift layout; archive framing is bottom-anchored on the transcript scroller).
    try {
      await cdp.evaluate(
        `(() => {
          for (const el of document.querySelectorAll('[class*="overflow-y-auto"], [class*="overflow-y-scroll"]')) {
            const r = el.getBoundingClientRect();
            if (r.width >= 500 && r.height >= 200) el.scrollTop = el.scrollHeight;
          }
          return true;
        })()`,
      );
      await cdp.evaluate(
        `Promise.all([...document.images].map((img) => img.complete ? true : new Promise((resolve) => {
          img.addEventListener("load", () => resolve(true), { once: true });
          img.addEventListener("error", () => resolve(true), { once: true });
        }))).then(() => true)`,
        { awaitPromise: true },
      );
    } catch (error) {
      warnings.push(`settle 后滚动/等图失败：${error.message}`);
    }
    await cdp.evaluate(
      "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))",
      { awaitPromise: true },
    );

    const metrics = await collectMetrics(cdp, { includeText: options.includeText });
    const finalUrl = await cdp.evaluate("location.href");
    const shot = await captureScreenshot(cdp, options.fullPage);
    const elapsedMs = Date.now() - startedAt;

    return {
      ok: true,
      url,
      finalUrl,
      png: Buffer.from(shot.data, "base64"),
      metrics,
      maskedCount,
      pausedAnimations,
      warnings,
      timings: { totalMs: elapsedMs },
    };
  } finally {
    cdp?.close();
    await closeTarget(endpoint, target.id);
  }
}

/* ── 主流程 ───────────────────────────────────────────────────── */

async function main() {
  const args = parseArgs(process.argv.slice(2), SPEC);
  if (helpRequested(args)) {
    process.stdout.write(USAGE);
    return 0;
  }

  const planPath = getString(args, "plan", null);
  if (!planPath) throw new Error("缺少 --plan（用 --help 查看用法）");
  if (!existsSync(planPath)) throw new Error(`plan 文件不存在：${planPath}`);

  let rawPlan;
  try {
    rawPlan = readJson(planPath);
  } catch (error) {
    throw new Error(`plan 不是合法 JSON：${planPath}（${error.message}）`);
  }

  const baseUrl = getString(args, "base-url", undefined);
  let plan;
  try {
    plan = validatePlan(rawPlan, { baseUrl });
  } catch (error) {
    if (error instanceof PlanValidationError) {
      logError(error.message);
      return 2;
    }
    throw error;
  }

  const viewportOverrides = getList(args, "viewport");
  if (viewportOverrides.length) {
    plan.viewports = viewportOverrides.map(parseViewportSpec);
    const names = new Set(plan.viewports.map((viewport) => viewport.name));
    if (names.size !== plan.viewports.length) throw new Error("--viewport 的 name 不能重复");
    for (const state of plan.states) {
      for (const name of state.viewports || []) {
        if (!names.has(name)) throw new Error(`state ${state.name} 引用了被覆盖掉的视口：${name}`);
      }
    }
  }

  const stateFilter = getList(args, "state");
  if (stateFilter.length) {
    const known = new Set(plan.states.map((state) => state.name));
    for (const name of stateFilter) {
      if (!known.has(name)) throw new Error(`--state 指定了 plan 里不存在的状态：${name}`);
    }
    plan.states = plan.states.filter((state) => stateFilter.includes(state.name));
  }
  if (plan.states.length === 0) throw new Error("过滤后没有可抓取的 state");

  const options = {
    plan,
    settle: getNumber(args, "settle", 3000),
    loadTimeout: getNumber(args, "load-timeout", 45000),
    stateTimeout: getNumber(args, "state-timeout", 120000),
    timezone: getString(args, "timezone", "Asia/Shanghai"),
    locale: getString(args, "locale", "zh-CN"),
    colorScheme: getString(args, "color-scheme", "light"),
    fullPage: getBoolean(args, "full-page", false),
    includeText: getBoolean(args, "include-text", false),
    noFreezeAnimations: getBoolean(args, "no-freeze-animations", false),
  };
  if (!["light", "dark", "no-preference"].includes(options.colorScheme)) {
    throw new Error(`--color-scheme 只支持 light / dark / no-preference，收到：${options.colorScheme}`);
  }

  const authPath = getString(args, "auth", null);
  const auth = loadAuth(authPath);
  const authWarnings = auth ? auth.warnings : [];

  if (getBoolean(args, "check-plan", false)) {
    const summary = {
      ok: true,
      plan: { name: plan.name, baseUrl: plan.baseUrl, schemaVersion: plan.schemaVersion },
      viewports: plan.viewports,
      states: plan.states.map((state) => ({
        name: state.name,
        url: resolveStateUrl(plan, state),
        actions: state.actions.map((action) => action.type),
        maskSelectors: state.maskSelectors,
        waitMs: state.waitMs,
        viewports: state.viewports || plan.viewports.map((viewport) => viewport.name),
      })),
      stateCount: plan.states.length,
      auth: auth ? { cookies: auth.cookies.length, localStorageKeys: Object.keys(auth.localStorage).length } : null,
      warnings: authWarnings,
    };
    log(JSON.stringify(summary, null, 2));
    return 0;
  }

  const outDir = getString(args, "out", null);
  if (!outDir) throw new Error("缺少 --out（用 --help 查看用法）");

  const endpoint = getString(args, "endpoint", process.env.PIXEL_CDP_ENDPOINT || "http://127.0.0.1:9222");
  const endpointTimeout = getNumber(args, "endpoint-timeout", 60000);

  log(`[pixel-diff] 等待 CDP：${endpoint}（最多 ${endpointTimeout}ms）`);
  try {
    await waitForEndpoint(endpoint, endpointTimeout);
  } catch (error) {
    logError(error.message);
    logError("提示：先启动包含固定 Chromium 的捕获环境（见 docs/biomni-parity/pixel-env/README.md）");
    return 2;
  }
  const browser = await getBrowserInfo(endpoint);
  log(`[pixel-diff] 浏览器：${browser.product || browser.browser}（revision ${browser.revision || "?"}）`);

  ensureDir(outDir);
  writeFileSync(join(outDir, "plan.json"), JSON.stringify(plan, null, 2), "utf8");

  const startedAt = new Date().toISOString();
  const captures = [];
  const failures = [];
  const globalWarnings = [...authWarnings];

  for (const viewport of plan.viewports) {
    ensureDir(join(outDir, viewport.name));
    const states = statesForViewport(plan, viewport);
    if (states.length === 0) {
      globalWarnings.push(`视口 ${viewport.name} 没有匹配的 state`);
      continue;
    }
    for (const state of states) {
      const label = `${viewport.name}/${state.name}`;
      process.stdout.write(`[capture] ${label} … `);
      const stateStarted = Date.now();
      try {
        const result = await withTimeout(
          captureState({ endpoint, browser, viewport, state, auth, options }),
          options.stateTimeout,
          `抓取 ${label}`,
        );
        const pngPath = join(outDir, viewport.name, `${state.name}.png`);
        const jsonPath = join(outDir, viewport.name, `${state.name}.json`);
        writeFileSync(pngPath, result.png);
        const meta = {
          schemaVersion: 1,
          tool: "scripts/pixel-diff/capture.mjs",
          capturedAt: new Date().toISOString(),
          browser,
          viewport: {
            name: viewport.name,
            width: viewport.width,
            height: viewport.height,
            mobile: viewport.mobile === true,
            deviceScaleFactor: 1,
          },
          state: {
            name: state.name,
            path: state.path || null,
            url: result.url,
            finalUrl: result.finalUrl,
            referenceUrl: state.url || null,
            actions: state.actions,
            maskSelectors: state.maskSelectors,
            waitMs: state.waitMs,
            settleMs: state.settleMs ?? options.settle,
          },
          envExpectations: {
            timezone: options.timezone,
            locale: options.locale,
            colorScheme: options.colorScheme,
            pixelThreshold: DEFAULT_PIXEL_THRESHOLD,
            maxDiffPct: DEFAULT_MAX_DIFF_PCT,
          },
          masks: { matchedElements: result.maskedCount },
          animations: { frozen: !options.noFreezeAnimations, pausedCount: result.pausedAnimations },
          metrics: result.metrics,
          warnings: result.warnings,
          timings: { ...result.timings, totalMs: Date.now() - stateStarted },
          screenshot: `${viewport.name}/${state.name}.png`,
        };
        writeFileSync(jsonPath, JSON.stringify(meta, null, 2), "utf8");
        captures.push({
          viewport: viewport.name,
          state: state.name,
          url: result.url,
          finalUrl: result.finalUrl,
          screenshot: `${viewport.name}/${state.name}.png`,
          json: `${viewport.name}/${state.name}.json`,
          ok: true,
          warnings: result.warnings,
          timings: meta.timings,
        });
        log(
          `ok  ${viewport.width}x${viewport.height}  diff-ready  controls=${result.metrics.controlsTotal}  nodes=${result.metrics.selectorCount}  ${meta.timings.totalMs}ms`,
        );
      } catch (error) {
        const message = error && error.message ? error.message : String(error);
        failures.push({ viewport: viewport.name, state: state.name, error: message });
        captures.push({ viewport: viewport.name, state: state.name, ok: false, error: message });
        logError(`FAIL ${label}: ${message}`);
      }
    }
  }

  const finishedAt = new Date().toISOString();
  const summary = {
    schemaVersion: 1,
    tool: "scripts/pixel-diff/capture.mjs",
    startedAt,
    finishedAt,
    endpoint,
    browser,
    plan: {
      name: plan.name,
      baseUrl: plan.baseUrl || null,
      viewports: plan.viewports,
      stateCount: plan.states.length,
    },
    options: {
      settle: options.settle,
      loadTimeout: options.loadTimeout,
      timezone: options.timezone,
      locale: options.locale,
      colorScheme: options.colorScheme,
      fullPage: options.fullPage,
      animationsFrozen: !options.noFreezeAnimations,
      auth: auth ? { cookies: auth.cookies.length, localStorageKeys: Object.keys(auth.localStorage).length } : null,
    },
    captures,
    failures,
    warnings: globalWarnings,
  };
  writeFileSync(join(outDir, "capture-summary.json"), JSON.stringify(summary, null, 2), "utf8");

  log(`\n[pixel-diff] 完成：${captures.filter((capture) => capture.ok).length}/${captures.length} 抓取成功 → ${outDir}`);
  if (failures.length) {
    logError(`失败 ${failures.length} 个：`);
    for (const failure of failures) logError(`  - ${failure.viewport}/${failure.state}: ${failure.error}`);
    return 1;
  }
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    logError(`ERROR: ${error && error.stack ? error.stack : error}`);
    process.exitCode = 2;
  });
