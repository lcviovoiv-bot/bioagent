/**
 * WB2B/R real-browser evidence (repaired): native UI with zero HeroUI
 * runtime, real zoning via computed colors on the WORKBENCH sidebar (the
 * Codex light reference lives there: --sidebar #f9fcfc vs white canvas),
 * reachable workbench content required (false = failure), contained fresh
 * seed DB, configurable tool dir.
 *
 *   node tests/browser/v35-wb2/browser-evidence.mjs  (dev server on 4392)
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const evidenceDir = process.env.BIOGENIUS_EVIDENCE_DIR || join(here, "..", "..", "..", "docs", "biomni-rebuild", "evidence", "v35-20261023", "WB2B");
const outDir = join(evidenceDir, "screenshots");
mkdirSync(outDir, { recursive: true });

const requireTools = createRequire(join(process.env.BIOGENIUS_PLAYWRIGHT_DIR || process.cwd(), "package.json"));
const { chromium } = requireTools("playwright-core");
const CHROME = process.env.BIOGENIUS_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BASE_URL = process.env.BIOGENIUS_BASE_URL || "http://127.0.0.1:4392";
const HEAD = execSync("git rev-parse HEAD", { cwd: join(here, "..", "..", ".."), encoding: "utf8" }).trim();

const evidence = { head: HEAD, baseUrl: BASE_URL, steps: [], consoleErrors: [], herouiRuntimeRequests: [] };
let workbenchProbe = null;
let zoning = null;

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on("console", (m) => {
    if (m.type() === "error") evidence.consoleErrors.push(m.text());
  });
  page.on("response", (r) => {
    try {
      const raw = typeof r.url === "function" ? r.url() : r.url;
      if (/heroui/i.test(String(raw))) evidence.herouiRuntimeRequests.push(String(raw));
    } catch { /* url accessor variance */ }
  });

  // Login (native panel).
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.waitForSelector("#login-phone", { timeout: 120_000 });
  await page.screenshot({ path: join(outDir, "01-login-desktop.png"), fullPage: true, caret: "initial" });
  evidence.steps.push("01 login desktop (native panel)");

  // Home snapshot (marketing page — zoning is NOT claimed here).
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.screenshot({ path: join(outDir, "02-home-desktop.png"), fullPage: true, caret: "initial" });
  evidence.steps.push("02 home desktop");

  // Workbench: real thread content REQUIRED + real zoning probe. The
  // reachable shell is the biomni workbench — its composer is a borderless
  // textarea next to the 发送 button; the greeting heading is real thread
  // content. A missing composer/heading fails the harness.
  const seedPath = process.env.BIOGENIUS_WB2B_SEED || join(here, "seed-output.external.json");
  if (!existsSync(seedPath)) throw new Error(`seed account file missing: ${seedPath} (produced by seed.mjs, kept out of the repo)`);
  const seed = JSON.parse(readFileSync(seedPath, "utf8"));
  await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.fill("#login-phone", seed.phone);
  await page.fill("#login-password", seed.password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/workbench/, { timeout: 120_000 });
  await page.waitForLoadState("networkidle");
  await page.waitForSelector('[aria-label="发送"]', { timeout: 120_000 });
  await page.screenshot({ path: join(outDir, "03-workbench-desktop.png"), fullPage: true, caret: "initial" });
  workbenchProbe = await page.evaluate(() => {
    const effectiveBg = (el) => {
      let node = el;
      while (node && node !== document.documentElement) {
        const bg = getComputedStyle(node).backgroundColor;
        if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") return bg;
        node = node.parentElement;
      }
      return getComputedStyle(document.body).backgroundColor;
    };
    const html = document.documentElement.outerHTML;
    const canvas = getComputedStyle(document.body).backgroundColor;
    const aside = document.querySelector("aside, [class*=sidebar]");
    const asideResolved = aside ? effectiveBg(aside) : null;
    return {
      composerPresent: Boolean(document.querySelector('textarea') && document.querySelector('[aria-label="发送"]')),
      herouiClasses: /heroui/i.test(html),
      threadContentPresent: /你好/.test(document.body.textContent ?? ""),
      zoning: { canvas, asideResolved, distinct: aside ? asideResolved !== canvas : false },
    };
  });
  zoning = workbenchProbe.zoning;
  if (!workbenchProbe.composerPresent) throw new Error("workbench composer/send button not found — real thread content missing");
  if (!workbenchProbe.threadContentPresent) throw new Error("workbench greeting/thread content missing");
  if (workbenchProbe.herouiClasses) throw new Error("heroui classes found in the served workbench DOM");
  if (!zoning.distinct) throw new Error(`workbench sidebar zoning not proven by computed colors: ${JSON.stringify(zoning)}`);
  evidence.workbenchProbe = workbenchProbe;
  evidence.steps.push("03 workbench desktop (composer+thread asserted, computed-color sidebar zoning)");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: join(outDir, "04-workbench-390.png"), fullPage: true, caret: "initial" });
  await page.setViewportSize({ width: 1280, height: 800 });
  evidence.steps.push("04 workbench 390px");

  await page.goto(`${BASE_URL}/forgot-password`, { waitUntil: "networkidle", timeout: 120_000 });
  await page.screenshot({ path: join(outDir, "05-forgot-desktop.png"), fullPage: true, caret: "initial" });
  evidence.steps.push("05 forgot-password desktop");

  // Hard gates computed INSIDE the try from primitives (V3.7: property reads
  // after the browser close were observed flaky in one Node build — the
  // gates must never depend on that).
  const herouiRequestCount = Array.isArray(evidence.herouiRuntimeRequests) ? evidence.herouiRuntimeRequests.length : -1;
  const consoleErrorCount = Array.isArray(evidence.consoleErrors) ? evidence.consoleErrors.length : -1;
  const workbenchHerouiClasses = workbenchProbe ? workbenchProbe.herouiClasses === true : false;
  if (herouiRequestCount > 0) throw new Error("heroui runtime resources were loaded");
  if (consoleErrorCount > 0) throw new Error(`console errors: ${JSON.stringify(evidence.consoleErrors.slice(0, 5))}`);
  if (workbenchHerouiClasses) throw new Error("heroui classes in workbench DOM");
  var gateCounts = { herouiRequestCount, consoleErrorCount, workbenchHerouiClasses };
} finally {
  // Whole harness closes the browser even on failure; evidence is written
  // before the throw so failed runs keep their proof.
  writeFileSync(
    join(evidenceDir, "browser-evidence.json"),
    JSON.stringify(evidence, null, 2),
  );
  await browser.close();
}

console.log(JSON.stringify({
  head: HEAD,
  steps: evidence.steps.length,
  herouiRuntimeRequests: gateCounts.herouiRequestCount,
  workbenchComposer: workbenchProbe?.composerPresent === true,
  zoning: zoning,
  consoleErrors: gateCounts.consoleErrorCount,
}, null, 2));
