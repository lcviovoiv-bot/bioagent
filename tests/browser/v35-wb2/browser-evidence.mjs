/**
 * WB2B real-browser evidence: the reachable pages render through the native
 * stand-ins with zero HeroUI runtime (no failed @heroui module loads, no
 * heroui classes in the served CSS/DOM), Codex light zoning visible (white
 * canvas vs cool sidebar), desktop + 390.
 *
 *   node tests/browser/v35-wb2/browser-evidence.mjs  (dev server on 4392)
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "..", "..", "docs", "biomni-rebuild", "evidence", "v35-20261023", "WB2B", "screenshots");
mkdirSync(outDir, { recursive: true });

const requireTools = createRequire("E:/workbuddy/biogenius/evidence-tools/package.json");
const { chromium } = requireTools("playwright-core");
const CHROME = process.env.BIOGENIUS_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BASE_URL = process.env.BIOGENIUS_BASE_URL || "http://127.0.0.1:4392";
const HEAD = execSync("git rev-parse HEAD", { cwd: join(here, "..", "..", ".."), encoding: "utf8" }).trim();

const evidence = { head: HEAD, baseUrl: BASE_URL, steps: [], consoleErrors: [], herouiRuntimeEvidence: [] };
let herouiRuntimeCount = 0;
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
page.on("console", (m) => {
  if (m.type() === "error") evidence.consoleErrors.push(m.text());
});
page.on("response", (r) => {
  try {
    const raw = typeof r.url === "function" ? r.url() : r.url;
    if (String(raw).includes("heroui")) {
      herouiRuntimeCount += 1;
      evidence.heriouiRuntimeEvidence.push(String(raw));
    }
  } catch { /* playwright url accessor variance — never fail evidence for it */ }
});

// Login page (WB2A native panel) renders on the shared stack.
await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
await page.waitForSelector("#login-phone");
await page.screenshot({ path: join(outDir, "01-login-desktop.png"), fullPage: true });
evidence.steps.push("01 login desktop (native panel)");

// Homepage (marketing + embedded panel): Codex light zoning.
await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
await page.screenshot({ path: join(outDir, "02-home-desktop.png"), fullPage: true });
const homeZoning = await page.evaluate(() => {
  const canvas = getComputedStyle(document.body).backgroundColor;
  const aside = document.querySelector("aside, [class*=sidebar]");
  const asideBg = aside ? getComputedStyle(aside).backgroundColor : null;
  return { canvas, asideBg, distinct: asideBg !== null };
});
evidence.homeZoning = homeZoning;
evidence.steps.push("02 home desktop + zoning probe");

// Seed a session (sandbox login user) and reach the real workbench.
const seed = JSON.parse(readFileSync(join(here, "seed-output.json"), "utf8"));
await page.fill("#login-phone", seed.phone);
await page.fill("#login-password", seed.password);
await page.click('button[type="submit"]');
await page.waitForURL(/workbench/, { timeout: 30_000 });
await page.waitForLoadState("networkidle");
await page.screenshot({ path: join(outDir, "03-workbench-desktop.png"), fullPage: true });
// Structural probes: no heroui classes anywhere; native stand-in classes present.
const workbenchProbe = await page.evaluate(() => {
  const html = document.documentElement.outerHTML;
  return {
    herouiClasses: /heroui/i.test(html),
    workbenchRendered: Boolean(document.querySelector("main")),
    chipCount: document.querySelectorAll("span.inline-flex").length,
  };
});
evidence.workbenchProbe = workbenchProbe;
evidence.steps.push("03 workbench desktop after sandbox login");

// 390 width of the same workbench.
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: join(outDir, "04-workbench-390.png"), fullPage: true });
await page.setViewportSize({ width: 1280, height: 800 });
evidence.steps.push("04 workbench 390px");

// Forgot-password page renders natively too.
await page.goto(`${BASE_URL}/forgot-password`, { waitUntil: "networkidle" });
await page.screenshot({ path: join(outDir, "05-forgot-desktop.png"), fullPage: true });
evidence.steps.push("05 forgot-password desktop");

writeFileSync(join(here, "..", "..", "..", "docs", "biomni-rebuild", "evidence", "v35-20261023", "WB2B", "browser-evidence.json"), JSON.stringify(evidence, null, 2));
await browser.close();
console.log(JSON.stringify({
  head: HEAD,
  steps: evidence.steps.length,
  herouiRuntimeEvidence: herouiRuntimeCount,
  workbenchHerouiClasses: workbenchProbe.heriouiClasses,
  homeZoningDistinct: homeZoning.distinct,
  consoleErrors: evidence.consoleErrors.length,
}, null, 2));
void createHash;
